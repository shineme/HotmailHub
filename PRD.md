# Hotmail Graph 令牌邮箱批量管理系统 — 产品需求文档 (PRD)

| 文档项 | 内容 |
| :--- | :--- |
| **产品名称** | Hotmail Graph 令牌邮箱批量管理系统（代号：`HotmailHub`） |
| **文档版本** | v1.3（完整定稿版 · 含 11 项 Awwwards 动效体系） |
| **产品形态** | Linux Web 服务版（Go 单二进制 + 内嵌 Awwwards 级 Web 控制台 + Open API，支持域名反代） |
| **认证与用户体系** | 单用户无密码认证（**Google Authenticator TOTP 动态验证码**；无会员系统 / 无注册 / 无传统密码） |
| **存储策略** | SQLite (WAL 模式) **明文存储**（便于直接排查与维护） |
| **技术参考基线** | `github.com/shineme/devin-magpie-reg`（重点继承并升级 `hotmail.go`、`pool.go`、`proxy.go` 与 Dock 物理手感） |
| **目标部署节点** | `<YOUR_SERVER_IP>`（默认服务端口 `18080`，后续配合域名反代开放访问） |

---

## 1. 产品背景与核心目标

### 1.1 背景说明
在自动化注册、批量收码与业务发件场景中，基于 **Microsoft OAuth2 (`refresh_token`) + Microsoft Graph API** 的 Hotmail/Outlook 邮箱号池具备免浏览器、接口稳定、易于并发调度的优势。

参考项目 `devin-magpie-reg` 已验证了一套成熟的 Hotmail Graph 协议处理逻辑（令牌刷新与轮换持久化、Graph 收件箱拉取与链接/验证码提取、永久/临时错误防误杀分类、直连 650ms 错峰节流及 SOCKS5/HTTP 动态住宅代理 SID 自动换线）。本项目在此之上重构为**独立运行的 Web 批量管理与 Open API 调度服务**，并打造具有 **Awwwards 获奖级视觉与微交互体验**的现代化控制台。

### 1.2 已确认的核心业务与产品原则
1. **单用户纯 TOTP 无密码认证**：彻底移除用户名与传统密码体系，仅使用 **Google Authenticator（RFC 6238 6 位动态验证码）** 登录 Web 控制台；外部脚本调用 Open API 独立使用多 API Key 鉴权。
2. **Web 服务化与反代友好**：部署于 Linux 服务器（`<YOUR_SERVER_IP>`），默认监听 `18080` 端口，内置 `systemd` 守护、健康检查与反代兼容（`X-Forwarded-*`、SSE 禁缓冲）。
3. **同服务防重复提取、跨服务可复用**：
   - 外部 API 获取邮箱时传入注册服务类型（如 `devin`、`cursor`、`openai` 等）。
   - 同一邮箱在某服务（如 `devin`）提取并**使用成功**后，后续 `devin` 再次调用**绝不重复提取**该邮箱；
   - 该邮箱仍可被其他服务（如 `cursor`）正常提取，`cursor` 使用成功后后续 `cursor` 亦不再重复提取，最大化邮箱资产复用率。
4. **号池发件权限双层自动检测**：测活/刷新时自动解析微软返回的实际 `scope` 识别 `Mail.Send` 权限（并兼容仅收件老号不误杀），同时提供可选**真实发件通道探针**识别微软风控发件受限账号。
5. **明文存储便于排查**：SQLite 数据库明文存储 `email`、`password`、`client_id`、`refresh_token`、`access_token`、`proxy_url` 等字段，方便直接排查与备份。
6. **Awwwards 获奖级前端体验**：深度定制液态玻璃美学与物理动效体系，标配 **5 大全局液态玻璃微交互**（液态玻璃滑动导航、聚光 3D 微倾卡片、Border Beam 边缘流光、原位点击展开、弹簧物理玻璃停靠栏）+ **6 大 Dashboard 空间动效**（数据唤醒、模块自由拖拽、卡片 3D 悬浮翻转、滑动高亮块、卡片空间展开 4 列面板、一键聚合 3D 堆叠）。

---

## 2. 单用户无密码认证设计（Google Authenticator / TOTP）

### 2.1 认证协议规范
- **标准**：RFC 6238 TOTP，算法 `HMAC-SHA1`，位数 `6` 位，周期 `30 秒`，校验容错窗口 `±1` 步（容忍客户端与服务器最多 ±30 秒时钟偏差）。
- **兼容客户端**：Google Authenticator、Microsoft Authenticator、1Password、Bitwarden、Authy 等所有标准 TOTP 验证器。

### 2.2 首次绑定流程（防公网抢绑）
由于服务部署在公网服务器（`<YOUR_SERVER_IP>:18080`），必须防止服务刚启动尚未绑定时被外部扫描器抢先绑定：
1. **生成一次性初始化引导码（Setup Token）**：
   - 首次启动检测到数据库未绑定 TOTP 时，服务端自动生成一次性随机 `SETUP_TOKEN`（例如 16 位字母数字），打印在服务启动日志并写入服务器本地 `/opt/hotmailhub/setup.token`（权限 `600`）。
