package graph

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"hotmailhub/internal/proxy"
	"hotmailhub/internal/store"
)

const (
	TokenEndpoint   = "https://login.microsoftonline.com/consumers/oauth2/v2.0/token"
	GraphAPIBase    = "https://graph.microsoft.com/v1.0"
	ScopeFullMail   = "https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send offline_access"
	ScopeReadOnlyRW = "https://graph.microsoft.com/Mail.ReadWrite offline_access"
)

var (
	ErrSendPermissionDenied = errors.New("账号缺少 Mail.Send 权限或被微软限制发件")
	ErrSendRateLimited      = errors.New("已达到单邮箱每小时或每日发件上限")
	ErrInvalidCursor        = errors.New("无效的 cursor 分页游标")
)

type Engine struct {
	st        *store.Store
	proxyEng  *proxy.Engine
	tokenURL  string
	graphBase string
	lockMu    sync.Mutex
	emailLock map[string]*sync.Mutex
}

func NewEngine(st *store.Store, proxyEng *proxy.Engine) *Engine {
	return &Engine{
		st:        st,
		proxyEng:  proxyEng,
		tokenURL:  TokenEndpoint,
		graphBase: GraphAPIBase,
		emailLock: make(map[string]*sync.Mutex),
	}
}

// SetEndpoints allows unit tests to point at httptest servers.
func (e *Engine) SetEndpoints(tokenURL, graphBase string) {
	if tokenURL != "" {
		e.tokenURL = strings.TrimRight(tokenURL, "/")
	}
	if graphBase != "" {
		e.graphBase = strings.TrimRight(graphBase, "/")
	}
}

func (e *Engine) lockForEmail(email string) *sync.Mutex {
	key := strings.ToLower(strings.TrimSpace(email))
	e.lockMu.Lock()
	defer e.lockMu.Unlock()
	m, ok := e.emailLock[key]
	if !ok {
		m = &sync.Mutex{}
		e.emailLock[key] = m
	}
	return m
}

// IsPermanentHotmailError distinguishes genuine credential/account failures
// from transient 429 rate-limits, timeouts, or proxy glitches.
func IsPermanentHotmailError(errMsg string) bool {
	lower := strings.ToLower(strings.TrimSpace(errMsg))
	if lower == "" {
		return false
	}
	// Strip Microsoft diagnostic suffixes (Trace ID / Correlation ID / Timestamp)
	// so random hex substrings like "429" inside UUIDs never masquerade as HTTP 429.
	for _, marker := range []string{"trace id:", "correlation id:", "timestamp:"} {
		if idx := strings.Index(lower, marker); idx >= 0 {
			lower = strings.TrimSpace(lower[:idx])
		}
	}
	// Explicit permanent OAuth2 / AAD error codes take highest precedence.
	for _, explicitPerm := range []string{
		"invalid_grant",
		"interaction_required",
		"invalid_client",
		"unauthorized_client",
		"aadsts70000",
		"aadsts50076",
		"aadsts50126",
		"aadsts50055",
	} {
		if strings.Contains(lower, explicitPerm) {
			return true
		}
	}
	for _, transient := range []string{
		"http 429",
		"status 429",
		"429 too many requests",
		"too many requests",
		"rate limit",
		"throttl",
		"http 502",
		"http 503",
		"http 504",
		"unexpected eof",
		": eof",
		" eof",
		"timeout",
		"connection reset",
		"broken pipe",
		"socks5",
		"server gave http response",
		"context canceled",
		"context deadline",
	} {
		if strings.Contains(lower, transient) {
			return false
		}
	}
	for _, perm := range []string{
		"unauthorized",
		"微软令牌刷新失败",
		"graph 返回 http 400",
		"graph 返回 http 401",
		"graph 返回 http 403",
	} {
		if strings.Contains(lower, perm) {
			return true
		}
	}
	return false
}

func isScopeFallbackError(errMsg string) bool {
	lower := strings.ToLower(errMsg)
	for _, s := range []string{"invalid_scope", "consent_required", "aadsts65001", "aadsts70011"} {
		if strings.Contains(lower, s) {
			return true
		}
	}
	return false
}

func parseScopes(scopeStr string) (canRead, canSend bool) {
	lower := strings.ToLower(scopeStr)
	if strings.Contains(lower, "mail.readwrite") || strings.Contains(lower, "mail.read") {
		canRead = true
	}
	if strings.Contains(lower, "mail.send") {
		canSend = true
	}
	return canRead, canSend
}

type tokenResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	Scope        string `json:"scope"`
	ExpiresIn    int    `json:"expires_in"`
	Error        string `json:"error"`
	ErrorDesc    string `json:"error_description"`
}

