export interface ApiParamSpec {
  name: string;
  in: 'Path' | 'Query' | 'Body';
  type: string;
  required: boolean;
  defaultVal?: string;
  desc: string;
}

export interface ApiEndpointSpec {
  id: string;
  category: 'claim' | 'read' | 'send' | 'manage';
  method: 'GET' | 'POST';
  path: string;
  title: string;
  permission: string;
  summary: string;
  params: ApiParamSpec[];
  samplePathParams?: Record<string, string>;
  sampleQuery?: string;
  requestBody?: unknown;
  responseBody: unknown;
}

export const ERROR_CODES = [
  { code: 0, http: 200, desc: '请求成功' },
  { code: 40001, http: 400, desc: '参数校验失败（如缺少 service、邮箱或 JSON 格式错误）' },
  { code: 40101, http: 401, desc: 'API Key 缺失、无效或已禁用' },
  { code: 40301, http: 403, desc: 'API Key 缺少对应接口权限，或无权访问目标分组 / service' },
  { code: 40401, http: 404, desc: '指定的邮箱、分组或资源不存在' },
  { code: 40402, http: 404, desc: '号池枯竭（当前分组 + 该 service 未用 + 发件条件约束下无可用邮箱）' },
  { code: 40801, http: 408, desc: '智能等待取件超时（在 timeout_sec 内未收到匹配邮件）' },
  { code: 40901, http: 409, desc: '租约冲突或 lease_id 已过期 / 不匹配' },
  { code: 42201, http: 422, desc: '邮箱令牌永久失效（invalid_grant 等，系统已自动标记为 error）' },
  { code: 42202, http: 422, desc: '邮箱无发件权限（no_scope）或发件受微软风控拦截（send_blocked）' },
  { code: 42901, http: 429, desc: '触发 API Key 每分钟频控（RPM）或单邮箱小时/日发件频控' },
  { code: 50201, http: 502, desc: '微软上游临时限流（429）或代理网络异常（账号未被标死，可安全重试）' },
];

