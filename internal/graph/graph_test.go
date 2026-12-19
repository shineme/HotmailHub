package graph_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"hotmailhub/internal/graph"
	"hotmailhub/internal/proxy"
	"hotmailhub/internal/store"
)

func TestScopeFallbackAndSendProbe(t *testing.T) {
	tmp := t.TempDir()
	st, err := store.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	_, err = st.ImportAccounts([]store.ImportAccountInput{
		{Email: "sender@hotmail.com", ClientID: "cid", RefreshToken: "rt_sender", Status: store.StatusAvailable},
		{Email: "reader@hotmail.com", ClientID: "cid", RefreshToken: "rt_reader", Status: store.StatusAvailable},
		{Email: "blocked@hotmail.com", ClientID: "cid", RefreshToken: "rt_blocked", Status: store.StatusAvailable},
	}, 1, "update")
	if err != nil {
		t.Fatalf("import: %v", err)
	}

	var sendMailCalls atomic.Int32
	tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		rt := r.FormValue("refresh_token")
		scope := r.FormValue("scope")

		if rt == "rt_reader" && strings.Contains(scope, "Mail.Send") {
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]string{
				"error":             "invalid_scope",
				"error_description": "AADSTS70011: Mail.Send not granted",
			})
			return
		}

		granted := "https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send offline_access"
		if rt == "rt_reader" {
			granted = "https://graph.microsoft.com/Mail.ReadWrite offline_access"
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token":  "AT_" + rt,
			"refresh_token": "NEW_" + rt,
			"scope":         granted,
			"expires_in":    3600,
		})
	}))
	defer tokenSrv.Close()

	graphSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHdr := r.Header.Get("Authorization")
		if strings.HasPrefix(r.URL.Path, "/me/messages") {
			_ = json.NewEncoder(w).Encode(map[string]any{
				"value": []map[string]any{
					{
						"id":               "m1",
						"subject":          "Your code is 739104",
						"bodyPreview":      "Verify with 739104",
						"receivedDateTime": "2026-12-18T12:00:00Z",
						"from":             map[string]any{"emailAddress": map[string]string{"address": "noreply@cursor.sh"}},
						"body":             map[string]string{"contentType": "HTML", "content": "<a href=\"https://cursor.sh/v?a=1&amp;b=2\">Verify</a>"},
					},
				},
			})
			return
		}
		if r.URL.Path == "/me/sendMail" {
			sendMailCalls.Add(1)
			if strings.Contains(authHdr, "rt_blocked") {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"error":{"code":"ErrorAccessDenied","message":"Account outbound blocked"}}`))
				return
			}
			w.WriteHeader(http.StatusAccepted)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer graphSrv.Close()

	pEng := proxy.NewEngine(st)
	gEng := graph.NewEngine(st, pEng)
	gEng.SetEndpoints(tokenSrv.URL, graphSrv.URL)

	ctx := context.Background()

	// 1. Reader falls back cleanly without dying
	rRes := gEng.ProbeAccount(ctx, "reader@hotmail.com", "send_probe", "", nil, "")
	if !rRes.OK || rRes.AccountStatus != store.StatusAvailable || rRes.CanSend || rRes.SendVerifyStatus != store.SendVerifyNoScope {
		t.Fatalf("unexpected reader probe result: %+v", rRes)
	}

	// 2. Sender passes real send probe
	sRes := gEng.ProbeAccount(ctx, "sender@hotmail.com", "send_probe", "", nil, "")
	if !sRes.OK || !sRes.CanSend || sRes.SendVerifyStatus != store.SendVerifyVerified {
		t.Fatalf("unexpected sender probe result: %+v", sRes)
	}

	// 3. Blocked account keeps inbox availability but marks send_blocked
	bRes := gEng.ProbeAccount(ctx, "blocked@hotmail.com", "send_probe", "", nil, "")
	if bRes.OK || bRes.AccountStatus != store.StatusAvailable || bRes.SendVerifyStatus != store.SendVerifySendBlocked {
		t.Fatalf("unexpected blocked probe result: %+v", bRes)
	}

	// 4. Verify refresh_token rotation persisted
	acc, _ := st.GetAccountByEmail("sender@hotmail.com")
	if acc.RefreshToken != "NEW_rt_sender" {
		t.Fatalf("expected rotated refresh token persisted, got %s", acc.RefreshToken)
	}

	// 5. Verify inbox extraction (code + link unescaping)
	msgs, err := gEng.FetchMessages(ctx, "reader@hotmail.com", graph.FetchOptions{
		Folder: "all", Limit: 5, ExtractCode: true, ExtractLinks: true,
	})
	if err != nil || len(msgs) != 1 || msgs[0].ExtractedCodes[0] != "739104" || msgs[0].ExtractedLinks[0] != "https://cursor.sh/v?a=1&b=2" {
		t.Fatalf("unexpected fetched messages: %+v err=%v", msgs, err)
	}
}

func TestErrorClassificationAndProxyNormalization(t *testing.T) {
	if graph.IsPermanentHotmailError("HTTP 429 Too Many Requests") {
		t.Fatalf("429 should be transient")
	}
	if graph.IsPermanentHotmailError("socks5 EOF connection reset") {
		t.Fatalf("proxy EOF should be transient")
	}
	if !graph.IsPermanentHotmailError("微软令牌刷新失败 (HTTP 400): invalid_grant") {
		t.Fatalf("invalid_grant should be permanent")
	}
	if !graph.IsPermanentHotmailError("微软令牌刷新失败 (HTTP 400): AADSTS70000: The user could not be authenticated as the grant is expired. The user must sign in again. Trace ID: 1065b71b-fbf3-429f-86ac-7573aea90a00 Correlation ID: 201ed075-2090-4412-bed0-49383ddaf9bc Timestamp: 2026-12-18 16:25:07Z") {
		t.Fatalf("AADSTS70000 with '429' inside Trace ID UUID must be permanent")
	}
	if graph.IsPermanentHotmailError("微软令牌刷新失败 (HTTP 429): Too Many Requests") {
		t.Fatalf("HTTP 429 refresh error should be transient")
	}

	u, err := proxy.NormalizeProxyURL("1.2.3.4:1080:user-region-Rand-sid-old123-t-1:pass123")
	if err != nil || u.Scheme != "socks5" {
		t.Fatalf("normalize failed: %v", err)
	}
	rot := proxy.RotateProxySessionURL("socks5://user-region-Rand-sid-old123-t-1:pass@gw.zooproxy.io:1080")
	if !strings.Contains(rot, "-region-US") || !strings.Contains(rot, "-t-10") || strings.Contains(rot, "old123") {
		t.Fatalf("unexpected rotated zooproxy URL: %s", rot)
	}
}

func TestFetchMessagesPaginationAndDetail(t *testing.T) {
	tmp := t.TempDir()
	st, err := store.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	_, err = st.ImportAccounts([]store.ImportAccountInput{
		{Email: "pager@hotmail.com", ClientID: "cid", RefreshToken: "rt_pager", Status: store.StatusAvailable},
	}, 1, "update")
	if err != nil {
		t.Fatalf("import: %v", err)
	}

	tokenSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"access_token":  "AT_pager",
			"refresh_token": "NEW_rt_pager",
			"scope":         "https://graph.microsoft.com/Mail.ReadWrite offline_access",
			"expires_in":    3600,
		})
	}))
	defer tokenSrv.Close()

	var patchReadCalled atomic.Bool
	var graphURL string
	graphSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/me/messages":
			if r.URL.Query().Get("page") == "2" {
				_ = json.NewEncoder(w).Encode(map[string]any{
					"value": []map[string]any{
						{
							"id":               "m3",
							"subject":          "Mail 3",
							"bodyPreview":      "Third",
							"receivedDateTime": "2026-12-18T10:00:00Z",
							"isRead":           true,
							"from":             map[string]any{"emailAddress": map[string]string{"address": "c@example.com"}},
						},
					},
				})
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"value": []map[string]any{
					{
						"id":               "m1",
						"subject":          "Mail 1",
						"bodyPreview":      "First",
						"receivedDateTime": "2026-12-18T12:00:00Z",
						"isRead":           false,
						"hasAttachments":   true,
						"from":             map[string]any{"emailAddress": map[string]string{"address": "a@example.com"}},
					},
					{
						"id":               "m2",
						"subject":          "Mail 2",
						"bodyPreview":      "Second",
						"receivedDateTime": "2026-12-18T11:00:00Z",
						"isRead":           true,
						"from":             map[string]any{"emailAddress": map[string]string{"address": "b@example.com"}},
					},
				},
				"@odata.nextLink": graphURL + "/me/messages?page=2",
			})
		case r.Method == http.MethodGet && r.URL.Path == "/me/messages/m1":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id":                "m1",
				"subject":           "Mail 1",
				"bodyPreview":       "First",
				"receivedDateTime":  "2026-12-18T12:00:00Z",
				"isRead":            false,
				"hasAttachments":    true,
				"internetMessageId": "<msg-1@example.com>",
				"from":              map[string]any{"emailAddress": map[string]string{"name": "Alice", "address": "a@example.com"}},
				"toRecipients":      []map[string]any{{"emailAddress": map[string]string{"address": "pager@hotmail.com"}}},
				"ccRecipients":      []map[string]any{{"emailAddress": map[string]string{"address": "cc@example.com"}}},
				"body":              map[string]string{"contentType": "HTML", "content": "<p>Code 884210</p>"},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/me/messages/m1/attachments":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"value": []map[string]any{
					{
						"id":          "att1",
						"name":        "invoice.pdf",
						"contentType": "application/pdf",
						"size":        2048,
						"isInline":    false,
					},
				},
			})
		case r.Method == http.MethodPatch && r.URL.Path == "/me/messages/m1":
			var body map[string]bool
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["isRead"] {
				patchReadCalled.Store(true)
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte(`{"id":"m1","isRead":true}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer graphSrv.Close()
	graphURL = graphSrv.URL

	pEng := proxy.NewEngine(st)
	gEng := graph.NewEngine(st, pEng)
	gEng.SetEndpoints(tokenSrv.URL, graphSrv.URL)

	ctx := context.Background()

	// 1. Single-page fetch returns HasMore and NextCursor
	page1, err := gEng.FetchMessagesPage(ctx, "pager@hotmail.com", graph.FetchOptions{
		Folder: "all", Limit: 2, IncludeBody: false,
	})
	if err != nil {
		t.Fatalf("page1 err: %v", err)
	}
	if !page1.HasMore || page1.NextCursor == "" || len(page1.Messages) != 2 || page1.Pages != 1 {
		t.Fatalf("unexpected page1 result: %+v", page1)
	}

	// 2. Follow cursor to page 2
	page2, err := gEng.FetchMessagesPage(ctx, "pager@hotmail.com", graph.FetchOptions{
		Cursor: page1.NextCursor,
	})
	if err != nil {
		t.Fatalf("page2 err: %v", err)
	}
	if page2.HasMore || page2.NextCursor != "" || len(page2.Messages) != 1 || page2.Messages[0].ID != "m3" {
		t.Fatalf("unexpected page2 result: %+v", page2)
	}

	// 3. Invalid external SSRF cursor must be rejected
	badCursor := base64.RawURLEncoding.EncodeToString([]byte("https://evil.example.com/steal"))
	if _, err := gEng.FetchMessagesPage(ctx, "pager@hotmail.com", graph.FetchOptions{Cursor: badCursor}); !errors.Is(err, graph.ErrInvalidCursor) {
		t.Fatalf("expected ErrInvalidCursor, got: %v", err)
	}

	// 4. FetchAll merges both pages
	allRes, err := gEng.FetchMessagesPage(ctx, "pager@hotmail.com", graph.FetchOptions{
		Folder: "all", FetchAll: true, ExtractCode: false, ExtractLinks: false,
	})
	if err != nil {
		t.Fatalf("fetch_all err: %v", err)
	}
	if len(allRes.Messages) != 3 || allRes.Pages != 2 || allRes.HasMore {
		t.Fatalf("unexpected fetch_all result: %+v", allRes)
	}

	// 5. GetMessageDetailWithOptions returns Cc, InternetMessageID, Attachments and marks read
	detail, err := gEng.GetMessageDetailWithOptions(ctx, "pager@hotmail.com", "m1", graph.MessageDetailOptions{
		MarkAsRead:         true,
		IncludeAttachments: true,
		ExtractCode:        true,
		ExtractLinks:       true,
	})
	if err != nil {
		t.Fatalf("detail err: %v", err)
	}
	if detail.InternetMessageID != "<msg-1@example.com>" ||
		len(detail.Cc) != 1 || detail.Cc[0] != "cc@example.com" ||
		len(detail.Attachments) != 1 || detail.Attachments[0].Name != "invoice.pdf" ||
		!detail.IsRead || !patchReadCalled.Load() {
		t.Fatalf("unexpected detail result: %+v patchRead=%v", detail, patchReadCalled.Load())
	}
}
