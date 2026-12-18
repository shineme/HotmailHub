package store

import (
	"database/sql"
	"errors"
	"math"
	"strings"
)

func roundPct(num, den int) float64 {
	if den <= 0 {
		return 0
	}
	return math.Round((float64(num)*100.0/float64(den))*10) / 10
}

func (s *Store) ListGroups(service string) ([]Group, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	svc := NormalizeService(service)
	rows, err := s.db.Query(
		`SELECT id, name, description, color, default_proxy_id, proxy_mode, default_lease_sec, auto_keepalive, keepalive_interval_days, created_at
		 FROM groups ORDER BY id ASC`,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Group
	for rows.Next() {
		var g Group
		var proxyID sql.NullInt64
		var keepalive int
		if err := rows.Scan(&g.ID, &g.Name, &g.Description, &g.Color, &proxyID, &g.ProxyMode, &g.DefaultLeaseSec, &keepalive, &g.KeepaliveIntervalDays, &g.CreatedAt); err != nil {
			return nil, err
		}
		if proxyID.Valid {
			v := proxyID.Int64
			g.DefaultProxyID = &v
		}
		g.AutoKeepalive = keepalive == 1
		out = append(out, g)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Collect configured task types + any dynamic service usages
	type svcMeta struct {
		code  string
		name  string
		color string
	}
	var svcOrder []string
	svcMap := make(map[string]svcMeta)
	stRows, err := s.db.Query(`SELECT code, name, color FROM service_types ORDER BY id ASC`)
	if err == nil {
		for stRows.Next() {
			var c, n, col string
			if err := stRows.Scan(&c, &n, &col); err == nil && c != "" {
				svcOrder = append(svcOrder, c)
				svcMap[c] = svcMeta{code: c, name: n, color: col}
			}
		}
		stRows.Close()
	}
	uRows, err := s.db.Query(`SELECT DISTINCT service FROM account_service_usages ORDER BY service ASC`)
	if err == nil {
		for uRows.Next() {
			var c string
			if err := uRows.Scan(&c); err == nil && c != "" {
				if _, exists := svcMap[c]; !exists {
					svcOrder = append(svcOrder, c)
					svcMap[c] = svcMeta{code: c, name: c, color: "#94a3b8"}
				}
			}
		}
		uRows.Close()
	}

	for i := range out {
		gid := out[i].ID
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE group_id = ?`, gid).Scan(&out[i].TotalCount)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE group_id = ? AND status = 'available'`, gid).Scan(&out[i].AvailableCount)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE group_id = ? AND status = 'available' AND can_send = 1 AND send_verify_status != 'send_blocked'`, gid).Scan(&out[i].CanSendCount)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE group_id = ? AND status = 'error'`, gid).Scan(&out[i].ErrorCount)
		out[i].AvailablePct = roundPct(out[i].AvailableCount, out[i].TotalCount)

		statsList := make([]GroupServiceStat, 0, len(svcOrder))
		for _, code := range svcOrder {
			meta := svcMap[code]
			var used, reserved, blocked, rem int
			_ = s.db.QueryRow(
				`SELECT COUNT(*) FROM account_service_usages u JOIN accounts a ON a.id = u.account_id
				 WHERE a.group_id = ? AND u.service = ? AND u.status = 'used'`, gid, code,
			).Scan(&used)
			_ = s.db.QueryRow(
				`SELECT COUNT(*) FROM account_service_usages u JOIN accounts a ON a.id = u.account_id
				 WHERE a.group_id = ? AND u.service = ? AND u.status = 'reserved'`, gid, code,
			).Scan(&reserved)
			_ = s.db.QueryRow(
				`SELECT COUNT(*) FROM account_service_usages u JOIN accounts a ON a.id = u.account_id
				 WHERE a.group_id = ? AND u.service = ? AND u.status = 'blocked'`, gid, code,
			).Scan(&blocked)
			_ = s.db.QueryRow(
				`SELECT COUNT(*) FROM accounts a
				 WHERE a.group_id = ? AND a.status = 'available' AND a.active_lease_id = ''
				   AND NOT EXISTS (SELECT 1 FROM account_service_usages u WHERE u.account_id = a.id AND u.service = ? AND u.status IN ('used','blocked','reserved'))`,
				gid, code,
			).Scan(&rem)
			statsList = append(statsList, GroupServiceStat{
				Code:      meta.code,
				Name:      meta.name,
				Color:     meta.color,
				Used:      used,
				Reserved:  reserved,
				Blocked:   blocked,
				Remaining: rem,
			})
		}
		out[i].ServiceStats = statsList

		if svc != "" {
			var rem int
			_ = s.db.QueryRow(
				`SELECT COUNT(*) FROM accounts a
				 WHERE a.group_id = ? AND a.status = 'available' AND a.active_lease_id = ''
				   AND NOT EXISTS (SELECT 1 FROM account_service_usages u WHERE u.account_id = a.id AND u.service = ? AND u.status IN ('used','blocked','reserved'))`,
				gid, svc,
			).Scan(&rem)
			out[i].ServiceRemaining = &rem
		}
	}
	return out, nil
}