func (e *Engine) requestToken(ctx context.Context, acc *store.Account, scope string, overrideProxyID *int64, forceProxyMode string) (tokenResponse, error) {
	form := url.Values{}
	form.Set("client_id", acc.ClientID)
	form.Set("grant_type", "refresh_token")
	form.Set("refresh_token", acc.RefreshToken)
	form.Set("scope", scope)

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.tokenURL, strings.NewReader(form.Encode()))
	if err != nil {
		return tokenResponse{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	hc := e.proxyEng.HTTPClientForAccount(acc, overrideProxyID, forceProxyMode, 45*time.Second)
	resp, err := hc.Do(req)
	if err != nil {
		return tokenResponse{}, err
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(resp.Body)
	var parsed tokenResponse
	_ = json.Unmarshal(raw, &parsed)
	if resp.StatusCode >= 400 || parsed.AccessToken == "" {
		msg := parsed.ErrorDesc
		if msg == "" {
			msg = parsed.Error
		}
		if msg == "" {
			msg = string(raw)
		}
		return parsed, fmt.Errorf("微软令牌刷新失败 (HTTP %d): %s", resp.StatusCode, msg)
	}
	return parsed, nil
}

// EnsureAccessToken returns a valid access token, using cache if valid or refreshing under a per-email mutex.
func (e *Engine) EnsureAccessToken(ctx context.Context, acc *store.Account, forceRefresh bool, overrideProxyID *int64, forceProxyMode string) (string, *store.Account, error) {
	mu := e.lockForEmail(acc.Email)
	mu.Lock()
	defer mu.Unlock()

	// Re-fetch fresh account row under lock so concurrent callers reuse rotated tokens.
	if fresh, err := e.st.GetAccountByEmail(acc.Email); err == nil && fresh != nil {
		acc = fresh
	}

	if !forceRefresh && acc.AccessToken != "" && acc.AccessTokenExpiresAt != "" {
		exp := store.ParseISO(acc.AccessTokenExpiresAt)
		if !exp.IsZero() && exp.After(time.Now().UTC().Add(5*time.Minute)) {
			return acc.AccessToken, acc, nil
		}
	}

	tr, err := e.requestToken(ctx, acc, ScopeFullMail, overrideProxyID, forceProxyMode)
	usedScope := ScopeFullMail
	if err != nil && isScopeFallbackError(err.Error()) {
		tr2, err2 := e.requestToken(ctx, acc, ScopeReadOnlyRW, overrideProxyID, forceProxyMode)
		if err2 == nil {
			tr = tr2
			err = nil
			usedScope = ScopeReadOnlyRW
		} else {
			err = err2
		}
	}

	if err != nil {
		errMsg := err.Error()
		if IsPermanentHotmailError(errMsg) {
			_ = e.st.UpdateAccountTokensAndHealth(
				acc.Email, "", "", "", "", acc.CanRead, acc.CanSend,
				acc.SendVerifyStatus, acc.LastSendError,
				store.StatusError, "permanent", errMsg, false, false,
			)
		} else {
			_ = e.st.UpdateAccountTokensAndHealth(
				acc.Email, "", acc.AccessToken, acc.AccessTokenExpiresAt, acc.GrantedScopes,
				acc.CanRead, acc.CanSend, acc.SendVerifyStatus, acc.LastSendError,
				"", "transient", errMsg, false, false,
			)
		}
		return "", acc, err
	}

	granted := strings.TrimSpace(tr.Scope)
	if granted == "" {
		granted = usedScope
	}
	canRead, canSend := parseScopes(granted)
	if !canRead {
		canRead = true
	}

	sendVerify := acc.SendVerifyStatus
	if canSend {
		if sendVerify == "" || sendVerify == store.SendVerifyUnknown || sendVerify == store.SendVerifyNoScope {
			sendVerify = store.SendVerifyScopeOK
		}
	} else {
		sendVerify = store.SendVerifyNoScope
	}

	expiresIn := tr.ExpiresIn
	if expiresIn <= 0 {
		expiresIn = 3600
	}
	expISO := time.Now().UTC().Add(time.Duration(expiresIn) * time.Second).Format(time.RFC3339)

	newRT := acc.RefreshToken
	if strings.TrimSpace(tr.RefreshToken) != "" {
		newRT = strings.TrimSpace(tr.RefreshToken)
	}

	nextStatus := acc.Status
	if nextStatus == "" || nextStatus == store.StatusUnchecked || nextStatus == store.StatusError {
		nextStatus = store.StatusAvailable
	}

	_ = e.st.UpdateAccountTokensAndHealth(
		acc.Email, newRT, tr.AccessToken, expISO, granted,
		canRead, canSend, sendVerify, acc.LastSendError,
		nextStatus, "", "", false, true,
	)

	if updated, gerr := e.st.GetAccountByEmail(acc.Email); gerr == nil && updated != nil {
		acc = updated
	} else {
		acc.RefreshToken = newRT
		acc.AccessToken = tr.AccessToken
		acc.AccessTokenExpiresAt = expISO
		acc.GrantedScopes = granted
		acc.CanRead = canRead
		acc.CanSend = canSend
		acc.SendVerifyStatus = sendVerify
		acc.Status = nextStatus
	}

	return tr.AccessToken, acc, nil
}

type graphMessage struct {
	ID                string `json:"id"`
	Subject           string `json:"subject"`
	BodyPreview       string `json:"bodyPreview"`
	ReceivedDateTime  string `json:"receivedDateTime"`
	IsRead            bool   `json:"isRead"`
	HasAttachments    bool   `json:"hasAttachments"`
	ParentFolderID    string `json:"parentFolderId"`
	InternetMessageID string `json:"internetMessageId"`
	From              struct {
		EmailAddress struct {
			Name    string `json:"name"`
			Address string `json:"address"`
		} `json:"emailAddress"`
	} `json:"from"`
	ToRecipients []struct {
		EmailAddress struct {
			Address string `json:"address"`
		} `json:"emailAddress"`
	} `json:"toRecipients"`
	CcRecipients []struct {
		EmailAddress struct {
			Address string `json:"address"`
		} `json:"emailAddress"`
	} `json:"ccRecipients"`
	BccRecipients []struct {
		EmailAddress struct {
			Address string `json:"address"`
		} `json:"emailAddress"`
	} `json:"bccRecipients"`
	Body struct {
		ContentType string `json:"contentType"`
		Content     string `json:"content"`
	} `json:"body"`
}

type MailAttachmentMeta struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	ContentType string `json:"content_type"`
	Size        int64  `json:"size"`
	IsInline    bool   `json:"is_inline"`
}

type MailMessage struct {
	ID                string               `json:"id"`
	Folder            string               `json:"folder"`
	Subject           string               `json:"subject"`
	From              string               `json:"from"`
	FromName          string               `json:"from_name,omitempty"`
	To                []string             `json:"to,omitempty"`
	Cc                []string             `json:"cc,omitempty"`
	Bcc               []string             `json:"bcc,omitempty"`
	InternetMessageID string               `json:"internet_message_id,omitempty"`
	ReceivedAt        string               `json:"received_at"`
	IsRead            bool                 `json:"is_read"`
	HasAttachments    bool                 `json:"has_attachments"`
	Attachments       []MailAttachmentMeta `json:"attachments,omitempty"`
	Preview           string           `json:"preview"`
	BodyType          string           `json:"body_type,omitempty"`
	Body              string           `json:"body,omitempty"`
	BodyText          string           `json:"body_text,omitempty"`
	ExtractedCodes    []string         `json:"extracted_codes"`
	ExtractedLinks    []string         `json:"extracted_links"`
}

type FetchOptions struct {
	Folder       string
	Limit        int
	Cursor       string
	Skip         int
	FetchAll     bool
	MaxTotal     int
	UnreadOnly   bool
	Since        time.Time
	Sender       string
	Keyword      string
	IncludeBody  bool
	ExtractCode  bool
	CodeRegex    string
	ExtractLinks bool
	ProxyID      *int64
	ProxyMode    string
}

type FetchMessagesPageResult struct {
	Messages   []MailMessage `json:"messages"`
	HasMore    bool          `json:"has_more"`
	NextCursor string        `json:"next_cursor,omitempty"`
	Pages      int           `json:"pages"`
}

type MessageDetailOptions struct {
	MarkAsRead         bool
	IncludeAttachments bool
	ExtractCode        bool
	CodeRegex          string
	ExtractLinks       bool
}

func (e *Engine) doGraphRequest(ctx context.Context, acc *store.Account, method, fullURL string, payload any) ([]byte, int, error) {
	token, updatedAcc, err := e.EnsureAccessToken(ctx, acc, false, nil, "")
	if err != nil {
		return nil, 0, err
	}
	acc = updatedAcc

	var bodyBytes []byte
	if payload != nil {
		bodyBytes, err = json.Marshal(payload)
		if err != nil {
			return nil, 0, err
		}
	}

	for attempt := 0; attempt < 2; attempt++ {
		var bodyReader io.Reader
		if bodyBytes != nil {
			bodyReader = bytes.NewReader(bodyBytes)
		}
		req, err := http.NewRequestWithContext(ctx, method, fullURL, bodyReader)
		if err != nil {
			return nil, 0, err
		}
		req.Header.Set("Authorization", "Bearer "+token)
		if bodyBytes != nil {
			req.Header.Set("Content-Type", "application/json")
		}

		hc := e.proxyEng.HTTPClientForAccount(acc, nil, "", 45*time.Second)
		resp, err := hc.Do(req)
		if err != nil {
			return nil, 0, err
		}
		raw, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 {
			tok2, acc2, rerr := e.EnsureAccessToken(ctx, acc, true, nil, "")
			if rerr != nil {
				return nil, http.StatusUnauthorized, rerr
			}
			token = tok2
			acc = acc2
			continue
		}
		if resp.StatusCode >= 400 {
			errMsg := fmt.Sprintf("Graph 返回 HTTP %d：%.300s", resp.StatusCode, string(raw))
			if resp.StatusCode == 401 || resp.StatusCode == 403 {
				_ = e.st.UpdateAccountTokensAndHealth(acc.Email, "", "", "", acc.GrantedScopes, acc.CanRead, acc.CanSend, acc.SendVerifyStatus, acc.LastSendError, store.StatusError, "permanent", errMsg, false, false)
			}
			return nil, resp.StatusCode, errors.New(errMsg)
		}
		return raw, resp.StatusCode, nil
	}
	return nil, 401, errors.New("Graph 返回 HTTP 401")
}

func (e *Engine) doGraphGET(ctx context.Context, acc *store.Account, fullURL string) ([]byte, int, error) {
	return e.doGraphRequest(ctx, acc, http.MethodGet, fullURL, nil)
}

func (e *Engine) doGraphPATCH(ctx context.Context, acc *store.Account, fullURL string, payload any) ([]byte, int, error) {
	return e.doGraphRequest(ctx, acc, http.MethodPatch, fullURL, payload)
}

func (e *Engine) isValidGraphURL(rawURL string) bool {
	if rawURL == "" || strings.ContainsAny(rawURL, "\r\n") {
		return false
	}
	return strings.HasPrefix(rawURL, e.graphBase+"/")
}

func encodeCursor(nextLink string) string {
	if nextLink == "" {
		return ""
	}
	return base64.RawURLEncoding.EncodeToString([]byte(nextLink))
}

func (e *Engine) decodeCursor(cursor string) (string, error) {
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(cursor))
	if err != nil {
		return "", ErrInvalidCursor
	}
	target := string(raw)
	if !e.isValidGraphURL(target) {
		return "", ErrInvalidCursor
	}
	return target, nil
}

