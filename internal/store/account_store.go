package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

type AccountFilter struct {
	GroupID          *int64
	Status           string
	SendVerifyStatus string
	CanSend          *bool
	ServiceUnused    string
	ServiceUsed      string
	Keyword          string
	Page             int
	PageSize         int
}

type ImportAccountInput struct {
	Email            string
	Password         string
	ClientID         string
	RefreshToken     string
	Status           string
	Notes            string
	LegacyPlatforms  map[string]any
}

type ImportStats struct {
	Imported int      `json:"imported"`
	Updated  int      `json:"updated"`
	Skipped  int      `json:"skipped"`
	GroupID  int64    `json:"group_id"`
	Emails   []string `json:"emails"`
}

func scanAccountRow(scanner interface{ Scan(...any) error }) (Account, error) {
	var a Account
	var canRead, canSend int
	var overrideProxyID sql.NullInt64
	err := scanner.Scan(
		&a.ID, &a.Email, &a.Password, &a.ClientID, &a.RefreshToken,
		&a.AccessToken, &a.AccessTokenExpiresAt, &a.GrantedScopes,
		&canRead, &canSend, &a.SendVerifyStatus, &a.LastSendError,
		&a.GroupID, &a.GroupName, &overrideProxyID, &a.Status,
		&a.ActiveLeaseID, &a.ActiveService, &a.ActiveLeaseExpiresAt,
		&a.ErrorType, &a.LastError, &a.ConsecutiveFailures,
		&a.LastCheckedAt, &a.LastRefreshedAt, &a.LastUsedAt,
		&a.ImportedAt, &a.Notes,
	)
	if err != nil {
		return Account{}, err
	}
	a.CanRead = canRead == 1
	a.CanSend = canSend == 1
	if overrideProxyID.Valid {
		v := overrideProxyID.Int64
		a.OverrideProxyID = &v
	}
	return a, nil
}

const accountSelectSQL = `
SELECT a.id, a.email, a.password, a.client_id, a.refresh_token,
       a.access_token, a.access_token_expires_at, a.granted_scopes,
       a.can_read, a.can_send, a.send_verify_status, a.last_send_error,
       a.group_id, COALESCE(g.name, 'default'), a.override_proxy_id, a.status,
       a.active_lease_id, a.active_service, a.active_lease_expires_at,
       a.error_type, a.last_error, a.consecutive_failures,
       a.last_checked_at, a.last_refreshed_at, a.last_used_at,
       a.imported_at, a.notes
FROM accounts a
LEFT JOIN groups g ON g.id = a.group_id
`

func (s *Store) GetAccountByEmail(email string) (*Account, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.getAccountByEmailLocked(email)
}

func (s *Store) getAccountByEmailLocked(email string) (*Account, error) {
	target := strings.ToLower(strings.TrimSpace(email))
	if target == "" {
		return nil, sql.ErrNoRows
	}
	row := s.db.QueryRow(accountSelectSQL+` WHERE a.email = ?`, target)
	acc, err := scanAccountRow(row)
	if err != nil {
		return nil, err
	}
	usages, err := s.listServiceUsagesByAccountLocked(acc.ID)
	if err == nil {
		acc.ServiceUsages = usages
	}
	return &acc, nil
}

