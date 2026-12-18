import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  Copy,
  Download,
  Loader2,
  Play,
  Search,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { api, type APIKey, type ServiceType } from '../lib/api';
import {
  buildCodeSnippet,
  buildMarkdownDoc,
  ERROR_CODES,
  OPEN_API_ENDPOINTS,
  resolveRequestBody,
  resolveSamplePath,
  type ApiEndpointSpec,
} from '../lib/openapiSpec';
import { FlipModal } from '../components/motion/FlipModal';
import { SlidingTabs } from '../components/motion/SlidingTabs';
import { SpotlightCard } from '../components/motion/SpotlightCard';
import { GlassToast, type ToastState } from '../components/ui/GlassControls';
import { GlassSelect } from '../components/ui/GlassSelect';

export const ApiDocsPage: React.FC = () => {
  const [keys, setKeys] = useState<APIKey[]>([]);
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([]);
  const [activeService, setActiveService] = useState('devin');
  const [selectedKey, setSelectedKey] = useState('');
  const [category, setCategory] = useState<'all' | 'claim' | 'read' | 'send' | 'manage'>('all');
  const [keyword, setKeyword] = useState('');
  const [expandedId, setExpandedId] = useState<string>('claim');
  const [flowTab, setFlowTab] = useState<'claim_wait' | 'list_read'>('claim_wait');
  const [codeLang, setCodeLang] = useState<'curl' | 'python' | 'node' | 'go'>('curl');
  const [toast, setToast] = useState<ToastState | null>(null);

  // In-place FLIP Tester Modal
  const [tryModal, setTryModal] = useState<{ open: boolean; rect: DOMRect | null; ep: ApiEndpointSpec | null }>({
    open: false,
    rect: null,
    ep: null,
  });
  const [tryPath, setTryPath] = useState('');
  const [tryBody, setTryBody] = useState('');
  const [tryStatus, setTryStatus] = useState<number | null>(null);
  const [tryElapsedMs, setTryElapsedMs] = useState<number | null>(null);
  const [tryResp, setTryResp] = useState('');
  const [tryLoading, setTryLoading] = useState(false);
  const [tryTickSec, setTryTickSec] = useState(0);

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:18080';

  const showToast = (message: string, tone: ToastState['tone'] = 'info') => {
    setToast({ message, tone });
    window.setTimeout(() => setToast(null), 2600);
  };

  useEffect(() => {
    void Promise.all([api<APIKey[]>('/api/admin/apikeys'), api<ServiceType[]>('/api/admin/service-types')])
      .then(([list, st]) => {
        setKeys(list);
        if (list.length > 0) setSelectedKey(list[0].key_value);
        setServiceTypes(st);
        if (st.length > 0) setActiveService(st[0].code);
      })
      .catch(() => {});
  }, []);

  const filteredEndpoints = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return OPEN_API_ENDPOINTS.filter((ep) => {
      if (category !== 'all' && ep.category !== category) return false;
      if (!kw) return true;
      return (
        ep.path.toLowerCase().includes(kw) ||
        ep.title.toLowerCase().includes(kw) ||
        ep.summary.toLowerCase().includes(kw)
      );
    });
  }, [category, keyword]);

  const copyText = (text: string, msg = '已复制到剪贴板') => {
    navigator.clipboard.writeText(text);
    showToast(msg, 'success');
  };

  const downloadMarkdown = () => {
    const md = buildMarkdownDoc(baseUrl, selectedKey, serviceTypes);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'HotmailHub-OpenAPI-v1.md';
    a.click();
    URL.revokeObjectURL(url);
    showToast('已导出完整 Markdown 接口文档', 'success');
  };

  const openTryModal = (e: React.MouseEvent<HTMLButtonElement>, ep: ApiEndpointSpec) => {
    e.stopPropagation();
    setTryPath(resolveSamplePath(ep, activeService));
    const reqObj = resolveRequestBody(ep, activeService);
    setTryBody(reqObj ? JSON.stringify(reqObj, null, 2) : '');
    setTryStatus(null);
    setTryElapsedMs(null);
    setTryResp('');
    setTryModal({ open: true, rect: e.currentTarget.getBoundingClientRect(), ep });
  };

  const runTryRequest = async () => {
    if (!tryModal.ep || tryLoading) return;
    if (!selectedKey.trim()) {
      showToast('请先选择或签发 API Key', 'error');
      setTryResp('// 请先在页面顶部选择一个 API Key（如尚未创建，请前往「API 密钥与调试」签发）');
      return;
    }
    setTryLoading(true);
    setTryTickSec(0);
    setTryStatus(null);
    setTryElapsedMs(null);
    const start = performance.now();
    const timer = window.setInterval(() => {
      setTryTickSec(Math.floor((performance.now() - start) / 1000));
    }, 500);
    try {
      const init: RequestInit = {
        method: tryModal.ep.method,
        headers: {
          'X-API-Key': selectedKey.trim(),
          'Content-Type': 'application/json',
        },
      };
      if (tryModal.ep.method === 'POST' && tryBody.trim()) {
        init.body = tryBody;
      }
      const res = await fetch(tryPath, init);
      const elapsed = Math.round(performance.now() - start);
      setTryStatus(res.status);
      setTryElapsedMs(elapsed);
      const txt = await res.text();
      try {
        setTryResp(JSON.stringify(JSON.parse(txt), null, 2));
      } catch {
        setTryResp(txt);
      }
      showToast(`试调完成 (HTTP ${res.status} · ${(elapsed / 1000).toFixed(2)}s)`, res.ok ? 'success' : 'error');
    } catch (err: any) {
      setTryResp(err?.message || '请求失败');
      showToast(err?.message || '试调请求异常', 'error');
    } finally {
      window.clearInterval(timer);
      setTryLoading(false);
    }
  };

  const fullPythonFlow = `import requests

BASE = "${baseUrl}/api/v1"
HEADERS = {"X-API-Key": "${selectedKey || 'YOUR_API_KEY'}"}
SERVICE = "${activeService}"  # 切换为 "cursor" 或其他任务类型即可跨服务复用同一号池！

# (可选) 动态查询后台已配置的全部任务类型与实时库存
# services = requests.get(f"{BASE}/services", headers=HEADERS).json()["data"]

# 1. 为指定任务类型原子领用 1 个未用过的邮箱（若不传 lease_seconds/need_send 将自动继承后台该任务类型的默认值）
claim = requests.post(f"{BASE}/emails/claim", headers=HEADERS, json={
    "service": SERVICE,
    "group": "default",
    "mode": "lease",
}).json()
item = claim["data"]["items"][0]
email, lease_id = item["email"], item["lease_id"]

try:
    # 2. 业务方触发发送验证码后，服务端智能轮询等码
    mail = requests.post(f"{BASE}/emails/{email}/messages/wait", headers=HEADERS, json={
        "folder": "all",
        "timeout_sec": 60,
        "require_code": True,
    }).json()
    code = mail["data"]["code"]
    print("收到验证码:", code)

    # 3. 注册成功后标记 used：此后 {SERVICE} 永不再重复提取该邮箱，但其他任务类型仍可继续提取！
    requests.post(f"{BASE}/emails/{email}/mark-used", headers=HEADERS, json={
        "service": SERVICE,
        "lease_id": lease_id,
    })
except Exception as exc:
    # 4. 异常中止时释放租约回池（若站点明确提示邮箱不可用，可设 block_service=True 仅针对当前任务拉黑）
    requests.post(f"{BASE}/emails/{email}/release", headers=HEADERS, json={
        "service": SERVICE,
        "lease_id": lease_id,
        "block_service": False,
        "reason": str(exc),
    })`;

  const listAndReadPythonFlow = `import requests

BASE = "${baseUrl}/api/v1"
HEADERS = {"X-API-Key": "${selectedKey || 'YOUR_API_KEY'}"}
EMAIL = "alice@hotmail.com"

# 1. 游标分页拉取邮箱内全部邮件 ID（include_body=false 极速拉取列表，不漏任何历史邮件）
# 若只需一次性拉取最近 <=200 封，也可直接传 {"fetch_all": "true", "max_total": 200}
all_messages = []
cursor = ""
while True:
    params = {
        "folder": "all",          # all | inbox | junkemail | sentitems | drafts
        "limit": 50,
        "include_body": "false",
        "extract_code": "false",
        "extract_links": "false",
    }
    if cursor:
        params["cursor"] = cursor
    page = requests.get(f"{BASE}/emails/{EMAIL}/messages", headers=HEADERS, params=params, timeout=30).json()["data"]
    all_messages.extend(page["messages"])
    if not page.get("has_more") or not page.get("next_cursor"):
        break
    cursor = page["next_cursor"]

print(f"共拉取到 {len(all_messages)} 封邮件，开始逐封读取正文...")

# 2. 逐封读取每封邮件的完整 HTML/文本正文、抄送人、附件元数据，并可选自动标为已读
for item in all_messages:
    msg = requests.get(
        f"{BASE}/emails/{EMAIL}/messages/{item['id']}",
        headers=HEADERS,
        params={"include_attachments": "true", "mark_as_read": "false"},
        timeout=30,
    ).json()["data"]
    print(f"[{msg['received_at']}] {msg['from']} | {msg['subject']}")
    print("  纯文本:", (msg.get("body_text") or "")[:120], "验证码:", msg.get("extracted_codes"))`;

  const activeFlowCode = flowTab === 'claim_wait' ? fullPythonFlow : listAndReadPythonFlow;

  return (
    <div className="space-y-5">
      <GlassToast toast={toast} />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] font-bold text-white">Open API v1 完整接口文档（14 个开放端点）</h2>
          <p className="text-[12.5px] text-[#848ea3]">
            动态绑定当前环境地址、API Key 与后台任务类型，所有代码片段可直接复制运行，并支持原位试调真实接口
          </p>
        </div>

        <button type="button" onClick={downloadMarkdown} className="obs-btn obs-btn-gold text-xs">
          <Download className="h-3.5 w-3.5" />
          <span>导出完整文档 (.md)</span>
        </button>
      </div>

      {/* Task Type (service) Dedicated Usage Guide & Live Selector */}
      <SpotlightCard className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-[14.5px] font-semibold text-white">任务类型（service 参数）调用方法与动态对照表</h3>
            <p className="mt-0.5 text-xs text-[#848ea3]">
              点击下方任意任务类型，即可将对应 <code className="font-mono text-[#f5c26b]">service</code> 参数实时注入全页所有代码示例与试调请求中
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {serviceTypes.map((st) => {
              const active = activeService === st.code;
              return (
                <button
                  key={st.code}
                  type="button"
                  onClick={() => setActiveService(st.code)}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'border-[#f5c26b]/55 bg-[#f5c26b]/18 text-[#f5c26b]'
                      : 'border-white/10 bg-white/[0.03] text-[#cbd5e1] hover:border-white/25'
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: st.color }} />
                  <span>{st.name}</span>
                  <code className="font-mono text-[11px] opacity-80">{st.code}</code>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 text-xs md:grid-cols-3">
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <div className="font-semibold text-white">1. 同任务防重 · 跨任务复用</div>
            <p className="mt-1 text-[#848ea3]">
              调用 <code className="font-mono text-[#7db1ff]">claim</code> 时必传 <code className="font-mono text-[#f5c26b]">service</code>（如{' '}
              <code className="font-mono">devin</code> / <code className="font-mono">cursor</code>）。调用{' '}
              <code className="font-mono text-[#34d399]">mark-used</code> 后该邮箱永不再被同一任务提取，但其他任务仍可正常提取复用。
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <div className="font-semibold text-white">2. 自动继承任务类型策略</div>
            <p className="mt-1 text-[#848ea3]">
              后台新增任务类型并配置「默认租约秒数」和「默认需发件」后，脚本调用 <code className="font-mono">claim</code> 若省略这些字段会自动继承；若后台停用该任务类型，接口会拦截并返回{' '}
              <code className="font-mono text-[#fb7185]">40301</code>。
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <div className="font-semibold text-white">3. 脚本动态拉取任务列表</div>
            <p className="mt-1 text-[#848ea3]">
              外部调度器可调用 <code className="font-mono text-[#7db1ff]">GET /api/v1/services</code> 获取全部已启用的任务类型及实时剩余库存，或使用{' '}
              <code className="font-mono">GET /api/v1/pool/stats?service={activeService}</code> 查询单任务余量。
            </p>
          </div>
        </div>
      </SpotlightCard>

      {/* Live Base URL & API Key Injector */}
      <SpotlightCard className="p-5">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <label className="mb-1.5 block text-xs text-[#aab3c5]">当前环境 Base URL（反代域名后自动切换）</label>
            <div className="flex items-center gap-2">
              <div className="obs-input flex flex-1 items-center justify-between font-mono text-xs text-[#7db1ff]">
                <span className="truncate">{baseUrl}/api/v1</span>
                <button
                  type="button"
                  onClick={() => copyText(`${baseUrl}/api/v1`, '已复制 Base URL')}
                  className="ml-2 shrink-0 text-[#f5c26b] hover:opacity-80"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-4">
            <label className="mb-1.5 block text-xs text-[#aab3c5]">注入测试 API Key（自动填入以下所有示例）</label>
            <GlassSelect
              className="w-full"
              value={selectedKey}
              onChange={setSelectedKey}
              placeholder="尚未签发 Key（显示 YOUR_API_KEY）"
              options={keys.map((k) => ({
                value: k.key_value,
                label: k.name,
                badge: k.key_prefix,
              }))}
            />
          </div>

          <div className="lg:col-span-3">
            <label className="mb-1.5 block text-xs text-[#aab3c5]">鉴权请求头（二选一）</label>
            <div className="obs-input flex items-center justify-between font-mono text-[11.5px] text-[#34d399]">
              <span className="truncate">X-API-Key: &lt;KEY&gt;</span>
              <button
                type="button"
                onClick={() => copyText(`X-API-Key: ${selectedKey || 'YOUR_API_KEY'}`, '已复制请求头')}
                className="ml-2 shrink-0 text-[#f5c26b]"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      </SpotlightCard>

      {/* Best Practice Workflow + Error Codes */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <SpotlightCard className="space-y-4 p-5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-[#f5c26b]" />
              <span>标准接入流程</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <SlidingTabs
                value={flowTab}
                onChange={(v) => setFlowTab(v as 'claim_wait' | 'list_read')}
                options={[
                  { id: 'claim_wait', label: '取号与智能等码' },
                  { id: 'list_read', label: '遍历列表并逐封读取' },
                ]}
              />
              <button
                type="button"
                onClick={() =>
                  copyText(
                    activeFlowCode,
                    flowTab === 'claim_wait' ? '已复制取号等码 Python 示例' : '已复制遍历读信 Python 示例'
                  )
                }
                className="obs-btn py-1 text-xs"
              >
                <Copy className="h-3.5 w-3.5" />
                <span>复制 Python</span>
              </button>
            </div>
          </div>

          {flowTab === 'claim_wait' ? (
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11.5px]">
              <span className="rounded-xl border border-[#f5c26b]/35 bg-[#f5c26b]/12 px-3 py-1.5 text-[#f5c26b]">
                1. POST /emails/claim (service=&quot;{activeService}&quot;)
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#78849b]" />
              <span className="rounded-xl border border-[#7db1ff]/35 bg-[#7db1ff]/12 px-3 py-1.5 text-[#7db1ff]">
                2. POST /messages/wait (等验证码)
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#78849b]" />
              <span className="rounded-xl border border-[#34d399]/35 bg-[#34d399]/12 px-3 py-1.5 text-[#34d399]">
                3. POST /mark-used ({activeService} 永不复用)
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 font-mono text-[11.5px]">
              <span className="rounded-xl border border-[#f5c26b]/35 bg-[#f5c26b]/12 px-3 py-1.5 text-[#f5c26b]">
                1. GET /messages (cursor 分页或 fetch_all=true)
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#78849b]" />
              <span className="rounded-xl border border-[#7db1ff]/35 bg-[#7db1ff]/12 px-3 py-1.5 text-[#7db1ff]">
                2. 遍历所有 msg.id
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-[#78849b]" />
              <span className="rounded-xl border border-[#34d399]/35 bg-[#34d399]/12 px-3 py-1.5 text-[#34d399]">
                3. GET /messages/&#123;id&#125; (读正文与附件)
              </span>
            </div>
          )}

          <pre className="max-h-64 overflow-auto rounded-2xl border border-white/10 bg-black/45 p-3.5 font-mono text-[11px] leading-relaxed text-[#cbd5e1]">
            {activeFlowCode}
          </pre>
        </SpotlightCard>

        <SpotlightCard className="p-5 xl:col-span-5">
          <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
            <BookOpen className="h-4 w-4 text-[#7db1ff]" />
            <span>统一响应结构与业务错误码</span>
          </div>
          <div className="max-h-[310px] overflow-y-auto rounded-2xl border border-white/10 bg-black/35">
            <table className="w-full border-collapse text-left text-[11.5px]">
              <thead>
                <tr className="border-b border-white/10 bg-white/[0.03] text-[#848ea3]">
                  <th className="px-3 py-2">code</th>
                  <th className="px-2 py-2">HTTP</th>
                  <th className="px-3 py-2">说明</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {ERROR_CODES.map((ec) => (
                  <tr key={ec.code}>
                    <td className="px-3 py-1.5 font-mono text-[#f5c26b]">{ec.code}</td>
                    <td className="px-2 py-1.5 font-mono text-[#7db1ff]">{ec.http}</td>
                    <td className="px-3 py-1.5 text-[#cbd5e1]">{ec.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SpotlightCard>
      </div>

      {/* Category Filter & Search */}
      <SpotlightCard className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SlidingTabs
            value={category}
            onChange={(v) => setCategory(v as typeof category)}
            options={[
              { id: 'all', label: '全部接口', count: OPEN_API_ENDPOINTS.length },
              { id: 'claim', label: '领用与防重', count: 3 },
              { id: 'read', label: '取件与等码', count: 3 },
              { id: 'send', label: 'Graph 发件', count: 2 },
              { id: 'manage', label: '测活 / 任务 / 导入', count: 6 },
            ]}
          />

          <div className="flex items-center gap-2.5">
            <SlidingTabs
              value={codeLang}
              onChange={(v) => setCodeLang(v as typeof codeLang)}
              options={[
                { id: 'curl', label: 'cURL' },
                { id: 'python', label: 'Python' },
                { id: 'node', label: 'Node.js' },
                { id: 'go', label: 'Go' },
              ]}
            />
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#78839a]" />
              <input
                type="text"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="筛选接口路径或说明..."
                className="obs-input w-full pl-8 text-xs"
              />
            </div>
          </div>
        </div>
      </SpotlightCard>

      {/* Endpoint Cards */}
      <div className="space-y-3">
        {filteredEndpoints.map((ep) => {
          const isOpen = expandedId === ep.id;
          const snippet = buildCodeSnippet(codeLang, baseUrl, selectedKey, ep, activeService);
          return (
            <SpotlightCard key={ep.id} className="overflow-hidden">
              <div
                onClick={() => setExpandedId(isOpen ? '' : ep.id)}
                className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-5 py-4 transition hover:bg-white/[0.02]"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className={`rounded-lg px-2.5 py-1 font-mono text-[11px] font-bold ${
                      ep.method === 'GET'
                        ? 'bg-[#7db1ff]/18 text-[#7db1ff]'
                        : 'bg-[#34d399]/18 text-[#34d399]'
                    }`}
                  >
                    {ep.method}
                  </span>
                  <code className="font-mono text-[13.5px] font-semibold text-white">{ep.path}</code>
                  <span className="text-[13px] font-medium text-[#cbd5e1]">{ep.title}</span>
                </div>

                <div className="flex items-center gap-2.5">
                  <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 font-mono text-[11px] text-[#f5c26b]">
                    {ep.permission}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => openTryModal(e, ep)}
                    className="obs-btn py-1 text-xs text-[#f5c26b]"
                  >
                    <Play className="h-3 w-3" />
                    <span>试调</span>
                  </button>
                  <ChevronDown
                    className={`h-4 w-4 text-[#848ea3] transition-transform duration-200 ${isOpen ? 'rotate-180 text-[#f5c26b]' : ''}`}
                  />
                </div>
              </div>

              {isOpen && (
                <div className="space-y-4 border-t border-white/10 bg-black/25 px-5 py-5">
                  <p className="text-[13px] text-[#aab3c5]">{ep.summary}</p>

                  {/* Params Table */}
                  {ep.params.length > 0 && (
                    <div className="overflow-x-auto rounded-2xl border border-white/10 bg-black/35">
                      <table className="w-full border-collapse text-left text-[12px]">
                        <thead>
                          <tr className="border-b border-white/10 bg-white/[0.03] text-[#848ea3]">
                            <th className="px-3.5 py-2.5">参数</th>
                            <th className="px-3 py-2.5">位置</th>
                            <th className="px-3 py-2.5">类型</th>
                            <th className="px-3 py-2.5">必填</th>
                            <th className="px-3 py-2.5">默认值</th>
                            <th className="px-3.5 py-2.5">说明</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.05]">
                          {ep.params.map((p) => (
                            <tr key={p.name}>
                              <td className="px-3.5 py-2 font-mono text-[#f5c26b]">{p.name}</td>
                              <td className="px-3 py-2 font-mono text-[#848ea3]">{p.in}</td>
                              <td className="px-3 py-2 font-mono text-[#7db1ff]">{p.type}</td>
                              <td className="px-3 py-2">
                                {p.required ? (
                                  <span className="rounded bg-[#fb7185]/18 px-1.5 py-0.5 text-[10.5px] text-[#fb7185]">必填</span>
                                ) : (
                                  <span className="text-[#78849b]">可选</span>
                                )}
                              </td>
                              <td className="px-3 py-2 font-mono text-[#848ea3]">{p.defaultVal || '-'}</td>
                              <td className="px-3.5 py-2 text-[#cbd5e1]">{p.desc}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Code Snippet + JSON Request/Response */}
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-xs text-[#848ea3]">
                        <span className="flex items-center gap-1.5">
                          <Terminal className="h-3.5 w-3.5 text-[#f5c26b]" />
                          <span>调用示例（{codeLang.toUpperCase()}）</span>
                        </span>
                        <button type="button" onClick={() => copyText(snippet)} className="text-[#f5c26b] hover:underline">
                          复制代码
                        </button>
                      </div>
                      <pre className="max-h-64 overflow-auto rounded-2xl border border-white/10 bg-black/45 p-3.5 font-mono text-[11px] leading-relaxed text-[#7db1ff]">
                        {snippet}
                      </pre>
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-xs text-[#848ea3]">
                        <span>标准响应示例</span>
                        <button
                          type="button"
                          onClick={() => copyText(JSON.stringify(ep.responseBody, null, 2))}
                          className="text-[#34d399] hover:underline"
                        >
                          复制 JSON
                        </button>
                      </div>
                      <pre className="max-h-64 overflow-auto rounded-2xl border border-white/10 bg-black/45 p-3.5 font-mono text-[11px] leading-relaxed text-[#34d399]">
                        {JSON.stringify(ep.responseBody, null, 2)}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </SpotlightCard>
          );
        })}
      </div>

      {/* In-Place FLIP Tester Modal */}
      <FlipModal
        open={tryModal.open}
        originRect={tryModal.rect}
        onClose={() => setTryModal({ open: false, rect: null, ep: null })}
        title={`在线试调 · ${tryModal.ep?.method || ''} ${tryModal.ep?.path || ''}`}
        subtitle={tryModal.ep?.title}
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">请求路径（含 Query 参数）</label>
              <input
                type="text"
                value={tryPath}
                onChange={(e) => setTryPath(e.target.value)}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">使用的 API Key</label>
              <GlassSelect
                className="w-full"
                value={selectedKey}
                onChange={setSelectedKey}
                placeholder="请先签发并选择 API Key"
                options={keys.map((k) => ({ value: k.key_value, label: k.name, badge: k.key_prefix }))}
              />
            </div>
          </div>

          {tryModal.ep?.method === 'POST' && (
            <div>
              <label className="mb-1.5 block text-xs text-[#aab3c5]">JSON 请求体</label>
              <textarea
                rows={7}
                value={tryBody}
                onChange={(e) => setTryBody(e.target.value)}
                className="obs-input w-full font-mono text-xs"
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-mono text-xs text-[#848ea3]">
              {tryStatus !== null ? (
                <span
                  className={`rounded-md px-2 py-0.5 ${
                    tryStatus < 400 ? 'bg-[#34d399]/18 text-[#34d399]' : 'bg-[#fb7185]/18 text-[#fb7185]'
                  }`}
                >
                  HTTP {tryStatus}
                </span>
              ) : (
                <span>点击右侧按钮直接向当前服务发送真实请求</span>
              )}
              {tryElapsedMs !== null && <span>{(tryElapsedMs / 1000).toFixed(2)}s</span>}
              {tryResp && (
                <button type="button" onClick={() => copyText(tryResp, '已复制响应 JSON')} className="text-[#34d399] hover:underline">
                  复制响应
                </button>
              )}
            </div>
            <button type="button" disabled={tryLoading} onClick={() => void runTryRequest()} className="obs-btn obs-btn-gold text-xs">
              {tryLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              <span>{tryLoading ? `请求中... ${tryTickSec}s` : '发送请求'}</span>
            </button>
          </div>

          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-white/10 bg-black/45 p-3.5 font-mono text-[11.5px] leading-relaxed text-[#34d399]">
            {tryResp || '// 响应结果将在此处显示'}
          </pre>
        </div>
      </FlipModal>
    </div>
  );
};