func resolveFolderPath(folder string) (string, string) {
	switch strings.ToLower(strings.TrimSpace(folder)) {
	case "inbox":
		return "/me/mailFolders/inbox/messages", "inbox"
	case "junk", "junkemail":
		return "/me/mailFolders/junkemail/messages", "junkemail"
	case "sent", "sentitems":
		return "/me/mailFolders/sentitems/messages", "sentitems"
	case "drafts":
		return "/me/mailFolders/drafts/messages", "drafts"
	default:
		return "/me/messages", "all"
	}
}

func (e *Engine) FetchMessagesPage(ctx context.Context, email string, opts FetchOptions) (*FetchMessagesPageResult, error) {
	acc, err := e.st.GetAccountByEmail(email)
	if err != nil {
		return nil, err
	}
	if opts.Limit <= 0 {
		opts.Limit = 20
	}
	if opts.Limit > 100 {
		opts.Limit = 100
	}

	_, folderLabel := resolveFolderPath(opts.Folder)

	var currentURL string
	if c := strings.TrimSpace(opts.Cursor); c != "" {
		currentURL, err = e.decodeCursor(c)
		if err != nil {
			return nil, err
		}
	} else {
		pathSeg, _ := resolveFolderPath(opts.Folder)
		selectFields := "id,subject,bodyPreview,receivedDateTime,from,toRecipients,isRead,hasAttachments,parentFolderId"
		if opts.IncludeBody || opts.ExtractCode || opts.ExtractLinks || strings.TrimSpace(opts.Keyword) != "" {
			selectFields = "id,subject,bodyPreview,body,receivedDateTime,from,toRecipients,isRead,hasAttachments,parentFolderId"
		}
		currentURL = fmt.Sprintf("%s%s?$top=%d&$select=%s&$orderby=receivedDateTime%%20desc",
			e.graphBase, pathSeg, opts.Limit, selectFields)
		if opts.UnreadOnly {
			currentURL += "&$filter=isRead%20eq%20false"
		}
		if opts.Skip > 0 {
			currentURL += fmt.Sprintf("&$skip=%d", opts.Skip)
		}
	}

	maxTotal := opts.MaxTotal
	if opts.FetchAll {
		if maxTotal <= 0 {
			maxTotal = 200
		}
		if maxTotal > 500 {
			maxTotal = 500
		}
	}

	senderNeedle := strings.ToLower(strings.TrimSpace(opts.Sender))
	kwNeedle := strings.ToLower(strings.TrimSpace(opts.Keyword))

	const maxPages = 15
	out := make([]MailMessage, 0, opts.Limit)
	pages := 0
	var nextCursor string
	hasMore := false

	for currentURL != "" {
		raw, _, err := e.doGraphGET(ctx, acc, currentURL)
		if err != nil {
			return nil, err
		}
		pages++

		var list struct {
			Value    []graphMessage `json:"value"`
			NextLink string         `json:"@odata.nextLink"`
		}
		if err := json.Unmarshal(raw, &list); err != nil {
			return nil, err
		}

		reachedSinceCutoff := false
		truncatedByMaxTotal := false
		for _, gm := range list.Value {
			if !opts.Since.IsZero() && gm.ReceivedDateTime != "" {
				if t, perr := time.Parse(time.RFC3339, gm.ReceivedDateTime); perr == nil && t.Before(opts.Since) {
					reachedSinceCutoff = true
					continue
				}
			}
			fromAddr := gm.From.EmailAddress.Address
			if senderNeedle != "" && !strings.Contains(strings.ToLower(fromAddr+" "+gm.From.EmailAddress.Name), senderNeedle) {
				continue
			}
			plainBody := StripHTML(gm.Body.Content)
			if kwNeedle != "" {
				hay := strings.ToLower(gm.Subject + " " + gm.BodyPreview + " " + plainBody)
				if !strings.Contains(hay, kwNeedle) {
					continue
				}
			}

			msg := toMailMessage(gm, folderLabel, opts.IncludeBody, opts.ExtractCode, opts.CodeRegex, opts.ExtractLinks)
			out = append(out, msg)
			if opts.FetchAll && len(out) >= maxTotal {
				truncatedByMaxTotal = true
				break
			}
		}

		nextURL := strings.TrimSpace(list.NextLink)
		if !e.isValidGraphURL(nextURL) {
			nextURL = ""
		}

		if !opts.FetchAll {
			if nextURL != "" {
				hasMore = true
				nextCursor = encodeCursor(nextURL)
			}
			break
		}

		if reachedSinceCutoff {
			break
		}
		if truncatedByMaxTotal {
			if nextURL != "" {
				hasMore = true
				nextCursor = encodeCursor(nextURL)
			} else {
				hasMore = true
			}
			break
		}
		if nextURL == "" {
			break
		}
		if pages >= maxPages {
			hasMore = true
			nextCursor = encodeCursor(nextURL)
			break
		}
		currentURL = nextURL
	}

	return &FetchMessagesPageResult{
		Messages:   out,
		HasMore:    hasMore,
		NextCursor: nextCursor,
		Pages:      pages,
	}, nil
}

