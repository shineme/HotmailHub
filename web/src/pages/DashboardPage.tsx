import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Activity,
  ArrowUpRight,
  Database,
  GripVertical,
  Layers,
  MailCheck,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { api, type DashboardStats } from '../lib/api';
import { AnimatedNumber, AwakeningTrendChart } from '../components/motion/DataAwakening';
import { FlipMetricCard } from '../components/motion/FlipMetricCard';
import { SlidingTabs } from '../components/motion/SlidingTabs';
import { SpatialTaskPanel } from '../components/motion/SpatialTaskPanel';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { GlassToast, type ToastState } from '../components/ui/GlassControls';

interface DashboardPageProps {
  onNavigate: (tab: string) => void;
}

type ModuleID = 'health' | 'send' | 'services' | 'api_today' | 'trend' | 'tasks';

interface ModuleDef {
  id: ModuleID;
  colSpan: string;
}

const DEFAULT_MODULES: ModuleDef[] = [
  { id: 'health', colSpan: 'lg:col-span-4' },
  { id: 'send', colSpan: 'lg:col-span-4' },
  { id: 'services', colSpan: 'lg:col-span-4' },
  { id: 'api_today', colSpan: 'lg:col-span-4' },
  { id: 'trend', colSpan: 'lg:col-span-8' },
  { id: 'tasks', colSpan: 'lg:col-span-12' },
];

