import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  FolderPlus,
  Layers,
  Loader2,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { api, type Group, type ProxyNode, type ServiceType } from '../lib/api';
import { FlipModal } from '../components/motion/FlipModal';
import { SlidingTabs } from '../components/motion/SlidingTabs';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { GlassColorSwatches, GlassSwitch, GlassToast, type ToastState } from '../components/ui/GlassControls';
import { GlassSelect } from '../components/ui/GlassSelect';

interface GroupsPageProps {
  onDrillToAccounts?: (filter: { groupId: number; service: string; serviceMode: 'unused' | 'used' }) => void;
}

export const GroupsPage: React.FC<GroupsPageProps> = ({ onDrillToAccounts }) => {
  const [subTab, setSubTab] = useState<'groups' | 'types'>('groups');
  const [groups, setGroups] = useState<Group[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([]);
  const [proxies, setProxies] = useState<ProxyNode[]>([]);

  // Group modals
  const [modal, setModal] = useState<{ open: boolean; rect: DOMRect | null; editing: Group | null }>({
    open: false,
    rect: null,
    editing: null,
  });
  const [deleteModal, setDeleteModal] = useState<{ open: boolean; rect: DOMRect | null; group: Group | null }>({
    open: false,
    rect: null,
    group: null,
  });

  // Group form state
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [color, setColor] = useState('#f5c26b');
  const [proxyMode, setProxyMode] = useState('follow_global');
  const [proxyId, setProxyId] = useState<string>('');
  const [leaseSec, setLeaseSec] = useState(300);
  const [autoKeepalive, setAutoKeepalive] = useState(true);
  const [keepaliveDays, setKeepaliveDays] = useState(30);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Task Type modals & form state
  const [typeModal, setTypeModal] = useState<{ open: boolean; rect: DOMRect | null; editing: ServiceType | null }>({
    open: false,
    rect: null,
    editing: null,
  });
  const [delTypeModal, setDelTypeModal] = useState<{ open: boolean; rect: DOMRect | null; item: ServiceType | null }>({
    open: false,
    rect: null,
    item: null,
  });
  const [stCode, setStCode] = useState('');
  const [stName, setStName] = useState('');
  const [stColor, setStColor] = useState('#f5c26b');
  const [stDesc, setStDesc] = useState('');
  const [stLeaseSec, setStLeaseSec] = useState(300);
  const [stNeedSend, setStNeedSend] = useState(false);
  const [stEnabled, setStEnabled] = useState(true);
  const [savingType, setSavingType] = useState(false);
  const [deletingType, setDeletingType] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 3200);
  };

  const load = async () => {
    const [g, st, p] = await Promise.all([
      api<Group[]>('/api/admin/groups'),
      api<ServiceType[]>('/api/admin/service-types'),
      api<ProxyNode[]>('/api/admin/proxies'),
    ]);
    setGroups(g);
    setServiceTypes(st);
    setProxies(p);
  };

  useEffect(() => {
    void load();
  }, []);

  const openModal = (e: React.MouseEvent<HTMLButtonElement>, g: Group | null) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (g) {
      setName(g.name);
      setDesc(g.description);
      setColor(g.color);
      setProxyMode(g.proxy_mode);
      setProxyId(g.default_proxy_id ? String(g.default_proxy_id) : '');
      setLeaseSec(g.default_lease_sec);
      setAutoKeepalive(g.auto_keepalive);
      setKeepaliveDays(g.keepalive_interval_days);
    } else {
      setName('');
      setDesc('');
      setColor('#7db1ff');
      setProxyMode('follow_global');
      setProxyId('');
      setLeaseSec(300);
      setAutoKeepalive(true);
      setKeepaliveDays(30);
    }
    setModal({ open: true, rect, editing: g });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    const payload = {
      name,
      description: desc,
      color,
      proxy_mode: proxyMode,
      default_proxy_id: proxyId ? Number(proxyId) : null,
      default_lease_sec: leaseSec,
      auto_keepalive: autoKeepalive,
      keepalive_interval_days: keepaliveDays,
    };
    try {
      if (modal.editing) {
        await api(`/api/admin/groups/${modal.editing.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        showToast(`分组「${name}」已更新`, 'success');
      } else {
        await api('/api/admin/groups', { method: 'POST', body: JSON.stringify(payload) });
        showToast(`分组「${name}」已创建`, 'success');
      }
      setModal({ open: false, rect: null, editing: null });
      void load();
    } catch (err: any) {
      showToast(err?.message || '保存失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteModal.group || deleting) return;
    setDeleting(true);
    const g = deleteModal.group;
    try {
      await api(`/api/admin/groups/${g.id}`, { method: 'DELETE' });
      setDeleteModal({ open: false, rect: null, group: null });
      showToast(`分组「${g.name}」已删除，组内账号已迁回 default`, 'success');
      void load();
    } catch (err: any) {
      showToast(err?.message || '删除分组失败', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const openTypeModal = (e: React.MouseEvent<HTMLButtonElement>, item: ServiceType | null) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (item) {
      setStCode(item.code);
      setStName(item.name);
      setStColor(item.color);
      setStDesc(item.description);
      setStLeaseSec(item.default_lease_sec);
      setStNeedSend(item.need_send_default);
      setStEnabled(item.enabled);
    } else {
      setStCode('');
      setStName('');
      setStColor('#34d399');
      setStDesc('');
      setStLeaseSec(300);
      setStNeedSend(false);
      setStEnabled(true);
    }
    setTypeModal({ open: true, rect, editing: item });
  };

  const handleSaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingType) return;
    setSavingType(true);
    const payload = {
      code: stCode.trim().toLowerCase(),
      name: stName.trim() || stCode.trim(),
      color: stColor,
      description: stDesc.trim(),
      default_lease_sec: stLeaseSec,
      need_send_default: stNeedSend,
      enabled: stEnabled,
    };
    try {
      if (typeModal.editing) {
        await api(`/api/admin/service-types/${typeModal.editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        showToast(`任务类型「${payload.name}」已更新`, 'success');
      } else {
        await api('/api/admin/service-types', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast(`已新增任务类型「${payload.name}」(${payload.code})`, 'success');
      }
      setTypeModal({ open: false, rect: null, editing: null });
      void load();
    } catch (err: any) {
      showToast(err?.message || '保存任务类型失败', 'error');
    } finally {
      setSavingType(false);
    }
  };

  const confirmDeleteType = async () => {
    if (!delTypeModal.item || deletingType) return;
    setDeletingType(true);
    const item = delTypeModal.item;
    try {
      await api(`/api/admin/service-types/${item.id}`, { method: 'DELETE' });
      setDelTypeModal({ open: false, rect: null, item: null });
      showToast(`已删除任务类型「${item.name}」（历史注册记录仍保留）`, 'success');
      void load();
    } catch (err: any) {
      showToast(err?.message || '删除失败', 'error');
    } finally {
      setDeletingType(false);
    }
  };

  return (
    <div className="space-y-5">
      <GlassToast toast={toast} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold text-white">分组管理与任务类型（服务防重矩阵）</h2>
          <p className="text-[12.5px] text-[#848ea3]">
            直观查看每个分组在 Devin、Cursor 及自定义任务上的「已注册 / 剩余可取」进度，支持一键下钻筛选对应邮箱
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <SlidingTabs
            value={subTab}
            onChange={(v) => setSubTab(v as 'groups' | 'types')}
            options={[
              { id: 'groups', label: '分组与注册进度', count: groups.length },
              { id: 'types', label: '任务类型配置', count: serviceTypes.length },
            ]}
          />

          {subTab === 'groups' ? (
            <button type="button" onClick={(e) => openModal(e, null)} className="obs-btn obs-btn-gold text-xs">
              <FolderPlus className="h-3.5 w-3.5" />
              <span>新建分组</span>
            </button>
          ) : (
            <button type="button" onClick={(e) => openTypeModal(e, null)} className="obs-btn obs-btn-gold text-xs">
              <Plus className="h-3.5 w-3.5" />
              <span>新增任务类型</span>
            </button>
          )}
        </div>
      </div>

      {subTab === 'groups' ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {groups.map((g) => {
            const statsList = g.service_stats || [];
            return (
              <SpotlightCard key={g.id} tilt liftOnHover maxTilt={2.6} spotColor="rgba(125, 177, 255, 0.14)" className="p-5">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: g.color || '#f5c26b' }} />
                    <div>
                      <h3 className="text-[15.5px] font-semibold text-white">{g.name}</h3>
                      <p className="text-[11.5px] text-[#848ea3]">{g.description || '暂无描述'}</p>
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={(e) => openModal(e, g)} className="obs-btn px-2.5 py-1 text-[11px]">
                      配置
                    </button>
                    {g.id !== 1 && (
                      <button
                        type="button"
                        onClick={(e) => setDeleteModal({ open: true, rect: e.currentTarget.getBoundingClientRect(), group: g })}
                        className="obs-btn px-2 py-1 text-[11px] text-[#fb7185]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Group Pool Base Metrics */}
                <div className="mt-4 grid grid-cols-3 gap-2 text-center font-mono text-xs">
                  <div className="rounded-xl bg-white/[0.03] py-2">
                    <div className="text-white">{g.total_count ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">组内总邮箱</div>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] py-2">
                    <div className="text-[#34d399]">{g.available_count ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">健康可用</div>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] py-2">
                    <div className="text-[#7db1ff]">{g.can_send_count ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">支持发件</div>
                  </div>
                </div>

                {/* Per-Task-Type Registration Matrix */}
                <div className="mt-4 space-y-2.5 border-t border-white/8 pt-3.5">
                  <div className="flex items-center justify-between text-[11.5px] text-[#848ea3]">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Layers className="h-3.5 w-3.5 text-[#f5c26b]" />
                      <span>各任务类型注册与剩余分布</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSubTab('types')}
                      className="text-[11px] text-[#7db1ff] hover:underline"
                    >
                      管理任务类型 →
                    </button>
                  </div>

                  {statsList.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-white/10 py-3 text-center text-xs text-[#78839a]">
                      暂未配置任务类型
                    </div>
                  ) : (
                    statsList.map((st) => {
                      const denom = Math.max(1, st.used + st.remaining + st.blocked + st.reserved);
                      const usedPct = Math.round((st.used / denom) * 100);
                      return (
                        <div
                          key={st.code}
                          className="rounded-xl border border-white/8 bg-white/[0.025] px-3 py-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: st.color || '#f5c26b' }} />
                              <span className="text-[12.5px] font-semibold text-white">{st.name}</span>
                              <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-[#848ea3]">
                                {st.code}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 font-mono text-[11.5px]">
                              <span className="text-[#34d399]">剩余 {st.remaining}</span>
                              <span className="text-[#7db1ff]">已用 {st.used}</span>
                              {st.blocked > 0 && <span className="text-[#fb7185]">拉黑 {st.blocked}</span>}
                            </div>
                          </div>

                          <div className="mt-2 flex items-center gap-3">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/8">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${usedPct}%`,
                                  backgroundColor: st.color || '#f5c26b',
                                }}
                              />
                            </div>
                            {onDrillToAccounts && (
                              <div className="flex items-center gap-2 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => onDrillToAccounts({ groupId: g.id, service: st.code, serviceMode: 'unused' })}
                                  className="inline-flex items-center gap-0.5 text-[#34d399] hover:underline"
                                >
                                  <span>查未用</span>
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDrillToAccounts({ groupId: g.id, service: st.code, serviceMode: 'used' })}
                                  className="inline-flex items-center gap-0.5 text-[#7db1ff] hover:underline"
                                >
                                  <span>查已用</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </SpotlightCard>
            );
          })}
        </div>
      ) : (
        /* Task Types Management Tab */
        <div className="space-y-4">
          <SpotlightCard className="p-4 text-[12.5px] text-[#aab3c5]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>
                任务类型标识（<code className="font-mono text-[#f5c26b]">code</code>）对应 Open API 中的{' '}
                <code className="font-mono text-[#7db1ff]">service</code> 参数。同一邮箱在某任务类型下标记已用后，后续同任务调用绝不重复提取，但仍可被其他任务类型正常提取复用。
              </span>
            </div>
          </SpotlightCard>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {serviceTypes.map((st) => (
              <SpotlightCard key={st.id} tilt liftOnHover maxTilt={2.6} className="p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="h-3.5 w-3.5 rounded-full" style={{ backgroundColor: st.color || '#f5c26b' }} />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-semibold text-white">{st.name}</span>
                        <span className="rounded bg-white/8 px-1.5 py-0.5 font-mono text-[10.5px] text-[#f5c26b]">
                          {st.code}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11.5px] text-[#848ea3]">{st.description || '暂无说明'}</p>
                    </div>
                  </div>

                  <div className="flex gap-1">
                    <button type="button" onClick={(e) => openTypeModal(e, st)} className="obs-btn px-2.5 py-1 text-[11px]">
                      <SlidersHorizontal className="h-3 w-3" />
                      <span>编辑</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => setDelTypeModal({ open: true, rect: e.currentTarget.getBoundingClientRect(), item: st })}
                      className="obs-btn px-2 py-1 text-[11px] text-[#fb7185]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 text-center font-mono text-xs">
                  <div className="rounded-xl bg-white/[0.03] py-2">
                    <div className="text-[#34d399]">{st.remaining_count ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">全池剩余</div>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] py-2">
                    <div className="text-[#7db1ff]">{st.used_count ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">已注册</div>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] py-2">
                    <div className="text-[#fb7185]">{st.blocked_count ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">已拉黑</div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between border-t border-white/8 pt-3 text-[11px] text-[#848ea3]">
                  <span>默认租约: {st.default_lease_sec}s · {st.need_send_default ? '默认需发件权限' : '收件即可'}</span>
                  <span className={st.enabled ? 'text-[#34d399]' : 'text-[#fb7185]'}>
                    {st.enabled ? '● 已启用' : '● 已停用'}
                  </span>
                </div>
              </SpotlightCard>
            ))}
          </div>
        </div>
      )}

      {/* Group Edit FLIP Modal */}
      <FlipModal
        open={modal.open}
        originRect={modal.rect}
        onClose={() => setModal({ open: false, rect: null, editing: null })}
        title={modal.editing ? `编辑分组 · ${modal.editing.name}` : '新建邮箱分组'}
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">分组名称</label>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} className="obs-input w-full text-xs" required />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">标识颜色</label>
              <GlassColorSwatches value={color} onChange={setColor} />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">分组描述</label>
            <input type="text" value={desc} onChange={(e) => setDesc(e.target.value)} className="obs-input w-full text-xs" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">代理策略</label>
              <GlassSelect
                className="w-full"
                value={proxyMode}
                onChange={setProxyMode}
                options={[
                  { value: 'follow_global', label: '跟随全局设置' },
                  { value: 'direct', label: '强制直连' },
                  { value: 'proxy', label: '指定代理节点' },
                  { value: 'pool_round_robin', label: '代理池轮询' },
                  { value: 'direct_fallback_proxy', label: '直连优先遇 429 切代理' },
                ]}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">绑定代理节点</label>
              <GlassSelect
                className="w-full"
                value={proxyId}
                onChange={setProxyId}
                options={[
                  { value: '', label: '自动 / 不指定' },
                  ...proxies.map((p) => ({ value: String(p.id), label: p.name, badge: p.protocol })),
                ]}
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">默认租约超时（秒）</label>
              <input
                type="number"
                value={leaseSec}
                onChange={(e) => setLeaseSec(Number(e.target.value))}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">自动保活周期（天）</label>
              <input
                type="number"
                value={keepaliveDays}
                onChange={(e) => setKeepaliveDays(Number(e.target.value))}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
          </div>
          <GlassSwitch
            checked={autoKeepalive}
            onChange={setAutoKeepalive}
            label="启用该分组自动保活"
            description="后台低并发自动刷新休眠令牌，防止微软 90 天不活跃过期"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModal({ open: false, rect: null, editing: null })} className="obs-btn">
              取消
            </button>
            <button type="submit" disabled={saving} className="obs-btn obs-btn-gold">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{saving ? '保存中...' : '保存分组'}</span>
            </button>
          </div>
        </form>
      </FlipModal>

      {/* Group Delete Modal */}
      <FlipModal
        open={deleteModal.open}
        originRect={deleteModal.rect}
        onClose={() => setDeleteModal({ open: false, rect: null, group: null })}
        title={`删除分组 · ${deleteModal.group?.name || ''}`}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-2xl border border-[#fb7185]/30 bg-[#fb7185]/10 p-3.5 text-xs text-[#fecdd3]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#fb7185]" />
            <span>确定删除该分组？组内所有邮箱账号将自动安全迁移回默认分组 default。</span>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeleteModal({ open: false, rect: null, group: null })}
              className="obs-btn"
            >
              取消
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void confirmDelete()}
              className="obs-btn border-[#fb7185]/45 bg-[#fb7185]/20 text-[#fecdd3] hover:bg-[#fb7185]/30"
            >
              {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{deleting ? '删除中...' : '确认删除'}</span>
            </button>
          </div>
        </div>
      </FlipModal>

      {/* Task Type Create / Edit FLIP Modal */}
      <FlipModal
        open={typeModal.open}
        originRect={typeModal.rect}
        onClose={() => setTypeModal({ open: false, rect: null, editing: null })}
        title={typeModal.editing ? `编辑任务类型 · ${typeModal.editing.code}` : '新增任务类型（API service）'}
        subtitle="配置后即可在分组卡片实时统计注册进度，并在 Open API claim/mark-used/release 中直接按 code 调用"
      >
        <form onSubmit={handleSaveType} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">任务标识 code（API 传参用，小写字母/数字）</label>
              <input
                type="text"
                value={stCode}
                disabled={!!typeModal.editing}
                onChange={(e) => setStCode(e.target.value)}
                placeholder="例如 windsurf、openai、claude"
                className="obs-input w-full font-mono text-xs disabled:opacity-55"
                required
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">显示名称</label>
              <input
                type="text"
                value={stName}
                onChange={(e) => setStName(e.target.value)}
                placeholder="例如 Windsurf 注册"
                className="obs-input w-full text-xs"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">标签颜色</label>
              <GlassColorSwatches value={stColor} onChange={setStColor} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">默认租约超时（秒）</label>
              <input
                type="number"
                value={stLeaseSec}
                onChange={(e) => setStLeaseSec(Number(e.target.value))}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">说明备注</label>
            <input
              type="text"
              value={stDesc}
              onChange={(e) => setStDesc(e.target.value)}
              placeholder="简述该注册任务用途或注意事项"
              className="obs-input w-full text-xs"
            />
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <GlassSwitch
              checked={stNeedSend}
              onChange={setStNeedSend}
              label="默认要求具备发件权限"
              description="API claim 未显式传 need_send 时自动继承此配置"
            />
            {typeModal.editing && (
              <GlassSwitch
                checked={stEnabled}
                onChange={setStEnabled}
                label="启用此任务类型"
                description="关闭后 API 调用该 service 将被拒绝"
              />
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTypeModal({ open: false, rect: null, editing: null })} className="obs-btn">
              取消
            </button>
            <button type="submit" disabled={savingType} className="obs-btn obs-btn-gold">
              {savingType && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{savingType ? '保存中...' : '保存任务类型'}</span>
            </button>
          </div>
        </form>
      </FlipModal>

      {/* Delete Task Type Modal */}
      <FlipModal
        open={delTypeModal.open}
        originRect={delTypeModal.rect}
        onClose={() => setDelTypeModal({ open: false, rect: null, item: null })}
        title={`删除任务类型 · ${delTypeModal.item?.name || ''}`}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-2xl border border-[#fb7185]/30 bg-[#fb7185]/10 p-3.5 text-xs text-[#fecdd3]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#fb7185]" />
            <span>删除任务类型配置后，已记录在邮箱上的历史防重数据仍会安全保留，如需仅暂停使用建议在「编辑」中关闭启用开关。</span>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDelTypeModal({ open: false, rect: null, item: null })}
              className="obs-btn"
            >
              取消
            </button>
            <button
              type="button"
              disabled={deletingType}
              onClick={() => void confirmDeleteType()}
              className="obs-btn border-[#fb7185]/45 bg-[#fb7185]/20 text-[#fecdd3] hover:bg-[#fb7185]/30"
            >
              {deletingType && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{deletingType ? '删除中...' : '确认删除'}</span>
            </button>
          </div>
        </div>
      </FlipModal>
    </div>
  );
};