func (e *Engine) FetchMessages(ctx context.Context, email string, opts FetchOptions) ([]MailMessage, error) {
	if opts.Limit <= 0 || opts.Limit > 50 {
		if opts.Limit <= 0 {
			opts.Limit = 10
		}
	}
	res, err := e.FetchMessagesPage(ctx, email, opts)
	if err != nil {
		return nil, err
	}
	return res.Messages, nil
}

func (e *Engine) GetMessageDetailWithOptions(ctx context.Context, email, messageID string, opts MessageDetailOptions) (*MailMessage, error) {
	acc, err := e.st.GetAccountByEmail(email)
	if err != nil {
		return nil, err
	}
	escapedID := url.PathEscape(messageID)
	u := fmt.Sprintf("%s/me/messages/%s?$select=id,subject,bodyPreview,body,receivedDateTime,from,toRecipients,ccRecipients,bccRecipients,isRead,hasAttachments,parentFolderId,internetMessageId",
		e.graphBase, escapedID)
	raw, _, err := e.doGraphGET(ctx, acc, u)
	if err != nil {
		return nil, err
	}
	var gm graphMessage
	if err := json.Unmarshal(raw, &gm); err != nil {
		return nil, err
	}
	msg := toMailMessage(gm, "all", true, opts.ExtractCode, opts.CodeRegex, opts.ExtractLinks)

	if opts.IncludeAttachments && gm.HasAttachments {
		attURL := fmt.Sprintf("%s/me/messages/%s/attachments?$select=id,name,contentType,size,isInline", e.graphBase, escapedID)
		if attRaw, _, aerr := e.doGraphGET(ctx, acc, attURL); aerr == nil {
			var attList struct {
				Value []struct {
					ID          string `json:"id"`
					Name        string `json:"name"`
					ContentType string `json:"contentType"`
					Size        int64  `json:"size"`
					IsInline    bool   `json:"isInline"`
				} `json:"value"`
			}
			if json.Unmarshal(attRaw, &attList) == nil {
				atts := make([]MailAttachmentMeta, 0, len(attList.Value))
				for _, a := range attList.Value {
					atts = append(atts, MailAttachmentMeta{
						ID:          a.ID,
						Name:        a.Name,
						ContentType: a.ContentType,
						Size:        a.Size,
						IsInline:    a.IsInline,
					})
				}
				msg.Attachments = atts
			}
		}
	}

	if opts.MarkAsRead && !gm.IsRead {
		patchURL := fmt.Sprintf("%s/me/messages/%s", e.graphBase, escapedID)
		if _, _, perr := e.doGraphPATCH(ctx, acc, patchURL, map[string]bool{"isRead": true}); perr == nil {
			msg.IsRead = true
		}
	}

	return &msg, nil
}