const LAYOUT_STORAGE_KEY = 'hotmailhub_dashboard_order_v1';

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const [rangeKey, setRangeKey] = useState<'24h' | '7d' | '30d'>('24h');
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 2600);
  };

  // 02 Free Module Drag state
  const [moduleOrder, setModuleOrder] = useState<ModuleID[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) || '[]');
      if (Array.isArray(saved) && saved.length === DEFAULT_MODULES.length) {
        return saved;
      }
    } catch {
      // ignore
    }
    return DEFAULT_MODULES.map((m) => m.id);
  });
  const [draggingId, setDraggingId] = useState<ModuleID | null>(null);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStartRef = useRef<{ id: ModuleID; startX: number; startY: number; active: boolean } | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // 05 Spatial Task Expansion state
  const [spatialOpen, setSpatialOpen] = useState(false);
  const [spatialOriginRect, setSpatialOriginRect] = useState<DOMRect | null>(null);

  // 06 One-Click Aggregation state
  const [aggregated, setAggregated] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const [aggOffsets, setAggOffsets] = useState<Record<string, { dx: number; dy: number; rot: number; scale: number; z: number }>>({});

  const loadStats = async (silent = false, notify = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api<DashboardStats>(`/api/admin/dashboard?range=${rangeKey}`);
      setStats(data);
      if (notify) showToast('仪表盘指标数据已刷新', 'success');
    } catch {
      if (notify) showToast('刷新仪表盘失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStats(false);
    const timer = window.setInterval(() => void loadStats(true), 12000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey]);

  // Shortcut 'G' for One-Click Aggregation
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'TEXTAREA') return;
      if (e.key === 'g' || e.key === 'G') {
        toggleAggregation();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aggregated]);

  // Compute 3D stacked offsets toward center of Dashboard grid (Interaction 06)
  useLayoutEffect(() => {
    if (!aggregated) {
      setAggOffsets({});
      return;
    }
    const grid = gridRef.current;
    if (!grid) return;
    const gRect = grid.getBoundingClientRect();
    const cx = gRect.left + gRect.width / 2;
    const cy = gRect.top + Math.min(gRect.height / 2, 260);

    const next: Record<string, { dx: number; dy: number; rot: number; scale: number; z: number }> = {};
    moduleOrder.forEach((id, idx) => {
      const el = cardRefs.current[id];
      if (!el) return;
      const r = el.getBoundingClientRect();
      const ecx = r.left + r.width / 2;
      const ecy = r.top + r.height / 2;
      const dx = cx - ecx + (idx - 2.5) * 8;
      const dy = cy - ecy + (idx - 2.5) * 6;
      const rot = (idx - 2.5) * 3.2;
      const scale = Math.max(0.46, 0.62 - idx * 0.025);
      next[id] = { dx, dy, rot, scale, z: 30 - idx };
    });
    setAggOffsets(next);
  }, [aggregated, moduleOrder]);

  const toggleAggregation = () => {
    if (spatialOpen) setSpatialOpen(false);
    setAggregated((v) => !v);
  };

  // 02 Free Module Drag pointer handlers
  const handleModulePointerDown = (id: ModuleID, e: React.PointerEvent) => {
    if (aggregated || spatialOpen) return;
    if ((e.target as HTMLElement).closest('button, a, select, input')) return;
    dragStartRef.current = { id, startX: e.clientX, startY: e.clientY, active: false };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const st = dragStartRef.current;
      if (!st) return;
      const dx = e.clientX - st.startX;
      const dy = e.clientY - st.startY;
      if (!st.active && Math.hypot(dx, dy) > 8) {
        st.active = true;
        setDraggingId(st.id);
      }
      if (st.active) {
        setDragOffset({ x: dx, y: dy });
        // Hit-test other cards for live reflow across rows & columns
        for (const targetId of moduleOrder) {
          if (targetId === st.id) continue;
          const el = cardRefs.current[targetId];
          if (!el) continue;
          const r = el.getBoundingClientRect();
          if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
            setModuleOrder((prev) => {
              const fromIdx = prev.indexOf(st.id);
              const toIdx = prev.indexOf(targetId);
              if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return prev;
              const copy = [...prev];
              const [moved] = copy.splice(fromIdx, 1);
              copy.splice(toIdx, 0, moved);
              localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(copy));
              return copy;
            });
            // Re-anchor pointer offset smoothly
            st.startX = e.clientX;
            st.startY = e.clientY;
            setDragOffset({ x: 0, y: 0 });
            break;
          }
        }
      }
    };

    const onUp = () => {
      if (dragStartRef.current) {
        dragStartRef.current = null;
        setDraggingId(null);
        setDragOffset({ x: 0, y: 0 });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [moduleOrder]);

  const resetLayout = () => {
    const def = DEFAULT_MODULES.map((m) => m.id);
    setModuleOrder(def);
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(def));
    showToast('已恢复默认模块网格布局', 'success');
  };

  const openSpatialTasks = () => {
    if (aggregated) {
      setAggregated(false);
      return;
    }
    const el = cardRefs.current['tasks'];
    if (el) {
      setSpatialOriginRect(el.getBoundingClientRect());
    }
    setSpatialOpen(true);
  };

  const s = stats;
  const total = s?.total ?? 0;
  const avail = s?.available ?? 0;
  const unchecked = s?.unchecked ?? 0;
  const errCount = s?.error ?? 0;
  const sendVerified = s?.can_send_verified ?? 0;
  const sendScope = s?.can_send_scope_ok ?? 0;
  const sendTotalCapable = sendVerified + sendScope;
  const sendNoScope = s?.send_no_scope ?? 0;
  const sendBlocked = s?.send_blocked ?? 0;

  const renderModule = (id: ModuleID, index: number) => {
    const def = DEFAULT_MODULES.find((m) => m.id === id)!;
    const isDragging = draggingId === id;
    const agg = aggOffsets[id];

    let inner: React.ReactNode = null;

    switch (id) {
      case 'health':
        inner = (
          <FlipMetricCard
            beam
            disabledFlip={isDragging || aggregated}
            className="h-full"
            front={
              <div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[12.5px] font-medium text-[#aab3c5]">
                    <Database className="h-4 w-4 text-[#f5c26b]" />
                    <span>号池全局健康度</span>
                  </span>
                  <span className="rounded-full bg-[#4ade80]/15 px-2.5 py-0.5 font-mono text-[11px] text-[#4ade80]">
                    可用 {s?.available_pct ?? 0}%
                  </span>
                </div>
                <div className="mt-4 flex items-baseline gap-2.5">
                  <AnimatedNumber value={avail} className="text-[36px] font-bold tracking-tight text-white" />
                  <span className="font-mono text-[13px] text-[#78839a]">/ {total} 总邮箱</span>
                </div>
                {/* Multi-segment ratio bar */}
                <div className="mt-4 flex h-2 w-full overflow-hidden rounded-full bg-white/8">
                  <div
                    className="bg-[#4ade80] transition-all duration-700"
                    style={{ width: `${total ? (avail / total) * 100 : 0}%` }}
                  />
                  <div
                    className="bg-[#8ab4ff] transition-all duration-700"
                    style={{ width: `${total ? (unchecked / total) * 100 : 0}%` }}
                  />
                  <div
                    className="bg-[#fb7185] transition-all duration-700"
                    style={{ width: `${total ? (errCount / total) * 100 : 0}%` }}
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-3 font-mono text-[11px] text-[#848ea3]">
                  <span className="text-[#4ade80]">● 可用 {avail}</span>
                  <span className="text-[#8ab4ff]">● 待测 {unchecked}</span>
                  <span className="text-[#fb7185]">● 失效 {errCount}</span>
                  <span className="text-[#f5c26b]">● 租约中 {s?.reserved ?? 0}</span>
                </div>
              </div>
            }
            back={
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-white">分组健康分布对比</span>
                  <span className="font-mono text-[11px] text-[#f5c26b]">{s?.groups.length ?? 0} 个分组</span>
                </div>
                <div className="space-y-2.5">
                  {(s?.groups || []).slice(0, 4).map((g) => (
                    <div key={g.id}>
                      <div className="mb-1 flex justify-between text-[11.5px]">
                        <span className="truncate text-[#cbd5e1]">{g.name}</span>
                        <span className="font-mono text-[#848ea3]">
                          {g.available_count ?? 0}/{g.total_count ?? 0} ({g.available_pct ?? 0}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/8">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${g.available_pct ?? 0}%`,
                            backgroundColor: g.color || '#f5c26b',
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            }
          />
        );
        break;

      case 'send':
        inner = (
          <FlipMetricCard
            disabledFlip={isDragging || aggregated}
            beamColor2="#4ade80"
            beamColor3="#8ab4ff"
            className="h-full"
            front={
              <div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[12.5px] font-medium text-[#aab3c5]">
                    <Send className="h-4 w-4 text-[#8ab4ff]" />
                    <span>号池发件权限探测</span>
                  </span>
                  <span className="rounded-full bg-[#8ab4ff]/15 px-2.5 py-0.5 font-mono text-[11px] text-[#8ab4ff]">
                    双层检测
                  </span>
                </div>
                <div className="mt-4 flex items-baseline gap-2.5">
                  <AnimatedNumber value={sendTotalCapable} className="text-[36px] font-bold tracking-tight text-white" />
                  <span className="font-mono text-[13px] text-[#78839a]">可发件账号</span>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 font-mono text-[11.5px]">
                  <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-1.5 text-[#4ade80]">
                    实测通过 {sendVerified}
                  </div>
                  <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2.5 py-1.5 text-[#8ab4ff]">
                    Scope就绪 {sendScope}
                  </div>
                </div>
              </div>
            }
            back={
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-white">发件能力拆解明细</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('tasks')}
                    className="text-[11px] text-[#8ab4ff] hover:underline"
                  >
                    去实测发件 →
                  </button>
                </div>
                <div className="space-y-2 text-[12px]">
                  {[
                    { label: '已实测发件 (verified)', val: sendVerified, color: '#4ade80' },
                    { label: '具备 Scope (scope_ok)', val: sendScope, color: '#8ab4ff' },
                    { label: '仅支持收件 (no_scope)', val: sendNoScope, color: '#f5c26b' },
                    { label: '发件风控拦截 (send_blocked)', val: sendBlocked, color: '#fb7185' },
                  ].map((row) => (
                    <div key={row.label} className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                      <span className="text-[#aab3c5]">{row.label}</span>
                      <span className="font-mono font-semibold" style={{ color: row.color }}>
                        {row.val}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            }
          />
        );
        break;

      case 'services':
        inner = (
          <FlipMetricCard
            disabledFlip={isDragging || aggregated}
            className="h-full"
            front={
              <div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[12.5px] font-medium text-[#aab3c5]">
                    <Layers className="h-4 w-4 text-[#4ade80]" />
                    <span>按服务防重与复用库存</span>
                  </span>
                  <span className="font-mono text-[11px] text-[#78839a]">跨服务可复用</span>
                </div>
                <div className="mt-4 space-y-2.5">
                  {(s?.service_stocks || []).slice(0, 3).map((st) => (
                    <div
                      key={st.service}
                      className="flex items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-[#f5c26b]" />
                        <span className="font-mono text-[12.5px] font-semibold uppercase text-white">{st.service}</span>
                      </div>
                      <div className="font-mono text-[12px]">
                        <span className="text-[#4ade80]">余 {st.remaining}</span>
                        <span className="mx-1.5 text-white/20">|</span>
                        <span className="text-[#848ea3]">已用 {st.used}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            }
            back={
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-white">全服务库存消耗图谱</span>
                  <span className="font-mono text-[11px] text-[#78839a]">used / blocked / rem</span>
                </div>
                <div className="space-y-2.5">
                  {(s?.service_stocks || []).slice(0, 4).map((st) => {
                    const sum = Math.max(1, st.remaining + st.used + st.blocked);
                    return (
                      <div key={st.service}>
                        <div className="mb-1 flex justify-between font-mono text-[11px]">
                          <span className="uppercase text-white">{st.service}</span>
                          <span className="text-[#848ea3]">
                            余 {st.remaining} · 用 {st.used} · 封 {st.blocked}
                          </span>
                        </div>
                        <div className="flex h-1.5 overflow-hidden rounded-full bg-white/8">
                          <div className="bg-[#4ade80]" style={{ width: `${(st.remaining / sum) * 100}%` }} />
                          <div className="bg-[#8ab4ff]" style={{ width: `${(st.used / sum) * 100}%` }} />
                          <div className="bg-[#fb7185]" style={{ width: `${(st.blocked / sum) * 100}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            }
          />
        );
        break;

      case 'api_today':
        inner = (
          <FlipMetricCard
            disabledFlip={isDragging || aggregated}
            className="h-full"
            front={
              <div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-[12.5px] font-medium text-[#aab3c5]">
                    <MailCheck className="h-4 w-4 text-[#f5c26b]" />
                    <span>今日 Open API 调度</span>
                  </span>
                  {(s?.stale_refresh_count ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#fbbf24]/15 px-2 py-0.5 font-mono text-[10.5px] text-[#fbbf24]">
                      <ShieldAlert className="h-3 w-3" />
                      {s?.stale_refresh_count} 待保活
                    </span>
                  )}
                </div>
                <div className="mt-4 flex items-baseline gap-2">
                  <AnimatedNumber value={s?.today_api_calls ?? 0} className="text-[36px] font-bold text-white" />
                  <span className="font-mono text-[12.5px] text-[#78839a]">今日总调用</span>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 text-center font-mono text-[11px]">
                  <div className="rounded-xl bg-white/[0.03] py-1.5">
                    <div className="text-[#f5c26b]">{s?.today_claims ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">取号</div>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] py-1.5">
                    <div className="text-[#8ab4ff]">{s?.today_reads ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">取件</div>
                  </div>
                  <div className="rounded-xl bg-white/[0.03] py-1.5">
                    <div className="text-[#4ade80]">{s?.today_sends ?? 0}</div>
                    <div className="text-[10px] text-[#78839a]">发件</div>
                  </div>
                </div>
              </div>
            }
            back={
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-[13px] font-semibold text-white">调度快捷入口</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('apikeys')}
                    className="text-[11px] text-[#f5c26b] hover:underline"
                  >
                    API 调试台 →
                  </button>
                </div>
                <div className="space-y-2 text-[12px] text-[#aab3c5]">
                  <div className="flex justify-between rounded-xl bg-white/[0.03] px-3 py-2">
                    <span>待保活提醒（60天未刷新）</span>
                    <span className="font-mono text-[#fbbf24]">{s?.stale_refresh_count ?? 0} 个</span>
                  </div>
                  <div className="flex justify-between rounded-xl bg-white/[0.03] px-3 py-2">
                    <span>当前活跃租约锁</span>
                    <span className="font-mono text-[#8ab4ff]">{s?.reserved ?? 0} 个</span>
                  </div>
                </div>
              </div>
            }
          />
        );
        break;

      case 'trend':
        inner = (
          <SpotlightCard liftOnHover={!isDragging && !aggregated} className="h-full p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-[14px] font-semibold text-white">
                  <Sparkles className="h-4 w-4 text-[#f5c26b]" />
                  <span>API 调度与发件趋势（Data Awakening）</span>
                </div>
                <div className="mt-0.5 flex items-center gap-4 font-mono text-[11px] text-[#848ea3]">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#f5c26b]" /> 取号/取件调用
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#8ab4ff]" /> Graph 发件
                  </span>
                </div>
              </div>

              {/* 04 Sliding Highlight Tabs */}
              <SlidingTabs
                value={rangeKey}
                onChange={(v) => setRangeKey(v as '24h' | '7d' | '30d')}
                options={[
                  { id: '24h', label: '24 小时' },
                  { id: '7d', label: '近 7 天' },
                  { id: '30d', label: '近 30 天' },
                ]}
              />
            </div>

            <AwakeningTrendChart data={s?.trend || []} />
          </SpotlightCard>
        );
        break;

      case 'tasks':
        inner = (
          <SpotlightCard
            beam={(s?.recent_tasks || []).some((t) => t.status === 'running')}
            beamColor2="#8ab4ff"
            beamColor3="#4ade80"
            liftOnHover={!isDragging && !aggregated}
            onClick={(e) => {
              if (dragStartRef.current?.active || isDragging) return;
              if ((e.target as HTMLElement).closest('button')) return;
              openSpatialTasks();
            }}
            className="cursor-pointer p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-[#8ab4ff]/35 bg-[#8ab4ff]/15 text-[#8ab4ff]">
                  <Activity className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2 text-[14.5px] font-semibold text-white">
                    <span>今日任务面板（点击原位空间展开 4 列视图）</span>
                    <ArrowUpRight className="h-4 w-4 text-[#f5c26b]" />
                  </div>
                  <p className="text-[12px] text-[#848ea3]">
                    最近调度 {s?.recent_tasks.length ?? 0} 项批量测活 / 发件实测 / 令牌刷新任务 · 点击卡片原位展开全部详情
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openSpatialTasks();
                  }}
                  className="obs-btn obs-btn-gold text-xs"
                >
                  展开空间面板
                </button>
              </div>
            </div>

            {/* Preview strip (max 4 inline) */}
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {(s?.recent_tasks || []).slice(0, 4).map((t) => {
                const pct = t.total > 0 ? Math.round((t.processed / t.total) * 100) : 0;
                return (
                  <div key={t.id} className="rounded-xl border border-white/8 bg-white/[0.03] px-3.5 py-2.5">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <span className="font-mono text-[#aab3c5]">{t.type}</span>
                      <span className={t.status === 'running' ? 'text-[#8ab4ff]' : 'text-[#4ade80]'}>{pct}%</span>
                    </div>
                    <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-white/8">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#f5c26b] to-[#4ade80]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex justify-between font-mono text-[10.5px] text-[#78839a]">
                      <span>
                        {t.processed}/{t.total}
                      </span>
                      <span>
                        ✓{t.success_count} ✗{t.fail_count}
                      </span>
                    </div>
                  </div>
                );
              })}
              {(s?.recent_tasks || []).length === 0 && (
                <div className="col-span-full rounded-xl border border-dashed border-white/10 py-4 text-center text-[12px] text-[#78839a]">
                  暂无任务记录，点击“展开空间面板”或前往“测活与保活”启动任务
                </div>
              )}
            </div>
          </SpotlightCard>
        );
        break;
    }

    const transformStyle = aggregated && agg
      ? `translate3d(${agg.dx}px, ${agg.dy}px, ${agg.z}px) scale(${agg.scale}) rotateZ(${agg.rot}deg)`
      : isDragging
        ? `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) scale(1.03)`
        : spatialOpen
          ? 'scale(0.95)'
          : 'none';

    return (
      <motion.div
        key={id}
        layout={!aggregated}
        ref={(el) => {
          cardRefs.current[id] = el;
        }}
        initial={{ opacity: 0, y: 14 }}
        animate={{
          opacity: spatialOpen && id !== 'tasks' ? 0.35 : 1,
          y: 0,
        }}
        transition={{
          layout: { type: 'spring', stiffness: 320, damping: 28 },
          opacity: { duration: 0.35, delay: index * 0.055 },
          y: { duration: 0.45, delay: index * 0.055, ease: [0.16, 1, 0.3, 1] },
        }}
        onPointerDown={(e) => handleModulePointerDown(id, e)}
        style={{
          transform: transformStyle,
          zIndex: isDragging ? 40 : aggregated && agg ? agg.z : 1,
          transition: aggregated || !isDragging ? 'transform 560ms cubic-bezier(0.16, 1, 0.3, 1), opacity 320ms ease' : 'none',
        }}
        className={`relative ${def.colSpan}`}
      >
        {/* Drag affordance badge cleanly anchored bottom-left so it never overlaps top-right badges */}
        {!aggregated && (
          <div
            title="按住拖动跨行跨列重排模块"
            className="pointer-events-none absolute bottom-4 left-5 z-20 flex items-center gap-1 text-[10.5px] text-[#78839a]/55"
          >
            <GripVertical className="h-3 w-3" />
            <span>拖拽排序</span>
          </div>
        )}
        {inner}
      </motion.div>
    );
  };

  return (
    <div className="space-y-5">
      <GlassToast toast={toast} />
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold tracking-tight text-white">总览驾驶舱</h2>
          <p className="text-[12.5px] text-[#848ea3]">
            支持模块按住拖拽重排、卡片点击 3D 翻转图表、今日任务原位空间展开，以及一键 3D 聚合（快捷键 G）
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void loadStats(false, true)} className="obs-btn text-xs">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新指标</span>
          </button>
          <button type="button" onClick={resetLayout} className="obs-btn text-xs">
            <RotateCcw className="h-3.5 w-3.5" />
            <span>重置布局</span>
          </button>
          <button
            type="button"
            onClick={toggleAggregation}
            className={`obs-btn text-xs ${aggregated ? 'obs-btn-gold' : ''}`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>{aggregated ? '散开复原 (G)' : '一键聚合 (G)'}</span>
          </button>
        </div>
      </div>

      {/* Interactive 12-col Dashboard Grid */}
      <div
        ref={gridRef}
        onClick={() => {
          if (aggregated) setAggregated(false);
        }}
        className={`relative grid grid-cols-1 gap-4 lg:grid-cols-12 ${aggregated ? 'min-h-[540px] cursor-pointer' : ''}`}
      >
        {aggregated && (
          <div className="pointer-events-none absolute inset-x-0 bottom-6 z-40 text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#f5c26b]/35 bg-[#0b0e16]/90 px-4 py-1.5 text-[12px] text-[#f5c26b] shadow-2xl backdrop-blur-xl">
              3D 卡片堆叠聚合态 · 共 {total} 邮箱 / 可用 {avail} / 可发件 {sendTotalCapable} · 点击任意位置或按 G 散开复原
            </span>
          </div>
        )}
        {moduleOrder.map((id, idx) => renderModule(id, idx))}
      </div>

      {/* 05 Spatial Card Expansion Modal */}
      <SpatialTaskPanel
        open={spatialOpen}
        originRect={spatialOriginRect}
        tasks={s?.recent_tasks || []}
        onClose={() => setSpatialOpen(false)}
        onOpenTasksPage={() => {
          setSpatialOpen(false);
          onNavigate('tasks');
        }}
      />
    </div>
  );
};