export const OPEN_API_ENDPOINTS: ApiEndpointSpec[] = [
  {
    id: 'claim',
    category: 'claim',
    method: 'POST',
    path: '/api/v1/emails/claim',
    title: '获取 / 领用邮箱（按服务防重）',
    permission: 'emails:claim',
    summary:
      '事务原子性从号池提取未使用过指定 service 的健康邮箱。同一 service 确认 used 后绝不再重复提取，不同 service 可正常复用。',
    params: [
      { name: 'service', in: 'Body', type: 'string', required: true, desc: '注册服务标识（如 devin、cursor，自动小写）' },
      { name: 'group', in: 'Body', type: 'string', required: false, defaultVal: '不限', desc: '分组名称或 ID' },
      { name: 'count', in: 'Body', type: 'int', required: false, defaultVal: '1', desc: '单次提取数量（1–50）' },
      { name: 'mode', in: 'Body', type: 'string', required: false, defaultVal: 'lease', desc: 'lease（租约锁定）| consume（直接消耗）| peek（仅预览）' },
      { name: 'lease_seconds', in: 'Body', type: 'int', required: false, defaultVal: '300', desc: 'lease 模式下租约超时秒数，超时自动释放' },
      { name: 'need_send', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时仅取具备发件权限且未被风控拦截的邮箱' },
      { name: 'require_send_verified', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时仅取通过真实发件探针实测的邮箱' },
      { name: 'verify_before_claim', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: '领用前是否实时测活一次，失效则自动跳过顺延' },
      { name: 'include_credentials', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时返回明文 password / client_id / refresh_token' },
      { name: 'used_by', in: 'Body', type: 'string', required: false, desc: '调用方机器或脚本标识，便于排查' },
    ],
    requestBody: {
      service: 'devin',
      group: 'default',
      count: 1,
      mode: 'lease',
      lease_seconds: 300,
      need_send: false,
      verify_before_claim: false,
      include_credentials: false,
      used_by: 'reg-worker-01',
    },
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b7c',
      data: {
        service: 'devin',
        items: [
          {
            id: 'a1b2c3d4e5f6',
            email: 'alice@hotmail.com',
            group: 'default',
            status: 'available',
            can_read: true,
            can_send: true,
            send_verify_status: 'scope_ok',
            lease_id: 'ls_9f8e7d6c5b4a',
            lease_expires_at: '2026-12-18T14:05:00.000Z',
          },
        ],
      },
    },
  },
  {
    id: 'mark-used',
    category: 'claim',
    method: 'POST',
    path: '/api/v1/emails/{email}/mark-used',
    title: '确认使用成功（该服务永久不再提取）',
    permission: 'emails:claim',
    summary: '业务注册成功后回调此接口，将 (email, service) 永久标记为 used 并释放活跃锁，供其他 service 复用。',
    samplePathParams: { email: 'alice@hotmail.com' },
    params: [
      { name: 'email', in: 'Path', type: 'string', required: true, desc: '目标邮箱地址' },
      { name: 'service', in: 'Body', type: 'string', required: true, desc: '本次领用时的服务标识（如 devin）' },
      { name: 'lease_id', in: 'Body', type: 'string', required: false, desc: 'claim 返回的租约 ID，校验防误操作' },
      { name: 'used_by', in: 'Body', type: 'string', required: false, desc: '执行消费的脚本或节点标识' },
      { name: 'meta', in: 'Body', type: 'object', required: false, desc: '任意扩展元数据 JSON' },
    ],
    requestBody: {
      service: 'devin',
      lease_id: 'ls_9f8e7d6c5b4a',
      used_by: 'reg-worker-01',
      meta: { account_id: 'usr_123' },
    },
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b7d',
      data: {
        email: 'alice@hotmail.com',
        service: 'devin',
        status: 'used',
      },
    },
  },
  {
    id: 'release',
    category: 'claim',
    method: 'POST',
    path: '/api/v1/emails/{email}/release',
    title: '释放租约或单服务拉黑',
    permission: 'emails:claim',
    summary: '脚本异常中止时释放占用锁（正常释放后同服务可再领；若 block_service=true 则仅封锁该 service）。',
    samplePathParams: { email: 'alice@hotmail.com' },
    params: [
      { name: 'email', in: 'Path', type: 'string', required: true, desc: '目标邮箱地址' },
      { name: 'service', in: 'Body', type: 'string', required: true, desc: '服务标识' },
      { name: 'lease_id', in: 'Body', type: 'string', required: false, desc: '租约 ID' },
      { name: 'block_service', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时永久标记该邮箱对此 service 为 blocked（不影响其他服务）' },
      { name: 'reason', in: 'Body', type: 'string', required: false, desc: '释放或拉黑原因备注' },
    ],
    requestBody: {
      service: 'devin',
      lease_id: 'ls_9f8e7d6c5b4a',
      block_service: false,
      reason: 'captcha_failed',
    },
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b7e',
      data: {
        email: 'alice@hotmail.com',
        service: 'devin',
        status: 'released',
      },
    },
  },
  {
    id: 'messages',
    category: 'read',
    method: 'GET',
    path: '/api/v1/emails/{email}/messages',
    title: '获取全部邮件列表（支持游标分页 / 一键全量）',
    permission: 'emails:read',
    summary:
      '拉取指定邮箱邮件列表，支持 folder（含收件/垃圾/已发送/草稿）、cursor 游标翻页及 fetch_all=true 自动翻页遍历全量邮件；同时支持按需返回或省略正文，并与「读取单封详情」接口配合完成逐封读取。',
    samplePathParams: { email: 'alice@hotmail.com' },
    sampleQuery: 'folder=all&limit=20&fetch_all=false&include_body=false&extract_code=true&extract_links=true',
    params: [
      { name: 'email', in: 'Path', type: 'string', required: true, desc: '目标邮箱地址' },
      { name: 'folder', in: 'Query', type: 'string', required: false, defaultVal: 'all', desc: 'all（全部）| inbox | junkemail | sentitems | drafts' },
      { name: 'limit', in: 'Query', type: 'int', required: false, defaultVal: '20', desc: '单页返回条数（1–100）' },
      { name: 'cursor', in: 'Query', type: 'string', required: false, desc: '上一页返回的 next_cursor 游标（用于安全翻页获取后续全部邮件）' },
      { name: 'skip', in: 'Query', type: 'int', required: false, defaultVal: '0', desc: '跳过前 N 条邮件（未传 cursor 时生效）' },
      { name: 'fetch_all', in: 'Query', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时自动跟随微软 @odata.nextLink 连续翻页合并返回（上限 max_total，最多 15 页）' },
      { name: 'max_total', in: 'Query', type: 'int', required: false, defaultVal: '200', desc: 'fetch_all=true 时的最大合并条数（默认 200，上限 500）' },
      { name: 'unread_only', in: 'Query', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时仅筛选未读邮件 (isRead eq false)' },
      { name: 'since', in: 'Query', type: 'string', required: false, desc: '仅返回此时间之后的邮件（RFC3339 或 Unix 秒），fetch_all 时早于该时间自动停止翻页' },
      { name: 'sender', in: 'Query', type: 'string', required: false, desc: '发件人关键词过滤（不区分大小写）' },
      { name: 'keyword', in: 'Query', type: 'string', required: false, desc: '主题或正文关键词过滤' },
      { name: 'include_body', in: 'Query', type: 'bool', required: false, defaultVal: 'false', desc: '是否返回完整 HTML 与纯文本正文（逐一读取场景建议设 false 提速）' },
      { name: 'extract_code', in: 'Query', type: 'bool', required: false, defaultVal: 'true', desc: '是否自动提取 4–8 位验证码' },
      { name: 'code_regex', in: 'Query', type: 'string', required: false, desc: '自定义验证码正则表达式' },
      { name: 'extract_links', in: 'Query', type: 'bool', required: false, defaultVal: 'true', desc: '是否自动提取并去重链接' },
    ],
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b7f',
      data: {
        email: 'alice@hotmail.com',
        total: 1,
        has_more: true,
        next_cursor: 'aHR0cHM6Ly9ncmFwaC5taWNyb3NvZnQuY29tL3YxLjAvbWUvbWVzc2FnZXM_JHNraXA9MjA',
        pages: 1,
        messages: [
          {
            id: 'AQMkADAwATM3...',
            folder: 'all',
            subject: 'Your verification code is 482910',
            from: 'noreply@example.com',
            received_at: '2026-12-18T14:01:12Z',
            is_read: false,
            has_attachments: true,
            preview: 'Use code 482910 to verify your account...',
            extracted_codes: ['482910'],
            extracted_links: ['https://example.com/verify?token=abc'],
          },
        ],
      },
    },
  },
  {
    id: 'wait',
    category: 'read',
    method: 'POST',
    path: '/api/v1/emails/{email}/messages/wait',
    title: '智能等待取件（服务端长轮询）',
    permission: 'emails:read',
    summary: '服务端按指定间隔自动轮询收件箱+垃圾箱，直到符合条件的验证邮件到达并立刻返回提取出的 code 与 links。',
    samplePathParams: { email: 'alice@hotmail.com' },
    params: [
      { name: 'email', in: 'Path', type: 'string', required: true, desc: '目标邮箱地址' },
      { name: 'folder', in: 'Body', type: 'string', required: false, defaultVal: 'all', desc: 'all | inbox | junkemail' },
      { name: 'since', in: 'Body', type: 'string', required: false, desc: '起始时间基准（RFC3339），留空则匹配最新邮件' },
      { name: 'clock_skew_sec', in: 'Body', type: 'int', required: false, defaultVal: '180', desc: '时间偏移容错秒数（默认向前容错 3 分钟）' },
      { name: 'timeout_sec', in: 'Body', type: 'int', required: false, defaultVal: '60', desc: '总超时秒数（上限 240）' },
      { name: 'poll_interval_sec', in: 'Body', type: 'int', required: false, defaultVal: '4', desc: '轮询间隔秒数' },
      { name: 'sender_contains', in: 'Body', type: 'string', required: false, desc: '发件人包含子串' },
      { name: 'subject_contains', in: 'Body', type: 'string', required: false, desc: '邮件主题包含子串' },
      { name: 'keywords', in: 'Body', type: 'string[]', required: false, desc: '任意命中其中之一的关键词列表' },
      { name: 'code_regex', in: 'Body', type: 'string', required: false, desc: '自定义验证码正则（如 \\b\\d{6}\\b）' },
      { name: 'require_code', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时必须提取到验证码才算命中' },
      { name: 'require_link', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时必须提取到链接才算命中' },
      { name: 'include_body', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: '是否包含完整邮件正文' },
    ],
    requestBody: {
      folder: 'all',
      timeout_sec: 60,
      poll_interval_sec: 4,
      sender_contains: 'cursor',
      keywords: ['verify', 'code'],
      code_regex: '\\b\\d{6}\\b',
      require_code: true,
    },
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b80',
      data: {
        matched: true,
        code: '482910',
        links: ['https://cursor.sh/verify?t=xyz'],
        message: {
          id: 'AQMkADAwATM3...',
          subject: 'Verify your Cursor email: 482910',
          from: 'no-reply@cursor.sh',
          received_at: '2026-12-18T14:01:25Z',
        },
      },
    },
  },
  {
    id: 'message-detail',
    category: 'read',
    method: 'GET',
    path: '/api/v1/emails/{email}/messages/{id}',
    title: '逐封读取单封邮件完整详情',
    permission: 'emails:read',
    summary:
      '根据邮件 Graph ID 逐封拉取完整 HTML 正文、清洗后纯文本正文、To/Cc/Bcc 收件人、InternetMessageID、附件元数据列表与提取结果，可选同时自动标为已读。',
    samplePathParams: { email: 'alice@hotmail.com', id: 'AQMkADAwATM3...' },
    sampleQuery: 'include_attachments=true&mark_as_read=false&extract_code=true&extract_links=true',
    params: [
      { name: 'email', in: 'Path', type: 'string', required: true, desc: '目标邮箱地址' },
      { name: 'id', in: 'Path', type: 'string', required: true, desc: '邮件 Graph ID（来自 messages 列表接口）' },
      { name: 'include_attachments', in: 'Query', type: 'bool', required: false, defaultVal: 'false', desc: 'true 且邮件含附件时额外拉取附件名称/类型/大小元数据' },
      { name: 'mark_as_read', in: 'Query', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时若邮件当前未读，读取后自动向 Graph 标记为已读 (isRead=true)' },
      { name: 'extract_code', in: 'Query', type: 'bool', required: false, defaultVal: 'true', desc: '是否自动提取 4–8 位验证码' },
      { name: 'code_regex', in: 'Query', type: 'string', required: false, desc: '自定义验证码正则表达式' },
      { name: 'extract_links', in: 'Query', type: 'bool', required: false, defaultVal: 'true', desc: '是否自动提取并去重链接' },
    ],
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b81',
      data: {
        id: 'AQMkADAwATM3...',
        subject: 'Welcome to Cursor',
        from: 'no-reply@cursor.sh',
        to: ['alice@hotmail.com'],
        cc: ['audit@example.com'],
        internet_message_id: '<msg-01@cursor.sh>',
        is_read: true,
        has_attachments: true,
        attachments: [
          {
            id: 'att_01',
            name: 'welcome.pdf',
            content_type: 'application/pdf',
            size: 12480,
            is_inline: false,
          },
        ],
        body_type: 'HTML',
        body: '<p>Your verification code is <b>482910</b></p>',
        body_text: 'Your verification code is 482910',
        extracted_codes: ['482910'],
        extracted_links: [],
      },
    },
  },
  {
    id: 'send-by-email',
    category: 'send',
    method: 'POST',
    path: '/api/v1/emails/{email}/send',
    title: '指定邮箱发送邮件（Graph SendMail）',
    permission: 'emails:send',
    summary: '通过指定 Hotmail 邮箱调用 Microsoft Graph /me/sendMail 发送邮件，自动校验 Mail.Send 权限与单号小时/日频控。',
    samplePathParams: { email: 'alice@hotmail.com' },
    params: [
      { name: 'email', in: 'Path', type: 'string', required: true, desc: '发件邮箱地址' },
      { name: 'to', in: 'Body', type: 'string[]', required: true, desc: '收件人邮箱列表' },
      { name: 'cc', in: 'Body', type: 'string[]', required: false, desc: '抄送列表' },
      { name: 'bcc', in: 'Body', type: 'string[]', required: false, desc: '密送列表' },
      { name: 'subject', in: 'Body', type: 'string', required: true, desc: '邮件主题' },
      { name: 'content_type', in: 'Body', type: 'string', required: false, defaultVal: 'text', desc: 'text | html' },
      { name: 'content', in: 'Body', type: 'string', required: true, desc: '邮件正文内容' },
      { name: 'save_to_sent', in: 'Body', type: 'bool', required: false, defaultVal: 'true', desc: '是否保存到已发送文件夹' },
      { name: 'attachments', in: 'Body', type: 'object[]', required: false, desc: 'Base64 附件列表（总大小 <= 3MB）：[{name, content_type, content_base64}]' },
    ],
    requestBody: {
      to: ['bob@example.com'],
      subject: '来自 HotmailHub 的通知',
      content_type: 'html',
      content: '<p>您好，这是一封通过 Microsoft Graph 发送的邮件。</p>',
      save_to_sent: true,
    },
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b82',
      data: {
        from: 'alice@hotmail.com',
        to: ['bob@example.com'],
        status: 'sent',
        sent_at: '2026-12-18T14:02:30.000Z',
        log_id: 1024,
      },
    },
  },
  {
    id: 'send-auto',
    category: 'send',
    method: 'POST',
    path: '/api/v1/emails/send',
    title: '按分组自动选号发件',
    permission: 'emails:send',
    summary: '无需指定发件邮箱，系统自动从指定分组挑选可用、具备发件权限且未达小时/日频控的邮箱进行发件。',
    params: [
      { name: 'group', in: 'Body', type: 'string', required: false, desc: '分组名或 ID（不传则从 Key 允许分组选取）' },
      { name: 'require_send_verified', in: 'Body', type: 'bool', required: false, defaultVal: 'false', desc: 'true 时仅选择通过真实发件实测 (verified) 的邮箱' },
      { name: 'to', in: 'Body', type: 'string[]', required: true, desc: '收件人列表' },
      { name: 'subject', in: 'Body', type: 'string', required: true, desc: '邮件主题' },
      { name: 'content_type', in: 'Body', type: 'string', required: false, defaultVal: 'text', desc: 'text | html' },
      { name: 'content', in: 'Body', type: 'string', required: true, desc: '邮件正文' },
    ],
    requestBody: {
      group: 'default',
      require_send_verified: false,
      to: ['bob@example.com'],
      subject: '自动调度发件测试',
      content_type: 'html',
      content: '<p>Auto-selected sender test.</p>',
    },
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b83',
      data: {
        from: 'alice@hotmail.com',
        to: ['bob@example.com'],
        status: 'sent',
        sent_at: '2026-12-18T14:03:00.000Z',
        log_id: 1025,
      },
    },
  },
  {
    id: 'check',
    category: 'manage',
    method: 'POST',
    path: '/api/v1/emails/{email}/check',
    title: '单号测活与发件权限探测',
    permission: 'emails:manage',
    summary: '即时检测单个邮箱的令牌有效性、收件箱可读性及发件通道权限（支持真实发件探针 send_probe）。',
    samplePathParams: { email: 'alice@hotmail.com' },
    params: [
      { name: 'email', in: 'Path', type: 'string', required: true, desc: '目标邮箱地址' },
      { name: 'mode', in: 'Body', type: 'string', required: false, defaultVal: 'inbox', desc: 'token（轻量+Scope）| inbox（深度收件+Scope）| send_probe（真实发件探针）' },
      { name: 'probe_recipient', in: 'Body', type: 'string', required: false, desc: 'send_probe 模式下的测试收件箱（留空则自发自收）' },
    ],
    requestBody: {
      mode: 'send_probe',
      probe_recipient: '',
    },
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b84',
      data: {
        ok: true,
        email: 'alice@hotmail.com',
        account_status: 'available',
        can_read: true,
        can_send: true,
        send_verify_status: 'verified',
        granted_scopes: 'https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send offline_access',
        message_count: 5,
        latest_subject: 'Welcome',
      },
    },
  },
  {
    id: 'refresh-token',
    category: 'manage',
    method: 'POST',
    path: '/api/v1/emails/{email}/refresh-token',
    title: '单号强制刷新 OAuth2 令牌',
    permission: 'emails:manage',
    summary: '强制向微软 OAuth2 端点刷新令牌，持久化轮换后的新 refresh_token 与 granted_scopes。',
    samplePathParams: { email: 'alice@hotmail.com' },
    params: [{ name: 'email', in: 'Path', type: 'string', required: true, desc: '目标邮箱地址' }],
    requestBody: {},
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b85',
      data: {
        email: 'alice@hotmail.com',
        status: 'available',
        can_read: true,
        can_send: true,
        send_verify_status: 'scope_ok',
        last_refreshed_at: '2026-12-18T14:04:00.000Z',
      },
    },
  },
  {
    id: 'import',
    category: 'manage',
    method: 'POST',
    path: '/api/v1/emails/import',
    title: 'API 批量导入邮箱',
    permission: 'emails:manage',
    summary: '支持四段式、三段式、Tab/CSV 及 pool.json 格式通过接口直接入库到指定分组。',
    params: [
      { name: 'raw', in: 'Body', type: 'string', required: true, desc: '多行账号文本或 JSON 字符串' },
      { name: 'group', in: 'Body', type: 'string', required: false, defaultVal: 'default', desc: '目标分组名或 ID' },
      { name: 'separator', in: 'Body', type: 'string', required: false, desc: '自定义分隔符（留空自动识别 ---- / Tab / | / CSV）' },
      { name: 'conflict_policy', in: 'Body', type: 'string', required: false, defaultVal: 'update', desc: 'update | skip | overwrite' },
    ],
    requestBody: {
      raw: 'alice@hotmail.com----pass123----9e5f94bc-e8a4-4e73-b8be-63364c29d753----M.C501_BAY...',
      group: 'default',
      conflict_policy: 'update',
    },
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b86',
      data: {
        imported: 1,
        updated: 0,
        skipped: 0,
        error_count: 0,
        errors: [],
      },
    },
  },
  {
    id: 'groups',
    category: 'manage',
    method: 'GET',
    path: '/api/v1/groups',
    title: '查询分组及服务剩余库存',
    permission: '任意有效 API Key',
    summary: '获取当前 API Key 有权访问的分组成员列表、可用数与指定 service 的剩余可提取量。',
    sampleQuery: 'service=devin',
    params: [{ name: 'service', in: 'Query', type: 'string', required: false, desc: '传入服务名（如 devin）可返回各组 service_remaining 字段' }],
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b87',
      data: [
        {
          id: 1,
          name: 'default',
          total_count: 100,
          available_count: 92,
          can_send_count: 68,
          service_remaining: 45,
          available_pct: 92,
        },
      ],
    },
  },
  {
    id: 'services',
    category: 'manage',
    method: 'GET',
    path: '/api/v1/services',
    title: '查询已配置的任务类型清单及实时库存',
    permission: '任意有效 API Key',
    summary:
      '获取后台「分组与任务类型」中所有已启用的任务类型（如 devin、cursor 或自定义任务），包含默认租约秒数、默认发件权限要求以及全池实时可用剩余量。',
    params: [],
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b89',
      data: [
        {
          id: 1,
          code: 'devin',
          name: 'Devin 注册',
          color: '#f5c26b',
          description: 'Devin AI 自动化注册与验证',
          default_lease_sec: 300,
          need_send_default: false,
          enabled: true,
          used_count: 12,
          reserved_count: 1,
          blocked_count: 0,
          remaining_count: 87,
        },
        {
          id: 2,
          code: 'cursor',
          name: 'Cursor 注册',
          color: '#7db1ff',
          description: 'Cursor 编辑器注册与验证',
          default_lease_sec: 300,
          need_send_default: false,
          enabled: true,
          used_count: 5,
          reserved_count: 0,
          blocked_count: 0,
          remaining_count: 95,
        },
      ],
    },
  },
  {
    id: 'stats',
    category: 'manage',
    method: 'GET',
    path: '/api/v1/pool/stats',
    title: '查询号池与服务消耗统计',
    permission: '任意有效 API Key',
    summary: '快速获取号池整体可用量、可发件量以及指定 service 的已用/租约/拉黑/剩余数。',
    sampleQuery: 'service=devin&group=default',
    params: [
      { name: 'service', in: 'Query', type: 'string', required: false, desc: '服务名（如 devin、cursor）' },
      { name: 'group', in: 'Query', type: 'string', required: false, desc: '分组名或 ID' },
    ],
    responseBody: {
      code: 0,
      message: 'ok',
      request_id: 'req_01jxyz9a8b88',
      data: {
        total: 100,
        available: 92,
        can_send: 68,
        service: 'devin',
        service_used: 40,
        service_reserved: 2,
        service_blocked: 5,
        service_remaining: 45,
      },
    },
  },
];

