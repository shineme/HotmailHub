import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Code2, Copy, Eye, Key, Loader2, Mail, Paperclip, Play, Plus, Trash2 } from 'lucide-react';
import { api, type APIKey, type Group } from '../lib/api';
import { FlipModal } from '../components/motion/FlipModal';
import { SlidingTabs } from '../components/motion/SlidingTabs';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { GlassCheckbox, GlassToast, type ToastState } from '../components/ui/GlassControls';

type PlayTab = 'claim' | 'messages' | 'detail' | 'wait' | 'send';

interface MailListPreviewItem {
  id: string;
  subject: string;
  from: string;
  received_at: string;
  is_read?: boolean;
  has_attachments?: boolean;
  extracted_codes?: string[];
}

const DEFAULT_PLAY_BODIES: Record<PlayTab, string> = {
  claim: JSON.stringify({ service: 'devin', count: 1, mode: 'lease', lease_seconds: 300 }, null, 2),
  messages: JSON.stringify(
    {
      folder: 'all',
      limit: 20,
      fetch_all: false,
      include_body: false,
      unread_only: false,
      extract_code: true,
      extract_links: true,
      cursor: '',
    },
    null,
    2
  ),
  detail: JSON.stringify(
    {
      include_attachments: true,
      mark_as_read: false,
      extract_code: true,
      extract_links: true,
    },
    null,
    2
  ),
  wait: JSON.stringify({ folder: 'all', timeout_sec: 30, poll_interval_sec: 4, require_code: true }, null, 2),
  send: JSON.stringify(
    { to: ['target@example.com'], subject: 'API Test', content_type: 'html', content: '<p>Hello</p>' },
    null,
    2
  ),
};

function buildQueryFromJson(jsonText: string): string {
  try {
    const obj = JSON.parse(jsonText);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined || v === null || v === '') continue;
      sp.set(k, String(v));
    }
    const qs = sp.toString();
    return qs ? `?${qs}` : '';
  } catch {
    return '';
  }
}

interface ApiKeysPageProps {
  onOpenDocs?: () => void;
}