func (e *Engine) GetMessageDetail(ctx context.Context, email, messageID string) (*MailMessage, error) {
	return e.GetMessageDetailWithOptions(ctx, email, messageID, MessageDetailOptions{
		ExtractCode:  true,
		ExtractLinks: true,
	})
}

func extractRecipientAddresses(list []struct {
	EmailAddress struct {
		Address string `json:"address"`
	} `json:"emailAddress"`
}) []string {
	var out []string
	for _, r := range list {
		if r.EmailAddress.Address != "" {
			out = append(out, r.EmailAddress.Address)
		}
	}
	return out
}

func toMailMessage(gm graphMessage, folderLabel string, includeBody, extractCode bool, codeRegex string, extractLinks bool) MailMessage {
	tos := extractRecipientAddresses(gm.ToRecipients)
	ccs := extractRecipientAddresses(gm.CcRecipients)
	bccs := extractRecipientAddresses(gm.BccRecipients)

	textForExtract := gm.Subject + " " + gm.BodyPreview + " " + gm.Body.Content
	var codes []string
	if extractCode {
		codes = ExtractCodes(textForExtract, codeRegex)
	} else {
		codes = []string{}
	}
	var links []string
	if extractLinks {
		links = ExtractLinks(gm.BodyPreview + " " + gm.Body.Content)
	} else {
		links = []string{}
	}

	msg := MailMessage{
		ID:                gm.ID,
		Folder:            folderLabel,
		Subject:           gm.Subject,
		From:              gm.From.EmailAddress.Address,
		FromName:          gm.From.EmailAddress.Name,
		To:                tos,
		Cc:                ccs,
		Bcc:               bccs,
		InternetMessageID: gm.InternetMessageID,
		ReceivedAt:        gm.ReceivedDateTime,
		IsRead:            gm.IsRead,
		HasAttachments:    gm.HasAttachments,
		Preview:           gm.BodyPreview,
		ExtractedCodes:    codes,
		ExtractedLinks:    links,
	}
	if includeBody {
		msg.BodyType = gm.Body.ContentType
		msg.Body = gm.Body.Content
		msg.BodyText = StripHTML(gm.Body.Content)
	}
	return msg
}

type WaitOptions struct {
	Folder          string   `json:"folder"`
	Since           string   `json:"since"`
	ClockSkewSec    int      `json:"clock_skew_sec"`
	TimeoutSec      int      `json:"timeout_sec"`
	PollIntervalSec int      `json:"poll_interval_sec"`
	SenderContains  string   `json:"sender_contains"`
	SubjectContains string   `json:"subject_contains"`
	Keywords        []string `json:"keywords"`
	CodeRegex       string   `json:"code_regex"`
	RequireCode     bool     `json:"require_code"`
	RequireLink     bool     `json:"require_link"`
	IncludeBody     bool     `json:"include_body"`
}