export function resolveSamplePath(ep: ApiEndpointSpec, activeService = 'devin'): string {
  let p = ep.path;
  if (ep.samplePathParams) {
    for (const [k, v] of Object.entries(ep.samplePathParams)) {
      p = p.replace(`{${k}}`, encodeURIComponent(v));
    }
  }
  if (ep.sampleQuery) {
    p += `?${ep.sampleQuery.replace(/service=devin/g, `service=${encodeURIComponent(activeService || 'devin')}`)}`;
  }
  return p;
}

export function resolveRequestBody(ep: ApiEndpointSpec, activeService = 'devin'): unknown {
  if (!ep.requestBody) return undefined;
  const svc = activeService || 'devin';
  const obj = { ...(ep.requestBody as Record<string, unknown>) };
  if ('service' in obj) {
    obj.service = svc;
  }
  return obj;
}

export function buildCodeSnippet(
  lang: 'curl' | 'python' | 'node' | 'go',
  baseUrl: string,
  apiKey: string,
  ep: ApiEndpointSpec,
  activeService = 'devin'
): string {
  const key = apiKey || 'YOUR_API_KEY';
  const fullUrl = `${baseUrl}${resolveSamplePath(ep, activeService)}`;
  const reqObj = resolveRequestBody(ep, activeService);
  const bodyStr = reqObj ? JSON.stringify(reqObj, null, 2) : '';

  if (lang === 'curl') {
    if (ep.method === 'GET') {
      return `curl -X GET "${fullUrl}" \\\n  -H "X-API-Key: ${key}"`;
    }
    return `curl -X POST "${fullUrl}" \\\n  -H "X-API-Key: ${key}" \\\n  -H "Content-Type: application/json" \\\n  -d '${JSON.stringify(reqObj || {})}'`;
  }

  if (lang === 'python') {
    if (ep.method === 'GET') {
      return `import requests\n\nresp = requests.get(\n    "${fullUrl}",\n    headers={"X-API-Key": "${key}"},\n    timeout=30,\n)\nprint(resp.json())`;
    }
    return `import requests\n\npayload = ${bodyStr}\nresp = requests.post(\n    "${fullUrl}",\n    headers={"X-API-Key": "${key}"},\n    json=payload,\n    timeout=70,\n)\nprint(resp.json())`;
  }

  if (lang === 'node') {
    if (ep.method === 'GET') {
      return `const res = await fetch("${fullUrl}", {\n  headers: { "X-API-Key": "${key}" },\n});\nconsole.log(await res.json());`;
    }
    return `const res = await fetch("${fullUrl}", {\n  method: "POST",\n  headers: {\n    "X-API-Key": "${key}",\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify(${bodyStr}),\n});\nconsole.log(await res.json());`;
  }

  // Go
  if (ep.method === 'GET') {
    return `req, _ := http.NewRequest("GET", "${fullUrl}", nil)\nreq.Header.Set("X-API-Key", "${key}")\nresp, err := http.DefaultClient.Do(req)`;
  }
  return `body := []byte(\`${JSON.stringify(reqObj || {})}\`)\nreq, _ := http.NewRequest("POST", "${fullUrl}", bytes.NewReader(body))\nreq.Header.Set("X-API-Key", "${key}")\nreq.Header.Set("Content-Type", "application/json")\nresp, err := http.DefaultClient.Do(req)`;
}

