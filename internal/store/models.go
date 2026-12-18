package store

import "time"

// Account statuses
const (
	StatusUnchecked = "unchecked"
	StatusAvailable = "available"
	StatusError     = "error"
	StatusDisabled  = "disabled"
)

// Send verification statuses
const (
	SendVerifyUnknown     = "unknown"
	SendVerifyScopeOK     = "scope_ok"
	SendVerifyVerified    = "verified"
	SendVerifyNoScope     = "no_scope"
	SendVerifySendBlocked = "send_blocked"
)

// Service usage statuses
const (
	ServiceReserved = "reserved"
	ServiceUsed     = "used"
	ServiceBlocked  = "blocked"
)

// Proxy modes
const (
	ProxyModeFollowGlobal        = "follow_global"
	ProxyModeDirect              = "direct"
	ProxyModeProxy               = "proxy"
	ProxyModePoolRoundRobin      = "pool_round_robin"
	ProxyModeDirectFallbackProxy = "direct_fallback_proxy"
)

type ServiceType struct {
	ID              int64  `json:"id"`
	Code            string `json:"code"`
	Name            string `json:"name"`
	Color           string `json:"color"`
	Description     string `json:"description"`
	DefaultLeaseSec int    `json:"default_lease_sec"`
	NeedSendDefault bool   `json:"need_send_default"`
	Enabled         bool   `json:"enabled"`
	CreatedAt       string `json:"created_at"`
	UsedCount       int    `json:"used_count,omitempty"`
	ReservedCount   int    `json:"reserved_count,omitempty"`
	BlockedCount    int    `json:"blocked_count,omitempty"`
	RemainingCount  int    `json:"remaining_count,omitempty"`
}

type GroupServiceStat struct {
	Code      string `json:"code"`
	Name      string `json:"name"`
	Color     string `json:"color"`
	Used      int    `json:"used"`
	Reserved  int    `json:"reserved"`
	Blocked   int    `json:"blocked"`
	Remaining int    `json:"remaining"`
}

type Group struct {
	ID                    int64              `json:"id"`
	Name                  string             `json:"name"`
	Description           string             `json:"description"`
	Color                 string             `json:"color"`
	DefaultProxyID        *int64             `json:"default_proxy_id"`
	ProxyMode             string             `json:"proxy_mode"`
	DefaultLeaseSec       int                `json:"default_lease_sec"`
	AutoKeepalive         bool               `json:"auto_keepalive"`
	KeepaliveIntervalDays int                `json:"keepalive_interval_days"`
	CreatedAt             string             `json:"created_at"`
	TotalCount            int                `json:"total_count,omitempty"`
	AvailableCount        int                `json:"available_count,omitempty"`
	CanSendCount          int                `json:"can_send_count,omitempty"`
	ErrorCount            int                `json:"error_count,omitempty"`
	ServiceRemaining      *int               `json:"service_remaining,omitempty"`
	AvailablePct          float64            `json:"available_pct,omitempty"`
	ServiceStats          []GroupServiceStat `json:"service_stats,omitempty"`
}

type ServiceUsage struct {
	ID             int64  `json:"id"`
	AccountID      string `json:"account_id"`
	Service        string `json:"service"`
	Status         string `json:"status"`
	LeaseID        string `json:"lease_id,omitempty"`
	LeaseExpiresAt string `json:"lease_expires_at,omitempty"`
	UsedBy         string `json:"used_by,omitempty"`
	MetaJSON       string `json:"meta_json,omitempty"`
	CreatedAt      string `json:"created_at"`
	UpdatedAt      string `json:"updated_at"`
}

type Account struct {
	ID                    string         `json:"id"`
	Email                 string         `json:"email"`
	Password              string         `json:"password"`
	ClientID              string         `json:"client_id"`
	RefreshToken          string         `json:"refresh_token"`
	AccessToken           string         `json:"access_token,omitempty"`
	AccessTokenExpiresAt  string         `json:"access_token_expires_at,omitempty"`
	GrantedScopes         string         `json:"granted_scopes"`
	CanRead               bool           `json:"can_read"`
	CanSend               bool           `json:"can_send"`
	SendVerifyStatus      string         `json:"send_verify_status"`
	LastSendError         string         `json:"last_send_error"`
	GroupID               int64          `json:"group_id"`
	GroupName             string         `json:"group_name,omitempty"`
	OverrideProxyID       *int64         `json:"override_proxy_id"`
	Status                string         `json:"status"`
	ActiveLeaseID         string         `json:"active_lease_id,omitempty"`
	ActiveService         string         `json:"active_service,omitempty"`
	ActiveLeaseExpiresAt  string         `json:"active_lease_expires_at,omitempty"`
	ErrorType             string         `json:"error_type"`
	LastError             string         `json:"last_error"`
	ConsecutiveFailures   int            `json:"consecutive_failures"`
	LastCheckedAt         string         `json:"last_checked_at"`
	LastRefreshedAt       string         `json:"last_refreshed_at"`
	LastUsedAt            string         `json:"last_used_at"`
	ImportedAt            string         `json:"imported_at"`
	Notes                 string         `json:"notes"`
	ServiceUsages         []ServiceUsage `json:"service_usages,omitempty"`
}