export const ApiKeysPage: React.FC<ApiKeysPageProps> = ({ onOpenDocs }) => {
  const [keys, setKeys] = useState<APIKey[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [modal, setModal] = useState<{ open: boolean; rect: DOMRect | null }>({ open: false, rect: null });

  const [name, setName] = useState('');
  const [rpm, setRpm] = useState(120);
  const [perms, setPerms] = useState<string[]>(['emails:claim', 'emails:read', 'emails:send', 'emails:manage']);
  const [allowedServices, setAllowedServices] = useState('');
  const [allowedGroupIds, setAllowedGroupIds] = useState<number[]>([]);
  const [creating, setCreating] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  // Interactive Playground
  const [playTab, setPlayTab] = useState<PlayTab>('claim');
  const [playKey, setPlayKey] = useState('');
  const [playBody, setPlayBody] = useState(DEFAULT_PLAY_BODIES.claim);
  const [playEmail, setPlayEmail] = useState('');
  const [playMessageId, setPlayMessageId] = useState('');
  const [playResp, setPlayResp] = useState('');
  const [playStatus, setPlayStatus] = useState<number | null>(null);
  const [playElapsedMs, setPlayElapsedMs] = useState<number | null>(null);
  const [playLoading, setPlayLoading] = useState(false);
  const [playTickSec, setPlayTickSec] = useState(0);
  const [listPreview, setListPreview] = useState<{
    messages: MailListPreviewItem[];
    has_more: boolean;
    next_cursor: string;
  } | null>(null);
  const tickRef = useRef<number | null>(null);

  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = (message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 3200);
  };

  const load = async () => {
    const [k, g] = await Promise.all([
      api<APIKey[]>('/api/admin/apikeys'),
      api<Group[]>('/api/admin/groups'),
    ]);
    setKeys(k);
    setGroups(g);
    if (!playKey && k.length > 0) setPlayKey(k[0].key_value);
  };

  useEffect(() => {
    void load();
    return () => {
      if (tickRef.current !== null) window.clearInterval(tickRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchPlayTab = (nextTab: PlayTab, overrideBody?: string) => {
    setPlayTab(nextTab);
    setPlayBody(overrideBody ?? DEFAULT_PLAY_BODIES[nextTab]);
    setPlayStatus(null);
    setPlayElapsedMs(null);
    if (nextTab !== 'messages') {
      setListPreview(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const svcs = allowedServices
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const created = await api<APIKey>('/api/admin/apikeys', {
        method: 'POST',
        body: JSON.stringify({
          name,
          rate_limit_rpm: rpm,
          permissions: perms,
          allowed_services: svcs,
          allowed_group_ids: allowedGroupIds,
        }),
      });
      setModal({ open: false, rect: null });
      setName('');
      if (created?.key_value) setPlayKey(created.key_value);
      showToast(`已成功签发 API Key「${created.name}」并自动填入下方调试台`, 'success');
      await load();
    } catch (err: any) {
      showToast(err?.message || '签发 API Key 失败', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async (k: APIKey) => {
    if (deletingId !== null) return;
    setDeletingId(k.id);
    try {
      await api(`/api/admin/apikeys/${k.id}`, { method: 'DELETE' });
      showToast(`已删除 API Key「${k.name}」`, 'success');
      await load();
    } catch (err: any) {
      showToast(err?.message || '删除 API Key 失败', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  const resolveEndpoint = (tab: PlayTab, emailVal: string, msgIdVal: string, bodyVal: string): { method: 'GET' | 'POST'; path: string } => {
    const safeEmail = encodeURIComponent(emailVal.trim() || 'alice@hotmail.com');
    switch (tab) {
      case 'claim':
        return { method: 'POST', path: '/api/v1/emails/claim' };
      case 'messages':
        return { method: 'GET', path: `/api/v1/emails/${safeEmail}/messages${buildQueryFromJson(bodyVal)}` };
      case 'detail':
        return {
          method: 'GET',
          path: `/api/v1/emails/${safeEmail}/messages/${encodeURIComponent(msgIdVal.trim() || 'MESSAGE_ID')}${buildQueryFromJson(bodyVal)}`,
        };
      case 'wait':
        return { method: 'POST', path: `/api/v1/emails/${safeEmail}/messages/wait` };
      case 'send':
        return {
          method: 'POST',
          path: emailVal.trim() ? `/api/v1/emails/${encodeURIComponent(emailVal.trim())}/send` : '/api/v1/emails/send',
        };
    }
  };

  const currentEndpoint = resolveEndpoint(playTab, playEmail, playMessageId, playBody);

  const runPlayground = async (override?: {
    tab?: PlayTab;
    email?: string;
    messageId?: string;
    body?: string;
  }) => {
    if (playLoading) return;
    const targetTab = override?.tab ?? playTab;
    const targetEmail = override?.email ?? playEmail;
    const targetMsgId = override?.messageId ?? playMessageId;
    const targetBody = override?.body ?? playBody;

    if (!playKey.trim()) {
      showToast('请先签发或填入 API Key', 'error');
      setPlayResp('// 请先签发或填入 API Key');
      return;
    }
    if ((targetTab === 'wait' || targetTab === 'messages' || targetTab === 'detail') && !targetEmail.trim()) {
      showToast('请先填写目标邮箱地址', 'error');
      return;
    }
    if (targetTab === 'detail' && !targetMsgId.trim()) {
      showToast('请先填写邮件 ID（可先在「邮件列表」拉取后一键读取）', 'error');
      return;
    }

    const reqInfo = resolveEndpoint(targetTab, targetEmail, targetMsgId, targetBody);

    setPlayLoading(true);
    setPlayTickSec(0);
    setPlayStatus(null);
    setPlayElapsedMs(null);
    if (targetTab === 'messages') {
      setListPreview(null);
    }
    const start = performance.now();
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    tickRef.current = window.setInterval(() => {
      setPlayTickSec(Math.floor((performance.now() - start) / 1000));
    }, 500);

    try {
      const init: RequestInit = {
        method: reqInfo.method,
        headers:
          reqInfo.method === 'GET'
            ? { 'X-API-Key': playKey.trim() }
            : {
                'Content-Type': 'application/json',
                'X-API-Key': playKey.trim(),
              },
      };
      if (reqInfo.method === 'POST') {
        init.body = targetBody;
      }

      const res = await fetch(reqInfo.path, init);
      const elapsed = Math.round(performance.now() - start);
      setPlayStatus(res.status);
      setPlayElapsedMs(elapsed);
      const txt = await res.text();
      try {
        const parsed = JSON.parse(txt);
        setPlayResp(JSON.stringify(parsed, null, 2));
        if (targetTab === 'messages' && res.ok && parsed?.code === 0 && Array.isArray(parsed?.data?.messages)) {
          setListPreview({
            messages: parsed.data.messages,
            has_more: Boolean(parsed.data.has_more),
            next_cursor: String(parsed.data.next_cursor || ''),
          });
        }
      } catch {
        setPlayResp(txt);
      }
      showToast(`调试请求完成 (HTTP ${res.status} · ${(elapsed / 1000).toFixed(2)}s)`, res.ok ? 'success' : 'error');
    } catch (err: any) {
      setPlayResp(err?.message || '调用异常');
      showToast(err?.message || '调试请求网络异常', 'error');
    } finally {
      if (tickRef.current !== null) {
        window.clearInterval(tickRef.current);
        tickRef.current = null;
      }
      setPlayLoading(false);
    }
  };

  const inspectMessageDetail = (msgId: string) => {
    const defaultDetailBody = DEFAULT_PLAY_BODIES.detail;
    setPlayMessageId(msgId);
    switchPlayTab('detail', defaultDetailBody);
    void runPlayground({
      tab: 'detail',
      email: playEmail,
      messageId: msgId,
      body: defaultDetailBody,
    });
  };

  const loadNextMessagesPage = (cursor: string) => {
    if (!cursor) return;
    let nextObj: Record<string, unknown> = {};
    try {
      nextObj = JSON.parse(playBody);
    } catch {
      nextObj = { folder: 'all', limit: 20 };
    }
    nextObj.cursor = cursor;
    nextObj.fetch_all = false;
    const nextBody = JSON.stringify(nextObj, null, 2);
    setPlayBody(nextBody);
    void runPlayground({ tab: 'messages', email: playEmail, body: nextBody });
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:18080';
  let compactPayload = '{}';
  try {
    compactPayload = JSON.stringify(JSON.parse(playBody));
  } catch {
    compactPayload = playBody.replace(/\s+/g, ' ').trim();
  }
  const curlSample =
    currentEndpoint.method === 'GET'
      ? `curl -X GET "${origin}${currentEndpoint.path}" \\\n  -H "X-API-Key: ${playKey || 'YOUR_API_KEY'}"`
      : `curl -X POST "${origin}${currentEndpoint.path}" \\\n  -H "X-API-Key: ${playKey || 'YOUR_API_KEY'}" \\\n  -H "Content-Type: application/json" \\\n  -d '${compactPayload}'`;

  return (
    <div className="space-y-5">
      <GlassToast toast={toast} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold text-white">API 密钥管理 & Open API 在线调试台</h2>
          <p className="text-[12.5px] text-[#848ea3]">
            为不同自动化脚本签发独立 Key，支持限制权限、分组与可调用 service；明文存储便于随时复制排查
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenDocs && (
            <button type="button" onClick={onOpenDocs} className="obs-btn text-xs">
              <BookOpen className="h-3.5 w-3.5 text-[#7db1ff]" />
              <span>查看完整接口文档</span>
            </button>
          )}
          <button
            type="button"
            onClick={(e) => setModal({ open: true, rect: e.currentTarget.getBoundingClientRect() })}
            className="obs-btn obs-btn-gold text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>签发 API Key</span>
          </button>
        </div>
      </div>

      {/* Keys List */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {keys.map((k) => (
          <SpotlightCard key={k.id} tilt liftOnHover maxTilt={2.6} className="p-5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <Key className="h-5 w-5 text-[#f5c26b]" />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{k.name}</span>
                    <span className="rounded-full bg-[#34d399]/15 px-2 py-0.5 font-mono text-[10.5px] text-[#34d399]">
                      {k.rate_limit_rpm} RPM
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 font-mono text-[11.5px] text-[#aab3c5]">
                    <span className="break-all">{k.key_value}</span>
                    <button
                      type="button"
                      title="复制完整 API Key"
                      onClick={() => {
                        navigator.clipboard.writeText(k.key_value);
                        showToast('已复制完整 API Key', 'success');
                      }}
                      className="shrink-0 text-[#f5c26b] hover:opacity-80"
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingId === k.id}
                title="删除该 API Key"
                onClick={() => void handleDelete(k)}
                className="obs-btn px-2 py-1 text-xs text-[#fb7185]"
              >
                {deletingId === k.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5 border-t border-white/8 pt-3 text-[11px]">
              {k.permissions.map((p) => (
                <span key={p} className="rounded-md bg-white/8 px-2 py-0.5 font-mono text-[#7db1ff]">
                  {p}
                </span>
              ))}
              {k.allowed_services.length > 0 && (
                <span className="rounded-md bg-[#f5c26b]/15 px-2 py-0.5 font-mono text-[#f5c26b]">
                  services: {k.allowed_services.join(',')}
                </span>
              )}
            </div>
          </SpotlightCard>
        ))}
        {keys.length === 0 && (
          <SpotlightCard className="col-span-full py-10 text-center text-sm text-[#78839a]">
            尚未创建 API Key，点击右上角「签发 API Key」生成外部调用凭证
          </SpotlightCard>
        )}
      </div>

      {/* Interactive Playground */}
      <SpotlightCard className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Code2 className="h-4 w-4 text-[#f5c26b]" />
            <span>Open API 实时调试台</span>
          </div>
          <SlidingTabs
            value={playTab}
            onChange={(v) => switchPlayTab(v as PlayTab)}
            options={[
              { id: 'claim', label: '获取邮箱 (claim)' },
              { id: 'messages', label: '邮件列表 (list)' },
              { id: 'detail', label: '读取单封 (detail)' },
              { id: 'wait', label: '智能等码 (wait)' },
              { id: 'send', label: 'Graph 发件 (send)' },
            ]}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={playKey}
                onChange={(e) => setPlayKey(e.target.value)}
                placeholder="X-API-Key"
                className="obs-input font-mono text-xs"
              />
              {playTab !== 'claim' && (
                <input
                  type="text"
                  value={playEmail}
                  onChange={(e) => setPlayEmail(e.target.value)}
                  placeholder={playTab === 'send' ? '指定发件邮箱(可空自动选)' : '目标邮箱地址'}
                  className="obs-input font-mono text-xs"
                />
              )}
            </div>
            {playTab === 'detail' && (
              <input
                type="text"
                value={playMessageId}
                onChange={(e) => setPlayMessageId(e.target.value)}
                placeholder="邮件 Graph ID (例如 AQMkADAwATM3... 可先在「邮件列表」拉取后一键读取)"
                className="obs-input w-full font-mono text-xs"
              />
            )}
            <div className="flex items-center justify-between text-[11px] text-[#848ea3]">
              <span>
                {currentEndpoint.method === 'GET' ? 'Query 参数（JSON 自动转换为 URL 参数）' : 'JSON 请求体 (Body)'}
              </span>
              <span className="font-mono text-[#7db1ff]">
                {currentEndpoint.method} {currentEndpoint.path.split('?')[0]}
              </span>
            </div>
            <textarea
              rows={8}
              value={playBody}
              onChange={(e) => setPlayBody(e.target.value)}
              className="obs-input w-full font-mono text-xs"
            />
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" disabled={playLoading} onClick={() => void runPlayground()} className="obs-btn obs-btn-gold text-xs">
                {playLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                <span>{playLoading ? `请求中... ${playTickSec}s` : '发送测试请求'}</span>
              </button>
              {playTab === 'wait' && !playLoading && (
                <span className="text-[11.5px] text-[#78849b]">长轮询接口最长等待至 timeout_sec 才返回结果</span>
              )}
              {playTab === 'messages' && !playLoading && (
                <span className="text-[11.5px] text-[#78849b]">设 fetch_all: true 可一键拉取全部页，或用 cursor 逐页翻页后点「读取正文」</span>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#848ea3]">
              <span>cURL 示例</span>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(curlSample);
                  showToast('已复制 cURL 命令', 'success');
                }}
                className="text-[#f5c26b] hover:underline"
              >
                复制 cURL
              </button>
            </div>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-xl border border-white/10 bg-black/45 p-3 font-mono text-[11px] leading-relaxed text-[#7db1ff]">
              {curlSample}
            </pre>

            {playTab === 'messages' && listPreview && (
              <div className="rounded-xl border border-white/10 bg-black/35 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-white">
                    <Mail className="h-3.5 w-3.5 text-[#f5c26b]" />
                    <span>本次拉取 {listPreview.messages.length} 封邮件（点击逐一读取完整正文）</span>
                  </div>
                  {listPreview.has_more && listPreview.next_cursor && (
                    <button
                      type="button"
                      disabled={playLoading}
                      onClick={() => loadNextMessagesPage(listPreview.next_cursor)}
                      className="obs-btn py-1 px-2.5 text-[11px] text-[#7db1ff]"
                    >
                      加载下一页 (cursor)
                    </button>
                  )}
                </div>
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {listPreview.messages.length === 0 ? (
                    <div className="py-3 text-center text-xs text-[#78849b]">当前条件下暂无邮件</div>
                  ) : (
                    listPreview.messages.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            {!m.is_read && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#34d399]" title="未读" />}
                            <span className="truncate font-medium text-white">{m.subject || '(无主题)'}</span>
                            {m.has_attachments && <Paperclip className="h-3 w-3 shrink-0 text-[#f5c26b]" />}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#848ea3]">
                            {m.from || '-'} · {m.received_at}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => inspectMessageDetail(m.id)}
                          className="obs-btn shrink-0 py-1 px-2.5 text-[11px] text-[#f5c26b]"
                        >
                          <Eye className="h-3 w-3" />
                          <span>读取正文</span>
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-[#848ea3]">
              <div className="flex items-center gap-2">
                <span>响应结果</span>
                {playStatus !== null && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10.5px] ${
                      playStatus < 400 ? 'bg-[#34d399]/18 text-[#34d399]' : 'bg-[#fb7185]/18 text-[#fb7185]'
                    }`}
                  >
                    HTTP {playStatus}
                  </span>
                )}
                {playElapsedMs !== null && (
                  <span className="font-mono text-[10.5px] text-[#78849b]">{(playElapsedMs / 1000).toFixed(2)}s</span>
                )}
              </div>
              {playResp && (
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(playResp);
                    showToast('已复制响应 JSON', 'success');
                  }}
                  className="text-[#34d399] hover:underline"
                >
                  复制响应
                </button>
              )}
            </div>
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-white/10 bg-black/45 p-3.5 font-mono text-[11.5px] leading-relaxed text-[#34d399]">
              {playResp || '// 点击「发送测试请求」查看格式化响应'}
            </pre>
          </div>
        </div>
      </SpotlightCard>

      <FlipModal
        open={modal.open}
        originRect={modal.rect}
        onClose={() => setModal({ open: false, rect: null })}
        title="签发新的 Open API Key"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">名称 / 用途</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如 Devin 注册机"
                className="obs-input w-full text-xs"
                required
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">每分钟限流 (RPM)</label>
              <input
                type="number"
                value={rpm}
                onChange={(e) => setRpm(Number(e.target.value))}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs text-[#aab3c5]">接口权限</label>
            <div className="flex flex-wrap gap-3">
              {['emails:claim', 'emails:read', 'emails:send', 'emails:manage'].map((p) => (
                <div key={p} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5">
                  <GlassCheckbox
                    checked={perms.includes(p)}
                    onChange={(checked) => {
                      if (checked) setPerms([...perms, p]);
                      else setPerms(perms.filter((x) => x !== p));
                    }}
                    label={<span className="font-mono">{p}</span>}
                  />
                </div>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-[#aab3c5]">限定允许的 service（留空表示不限，多个逗号分隔）</label>
            <input
              type="text"
              value={allowedServices}
              onChange={(e) => setAllowedServices(e.target.value)}
              placeholder="devin,cursor"
              className="obs-input w-full font-mono text-xs"
            />
          </div>

          <div>
            <label className="mb-2 block text-xs text-[#aab3c5]">限定允许访问的分组（不勾选则允许全部）</label>
            <div className="flex flex-wrap gap-3">
              {groups.map((g) => (
                <div key={g.id} className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-1.5">
                  <GlassCheckbox
                    checked={allowedGroupIds.includes(g.id)}
                    onChange={(checked) => {
                      if (checked) setAllowedGroupIds([...allowedGroupIds, g.id]);
                      else setAllowedGroupIds(allowedGroupIds.filter((x) => x !== g.id));
                    }}
                    label={g.name}
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setModal({ open: false, rect: null })} className="obs-btn">
              取消
            </button>
            <button type="submit" disabled={creating} className="obs-btn obs-btn-gold">
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{creating ? '签发中...' : '立即生成'}</span>
            </button>
          </div>
        </form>
      </FlipModal>
    </div>
  );
};