export function buildMarkdownDoc(
  baseUrl: string,
  apiKey: string,
  serviceTypes: { code: string; name: string; default_lease_sec: number; need_send_default: boolean; description?: string }[] = []
): string {
  const lines: string[] = [
    '# HotmailHub Open API v1 接口文档',
    '',
    `- **Base URL**: \`${baseUrl}\``,
    `- **鉴权方式**: \`X-API-Key: ${apiKey || '<YOUR_API_KEY>'}\` 或 \`Authorization: Bearer ${apiKey || '<YOUR_API_KEY>'}\``,
    '- **内容格式**: `application/json; charset=utf-8`',
    '',
    '## 任务类型（`service` 参数）使用规范',
    '',
    '1. 所有取号（`claim`）、确认使用（`mark-used`）、释放/拉黑（`release`）接口均以 `service` 区分不同注册业务，**同 `service` 用完绝不重复提取，不同 `service` 可正常复用同一邮箱**。',
    '2. 在后台「分组策略 -> 任务类型配置」中可预先新增、编辑任务类型，配置默认租约秒数（`default_lease_sec`）和默认发件要求（`need_send_default`）。',
    '3. 当 `claim` 未传入 `lease_seconds` 或 `need_send` 时，系统自动继承后台该任务类型的默认值；若该任务类型在后台被禁用，API 调用返回 `40301`。',
    '4. 外部脚本可随时调用 `GET /api/v1/services` 动态获取所有可用任务类型及剩余可用库存。',
    '',
    ...(serviceTypes.length > 0
      ? [
          '| 任务标识 (`code`) | 显示名称 | 默认租约(s) | 默认需发件 | 说明 |',
          '| :--- | :--- | :--- | :--- | :--- |',
          ...serviceTypes.map(
            (st) =>
              `| \`${st.code}\` | ${st.name} | ${st.default_lease_sec} | ${st.need_send_default ? '是' : '否'} | ${st.description || '-'} |`
          ),
          '',
        ]
      : []),
    '## 业务错误码',
    '',
    '| `code` | HTTP | 说明 |',
    '| :--- | :--- | :--- |',
    ...ERROR_CODES.map((e) => `| \`${e.code}\` | ${e.http} | ${e.desc} |`),
    '',
    '## 典型组合工作流：获取全部邮件列表并逐封读取正文',
    '',
    '先通过 `GET /api/v1/emails/{email}/messages` 游标分页（或 `fetch_all=true`）拉取邮件 ID 列表，再逐一调用 `GET /api/v1/emails/{email}/messages/{id}` 读取每封邮件的完整 HTML/文本正文及附件信息：',
    '',
    '```python',
    'import requests',
    '',
    `BASE = "${baseUrl}/api/v1"`,
    `HEADERS = {"X-API-Key": "${apiKey || 'YOUR_API_KEY'}"}`,
    'EMAIL = "alice@hotmail.com"',
    '',
    '# 方式 A：cursor 游标翻页遍历整个邮箱（不漏任何历史邮件）',
    'all_ids = []',
    'cursor = ""',
    'while True:',
    '    params = {"folder": "all", "limit": 50, "include_body": "false", "extract_code": "false", "extract_links": "false"}',
    '    if cursor:',
    '        params["cursor"] = cursor',
    '    page = requests.get(f"{BASE}/emails/{EMAIL}/messages", headers=HEADERS, params=params, timeout=30).json()["data"]',
    '    all_ids.extend([m["id"] for m in page["messages"]])',
    '    if not page.get("has_more") or not page.get("next_cursor"):',
    '        break',
    '    cursor = page["next_cursor"]',
    '',
    '# （也可使用 fetch_all=true&max_total=200 一次请求自动翻页拉回全部列表）',
    'print(f"共发现 {len(all_ids)} 封邮件")',
    '',
    '# 逐封读取每封邮件完整详情（含正文、抄送、附件元数据，并可选自动标为已读）',
    'for msg_id in all_ids:',
    '    detail = requests.get(',
    '        f"{BASE}/emails/{EMAIL}/messages/{msg_id}",',
    '        headers=HEADERS,',
    '        params={"include_attachments": "true", "mark_as_read": "false"},',
    '        timeout=30,',
    '    ).json()["data"]',
    '    print(detail["received_at"], detail["from"], detail["subject"], "验证码:", detail.get("extracted_codes"))',
    '```',
    '',
    '## 接口清单',
    '',
  ];

  for (const ep of OPEN_API_ENDPOINTS) {
    lines.push(`### ${ep.title}（\`${ep.method} ${ep.path}\`）`);
    lines.push(`- **所需权限**: \`${ep.permission}\``);
    lines.push(`- **说明**: ${ep.summary}`);
    lines.push('');
    if (ep.params.length > 0) {
      lines.push('| 参数名 | 位置 | 类型 | 必填 | 默认值 | 说明 |');
      lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
      for (const p of ep.params) {
        lines.push(`| \`${p.name}\` | ${p.in} | \`${p.type}\` | ${p.required ? '是' : '否'} | ${p.defaultVal || '-'} | ${p.desc} |`);
      }
      lines.push('');
    }
    if (ep.requestBody) {
      lines.push('**请求示例**:');
      lines.push('```json');
      lines.push(JSON.stringify(ep.requestBody, null, 2));
      lines.push('```');
      lines.push('');
    }
    lines.push('**响应示例**:');
    lines.push('```json');
    lines.push(JSON.stringify(ep.responseBody, null, 2));
    lines.push('```');
    lines.push('');
  }
  return lines.join('\n');
}