2. **扫码绑定界面**：
   - 访问 Web 控制台自动进入 **TOTP 绑定引导页**，输入 `SETUP_TOKEN` 后展示：
     - 标准二维码（`otpauth://totp/HotmailHub:Admin?secret=XXXX&issuer=HotmailHub`）
     - 明文 Base32 Secret（支持一键复制手动录入验证器）
   - 管理员扫码后输入验证器当前显示的 **6 位动态验证码**提交确认。
3. **激活与应急恢复码**：
   - 校验通过后，将 TOTP Secret 持久化入库，立即销毁 `setup.token` 文件，关闭初始化入口。
   - 页面弹出 **8 组一次性应急恢复码（Recovery Codes）** 供管理员复制保存（每组使用一次即作废）。

### 2.3 日常无密码登录与安全防护
- **极简 6 位 OTP 登录页**：
  - 居中呈现带有 **Border Beam 边缘流光** 与 **聚光 3D 磨砂玻璃** 质感的认证卡片，无需输入用户名或密码。
  - **6 格分段数字输入框**：自动聚焦、输入自动跳格、支持粘贴 6 位完整数字自动触发验证、支持 Backspace 逐格回退；校验失败触发轻柔水平晃动微动效。
  - 底部提供“使用应急恢复码登录”切换入口。
- **防重放与防爆破机制**：
  - **单次防重放（Replay Protection）**：记录最近一次校验通过的 TOTP 时间步编号（`last_used_step`），同一 30 秒周期内的同一个 6 位码不可被二次提交。
  - **频率限制（Rate Limit）**：同一来源 IP 连续失败 5 次锁定 5 分钟（支持识别反代 `X-Forwarded-For` 真实 IP）。
- **会话管理**：
  - 登录成功后签发签名 Cookie（`HttpOnly`、`SameSite=Lax`，HTTPS 下自动启用 `Secure`），支持选择保持登录状态（默认 **7 天**，可在系统设置调整至 30 天）。
  - 支持一键登出、吊销全部活跃会话，以及在已登录后台重新生成/轮换 TOTP 密钥（需验证当前 6 位码）。
- **服务器紧急重置（防丢手机锁死）**：
  - 提供 CLI 命令 `/opt/hotmailhub/hotmailhub --reset-totp`，执行后清空绑定状态并重新生成一次性 `setup.token`，重启即可重新绑定。

---

## 3. 系统架构与服务器部署规划

### 3.1 系统整体架构

```mermaid
flowchart LR
    Caller["外部自动化脚本<br/>(Devin / Cursor / 其他业务)"]
    Admin["管理员浏览器<br/>(Google Authenticator 认证)"]
    ProxyWeb["域名反向代理 (后期配置)<br/>(Nginx / Caddy HTTPS)"]

    subgraph Server["Linux VPS <YOUR_SERVER_IP> :18080 (Go 单二进制 + systemd)"]
        Auth["认证层<br/>(TOTP 无密码会话 / Open API Key)"]
        WebUI["内嵌 Awwwards 级 Web 控制台<br/>(Vue 3 / React + 物理动效 + SSE)"]
        API["Open API 网关<br/>(/api/v1/*)"]
        PoolSvc["号池与服务防重引擎<br/>(事务原子领用 / 租约回收 / 导入导出)"]
        TaskSvc["异步任务与定时调度<br/>(批量测活 / 发件权限检测 / 定时保活)"]
        GraphSvc["Microsoft Graph 引擎<br/>(Token 缓存互斥轮换 / 收件 / 发件 / Scope 探测)"]
        ProxySvc["代理与防限流传输层<br/>(650ms 错峰 / 429 退避 / SOCKS5-HTTP SID 轮换)"]
        DB[("SQLite WAL 明文库<br/>./data/hotmailhub.db")]
    end

    MSAuth["Microsoft OAuth2<br/>(login.microsoftonline.com)"]
    MSGraph["Microsoft Graph v1.0<br/>(graph.microsoft.com)"]
    ProxyNet["出口链路<br/>(直连 / 代理池)"]

    Admin -->|"直连 :18080 或域名反代"| ProxyWeb --> Auth --> WebUI
    Caller -->|"API Key 调用 /api/v1/*"| ProxyWeb --> Auth --> API

    WebUI --> PoolSvc
    WebUI --> TaskSvc
    API --> PoolSvc
    API --> GraphSvc

    PoolSvc --> DB
    TaskSvc --> PoolSvc
    TaskSvc --> GraphSvc
    GraphSvc --> ProxySvc
    ProxySvc --> ProxyNet
    ProxyNet --> MSAuth
    ProxyNet --> MSGraph
```

### 3.2 技术栈选型
- **后端**：**Go 1.23+** + Gin + `modernc.org/sqlite`（纯 Go 零 CGO，单二进制交叉编译 Linux `amd64`）+ `golang.org/x/net/proxy` + 标准 TOTP/QR 库。
- **数据库**：**SQLite 3（WAL 模式 + `busy_timeout=5000` + `foreign_keys=ON`）**，明文存储在 `/opt/hotmailhub/data/hotmailhub.db`。
- **前端**：**React 18 / Vue 3 + TypeScript + Vite + Tailwind CSS + Framer Motion（或自研弹簧物理引擎）**，构建产物通过 Go `//go:embed` 内嵌为单二进制发布。

