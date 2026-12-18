package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// ---------- Proxies ----------

func (s *Store) ListProxies() ([]ProxyNode, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT id, name, protocol, raw_url, rotate_session, enabled, last_exit_ip, last_latency_ms, status, last_tested_at, created_at FROM proxies ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ProxyNode, 0)
	for rows.Next() {
		var p ProxyNode
		var rot, en int
		if err := rows.Scan(&p.ID, &p.Name, &p.Protocol, &p.RawURL, &rot, &en, &p.LastExitIP, &p.LastLatencyMs, &p.Status, &p.LastTestedAt, &p.CreatedAt); err != nil {
			return nil, err
		}
		p.RotateSession = rot == 1
		p.Enabled = en == 1
		out = append(out, p)
	}
	return out, rows.Err()
}

func (s *Store) GetProxy(id int64) (*ProxyNode, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var p ProxyNode
	var rot, en int
	err := s.db.QueryRow(`SELECT id, name, protocol, raw_url, rotate_session, enabled, last_exit_ip, last_latency_ms, status, last_tested_at, created_at FROM proxies WHERE id = ?`, id).
		Scan(&p.ID, &p.Name, &p.Protocol, &p.RawURL, &rot, &en, &p.LastExitIP, &p.LastLatencyMs, &p.Status, &p.LastTestedAt, &p.CreatedAt)
	if err != nil {
		return nil, err
	}
	p.RotateSession = rot == 1
	p.Enabled = en == 1
	return &p, nil
}

func (s *Store) CreateProxy(p ProxyNode) (*ProxyNode, error) {
	if strings.TrimSpace(p.Name) == "" {
		p.Name = "Proxy"
	}
	if strings.TrimSpace(p.RawURL) == "" {
		return nil, errors.New("代理地址不能为空")
	}
	if p.Protocol == "" {
		p.Protocol = "socks5"
	}
	rot, en := 0, 0
	if p.RotateSession {
		rot = 1
	}
	if p.Enabled {
		en = 1
	}
	now := NowISO()

	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(
		`INSERT INTO proxies (name, protocol, raw_url, rotate_session, enabled, status, created_at) VALUES (?, ?, ?, ?, ?, 'unknown', ?)`,
		strings.TrimSpace(p.Name), p.Protocol, strings.TrimSpace(p.RawURL), rot, en, now,
	)
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	p.ID = id
	p.Status = "unknown"
	p.CreatedAt = now
	return &p, nil
}

func (s *Store) UpdateProxy(id int64, p ProxyNode) (*ProxyNode, error) {
	rot, en := 0, 0
	if p.RotateSession {
		rot = 1
	}
	if p.Enabled {
		en = 1
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(
		`UPDATE proxies SET name=?, protocol=?, raw_url=?, rotate_session=?, enabled=? WHERE id=?`,
		strings.TrimSpace(p.Name), p.Protocol, strings.TrimSpace(p.RawURL), rot, en, id,
	)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil, sql.ErrNoRows
	}
	p.ID = id
	return &p, nil
}

