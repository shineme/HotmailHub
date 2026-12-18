package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"hotmailhub/internal/auth"
	"hotmailhub/internal/graph"
	"hotmailhub/internal/store"
)

type OpenHandler struct {
	st       *store.Store
	graphEng *graph.Engine
}

func NewOpenHandler(st *store.Store, graphEng *graph.Engine) *OpenHandler {
	return &OpenHandler{st: st, graphEng: graphEng}
}

func getAPIKey(c *gin.Context) *store.APIKey {
	v, _ := c.Get(auth.CtxAPIKey)
	k, _ := v.(*store.APIKey)
	return k
}

// POST /api/v1/emails/claim
func (h *OpenHandler) Claim(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:claim") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:claim 权限")
		return
	}

	var body struct {
		Service             string `json:"service"`
		Group               string `json:"group"`
		Count               int    `json:"count"`
		Mode                string `json:"mode"`
		LeaseSeconds        int    `json:"lease_seconds"`
		NeedSend            *bool  `json:"need_send"`
		RequireSendVerified bool   `json:"require_send_verified"`
		VerifyBeforeClaim   bool   `json:"verify_before_claim"`
		IncludeCredentials  bool   `json:"include_credentials"`
		UsedBy              string `json:"used_by"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求 JSON 无效")
		return
	}

	svc := store.NormalizeService(body.Service)
	if svc == "" {
		Err(c, http.StatusBadRequest, 40001, "service 参数必填（例如 devin、cursor）")
		return
	}
	if !auth.IsServiceAllowed(k, svc) {
		Err(c, http.StatusForbidden, 40301, "API Key 无权操作该 service")
		return
	}

	var groupID *int64
	if strings.TrimSpace(body.Group) != "" {
		g, err := h.st.GetGroupByNameOrID(body.Group)
		if err != nil {
			Err(c, http.StatusNotFound, 40401, "指定分组不存在")
			return
		}
		if !auth.IsGroupAllowed(k, g.ID) {
			Err(c, http.StatusForbidden, 40301, "API Key 无权访问该分组")
			return
		}
		groupID = &g.ID
	}

	settings, _ := h.st.GetSettings()
	leaseSec := body.LeaseSeconds
	needSend := false
	if body.NeedSend != nil {
		needSend = *body.NeedSend
	}

	if svcDef, serr := h.st.GetServiceTypeByCode(svc); serr == nil && svcDef != nil {
		if !svcDef.Enabled {
			Err(c, http.StatusForbidden, 40301, "该任务类型已在后台禁用，无法提取邮箱")
			return
		}
		if leaseSec <= 0 && svcDef.DefaultLeaseSec > 0 {
			leaseSec = svcDef.DefaultLeaseSec
		}
		if body.NeedSend == nil {
			needSend = svcDef.NeedSendDefault
		}
	} else if settings.StrictServiceTypes {
		Err(c, http.StatusBadRequest, 40001, "未在后台登记的任务类型，请先在后台「分组与任务类型」配置或调用 GET /api/v1/services 查询")
		return
	}

	if leaseSec <= 0 {
		leaseSec = settings.DefaultLeaseSec
	}
	count := body.Count
	if count <= 0 {
		count = 1
	}

	var picked []store.ClaimedAccount
	maxVerifyLoops := 5
	if !body.VerifyBeforeClaim {
		maxVerifyLoops = 1
	}

	for round := 0; round < maxVerifyLoops && len(picked) < count; round++ {
		need := count - len(picked)
		cands, err := h.st.ClaimEmails(store.ClaimRequest{
			Service:             svc,
			AllowedGroupIDs:     k.AllowedGroupIDs,
			GroupID:             groupID,
			Count:               need,
			Mode:                body.Mode,
			LeaseSeconds:        leaseSec,
			NeedSend:            needSend,
			RequireSendVerified: body.RequireSendVerified,
			AllowUnchecked:      settings.AllowClaimUnchecked,
			UsedBy:              body.UsedBy,
		})
		if err != nil {
			if errors.Is(err, store.ErrNoAvailableEmail) {
				break
			}
			Err(c, http.StatusInternalServerError, 50000, err.Error())
			return
		}

		if !body.VerifyBeforeClaim || strings.EqualFold(body.Mode, "peek") {
			picked = append(picked, cands...)
			break
		}

		for _, item := range cands {
			pr := h.graphEng.ProbeAccount(c.Request.Context(), item.Email, "token", "", nil, "")
			if pr.OK {
				if latest, gerr := h.st.GetAccountByEmail(item.Email); gerr == nil && latest != nil {
					item.Account = *latest
				}
				picked = append(picked, item)
			} else {
				_ = h.st.ReleaseServiceLease(item.Email, svc, item.LeaseID, false, pr.Error)
			}
		}
	}

	if len(picked) == 0 {
		h.st.AddAuditLog("apikey", k.Name, "api.claim", svc, 404, "no available email")
		Err(c, http.StatusNotFound, 40402, "当前条件下（该服务未用）无可用邮箱")
		return
	}

	items := make([]map[string]any, 0, len(picked))
	for _, it := range picked {
		row := map[string]any{
			"id":                 it.ID,
			"email":              it.Email,
			"group":              it.GroupName,
			"status":             it.Status,
			"can_read":           it.CanRead,
			"can_send":           it.CanSend,
			"send_verify_status": it.SendVerifyStatus,
		}
		if it.LeaseID != "" {
			row["lease_id"] = it.LeaseID
			row["lease_expires_at"] = it.LeaseExpiresAt
		}
		if body.IncludeCredentials {
			row["password"] = it.Password
			row["client_id"] = it.ClientID
			row["refresh_token"] = it.RefreshToken
		}
		items = append(items, row)
	}

	h.st.AddAuditLog("apikey", k.Name, "api.claim", svc, 200, "claimed="+strconv.Itoa(len(items)))
	OK(c, gin.H{
		"service": svc,
		"items":   items,
	})
}

// POST /api/v1/emails/:email/mark-used
func (h *OpenHandler) MarkUsed(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:claim") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:claim 权限")
		return
	}
	email := c.Param("email")
	var body struct {
		Service string         `json:"service"`
		LeaseID string         `json:"lease_id"`
		UsedBy  string         `json:"used_by"`
		Meta    map[string]any `json:"meta"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	if store.NormalizeService(body.Service) == "" {
		Err(c, http.StatusBadRequest, 40001, "service 参数必填")
		return
	}
	if !auth.IsServiceAllowed(k, body.Service) {
		Err(c, http.StatusForbidden, 40301, "API Key 无权操作该 service")
		return
	}

	acc, err := h.st.GetAccountByEmail(email)
	if err != nil {
		Err(c, http.StatusNotFound, 40401, "邮箱不存在")
		return
	}
	if !auth.IsGroupAllowed(k, acc.GroupID) {
		Err(c, http.StatusForbidden, 40301, "API Key 无权访问该邮箱所属分组")
		return
	}

	if err := h.st.MarkServiceUsed(email, body.Service, body.LeaseID, body.UsedBy, body.Meta); err != nil {
		if errors.Is(err, store.ErrLeaseConflict) {
			Err(c, http.StatusConflict, 40901, "租约冲突或已过期")
			return
		}
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	h.st.AddAuditLog("apikey", k.Name, "api.mark_used", email+":"+body.Service, 200, "")
	OK(c, gin.H{"email": acc.Email, "service": store.NormalizeService(body.Service), "status": "used"})
}

// POST /api/v1/emails/:email/release
func (h *OpenHandler) Release(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:claim") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:claim 权限")
		return
	}
	email := c.Param("email")
	var body struct {
		Service      string `json:"service"`
		LeaseID      string `json:"lease_id"`
		BlockService bool   `json:"block_service"`
		Reason       string `json:"reason"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	if store.NormalizeService(body.Service) == "" {
		Err(c, http.StatusBadRequest, 40001, "service 参数必填")
		return
	}

	acc, err := h.st.GetAccountByEmail(email)
	if err != nil {
		Err(c, http.StatusNotFound, 40401, "邮箱不存在")
		return
	}
	if !auth.IsGroupAllowed(k, acc.GroupID) {
		Err(c, http.StatusForbidden, 40301, "API Key 无权访问该邮箱所属分组")
		return
	}

	if err := h.st.ReleaseServiceLease(email, body.Service, body.LeaseID, body.BlockService, body.Reason); err != nil {
		if errors.Is(err, store.ErrLeaseConflict) {
			Err(c, http.StatusConflict, 40901, "租约冲突或已过期")
			return
		}
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	stStr := "released"
	if body.BlockService {
		stStr = "blocked"
	}
	h.st.AddAuditLog("apikey", k.Name, "api.release", email+":"+body.Service, 200, stStr)
	OK(c, gin.H{"email": acc.Email, "service": store.NormalizeService(body.Service), "status": stStr})
}

func (h *OpenHandler) checkAccountAccess(c *gin.Context, k *store.APIKey, email string) (*store.Account, bool) {
	acc, err := h.st.GetAccountByEmail(email)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			Err(c, http.StatusNotFound, 40401, "邮箱不存在")
			return nil, false
		}
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return nil, false
	}
	if !auth.IsGroupAllowed(k, acc.GroupID) {
		Err(c, http.StatusForbidden, 40301, "API Key 无权访问该邮箱所属分组")
		return nil, false
	}
	return acc, true
}

func handleGraphUpstreamError(c *gin.Context, err error) {
	msg := err.Error()
	if errors.Is(err, graph.ErrSendPermissionDenied) {
		Err(c, http.StatusUnprocessableEntity, 42202, msg)
		return
	}
	if errors.Is(err, graph.ErrSendRateLimited) {
		Err(c, http.StatusTooManyRequests, 42901, msg)
		return
	}
	if graph.IsPermanentHotmailError(msg) {
		Err(c, http.StatusUnprocessableEntity, 42201, msg)
		return
	}
	Err(c, http.StatusBadGateway, 50201, msg)
}

// GET /api/v1/emails/:email/messages
func (h *OpenHandler) Messages(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:read") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:read 权限")
		return
	}
	acc, ok := h.checkAccountAccess(c, k, c.Param("email"))
	if !ok {
		return
	}

	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "20"))
	skip, _ := strconv.Atoi(c.DefaultQuery("skip", "0"))
	maxTotal, _ := strconv.Atoi(c.DefaultQuery("max_total", "0"))
	fetchAll := c.DefaultQuery("fetch_all", "false") == "true"
	unreadOnly := c.DefaultQuery("unread_only", "false") == "true"
	includeBody := c.DefaultQuery("include_body", "false") == "true"
	extractCode := c.DefaultQuery("extract_code", "true") != "false"
	extractLinks := c.DefaultQuery("extract_links", "true") != "false"

	var sinceTime time.Time
	if s := strings.TrimSpace(c.Query("since")); s != "" {
		if unix, err := strconv.ParseInt(s, 10, 64); err == nil {
			sinceTime = time.Unix(unix, 0).UTC()
		} else {
			sinceTime = store.ParseISO(s)
		}
	}

	pageRes, err := h.graphEng.FetchMessagesPage(c.Request.Context(), acc.Email, graph.FetchOptions{
		Folder:       c.DefaultQuery("folder", "all"),
		Limit:        limit,
		Cursor:       strings.TrimSpace(c.Query("cursor")),
		Skip:         skip,
		FetchAll:     fetchAll,
		MaxTotal:     maxTotal,
		UnreadOnly:   unreadOnly,
		Since:        sinceTime,
		Sender:       c.Query("sender"),
		Keyword:      c.Query("keyword"),
		IncludeBody:  includeBody,
		ExtractCode:  extractCode,
		CodeRegex:    c.Query("code_regex"),
		ExtractLinks: extractLinks,
	})
	if err != nil {
		if errors.Is(err, graph.ErrInvalidCursor) {
			Err(c, http.StatusBadRequest, 40001, err.Error())
			return
		}
		h.st.AddAuditLog("apikey", k.Name, "api.messages", acc.Email, 502, err.Error())
		handleGraphUpstreamError(c, err)
		return
	}

	h.st.AddAuditLog("apikey", k.Name, "api.messages", acc.Email, 200, "count="+strconv.Itoa(len(pageRes.Messages)))
	OK(c, gin.H{
		"email":       acc.Email,
		"total":       len(pageRes.Messages),
		"has_more":    pageRes.HasMore,
		"next_cursor": pageRes.NextCursor,
		"pages":       pageRes.Pages,
		"messages":    pageRes.Messages,
	})
}

// POST /api/v1/emails/:email/messages/wait
func (h *OpenHandler) WaitMessages(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:read") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:read 权限")
		return
	}
	acc, ok := h.checkAccountAccess(c, k, c.Param("email"))
	if !ok {
		return
	}

	var opts graph.WaitOptions
	if err := c.ShouldBindJSON(&opts); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}

	res, err := h.graphEng.WaitForMail(c.Request.Context(), acc.Email, opts)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			h.st.AddAuditLog("apikey", k.Name, "api.wait", acc.Email, 408, "timeout")
			Err(c, http.StatusRequestTimeout, 40801, "等待匹配邮件超时")
			return
		}
		handleGraphUpstreamError(c, err)
		return
	}

	h.st.AddAuditLog("apikey", k.Name, "api.wait", acc.Email, 200, "matched")
	OK(c, res)
}

// GET /api/v1/emails/:email/messages/:id
func (h *OpenHandler) MessageDetail(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:read") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:read 权限")
		return
	}
	acc, ok := h.checkAccountAccess(c, k, c.Param("email"))
	if !ok {
		return
	}

	msgID := c.Param("id")
	opts := graph.MessageDetailOptions{
		MarkAsRead:         c.DefaultQuery("mark_as_read", "false") == "true",
		IncludeAttachments: c.DefaultQuery("include_attachments", "false") == "true",
		ExtractCode:        c.DefaultQuery("extract_code", "true") != "false",
		CodeRegex:          c.Query("code_regex"),
		ExtractLinks:       c.DefaultQuery("extract_links", "true") != "false",
	}

	msg, err := h.graphEng.GetMessageDetailWithOptions(c.Request.Context(), acc.Email, msgID, opts)
	if err != nil {
		h.st.AddAuditLog("apikey", k.Name, "api.message_detail", acc.Email, 502, err.Error())
		handleGraphUpstreamError(c, err)
		return
	}
	h.st.AddAuditLog("apikey", k.Name, "api.message_detail", acc.Email, 200, "id="+msgID)
	OK(c, msg)
}

// POST /api/v1/emails/:email/send
func (h *OpenHandler) SendByEmail(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:send") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:send 权限")
		return
	}
	acc, ok := h.checkAccountAccess(c, k, c.Param("email"))
	if !ok {
		return
	}

	var req graph.SendMailRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	res, err := h.graphEng.SendMail(c.Request.Context(), acc.Email, req, false)
	if err != nil {
		handleGraphUpstreamError(c, err)
		return
	}
	h.st.AddAuditLog("apikey", k.Name, "api.send", acc.Email, 200, req.Subject)
	OK(c, res)
}

// POST /api/v1/emails/send
func (h *OpenHandler) SendAutoSelect(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:send") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:send 权限")
		return
	}

	var body struct {
		Group               string `json:"group"`
		RequireSendVerified bool   `json:"require_send_verified"`
		graph.SendMailRequest
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}

	var gid *int64
	if strings.TrimSpace(body.Group) != "" {
		g, err := h.st.GetGroupByNameOrID(body.Group)
		if err != nil {
			Err(c, http.StatusNotFound, 40401, "分组不存在")
			return
		}
		if !auth.IsGroupAllowed(k, g.ID) {
			Err(c, http.StatusForbidden, 40301, "API Key 无权访问该分组")
			return
		}
		gid = &g.ID
	} else if len(k.AllowedGroupIDs) > 0 {
		gid = &k.AllowedGroupIDs[0]
	}

	settings, _ := h.st.GetSettings()
	acc, err := h.st.SelectAutoSendAccount(gid, body.RequireSendVerified, settings.SendHourlyLimit, settings.SendDailyLimit)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			Err(c, http.StatusNotFound, 40402, "当前条件下无具备发件权限的可用邮箱")
			return
		}
		Err(c, http.StatusTooManyRequests, 42901, err.Error())
		return
	}

	res, err := h.graphEng.SendMail(c.Request.Context(), acc.Email, body.SendMailRequest, false)
	if err != nil {
		handleGraphUpstreamError(c, err)
		return
	}
	h.st.AddAuditLog("apikey", k.Name, "api.send_auto", acc.Email, 200, body.Subject)
	OK(c, res)
}

// POST /api/v1/emails/:email/check
func (h *OpenHandler) CheckAccount(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:manage") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:manage 权限")
		return
	}
	acc, ok := h.checkAccountAccess(c, k, c.Param("email"))
	if !ok {
		return
	}
	var body struct {
		Mode           string `json:"mode"`
		ProbeRecipient string `json:"probe_recipient"`
	}
	_ = c.ShouldBindJSON(&body)
	res := h.graphEng.ProbeAccount(c.Request.Context(), acc.Email, body.Mode, body.ProbeRecipient, nil, "")
	h.st.AddAuditLog("apikey", k.Name, "api.check", acc.Email, 200, res.SendVerifyStatus)
	OK(c, res)
}

// POST /api/v1/emails/:email/refresh-token
func (h *OpenHandler) RefreshToken(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:manage") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:manage 权限")
		return
	}
	acc, ok := h.checkAccountAccess(c, k, c.Param("email"))
	if !ok {
		return
	}
	_, updated, err := h.graphEng.EnsureAccessToken(c.Request.Context(), acc, true, nil, "")
	if err != nil {
		handleGraphUpstreamError(c, err)
		return
	}
	OK(c, gin.H{
		"email":              updated.Email,
		"status":             updated.Status,
		"can_read":           updated.CanRead,
		"can_send":           updated.CanSend,
		"send_verify_status": updated.SendVerifyStatus,
		"granted_scopes":     updated.GrantedScopes,
		"last_refreshed_at":  updated.LastRefreshedAt,
	})
}

// POST /api/v1/emails/import
func (h *OpenHandler) Import(c *gin.Context) {
	k := getAPIKey(c)
	if !auth.HasPermission(k, "emails:manage") {
		Err(c, http.StatusForbidden, 40301, "API Key 缺少 emails:manage 权限")
		return
	}
	var body struct {
		Raw            string `json:"raw"`
		Group          string `json:"group"`
		Separator      string `json:"separator"`
		ConflictPolicy string `json:"conflict_policy"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		Err(c, http.StatusBadRequest, 40001, "请求参数无效")
		return
	}
	gid := int64(1)
	if strings.TrimSpace(body.Group) != "" {
		g, err := h.st.GetGroupByNameOrID(body.Group)
		if err != nil {
			Err(c, http.StatusNotFound, 40401, "目标分组不存在")
			return
		}
		gid = g.ID
	}
	if !auth.IsGroupAllowed(k, gid) {
		Err(c, http.StatusForbidden, 40301, "API Key 无权导入到该分组")
		return
	}

	items, parseErrs := graph.ParseImportRaw(body.Raw, body.Separator)
	if len(items) == 0 {
		msg := "未解析到有效邮箱"
		if len(parseErrs) > 0 {
			msg = parseErrs[0]
		}
		Err(c, http.StatusBadRequest, 40001, msg)
		return
	}
	stats, err := h.st.ImportAccounts(items, gid, body.ConflictPolicy)
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, gin.H{
		"imported":    stats.Imported,
		"updated":     stats.Updated,
		"skipped":     stats.Skipped,
		"error_count": len(parseErrs),
		"errors":      parseErrs,
	})
}