### 3.3 服务器部署与反代规划（`<YOUR_SERVER_IP>`）
- **部署目录**：`/opt/hotmailhub/`（二进制、`.env`、`data/hotmailhub.db`、`logs/`）。
- **服务端口**：默认监听 **`18080`**（`LISTEN_ADDR=0.0.0.0:18080`），同时提供免鉴权探活 `GET /healthz`。
- **进程守护**：`systemd` 服务 `hotmailhub.service` 开机自启与崩溃自动拉起。
- **后期域名反向代理规范**：
  - Nginx/Caddy 反代到 `http://127.0.0.1:18080`，配置反代完成后可将 `LISTEN_ADDR` 收敛为 `127.0.0.1:18080` 并关闭公网 18080 端口。
  - 针对 SSE 实时测活流（`/api/admin/tasks/*/stream`）与长轮询取件接口（`/api/v1/emails/*/messages/wait`），反代需设置 `proxy_buffering off;` 与 `proxy_read_timeout 300s;`。
  - 部署阶段使用的 SSH 凭据绝不写入源码仓库、PRD 或日志。

---

## 4. 核心领域模型与跨服务防重设计

### 4.1 数据库 ER 关系（明文存储）

```mermaid
erDiagram
    GROUPS ||--o{ ACCOUNTS : "contains"
    PROXIES ||--o{ GROUPS : "default_proxy"
    PROXIES ||--o{ ACCOUNTS : "override_proxy"
    ACCOUNTS ||--o{ ACCOUNT_SERVICE_USAGES : "service_usage"
    ACCOUNTS ||--o{ MAIL_LOGS : "mail_history"
    API_KEYS ||--o{ AUDIT_LOGS : "invokes"

    GROUPS {
        int id PK
        string name UK
        string description
        string color
        int default_proxy_id FK
        string proxy_mode
        int default_lease_sec
        bool auto_keepalive
        int keepalive_interval_days
        datetime created_at
    }

    ACCOUNTS {
        string id PK
        string email UK
        string password
        string client_id
        string refresh_token
        string access_token
        datetime access_token_expires_at
        string granted_scopes
        bool can_read
        bool can_send
        string send_verify_status
        string last_send_error
        int group_id FK
        string status
        string active_lease_id
        string active_service
        datetime active_lease_expires_at
        string error_type
        string last_error
        int consecutive_failures
        datetime last_checked_at
        datetime last_refreshed_at
        datetime last_used_at
        datetime imported_at
        string notes
    }

    ACCOUNT_SERVICE_USAGES {
        int id PK
        string account_id FK
        string service
        string status
        string lease_id
        datetime lease_expires_at
        string used_by
        string meta_json
        datetime created_at
        datetime updated_at
    }

    PROXIES {
        int id PK
        string name
        string protocol
        string raw_url
        bool rotate_session
        bool enabled
        string last_exit_ip
        int last_latency_ms
        string status
        datetime last_tested_at
    }

    TASKS {
        string id PK
        string type
        string status
        string params_json
        int total
        int processed
        int success_count
        int fail_count
        int skipped_count
        datetime started_at
        datetime finished_at
    }

    API_KEYS {
        int id PK
        string name
        string key_prefix
        string key_value
        string allowed_group_ids_json
        string allowed_services_json
        string permissions_json
        int rate_limit_rpm
        bool enabled
        datetime last_used_at
        datetime created_at
    }

    AUTH_CONFIG {
        int id PK
        string totp_secret
        bool totp_enabled
        int last_used_step
        string recovery_codes_json
        int session_ttl_hours
        datetime bound_at
    }

    MAIL_LOGS {
        int id PK
        string account_id FK
        string direction
        string recipient
        string subject
        string status
        string error_msg
        datetime created_at
    }

    AUDIT_LOGS {
        int id PK
        string actor_type
        string actor_id
        string action
        string target
        int http_status
        string detail
        datetime created_at
    }
```

### 4.2 双层状态机：全局健康状态 + 按服务防重记录
- **邮箱全局健康状态（`accounts.status`）**：`unchecked`（待测活）、`available`（可用）、`error`（微软永久错误，全局停用）、`disabled`（手动停用）。
- **并发占用锁**：`accounts.active_lease_id` + `active_lease_expires_at`，同一时间一个邮箱只允许被 1 个服务持有活跃租约，防止多任务同时收验证码冲突；租约完成或超时（默认 300s）自动释放。
- **服务级使用表（`account_service_usages`，联合唯一索引 `UNIQUE(account_id, service)`）**：
  - `service` 统一规范化为小写（如 `devin`、`cursor`、`claude`）。
  - **同服务防重**：当 `devin` 领用并 `mark-used` 成功后，`(account_id, "devin")` 标记为 `used`，后续 `devin` 调用 `claim` **绝不再重复提取**；当 `cursor` 调用 `claim` 时可正常提取，待 `cursor` 成功后 `cursor` 亦不再重复提取。
  - **单服务隔离拉黑**：若 `release` 时传入 `block_service: true`，仅将 `(account_id, service)` 置为 `blocked`，不影响其他服务提取。