func (s *Store) UpdateProxyTestResult(id int64, ok bool, exitIP string, latencyMs int) error {
	st := "error"
	if ok {
		st = "healthy"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(
		`UPDATE proxies SET status=?, last_exit_ip=?, last_latency_ms=?, last_tested_at=? WHERE id=?`,
		st, exitIP, latencyMs, NowISO(), id,
	)
	return err
}

func (s *Store) DeleteProxy(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec(`UPDATE groups SET default_proxy_id = NULL WHERE default_proxy_id = ?`, id)
	_, _ = s.db.Exec(`UPDATE accounts SET override_proxy_id = NULL WHERE override_proxy_id = ?`, id)
	res, err := s.db.Exec(`DELETE FROM proxies WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ---------- API Keys ----------

func (s *Store) ListAPIKeys() ([]APIKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT id, name, key_prefix, key_value, allowed_group_ids_json, allowed_services_json, permissions_json, rate_limit_rpm, enabled, last_used_at, created_at FROM api_keys ORDER BY id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]APIKey, 0)
	for rows.Next() {
		k, err := scanAPIKey(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func scanAPIKey(sc interface{ Scan(...any) error }) (APIKey, error) {
	var k APIKey
	var gJSON, sJSON, pJSON string
	var en int
	if err := sc.Scan(&k.ID, &k.Name, &k.KeyPrefix, &k.KeyValue, &gJSON, &sJSON, &pJSON, &k.RateLimitRPM, &en, &k.LastUsedAt, &k.CreatedAt); err != nil {
		return APIKey{}, err
	}
	k.Enabled = en == 1
	_ = json.Unmarshal([]byte(gJSON), &k.AllowedGroupIDs)
	_ = json.Unmarshal([]byte(sJSON), &k.AllowedServices)
	_ = json.Unmarshal([]byte(pJSON), &k.Permissions)
	if k.AllowedGroupIDs == nil {
		k.AllowedGroupIDs = []int64{}
	}
	if k.AllowedServices == nil {
		k.AllowedServices = []string{}
	}
	if k.Permissions == nil {
		k.Permissions = []string{}
	}
	return k, nil
}

func (s *Store) GetAPIKeyByValue(val string) (*APIKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	row := s.db.QueryRow(`SELECT id, name, key_prefix, key_value, allowed_group_ids_json, allowed_services_json, permissions_json, rate_limit_rpm, enabled, last_used_at, created_at FROM api_keys WHERE key_value = ?`, strings.TrimSpace(val))
	k, err := scanAPIKey(row)
	if err != nil {
		return nil, err
	}
	return &k, nil
}

func (s *Store) CreateAPIKey(k APIKey) (*APIKey, error) {
	if strings.TrimSpace(k.Name) == "" {
		return nil, errors.New("API Key 名称不能为空")
	}
	if k.RateLimitRPM <= 0 {
		k.RateLimitRPM = 120
	}
	if len(k.Permissions) == 0 {
		k.Permissions = []string{"emails:claim", "emails:read", "emails:send", "emails:manage"}
	}
	gJSON, _ := json.Marshal(k.AllowedGroupIDs)
	sJSON, _ := json.Marshal(k.AllowedServices)
	pJSON, _ := json.Marshal(k.Permissions)
	en := 0
	if k.Enabled {
		en = 1
	}
	now := NowISO()

	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(
		`INSERT INTO api_keys (name, key_prefix, key_value, allowed_group_ids_json, allowed_services_json, permissions_json, rate_limit_rpm, enabled, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		strings.TrimSpace(k.Name), k.KeyPrefix, k.KeyValue, string(gJSON), string(sJSON), string(pJSON), k.RateLimitRPM, en, now,
	)
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	k.ID = id
	k.CreatedAt = now
	return &k, nil
}

func (s *Store) UpdateAPIKey(id int64, k APIKey) error {
	gJSON, _ := json.Marshal(k.AllowedGroupIDs)
	sJSON, _ := json.Marshal(k.AllowedServices)
	pJSON, _ := json.Marshal(k.Permissions)
	en := 0
	if k.Enabled {
		en = 1
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(
		`UPDATE api_keys SET name=?, allowed_group_ids_json=?, allowed_services_json=?, permissions_json=?, rate_limit_rpm=?, enabled=? WHERE id=?`,
		strings.TrimSpace(k.Name), string(gJSON), string(sJSON), string(pJSON), k.RateLimitRPM, en, id,
	)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

func (s *Store) TouchAPIKeyUsed(id int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`, NowISO(), id)
}

func (s *Store) DeleteAPIKey(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(`DELETE FROM api_keys WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return sql.ErrNoRows
	}
	return nil
}

// ---------- System Settings ----------

func (s *Store) GetSettings() (SystemSettings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var raw string
	err := s.db.QueryRow(`SELECT value FROM system_settings WHERE key = 'core'`).Scan(&raw)
	if err != nil {
		return DefaultSettings(), nil
	}
	cfg := DefaultSettings()
	_ = json.Unmarshal([]byte(raw), &cfg)
	return cfg, nil
}

func (s *Store) SaveSettings(cfg SystemSettings) error {
	if cfg.PacerIntervalMs < 0 {
		cfg.PacerIntervalMs = 0
	}
	if cfg.DirectMaxRetries <= 0 {
		cfg.DirectMaxRetries = 4
	}
	if cfg.ProxyMaxRetries <= 0 {
		cfg.ProxyMaxRetries = 8
	}
	if cfg.DefaultLeaseSec <= 0 {
		cfg.DefaultLeaseSec = 300
	}
	if cfg.KeepaliveDays <= 0 {
		cfg.KeepaliveDays = 30
	}
	if cfg.KeepaliveWorkers <= 0 {
		cfg.KeepaliveWorkers = 2
	}
	if cfg.DefaultSessionTTLHours <= 0 {
		cfg.DefaultSessionTTLHours = 168
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err = s.db.Exec(`INSERT INTO system_settings (key, value) VALUES ('core', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, string(raw))
	return err
}

// ---------- Tasks ----------

func (s *Store) CreateTask(t TaskRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(
		`INSERT INTO tasks (id, type, status, params_json, total, processed, success_count, fail_count, skipped_count, logs_json, started_at, finished_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		t.ID, t.Type, t.Status, t.ParamsJSON, t.Total, t.Processed, t.SuccessCount, t.FailCount, t.SkippedCount, t.LogsJSON, t.StartedAt, t.FinishedAt,
	)
	return err
}

func (s *Store) UpdateTask(t TaskRecord) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, err := s.db.Exec(
		`UPDATE tasks SET status=?, total=?, processed=?, success_count=?, fail_count=?, skipped_count=?, logs_json=?, finished_at=? WHERE id=?`,
		t.Status, t.Total, t.Processed, t.SuccessCount, t.FailCount, t.SkippedCount, t.LogsJSON, t.FinishedAt, t.ID,
	)
	return err
}

func (s *Store) ListTasks(limit int) ([]TaskRecord, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rows, err := s.db.Query(`SELECT id, type, status, params_json, total, processed, success_count, fail_count, skipped_count, logs_json, started_at, finished_at FROM tasks ORDER BY started_at DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]TaskRecord, 0)
	for rows.Next() {
		var t TaskRecord
		if err := rows.Scan(&t.ID, &t.Type, &t.Status, &t.ParamsJSON, &t.Total, &t.Processed, &t.SuccessCount, &t.FailCount, &t.SkippedCount, &t.LogsJSON, &t.StartedAt, &t.FinishedAt); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

func (s *Store) GetTask(id string) (*TaskRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var t TaskRecord
	err := s.db.QueryRow(`SELECT id, type, status, params_json, total, processed, success_count, fail_count, skipped_count, logs_json, started_at, finished_at FROM tasks WHERE id = ?`, id).
		Scan(&t.ID, &t.Type, &t.Status, &t.ParamsJSON, &t.Total, &t.Processed, &t.SuccessCount, &t.FailCount, &t.SkippedCount, &t.LogsJSON, &t.StartedAt, &t.FinishedAt)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (s *Store) MarkStaleRunningTasksInterrupted() (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	rows, err := s.db.Query(`SELECT id, logs_json FROM tasks WHERE status = 'running'`)
	if err != nil {
		return 0, err
	}
	type staleRow struct {
		id   string
		logs string
	}
	var stale []staleRow
	for rows.Next() {
		var r staleRow
		if err := rows.Scan(&r.id, &r.logs); err != nil {
			rows.Close()
			return 0, err
		}
		stale = append(stale, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()

	if len(stale) == 0 {
		return 0, nil
	}

	now := NowISO()
	msg := fmt.Sprintf("[%s] [系统恢复] 服务重启，原运行中任务已自动标记为 interrupted（已处理的账号结果已保存，可筛选「仅待测活 (unchecked)」断点续测）", time.Now().Format("15:04:05"))
	var affected int64
	for _, r := range stale {
		var logs []string
		_ = json.Unmarshal([]byte(r.logs), &logs)
		logs = append(logs, msg)
		if len(logs) > 200 {
			logs = logs[len(logs)-200:]
		}
		logsBytes, _ := json.Marshal(logs)
		res, err := s.db.Exec(
			`UPDATE tasks SET status = 'interrupted', logs_json = ?, finished_at = ? WHERE id = ? AND status = 'running'`,
			string(logsBytes), now, r.id,
		)
		if err != nil {
			return affected, err
		}
		n, _ := res.RowsAffected()
		affected += n
	}
	return affected, nil
}

func (s *Store) ForceCancelTaskIfRunning(id string) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(
		`UPDATE tasks SET status = 'canceled', finished_at = ? WHERE id = ? AND status = 'running'`,
		NowISO(), id,
	)
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n > 0, nil
}

// ---------- Mail & Audit Logs ----------

func (s *Store) AddMailLog(accountID, email, direction, recipient, subject, status, errMsg string) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.Exec(
		`INSERT INTO mail_logs (account_id, email, direction, recipient, subject, status, error_msg, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		accountID, strings.ToLower(strings.TrimSpace(email)), direction, recipient, subject, status, errMsg, NowISO(),
	)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Store) CountOutboundUsage(email string) (hourly int, daily int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	target := strings.ToLower(strings.TrimSpace(email))
	hourAgo := time.Now().UTC().Add(-1 * time.Hour).Format(time.RFC3339)
	dayAgo := time.Now().UTC().Add(-24 * time.Hour).Format(time.RFC3339)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM mail_logs WHERE email = ? AND direction = 'outbound' AND status = 'sent' AND created_at >= ?`, target, hourAgo).Scan(&hourly)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM mail_logs WHERE email = ? AND direction = 'outbound' AND status = 'sent' AND created_at >= ?`, target, dayAgo).Scan(&daily)
	return hourly, daily
}

func (s *Store) AddAuditLog(actorType, actorID, action, target string, httpStatus int, detail string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec(
		`INSERT INTO audit_logs (actor_type, actor_id, action, target, http_status, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		actorType, actorID, action, target, httpStatus, detail, NowISO(),
	)
}

func (s *Store) PurgeOldLogs(retentionDays int) {
	if retentionDays <= 0 {
		return
	}
	cutoff := time.Now().UTC().Add(-time.Duration(retentionDays) * 24 * time.Hour).Format(time.RFC3339)
	s.mu.Lock()
	defer s.mu.Unlock()
	_, _ = s.db.Exec(`DELETE FROM audit_logs WHERE created_at < ?`, cutoff)
	_, _ = s.db.Exec(`DELETE FROM mail_logs WHERE created_at < ?`, cutoff)
}

// ---------- Dashboard & Pool Stats ----------

type ServiceStock struct {
	Service   string `json:"service"`
	Used      int    `json:"used"`
	Reserved  int    `json:"reserved"`
	Blocked   int    `json:"blocked"`
	Remaining int    `json:"remaining"`
}

type TrendPoint struct {
	Label   string `json:"label"`
	Claims  int    `json:"claims"`
	Reads   int    `json:"reads"`
	Sends   int    `json:"sends"`
	Checks  int    `json:"checks"`
}

type DashboardStats struct {
	Total             int            `json:"total"`
	Available         int            `json:"available"`
	Unchecked         int            `json:"unchecked"`
	Error             int            `json:"error"`
	Disabled          int            `json:"disabled"`
	Reserved          int            `json:"reserved"`
	AvailablePct      float64        `json:"available_pct"`
	CanSendScopeOK    int            `json:"can_send_scope_ok"`
	CanSendVerified   int            `json:"can_send_verified"`
	SendNoScope       int            `json:"send_no_scope"`
	SendBlocked       int            `json:"send_blocked"`
	SendUnknown       int            `json:"send_unknown"`
	StaleRefreshCount int            `json:"stale_refresh_count"`
	TodayAPICalls     int            `json:"today_api_calls"`
	TodayClaims       int            `json:"today_claims"`
	TodayReads        int            `json:"today_reads"`
	TodaySends        int            `json:"today_sends"`
	ServiceStocks     []ServiceStock `json:"service_stocks"`
	Trend             []TrendPoint   `json:"trend"`
	Groups            []Group        `json:"groups"`
	RecentTasks       []TaskRecord   `json:"recent_tasks"`
}

func (s *Store) GetDashboardStats(rangeKey string, focusService string) (DashboardStats, error) {
	groups, err := s.ListGroups(focusService)
	if err != nil {
		return DashboardStats{}, err
	}
	tasks, err := s.ListTasks(16)
	if err != nil {
		return DashboardStats{}, err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	var st DashboardStats
	st.Groups = groups
	st.RecentTasks = tasks

	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts`).Scan(&st.Total)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status = 'available'`).Scan(&st.Available)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status = 'unchecked'`).Scan(&st.Unchecked)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status = 'error'`).Scan(&st.Error)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status = 'disabled'`).Scan(&st.Disabled)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE active_lease_id != ''`).Scan(&st.Reserved)
	st.AvailablePct = roundPct(st.Available, st.Total)

	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status != 'disabled' AND send_verify_status = 'scope_ok'`).Scan(&st.CanSendScopeOK)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status != 'disabled' AND send_verify_status = 'verified'`).Scan(&st.CanSendVerified)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status != 'disabled' AND send_verify_status = 'no_scope'`).Scan(&st.SendNoScope)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status != 'disabled' AND send_verify_status = 'send_blocked'`).Scan(&st.SendBlocked)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status != 'disabled' AND send_verify_status = 'unknown'`).Scan(&st.SendUnknown)

	staleCutoff := time.Now().UTC().Add(-60 * 24 * time.Hour).Format(time.RFC3339)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM accounts WHERE status = 'available' AND (last_refreshed_at = '' OR last_refreshed_at < ?)`, staleCutoff).Scan(&st.StaleRefreshCount)

	todayStart := time.Now().UTC().Format("2006-01-02") + "T00:00:00Z"
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM audit_logs WHERE actor_type = 'apikey' AND created_at >= ?`, todayStart).Scan(&st.TodayAPICalls)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM audit_logs WHERE action = 'api.claim' AND http_status = 200 AND created_at >= ?`, todayStart).Scan(&st.TodayClaims)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM audit_logs WHERE action IN ('api.messages','api.wait') AND http_status = 200 AND created_at >= ?`, todayStart).Scan(&st.TodayReads)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM mail_logs WHERE direction = 'outbound' AND status = 'sent' AND created_at >= ?`, todayStart).Scan(&st.TodaySends)

	// Gather service stocks (configured service_types + dynamic usages)
	svcSet := map[string]bool{}
	var svcOrder []string
	stRows, err := s.db.Query(`SELECT code FROM service_types WHERE enabled = 1 ORDER BY id ASC`)
	if err == nil {
		for stRows.Next() {
			var sv string
			if err := stRows.Scan(&sv); err == nil && sv != "" && !svcSet[sv] {
				svcSet[sv] = true
				svcOrder = append(svcOrder, sv)
			}
		}
		stRows.Close()
	}
	sRows, err := s.db.Query(`SELECT DISTINCT service FROM account_service_usages ORDER BY service ASC`)
	if err == nil {
		for sRows.Next() {
			var sv string
			if err := sRows.Scan(&sv); err == nil && sv != "" && !svcSet[sv] {
				svcSet[sv] = true
				svcOrder = append(svcOrder, sv)
			}
		}
		sRows.Close()
	}
	if fs := NormalizeService(focusService); fs != "" && !svcSet[fs] {
		svcSet[fs] = true
		svcOrder = append(svcOrder, fs)
	}
	for _, sv := range svcOrder {
		var ss ServiceStock
		ss.Service = sv
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM account_service_usages WHERE service = ? AND status = 'used'`, sv).Scan(&ss.Used)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM account_service_usages WHERE service = ? AND status = 'reserved'`, sv).Scan(&ss.Reserved)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM account_service_usages WHERE service = ? AND status = 'blocked'`, sv).Scan(&ss.Blocked)
		_ = s.db.QueryRow(
			`SELECT COUNT(*) FROM accounts a
			 WHERE a.status = 'available' AND a.active_lease_id = ''
			   AND NOT EXISTS (SELECT 1 FROM account_service_usages u WHERE u.account_id = a.id AND u.service = ? AND u.status IN ('used','blocked','reserved'))`,
			sv,
		).Scan(&ss.Remaining)
		st.ServiceStocks = append(st.ServiceStocks, ss)
	}

	// Build trend points (24h, 7d, 30d)
	st.Trend = s.buildTrendLocked(rangeKey)
	return st, nil
}

