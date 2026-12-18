# HotmailHub

<p align="center">
  <strong>单用户 · 无密码 Google Authenticator (TOTP) · Microsoft Graph OAuth2 令牌号池批量管理与 Open API 调度系统</strong>
</p>

<p align="center">
  <img alt="Go" src="https://img.shields.io/badge/Go-1.27+-00ADD8?style=flat-square&logo=go" />
  <img alt="React" src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react" />
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-WAL%20Pure%20Go-003B57?style=flat-square&logo=sqlite" />
  <img alt="Auth" src="https://img.shields.io/badge/Auth-Google%20Authenticator%20TOTP-F5C26B?style=flat-square" />
</p>

**HotmailHub** 是一个面向自动化注册、批量收码与 Graph 邮件收发场景的 **单二进制 Web 服务**（Go 后端 + SQLite WAL 明文存储 + 内嵌 React/Tailwind/Framer Motion 液态玻璃控制台）。项目参考并扩展了 [`shineme/devin-magpie-reg`](https://github.com/shineme/devin-magpie-reg) 的 Hotmail Graph 处理协议，重构为可长期常驻运行、可按注册任务防重取号、可全量读取邮件与对外提供完整 Open API 的生产级号池调度中枢。

---

## 核心特性

### 1. 号池管理与按服务防重调度
- **多格式批量导入**：兼容四段式（`email----password----client_id----refresh_token`）、三段式、Tab / CSV 以及 `devin-magpie-reg` 的 `pool.json`（自动迁移历史 `platforms` 记录到服务防重表），支持实时错误行排查与导入后自动测活。
- **同服务防重 · 跨服务复用**：
  - 外部调用 `POST /api/v1/emails/claim` 必须传入 `service`（如 `devin`、`cursor` 等，支持在后台「分组与任务类型」自定义管理及配置默认策略）。
  - 同一邮箱在某 `service` 标记 `mark-used` 后，**同一服务永不重复提取**；但仍可被其他 `service` 正常提取复用，最大化邮箱资产利用率。
  - 事务原子性领用支持 `lease`（租约锁定，超时由后台调度器自动回收释放）、`consume`（直接消耗）、`peek`（仅预览）。
- **分组 × 任务类型统计矩阵**：后台直观展示每个分组在不同任务类型下的「已用 / 租约 / 拉黑 / 剩余可用」实时库存，支持点击数字一键下钻到对应账号清单。

### 2. Microsoft Graph 令牌、取件与发件引擎
- **每账号并发互斥与自动轮换**：使用按邮箱粒度的并发锁控制 `refresh_token` 刷新与 `access_token` 缓存，自动持久化微软轮换返回的新 `refresh_token`。
- **双层 `Mail.Send` 发件权限检测**：
  - **Scope 探测与安全降级**：先请求 `Mail.ReadWrite Mail.Send`，若老号未授权 `Mail.Send`（`invalid_scope` / `AADSTS70011`），自动降级为仅 `Mail.ReadWrite` 并标记为 `no_scope`，绝不误杀仅收件可用账号。
  - **真实发件探针 (`send_probe`)**：支持向自身或指定邮箱发送测试探针，精准识别风控限制外发的账号（`verified` / `send_blocked`）。
- **全量邮件列表 + 逐封读取 + 智能等码**：
  - `GET /api/v1/emails/{email}/messages`：支持 `all / inbox / junkemail / sentitems / drafts` 文件夹、`cursor` 游标分页（Base64URL 编码并做 SSRF URL 校验）、`fetch_all=true` 自动翻页合并（最多 15 页 / 上限 500 封）、`unread_only`、按发件人/关键词/时间筛选，以及按需省略正文以加速列表拉取。
  - `GET /api/v1/emails/{email}/messages/{id}`：逐封读取完整 HTML / 纯文本正文、`To/Cc/Bcc`、`internet_message_id`、附件元数据（`include_attachments=true`）、验证码与链接提取，并支持读取后自动标为已读（`mark_as_read=true`）。
  - `POST /api/v1/emails/{email}/messages/wait`：服务端长轮询智能等待验证邮件到达，自动提取 4–8 位验证码与去重验证链接。
- **Graph 发件 (`SendMail`)**：支持指定邮箱发件或按分组自动挑选健康发件号（含小时/日频控保护与 Base64 附件支持）。

### 3. 防 429 错峰、代理轮换与后台自愈
- **防误杀与抗限流传输层**：内置直连微软全域错峰节拍器（默认 `650ms` + 随机抖动）、HTTP `429 Retry-After` 退避重试，严格区分永久失效（`invalid_grant`、`AADSTS70000` 等）与临时波动（`429`、代理 `EOF`、超时），避免误标死健康号。
- **多模式代理池**：支持 `SOCKS5` / `SOCKS5h` / `HTTP` / `HTTPS`（含 `host:port:user:pass` 简写），支持按分组绑定、轮询、遇到 429 自动切换代理（`direct_fallback_proxy`），以及动态住宅代理 `-sid-` / `session` 自动换线。
- **SSE 实时任务监控与重启自愈**：
  - 支持多 Worker 并发批量测活、发件权限探测、令牌保活刷新，以及后台按天定期自动保活调度。
  - 优雅停机等待活跃任务状态落盘（`StopAllAndWait`）；若服务意外中断重启，启动时自动回收遗留 `running` 任务为 `interrupted` 并保留全部已测账号结果，再次选择「仅待测活 (`unchecked`)」即可天然断点续测。

### 4. 安全、存储与现代化控制台
- **单用户无密码 TOTP 认证**：无传统密码与会员表，登录仅通过 **Google Authenticator（RFC 6238 6 位动态码）** + 6 格自动跳格输入框 + 防重放 + IP 失败限流 + 8 组一次性应急恢复码；首次启动通过本地 `setup.token` 防公网抢绑。
- **明文 SQLite WAL 存储**：纯 Go 编译零 CGO 依赖（`modernc.org/sqlite`），支持在控制台一键下载一致性 SQLite 数据库备份快照。
- **液态玻璃双主题交互界面**：内置 Obsidian Dark 暗夜 / Alabaster Light 瓷白昼夜自适应主题切换、移动端抽屉式收缩/展开侧边栏与窄屏适配 Dock、Dashboard 数据唤醒/拖拽重排/3D 翻转卡片，以及内置 **5-Tab Open API 在线调试台** 与 **14 端点动态文档页（支持导出 Markdown）**。

---

## 系统架构与目录结构

```mermaid
flowchart LR
    Admin["管理员浏览器<br/>(Google Authenticator TOTP)"]
    Client["自动化脚本 / 业务系统<br/>(X-API-Key / Bearer Token)"]
    Nginx["Nginx / Caddy 反代 (可选 HTTPS)"]

    subgraph Hub["HotmailHub 单二进制服务 (:18080)"]
        Auth["认证与限流层<br/>(TOTP 会话 / 多 API Key 隔离)"]
        WebUI["内嵌 Web 控制台<br/>(React + Motion + SSE)"]
        API["Open API v1<br/>(/api/v1/*)"]
        Pool["号池与防重引擎<br/>(原子领用 / 租约回收)"]
        Worker["并发任务 & 定时保活<br/>(启动自愈 / 优雅停机)"]
        Graph["Microsoft Graph 引擎<br/>(Token 互斥轮换 / 收发 / 探测)"]
        Proxy["代理与防 429 传输层<br/>(650ms 节流 / SID 换线)"]
        DB[("SQLite WAL 明文库<br/>./data/hotmailhub.db")]
    end

    MS["Microsoft OAuth2 & Graph v1.0"]

    Admin --> Nginx --> Auth --> WebUI
    Client --> Nginx --> Auth --> API
    WebUI --> Pool & Worker
    API --> Pool & Graph
    Pool & Worker --> DB
    Worker --> Graph --> Proxy --> MS
```

```text
.
├── cmd/hotmailhub/main.go            # 程序入口、配置加载、僵尸任务自愈、优雅停机
├── internal/
│   ├── api/                          # Web 控制台接口、Open API v1 网关、SSE 流与路由
│   ├── auth/                         # TOTP 绑定/校验/防重放、Session Cookie、API Key 鉴权
│   ├── config/                       # .env 与环境变量配置加载
│   ├── graph/                        # OAuth2 令牌轮换、Scope 探测、收发件与正文解析
│   ├── proxy/                        # 直连节流、429 退避、SOCKS5/HTTP 拨号与 SID 轮换
│   ├── store/                        # SQLite WAL 初始化、号池防重、分组、任务与日志持久化
│   ├── web/                          # Go embed 内嵌前端构建产物 (internal/web/dist)
│   └── worker/                       # 并发批处理任务管理器与后台定时保活/租约回收器
├── scripts/
│   └── nginx-hotmailhub.conf.example # 域名 HTTPS 反向代理模板（含 SSE 禁缓冲配置）
├── web/                              # React + TypeScript + Vite + Tailwind CSS 前端源码
├── PRD.md                            # 完整产品需求与系统设计文档
├── go.mod / go.sum
└── README.md
```

---

## 快速开始与部署

### 环境要求
- **编译开发**：Go `1.27+`、Node.js `20+`（如需修改前端代码）
- **运行部署**：Linux `x86_64`（纯 Go `CGO_ENABLED=0`，运行期无需安装任何数据库或运行时依赖）

### 环境变量配置

支持通过当前工作目录下的 `.env` 文件或系统环境变量配置：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `LISTEN_ADDR` | `:18080` | HTTP 监听地址与端口（如 `0.0.0.0:18080` 或 `127.0.0.1:18080`） |
| `DATA_DIR` | `./data` | SQLite 数据库 (`hotmailhub.db`) 与首次绑定令牌 (`setup.token`) 存放目录 |
| `TRUSTED_PROXIES` | 空 | 可信反向代理 IP/CIDR（逗号分隔），用于识别真实客户端 `X-Forwarded-For` |

### 本地开发与运行

> 本仓库已包含编译好的 `internal/web/dist/`，仅修改后端可直接运行 Go；若修改了 `web/` 前端代码需先构建前端。

```bash
# 1. （可选）修改前端后重新打包到 internal/web/dist/
cd web && npm install && npm run build && cd ..

# 2. 运行单元测试与静态检查
go vet ./...
go test -v ./...

# 3. 本地启动服务（默认监听 :18080）
go run ./cmd/hotmailhub
```

### Linux 生产交叉编译与 `systemd` 部署

```bash
# 在本地交叉编译无 CGO 静态 Linux 二进制
GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build -ldflags "-s -w" -o dist/hotmailhub-linux-amd64 ./cmd/hotmailhub
```

上传至服务器 `/opt/hotmailhub/hotmailhub` 后配置 `.env` 与 `systemd`：

```ini
# /opt/hotmailhub/.env
LISTEN_ADDR=0.0.0.0:18080
DATA_DIR=/opt/hotmailhub/data
# 若通过本机 Nginx 反代，可取消下方注释：
# TRUSTED_PROXIES=127.0.0.1
```

```ini
# /etc/systemd/system/hotmailhub.service
[Unit]
Description=HotmailHub - Hotmail Graph Token Pool & Open API Service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/hotmailhub
EnvironmentFile=/opt/hotmailhub/.env
ExecStart=/opt/hotmailhub/hotmailhub
Restart=always
RestartSec=3
LimitNOFILE=65535
StandardOutput=append:/opt/hotmailhub/logs/hotmailhub.log
StandardError=append:/opt/hotmailhub/logs/hotmailhub.log

[Install]
WantedBy=multi-user.target
```

```bash
mkdir -p /opt/hotmailhub/data /opt/hotmailhub/logs && chmod 700 /opt/hotmailhub/data
chmod 755 /opt/hotmailhub/hotmailhub && chmod 600 /opt/hotmailhub/.env
systemctl daemon-reload && systemctl enable --now hotmailhub

# 放行端口（若直接暴露端口）
ufw allow 18080/tcp
```

### 首次绑定 Google Authenticator 与紧急重置

1. 首次启动服务后，系统会在 `$DATA_DIR/setup.token`（以及启动日志）生成一个 **16 位一次性初始化引导码**：
   ```bash
   cat /opt/hotmailhub/data/setup.token
   ```
2. 浏览器访问 `http://<SERVER_IP>:18080`，输入该引导码即可显示二维码与 Base32 Secret，使用 Google Authenticator 扫码并填入 6 位动态码完成绑定（绑定后自动销毁 `setup.token`，并生成 8 组一次性恢复码）。
3. **如果更换手机或丢失验证器**，可在服务器上停止服务并执行重置命令重新生成引导码：
   ```bash
   systemctl stop hotmailhub
   /opt/hotmailhub/hotmailhub --reset-totp
   systemctl start hotmailhub
   ```

### Nginx 域名反向代理（HTTPS）

参考仓库内置模板 [scripts/nginx-hotmailhub.conf.example](scripts/nginx-hotmailhub.conf.example)。模板已针对 **SSE 任务进度流 (`/api/admin/tasks/*/stream`)** 与 **智能等码长轮询 (`/api/v1/emails/*/messages/wait`)** 单独关闭 `proxy_buffering` 并调高 `proxy_read_timeout 300s`，确保实时推送与长轮询不超时、不阻塞。

---

## Open API v1 接口速览

- **Base URL**：`http://<HOST>:18080/api/v1`（配置反代后为 `https://<DOMAIN>/api/v1`）
- **鉴权请求头**（二选一）：`X-API-Key: hm_live_...` 或 `Authorization: Bearer hm_live_...`
- **统一响应结构**：`{"code": 0, "message": "ok", "request_id": "...", "data": ...}`

### 接口清单（14 个开放端点）

| 分类 | 方法与路径 | 所需权限 | 说明 |
| :--- | :--- | :--- | :--- |
| **取号防重** | `POST /api/v1/emails/claim` | `emails:claim` | 按 `service` 原子领用未使用邮箱（支持 `lease` / `consume` / `peek`、`need_send`、`verify_before_claim`） |
| **取号防重** | `POST /api/v1/emails/{email}/mark-used` | `emails:claim` | 确认业务注册成功，永久标记 `(email, service)` 为 `used` 并释放租约锁 |
| **取号防重** | `POST /api/v1/emails/{email}/release` | `emails:claim` | 释放租约回池；传 `block_service: true` 时仅针对该服务永久拉黑 |
| **收件读取** | `GET /api/v1/emails/{email}/messages` | `emails:read` | 获取邮件列表，支持 `folder`、`limit`（最大 100）、`cursor` 分页、`fetch_all=true` 全量、`unread_only`、自动提码与链接 |
| **收件读取** | `POST /api/v1/emails/{email}/messages/wait` | `emails:read` | 长轮询智能等码（支持 `sender_contains`、`subject_contains`、`keywords`、`code_regex`、`require_code`） |
| **收件读取** | `GET /api/v1/emails/{email}/messages/{id}` | `emails:read` | 逐封读取完整 HTML/纯文本正文、抄送人、`internet_message_id`、附件元数据（`include_attachments=true`）与已读标记（`mark_as_read=true`） |
| **发件通道** | `POST /api/v1/emails/{email}/send` | `emails:send` | 指定邮箱通过 Graph `/me/sendMail` 发送邮件（支持抄送/密送与 Base64 附件） |
| **发件通道** | `POST /api/v1/emails/send` | `emails:send` | 按分组自动挑选有权限且未超频的邮箱发送邮件 |
| **测活维护** | `POST /api/v1/emails/{email}/check` | `emails:manage` | 单号测活与权限探测（`mode: token \| inbox \| send_probe`） |
| **测活维护** | `POST /api/v1/emails/{email}/refresh-token` | `emails:manage` | 单号强制刷新 OAuth2 令牌并持久化轮换后的 `refresh_token` |
| **批量导入** | `POST /api/v1/emails/import` | `emails:manage` | 通过文本或结构化数组批量导入邮箱至指定分组 |
| **元数据** | `GET /api/v1/groups` | 任意有效 Key | 查询可用分组列表与各组邮箱/可发件统计 |
| **元数据** | `GET /api/v1/services` | 任意有效 Key | 查询所有已启用的任务类型（`service`）及当前实时可用库存 |
| **元数据** | `GET /api/v1/pool/stats` | 任意有效 Key | 查询号池总库存及指定 `service` 的已用/租约/拉黑/剩余量 |

### 常见业务错误码

| `code` | HTTP 状态 | 说明 |
| :--- | :--- | :--- |
| `0` | `200` | 请求成功 |
| `40001` | `400` | 参数校验失败（含无效分页 `cursor`） |
| `40101` | `401` | API Key 缺失、无效或已禁用 |
| `40301` | `403` | API Key 缺少对应接口权限、分组越权或目标 `service` 已被禁用 |
| `40402` | `404` | 号池枯竭（指定分组 + 该 `service` 未使用条件 + 发件约束下无可用号） |
| `40801` | `408` | 智能等待取件超时（`timeout_sec` 内未收到匹配邮件） |
| `42201` | `422` | 邮箱凭证永久失效（如 `invalid_grant` / `AADSTS70000`，系统已标为 `error`） |
| `42202` | `422` | 邮箱无 `Mail.Send` 权限或出站被微软风控限制 |
| `42901` | `429` | 触发 API Key RPM 限流或单邮箱发件频率上限 |
| `50201` | `502` | 微软上游临时限流（429）或代理网络抖动（账号未被标死，可安全重试） |

### Python 完整调用示例

#### 场景一：领用邮箱 → 智能等码 → 确认消费 / 异常释放

```python
import requests

BASE = "http://127.0.0.1:18080/api/v1"
HEADERS = {"X-API-Key": "YOUR_API_KEY"}
SERVICE = "devin"  # 切换为 "cursor" 等其他任务类型可跨服务复用同一号池

# 1. 原子领用 1 个未使用过 devin 的健康邮箱
claim = requests.post(
    f"{BASE}/emails/claim",
    headers=HEADERS,
    json={"service": SERVICE, "group": "default", "mode": "lease"},
    timeout=30,
).json()["data"]
item = claim["items"][0]
email, lease_id = item["email"], item["lease_id"]

try:
    # 2. 业务站点触发发信后，服务端长轮询提取验证码
    res = requests.post(
        f"{BASE}/emails/{email}/messages/wait",
        headers=HEADERS,
        json={"folder": "all", "timeout_sec": 60, "require_code": True},
        timeout=70,
    ).json()["data"]
    print("收到验证码:", res["code"], "链接:", res.get("links"))

    # 3. 注册成功确认消费：此后 devin 绝不再重复提取此邮箱，其他服务仍可用
    requests.post(
        f"{BASE}/emails/{email}/mark-used",
        headers=HEADERS,
        json={"service": SERVICE, "lease_id": lease_id},
        timeout=15,
    )
except Exception as exc:
    # 4. 失败释放租约回池（若需针对该服务拉黑，可设 block_service=True）
    requests.post(
        f"{BASE}/emails/{email}/release",
        headers=HEADERS,
        json={"service": SERVICE, "lease_id": lease_id, "block_service": False, "reason": str(exc)},
        timeout=15,
    )
```

#### 场景二：游标分页获取全量邮件列表 → 逐封读取完整正文与附件

```python
import requests

BASE = "http://127.0.0.1:18080/api/v1"
HEADERS = {"X-API-Key": "YOUR_API_KEY"}
EMAIL = "alice@hotmail.com"

# 1. 游标分页获取邮箱内全部邮件 ID（若总数 <= 200 也可直接传 fetch_all=true 一步拉取）
all_ids = []
cursor = ""
while True:
    params = {
        "folder": "all",
        "limit": 50,
        "include_body": "false",
        "extract_code": "false",
        "extract_links": "false",
    }
    if cursor:
        params["cursor"] = cursor
    page = requests.get(f"{BASE}/emails/{EMAIL}/messages", headers=HEADERS, params=params, timeout=30).json()["data"]
    all_ids.extend(m["id"] for m in page["messages"])
    if not page.get("has_more") or not page.get("next_cursor"):
        break
    cursor = page["next_cursor"]

# 2. 逐封读取每封邮件详情（完整正文、抄送、附件元数据，并可选自动标为已读）
for msg_id in all_ids:
    detail = requests.get(
        f"{BASE}/emails/{EMAIL}/messages/{msg_id}",
        headers=HEADERS,
        params={"include_attachments": "true", "mark_as_read": "false"},
        timeout=30,
    ).json()["data"]
    print(f"[{detail['received_at']}] {detail['from']} | {detail['subject']}")
    print("  正文摘要:", (detail.get("body_text") or "")[:120], "验证码:", detail.get("extracted_codes"))
```

> 更多交互式调试与 `cURL / Python / Node.js / Go` 代码片段，可在登录后进入控制台的 **「API 密钥与调试」** 与 **「API 接口文档」** 页面直接使用。

---

## 常见问题 (FAQ)

- **刷新 Token 能否实现邮箱长期续期？**
  - **未过期的有效账号可以**：微软个人账号 `refresh_token` 采用 **90 天滚动不活跃过期机制**，每次刷新成功系统会自动持久化新 `refresh_token` 并重置 90 天窗口；结合后台定时保活即可持续续期。
  - **已报 `AADSTS70000: grant is expired` 或 `invalid_grant` 的账号无法续期**：代表该令牌已过期或授权被撤销，需重新交互式授权获取新令牌，或使用号池页「清理全部失效号」清理。
- **为什么无代理直连大批测活速度较慢？如果中途重启了怎么办？**
  - 直连微软时，为防止单 IP 触发 `429` 风控，系统全局按约 `650ms` 间隔错峰排队。只测活/续期时建议选择 **「轻量令牌 + Scope 快速筛查」** 或 **「批量令牌保活刷新」**（比深度收件箱测活快近一倍）；若挂入多个代理节点则可高并发提速。
  - 若任务因重启等原因变成「重启中断 (`interrupted`)」，已测完的账号进度均已实时写入数据库，新建任务时将范围选为 **「仅待测活 (`unchecked`)」** 即可自动断点续测剩余账号。
- **如何安全备份或迁移数据库？**
  - 由于数据库运行在 **SQLite WAL 模式**，直接只拷贝 `.db` 文件可能遗漏 `-wal` 中尚未 checkpoint 的数据。建议直接通过控制台「系统与 TOTP」页面一键下载快照，或在服务器上使用 Python `sqlite3.Connection.backup()` 生成一致性单文件备份后再迁移。