```mermaid
stateDiagram-v2
    [*] --> reserved: claim(service="devin") 原子抢占
    reserved --> used: mark-used 确认成功 (后续 devin 永不重复提取)
    reserved --> blocked: release(block_service=true) 单服务拉黑
    reserved --> [*]: release(正常释放) / 租约超时回收 (devin 可再提取)
    used --> [*]: 管理员手动清除该服务记录
    blocked --> [*]: 管理员手动解除该服务拉黑
```

---

## 5. Awwwards 获奖级视觉与交互设计规范

### 5.1 整体视觉美学（Obsidian Liquid Glass）
- **视觉基调**：深黑曜石暗色画布（`#05060a` 底层 + 极克制的深海蓝/冷紫环境光晕漫反射），搭配多层半透明磨砂液态玻璃表面（`backdrop-filter: blur(20px) saturate(160%)`）、`1px` 极细高光折射描边（`rgba(255,255,255,0.08)`）与精准的高对比度排版层级（Inter / Plus Jakarta Sans + JetBrains Mono 等宽数据字体，所有数字开启 `tabular-nums` 防止跳动）。
- **双导航协同布局**：
  - **左侧液态玻璃侧边栏**：展示完整业务模块（总览、邮箱号池、分组管理、测活与发件检测、令牌保活、代理管理、API 密钥与调试、系统设置），提供液态水滴滑动选中动效；支持折叠收起以获得更宽的表格视野。
  - **底部居中悬浮玻璃停靠栏（Spring Dock）**：全局常驻快捷操作坞，纯图标呈现高频页面切换与一键快捷动作（总览、号池、导入、测活、发件测试、API 调试、安全锁屏），支持键盘 `1`–`7` 快捷键切换。

### 5.2 五大全局核心微交互标准（强制交付）

#### 交互 A：液态玻璃选中效果（Liquid Glass Menu Pill）
- **视觉表现**：左侧菜单栏当前选中项以半透明液态玻璃胶囊作底（含顶部微弱镜面高光与柔和内阴影）。
- **物理动效**：
  - 切换菜单项时，玻璃胶囊不是生硬淡入淡出，而是从旧位置沿垂直移动方向**动态拉长拉伸**（前缘加速奔向目标项、后缘延迟跟随），在移动中途形成如水滴流动般的**液态拉伸连接**；
  - 抵达目标项后，后缘快速收拢并产生轻微弹簧过冲回弹（Spring Overshoot & Settle），同时文字图标平滑提亮。
- **技术实现建议**：采用独立绝对定位的滑块层 + 双关键帧/弹簧驱动（`top` 与 `height` 差异化阻尼曲线，或 SVG `feGaussianBlur` + `feColorMatrix` Gooey 融合滤镜），确保 60fps 零卡顿。

#### 交互 B：聚光 + 3D 微倾卡片（Spotlight & 3D Tilt Glass Card）
- **视觉表现**：仪表盘指标卡、分组卡、测活模式卡、API 统计卡及 TOTP 登录卡均采用磨砂玻璃材质。
- **交互动效**：
  - **内部径向聚光**：鼠标在卡片上移动时，实时追踪光标相对坐标（`--mouse-x`, `--mouse-y`），在卡片内部呈现一团柔和的径向光斑随光标游走；
  - **边缘局部提亮**：通过双层 Border Mask（仅在 `1px` 边框区域显露更大半径的径向光斑），使靠近光标位置的卡片边框呈现精致的局部金属/玻璃反光提亮；
  - **轻柔 3D 倾斜**：根据光标偏离卡片中心的归一化坐标计算 `rotateX` / `rotateY`，严格限制最大倾角 **≤ 4°**（带 `perspective(1000px)`），鼠标移出卡片后通过缓动曲线平滑复原至 `0°`。

#### 交互 C：边缘流光（Border Beam）
- **视觉表现**：一道高质感流光沿着卡片 `1px` 圆角边框持续绕圈流动，优雅突出视觉焦点。
- **应用场景**：
  - **TOTP 无密码登录核心卡**（默认优雅慢速流光，校验中提速，通过瞬间泛绿光）；
  - **仪表盘号池健康主卡 / 正在运行的批量测活与保活任务卡**（任务运行期间流光开启并随状态切换主题色：运行中冷蓝/青光、完成翡翠绿、异常琥珀橙）；
  - **快捷创建/推荐模式卡**（如推荐的“深度收件箱 + 发件权限检测”模式卡）。
- **技术实现**：CSS `@property --beam-angle` + `conic-gradient` 边框遮罩动画（或沿圆角矩形路径运动的 `offset-path` 光束），纯 GPU 合成零重绘开销。

#### 交互 D：点击展开放大（In-Place FLIP Morph Expansion）
- **视觉表现**：告别生硬居中的传统 Modal 弹窗！
- **交互动效**：
  - 点击触发元素（如“批量导入”按钮、邮箱行的“查看收件箱”/“在线发件”按钮、分组详情卡、“新建 API Key”按钮、单号“服务使用记录”标签）时，通过 **FLIP（First-Last-Invert-Play）或共享元素变形技术**：
    - 详情面板直接从被点击按钮/卡片的**真实屏幕坐标与尺寸**出发，平滑变形、放大并展开为磨砂玻璃详情视图（伴随背景柔和虚化暗场）；
    - 点击关闭按钮、点击遮罩或按 `Esc` 时，详情视图**严格沿原路径收缩变形回原触发按钮的位置**并无缝融合。