func (s *Store) buildTrendLocked(rangeKey string) []TrendPoint {
	now := time.Now().UTC()
	var buckets int
	var step time.Duration
	var fmtStr string
	switch rangeKey {
	case "30d":
		buckets = 15
		step = 48 * time.Hour
		fmtStr = "01-02"
	case "7d":
		buckets = 7
		step = 24 * time.Hour
		fmtStr = "01-02"
	default: // "24h"
		buckets = 12
		step = 2 * time.Hour
		fmtStr = "15:04"
	}

	points := make([]TrendPoint, buckets)
	for i := 0; i < buckets; i++ {
		end := now.Add(-time.Duration(buckets-1-i) * step)
		start := end.Add(-step)
		sISO := start.Format(time.RFC3339)
		eISO := end.Format(time.RFC3339)

		var tp TrendPoint
		tp.Label = end.Local().Format(fmtStr)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM audit_logs WHERE action = 'api.claim' AND created_at >= ? AND created_at < ?`, sISO, eISO).Scan(&tp.Claims)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM audit_logs WHERE action IN ('api.messages','api.wait') AND created_at >= ? AND created_at < ?`, sISO, eISO).Scan(&tp.Reads)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM mail_logs WHERE direction = 'outbound' AND status = 'sent' AND created_at >= ? AND created_at < ?`, sISO, eISO).Scan(&tp.Sends)
		_ = s.db.QueryRow(`SELECT COUNT(*) FROM audit_logs WHERE action LIKE '%check%' AND created_at >= ? AND created_at < ?`, sISO, eISO).Scan(&tp.Checks)
		points[i] = tp
	}
	return points
}

func (s *Store) GetServiceStockSummary(service string, groupID *int64) (map[string]any, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var total, avail, canSend, blocked, reserved, used, remaining int
	gFilter := ""
	var gArgs []any
	if groupID != nil && *groupID > 0 {
		gFilter = " AND group_id = ?"
		gArgs = append(gArgs, *groupID)
	}
	_ = s.db.QueryRow("SELECT COUNT(*) FROM accounts WHERE 1=1"+gFilter, gArgs...).Scan(&total)
	_ = s.db.QueryRow("SELECT COUNT(*) FROM accounts WHERE status='available'"+gFilter, gArgs...).Scan(&avail)
	_ = s.db.QueryRow("SELECT COUNT(*) FROM accounts WHERE status='available' AND can_send=1 AND send_verify_status!='send_blocked'"+gFilter, gArgs...).Scan(&canSend)

	res := map[string]any{
		"total":     total,
		"available": avail,
		"can_send":  canSend,
	}
	svc := NormalizeService(service)
	if svc != "" {
		joinFilter := ""
		var sArgs []any
		sArgs = append(sArgs, svc)
		if groupID != nil && *groupID > 0 {
			joinFilter = " AND a.group_id = ?"
			sArgs = append(sArgs, *groupID)
		}
		_ = s.db.QueryRow(fmt.Sprintf(`SELECT COUNT(*) FROM account_service_usages u JOIN accounts a ON a.id = u.account_id WHERE u.service = ? AND u.status = 'used'%s`, joinFilter), sArgs...).Scan(&used)
		_ = s.db.QueryRow(fmt.Sprintf(`SELECT COUNT(*) FROM account_service_usages u JOIN accounts a ON a.id = u.account_id WHERE u.service = ? AND u.status = 'reserved'%s`, joinFilter), sArgs...).Scan(&reserved)
		_ = s.db.QueryRow(fmt.Sprintf(`SELECT COUNT(*) FROM account_service_usages u JOIN accounts a ON a.id = u.account_id WHERE u.service = ? AND u.status = 'blocked'%s`, joinFilter), sArgs...).Scan(&blocked)

		rArgs := []any{svc}
		rGroup := ""
		if groupID != nil && *groupID > 0 {
			rGroup = " AND a.group_id = ?"
			rArgs = append(rArgs, *groupID)
		}
		_ = s.db.QueryRow(
			fmt.Sprintf(`SELECT COUNT(*) FROM accounts a WHERE a.status = 'available' AND a.active_lease_id = ''%s AND NOT EXISTS (SELECT 1 FROM account_service_usages u WHERE u.account_id = a.id AND u.service = ? AND u.status IN ('used','blocked','reserved'))`, rGroup),
			append(gArgs, svc)...,
		).Scan(&remaining)
		_ = rArgs

		res["service"] = svc
		res["service_used"] = used
		res["service_reserved"] = reserved
		res["service_blocked"] = blocked
		res["service_remaining"] = remaining
	}
	return res, nil
}
