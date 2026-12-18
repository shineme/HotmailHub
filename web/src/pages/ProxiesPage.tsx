import React, { useEffect, useState } from 'react';
import { Globe, Loader2, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import { api, type ProxyNode, type SystemSettings } from '../lib/api';
import { FlipModal } from '../components/motion/FlipModal';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { GlassSwitch, GlassToast, type ToastState } from '../components/ui/GlassControls';
import { GlassSelect } from '../components/ui/GlassSelect';

export const ProxiesPage: React.FC = () => {
  const [proxies, setProxies] = useState<ProxyNode[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [modal, setModal] = useState<{ open: boolean; rect: DOMRect | null }>({ open: false, rect: null });
  const [name, setName] = useState('');
  const [rawUrl, setRawUrl] = useState('');
  const [rotateSession, setRotateSession] = useState(true);
  const [testingId, setTestingId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 3000);
  };

  const load = async () => {
    const [p, s] = await Promise.all([
      api<ProxyNode[]>('/api/admin/proxies'),
      api<SystemSettings>('/api/admin/settings'),
    ]);
    setProxies(p);
    setSettings(s);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      await api('/api/admin/proxies', {
        method: 'POST',
        body: JSON.stringify({
          name: name || 'Proxy Node',
          raw_url: rawUrl,
          rotate_session: rotateSession,
          enabled: true,
        }),
      });
      setModal({ open: false, rect: null });
      setName('');
      setRawUrl('');
      showToast('代理节点已添加', 'success');
      void load();
    } catch (err: any) {
      showToast(err?.message || '添加失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleTest = async (id: number) => {
    if (testingId !== null) return;
    setTestingId(id);
    showToast('正在测试代理连通性与出口 IP...', 'info');
    try {
      const res = await api<{ ok: boolean; message: string }>(`/api/admin/proxies/${id}/test`, { method: 'POST' });
      showToast(res.message, res.ok ? 'success' : 'error');
      void load();
    } catch (err: any) {
      showToast(err?.message || '测速失败', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (p: ProxyNode) => {
    if (deletingId !== null) return;
    setDeletingId(p.id);
    try {
      await api(`/api/admin/proxies/${p.id}`, { method: 'DELETE' });
      showToast(`代理「${p.name}」已删除`, 'success');
      void load();
    } catch (err: any) {
      showToast(err?.message || '删除代理失败', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const saveGlobalPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings || savingSettings) return;
    setSavingSettings(true);
    try {
      await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(settings) });
      showToast('全局代理分流与 429 错峰参数已保存', 'success');
    } catch (err: any) {
      showToast(err?.message || '保存失败', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-5">
      <GlassToast toast={toast} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold text-white">代理池与防 429 错峰调度</h2>
          <p className="text-[12.5px] text-[#848ea3]">
            原生 SOCKS5 / HTTP 支持、住宅代理动态 SID 轮换、以及直连 650ms 全局错峰发包器
          </p>
        </div>
        <button
          type="button"
          onClick={(e) => setModal({ open: true, rect: e.currentTarget.getBoundingClientRect() })}
          className="obs-btn obs-btn-gold text-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>添加代理节点</span>
        </button>
      </div>

      {/* Global Pacer & Routing Policy */}
      {settings && (
        <SpotlightCard className="p-5">
          <form onSubmit={saveGlobalPolicy} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">全局默认出口模式</label>
              <GlassSelect
                className="w-full"
                value={settings.global_proxy_mode}
                onChange={(v) => setSettings({ ...settings, global_proxy_mode: v })}
                options={[
                  { value: 'direct', label: '直连优先（推荐）' },
                  { value: 'proxy', label: '指定单一代理' },
                  { value: 'pool_round_robin', label: '代理池轮询' },
                  { value: 'direct_fallback_proxy', label: '直连遇 429 自动切代理' },
                ]}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">直连错峰间隔 (ms)</label>
              <input
                type="number"
                value={settings.pacer_interval_ms}
                onChange={(e) => setSettings({ ...settings, pacer_interval_ms: Number(e.target.value) })}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">随机抖动上限 (ms)</label>
              <input
                type="number"
                value={settings.pacer_jitter_ms}
                onChange={(e) => setSettings({ ...settings, pacer_jitter_ms: Number(e.target.value) })}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">直连 / 代理最大重试</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={settings.direct_max_retries}
                  onChange={(e) => setSettings({ ...settings, direct_max_retries: Number(e.target.value) })}
                  className="obs-input w-1/2 font-mono text-xs"
                />
                <input
                  type="number"
                  value={settings.proxy_max_retries}
                  onChange={(e) => setSettings({ ...settings, proxy_max_retries: Number(e.target.value) })}
                  className="obs-input w-1/2 font-mono text-xs"
                />
              </div>
            </div>
            <div className="flex items-end">
              <button type="submit" disabled={savingSettings} className="obs-btn obs-btn-gold w-full text-xs">
                {savingSettings && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>{savingSettings ? '保存中...' : '保存网络参数'}</span>
              </button>
            </div>
          </form>
        </SpotlightCard>
      )}

      {/* Proxy List */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {proxies.map((p) => (
          <SpotlightCard key={p.id} tilt liftOnHover maxTilt={2.6} className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Globe className="h-5 w-5 text-[#7db1ff]" />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{p.name}</span>
                    <span className="rounded-md bg-white/8 px-1.5 py-0.5 font-mono text-[10.5px] uppercase text-[#f5c26b]">
                      {p.protocol}
                    </span>
                    {p.rotate_session && (
                      <span className="rounded-md bg-[#34d399]/15 px-1.5 py-0.5 text-[10.5px] text-[#34d399]">SID 轮换</span>
                    )}
                  </div>
                  <div className="mt-1 break-all font-mono text-[11px] text-[#848ea3]">{p.raw_url}</div>
                </div>
              </div>

              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={testingId === p.id}
                  onClick={() => void handleTest(p.id)}
                  className="obs-btn px-2.5 py-1 text-xs"
                >
                  {testingId === p.id ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5 text-[#f5c26b]" />}
                  <span>{testingId === p.id ? '测速中...' : '测速'}</span>
                </button>
                <button
                  type="button"
                  disabled={deletingId === p.id}
                  title="删除该代理节点"
                  onClick={() => void handleDelete(p)}
                  className="obs-btn px-2 py-1 text-xs text-[#fb7185]"
                >
                  {deletingId === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between border-t border-white/8 pt-3 font-mono text-[11px] text-[#848ea3]">
              <span>出口 IP: {p.last_exit_ip || '--'}</span>
              <span>延迟: {p.last_latency_ms ? `${p.last_latency_ms}ms` : '--'}</span>
              <span className={p.status === 'healthy' ? 'text-[#34d399]' : p.status === 'error' ? 'text-[#fb7185]' : ''}>
                {p.status}
              </span>
            </div>
          </SpotlightCard>
        ))}
        {proxies.length === 0 && (
          <SpotlightCard className="col-span-full py-12 text-center text-sm text-[#78839a]">
            当前未添加代理节点（默认直连微软 + 650ms 错峰发包器工作正常）
          </SpotlightCard>
        )}
      </div>

      <FlipModal
        open={modal.open}
        originRect={modal.rect}
        onClose={() => setModal({ open: false, rect: null })}
        title="添加代理节点"
        subtitle="支持 socks5://user:pass@host:port、http://... 或简写 host:port:user:pass"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">节点备注名</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="如 US 住宅代理" className="obs-input w-full text-xs" required />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">代理地址（支持简写与动态 SID 格式）</label>
            <input
              type="text"
              value={rawUrl}
              onChange={(e) => setRawUrl(e.target.value)}
              placeholder="socks5://user-sid-xxxx:pass@host:1080"
              className="obs-input w-full font-mono text-xs"
              required
            />
          </div>
          <GlassSwitch
            checked={rotateSession}
            onChange={setRotateSession}
            label="启用动态住宅代理自动换线轮换"
            description="自动识别 -sid- / _session_ 与 zooproxy 会话参数，遇 EOF/403 自动切换节点"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModal({ open: false, rect: null })} className="obs-btn">
              取消
            </button>
            <button type="submit" disabled={creating} className="obs-btn obs-btn-gold">
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{creating ? '保存中...' : '保存代理'}</span>
            </button>
          </div>
        </form>
      </FlipModal>
    </div>
  );
};
