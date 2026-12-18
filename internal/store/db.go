package store

import (
	"crypto/sha1"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	_ "modernc.org/sqlite"
)

// Store wraps SQLite persistence with safe write serialization.
type Store struct {
	db     *sql.DB
	dbPath string
	mu     sync.Mutex
}

func MakeAccountID(email string) string {
	sum := sha1.Sum([]byte(strings.ToLower(strings.TrimSpace(email))))
	return hex.EncodeToString(sum[:])[:12]
}

// Open initializes the SQLite database in WAL mode with 0600 permissions.
func Open(dataDir string) (*Store, error) {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	dbPath := filepath.Join(dataDir, "hotmailhub.db")

	// Pre-create file with 0600 so plaintext tokens stay readable only by owner.
	if _, err := os.Stat(dbPath); os.IsNotExist(err) {
		f, ferr := os.OpenFile(dbPath, os.O_CREATE|os.O_RDWR, 0o600)
		if ferr != nil {
			return nil, fmt.Errorf("create db file: %w", ferr)
		}
		_ = f.Close()
	} else {
		_ = os.Chmod(dbPath, 0o600)
	}

	dsn := fmt.Sprintf("file:%s?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=foreign_keys(ON)&_pragma=synchronous(NORMAL)", filepath.ToSlash(dbPath))
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	// Single connection eliminates SQLITE_BUSY under concurrent claim/check goroutines.
	db.SetMaxOpenConns(1)
	db.SetMaxIdleConns(1)

	s := &Store{db: db, dbPath: dbPath}
	if err := s.migrate(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("migrate sqlite: %w", err)
	}
	return s, nil
}