#### 交互 E：玻璃停靠栏（Spring-Physics Floating Glass Dock）
- **视觉表现**：底部居中悬浮的液态磨砂玻璃圆角胶囊 Dock，仅放置精致线性/玻璃质感图标（带活跃项底部发光圆点）。
- **物理动效**：
  - 内置弹簧物理引擎（参考并精调 `STIFFNESS = 300`, `DAMPING = 25`）；
  - 鼠标在 Dock 上扫过时，实时根据光标水平距离（高斯/余弦衰减函数）计算每个图标的目标缩放比例与容器宽度：当前悬停图标平滑放大（最高 `1.5x`），左右相邻 1–2 个图标按距离梯度联动放大并向两侧自然弹性推开；
  - 当前悬停图标正上方平滑浮现弹性磨砂玻璃提示标签（Tooltip），鼠标移出后所有图标带微弱弹簧惯性优雅复位。

---

### 5.3 六大 Dashboard 专属高阶动效标准（01–06，强制交付）

#### 01 数据唤醒（Data Awakening）
- **触发时机**：进入 Dashboard 或手动刷新统计数据时触发一次。
- **动效表现**：
  - **数字滚动递增**：所有核心 KPI 指标（总邮箱数、可用数/可用率、可发件数、今日 API 取号/取件/发件数等）从 `0` 平滑递增至目标数值，采用 **Ease-Out** 缓动曲线（`cubic-bezier(0.16, 1, 0.3, 1)`，时长约 `800–1200ms`），并强制启用 `font-variant-numeric: tabular-nums` 防止数字位宽跳动；
  - **趋势线逐步绘制**：SVG 折线/面积趋势图（如近 24 小时/7 日 API 调用与测活健康曲线）通过 `stroke-dasharray` / `stroke-dashoffset` 从左向右平滑绘制出路径，渐变填充随后淡入；
  - **错峰入场与稳态保持**：各指标卡与图表按 `50–80ms` Stagger 节奏依次浮现（轻微 `translateY(12px) -> 0` + `opacity`），动画完成后严格保持静止稳定，后台静默轮询刷新时仅对变化数值做微幅增量过渡，绝不重复触发全局闪烁。

#### 02 模块自由拖拽（Free Module Drag）
- **适用范围**：Dashboard 核心可排布模块网格（总览健康卡、发件能力卡、服务库存卡、今日任务卡、API 趋势图卡、代理与保活状态卡等）。
- **动效表现**：
  - **按住悬浮**：按住卡片（移动阈值 `> 6px` 或拖拽手柄）时，被拖卡片立即悬浮抬升（`scale(1.03)` + 增强多层动态阴影 + 提升 `z-index`）并丝滑跟随光标；
  - **自动让位重排**：拖动经过其他模块位置时，其余模块通过 FLIP / 弹簧布局动画实时自动让位、平滑滑动重排，**原生支持跨行跨列自由拖动**；
  - **弹性吸附与持久化**：松开鼠标后，卡片以弹簧物理曲线吸附落入目标网格槽位，布局顺序自动持久化至 `localStorage`（顶部工具栏提供“重置默认布局”按钮）。

#### 03 卡片 3D 悬浮翻转（3D Card Hover & Flip）
- **适用范围**：Dashboard 核心指标与状态卡片（具备“核心概览 + 详细图表”双面价值）。
- **动效表现**：
  - **悬停 3D 微倾与上浮**：鼠标悬停卡片时整体轻柔上浮（`translateY(-4px)`），结合聚光光斑、动态偏移投影与 `≤ 4°` 的 3D 倾斜；
  - **点击 Y 轴 180° 弹性翻转**：点击卡片（或卡片翻转角标）后，在 `perspective(1200px)` 与 `transform-style: preserve-3d` 空间下沿 Y 轴平滑翻转 `180°`（带细腻弹性缓动与翻转中段透视阴影变化）：
    - **正面**：高对比度核心指标数字、状态比例条与精简趋势徽章；
    - **背面**：该指标对应的详细交互图表/拆解明细（例如：号池健康卡背面展示各分组健康率横向对比图；发件能力卡背面展示 `scope_ok` / `verified` / `no_scope` / `send_blocked` 细项环形图；API 调用卡背面展示按 `devin` / `cursor` 等服务拆分的调用分布图）。
  - 再次点击平滑翻回正面。

#### 04 滑动高亮块（Sliding Highlight）
- **适用范围**：Dashboard 时间维度切换（今日 / 近 7 天 / 近 30 天）、号池状态分段筛选栏、收件箱文件夹切换（全部 / 收件箱 / 垃圾箱）、测活模式分段选项卡及所有次级水平菜单。
- **动效表现**：
  - 当前选中项底部呈现一块精致的圆角高亮底块（半透明发光玻璃片）；
  - 切换选项时，高亮块通过测量目标元素 `offsetLeft / offsetTop / offsetWidth / offsetHeight`，从旧位置平滑滑向新位置，**宽高随目标项文字长度自适应弹性缩放**，抵达时带轻盈弹簧回弹。

