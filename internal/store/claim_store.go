package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

var (
	ErrNoAvailableEmail = errors.New("no available email for this service")
	ErrLeaseConflict    = errors.New("lease mismatch or expired")
	ErrServiceBlocked   = errors.New("email already used or blocked for this service")
)

type ClaimRequest struct {
	Service             string
	AllowedGroupIDs     []int64
	GroupID             *int64
	Count               int
	Mode                string // lease | consume | peek
	LeaseSeconds        int
	NeedSend            bool
	RequireSendVerified bool
	AllowUnchecked      bool
	UsedBy              string
}

type ClaimedAccount struct {
	Account
	LeaseID        string `json:"lease_id,omitempty"`
	LeaseExpiresAt string `json:"lease_expires_at,omitempty"`
}

func NormalizeService(svc string) string {
	return strings.ToLower(strings.TrimSpace(svc))
}

// ReapExpiredLeases releases expired active leases and service reservations.
func (s *Store) ReapExpiredLeases() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.reapExpiredLeasesLocked(NowISO())
}

func (s *Store) reapExpiredLeasesLocked(now string) (int64, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	res, err := tx.Exec(
		`UPDATE accounts SET active_lease_id = '', active_service = '', active_lease_expires_at = ''
		 WHERE active_lease_id != '' AND active_lease_expires_at != '' AND active_lease_expires_at < ?`,
		now,
	)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()

	if _, err := tx.Exec(
		`DELETE FROM account_service_usages WHERE status = 'reserved' AND lease_expires_at != '' AND lease_expires_at < ?`,
		now,
	); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return n, nil
}