type WaitResult struct {
	Matched bool        `json:"matched"`
	Code    string      `json:"code,omitempty"`
	Links   []string    `json:"links,omitempty"`
	Message MailMessage `json:"message"`
}

func (e *Engine) WaitForMail(ctx context.Context, email string, opts WaitOptions) (*WaitResult, error) {
	if opts.TimeoutSec <= 0 {
		opts.TimeoutSec = 60
	}
	if opts.TimeoutSec > 240 {
		opts.TimeoutSec = 240
	}
	if opts.PollIntervalSec <= 0 {
		opts.PollIntervalSec = 4
	}
	if opts.ClockSkewSec == 0 {
		opts.ClockSkewSec = 180
	}

	var sinceTime time.Time
	if strings.TrimSpace(opts.Since) != "" {
		sinceTime = store.ParseISO(opts.Since)
	}
	if !sinceTime.IsZero() && opts.ClockSkewSec > 0 {
		sinceTime = sinceTime.Add(-time.Duration(opts.ClockSkewSec) * time.Second)
	}

	deadline := time.Now().Add(time.Duration(opts.TimeoutSec) * time.Second)
	senderNeedle := strings.ToLower(strings.TrimSpace(opts.SenderContains))
	subjNeedle := strings.ToLower(strings.TrimSpace(opts.SubjectContains))

	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}

		msgs, err := e.FetchMessages(ctx, email, FetchOptions{
			Folder:       opts.Folder,
			Limit:        15,
			Since:        sinceTime,
			IncludeBody:  opts.IncludeBody,
			ExtractCode:  true,
			CodeRegex:    opts.CodeRegex,
			ExtractLinks: true,
		})
		if err != nil {
			if IsPermanentHotmailError(err.Error()) {
				return nil, err
			}
		} else {
			for _, m := range msgs {
				if senderNeedle != "" && !strings.Contains(strings.ToLower(m.From+" "+m.FromName), senderNeedle) {
					continue
				}
				if subjNeedle != "" && !strings.Contains(strings.ToLower(m.Subject), subjNeedle) {
					continue
				}
				if len(opts.Keywords) > 0 {
					hay := strings.ToLower(m.From + " " + m.Subject + " " + m.Preview + " " + m.BodyText)
					matchedKW := false
					for _, kw := range opts.Keywords {
						if k := strings.ToLower(strings.TrimSpace(kw)); k != "" && strings.Contains(hay, k) {
							matchedKW = true
							break
						}
					}
					if !matchedKW {
						continue
					}
				}
				if opts.RequireCode && len(m.ExtractedCodes) == 0 {
					continue
				}
				if opts.RequireLink && len(m.ExtractedLinks) == 0 {
					continue
				}
				code := ""
				if len(m.ExtractedCodes) > 0 {
					code = m.ExtractedCodes[0]
				}
				return &WaitResult{
					Matched: true,
					Code:    code,
					Links:   m.ExtractedLinks,
					Message: m,
				}, nil
			}
		}

		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Duration(opts.PollIntervalSec) * time.Second):
		}
	}
	return nil, context.DeadlineExceeded
}

type MailAttachment struct {
	Name          string `json:"name"`
	ContentType   string `json:"content_type"`
	ContentBase64 string `json:"content_base64"`
}

type SendMailRequest struct {
	To          []string         `json:"to"`
	CC          []string         `json:"cc"`
	BCC         []string         `json:"bcc"`
	Subject     string           `json:"subject"`
	ContentType string           `json:"content_type"` // text | html
	Content     string           `json:"content"`
	SaveToSent  *bool            `json:"save_to_sent"`
	Attachments []MailAttachment `json:"attachments"`
}

type SendMailResult struct {
	From   string   `json:"from"`
	To     []string `json:"to"`
	Status string   `json:"status"`
	SentAt string   `json:"sent_at"`
	LogID  int64    `json:"log_id"`
}

