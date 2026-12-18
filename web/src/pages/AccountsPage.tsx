import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Inbox,
  Key,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import { api, type Account, type Group, type MailMessage, type ServiceType } from '../lib/api';
import { FlipModal } from '../components/motion/FlipModal';
import { SlidingTabs } from '../components/motion/SlidingTabs';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { GlassCheckbox, GlassToast, type ToastState } from '../components/ui/GlassControls';
import { GlassSelect } from '../components/ui/GlassSelect';

export interface AccountsInitialFilter {
  groupId?: number;
  service?: string;
  serviceMode?: 'unused' | 'used';
  nonce?: number;
}

interface AccountsPageProps {
  openImportSignal?: number;
  initialFilter?: AccountsInitialFilter | null;
}

export const AccountsPage: React.FC<AccountsPageProps> = ({ openImportSignal, initialFilter }) => {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [total, setTotal] = useState(0);
  const [groups, setGroups] = useState<Group[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([]);
  const [loading, setLoading] = useState(false);

  // Filters
  const [groupId, setGroupId] = useState<number>(initialFilter?.groupId ?? 0);
  const [statusFilter, setStatusFilter] = useState('all');
  const [sendFilter, setSendFilter] = useState('all');
  const [serviceFilter, setServiceFilter] = useState(initialFilter?.service ?? '');
  const [serviceFilterMode, setServiceFilterMode] = useState<'unused' | 'used'>(initialFilter?.serviceMode ?? 'unused');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [batchMoveTarget, setBatchMoveTarget] = useState('');
  const [busyRow, setBusyRow] = useState<{ email: string; action: 'check' | 'refresh' } | null>(null);
  const [batchBusy, setBatchBusy] = useState<string | null>(null);
  const [removingSvc, setRemovingSvc] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  // In-place FLIP Modals
  const [importModal, setImportModal] = useState<{ open: boolean; rect: DOMRect | null }>({ open: false, rect: null });
  const [inboxModal, setInboxModal] = useState<{ open: boolean; rect: DOMRect | null; email: string }>({
    open: false,
    rect: null,
    email: '',
  });
  const [sendModal, setSendModal] = useState<{ open: boolean; rect: DOMRect | null; email: string }>({
    open: false,
    rect: null,
    email: '',
  });
  const [usageModal, setUsageModal] = useState<{ open: boolean; rect: DOMRect | null; acc: Account | null }>({
    open: false,
    rect: null,
    acc: null,
  });
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    rect: DOMRect | null;
    title: string;
    message: string;
    action: string;
    count?: number | null;
    confirmLabel?: string;
  }>({ open: false, rect: null, title: '', message: '', action: '' });
  const [errorCount, setErrorCount] = useState<number | null>(null);
  const [confirmCountLoading, setConfirmCountLoading] = useState(false);

  // Import state
  const [importRaw, setImportRaw] = useState('');
  const [importGroupId, setImportGroupId] = useState<number>(1);
  const [importPolicy, setImportPolicy] = useState('update');
  const [importCheckMode, setImportCheckMode] = useState('inbox');
  const [importing, setImporting] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [lastImportSummary, setLastImportSummary] = useState<{
    imported: number;
    updated: number;
    skipped: number;
    error_count: number;
    task_id?: string;
  } | null>(null);

  // Inbox viewer state
  const [inboxFolder, setInboxFolder] = useState<'all' | 'inbox' | 'junkemail'>('all');
  const [inboxMsgs, setInboxMsgs] = useState<MailMessage[]>([]);
  const [inboxLoading, setInboxLoading] = useState(false);

  // Send mail state
  const [sendTo, setSendTo] = useState('');
  const [sendSubject, setSendSubject] = useState('');
  const [sendContent, setSendContent] = useState('');
  const [sendType, setSendType] = useState<'text' | 'html'>('html');
  const [sending, setSending] = useState(false);

  const showToast = (message: string, tone: ToastState['tone'] = 'info', durationMs = 3600) => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), durationMs);
  };

  const loadGroups = async () => {
    try {
      const [g, st] = await Promise.all([
        api<Group[]>('/api/admin/groups'),
        api<ServiceType[]>('/api/admin/service-types'),
      ]);
      setGroups(g);
      setServiceTypes(st);
    } catch {
      // ignore
    }
  };

  const fetchErrorCount = async (): Promise<number | null> => {
    try {
      const res = await api<{ total: number }>('/api/admin/accounts?status=error&page=1&page_size=1');
      const cnt = res.total ?? 0;
      setErrorCount(cnt);
      return cnt;
    } catch {
      return null;
    }
  };

  const loadAccounts = async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (groupId > 0) q.set('group_id', String(groupId));
      if (statusFilter !== 'all') q.set('status', statusFilter);
      if (sendFilter !== 'all') q.set('send_verify_status', sendFilter);
      if (serviceFilter.trim()) {
        q.set(serviceFilterMode === 'used' ? 'service_used' : 'service_unused', serviceFilter.trim());
      }
      if (keyword.trim()) q.set('keyword', keyword.trim());
      q.set('page', String(page));
      q.set('page_size', '50');

      const [res] = await Promise.all([
        api<{ items: Account[]; total: number }>(`/api/admin/accounts?${q.toString()}`),
        fetchErrorCount(),
      ]);
      setAccounts(res.items || []);
      setTotal(res.total || 0);
    } catch (err: any) {
      showToast(err?.message || '加载号池失败', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGroups();
  }, []);

  useEffect(() => {
    if (initialFilter && initialFilter.nonce) {
      setGroupId(initialFilter.groupId ?? 0);
      setServiceFilter(initialFilter.service ?? '');
      setServiceFilterMode(initialFilter.serviceMode ?? 'unused');
      setPage(1);
    }
  }, [initialFilter]);

  useEffect(() => {
    void loadAccounts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, statusFilter, sendFilter, serviceFilter, serviceFilterMode, page]);

  useEffect(() => {
    if (openImportSignal && openImportSignal > 0) {
      setImportModal({ open: true, rect: null });
    }
  }, [openImportSignal]);

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (importing) return;
    setImporting(true);
    setImportErrors([]);
    try {
      const autoCheck = importCheckMode !== 'none';
      const res = await api<{
        imported: number;
        updated: number;
        skipped: number;
        error_count: number;
        errors?: string[];
        task_id?: string;
      }>('/api/admin/accounts/import', {
        method: 'POST',
        body: JSON.stringify({
          raw: importRaw,
          group_id: importGroupId,
          conflict_policy: importPolicy,
          auto_check: autoCheck,
          check_mode: autoCheck ? importCheckMode : 'inbox',
          workers: 4,
        }),
      });
      setLastImportSummary(res);
      showToast(
        `导入完成：新增 ${res.imported} · 更新 ${res.updated} · 跳过 ${res.skipped} · 解析错误 ${res.error_count}` +
          (res.task_id ? `（已启动自动测活 ${res.task_id}）` : ''),
        res.error_count > 0 ? 'info' : 'success',
        5500
      );
      if (res.error_count > 0 && res.errors && res.errors.length > 0) {
        setImportErrors(res.errors);
      } else {
        setImportModal({ open: false, rect: null });
        setImportRaw('');
      }
      void loadAccounts();
      void loadGroups();
    } catch (err: any) {
      const msg = err?.message || '导入失败';
      setImportErrors([msg]);
      showToast(msg, 'error', 5000);
    } finally {
      setImporting(false);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportRaw(String(reader.result || ''));
    };
    reader.readAsText(file);
  };

  const fetchInbox = async (email: string, folder: string) => {
    setInboxLoading(true);
    try {
      const res = await api<{ messages: MailMessage[] }>(
        `/api/admin/accounts/${encodeURIComponent(email)}/messages?folder=${folder}&limit=15&include_body=true`
      );
      setInboxMsgs(res.messages || []);
    } catch (err: any) {
      showToast(err?.message || '拉取邮件失败', 'error');
    } finally {
      setInboxLoading(false);
    }
  };

  const openInbox = (e: React.MouseEvent<HTMLButtonElement>, email: string) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setInboxModal({ open: true, rect, email });
    setInboxMsgs([]);
    void fetchInbox(email, inboxFolder);
  };

  useEffect(() => {
    if (inboxModal.open && inboxModal.email) {
      void fetchInbox(inboxModal.email, inboxFolder);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inboxFolder]);

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      await api(`/api/admin/accounts/${encodeURIComponent(sendModal.email)}/send`, {
        method: 'POST',
        body: JSON.stringify({
          to: sendTo.split(',').map((s) => s.trim()).filter(Boolean),
          subject: sendSubject,
          content_type: sendType,
          content: sendContent,
        }),
      });
      showToast(`已通过 ${sendModal.email} 发送邮件成功`, 'success');
      setSendModal({ open: false, rect: null, email: '' });
      void loadAccounts();
    } catch (err: any) {
      showToast(err?.message || '发件失败', 'error');
    } finally {
      setSending(false);
    }
  };

  const checkSingle = async (email: string, mode: string) => {
    if (busyRow) return;
    setBusyRow({ email, action: 'check' });
    showToast(`正在检测 ${email}...`, 'info');
    try {
      const res = await api<{ ok: boolean; message: string }>(`/api/admin/accounts/${encodeURIComponent(email)}/check`, {
        method: 'POST',
        body: JSON.stringify({ mode }),
      });
      showToast(res.message, res.ok ? 'success' : 'error');
      void loadAccounts();
    } catch (err: any) {
      showToast(err?.message || '检测失败', 'error');
    } finally {
      setBusyRow(null);
    }
  };

  const refreshSingle = async (email: string) => {
    if (busyRow) return;
    setBusyRow({ email, action: 'refresh' });
    showToast(`正在刷新 ${email} 令牌...`, 'info');
    try {
      await api(`/api/admin/accounts/${encodeURIComponent(email)}/refresh-token`, { method: 'POST' });
      showToast(`${email} 令牌已强制刷新`, 'success');
      void loadAccounts();
    } catch (err: any) {
      showToast(err?.message || '刷新失败', 'error');
    } finally {
      setBusyRow(null);
    }
  };

  const batchOp = async (action: string, extra?: Record<string, any>) => {
    if (batchBusy) return;
    setBatchBusy(action);
    try {
      const res = await api<{ affected: number }>('/api/admin/accounts/batch', {
        method: 'POST',
        body: JSON.stringify({ action, emails: selected, ...extra }),
      });
      if (action === 'purge_invalid') {
        if (res.affected > 0) {
          showToast(`已成功清理 ${res.affected} 个永久失效 (error) 邮箱账号`, 'success');
        } else {
          showToast('当前没有需要清理的永久失效 (error) 邮箱账号（清理 0 个）', 'info');
        }
      } else if (action === 'delete') {
        showToast(`已永久删除 ${res.affected} 个邮箱账号`, 'success');
      } else if (action === 'release_leases') {
        showToast(`已释放 ${res.affected} 条活跃租约锁`, 'success');
      } else {
        showToast(`批量操作成功，影响 ${res.affected} 条记录`, 'success');
      }
      setSelected([]);
      setBatchMoveTarget('');
      void loadAccounts();
      void loadGroups();
    } catch (err: any) {
      showToast(err?.message || '批量操作失败', 'error');
    } finally {
      setBatchBusy(null);
    }
  };

  const openPurgeInvalidConfirm = async (e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setConfirmCountLoading(true);
    setConfirmModal({
      open: true,
      rect,
      title: '确认清理全部失效账号',
      message: '正在统计永久失效 (error) 账号数量...',
      action: 'purge_invalid',
      count: errorCount,
      confirmLabel: '统计中...',
    });
    const cnt = await fetchErrorCount();
    setConfirmCountLoading(false);
    const resolvedCount = cnt ?? 0;
    setConfirmModal((prev) =>
      prev.open && prev.action === 'purge_invalid'
        ? {
            ...prev,
            count: resolvedCount,
            message:
              resolvedCount > 0
                ? `确定清理全部 ${resolvedCount} 个状态为「永久失效 (error)」的邮箱账号及其服务使用记录？此操作不可撤销。`
                : '当前共有 0 个状态为「永久失效 (error)」的邮箱账号，无需清理。',
            confirmLabel: resolvedCount > 0 ? `确认清理 (${resolvedCount} 个)` : '暂无可清理账号',
          }
        : prev
    );
  };

  const exportUrl = (format: string) => {
    showToast(`正在生成 ${format.toUpperCase()} 导出文件...`, 'info');
    const q = new URLSearchParams();
    q.set('format', format);
    if (groupId > 0) q.set('group_id', String(groupId));
    if (statusFilter !== 'all') q.set('status', statusFilter);
    if (sendFilter !== 'all') q.set('send_verify_status', sendFilter);
    if (serviceFilter.trim()) {
      q.set(serviceFilterMode === 'used' ? 'service_used' : 'service_unused', serviceFilter.trim());
    }
    if (keyword.trim()) q.set('keyword', keyword.trim());
    window.open(`/api/admin/accounts/export?${q.toString()}`, '_blank');
  };

  const toggleSelectAll = (checked: boolean) => {
    setSelected(checked ? accounts.map((a) => a.email) : []);
  };

  const sendBadge = (acc: Account) => {
    switch (acc.send_verify_status) {
      case 'verified':
        return <span className="rounded-full bg-[#34d399]/15 px-2 py-0.5 text-[11px] text-[#34d399]">发(实测✓)</span>;
      case 'scope_ok':
        return <span className="rounded-full bg-[#7db1ff]/15 px-2 py-0.5 text-[11px] text-[#7db1ff]">发(Scope)</span>;
      case 'no_scope':
        return <span className="rounded-full bg-[#f5c26b]/15 px-2 py-0.5 text-[11px] text-[#f5c26b]">仅收件</span>;
      case 'send_blocked':
        return <span className="rounded-full bg-[#fb7185]/15 px-2 py-0.5 text-[11px] text-[#fb7185]">发受限✗</span>;
      default:
        return <span className="rounded-full bg-white/8 px-2 py-0.5 text-[11px] text-[#848ea3]">未探测</span>;
    }
  };

  const statusBadge = (st: string) => {
    switch (st) {
      case 'available':
        return <span className="rounded-full bg-[#34d399]/15 px-2 py-0.5 text-[11px] text-[#34d399]">可用</span>;
      case 'error':
        return <span className="rounded-full bg-[#fb7185]/15 px-2 py-0.5 text-[11px] text-[#fb7185]">失效</span>;
      case 'disabled':
        return <span className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-[#848ea3]">已停用</span>;
      default:
        return <span className="rounded-full bg-[#7db1ff]/15 px-2 py-0.5 text-[11px] text-[#7db1ff]">待测活</span>;
    }
  };

  const groupFilterOptions = [
    { value: '0', label: '全部分组' },
    ...groups.map((g) => ({
      value: String(g.id),
      label: g.name,
      badge: String(g.total_count ?? 0),
      dotColor: g.color,
    })),
  ];

  const groupSelectOptions = groups.map((g) => ({
    value: String(g.id),
    label: g.name,
    badge: String(g.total_count ?? 0),
    dotColor: g.color,
  }));

  return (
    <div className="space-y-4">
      <GlassToast toast={toast} />

      {/* Header & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold text-white">邮箱号池管理（明文存储 · 跨服务防重）</h2>
          <p className="text-[12.5px] text-[#848ea3]">共 {total} 个账号 · 支持查看明文凭据、发件权限探测、收件箱预览与服务排重管理</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              setImportErrors([]);
              setImportModal({ open: true, rect: e.currentTarget.getBoundingClientRect() });
            }}
            className="obs-btn obs-btn-gold text-xs"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>批量导入</span>
          </button>
          <button type="button" onClick={() => exportUrl('four')} className="obs-btn text-xs">
            <Download className="h-3.5 w-3.5" />
            <span>导出四段式</span>
          </button>
          <button type="button" onClick={() => exportUrl('json')} className="obs-btn text-xs">
            <Download className="h-3.5 w-3.5" />
            <span>导出 JSON</span>
          </button>
        </div>
      </div>

      {lastImportSummary && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#34d399]/35 bg-[#34d399]/10 px-4 py-2.5 text-xs text-[#d1fae5]">
          <div className="flex flex-wrap items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#34d399]" />
            <span>
              最近一次导入结果：新增 <b>{lastImportSummary.imported}</b> · 更新 <b>{lastImportSummary.updated}</b> · 跳过{' '}
              <b>{lastImportSummary.skipped}</b> · 错误 <b>{lastImportSummary.error_count}</b>
              {lastImportSummary.task_id ? ` · 自动测活任务 ${lastImportSummary.task_id} 已在后台启动` : ''}
            </span>
          </div>
          <button type="button" onClick={() => setLastImportSummary(null)} className="text-[#848ea3] hover:text-white">
            关闭提示
          </button>
        </div>
      )}

      {/* Filters */}
      <SpotlightCard className="p-4">
        <div className="space-y-3">
          {/* Row 1: Status Tabs + Group + Send Status */}
          <div className="flex flex-wrap items-center gap-2.5">
            <SlidingTabs
              value={statusFilter}
              onChange={(v) => {
                setPage(1);
                setStatusFilter(v);
              }}
              options={[
                { id: 'all', label: '全部' },
                { id: 'available', label: '可用' },
                { id: 'unchecked', label: '待测活' },
                { id: 'reserved', label: '租约中' },
                { id: 'error', label: '失效' },
                { id: 'disabled', label: '已停用' },
              ]}
            />

            <GlassSelect
              size="sm"
              className="min-w-[148px]"
              value={String(groupId)}
              onChange={(v) => {
                setPage(1);
                setGroupId(Number(v));
              }}
              options={groupFilterOptions}
            />

            <GlassSelect
              size="sm"
              className="min-w-[175px]"
              value={sendFilter}
              onChange={(v) => {
                setPage(1);
                setSendFilter(v);
              }}
              options={[
                { value: 'all', label: '全部发件状态' },
                { value: 'verified', label: '已实测发件 (verified)' },
                { value: 'scope_ok', label: '具备 Scope (scope_ok)' },
                { value: 'no_scope', label: '仅支持收件 (no_scope)' },
                { value: 'send_blocked', label: '发件受限 (send_blocked)' },
              ]}
            />
          </div>

          {/* Row 2: Task Type filter + Search + Query */}
          <div className="flex flex-wrap items-center gap-2.5">
            <GlassSelect
              size="sm"
              className="min-w-[170px]"
              value={serviceFilter}
              onChange={(v) => {
                setPage(1);
                setServiceFilter(v);
              }}
              options={[
                { value: '', label: '全部任务类型' },
                ...serviceTypes.map((st) => ({
                  value: st.code,
                  label: `${st.name} (${st.code})`,
                  dotColor: st.color,
                })),
              ]}
            />

            {serviceFilter && (
              <GlassSelect
                size="sm"
                className="min-w-[140px]"
                value={serviceFilterMode}
                onChange={(v) => {
                  setPage(1);
                  setServiceFilterMode(v as 'unused' | 'used');
                }}
                options={[
                  { value: 'unused', label: '未注册此任务' },
                  { value: 'used', label: '已注册此任务' },
                ]}
              />
            )}

            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#78839a]" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setPage(1);
                    void loadAccounts();
                  }
                }}
                placeholder="搜索邮箱 / 报错 / 备注..."
                className="obs-input w-full pl-9 text-xs"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setPage(1);
                void loadAccounts();
              }}
              className="obs-btn text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>查询刷新</span>
            </button>
          </div>
        </div>

        {/* Batch Maintenance Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/8 pt-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[#848ea3]">已选 {selected.length} 项</span>
            {selected.length > 0 && (
              <>
                <GlassSelect
                  size="sm"
                  className="min-w-[140px]"
                  value={batchMoveTarget}
                  placeholder="移动至分组..."
                  onChange={(v) => {
                    const gid = Number(v);
                    if (gid > 0) void batchOp('move_group', { group_id: gid });
                  }}
                  options={groupSelectOptions}
                />
                <button
                  type="button"
                  disabled={!!batchBusy}
                  onClick={() => void batchOp('set_status', { status: 'available' })}
                  className="obs-btn py-1 text-xs"
                >
                  {batchBusy === 'set_status' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{batchBusy === 'set_status' ? '处理中...' : '标为可用'}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) =>
                    setConfirmModal({
                      open: true,
                      rect: e.currentTarget.getBoundingClientRect(),
                      title: '确认批量删除邮箱',
                      message: `确定永久删除选中的 ${selected.length} 个邮箱账号及其服务使用记录？此操作不可撤销。`,
                      action: 'delete',
                      count: selected.length,
                      confirmLabel: `确认删除 (${selected.length} 个)`,
                    })
                  }
                  className="obs-btn py-1 text-xs text-[#fb7185]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>批量删除</span>
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!!batchBusy}
              onClick={() => void batchOp('release_leases')}
              className="obs-btn py-1 text-xs"
            >
              {batchBusy === 'release_leases' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#7db1ff]" />
              ) : (
                <Unlock className="h-3.5 w-3.5 text-[#7db1ff]" />
              )}
              <span>{batchBusy === 'release_leases' ? '释放中...' : '一键释放租约锁'}</span>
            </button>
            <button
              type="button"
              onClick={(e) => void openPurgeInvalidConfirm(e)}
              className="obs-btn py-1 text-xs text-[#fb7185]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>清理全部失效号</span>
              {errorCount !== null && (
                <span className="rounded-full bg-[#fb7185]/18 px-1.5 py-0.5 font-mono text-[10.5px] text-[#fb7185]">
                  {errorCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </SpotlightCard>

      {/* Accounts Table */}
      <SpotlightCard className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-white/10 bg-white/[0.025] text-[#848ea3]">
                <th className="w-10 px-4 py-3">
                  <GlassCheckbox
                    checked={accounts.length > 0 && selected.length === accounts.length}
                    onChange={toggleSelectAll}
                  />
                </th>
                <th className="px-3 py-3">邮箱 & 明文凭据</th>
                <th className="px-3 py-3">分组</th>
                <th className="px-3 py-3">状态 / 发件权限</th>
                <th className="px-3 py-3">任务类型注册状态</th>
                <th className="px-3 py-3">最近检测 / 错误</th>
                <th className="px-4 py-3 text-right">快捷操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {accounts.map((acc) => (
                <tr key={acc.id} className="transition hover:bg-white/[0.025]">
                  <td className="px-4 py-3">
                    <GlassCheckbox
                      checked={selected.includes(acc.email)}
                      onChange={(checked) => {
                        if (checked) setSelected([...selected, acc.email]);
                        else setSelected(selected.filter((x) => x !== acc.email));
                      }}
                    />
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-medium text-white">{acc.email}</span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(`${acc.email}----${acc.password}----${acc.client_id}----${acc.refresh_token}`);
                          showToast(`已复制 ${acc.email} 完整四段式明文`, 'success');
                        }}
                        title="复制四段式明文"
                        className="rounded p-1 text-[#78839a] hover:bg-white/10 hover:text-[#f5c26b]"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-[#78839a]">
                      CID: {acc.client_id.slice(0, 8)}... · RT: {acc.refresh_token.slice(0, 14)}...
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <span className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-[11.5px] text-[#cbd5e1]">
                      {acc.group_name || 'default'}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {statusBadge(acc.status)}
                      {sendBadge(acc)}
                      {acc.active_lease_id && (
                        <span className="rounded-full bg-[#f5c26b]/15 px-2 py-0.5 font-mono text-[10.5px] text-[#f5c26b]">
                          租约:{acc.active_service}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <button
                      type="button"
                      onClick={(e) => setUsageModal({ open: true, rect: e.currentTarget.getBoundingClientRect(), acc })}
                      className="flex flex-wrap gap-1 text-left"
                    >
                      {(acc.service_usages || []).length === 0 ? (
                        <span className="text-[11px] text-[#78839a] hover:text-white">全部任务未注册 · 点击管理</span>
                      ) : (
                        acc.service_usages!.map((u) => {
                          const meta = serviceTypes.find((t) => t.code === u.service);
                          return (
                            <span
                              key={u.id}
                              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10.5px] ${
                                u.status === 'blocked'
                                  ? 'bg-[#fb7185]/15 text-[#fb7185]'
                                  : u.status === 'reserved'
                                    ? 'bg-[#f5c26b]/15 text-[#f5c26b]'
                                    : 'bg-[#34d399]/14 text-[#34d399]'
                              }`}
                            >
                              {meta && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.color }} />}
                              <span>{meta ? meta.name : u.service}</span>
                              <span>{u.status === 'used' ? '✓' : u.status === 'blocked' ? '✗' : '⏳'}</span>
                            </span>
                          );
                        })
                      )}
                    </button>
                  </td>
                  <td className="max-w-[220px] px-3 py-3">
                    <div className="font-mono text-[11px] text-[#848ea3]">
                      {acc.last_checked_at ? new Date(acc.last_checked_at).toLocaleString('zh-CN', { hour12: false }) : '从未测活'}
                    </div>
                    {(acc.last_error || acc.last_send_error) && (
                      <div className="mt-0.5 truncate text-[11px] text-[#fb7185]" title={acc.last_error || acc.last_send_error}>
                        {acc.last_error || acc.last_send_error}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!!busyRow}
                        onClick={() => void checkSingle(acc.email, 'inbox')}
                        title="测活 (收件+Scope)"
                        className="rounded-lg p-1.5 text-[#aab3c5] hover:bg-white/10 hover:text-[#34d399] disabled:opacity-45"
                      >
                        {busyRow?.email === acc.email && busyRow.action === 'check' ? (
                          <Loader2 className="h-4 w-4 animate-spin text-[#34d399]" />
                        ) : (
                          <ShieldCheck className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={!!busyRow}
                        onClick={() => void refreshSingle(acc.email)}
                        title="刷新令牌"
                        className="rounded-lg p-1.5 text-[#aab3c5] hover:bg-white/10 hover:text-[#f5c26b] disabled:opacity-45"
                      >
                        {busyRow?.email === acc.email && busyRow.action === 'refresh' ? (
                          <Loader2 className="h-4 w-4 animate-spin text-[#f5c26b]" />
                        ) : (
                          <Key className="h-4 w-4" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(e) => openInbox(e, acc.email)}
                        title="查看收件箱"
                        className="rounded-lg p-1.5 text-[#aab3c5] hover:bg-white/10 hover:text-[#7db1ff]"
                      >
                        <Inbox className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          setSendTo('');
                          setSendSubject('HotmailHub 测试邮件');
                          setSendContent('<p>来自 HotmailHub Graph 发件通道的测试邮件。</p>');
                          setSendModal({ open: true, rect: e.currentTarget.getBoundingClientRect(), email: acc.email });
                        }}
                        title="测试发件"
                        className="rounded-lg p-1.5 text-[#aab3c5] hover:bg-white/10 hover:text-[#34d399]"
                      >
                        <Send className="h-4 w-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {accounts.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-sm text-[#78839a]">
                    暂无符合条件的邮箱账号，点击右上角「批量导入」添加号池
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-white/10 px-4 py-3 text-xs text-[#848ea3]">
          <span>
            第 {page} 页 · 共 {total} 条
          </span>
          <div className="flex gap-2">
            <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="obs-btn py-1 text-xs">
              上一页
            </button>
            <button
              type="button"
              disabled={page * 50 >= total}
              onClick={() => setPage((p) => p + 1)}
              className="obs-btn py-1 text-xs"
            >
              下一页
            </button>
          </div>
        </div>
      </SpotlightCard>

      {/* Import FLIP Modal */}
      <FlipModal
        open={importModal.open}
        originRect={importModal.rect}
        onClose={() => setImportModal({ open: false, rect: null })}
        title="批量导入 Hotmail 号池"
        subtitle="兼容四段式、三段式、Tab/CSV、devin-magpie-reg pool.json（自动迁移 platforms 到服务防重表）"
      >
        <form onSubmit={handleImportSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">目标分组</label>
              <GlassSelect
                className="w-full"
                value={String(importGroupId)}
                onChange={(v) => setImportGroupId(Number(v))}
                options={groupSelectOptions}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">重复邮箱策略</label>
              <GlassSelect
                className="w-full"
                value={importPolicy}
                onChange={setImportPolicy}
                options={[
                  { value: 'update', label: '更新凭证（保留服务记录）' },
                  { value: 'skip', label: '跳过已存在' },
                  { value: 'overwrite', label: '完全覆盖重置状态' },
                ]}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">导入后检测</label>
              <GlassSelect
                className="w-full"
                value={importCheckMode}
                onChange={setImportCheckMode}
                options={[
                  { value: 'inbox', label: '自动收件箱 + 发件 Scope 测活' },
                  { value: 'token', label: '自动轻量令牌 + Scope 测活' },
                  { value: 'send_probe', label: '自动真实发件通道实测' },
                  { value: 'none', label: '仅导入，稍后手动测活' },
                ]}
              />
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs text-[#aab3c5]">粘贴账号文本或 JSON</label>
              <label className="cursor-pointer text-xs text-[#f5c26b] hover:underline">
                选择本地 .txt/.json/.csv 文件
                <input type="file" accept=".txt,.json,.csv" onChange={handleFileUpload} className="hidden" />
              </label>
            </div>
            <textarea
              rows={8}
              value={importRaw}
              onChange={(e) => setImportRaw(e.target.value)}
              placeholder={`alice@hotmail.com----pass123----9e5f94bc-e8a4-4e73-b8be-63364c29d753----M.C501_BAY...\n或粘贴 pool.json`}
              className="obs-input w-full font-mono text-xs"
              required
            />
          </div>

          {importErrors.length > 0 && (
            <div className="max-h-32 overflow-y-auto rounded-2xl border border-[#fb7185]/35 bg-[#fb7185]/10 p-3 text-xs text-[#fecdd3]">
              <div className="mb-1 font-semibold">部分行解析失败或导入报错（已保留上方输入内容，修正后可重导）：</div>
              {importErrors.map((err, i) => (
                <div key={i} className="font-mono text-[11px]">
                  • {err}
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2.5">
            <button type="button" onClick={() => setImportModal({ open: false, rect: null })} className="obs-btn">
              取消
            </button>
            <button type="submit" disabled={importing} className="obs-btn obs-btn-gold">
              {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{importing ? '导入解析中...' : '确认导入'}</span>
            </button>
          </div>
        </form>
      </FlipModal>

      {/* Inbox Viewer FLIP Modal */}
      <FlipModal
        open={inboxModal.open}
        originRect={inboxModal.rect}
        onClose={() => setInboxModal({ open: false, rect: null, email: '' })}
        title={`收件箱预览 · ${inboxModal.email}`}
        subtitle="实时拉取 Microsoft Graph 邮件并自动提取验证码与链接"
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SlidingTabs
              value={inboxFolder}
              onChange={(v) => setInboxFolder(v as 'all' | 'inbox' | 'junkemail')}
              options={[
                { id: 'all', label: '全部文件夹' },
                { id: 'inbox', label: '收件箱' },
                { id: 'junkemail', label: '垃圾邮件' },
              ]}
            />
            <button
              type="button"
              onClick={() => void fetchInbox(inboxModal.email, inboxFolder)}
              className="obs-btn text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${inboxLoading ? 'animate-spin' : ''}`} />
              <span>刷新邮件</span>
            </button>
          </div>

          {inboxLoading && inboxMsgs.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#848ea3]">正在通过 Graph API 拉取邮件...</div>
          ) : inboxMsgs.length === 0 ? (
            <div className="py-12 text-center text-sm text-[#78839a]">该文件夹暂无邮件</div>
          ) : (
            <div className="space-y-3">
              {inboxMsgs.map((m) => (
                <div key={m.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-sm font-semibold text-white">
                        <Mail className="h-4 w-4 text-[#f5c26b]" />
                        <span>{m.subject || '(无主题)'}</span>
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-[#848ea3]">
                        From: {m.from} · {m.received_at}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {m.extracted_codes?.slice(0, 3).map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(code);
                            showToast(`已复制验证码 ${code}`, 'success');
                          }}
                          className="rounded-lg border border-[#34d399]/35 bg-[#34d399]/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-[#34d399] hover:bg-[#34d399]/25"
                        >
                          验证码: {code}
                        </button>
                      ))}
                    </div>
                  </div>

                  <p className="mt-2.5 whitespace-pre-wrap text-[12.5px] text-[#cbd5e1]">{m.body_text || m.preview}</p>

                  {m.extracted_links && m.extracted_links.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2 border-t border-white/8 pt-2">
                      {m.extracted_links.slice(0, 3).map((l) => (
                        <button
                          key={l}
                          type="button"
                          onClick={() => {
                            navigator.clipboard.writeText(l);
                            showToast('已复制提取链接', 'success');
                          }}
                          className="max-w-xs truncate rounded-md bg-[#7db1ff]/12 px-2 py-0.5 font-mono text-[11px] text-[#7db1ff] hover:underline"
                        >
                          {l}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </FlipModal>

      {/* Online Send Mail FLIP Modal */}
      <FlipModal
        open={sendModal.open}
        originRect={sendModal.rect}
        onClose={() => setSendModal({ open: false, rect: null, email: '' })}
        title={`Graph 在线测试发件 · ${sendModal.email}`}
        subtitle="直接调用 POST /v1.0/me/sendMail 测试发件并自动更新发件实测状态"
      >
        <form onSubmit={handleSendTest} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">收件人邮箱（多个用逗号分隔）</label>
            <input
              type="text"
              value={sendTo}
              onChange={(e) => setSendTo(e.target.value)}
              placeholder="target@example.com"
              className="obs-input w-full font-mono text-xs"
              required
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs text-[#aab3c5]">邮件主题</label>
              <input
                type="text"
                value={sendSubject}
                onChange={(e) => setSendSubject(e.target.value)}
                className="obs-input w-full text-xs"
                required
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">格式</label>
              <GlassSelect
                className="w-full"
                value={sendType}
                onChange={(v) => setSendType(v as 'text' | 'html')}
                options={[
                  { value: 'html', label: 'HTML' },
                  { value: 'text', label: '纯文本' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">正文内容</label>
            <textarea
              rows={6}
              value={sendContent}
              onChange={(e) => setSendContent(e.target.value)}
              className="obs-input w-full font-mono text-xs"
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSendModal({ open: false, rect: null, email: '' })} className="obs-btn">
              取消
            </button>
            <button type="submit" disabled={sending} className="obs-btn obs-btn-gold">
              {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>{sending ? '正在发送...' : '立即发送'}</span>
            </button>
          </div>
        </form>
      </FlipModal>

      {/* Service Usages FLIP Modal */}
      <FlipModal
        open={usageModal.open}
        originRect={usageModal.rect}
        onClose={() => setUsageModal({ open: false, rect: null, acc: null })}
        title={`服务使用与防重记录 · ${usageModal.acc?.email || ''}`}
        subtitle="移除某服务记录后，该服务即可再次提取此邮箱；保留记录则绝不重复提取"
      >
        <div className="space-y-3">
          {(usageModal.acc?.service_usages || []).length === 0 ? (
            <div className="py-8 text-center text-sm text-[#78839a]">该邮箱尚未被任何服务使用</div>
          ) : (
            usageModal.acc!.service_usages!.map((u) => (
              <div key={u.id} className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
                <div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[#34d399]" />
                    <span className="font-mono text-sm font-semibold uppercase text-white">{u.service}</span>
                    <span className="rounded-full bg-white/10 px-2 py-0.5 font-mono text-[11px] text-[#f5c26b]">{u.status}</span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[#848ea3]">
                    used_by: {u.used_by || '-'} · updated: {u.updated_at}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={removingSvc === u.service}
                  onClick={async () => {
                    setRemovingSvc(u.service);
                    try {
                      await api(`/api/admin/accounts/${encodeURIComponent(usageModal.acc!.email)}/services/${encodeURIComponent(u.service)}`, {
                        method: 'DELETE',
                      });
                      showToast(`已移除 ${u.service} 使用记录，该服务现可再次提取`, 'success');
                      setUsageModal({ open: false, rect: null, acc: null });
                      void loadAccounts();
                    } catch (err: any) {
                      showToast(err?.message || '移除服务记录失败', 'error');
                    } finally {
                      setRemovingSvc(null);
                    }
                  }}
                  className="obs-btn py-1 text-xs text-[#fb7185]"
                >
                  {removingSvc === u.service && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>{removingSvc === u.service ? '移除中...' : '允许复取'}</span>
                </button>
              </div>
            ))
          )}
        </div>
      </FlipModal>

      {/* Dark Confirmation FLIP Modal */}
      <FlipModal
        open={confirmModal.open}
        originRect={confirmModal.rect}
        onClose={() => {
          setConfirmCountLoading(false);
          setConfirmModal({ open: false, rect: null, title: '', message: '', action: '' });
        }}
        title={confirmModal.title}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-2xl border border-[#fb7185]/30 bg-[#fb7185]/10 p-3.5 text-xs text-[#fecdd3]">
            {confirmCountLoading ? (
              <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[#fb7185]" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#fb7185]" />
            )}
            <span>{confirmModal.message}</span>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirmCountLoading(false);
                setConfirmModal({ open: false, rect: null, title: '', message: '', action: '' });
              }}
              className="obs-btn"
            >
              取消
            </button>
            <button
              type="button"
              disabled={
                !!batchBusy ||
                confirmCountLoading ||
                (confirmModal.action === 'purge_invalid' && (confirmModal.count ?? 0) <= 0)
              }
              onClick={async () => {
                const act = confirmModal.action;
                await batchOp(act);
                setConfirmModal({ open: false, rect: null, title: '', message: '', action: '' });
              }}
              className="obs-btn border-[#fb7185]/45 bg-[#fb7185]/20 text-[#fecdd3] hover:bg-[#fb7185]/30"
            >
              {(batchBusy || confirmCountLoading) && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{batchBusy ? '执行中...' : confirmModal.confirmLabel || '确认执行'}</span>
            </button>
          </div>
        </div>
      </FlipModal>
    </div>
  );
};