#### 05 卡片空间展开（Spatial Card Expansion）
- **适用范围**：Dashboard 专设的 **「今日任务面板（Today's Tasks & Jobs）」** 卡片（汇总今日测活、发件权限检测、令牌保活、批量导入及各服务实时调度任务卡片）。
- **动效表现**：
  - **原位空间扩展**：点击「今日任务」卡片时，卡片从其在网格中的真实原位平滑扩张为完整的宽屏任务面板；
  - **横向 4 列自动折行网格**：展开后的面板内部，子任务卡片严格采用 **4 列横向排列（`grid-template-columns: repeat(4, minmax(0, 1fr))`，一行固定展示 4 个，超过 4 个自动优雅折行）**；
  - **环境联动与逐层呈现**：展开瞬间，周围其余 Dashboard 模块同步向四周轻柔退让/缩小微距、背景平滑淡化与高斯虚化，展开面板内部按“顶部标题与筛选 → 统计摘要 → 4 列任务子卡 Stagger 逐一浮现”的层次展现；
  - **原路收回**：点击关闭按钮、点击退让背景或按 `Esc` 时，内部元素逆序柔和收拢，面板严格沿原路径收缩回网格原位，周围模块同步回弹复原，保持极致空间连续性。

#### 06 一键聚合（One-Click Aggregation）
- **适用范围**：Dashboard 顶部控制栏提供 **「一键聚合 / 散开」** 快捷按钮（支持快捷键 `G`）。
- **动效表现**：
  - **3D 中心堆叠聚拢**：点击「一键聚合」时，若当前存在展开/翻转卡片则先平滑复位，随后通过 **FLIP 布局计算 + 3D 空间变换**，Dashboard 上所有模块卡片同时向画布正中心平滑移动、按层级递减缩放（`scale`）、并附带细微错落偏转角与 Z 轴纵深（`translate3d` + `rotateZ` + `rotateX`），形成极具视觉冲击力的 **3D 悬浮卡片牌组**（堆叠中心可悬停微展扇形预览并显示全池核心摘要）；
  - **四周弹性散开复原**：再次点击「一键聚合」按钮（或直接点击中心 3D 堆叠牌组）时，所有卡片按距离中心顺序带轻快弹簧物理曲线向四周散开，精准归位至聚合前的网格布局（完整保留用户通过“02 模块自由拖拽”自定义后的排序）。

---

### 5.4 多动效手势防冲突与性能工程规范
1. **交互手势清晰解耦（杜绝误触）**：
   - **拖拽 vs 点击翻转/展开**：指针按下后位移 `≤ 6px` 且释放判定为“点击”；位移 `> 6px` 自动进入“02 模块自由拖拽”状态并取消本次点击翻转/展开。
   - **翻转 vs 空间展开**：「今日任务」主卡默认点击触发 **05 卡片空间展开**；其余 KPI 卡片默认点击触发 **03 卡片 3D 翻转**（卡片右上角同时保留清晰微图标提示“翻转/展开/拖拽”）；翻转至背面时，悬停 3D 微倾基于 `rotateY(180deg)` 叠加，绝不出现视角反转跳变。
   - **一键聚合状态保护**：处于 **06 聚合堆叠态** 时自动暂停拖拽与单卡翻转，点击中心牌组即可一键弹开恢复交互。
2. **性能与无障碍约束**：
   - 全部 11 项动效均基于 `transform`、`opacity`、CSS Variables 与 `requestAnimationFrame` 实现，保证桌面浏览器稳定 **60fps+**；
   - 严格尊重系统 `prefers-reduced-motion: reduce` 设置，自动降级为柔和透明过渡。

---

## 6. 核心协议引擎与发件权限检测（继承升级 `devin-magpie-reg`）

### 6.1 OAuth2 令牌缓存与单邮箱互斥轮换
- Token 端点：`https://login.microsoftonline.com/consumers/oauth2/v2.0/token`
- Graph API：`https://graph.microsoft.com/v1.0`
- 缓存 `access_token`（安全有效期 `expires_in - 300s`），降低微软登录接口请求频次。
- **单邮箱级互斥锁（Singleflight + Mutex）**：防止并发刷新导致微软轮换返回的新 `refresh_token` 被旧请求覆盖；返回新 `refresh_token` 时立即原子写入 SQLite。
- Graph 返回 `HTTP 401` 时自动丢弃缓存强制刷新一次并重试。

### 6.2 号池发件权限双层自动检测
1. **第一层：OAuth2 Scope 精准探测（测活/刷新默认自动执行，零发信副作用）**
   - 刷新时优先请求 `https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send offline_access`。
   - 解析响应体中的 **`scope`** 字段并明文存入 `granted_scopes`：
     - 含 `Mail.Send` → `can_send = true`，若未实测则 `send_verify_status = 'scope_ok'`；
     - 不含 `Mail.Send` → `can_send = false`，`send_verify_status = 'no_scope'`。
   - 若请求带 `Mail.Send` 触发 `invalid_scope` / `consent_required` / `AADSTS65001`，**自动降级**为 `https://graph.microsoft.com/Mail.ReadWrite offline_access` 重试：降级成功仍标 `available` 且 `can_send = false`，绝不误杀收件老号。