func (e *Engine) SendMail(ctx context.Context, email string, req SendMailRequest, bypassRateLimit bool) (*SendMailResult, error) {
	acc, err := e.st.GetAccountByEmail(email)
	if err != nil {
		return nil, err
	}
	if len(req.To) == 0 {
		return nil, errors.New("收件人 to 不能为空")
	}

	if !bypassRateLimit {
		settings, _ := e.st.GetSettings()
		hourly, daily := e.st.CountOutboundUsage(acc.Email)
		if settings.SendHourlyLimit > 0 && hourly >= settings.SendHourlyLimit {
			return nil, ErrSendRateLimited
		}
		if settings.SendDailyLimit > 0 && daily >= settings.SendDailyLimit {
			return nil, ErrSendRateLimited
		}
	}

	token, updatedAcc, err := e.EnsureAccessToken(ctx, acc, false, nil, "")
	if err != nil {
		return nil, err
	}
	acc = updatedAcc
	if !acc.CanSend {
		_, _ = e.st.AddMailLog(acc.ID, acc.Email, "outbound", strings.Join(req.To, ","), req.Subject, "failed", "missing Mail.Send scope")
		return nil, ErrSendPermissionDenied
	}

	ct := "Text"
	if strings.EqualFold(strings.TrimSpace(req.ContentType), "html") {
		ct = "HTML"
	}
	saveSent := true
	if req.SaveToSent != nil {
		saveSent = *req.SaveToSent
	}

	toRecips := make([]map[string]any, 0, len(req.To))
	for _, a := range req.To {
		if t := strings.TrimSpace(a); t != "" {
			toRecips = append(toRecips, map[string]any{"emailAddress": map[string]string{"address": t}})
		}
	}
	ccRecips := make([]map[string]any, 0, len(req.CC))
	for _, a := range req.CC {
		if t := strings.TrimSpace(a); t != "" {
			ccRecips = append(ccRecips, map[string]any{"emailAddress": map[string]string{"address": t}})
		}
	}
	bccRecips := make([]map[string]any, 0, len(req.BCC))
	for _, a := range req.BCC {
		if t := strings.TrimSpace(a); t != "" {
			bccRecips = append(bccRecips, map[string]any{"emailAddress": map[string]string{"address": t}})
		}
	}

	msgObj := map[string]any{
		"subject": req.Subject,
		"body": map[string]string{
			"contentType": ct,
			"content":     req.Content,
		},
		"toRecipients": toRecips,
	}
	if len(ccRecips) > 0 {
		msgObj["ccRecipients"] = ccRecips
	}
	if len(bccRecips) > 0 {
		msgObj["bccRecipients"] = bccRecips
	}
	if len(req.Attachments) > 0 {
		atts := make([]map[string]any, 0, len(req.Attachments))
		for _, att := range req.Attachments {
			atts = append(atts, map[string]any{
				"@odata.type":  "#microsoft.graph.fileAttachment",
				"name":         att.Name,
				"contentType":  att.ContentType,
				"contentBytes": att.ContentBase64,
			})
		}
		msgObj["attachments"] = atts
	}

	payload, _ := json.Marshal(map[string]any{
		"message":         msgObj,
		"saveToSentItems": saveSent,
	})

	for attempt := 0; attempt < 2; attempt++ {
		httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, e.graphBase+"/me/sendMail", bytes.NewReader(payload))
		if err != nil {
			return nil, err
		}
		httpReq.GetBody = func() (io.ReadCloser, error) {
			return io.NopCloser(bytes.NewReader(payload)), nil
		}
		httpReq.Header.Set("Authorization", "Bearer "+token)
		httpReq.Header.Set("Content-Type", "application/json")

		hc := e.proxyEng.HTTPClientForAccount(acc, nil, "", 45*time.Second)
		resp, err := hc.Do(httpReq)
		if err != nil {
			_, _ = e.st.AddMailLog(acc.ID, acc.Email, "outbound", strings.Join(req.To, ","), req.Subject, "failed", err.Error())
			return nil, err
		}
		raw, _ := io.ReadAll(resp.Body)
		resp.Body.Close()

		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 {
			tok2, acc2, rerr := e.EnsureAccessToken(ctx, acc, true, nil, "")
			if rerr != nil {
				return nil, rerr
			}
			token = tok2
			acc = acc2
			continue
		}

		if resp.StatusCode == http.StatusAccepted || resp.StatusCode == http.StatusOK || resp.StatusCode == http.StatusNoContent {
			_ = e.st.UpdateAccountSendStatus(acc.Email, store.SendVerifyVerified, "")
			logID, _ := e.st.AddMailLog(acc.ID, acc.Email, "outbound", strings.Join(req.To, ","), req.Subject, "sent", "")
			return &SendMailResult{
				From:   acc.Email,
				To:     req.To,
				Status: "sent",
				SentAt: store.NowISO(),
				LogID:  logID,
			}, nil
		}

		errMsg := fmt.Sprintf("Graph sendMail 返回 HTTP %d: %.300s", resp.StatusCode, string(raw))
		_, _ = e.st.AddMailLog(acc.ID, acc.Email, "outbound", strings.Join(req.To, ","), req.Subject, "failed", errMsg)

		if resp.StatusCode == http.StatusForbidden || strings.Contains(strings.ToLower(string(raw)), "accessdenied") || strings.Contains(strings.ToLower(string(raw)), "sendasdenied") {
			_ = e.st.UpdateAccountSendStatus(acc.Email, store.SendVerifySendBlocked, errMsg)
			return nil, fmt.Errorf("%w: %s", ErrSendPermissionDenied, errMsg)
		}
		return nil, errors.New(errMsg)
	}
	return nil, errors.New("sendMail failed")
}

type ProbeResult struct {
	OK               bool   `json:"ok"`
	Email            string `json:"email"`
	AccountStatus    string `json:"account_status"`
	CanRead          bool   `json:"can_read"`
	CanSend          bool   `json:"can_send"`
	SendVerifyStatus string `json:"send_verify_status"`
	GrantedScopes    string `json:"granted_scopes"`
	MessageCount     int    `json:"message_count"`
	LatestSubject    string `json:"latest_subject"`
	Message          string `json:"message"`
	Error            string `json:"error,omitempty"`
}