type ProxyNode struct {
	ID            int64  `json:"id"`
	Name          string `json:"name"`
	Protocol      string `json:"protocol"`
	RawURL        string `json:"raw_url"`
	RotateSession bool   `json:"rotate_session"`
	Enabled       bool   `json:"enabled"`
	LastExitIP    string `json:"last_exit_ip"`
	LastLatencyMs int    `json:"last_latency_ms"`
	Status        string `json:"status"`
	LastTestedAt  string `json:"last_tested_at"`
	CreatedAt     string `json:"created_at"`
}

type TaskRecord struct {
	ID           string `json:"id"`
	Type         string `json:"type"`
	Status       string `json:"status"`
	ParamsJSON   string `json:"params_json"`
	Total        int    `json:"total"`
	Processed    int    `json:"processed"`
	SuccessCount int    `json:"success_count"`
	FailCount    int    `json:"fail_count"`
	SkippedCount int    `json:"skipped_count"`
	LogsJSON     string `json:"logs_json"`
	StartedAt    string `json:"started_at"`
	FinishedAt   string `json:"finished_at"`
}

type APIKey struct {
	ID                  int64    `json:"id"`
	Name                string   `json:"name"`
	KeyPrefix           string   `json:"key_prefix"`
	KeyValue            string   `json:"key_value"`
	AllowedGroupIDs     []int64  `json:"allowed_group_ids"`
	AllowedServices     []string `json:"allowed_services"`
	Permissions         []string `json:"permissions"`
	RateLimitRPM        int      `json:"rate_limit_rpm"`
	Enabled             bool     `json:"enabled"`
	LastUsedAt          string   `json:"last_used_at"`
	CreatedAt           string   `json:"created_at"`
}

type AuthConfig struct {
	TOTPSecret      string   `json:"totp_secret"`
	TOTPEnabled     bool     `json:"totp_enabled"`
	LastUsedStep    int64    `json:"last_used_step"`
	RecoveryCodes   []string `json:"recovery_codes"`
	SessionTTLHours int      `json:"session_ttl_hours"`
	BoundAt         string   `json:"bound_at"`
}

type Session struct {
	Token     string `json:"token"`
	ExpiresAt string `json:"expires_at"`
	CreatedAt string `json:"created_at"`
	IP        string `json:"ip"`
	UserAgent string `json:"user_agent"`
}

type MailLog struct {
	ID        int64  `json:"id"`
	AccountID string `json:"account_id"`
	Email     string `json:"email"`
	Direction string `json:"direction"`
	Recipient string `json:"recipient"`
	Subject   string `json:"subject"`
	Status    string `json:"status"`
	ErrorMsg  string `json:"error_msg"`
	CreatedAt string `json:"created_at"`
}

type AuditLog struct {
	ID         int64  `json:"id"`
	ActorType  string `json:"actor_type"`
	ActorID    string `json:"actor_id"`
	Action     string `json:"action"`
	Target     string `json:"target"`
	HTTPStatus int    `json:"http_status"`
	Detail     string `json:"detail"`
	CreatedAt  string `json:"created_at"`
}

type SystemSettings struct {
	PacerIntervalMs       int    `json:"pacer_interval_ms"`
	PacerJitterMs         int    `json:"pacer_jitter_ms"`
	DirectMaxRetries      int    `json:"direct_max_retries"`
	ProxyMaxRetries       int    `json:"proxy_max_retries"`
	GlobalProxyMode       string `json:"global_proxy_mode"`
	GlobalProxyID         int64  `json:"global_proxy_id"`
	DefaultLeaseSec        int    `json:"default_lease_sec"`
	AllowClaimUnchecked    bool   `json:"allow_claim_unchecked"`
	StrictServiceTypes     bool   `json:"strict_service_types"`
	AutoKeepaliveEnabled   bool   `json:"auto_keepalive_enabled"`
	KeepaliveDays         int    `json:"keepalive_days"`
	KeepaliveWorkers      int    `json:"keepalive_workers"`
	SendHourlyLimit       int    `json:"send_hourly_limit"`
	SendDailyLimit        int    `json:"send_daily_limit"`
	LogRetentionDays      int    `json:"log_retention_days"`
	DefaultSessionTTLHours int   `json:"default_session_ttl_hours"`
}

func DefaultSettings() SystemSettings {
	return SystemSettings{
		PacerIntervalMs:        650,
		PacerJitterMs:          250,
		DirectMaxRetries:       4,
		ProxyMaxRetries:        8,
		GlobalProxyMode:        ProxyModeDirect,
		GlobalProxyID:          0,
		DefaultLeaseSec:        300,
		AllowClaimUnchecked:    false,
		AutoKeepaliveEnabled:   true,
		KeepaliveDays:          30,
		KeepaliveWorkers:       2,
		SendHourlyLimit:        20,
		SendDailyLimit:         100,
		LogRetentionDays:       30,
		DefaultSessionTTLHours: 168,
	}
}

const ISOMillisLayout = "2006-01-02T15:04:05.000Z"

func NowISO() string {
	return time.Now().UTC().Format(ISOMillisLayout)
}

func ParseISO(s string) time.Time {
	if s == "" {
		return time.Time{}
	}
	t, err := time.Parse(time.RFC3339Nano, s)
	if err == nil {
		return t
	}
	t, _ = time.Parse(time.RFC3339, s)
	return t
}