func (s *Store) GetGroupByNameOrID(nameOrID string) (*Group, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v := strings.TrimSpace(nameOrID)
	if v == "" {
		return nil, sql.ErrNoRows
	}
	var g Group
	var proxyID sql.NullInt64
	var keepalive int
	err := s.db.QueryRow(
		`SELECT id, name, description, color, default_proxy_id, proxy_mode, default_lease_sec, auto_keepalive, keepalive_interval_days, created_at
		 FROM groups WHERE name = ? OR CAST(id AS TEXT) = ? LIMIT 1`,
		v, v,
	).Scan(&g.ID, &g.Name, &g.Description, &g.Color, &proxyID, &g.ProxyMode, &g.DefaultLeaseSec, &keepalive, &g.KeepaliveIntervalDays, &g.CreatedAt)
	if err != nil {
		return nil, err
	}
	if proxyID.Valid {
		p := proxyID.Int64
		g.DefaultProxyID = &p
	}
	g.AutoKeepalive = keepalive == 1
	return &g, nil
}

func (s *Store) CreateGroup(g Group) (*Group, error) {
	name := strings.TrimSpace(g.Name)
	if name == "" {
		return nil, errors.New("分组名称不能为空")
	}
	if g.Color == "" {
		g.Color = "#8ab4ff"
	}
	if g.ProxyMode == "" {
		g.ProxyMode = ProxyModeFollowGlobal
	}
	if g.DefaultLeaseSec <= 0 {
		g.DefaultLeaseSec = 300
	}
	if g.KeepaliveIntervalDays <= 0 {
		g.KeepaliveIntervalDays = 30
	}
	now := NowISO()
	ka := 0
	if g.AutoKeepalive {
		ka = 1
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	res, err := s.db.Exec(
		`INSERT INTO groups (name, description, color, default_proxy_id, proxy_mode, default_lease_sec, auto_keepalive, keepalive_interval_days, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		name, g.Description, g.Color, g.DefaultProxyID, g.ProxyMode, g.DefaultLeaseSec, ka, g.KeepaliveIntervalDays, now,
	)
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	g.ID = id
	g.Name = name
	g.CreatedAt = now
	return &g, nil
}

func (s *Store) UpdateGroup(id int64, g Group) (*Group, error) {
	name := strings.TrimSpace(g.Name)
	if name == "" {
		return nil, errors.New("分组名称不能为空")
	}
	if g.Color == "" {
		g.Color = "#f5c26b"
	}
	if g.ProxyMode == "" {
		g.ProxyMode = ProxyModeFollowGlobal
	}
	if g.DefaultLeaseSec <= 0 {
		g.DefaultLeaseSec = 300
	}
	if g.KeepaliveIntervalDays <= 0 {
		g.KeepaliveIntervalDays = 30
	}
	ka := 0
	if g.AutoKeepalive {
		ka = 1
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	res, err := s.db.Exec(
		`UPDATE groups SET name=?, description=?, color=?, default_proxy_id=?, proxy_mode=?, default_lease_sec=?, auto_keepalive=?, keepalive_interval_days=? WHERE id=?`,
		name, g.Description, g.Color, g.DefaultProxyID, g.ProxyMode, g.DefaultLeaseSec, ka, g.KeepaliveIntervalDays, id,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	g.ID = id
	g.Name = name
	return &g, nil
}

func (s *Store) DeleteGroup(id int64, deleteAccounts bool) error {
	if id == 1 {
		return errors.New("默认分组不可删除")
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if deleteAccounts {
		if _, err := tx.Exec(`DELETE FROM accounts WHERE group_id = ?`, id); err != nil {
			return err
		}
	} else {
		if _, err := tx.Exec(`UPDATE accounts SET group_id = 1 WHERE group_id = ?`, id); err != nil {
			return err
		}
	}

	res, err := tx.Exec(`DELETE FROM groups WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return tx.Commit()
}