2. **第二层：真实发件通道实测（按需单号/批量执行）**
   - 对 `can_send = true` 的账号调用 `POST /v1.0/me/sendMail` 向**自身邮箱（自发自收）**或管理员指定测试收件箱发送极简探针邮件（可选 `saveToSentItems: false`）：
     - 返回 `202 Accepted` → `send_verify_status = 'verified'`；
     - 返回 `403 ErrorAccessDenied` / `ErrorSendAsDenied` / 微软发信风控 → `send_verify_status = 'send_blocked'`（保留收件能力，API `need_send=true` 自动排除）。

### 6.3 防误杀错误分类与代理抗限流层
- **永久 vs 临时错误精准分类**：`429`、`502/503/504`、`EOF`、`timeout`、代理断连、明文 HTTP 403 劫持均判为临时错误（绝不标死账号）；`invalid_grant`、`interaction_required`、`invalid_client`、`AADSTS70000/50076` 判为永久错误并标记 `error`。
- **直连错峰发包器**：针对 `login.microsoftonline.com` 与 `graph.microsoft.com` 默认 `650ms + 0~250ms` 随机抖动 + `Retry-After` 解析 + 指数退避重试（最多 4 次）。
- **多代理池与动态住宅代理换线**：支持 `socks5`/`socks5h`/`http`/`https` 及 `host:port:user:pass` 简写，内置 `-sid-`/`_session_` 与 `zooproxy` 规范化换线重试（最多 8 次），支持全局直连、全局代理池、按分组代理及“遇 429 自动故障转移走代理”。

### 6.4 收件智能提取与发件能力
- **收件**：支持 `all`（收件箱+垃圾箱，防验证码进垃圾箱漏收）、`inbox`、`junkemail`；自动反转义 HTML 实体、去重提取链接、正则提取验证码（支持调用方自定义正则）；支持服务端长轮询等待新邮件（`since` 带 `-3 分钟` 容错）。
- **发件**：支持 Text/HTML、`to`/`cc`/`bcc`、Base64 小附件（<= 3MB）、`saveToSentItems`、单号小时/日发件频控及发件审计日志。

---

## 7. Web 管理控制台业务功能模块

1. **总览仪表盘（Dashboard）**：号池健康比例条、**发件权限分布统计卡（`scope_ok` / `verified` / `no_scope` / `send_blocked`）**、**按服务剩余可提取库存矩阵（如 `devin` / `cursor` 各自剩余可用量）**、活跃任务实时流光卡与今日 API 统计。
2. **邮箱分组管理（Groups）**：分组 CRUD、分组代理与保活策略、按组查看各服务剩余库存、分组一键测活/刷新/导出。
3. **批量导入与导出（Import & Export）**：兼容四段式（`email----password----clientId----refreshToken`）、三段式、Tab/CSV、`devin-magpie-reg` `pool.json`（自动迁移 `platforms` 到 `account_service_usages`）；支持冲突策略、指定分组、导入后自动触发测活与发件权限检测；支持按组/状态/发件权限/某服务未用筛选明文导出。
4. **邮箱号池与精细运维（Pool Management）**：多维筛选（分组、健康状态、发件权限状态、**按服务未用/已用筛选**、关键词）、单号测活/刷新/实测发件、原位展开的**内置收件箱查看器**与**在线发件测试器**、单号服务使用记录管理（支持清除某服务记录以允许复取）、批量运维工具（批量改组、清理失效号、一键释放活跃租约锁）。
5. **邮箱测活（测货）与发件权限检测中心**：支持三种模式（① 轻量令牌+发件 Scope 测活、② 深度收件箱+发件 Scope 探活、③ 真实发件通道实测）；可调并发 1–32、SSE 实时进度与日志、随时安全中止。
6. **令牌刷新与定时自动保活中心**：手动批量刷新 + 定时自动扫描休眠超 N 天（默认 30 天）的健康账号低并发错峰续期，防微软 90 天不活跃失效。
7. **代理管理与测速**：多代理配置、出口 IP/延迟/微软连通性测试、直连节流与重试参数调节。
8. **API 密钥与在线调试台**：多 API Key 权限与分组/服务隔离管理、明文查看与复制、内置交互式调试面板与 cURL / Python / Go 示例。
9. **安全与系统设置**：Google Authenticator 状态管理（轮换绑定、查看/重置应急恢复码、会话有效期与全端登出）、默认租约与发件频控配置、一键下载 SQLite 明文数据库快照备份。

---

## 8. 对外 Open API 详细规范 (`/api/v1`)

### 8.1 通用约定与错误码
- **Base URL**：`http://<YOUR_SERVER_IP>:18080/api/v1`（反代后为 `https://<你的域名>/api/v1`）
- **鉴权**：`Authorization: Bearer <API_KEY>` 或 `X-API-Key: <API_KEY>`
- **统一响应**：`{"code": 0, "message": "ok", "request_id": "...", "data": {}}`
- **关键错误码**：`40001` 参数错误、`40101` Key 无效、`40301` 权限/分组/服务越界、`40401` 资源不存在、`40402` 号池枯竭（当前条件+该服务无未用可用号）、`40801` 等件超时、`40901` 租约冲突、`42201` 令牌永久失效、`42202` 无发件权限或发件受限、`42901` 频控触发、`50201` 微软上游临时限流/代理抖动（可重试）。

