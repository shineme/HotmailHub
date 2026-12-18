package store

import (
	"database/sql"
	"encoding/json"
	"strings"
)

func (s *Store) GetAuthConfig() (AuthConfig, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var cfg AuthConfig
	var enabled int
	var rcJSON string
	err := s.db.QueryRow(
		`SELECT totp_secret, totp_enabled, last_used_step, recovery_codes_json, session_ttl_hours, bound_at
		 FROM auth_config WHERE id = 1`,
	).Scan(&cfg.TOTPSecret, &enabled, &cfg.LastUsedStep, &rcJSON, &cfg.SessionTTLHours, &cfg.BoundAt)
	if err != nil {
		return AuthConfig{}, err
	}
	cfg.TOTPEnabled = enabled == 1
	_ = json.Unmarshal([]byte(rcJSON), &cfg.RecoveryCodes)
	if cfg.RecoveryCodes == nil {
		cfg.RecoveryCodes = []string{}
	}
	if cfg.SessionTTLHours <= 0 {
		cfg.SessionTTLHours = 168
	}
	return cfg, nil
}

func (s *Store) SaveTOTPBinding(secret string, recoveryCodes []string, lastStep int64) error {
	rcJSON, _ := json.Marshal(recoveryCodes)
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(
		`UPDATE auth_config SET totp_secret=?, totp_enabled=1, last_used_step=?, recovery_codes_json=?, bound_at=? WHERE id=1`,
		secret, lastStep, string(rcJSON), NowISO(),
	)
	return err
}

func (s *Store) UpdateLastUsedStep(step int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`UPDATE auth_config SET last_used_step = ? WHERE id = 1`, step)
	return err
}

func (s *Store) UpdateRecoveryCodes(codes []string) error {
	rcJSON, _ := json.Marshal(codes)
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`UPDATE auth_config SET recovery_codes_json = ? WHERE id = 1`, string(rcJSON))
	return err
}

func (s *Store) UpdateSessionTTL(hours int) error {
	if hours <= 0 {
		hours = 168
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`UPDATE auth_config SET session_ttl_hours = ? WHERE id = 1`, hours)
	return err
}

func (s *Store) ResetTOTP() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE auth_config SET totp_secret='', totp_enabled=0, last_used_step=0, recovery_codes_json='[]', bound_at='' WHERE id=1`); err != nil {
		return err
	}
	if _, err := tx.Exec(`DELETE FROM sessions`); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) CreateSession(sess Session) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(
		`INSERT INTO sessions (token, expires_at, created_at, ip, user_agent) VALUES (?, ?, ?, ?, ?)`,
		sess.Token, sess.ExpiresAt, sess.CreatedAt, sess.IP, sess.UserAgent,
	)
	return err
}

func (s *Store) GetSession(token string) (*Session, error) {
	t := strings.TrimSpace(token)
	if t == "" {
		return nil, sql.ErrNoRows
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var sess Session
	err := s.db.QueryRow(`SELECT token, expires_at, created_at, ip, user_agent FROM sessions WHERE token = ?`, t).
		Scan(&sess.Token, &sess.ExpiresAt, &sess.CreatedAt, &sess.IP, &sess.UserAgent)
	if err != nil {
		return nil, err
	}
	return &sess, nil
}

func (s *Store) DeleteSession(token string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM sessions WHERE token = ?`, strings.TrimSpace(token))
	return err
}

func (s *Store) DeleteAllSessions() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`DELETE FROM sessions`)
	return err
}