func (s *Store) listServiceUsagesByAccountLocked(accountID string) ([]ServiceUsage, error) {
	rows, err := s.db.Query(
		`SELECT id, account_id, service, status, lease_id, lease_expires_at, used_by, meta_json, created_at, updated_at
		 FROM account_service_usages WHERE account_id = ? ORDER BY updated_at DESC`, accountID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []ServiceUsage
	for rows.Next() {
		var u ServiceUsage
		if err := rows.Scan(&u.ID, &u.AccountID, &u.Service, &u.Status, &u.LeaseID, &u.LeaseExpiresAt, &u.UsedBy, &u.MetaJSON, &u.CreatedAt, &u.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

func (s *Store) ListAccounts(f AccountFilter) ([]Account, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if f.Page < 1 {
		f.Page = 1
	}
	if f.PageSize <= 0 || f.PageSize > 500 {
		f.PageSize = 50
	}

	var where []string
	var args []any

	if f.GroupID != nil && *f.GroupID > 0 {
		where = append(where, "a.group_id = ?")
		args = append(args, *f.GroupID)
	}
	if st := strings.ToLower(strings.TrimSpace(f.Status)); st != "" && st != "all" {
		if st == "reserved" {
			where = append(where, "a.active_lease_id != ''")
		} else {
			where = append(where, "a.status = ?")
			args = append(args, st)
		}
	}
	if svs := strings.ToLower(strings.TrimSpace(f.SendVerifyStatus)); svs != "" && svs != "all" {
		where = append(where, "a.send_verify_status = ?")
		args = append(args, svs)
	}
	if f.CanSend != nil {
		if *f.CanSend {
			where = append(where, "a.can_send = 1")
		} else {
			where = append(where, "a.can_send = 0")
		}
	}
	if su := strings.ToLower(strings.TrimSpace(f.ServiceUnused)); su != "" {
		where = append(where, `NOT EXISTS (SELECT 1 FROM account_service_usages u WHERE u.account_id = a.id AND u.service = ? AND u.status IN ('used','blocked','reserved'))`)
		args = append(args, su)
	}
	if sud := strings.ToLower(strings.TrimSpace(f.ServiceUsed)); sud != "" {
		where = append(where, `EXISTS (SELECT 1 FROM account_service_usages u WHERE u.account_id = a.id AND u.service = ? AND u.status = 'used')`)
		args = append(args, sud)
	}
	if kw := strings.TrimSpace(f.Keyword); kw != "" {
		like := "%" + strings.ToLower(kw) + "%"
		where = append(where, "(LOWER(a.email) LIKE ? OR LOWER(a.notes) LIKE ? OR LOWER(a.last_error) LIKE ? OR LOWER(a.last_send_error) LIKE ?)")
		args = append(args, like, like, like, like)
	}

	clause := ""
	if len(where) > 0 {
		clause = " WHERE " + strings.Join(where, " AND ")
	}

	var total int
	if err := s.db.QueryRow("SELECT COUNT(*) FROM accounts a"+clause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	offset := (f.Page - 1) * f.PageSize
	queryArgs := append(append([]any{}, args...), f.PageSize, offset)
	rows, err := s.db.Query(accountSelectSQL+clause+" ORDER BY a.imported_at DESC, a.email ASC LIMIT ? OFFSET ?", queryArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	accounts := make([]Account, 0)
	var ids []string
	idxMap := make(map[string]int)
	for rows.Next() {
		acc, err := scanAccountRow(rows)
		if err != nil {
			return nil, 0, err
		}
		idxMap[acc.ID] = len(accounts)
		ids = append(ids, acc.ID)
		accounts = append(accounts, acc)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}

	if len(ids) > 0 {
		ph := strings.Repeat("?,", len(ids))
		ph = ph[:len(ph)-1]
		uArgs := make([]any, len(ids))
		for i, id := range ids {
			uArgs[i] = id
		}
		uRows, err := s.db.Query(
			fmt.Sprintf(`SELECT id, account_id, service, status, lease_id, lease_expires_at, used_by, meta_json, created_at, updated_at
			             FROM account_service_usages WHERE account_id IN (%s) ORDER BY updated_at DESC`, ph),
			uArgs...,
		)
		if err == nil {
			defer uRows.Close()
			for uRows.Next() {
				var u ServiceUsage
				if err := uRows.Scan(&u.ID, &u.AccountID, &u.Service, &u.Status, &u.LeaseID, &u.LeaseExpiresAt, &u.UsedBy, &u.MetaJSON, &u.CreatedAt, &u.UpdatedAt); err == nil {
					if idx, ok := idxMap[u.AccountID]; ok {
						accounts[idx].ServiceUsages = append(accounts[idx].ServiceUsages, u)
					}
				}
			}
		}
	}

	return accounts, total, nil
}

// ImportAccounts imports parsed accounts with conflict policy: "skip" | "update" | "overwrite".
func (s *Store) ImportAccounts(items []ImportAccountInput, groupID int64, conflictPolicy string) (ImportStats, error) {
	if groupID <= 0 {
		groupID = 1
	}
	if conflictPolicy == "" {
		conflictPolicy = "update"
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return ImportStats{}, err
	}
	defer tx.Rollback()

	// Ensure group exists
	var gExists int
	if err := tx.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, groupID).Scan(&gExists); err != nil {
		return ImportStats{}, err
	}
	if gExists == 0 {
		return ImportStats{}, errors.New("目标分组不存在")
	}

	now := NowISO()
	stats := ImportStats{GroupID: groupID}

	for _, item := range items {
		email := strings.ToLower(strings.TrimSpace(item.Email))
		if email == "" || item.ClientID == "" || item.RefreshToken == "" {
			continue
		}
		accID := MakeAccountID(email)
		st := strings.ToLower(strings.TrimSpace(item.Status))
		switch st {
		case StatusAvailable, StatusError, StatusDisabled, StatusUnchecked:
		default:
			st = StatusUnchecked
		}

		var existingID, existingPass, existingStatus string
		err := tx.QueryRow(`SELECT id, password, status FROM accounts WHERE email = ?`, email).Scan(&existingID, &existingPass, &existingStatus)
		if err == sql.ErrNoRows {
			if _, err := tx.Exec(
				`INSERT INTO accounts (id, email, password, client_id, refresh_token, group_id, status, imported_at, notes)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				accID, email, item.Password, item.ClientID, item.RefreshToken, groupID, st, now, item.Notes,
			); err != nil {
				return ImportStats{}, err
			}
			stats.Imported++
			stats.Emails = append(stats.Emails, email)
			if err := migrateLegacyPlatformsTx(tx, accID, item.LegacyPlatforms, now); err != nil {
				return ImportStats{}, err
			}
		} else if err == nil {
			switch conflictPolicy {
			case "skip":
				stats.Skipped++
			case "overwrite":
				if _, err := tx.Exec(
					`UPDATE accounts SET password=?, client_id=?, refresh_token=?, access_token='', access_token_expires_at='',
					 granted_scopes='', can_read=1, can_send=0, send_verify_status='unknown', last_send_error='',
					 group_id=?, status=?, error_type='', last_error='', consecutive_failures=0, notes=?
					 WHERE id=?`,
					item.Password, item.ClientID, item.RefreshToken, groupID, StatusUnchecked, item.Notes, existingID,
				); err != nil {
					return ImportStats{}, err
				}
				stats.Updated++
				stats.Emails = append(stats.Emails, email)
				if err := migrateLegacyPlatformsTx(tx, existingID, item.LegacyPlatforms, now); err != nil {
					return ImportStats{}, err
				}
			default: // "update" - update credentials while keeping statuses and service usages
				pass := item.Password
				if pass == "" {
					pass = existingPass
				}
				if _, err := tx.Exec(
					`UPDATE accounts SET password=?, client_id=?, refresh_token=?, access_token='', access_token_expires_at='', group_id=?
					 WHERE id=?`,
					pass, item.ClientID, item.RefreshToken, groupID, existingID,
				); err != nil {
					return ImportStats{}, err
				}
				stats.Updated++
				stats.Emails = append(stats.Emails, email)
				if err := migrateLegacyPlatformsTx(tx, existingID, item.LegacyPlatforms, now); err != nil {
					return ImportStats{}, err
				}
			}
		} else {
			return ImportStats{}, err
		}
	}

	if err := tx.Commit(); err != nil {
		return ImportStats{}, err
	}
	return stats, nil
}

func migrateLegacyPlatformsTx(tx *sql.Tx, accountID string, platforms map[string]any, now string) error {
	if len(platforms) == 0 {
		return nil
	}
	for svc := range platforms {
		norm := strings.ToLower(strings.TrimSpace(svc))
		if norm == "" {
			continue
		}
		if _, err := tx.Exec(
			`INSERT OR IGNORE INTO account_service_usages (account_id, service, status, used_by, meta_json, created_at, updated_at)
			 VALUES (?, ?, 'used', 'pool.json-import', '{}', ?, ?)`,
			accountID, norm, now, now,
		); err != nil {
			return err
		}
	}
	return nil
}

func (s *Store) UpdateAccountTokensAndHealth(email, newRT, accessToken, expiresAt, scopes string, canRead, canSend bool, sendVerifyStatus, lastSendError, status, errType, lastErr string, checked, refreshed bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	target := strings.ToLower(strings.TrimSpace(email))
	now := NowISO()

	var curRT, curStatus, curSVS string
	var curFail int
	err := s.db.QueryRow(`SELECT refresh_token, status, send_verify_status, consecutive_failures FROM accounts WHERE email = ?`, target).
		Scan(&curRT, &curStatus, &curSVS, &curFail)
	if err != nil {
		return err
	}

	if newRT == "" {
		newRT = curRT
	}
	if status == "" {
		status = curStatus
	}
	if sendVerifyStatus == "" {
		sendVerifyStatus = curSVS
	}
	if errType == "" && lastErr == "" {
		curFail = 0
	} else if errType != "" {
		curFail++
	}

	checkedAtSQL := ""
	if checked {
		checkedAtSQL = ", last_checked_at = '" + now + "'"
	}
	refreshedAtSQL := ""
	if refreshed {
		refreshedAtSQL = ", last_refreshed_at = '" + now + "'"
	}

	query := fmt.Sprintf(`
		UPDATE accounts SET
			refresh_token = ?,
			access_token = ?,
			access_token_expires_at = ?,
			granted_scopes = CASE WHEN ? != '' THEN ? ELSE granted_scopes END,
			can_read = ?,
			can_send = ?,
			send_verify_status = ?,
			last_send_error = ?,
			status = ?,
			error_type = ?,
			last_error = ?,
			consecutive_failures = ?
			%s %s
		WHERE email = ?`, checkedAtSQL, refreshedAtSQL)

	cr, cs := 0, 0
	if canRead {
		cr = 1
	}
	if canSend {
		cs = 1
	}
	_, err = s.db.Exec(query,
		newRT, accessToken, expiresAt,
		scopes, scopes,
		cr, cs, sendVerifyStatus, lastSendError,
		status, errType, lastErr, curFail,
		target,
	)
	return err
}

func (s *Store) TouchAccountChecked(email string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec(
		`UPDATE accounts SET last_checked_at = ? WHERE email = ?`,
		NowISO(), strings.ToLower(strings.TrimSpace(email)),
	)
}

func (s *Store) UpdateAccountSendStatus(email, sendVerifyStatus, lastSendError string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(
		`UPDATE accounts SET send_verify_status = ?, last_send_error = ? WHERE email = ?`,
		sendVerifyStatus, lastSendError, strings.ToLower(strings.TrimSpace(email)),
	)
	return err
}

func (s *Store) UpdateAccountFields(email string, groupID *int64, status *string, notes *string, overrideProxyID *int64, clearOverrideProxy bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	target := strings.ToLower(strings.TrimSpace(email))
	var sets []string
	var args []any
	if groupID != nil && *groupID > 0 {
		sets = append(sets, "group_id = ?")
		args = append(args, *groupID)
	}
	if status != nil {
		st := strings.ToLower(strings.TrimSpace(*status))
		switch st {
		case StatusAvailable, StatusDisabled, StatusUnchecked, StatusError:
			sets = append(sets, "status = ?")
			args = append(args, st)
			if st == StatusAvailable {
				sets = append(sets, "error_type = ''", "last_error = ''", "consecutive_failures = 0")
			}
		default:
			return errors.New("无效的账号状态")
		}
	}
	if notes != nil {
		sets = append(sets, "notes = ?")
		args = append(args, *notes)
	}
	if clearOverrideProxy {
		sets = append(sets, "override_proxy_id = NULL")
	} else if overrideProxyID != nil {
		sets = append(sets, "override_proxy_id = ?")
		args = append(args, *overrideProxyID)
	}
	if len(sets) == 0 {
		return nil
	}
	args = append(args, target)
	res, err := s.db.Exec("UPDATE accounts SET "+strings.Join(sets, ", ")+" WHERE email = ?", args...)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) DeleteAccount(email string) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`DELETE FROM accounts WHERE email = ?`, strings.ToLower(strings.TrimSpace(email)))
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) BatchMoveGroup(emails []string, groupID int64) (int64, error) {
	if len(emails) == 0 || groupID <= 0 {
		return 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ph := strings.Repeat("?,", len(emails))
	ph = ph[:len(ph)-1]
	args := make([]any, 0, len(emails)+1)
	args = append(args, groupID)
	for _, e := range emails {
		args = append(args, strings.ToLower(strings.TrimSpace(e)))
	}
	res, err := s.db.Exec(fmt.Sprintf(`UPDATE accounts SET group_id = ? WHERE email IN (%s)`, ph), args...)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) BatchDeleteAccounts(emails []string) (int64, error) {
	if len(emails) == 0 {
		return 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ph := strings.Repeat("?,", len(emails))
	ph = ph[:len(ph)-1]
	args := make([]any, 0, len(emails))
	for _, e := range emails {
		args = append(args, strings.ToLower(strings.TrimSpace(e)))
	}
	res, err := s.db.Exec(fmt.Sprintf(`DELETE FROM accounts WHERE email IN (%s)`, ph), args...)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) BatchUpdateStatus(emails []string, status string) (int64, error) {
	if len(emails) == 0 {
		return 0, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ph := strings.Repeat("?,", len(emails))
	ph = ph[:len(ph)-1]
	args := make([]any, 0, len(emails)+1)
	args = append(args, status)
	for _, e := range emails {
		args = append(args, strings.ToLower(strings.TrimSpace(e)))
	}
	extra := ""
	if status == StatusAvailable {
		extra = ", error_type = '', last_error = '', consecutive_failures = 0"
	}
	res, err := s.db.Exec(fmt.Sprintf(`UPDATE accounts SET status = ?%s WHERE email IN (%s)`, extra, ph), args...)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) PurgeInvalidAccounts(groupID *int64) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if groupID != nil && *groupID > 0 {
		res, err := s.db.Exec(`DELETE FROM accounts WHERE status = 'error' AND group_id = ?`, *groupID)
		if err != nil {
			return 0, err
		}
		return res.RowsAffected()
	}
	res, err := s.db.Exec(`DELETE FROM accounts WHERE status = 'error'`)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) ReleaseAllLeases() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	res, err := tx.Exec(`UPDATE accounts SET active_lease_id='', active_service='', active_lease_expires_at='' WHERE active_lease_id != ''`)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	if _, err := tx.Exec(`DELETE FROM account_service_usages WHERE status = 'reserved'`); err != nil {
		return 0, err
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return n, nil
}

func (s *Store) DeleteServiceUsage(email, service string) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	accID := MakeAccountID(email)
	svc := strings.ToLower(strings.TrimSpace(service))
	res, err := s.db.Exec(`DELETE FROM account_service_usages WHERE account_id = ? AND service = ?`, accID, svc)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) BatchDeleteServiceUsage(emails []string, service string) (int64, error) {
	svc := strings.ToLower(strings.TrimSpace(service))
	if svc == "" {
		return 0, errors.New("service 不能为空")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(emails) == 0 {
		res, err := s.db.Exec(`DELETE FROM account_service_usages WHERE service = ?`, svc)
		if err != nil {
			return 0, err
		}
		return res.RowsAffected()
	}
	ph := strings.Repeat("?,", len(emails))
	ph = ph[:len(ph)-1]
	args := make([]any, 0, len(emails)+1)
	args = append(args, svc)
	for _, e := range emails {
		args = append(args, MakeAccountID(e))
	}
	res, err := s.db.Exec(fmt.Sprintf(`DELETE FROM account_service_usages WHERE service = ? AND account_id IN (%s)`, ph), args...)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *Store) ListTargetAccountsForTask(scope string, groupID *int64, emails []string, staleDays int) ([]Account, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	var where []string
	var args []any

	if len(emails) > 0 {
		ph := strings.Repeat("?,", len(emails))
		ph = ph[:len(ph)-1]
		where = append(where, fmt.Sprintf("a.email IN (%s)", ph))
		for _, e := range emails {
			args = append(args, strings.ToLower(strings.TrimSpace(e)))
		}
	} else {
		if groupID != nil && *groupID > 0 {
			where = append(where, "a.group_id = ?")
			args = append(args, *groupID)
		}
		switch scope {
		case "unchecked":
			where = append(where, "a.status = 'unchecked'")
		case "error":
			where = append(where, "a.status = 'error'")
		case "available":
			where = append(where, "a.status = 'available'")
		case "can_send":
			where = append(where, "a.status = 'available' AND a.can_send = 1")
		case "send_unverified":
			where = append(where, "a.status = 'available' AND a.can_send = 1 AND a.send_verify_status != 'verified'")
		case "stale_refresh":
			cutoff := time.Now().UTC().Add(-time.Duration(staleDays) * 24 * time.Hour).Format(time.RFC3339)
			where = append(where, "a.status = 'available' AND (a.last_refreshed_at = '' OR a.last_refreshed_at < ?)")
			args = append(args, cutoff)
		default: // "all_active"
			where = append(where, "a.status != 'disabled'")
		}
	}

	clause := ""
	if len(where) > 0 {
		clause = " WHERE " + strings.Join(where, " AND ")
	}
	rows, err := s.db.Query(accountSelectSQL+clause+" ORDER BY a.imported_at ASC", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Account
	for rows.Next() {
		acc, err := scanAccountRow(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, acc)
	}
	return out, rows.Err()
}

// SelectAutoSendAccount picks an available account with send capability in a group, honoring hourly/daily limits.
func (s *Store) SelectAutoSendAccount(groupID *int64, requireSendVerified bool, hourlyLimit, dailyLimit int) (*Account, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	var where []string
	var args []any
	where = append(where, "a.status = 'available'", "a.can_send = 1", "a.send_verify_status != 'send_blocked'")
	if requireSendVerified {
		where = append(where, "a.send_verify_status = 'verified'")
	}
	if groupID != nil && *groupID > 0 {
		where = append(where, "a.group_id = ?")
		args = append(args, *groupID)
	}

	rows, err := s.db.Query(accountSelectSQL+" WHERE "+strings.Join(where, " AND ")+" ORDER BY a.last_used_at ASC, a.imported_at ASC LIMIT 50", args...)
	if err != nil {
		return nil, err
	}
	var candidates []Account
	for rows.Next() {
		acc, err := scanAccountRow(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		candidates = append(candidates, acc)
	}
	rows.Close()

	if len(candidates) == 0 {
		return nil, sql.ErrNoRows
	}

	hourAgo := time.Now().UTC().Add(-1 * time.Hour).Format(time.RFC3339)
	dayAgo := time.Now().UTC().Add(-24 * time.Hour).Format(time.RFC3339)

	for i := range candidates {
		acc := candidates[i]
		if hourlyLimit > 0 {
			var hc int
			_ = s.db.QueryRow(`SELECT COUNT(*) FROM mail_logs WHERE email = ? AND direction = 'outbound' AND status = 'sent' AND created_at >= ?`, acc.Email, hourAgo).Scan(&hc)
			if hc >= hourlyLimit {
				continue
			}
		}
		if dailyLimit > 0 {
			var dc int
			_ = s.db.QueryRow(`SELECT COUNT(*) FROM mail_logs WHERE email = ? AND direction = 'outbound' AND status = 'sent' AND created_at >= ?`, acc.Email, dayAgo).Scan(&dc)
			if dc >= dailyLimit {
				continue
			}
		}
		return &acc, nil
	}
	return nil, errors.New("可用发件邮箱均已达到每小时/每日发件频控上限")
}