func (s *Store) Close() error {
	if s.db != nil {
		_, _ = s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE);`)
		return s.db.Close()
	}
	return nil
}

func (s *Store) DBPath() string {
	return s.dbPath
}

func (s *Store) Checkpoint() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(`PRAGMA wal_checkpoint(TRUNCATE);`)
	return err
}

func (s *Store) migrate() error {
	schema := `
CREATE TABLE IF NOT EXISTS groups (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL UNIQUE,
	description TEXT NOT NULL DEFAULT '',
	color TEXT NOT NULL DEFAULT '#f5c26b',
	default_proxy_id INTEGER NULL,
	proxy_mode TEXT NOT NULL DEFAULT 'follow_global',
	default_lease_sec INTEGER NOT NULL DEFAULT 300,
	auto_keepalive INTEGER NOT NULL DEFAULT 1,
	keepalive_interval_days INTEGER NOT NULL DEFAULT 30,
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proxies (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	protocol TEXT NOT NULL DEFAULT 'socks5',
	raw_url TEXT NOT NULL,
	rotate_session INTEGER NOT NULL DEFAULT 1,
	enabled INTEGER NOT NULL DEFAULT 1,
	last_exit_ip TEXT NOT NULL DEFAULT '',
	last_latency_ms INTEGER NOT NULL DEFAULT 0,
	status TEXT NOT NULL DEFAULT 'unknown',
	last_tested_at TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
	id TEXT PRIMARY KEY,
	email TEXT NOT NULL UNIQUE,
	password TEXT NOT NULL DEFAULT '',
	client_id TEXT NOT NULL,
	refresh_token TEXT NOT NULL,
	access_token TEXT NOT NULL DEFAULT '',
	access_token_expires_at TEXT NOT NULL DEFAULT '',
	granted_scopes TEXT NOT NULL DEFAULT '',
	can_read INTEGER NOT NULL DEFAULT 1,
	can_send INTEGER NOT NULL DEFAULT 0,
	send_verify_status TEXT NOT NULL DEFAULT 'unknown',
	last_send_error TEXT NOT NULL DEFAULT '',
	group_id INTEGER NOT NULL DEFAULT 1 REFERENCES groups(id),
	override_proxy_id INTEGER NULL,
	status TEXT NOT NULL DEFAULT 'unchecked',
	active_lease_id TEXT NOT NULL DEFAULT '',
	active_service TEXT NOT NULL DEFAULT '',
	active_lease_expires_at TEXT NOT NULL DEFAULT '',
	error_type TEXT NOT NULL DEFAULT '',
	last_error TEXT NOT NULL DEFAULT '',
	consecutive_failures INTEGER NOT NULL DEFAULT 0,
	last_checked_at TEXT NOT NULL DEFAULT '',
	last_refreshed_at TEXT NOT NULL DEFAULT '',
	last_used_at TEXT NOT NULL DEFAULT '',
	imported_at TEXT NOT NULL,
	notes TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_accounts_group_status ON accounts(group_id, status);
CREATE INDEX IF NOT EXISTS idx_accounts_status ON accounts(status);
CREATE INDEX IF NOT EXISTS idx_accounts_send ON accounts(can_send, send_verify_status);
CREATE INDEX IF NOT EXISTS idx_accounts_lease ON accounts(active_lease_id, active_lease_expires_at);

CREATE TABLE IF NOT EXISTS account_service_usages (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
	service TEXT NOT NULL,
	status TEXT NOT NULL,
	lease_id TEXT NOT NULL DEFAULT '',
	lease_expires_at TEXT NOT NULL DEFAULT '',
	used_by TEXT NOT NULL DEFAULT '',
	meta_json TEXT NOT NULL DEFAULT '{}',
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	UNIQUE(account_id, service)
);

CREATE INDEX IF NOT EXISTS idx_asu_service_status ON account_service_usages(service, status);
CREATE INDEX IF NOT EXISTS idx_asu_lease ON account_service_usages(status, lease_expires_at);

CREATE TABLE IF NOT EXISTS tasks (
	id TEXT PRIMARY KEY,
	type TEXT NOT NULL,
	status TEXT NOT NULL,
	params_json TEXT NOT NULL DEFAULT '{}',
	total INTEGER NOT NULL DEFAULT 0,
	processed INTEGER NOT NULL DEFAULT 0,
	success_count INTEGER NOT NULL DEFAULT 0,
	fail_count INTEGER NOT NULL DEFAULT 0,
	skipped_count INTEGER NOT NULL DEFAULT 0,
	logs_json TEXT NOT NULL DEFAULT '[]',
	started_at TEXT NOT NULL,
	finished_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS api_keys (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	name TEXT NOT NULL,
	key_prefix TEXT NOT NULL,
	key_value TEXT NOT NULL UNIQUE,
	allowed_group_ids_json TEXT NOT NULL DEFAULT '[]',
	allowed_services_json TEXT NOT NULL DEFAULT '[]',
	permissions_json TEXT NOT NULL DEFAULT '[]',
	rate_limit_rpm INTEGER NOT NULL DEFAULT 120,
	enabled INTEGER NOT NULL DEFAULT 1,
	last_used_at TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_config (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	totp_secret TEXT NOT NULL DEFAULT '',
	totp_enabled INTEGER NOT NULL DEFAULT 0,
	last_used_step INTEGER NOT NULL DEFAULT 0,
	recovery_codes_json TEXT NOT NULL DEFAULT '[]',
	session_ttl_hours INTEGER NOT NULL DEFAULT 168,
	bound_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS sessions (
	token TEXT PRIMARY KEY,
	expires_at TEXT NOT NULL,
	created_at TEXT NOT NULL,
	ip TEXT NOT NULL DEFAULT '',
	user_agent TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS mail_logs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	account_id TEXT NOT NULL DEFAULT '',
	email TEXT NOT NULL DEFAULT '',
	direction TEXT NOT NULL,
	recipient TEXT NOT NULL DEFAULT '',
	subject TEXT NOT NULL DEFAULT '',
	status TEXT NOT NULL,
	error_msg TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_mail_logs_created ON mail_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_mail_logs_email_dir ON mail_logs(email, direction, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	actor_type TEXT NOT NULL,
	actor_id TEXT NOT NULL DEFAULT '',
	action TEXT NOT NULL,
	target TEXT NOT NULL DEFAULT '',
	http_status INTEGER NOT NULL DEFAULT 200,
	detail TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at);

CREATE TABLE IF NOT EXISTS system_settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS service_types (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	code TEXT NOT NULL UNIQUE,
	name TEXT NOT NULL,
	color TEXT NOT NULL DEFAULT '#f5c26b',
	description TEXT NOT NULL DEFAULT '',
	default_lease_sec INTEGER NOT NULL DEFAULT 300,
	need_send_default INTEGER NOT NULL DEFAULT 0,
	enabled INTEGER NOT NULL DEFAULT 1,
	created_at TEXT NOT NULL
);
`
	if _, err := s.db.Exec(schema); err != nil {
		return err
	}

	now := NowISO()
	// Seed default group id=1
	if _, err := s.db.Exec(
		`INSERT OR IGNORE INTO groups (id, name, description, color, proxy_mode, default_lease_sec, auto_keepalive, keepalive_interval_days, created_at)
		 VALUES (1, 'default', '默认分组', '#f5c26b', 'follow_global', 300, 1, 30, ?)`,
		now,
	); err != nil {
		return err
	}

	// Seed default task types (devin, cursor)
	if _, err := s.db.Exec(
		`INSERT OR IGNORE INTO service_types (code, name, color, description, default_lease_sec, need_send_default, enabled, created_at)
		 VALUES
		 ('devin', 'Devin 注册', '#f5c26b', 'Devin AI 自动化注册与验证', 300, 0, 1, ?),
		 ('cursor', 'Cursor 注册', '#7db1ff', 'Cursor 编辑器注册与验证', 300, 0, 1, ?)`,
		now, now,
	); err != nil {
		return err
	}

	// Seed auth_config row id=1
	if _, err := s.db.Exec(
		`INSERT OR IGNORE INTO auth_config (id, totp_secret, totp_enabled, last_used_step, recovery_codes_json, session_ttl_hours, bound_at)
		 VALUES (1, '', 0, 0, '[]', 168, '')`,
	); err != nil {
		return err
	}

	// Seed default system_settings if absent
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM system_settings WHERE key = 'core'`).Scan(&count); err != nil {
		return err
	}
	if count == 0 {
		raw, _ := json.Marshal(DefaultSettings())
		if _, err := s.db.Exec(`INSERT INTO system_settings (key, value) VALUES ('core', ?)`, string(raw)); err != nil {
			return err
		}
	}
	return nil
}