// ProbeAccount tests token validity, inbox readability, and optional real send probe.
// mode: "token" | "inbox" | "send_probe"
func (e *Engine) ProbeAccount(ctx context.Context, email, mode, probeRecipient string, overrideProxyID *int64, forceProxyMode string) ProbeResult {
	acc, err := e.st.GetAccountByEmail(email)
	if err != nil {
		return ProbeResult{OK: false, Email: email, Error: err.Error(), Message: "邮箱不存在"}
	}

	_, updatedAcc, err := e.EnsureAccessToken(ctx, acc, true, overrideProxyID, forceProxyMode)
	if err != nil {
		e.st.TouchAccountChecked(acc.Email)
		st := store.StatusAvailable
		if updatedAcc != nil {
			st = updatedAcc.Status
		}
		return ProbeResult{
			OK:               false,
			Email:            acc.Email,
			AccountStatus:    st,
			CanRead:          acc.CanRead,
			CanSend:          acc.CanSend,
			SendVerifyStatus: acc.SendVerifyStatus,
			Error:            err.Error(),
			Message:          fmt.Sprintf("%s 刷新令牌失败: %v", acc.Email, err),
		}
	}
	acc = updatedAcc

	msgCount := 0
	latestSubj := ""

	if mode == "" || mode == "inbox" || mode == "send_probe" {
		msgs, ferr := e.FetchMessages(ctx, acc.Email, FetchOptions{Folder: "all", Limit: 5})
		if ferr != nil {
			if IsPermanentHotmailError(ferr.Error()) {
				_ = e.st.UpdateAccountTokensAndHealth(acc.Email, "", "", "", acc.GrantedScopes, acc.CanRead, acc.CanSend, acc.SendVerifyStatus, acc.LastSendError, store.StatusError, "permanent", ferr.Error(), true, false)
			} else {
				_ = e.st.UpdateAccountTokensAndHealth(acc.Email, "", acc.AccessToken, acc.AccessTokenExpiresAt, acc.GrantedScopes, acc.CanRead, acc.CanSend, acc.SendVerifyStatus, acc.LastSendError, "", "transient", ferr.Error(), true, false)
			}
			return ProbeResult{
				OK:               false,
				Email:            acc.Email,
				AccountStatus:    acc.Status,
				CanRead:          acc.CanRead,
				CanSend:          acc.CanSend,
				SendVerifyStatus: acc.SendVerifyStatus,
				GrantedScopes:    acc.GrantedScopes,
				Error:            ferr.Error(),
				Message:          fmt.Sprintf("%s 收件箱探测失败: %v", acc.Email, ferr),
			}
		}
		msgCount = len(msgs)
		if msgCount > 0 {
			latestSubj = msgs[0].Subject
		}
	}

	if mode == "send_probe" {
		if !acc.CanSend {
			_ = e.st.UpdateAccountTokensAndHealth(acc.Email, acc.RefreshToken, acc.AccessToken, acc.AccessTokenExpiresAt, acc.GrantedScopes, acc.CanRead, false, store.SendVerifyNoScope, "token lacks Mail.Send scope", store.StatusAvailable, "", "", true, false)
			return ProbeResult{
				OK:               true,
				Email:            acc.Email,
				AccountStatus:    store.StatusAvailable,
				CanRead:          acc.CanRead,
				CanSend:          false,
				SendVerifyStatus: store.SendVerifyNoScope,
				GrantedScopes:    acc.GrantedScopes,
				MessageCount:     msgCount,
				LatestSubject:    latestSubj,
				Message:          fmt.Sprintf("%s 收件可用，但无 Mail.Send 权限", acc.Email),
			}
		}
		recip := strings.TrimSpace(probeRecipient)
		if recip == "" {
			recip = acc.Email
		}
		saveSent := false
		_, serr := e.SendMail(ctx, acc.Email, SendMailRequest{
			To:          []string{recip},
			Subject:     "HotmailHub Send Probe",
			ContentType: "text",
			Content:     "HotmailHub outbound capability verification probe.",
			SaveToSent:  &saveSent,
		}, true)
		if latest, gerr := e.st.GetAccountByEmail(acc.Email); gerr == nil && latest != nil {
			acc = latest
		}
		if serr != nil {
			_ = e.st.UpdateAccountTokensAndHealth(acc.Email, acc.RefreshToken, acc.AccessToken, acc.AccessTokenExpiresAt, acc.GrantedScopes, acc.CanRead, acc.CanSend, acc.SendVerifyStatus, serr.Error(), store.StatusAvailable, "", "", true, false)
			return ProbeResult{
				OK:               false,
				Email:            acc.Email,
				AccountStatus:    store.StatusAvailable,
				CanRead:          acc.CanRead,
				CanSend:          acc.CanSend,
				SendVerifyStatus: acc.SendVerifyStatus,
				GrantedScopes:    acc.GrantedScopes,
				MessageCount:     msgCount,
				LatestSubject:    latestSubj,
				Error:            serr.Error(),
				Message:          fmt.Sprintf("%s 收件正常，但发件实测失败: %v", acc.Email, serr),
			}
		}
	}

	_ = e.st.UpdateAccountTokensAndHealth(
		acc.Email, acc.RefreshToken, acc.AccessToken, acc.AccessTokenExpiresAt,
		acc.GrantedScopes, acc.CanRead, acc.CanSend, acc.SendVerifyStatus, acc.LastSendError,
		store.StatusAvailable, "", "", true, false,
	)

	return ProbeResult{
		OK:               true,
		Email:            acc.Email,
		AccountStatus:    store.StatusAvailable,
		CanRead:          acc.CanRead,
		CanSend:          acc.CanSend,
		SendVerifyStatus: acc.SendVerifyStatus,
		GrantedScopes:    acc.GrantedScopes,
		MessageCount:     msgCount,
		LatestSubject:    latestSubj,
		Message:          fmt.Sprintf("%s 可用（最近邮件 %d 封 · 发件状态: %s）", acc.Email, msgCount, acc.SendVerifyStatus),
	}
}
