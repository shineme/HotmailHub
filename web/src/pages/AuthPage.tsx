import React, { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Check, Copy, KeyRound, ShieldCheck, Sparkles } from 'lucide-react';
import { api, type AuthStatus } from '../lib/api';
import { SlidingTabs } from '../components/motion/SlidingTabs';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { ThemeSwitcher } from '../components/ui/ThemeSwitcher';
import type { ResolvedTheme, ThemeMode } from '../lib/theme';

interface AuthPageProps {
  status: AuthStatus;
  onSuccess: () => void;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  onThemeChange: (m: ThemeMode) => void;
}

export const AuthPage: React.FC<AuthPageProps> = ({ status, onSuccess, themeMode, resolvedTheme, onThemeChange }) => {
  const [setupToken, setSetupToken] = useState('');
  const [qrData, setQrData] = useState<{ secret: string; qr_data_url: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [rememberDays, setRememberDays] = useState(7);
  const [useRecoveryMode, setUseRecoveryMode] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [shake, setShake] = useState(false);
  const [copied, setCopied] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  const triggerShake = (msg: string) => {
    setErrMsg(msg);
    setShake(true);
    window.setTimeout(() => setShake(false), 460);
  };

  const handleInitSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    setLoading(true);
    try {
      const res = await api<{ secret: string; otpauth_url: string; qr_data_url: string }>('/api/auth/setup/init', {
        method: 'POST',
        body: JSON.stringify({ setup_token: setupToken.trim() }),
      });
      setQrData({ secret: res.secret, qr_data_url: res.qr_data_url });
      window.setTimeout(() => inputRefs.current[0]?.focus(), 100);
    } catch (err: any) {
      triggerShake(err?.message || '初始化引导码验证失败');
    } finally {
      setLoading(false);
    }
  };

  const submitCode = async (code: string) => {
    if (code.length !== 6 || loading) return;
    setErrMsg('');
    setLoading(true);
    try {
      if (!status.totp_enabled) {
        const res = await api<{ recovery_codes: string[]; authenticated: boolean }>('/api/auth/setup/confirm', {
          method: 'POST',
          body: JSON.stringify({ setup_token: setupToken.trim(), code }),
        });
        setRecoveryCodes(res.recovery_codes);
      } else {
        await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ code, remember_days: rememberDays }),
        });
        onSuccess();
      }
    } catch (err: any) {
      setDigits(['', '', '', '', '', '']);
      inputRefs.current[0]?.focus();
      triggerShake(err?.message || '验证码无效');
    } finally {
      setLoading(false);
    }
  };

  const handleDigitChange = (idx: number, val: string) => {
    const clean = val.replace(/\D/g, '');
    if (clean.length > 1) {
      // Paste handling
      const next = [...digits];
      for (let i = 0; i < 6; i++) {
        next[i] = clean[i] || '';
      }
      setDigits(next);
      const joined = next.join('');
      if (joined.length === 6) {
        void submitCode(joined);
      } else {
        inputRefs.current[Math.min(clean.length, 5)]?.focus();
      }
      return;
    }
    const next = [...digits];
    next[idx] = clean;
    setDigits(next);
    if (clean && idx < 5) {
      inputRefs.current[idx + 1]?.focus();
    }
    const joined = next.join('');
    if (joined.length === 6) {
      void submitCode(joined);
    }
  };

  const handleDigitKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    }
  };

  const handleRecoveryLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    setLoading(true);
    try {
      await api('/api/auth/recovery', {
        method: 'POST',
        body: JSON.stringify({ recovery_code: recoveryInput.trim() }),
      });
      onSuccess();
    } catch (err: any) {
      triggerShake(err?.message || '恢复码无效');
    } finally {
      setLoading(false);
    }
  };

  const copyRecovery = () => {
    if (!recoveryCodes) return;
    navigator.clipboard.writeText(recoveryCodes.join('\n'));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center px-4 py-10">
      <div className="fixed right-5 top-5 z-20">
        <ThemeSwitcher mode={themeMode} resolved={resolvedTheme} onChange={onThemeChange} compact />
      </div>
      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-[460px]"
      >
        <motion.div
          animate={shake ? { x: [-8, 8, -6, 6, -3, 3, 0] } : { x: 0 }}
          transition={{ duration: 0.42 }}
        >
          <SpotlightCard
            beam
            tilt={!inputFocused}
            maxTilt={2}
            beamDuration={loading ? '1.8s' : '5.5s'}
            beamColor2={recoveryCodes ? '#4ade80' : '#f5c26b'}
            beamColor3="#8ab4ff"
            onFocusCapture={() => setInputFocused(true)}
            onBlurCapture={() => setInputFocused(false)}
            className="p-7 sm:p-8"
          >
            {/* Header */}
            <div className="mb-6 flex items-center gap-3.5">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#f5c26b]/35 bg-gradient-to-br from-[#f5c26b]/25 to-[#8ab4ff]/15 shadow-[0_0_24px_-6px_rgba(245,194,107,0.6)]">
                <ShieldCheck className="h-5 w-5 text-[#f5c26b]" />
              </div>
              <div>
                <h1 className="text-[18px] font-bold tracking-tight text-white">HotmailHub</h1>
                <p className="text-[12px] text-[#848ea3]">
                  {recoveryCodes
                    ? '绑定成功 · 请妥善保存一次性应急恢复码'
                    : !status.totp_enabled
                      ? '首次初始化 · 绑定 Google Authenticator'
                      : '无密码动态认证 · Google Authenticator'}
                </p>
              </div>
            </div>

            {/* Step 3: Show 8 Recovery Codes after first binding */}
            {recoveryCodes ? (
              <div>
                <div className="mb-4 rounded-2xl border border-[#4ade80]/30 bg-[#4ade80]/10 p-3.5 text-[12.5px] text-[#bbf7d0]">
                  Google Authenticator 已激活！以下 8 组应急恢复码仅显示一次，如手机丢失可用于应急登录。
                </div>
                <div className="grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-black/30 p-3.5 font-mono text-[13px] text-[#f5c26b]">
                  {recoveryCodes.map((c) => (
                    <div key={c} className="rounded-lg bg-white/5 px-2.5 py-1.5 text-center tracking-wider">
                      {c}
                    </div>
                  ))}
                </div>
                <div className="mt-5 flex gap-2.5">
                  <button type="button" onClick={copyRecovery} className="obs-btn flex-1">
                    {copied ? <Check className="h-4 w-4 text-[#4ade80]" /> : <Copy className="h-4 w-4" />}
                    <span>{copied ? '已复制' : '复制全部恢复码'}</span>
                  </button>
                  <button type="button" onClick={onSuccess} className="obs-btn obs-btn-gold flex-1">
                    <Sparkles className="h-4 w-4" />
                    <span>进入控制台</span>
                  </button>
                </div>
              </div>
            ) : !status.totp_enabled ? (
              /* First-time setup flow */
              !qrData ? (
                <form onSubmit={handleInitSetup} className="space-y-4">
                  <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 text-[12.5px] text-[#aab3c5]">
                    为防止公网未绑定期间被抢占，请输入部署时生成的一次性初始化引导码（位于{' '}
                    <code className="font-mono text-[#f5c26b]">/opt/hotmailhub/data/setup.token</code>）。
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium text-[#aab3c5]">初始化引导码 (Setup Token)</label>
                    <input
                      type="text"
                      value={setupToken}
                      onChange={(e) => setSetupToken(e.target.value)}
                      placeholder="粘贴 16 位引导码"
                      className="obs-input w-full font-mono tracking-wider"
                      required
                    />
                  </div>
                  {errMsg && <p className="text-[12.5px] text-[#fb7185]">{errMsg}</p>}
                  <button type="submit" disabled={loading} className="obs-btn obs-btn-gold w-full py-2.5">
                    {loading ? '正在验证...' : '验证引导码并生成二维码'}
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="flex flex-col items-center rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                    <img
                      src={qrData.qr_data_url}
                      alt="TOTP QR"
                      className="h-44 w-44 rounded-xl border border-white/15 bg-white p-2"
                    />
                    <div className="mt-3 text-center">
                      <div className="text-[11px] text-[#848ea3]">或手动输入密钥 (Base32)</div>
                      <button
                        type="button"
                        onClick={() => navigator.clipboard.writeText(qrData.secret)}
                        className="mt-1 rounded-lg bg-white/5 px-3 py-1 font-mono text-[12px] text-[#f5c26b] hover:bg-white/10"
                      >
                        {qrData.secret}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="mb-2 block text-center text-[12px] text-[#aab3c5]">
                      扫码后输入验证器显示的 6 位动态码完成激活
                    </label>
                    <div className="flex justify-center gap-2">
                      {digits.map((d, idx) => (
                        <input
                          key={idx}
                          ref={(el) => {
                            inputRefs.current[idx] = el;
                          }}
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={d}
                          onChange={(e) => handleDigitChange(idx, e.target.value)}
                          onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                          className="obs-input h-12 w-11 text-center font-mono text-lg font-bold text-white"
                        />
                      ))}
                    </div>
                  </div>
                  {errMsg && <p className="text-center text-[12.5px] text-[#fb7185]">{errMsg}</p>}
                </div>
              )
            ) : useRecoveryMode ? (
              /* Recovery code fallback */
              <form onSubmit={handleRecoveryLogin} className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-[12px] font-medium text-[#aab3c5]">一次性应急恢复码</label>
                  <input
                    type="text"
                    value={recoveryInput}
                    onChange={(e) => setRecoveryInput(e.target.value)}
                    placeholder="例如 XXXX-XXXX"
                    className="obs-input w-full font-mono uppercase tracking-widest"
                    required
                  />
                </div>
                {errMsg && <p className="text-[12.5px] text-[#fb7185]">{errMsg}</p>}
                <div className="flex gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setUseRecoveryMode(false);
                      setErrMsg('');
                    }}
                    className="obs-btn flex-1"
                  >
                    返回动态码
                  </button>
                  <button type="submit" disabled={loading} className="obs-btn obs-btn-gold flex-1">
                    {loading ? '校验中...' : '恢复码登录'}
                  </button>
                </div>
              </form>
            ) : (
              /* Normal passwordless 6-digit TOTP login */
              <div className="space-y-5">
                <div>
                  <label className="mb-3 block text-center text-[12.5px] text-[#aab3c5]">
                    打开 Google Authenticator，输入 6 位动态验证码（支持直接粘贴）
                  </label>
                  <div className="flex justify-center gap-2.5">
                    {digits.map((d, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          inputRefs.current[idx] = el;
                        }}
                        autoFocus={idx === 0}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={d}
                        onChange={(e) => handleDigitChange(idx, e.target.value)}
                        onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                        className="obs-input h-14 w-12 text-center font-mono text-xl font-bold text-[#f5c26b]"
                      />
                    ))}
                  </div>
                </div>

                {errMsg && <p className="text-center text-[12.5px] text-[#fb7185]">{errMsg}</p>}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-4 text-[12px] text-[#848ea3]">
                  <div className="flex items-center gap-2">
                    <span>保持登录</span>
                    <SlidingTabs
                      value={String(rememberDays)}
                      onChange={(v) => setRememberDays(Number(v))}
                      options={[
                        { id: '1', label: '1天' },
                        { id: '7', label: '7天' },
                        { id: '30', label: '30天' },
                      ]}
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setUseRecoveryMode(true);
                      setErrMsg('');
                    }}
                    className="inline-flex items-center gap-1 text-[#8ab4ff] hover:underline"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>使用应急恢复码</span>
                  </button>
                </div>
              </div>
            )}
          </SpotlightCard>
        </motion.div>
      </motion.div>
    </div>
  );
};
