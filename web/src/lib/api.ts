export interface ApiEnvelope<T> {
  code: number;
  message: string;
  request_id: string;
  data: T;
}

export interface AuthStatus {
  totp_enabled: boolean;
  authenticated: boolean;
  bound_at: string;
  recovery_codes_remain: number;
  session_ttl_hours: number;
}

export interface ServiceType {
  id: number;
  code: string;
  name: string;
  color: string;
  description: string;
  default_lease_sec: number;
  need_send_default: boolean;
  enabled: boolean;
  created_at: string;
  used_count?: number;
  reserved_count?: number;
  blocked_count?: number;
  remaining_count?: number;
}

export interface GroupServiceStat {
  code: string;
  name: string;
  color: string;
  used: number;
  reserved: number;
  blocked: number;
  remaining: number;
}

export interface Group {
  id: number;
  name: string;
  description: string;
  color: string;
  default_proxy_id: number | null;
  proxy_mode: string;
  default_lease_sec: number;
  auto_keepalive: boolean;
  keepalive_interval_days: number;
  created_at: string;
  total_count?: number;
  available_count?: number;
  can_send_count?: number;
  error_count?: number;
  service_remaining?: number | null;
  available_pct?: number;
  service_stats?: GroupServiceStat[];
}

export interface ServiceUsage {
  id: number;
  account_id: string;
  service: string;
  status: string;
  lease_id?: string;
  lease_expires_at?: string;
  used_by?: string;
  meta_json?: string;
  created_at: string;
  updated_at: string;
}

export interface Account {
  id: string;
  email: string;
  password: string;
  client_id: string;
  refresh_token: string;
  access_token?: string;
  access_token_expires_at?: string;
  granted_scopes: string;
  can_read: boolean;
  can_send: boolean;
  send_verify_status: string;
  last_send_error: string;
  group_id: number;
  group_name?: string;
  override_proxy_id: number | null;
  status: string;
  active_lease_id?: string;
  active_service?: string;
  active_lease_expires_at?: string;
  error_type: string;
  last_error: string;
  consecutive_failures: number;
  last_checked_at: string;
  last_refreshed_at: string;
  last_used_at: string;
  imported_at: string;
  notes: string;
  service_usages?: ServiceUsage[];
}

export interface ServiceStock {
  service: string;
  used: number;
  reserved: number;
  blocked: number;
  remaining: number;
}

export interface TrendPoint {
  label: string;
  claims: number;
  reads: number;
  sends: number;
  checks: number;
}

export interface TaskRecord {
  id: string;
  type: string;
  status: string;
  params_json: string;
  total: number;
  processed: number;
  success_count: number;
  fail_count: number;
  skipped_count: number;
  logs_json: string;
  started_at: string;
  finished_at: string;
}

export interface DashboardStats {
  total: number;
  available: number;
  unchecked: number;
  error: number;
  disabled: number;
  reserved: number;
  available_pct: number;
  can_send_scope_ok: number;
  can_send_verified: number;
  send_no_scope: number;
  send_blocked: number;
  send_unknown: number;
  stale_refresh_count: number;
  today_api_calls: number;
  today_claims: number;
  today_reads: number;
  today_sends: number;
  service_stocks: ServiceStock[];
  trend: TrendPoint[];
  groups: Group[];
  recent_tasks: TaskRecord[];
}

export interface ProxyNode {
  id: number;
  name: string;
  protocol: string;
  raw_url: string;
  rotate_session: boolean;
  enabled: boolean;
  last_exit_ip: string;
  last_latency_ms: number;
  status: string;
  last_tested_at: string;
  created_at: string;
}

export interface APIKey {
  id: number;
  name: string;
  key_prefix: string;
  key_value: string;
  allowed_group_ids: number[];
  allowed_services: string[];
  permissions: string[];
  rate_limit_rpm: number;
  enabled: boolean;
  last_used_at: string;
  created_at: string;
}

export interface SystemSettings {
  pacer_interval_ms: number;
  pacer_jitter_ms: number;
  direct_max_retries: number;
  proxy_max_retries: number;
  global_proxy_mode: string;
  global_proxy_id: number;
  default_lease_sec: number;
  allow_claim_unchecked: boolean;
  strict_service_types: boolean;
  auto_keepalive_enabled: boolean;
  keepalive_days: number;
  keepalive_workers: number;
  send_hourly_limit: number;
  send_daily_limit: number;
  log_retention_days: number;
  default_session_ttl_hours: number;
}

export interface MailMessage {
  id: string;
  folder: string;
  subject: string;
  from: string;
  from_name?: string;
  to?: string[];
  received_at: string;
  is_read: boolean;
  has_attachments: boolean;
  preview: string;
  body_type?: string;
  body?: string;
  body_text?: string;
  extracted_codes: string[];
  extracted_links: string[];
}

export class ApiError extends Error {
  code: number;
  status: number;
  constructor(message: string, code = 50000, status = 500) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    ...init,
  });
  const text = await res.text();
  let json: ApiEnvelope<T> | null = null;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ApiError(text || `HTTP ${res.status}`, res.status, res.status);
  }
  if (!res.ok || !json || json.code !== 0) {
    throw new ApiError(json?.message || `请求失败 (${res.status})`, json?.code ?? res.status, res.status);
  }
  return json.data;
}