### 8.2 核心接口清单

| 接口 | 方法与路径 | 核心能力说明 |
| :--- | :--- | :--- |
| **获取/领用邮箱** | `POST /api/v1/emails/claim` | 必填 `service`（如 `devin`/`cursor`），支持 `group`、`count`、`mode`（`lease`/`consume`/`peek`）、`lease_seconds`、`need_send`、`require_send_verified`、`verify_before_claim`、`include_credentials`。事务原子防超发，**同 `service` 已用/占用/拉黑绝不重复提取**。 |
| **确认使用成功** | `POST /api/v1/emails/{email}/mark-used` | 传入 `service`、`lease_id`、`used_by`、`meta`，永久标记该 `service` 已用并解锁邮箱供其他服务复用。 |
| **释放/单服务拉黑** | `POST /api/v1/emails/{email}/release` | 传入 `service`、`lease_id`、`block_service`、`reason`；正常释放后该服务可再提取，拉黑则仅排除该服务。 |
| **获取邮件列表（取件）** | `GET /api/v1/emails/{email}/messages` | 支持 `folder`（`all`/`inbox`/`junkemail`）、`limit`、`since`、`sender`、`keyword`、`include_body`、`extract_code`、`code_regex`、`extract_links`。 |
| **智能等待取件** | `POST /api/v1/emails/{email}/messages/wait` | 长轮询等待符合发件人/主题/关键词/正则的新邮件到达，支持 `since` 与时钟偏移容错，命中即返回提取好的 `code` 与 `links`。 |
| **单封邮件详情** | `GET /api/v1/emails/{email}/messages/{id}` | 获取单封邮件完整 HTML/文本正文及附件元信息。 |
| **指定邮箱发件** | `POST /api/v1/emails/{email}/send` | 支持 `to`/`cc`/`bcc`、`subject`、`content_type`（`text`/`html`）、`content`、`save_to_sent`、`attachments`（Base64 <= 3MB）。 |
| **按组自动选号发件** | `POST /api/v1/emails/send` | 传入 `group`（可选 `require_send_verified`），自动选取有发件权限与发件余量的邮箱发送。 |
| **单号测活/权限检测** | `POST /api/v1/emails/{email}/check` | 支持 `mode: token | inbox | send_probe`，实时探测连通性与发件权限。 |
| **单号强制刷新令牌** | `POST /api/v1/emails/{email}/refresh-token` | 强制刷新 OAuth2 令牌并持久化新 `refresh_token`。 |
| **API 批量导入** | `POST /api/v1/emails/import` | 支持多行文本/JSON 批量入库指定分组。 |
| **分组与服务库存统计** | `GET /api/v1/groups` & `GET /api/v1/pool/stats?service=devin` | 返回号池总览、发件权限统计与指定 `service` 剩余可提取库存。 |

---

## 9. 开发与上线交付里程碑

| 阶段 | 交付重点 | 验收标准 |
| :--- | :--- | :--- |
| **Phase 1：后端引擎与无密码认证** | Go 项目初始化、SQLite 明文 Schema、**Google Authenticator (TOTP) 绑定/登录/防重放/应急码/CLI 重置**、Graph 协议引擎（缓存/互斥轮换/双层发件权限检测/收发件）、代理与 650ms 防 429 传输层 | 单元测试通过；TOTP 扫码绑定与登录闭环；真实账号测活与发件权限探测准确 |
| **Phase 2：Open API 全套接口** | `claim`（按 `service` 排重 + 跨服务复用）、`mark-used`、`release`、`messages`、`messages/wait`、`send`、`check`、`refresh-token`、`import`、`stats` 与后台租约回收/定时保活协程 | 并发压测同 `service` 零重复领用，跨 `service` 正常复用，接口全链路验证通过 |
| **Phase 3：Awwwards 级 Web 控制台** | 完整实现 **Obsidian Liquid Glass** 设计系统、**5 大全局微交互**（液态玻璃菜单、聚光 3D 微倾、Border Beam 流光、原位 FLIP 展开、弹簧玻璃 Dock）+ **6 大 Dashboard 动效**（01 数据唤醒、02 自由拖拽重排、03 3D 悬浮翻转、04 滑动高亮块、05 卡片空间展开 4 列面板、06 一键聚合 3D 堆叠）+ 全部业务页面，Go `embed` 内嵌打包 | 桌面浏览器 60fps 丝滑体验，11 项动效与手势防冲突全部达标，全业务流程闭环 |
| **Phase 4：生产部署与验收交付** | 交叉编译 Linux `amd64` 二进制部署至 `<YOUR_SERVER_IP>:18080`，配置 `systemd` 常驻与防火墙，交付访问地址、首次 TOTP `SETUP_TOKEN` 与 Nginx/Caddy 反代配置模板 | `http://<YOUR_SERVER_IP>:18080` 可直接扫码完成 Google Authenticator 绑定并使用 |
