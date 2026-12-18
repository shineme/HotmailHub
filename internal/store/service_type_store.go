package store

import (
	"database/sql"
	"errors"
	"regexp"
	"strings"
)

var validServiceCodeRe = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)

func ValidateServiceCode(code string) (string, error) {
	norm := NormalizeService(code)
	if !validServiceCodeRe.MatchString(norm) {
		return "", errors.New("任务类型标识仅支持 1–32 位小写字母、数字、下划线或连字符（如 devin、cursor、openai_v2）")
	}
	return norm, nil
}

func (s *Store) ListServiceTypes(onlyEnabled bool) ([]ServiceType, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	query := `SELECT id, code, name, color, description, default_lease_sec, need_send_default, enabled, created_at FROM service_types`
	if onlyEnabled {
		query += ` WHERE enabled = 1`
	}
	query += ` ORDER BY id ASC`

	rows, err := s.db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]ServiceType, 0)
	for rows.Next() {
		var st ServiceType
		var ns, en int
		if err := rows.Scan(&st.ID, &st.Code, &st.Name, &st.Color, &st.Description, &st.DefaultLeaseSec, &ns, &en, &st.CreatedAt); err != nil {
			return nil, err
		}
		st.NeedSendDefault = ns == 1
		st.Enabled = en == 1
		out = append(out, st)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	for i := range out {
		code := out[i].Code
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM account_service_usages WHERE service = ? AND status = 'used'`, code).Scan(&out[i].UsedCount)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM account_service_usages WHERE service = ? AND status = 'reserved'`, code).Scan(&out[i].ReservedCount)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM account_service_usages WHERE service = ? AND status = 'blocked'`, code).Scan(&out[i].BlockedCount)
		_ = s.db.QueryRow(
			`SELECT COUNT(*) FROM accounts a
			 WHERE a.status = 'available' AND a.active_lease_id = ''
			   AND NOT EXISTS (SELECT 1 FROM account_service_usages u WHERE u.account_id = a.id AND u.service = ? AND u.status IN ('used','blocked','reserved'))`,
			code,
		).Scan(&out[i].RemainingCount)
	}
	return out, nil
}

func (s *Store) GetServiceTypeByCode(code string) (*ServiceType, error) {
	norm := NormalizeService(code)
	if norm == "" {
		return nil, sql.ErrNoRows
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var st ServiceType
	var ns, en int
	err := s.db.QueryRow(
		`SELECT id, code, name, color, description, default_lease_sec, need_send_default, enabled, created_at
		 FROM service_types WHERE code = ?`, norm,
	).Scan(&st.ID, &st.Code, &st.Name, &st.Color, &st.Description, &st.DefaultLeaseSec, &ns, &en, &st.CreatedAt)
	if err != nil {
		return nil, err
	}
	st.NeedSendDefault = ns == 1
	st.Enabled = en == 1
	return &st, nil
}

func (s *Store) CreateServiceType(st ServiceType) (*ServiceType, error) {
	code, err := ValidateServiceCode(st.Code)
	if err != nil {
		return nil, err
	}
	name := strings.TrimSpace(st.Name)
	if name == "" {
		name = code
	}
	if st.Color == "" {
		st.Color = "#f5c26b"
	}
	if st.DefaultLeaseSec <= 0 {
		st.DefaultLeaseSec = 300
	}
	ns, en := 0, 1
	if st.NeedSendDefault {
		ns = 1
	}
	if !st.Enabled {
		// Default enabled on creation unless explicitly toggled later
		en = 1
		st.Enabled = true
	}
	now := NowISO()

	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(
		`INSERT INTO service_types (code, name, color, description, default_lease_sec, need_send_default, enabled, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		code, name, st.Color, strings.TrimSpace(st.Description), st.DefaultLeaseSec, ns, en, now,
	)
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	st.ID = id
	st.Code = code
	st.Name = name
	st.CreatedAt = now
	return &st, nil
}

func (s *Store) UpdateServiceType(id int64, st ServiceType) (*ServiceType, error) {
	name := strings.TrimSpace(st.Name)
	if name == "" {
		return nil, errors.New("任务类型名称不能为空")
	}
	if st.Color == "" {
		st.Color = "#f5c26b"
	}
	if st.DefaultLeaseSec <= 0 {
		st.DefaultLeaseSec = 300
	}
	ns, en := 0, 0
	if st.NeedSendDefault {
		ns = 1
	}
	if st.Enabled {
		en = 1
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	var curCode string
	if err := s.db.QueryRow(`SELECT code FROM service_types WHERE id = ?`, id).Scan(&curCode); err != nil {
		return nil, err
	}
	res, err := s.db.Exec(
		`UPDATE service_types SET name=?, color=?, description=?, default_lease_sec=?, need_send_default=?, enabled=? WHERE id=?`,
		name, st.Color, strings.TrimSpace(st.Description), st.DefaultLeaseSec, ns, en, id,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	st.ID = id
	st.Code = curCode
	st.Name = name
	return &st, nil
}

func (s *Store) DeleteServiceType(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`DELETE FROM service_types WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}
