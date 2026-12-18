import React, { useEffect, useRef, useState } from 'react';
import { Activity, KeyRound, Loader2, Play, Send, ShieldCheck, Square } from 'lucide-react';
import { api, type Group, type ProxyNode, type TaskRecord } from '../lib/api';
import { SlidingTabs } from '../components/motion/SlidingTabs';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { GlassToast, type ToastState } from '../components/ui/GlassControls';
import { GlassSelect } from '../components/ui/GlassSelect';

interface TaskSSEEvent {
  task_id: string;
  type: string;
  status: string;
  total: number;
  processed: number;
  success_count: number;
  fail_count: number;
  email?: string;
  ok?: boolean;
  send_verify_status?: string;
  message?: string;
  finished?: boolean;
}

function taskStatusLabel(status: string): string {
  switch (status) {
    case 'running':
      return '运行中';
    case 'completed':
      return '已完成';
    case 'canceled':
      return '已中止';
    case 'interrupted':
      return '重启中断';
    default:
      return status;
  }
}

function parseLogsJSON(raw?: string): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export const TasksPage: React.FC = () => {
  const [taskType, setTaskType] = useState<'check_inbox' | 'check_token' | 'check_send_probe' | 'refresh_tokens'>('check_inbox');
  const [scope, setScope] = useState('all_active');
  const [groupId, setGroupId] = useState(0);
  const [workers, setWorkers] = useState(4);
  const [staleDays, setStaleDays] = useState(30);
  const [probeRecipient, setProbeRecipient] = useState('');
  const [proxyMode, setProxyMode] = useState('');

  const [groups, setGroups] = useState<Group[]>([]);
  const [proxies, setProxies] = useState<ProxyNode[]>([]);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [liveTask, setLiveTask] = useState<TaskSSEEvent | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [starting, setStarting] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const esRef = useRef<EventSource | null>(null);
  const liveTaskRef = useRef<TaskSSEEvent | null>(null);

  useEffect(() => {
    liveTaskRef.current = liveTask;
  }, [liveTask]);

  const showToast = (message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 3200);
  };

  const loadMeta = async (): Promise<TaskRecord[]> => {
    const [g, p, t] = await Promise.all([
      api<Group[]>('/api/admin/groups'),
      api<ProxyNode[]>('/api/admin/proxies'),
      api<TaskRecord[]>('/api/admin/tasks?limit=20'),
    ]);
    setGroups(g);
    setProxies(p);
    setTasks(t);
    return t;
  };

  const syncTaskSnapshot = async (taskId: string) => {
    try {
      const rec = await api<TaskRecord>(`/api/admin/tasks/${encodeURIComponent(taskId)}`);
      setLogs(parseLogsJSON(rec.logs_json));
      setLiveTask({
        task_id: rec.id,
        type: rec.type,
        status: rec.status,
        total: rec.total,
        processed: rec.processed,
        success_count: rec.success_count,
        fail_count: rec.fail_count,
        finished: rec.status !== 'running',
      });
    } catch {
      // ignore
    } finally {
      void loadMeta();
    }
  };

  useEffect(() => {
    void loadMeta().then((t) => {
      if (liveTaskRef.current) return;
      const running = t.find((x) => x.status === 'running');
      if (running) {
        setLogs(parseLogsJSON(running.logs_json));
        setLiveTask({
          task_id: running.id,
          type: running.type,
          status: running.status,
          total: running.total,
          processed: running.processed,
          success_count: running.success_count,
          fail_count: running.fail_count,
          finished: false,
        });
        attachSSE(running.id);
      }
    });
    return () => {
      esRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const attachSSE = (taskId: string) => {
    esRef.current?.close();
    const es = new EventSource(`/api/admin/tasks/${taskId}/stream`);
    esRef.current = es;
    es.onmessage = (evt) => {
      try {
        const data: TaskSSEEvent = JSON.parse(evt.data);
        setLiveTask(data);
        if (data.message) {
          setLogs((prev) => [...prev.slice(-160), `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${data.message}`]);
        }
        if (data.finished) {
          es.close();
          void syncTaskSnapshot(taskId);
        }
      } catch {
        // ignore
      }
    };
    es.onerror = () => {
      es.close();
      void syncTaskSnapshot(taskId);
    };
  };

  const handleStart = async () => {
    if (starting) return;
    setStarting(true);
    setLogs([]);
    try {
      const rec = await api<TaskRecord>('/api/admin/tasks', {
        method: 'POST',
        body: JSON.stringify({
          type: taskType,
          scope,
          group_id: groupId > 0 ? groupId : null,
          workers,
          stale_days: staleDays,
          probe_recipient: probeRecipient,
          proxy_mode: proxyMode,
        }),
      });
      setLiveTask({
        task_id: rec.id,
        type: rec.type,
        status: 'running',
        total: rec.total,
        processed: 0,
        success_count: 0,
        fail_count: 0,
      });
      attachSSE(rec.id);
      showToast(`已启动批量任务 ${rec.id}（共 ${rec.total} 个目标）`, 'success');
      void loadMeta();
    } catch (err: any) {
      const msg = err?.message || '启动失败';
      setLogs([`启动失败: ${msg}`]);
      showToast(msg, 'error');
    } finally {
      setStarting(false);
    }
  };

  const handleCancel = async () => {
    if (!liveTask || canceling) return;
    const targetId = liveTask.task_id;
    setCanceling(true);
    try {
      await api(`/api/admin/tasks/${encodeURIComponent(targetId)}/cancel`, { method: 'POST' });
      showToast(`已发送中止指令给任务 ${targetId}`, 'info');
      void loadMeta();
      window.setTimeout(() => void syncTaskSnapshot(targetId), 600);
    } catch (err: any) {
      showToast(err?.message || '中止任务失败', 'error');
    } finally {
      setCanceling(false);
    }
  };

  const modeCards = [
    {
      id: 'check_inbox' as const,
      title: '深度收件箱 + 发件 Scope 测活',
      desc: '刷新令牌、解析 Mail.Send 权限，并实测拉取收件箱',
      badge: '推荐',
      icon: ShieldCheck,
    },
    {
      id: 'check_token' as const,
      title: '轻量令牌 + Scope 快速筛查',
      desc: '仅刷新 OAuth2 令牌与识别发件 Scope，高速初筛',
      badge: '高速',
      icon: Activity,
    },
    {
      id: 'check_send_probe' as const,
      title: '真实发件通道实测 (Send Probe)',
      desc: '向自身或指定测试邮箱发送极简探针，揪出风控限发号',
      badge: '发件实测',
      icon: Send,
    },
    {
      id: 'refresh_tokens' as const,
      title: '批量令牌保活刷新',
      desc: '刷新并回写最新 refresh_token，防止 90 天不活跃失效',
      badge: '保活',
      icon: KeyRound,
    },
  ];

  const isRunning = liveTask?.status === 'running';
  const pct = liveTask && liveTask.total > 0 ? Math.round((liveTask.processed / liveTask.total) * 100) : 0;

  return (
    <div className="space-y-5">
      <GlassToast toast={toast} />
      <div>
        <h2 className="text-[20px] font-bold text-white">测活（测货）、发件权限探测与令牌保活</h2>
        <p className="text-[12.5px] text-[#848ea3]">
          默认继承 650ms 错峰防 429 与永久/临时错误防误杀识别；直连微软建议并发 1–4
        </p>
      </div>

      {/* Mode selector cards with Border Beam on active */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {modeCards.map((mc) => {
          const Icon = mc.icon;
          const active = taskType === mc.id;
          return (
            <SpotlightCard
              key={mc.id}
              beam={active}
              tilt
              liftOnHover
              maxTilt={3.2}
              onClick={() => setTaskType(mc.id)}
              className={`cursor-pointer p-4 transition ${active ? 'border-[#f5c26b]/45' : ''}`}
            >
              <div className="flex items-center justify-between">
                <Icon className={`h-5 w-5 ${active ? 'text-[#f5c26b]' : 'text-[#7db1ff]'}`} />
                <span className="rounded-full bg-white/8 px-2 py-0.5 font-mono text-[10.5px] text-[#f5c26b]">{mc.badge}</span>
              </div>
              <div className="mt-3 text-[13.5px] font-semibold text-white">{mc.title}</div>
              <p className="mt-1 text-[11.5px] text-[#848ea3]">{mc.desc}</p>
            </SpotlightCard>
          );
        })}
      </div>

      {/* Config & Launch */}
      <SpotlightCard beam={isRunning} beamColor2="#7db1ff" beamColor3="#34d399" className="p-5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">目标邮箱范围</label>
            <GlassSelect
              className="w-full"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'all_active', label: '全池非停用账号' },
                { value: 'unchecked', label: '仅待测活 (unchecked)' },
                { value: 'error', label: '仅异常号重测 (error)' },
                { value: 'available', label: '仅可用号' },
                { value: 'send_unverified', label: '待实测发件权限号' },
                { value: 'stale_refresh', label: '超期未刷新令牌号' },
              ]}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">限定分组</label>
            <GlassSelect
              className="w-full"
              value={String(groupId)}
              onChange={(v) => setGroupId(Number(v))}
              options={[
                { value: '0', label: '全部分组' },
                ...groups.map((g) => ({
                  value: String(g.id),
                  label: g.name,
                  badge: String(g.total_count ?? 0),
                  dotColor: g.color,
                })),
              ]}
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">并发 Worker 数 (1-32)</label>
            <input
              type="number"
              min={1}
              max={32}
              value={workers}
              onChange={(e) => setWorkers(Number(e.target.value))}
              className="obs-input w-full font-mono text-xs"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">出口代理模式</label>
            <GlassSelect
              className="w-full"
              value={proxyMode}
              onChange={setProxyMode}
              options={[
                { value: '', label: `跟随分组/全局 (${proxies.filter((p) => p.enabled).length} 代理)` },
                { value: 'direct', label: '强制直连' },
                { value: 'pool_round_robin', label: '代理池轮询' },
                { value: 'direct_fallback_proxy', label: '直连遇 429 切代理' },
              ]}
            />
          </div>
          {taskType === 'check_send_probe' ? (
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">探针收件人 (空则自发自收)</label>
              <input
                type="text"
                value={probeRecipient}
                onChange={(e) => setProbeRecipient(e.target.value)}
                placeholder="留空=发给自己"
                className="obs-input w-full font-mono text-xs"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">保活超期天数</label>
              <input
                type="number"
                value={staleDays}
                onChange={(e) => setStaleDays(Number(e.target.value))}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/8 pt-4">
          <SlidingTabs
            value={String(workers)}
            onChange={(v) => setWorkers(Number(v))}
            options={[
              { id: '1', label: '1 并发(最稳)' },
              { id: '2', label: '2 并发' },
              { id: '4', label: '4 并发' },
              { id: '8', label: '8 并发' },
              { id: '16', label: '16 并发(需代理)' },
            ]}
          />

          <div className="flex gap-2">
            {isRunning && (
              <button type="button" disabled={canceling} onClick={() => void handleCancel()} className="obs-btn text-xs text-[#fb7185]">
                {canceling ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Square className="h-3.5 w-3.5" />}
                <span>{canceling ? '正在中止...' : '安全中止'}</span>
              </button>
            )}
            <button type="button" disabled={isRunning || starting} onClick={() => void handleStart()} className="obs-btn obs-btn-gold text-xs">
              {starting || isRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              <span>{starting ? '正在启动...' : isRunning ? `执行中 ${pct}%` : '立即启动批量任务'}</span>
            </button>
          </div>
        </div>

        {/* Live SSE Progress & Logs */}
        {liveTask && (
          <div className="mt-4 space-y-3 rounded-2xl border border-white/10 bg-black/30 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
              <span className="text-white">
                任务 {liveTask.task_id} · {taskStatusLabel(liveTask.status)}
              </span>
              <div className="flex gap-4">
                <span className="text-[#aab3c5]">
                  进度 {liveTask.processed}/{liveTask.total} ({pct}%)
                </span>
                <span className="text-[#34d399]">成功 {liveTask.success_count}</span>
                <span className="text-[#fb7185]">失败 {liveTask.fail_count}</span>
              </div>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-white/8">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#f5c26b] via-[#7db1ff] to-[#34d399] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            {(liveTask.status === 'interrupted' || liveTask.status === 'canceled') && (
              <div className="rounded-xl border border-[#f5c26b]/25 bg-[#f5c26b]/10 px-3 py-2 text-[11.5px] text-[#f5c26b]">
                已测账号结果均已落库，选择「仅待测活 (unchecked)」即可继续测剩余账号
              </div>
            )}
            <div className="max-h-48 overflow-y-auto rounded-xl bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-[#aab3c5]">
              {logs.length === 0 ? <div>等待实时日志流...</div> : logs.map((l, i) => <div key={i}>{l}</div>)}
            </div>
          </div>
        )}
      </SpotlightCard>

      {/* Recent Tasks History */}
      <SpotlightCard className="p-5">
        <h3 className="mb-3 text-sm font-semibold text-white">历史调度记录</h3>
        <div className="space-y-2">
          {tasks.map((t) => (
            <div
              key={t.id}
              onClick={() => {
                setLogs(parseLogsJSON(t.logs_json));
                setLiveTask({
                  task_id: t.id,
                  type: t.type,
                  status: t.status,
                  total: t.total,
                  processed: t.processed,
                  success_count: t.success_count,
                  fail_count: t.fail_count,
                  finished: t.status !== 'running',
                });
                if (t.status === 'running') attachSSE(t.id);
              }}
              className="flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.025] px-4 py-2.5 text-xs transition hover:bg-white/[0.05]"
            >
              <div className="flex items-center gap-3">
                <span className="font-mono text-[#78839a]">{t.id}</span>
                <span className="font-medium text-white">{t.type}</span>
              </div>
              <div className="flex items-center gap-4 font-mono">
                <span className="text-[#aab3c5]">
                  {t.processed}/{t.total}
                </span>
                <span className="text-[#34d399]">✓ {t.success_count}</span>
                <span className="text-[#fb7185]">✗ {t.fail_count}</span>
                <span className={t.status === 'completed' ? 'text-[#34d399]' : t.status === 'running' ? 'text-[#7db1ff]' : 'text-[#fb7185]'}>
                  {taskStatusLabel(t.status)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </SpotlightCard>
    </div>
  );
};
