import React, { useEffect, useState } from 'react';
import { DatabaseBackup, KeyRound, Loader2, LogOut, RefreshCw, Shield } from 'lucide-react';
import { api, type SystemSettings } from '../lib/api';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { GlassSwitch, GlassToast, type ToastState } from '../components/ui/GlassControls';

interface SettingsPageProps {
  onLogoutAll: () => void;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({ onLogoutAll }) => {
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [curCode, setCurCode] = useState('');
  const [rotateQR, setRotateQR] = useState<{ secret: string; qr_data_url: string } | null>(null);
  const [newCode, setNewCode] = useState('');
  const [newRecovery, setNewRecovery] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [totpBusy, setTotpBusy] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 3000);
  };

  useEffect(() => {
    void api<SystemSettings>('/api/admin/settings').then(setSettings);
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings || saving) return;
    setSaving(true);
    try {
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(settings) });
      showToast('系统设置已保存', 'success');
    } catch (err: any) {
      showToast(err?.message || '保存设置失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRegenRecovery = async () => {
    if (!curCode.trim()) {
      showToast('请先输入当前 Google Authenticator 6 位动态码', 'error');
      return;
    }
    setTotpBusy('regen');
    try {
      const res = await api<{ recovery_codes: string[] }>('/api/auth/recovery/regenerate', {
        method: 'POST',
        body: JSON.stringify({ current_code: curCode.trim() }),
      });
      setNewRecovery(res.recovery_codes);
      setCurCode('');
      showToast('已生成新的 8 组应急恢复码', 'success');
    } catch (err: any) {
      showToast(err?.message || '动态码校验失败', 'error');
    } finally {
      setTotpBusy(null);
    }
  };

  const handleInitRotate = async () => {
    if (!curCode.trim()) {
      showToast('请先输入当前 Google Authenticator 6 位动态码', 'error');
      return;
    }
    setTotpBusy('init_rotate');
    try {
      const res = await api<{ secret: string; qr_data_url: string }>('/api/auth/rotate/init', {
        method: 'POST',
        body: JSON.stringify({ current_code: curCode.trim() }),
      });
      setRotateQR(res);
      setCurCode('');
      showToast('已生成新验证器二维码，请扫码后输入新动态码确认', 'info');
    } catch (err: any) {
      showToast(err?.message || '动态码校验失败', 'error');
    } finally {
      setTotpBusy(null);
    }
  };

  const handleConfirmRotate = async () => {
    if (!newCode.trim()) {
      showToast('请输入新验证器显示的 6 位动态码', 'error');
      return;
    }
    setTotpBusy('confirm_rotate');
    try {
      const res = await api<{ recovery_codes: string[] }>('/api/auth/rotate/confirm', {
        method: 'POST',
        body: JSON.stringify({ new_code: newCode.trim() }),
      });
      setRotateQR(null);
      setNewCode('');
      setNewRecovery(res.recovery_codes);
      showToast('Google Authenticator 密钥已成功轮换，请保存新恢复码', 'success');
    } catch (err: any) {
      showToast(err?.message || '新验证码无效', 'error');
    } finally {
      setTotpBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <GlassToast toast={toast} />

      <div>
        <h2 className="text-[20px] font-bold text-white">系统设置、TOTP 安全与数据库备份</h2>
        <p className="text-[12.5px] text-[#848ea3]">配置定时自动保活、单号发件频控、Google Authenticator 密钥轮换与 SQLite 明文快照导出</p>
      </div>

      {/* Business & Keepalive Settings */}
      {settings && (
        <SpotlightCard className="p-5">
          <form onSubmit={handleSave} className="space-y-5">
            <h3 className="text-sm font-semibold text-white">调度策略、定时保活与发件频控</h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1.5 block text-xs text-[#aab3c5]">默认 API 租约时长 (秒)</label>
                <input
                  type="number"
                  value={settings.default_lease_sec}
                  onChange={(e) => setSettings({ ...settings, default_lease_sec: Number(e.target.value) })}
                  className="obs-input w-full font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-[#aab3c5]">自动保活触发间隔 (天)</label>
                <input
                  type="number"
                  value={settings.keepalive_days}
                  onChange={(e) => setSettings({ ...settings, keepalive_days: Number(e.target.value) })}
                  className="obs-input w-full font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-[#aab3c5]">单邮箱每小时发件上限</label>
                <input
                  type="number"
                  value={settings.send_hourly_limit}
                  onChange={(e) => setSettings({ ...settings, send_hourly_limit: Number(e.target.value) })}
                  className="obs-input w-full font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs text-[#aab3c5]">单邮箱每日发件上限</label>
                <input
                  type="number"
                  value={settings.send_daily_limit}
                  onChange={(e) => setSettings({ ...settings, send_daily_limit: Number(e.target.value) })}
                  className="obs-input w-full font-mono text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-8 border-t border-white/8 pt-4">
              <GlassSwitch
                checked={settings.auto_keepalive_enabled}
                onChange={(v) => setSettings({ ...settings, auto_keepalive_enabled: v })}
                label="开启后台自动令牌保活"
                description="定时静默续期，防止微软 90 天不活跃过期"
              />
              <GlassSwitch
                checked={settings.allow_claim_unchecked}
                onChange={(v) => setSettings({ ...settings, allow_claim_unchecked: v })}
                label="允许 API 直接提取待测活 (unchecked) 邮箱"
                description="关闭时仅允许提取已验证可用的账号"
              />
              <GlassSwitch
                checked={settings.strict_service_types}
                onChange={(v) => setSettings({ ...settings, strict_service_types: v })}
                label="严格校验后台任务类型"
                description="开启后，API claim 只允许传入已在「分组与任务类型」登记的 service code"
              />
            </div>

            <div className="flex justify-end">
              <button type="submit" disabled={saving} className="obs-btn obs-btn-gold text-xs">
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{saving ? '保存中...' : '保存全部设置'}</span>
              </button>
            </div>
          </form>
        </SpotlightCard>
      )}

      {/* TOTP & Backup */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <SpotlightCard className="space-y-4 p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Shield className="h-4 w-4 text-[#f5c26b]" />
            <span>Google Authenticator (TOTP) 管理</span>
          </div>
          <p className="text-xs text-[#848ea3]">输入当前验证器 6 位动态码后，可轮换新密钥或重新生成应急恢复码。</p>

          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={curCode}
              onChange={(e) => setCurCode(e.target.value)}
              placeholder="当前 6 位动态码"
              maxLength={6}
              className="obs-input w-40 font-mono text-xs"
            />
            <button type="button" disabled={!!totpBusy} onClick={() => void handleInitRotate()} className="obs-btn text-xs">
              <RefreshCw className={`h-3.5 w-3.5 ${totpBusy === 'init_rotate' ? 'animate-spin' : ''}`} />
              <span>{totpBusy === 'init_rotate' ? '生成中...' : '更换验证器密钥'}</span>
            </button>
            <button type="button" disabled={!!totpBusy} onClick={() => void handleRegenRecovery()} className="obs-btn text-xs">
              {totpBusy === 'regen' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
              <span>{totpBusy === 'regen' ? '重置中...' : '重置应急恢复码'}</span>
            </button>
          </div>

          {rotateQR && (
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <img src={rotateQR.qr_data_url} alt="New TOTP QR" className="h-32 w-32 rounded-xl bg-white p-1.5" />
              <div className="space-y-2">
                <div className="font-mono text-xs text-[#f5c26b]">{rotateQR.secret}</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="新 6 位动态码"
                    className="obs-input w-36 font-mono text-xs"
                  />
                  <button type="button" disabled={!!totpBusy} onClick={() => void handleConfirmRotate()} className="obs-btn obs-btn-gold text-xs">
                    {totpBusy === 'confirm_rotate' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{totpBusy === 'confirm_rotate' ? '校验中...' : '确认切换'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {newRecovery && (
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#34d399]/30 bg-[#34d399]/10 p-3 font-mono text-xs text-[#bbf7d0]">
              {newRecovery.map((c) => (
                <div key={c}>{c}</div>
              ))}
            </div>
          )}
        </SpotlightCard>

        <SpotlightCard className="flex flex-col justify-between space-y-4 p-5">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <DatabaseBackup className="h-4 w-4 text-[#7db1ff]" />
              <span>明文 SQLite 备份与会话安全</span>
            </div>
            <p className="mt-2 text-xs text-[#848ea3]">
              一键对 SQLite WAL 执行检查点合并并下载完整明文数据库文件（包含全部邮箱凭证、分组、服务使用记录与 API Key）。
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                showToast('正在合并 WAL 并导出 SQLite 明文快照...', 'info');
                window.open('/api/admin/backup/db', '_blank');
              }}
              className="obs-btn obs-btn-gold text-xs"
            >
              <DatabaseBackup className="h-3.5 w-3.5" />
              <span>下载 SQLite 明文快照 (.db)</span>
            </button>
            <button
              type="button"
              disabled={loggingOut}
              onClick={async () => {
                setLoggingOut(true);
                try {
                  await api('/api/auth/logout-all', { method: 'POST' });
                  onLogoutAll();
                } finally {
                  setLoggingOut(false);
                }
              }}
              className="obs-btn text-xs text-[#fb7185]"
            >
              {loggingOut ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
              <span>{loggingOut ? '吊销中...' : '吊销全部登录会话'}</span>
            </button>
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
};