// GET /api/v1/groups
func (h *OpenHandler) Groups(c *gin.Context) {
	k := getAPIKey(c)
	groups, err := h.st.ListGroups(c.Query("service"))
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	filtered := make([]store.Group, 0, len(groups))
	for _, g := range groups {
		if auth.IsGroupAllowed(k, g.ID) {
			filtered = append(filtered, g)
		}
	}
	OK(c, filtered)
}

// GET /api/v1/services
func (h *OpenHandler) Services(c *gin.Context) {
	k := getAPIKey(c)
	list, err := h.st.ListServiceTypes(true)
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	filtered := make([]store.ServiceType, 0, len(list))
	for _, st := range list {
		if auth.IsServiceAllowed(k, st.Code) {
			filtered = append(filtered, st)
		}
	}
	OK(c, filtered)
}

// GET /api/v1/pool/stats
func (h *OpenHandler) Stats(c *gin.Context) {
	k := getAPIKey(c)
	var gid *int64
	if raw := strings.TrimSpace(c.Query("group")); raw != "" {
		g, err := h.st.GetGroupByNameOrID(raw)
		if err != nil {
			Err(c, http.StatusNotFound, 40401, "分组不存在")
			return
		}
		if !auth.IsGroupAllowed(k, g.ID) {
			Err(c, http.StatusForbidden, 40301, "API Key 无权访问该分组")
			return
		}
		gid = &g.ID
	}
	res, err := h.st.GetServiceStockSummary(c.Query("service"), gid)
	if err != nil {
		Err(c, http.StatusInternalServerError, 50000, err.Error())
		return
	}
	OK(c, res)
}