// ClaimEmails atomically selects and reserves/consumes emails unused by `req.Service`.
func (s *Store) ClaimEmails(req ClaimRequest) ([]ClaimedAccount, error) {
	service := NormalizeService(req.Service)
	if service == "" {
		return nil, errors.New("service is required")
	}
	if req.Count <= 0 {
		req.Count = 1
	}
	if req.Count > 50 {
		req.Count = 50
	}
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode == "" {
		mode = "lease"
	}
	if req.LeaseSeconds <= 0 {
		req.LeaseSeconds = 300
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	nowTime := time.Now().UTC()
	now := nowTime.Format(ISOMillisLayout)

	// Reap expired leases inside same lock before claiming.
	_, _ = s.reapExpiredLeasesLocked(now)

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var where []string
	var args []any

	if req.AllowUnchecked {
		where = append(where, "a.status IN ('available', 'unchecked')")
	} else {
		where = append(where, "a.status = 'available'")
	}
	where = append(where, "a.active_lease_id = ''")
	where = append(where, `NOT EXISTS (
		SELECT 1 FROM account_service_usages u
		WHERE u.account_id = a.id AND u.service = ? AND u.status IN ('used', 'blocked', 'reserved')
	)`)
	args = append(args, service)

	if req.GroupID != nil && *req.GroupID > 0 {
		where = append(where, "a.group_id = ?")
		args = append(args, *req.GroupID)
	} else if len(req.AllowedGroupIDs) > 0 {
		ph := strings.Repeat("?,", len(req.AllowedGroupIDs))
		ph = ph[:len(ph)-1]
		where = append(where, fmt.Sprintf("a.group_id IN (%s)", ph))
		for _, gid := range req.AllowedGroupIDs {
			args = append(args, gid)
		}
	}

	if req.NeedSend {
		where = append(where, "a.can_send = 1 AND a.send_verify_status != 'send_blocked'")
	}
	if req.RequireSendVerified {
		where = append(where, "a.send_verify_status = 'verified'")
	}

	query := accountSelectSQL + " WHERE " + strings.Join(where, " AND ") + " ORDER BY a.last_used_at ASC, a.imported_at ASC LIMIT ?"
	args = append(args, req.Count)

	rows, err := tx.Query(query, args...)
	if err != nil {
		return nil, err
	}
	var picked []Account
	for rows.Next() {
		acc, err := scanAccountRow(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		picked = append(picked, acc)
	}
	rows.Close()

	if len(picked) == 0 {
		return nil, ErrNoAvailableEmail
	}

	result := make([]ClaimedAccount, 0, len(picked))
	leaseExp := nowTime.Add(time.Duration(req.LeaseSeconds) * time.Second).Format(ISOMillisLayout)

	for _, acc := range picked {
		ca := ClaimedAccount{Account: acc}
		switch mode {
		case "peek":
			// read-only
		case "consume":
			if _, err := tx.Exec(
				`INSERT INTO account_service_usages (account_id, service, status, lease_id, lease_expires_at, used_by, meta_json, created_at, updated_at)
				 VALUES (?, ?, 'used', '', '', ?, '{}', ?, ?)
				 ON CONFLICT(account_id, service) DO UPDATE SET
				   status='used', lease_id='', lease_expires_at='', used_by=excluded.used_by, updated_at=excluded.updated_at`,
				acc.ID, service, req.UsedBy, now, now,
			); err != nil {
				return nil, err
			}
			if _, err := tx.Exec(`UPDATE accounts SET last_used_at = ? WHERE id = ?`, now, acc.ID); err != nil {
				return nil, err
			}
			ca.LastUsedAt = now
		default: // "lease"
			leaseID := "ls_" + strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
			if _, err := tx.Exec(
				`UPDATE accounts SET active_lease_id = ?, active_service = ?, active_lease_expires_at = ?, last_used_at = ? WHERE id = ?`,
				leaseID, service, leaseExp, now, acc.ID,
			); err != nil {
				return nil, err
			}
			if _, err := tx.Exec(
				`INSERT INTO account_service_usages (account_id, service, status, lease_id, lease_expires_at, used_by, meta_json, created_at, updated_at)
				 VALUES (?, ?, 'reserved', ?, ?, ?, '{}', ?, ?)
				 ON CONFLICT(account_id, service) DO UPDATE SET
				   status='reserved', lease_id=excluded.lease_id, lease_expires_at=excluded.lease_expires_at, used_by=excluded.used_by, updated_at=excluded.updated_at`,
				acc.ID, service, leaseID, leaseExp, req.UsedBy, now, now,
			); err != nil {
				return nil, err
			}
			ca.ActiveLeaseID = leaseID
			ca.ActiveService = service
			ca.ActiveLeaseExpiresAt = leaseExp
			ca.LeaseID = leaseID
			ca.LeaseExpiresAt = leaseExp
		}
		result = append(result, ca)
	}

	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return result, nil
}

// MarkServiceUsed confirms usage success for (email, service), preventing future claims by the same service.
func (s *Store) MarkServiceUsed(email, service, leaseID, usedBy string, meta map[string]any) error {
	target := strings.ToLower(strings.TrimSpace(email))
	svc := NormalizeService(service)
	if target == "" || svc == "" {
		return errors.New("email and service are required")
	}

	metaStr := "{}"
	if len(meta) > 0 {
		if raw, err := json.Marshal(meta); err == nil {
			metaStr = string(raw)
		}
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var accID, activeLease, activeSvc string
	err = tx.QueryRow(`SELECT id, active_lease_id, active_service FROM accounts WHERE email = ?`, target).
		Scan(&accID, &activeLease, &activeSvc)
	if err != nil {
		return err
	}

	if leaseID != "" && activeLease != "" && activeLease != leaseID {
		return ErrLeaseConflict
	}

	now := NowISO()
	if _, err := tx.Exec(
		`INSERT INTO account_service_usages (account_id, service, status, lease_id, lease_expires_at, used_by, meta_json, created_at, updated_at)
		 VALUES (?, ?, 'used', '', '', ?, ?, ?, ?)
		 ON CONFLICT(account_id, service) DO UPDATE SET
		   status='used', lease_id='', lease_expires_at='', used_by=excluded.used_by, meta_json=excluded.meta_json, updated_at=excluded.updated_at`,
		accID, svc, usedBy, metaStr, now, now,
	); err != nil {
		return err
	}

	// Clear active lease if it belongs to this service or matches lease_id.
	if activeLease == leaseID || activeSvc == svc || leaseID == "" {
		if _, err := tx.Exec(
			`UPDATE accounts SET active_lease_id = '', active_service = '', active_lease_expires_at = '', last_used_at = ? WHERE id = ?`,
			now, accID,
		); err != nil {
			return err
		}
	} else {
		if _, err := tx.Exec(`UPDATE accounts SET last_used_at = ? WHERE id = ?`, now, accID); err != nil {
			return err
		}
	}

	return tx.Commit()
}

// ReleaseServiceLease releases an active lease; if blockService is true, prevents future claims by this service only.
func (s *Store) ReleaseServiceLease(email, service, leaseID string, blockService bool, reason string) error {
	target := strings.ToLower(strings.TrimSpace(email))
	svc := NormalizeService(service)
	if target == "" || svc == "" {
		return errors.New("email and service are required")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var accID, activeLease, activeSvc string
	err = tx.QueryRow(`SELECT id, active_lease_id, active_service FROM accounts WHERE email = ?`, target).
		Scan(&accID, &activeLease, &activeSvc)
	if err != nil {
		return err
	}
	if leaseID != "" && activeLease != "" && activeLease != leaseID {
		return ErrLeaseConflict
	}

	now := NowISO()
	if activeLease == leaseID || activeSvc == svc || leaseID == "" {
		if _, err := tx.Exec(
			`UPDATE accounts SET active_lease_id = '', active_service = '', active_lease_expires_at = '' WHERE id = ?`,
			accID,
		); err != nil {
			return err
		}
	}

	if blockService {
		metaBytes, _ := json.Marshal(map[string]string{"reason": reason})
		if _, err := tx.Exec(
			`INSERT INTO account_service_usages (account_id, service, status, lease_id, lease_expires_at, used_by, meta_json, created_at, updated_at)
			 VALUES (?, ?, 'blocked', '', '', '', ?, ?, ?)
			 ON CONFLICT(account_id, service) DO UPDATE SET
			   status='blocked', lease_id='', lease_expires_at='', meta_json=excluded.meta_json, updated_at=excluded.updated_at`,
			accID, svc, string(metaBytes), now, now,
		); err != nil {
			return err
		}
	} else {
		if _, err := tx.Exec(`DELETE FROM account_service_usages WHERE account_id = ? AND service = ? AND status = 'reserved'`, accID, svc); err != nil {
			return err
		}
	}

	return tx.Commit()
}
