package graph

import (
	"encoding/csv"
	"encoding/json"
	"fmt"
	"html"
	"regexp"
	"strings"

	"hotmailhub/internal/store"
)

var (
	mailLinkRe = regexp.MustCompile(`https?://[^\s"'<>\)\]]+`)
	defaultCodeRe = regexp.MustCompile(`\b\d{4,8}\b`)
	htmlTagRe     = regexp.MustCompile(`<[^>]+>`)
	multiSpaceRe  = regexp.MustCompile(`\s+`)
)

func ExtractLinks(text string) []string {
	cleaned := strings.ReplaceAll(text, "&amp;", "&")
	cleaned = strings.ReplaceAll(cleaned, "&#38;", "&")
	seen := make(map[string]bool)
	var links []string
	for _, l := range mailLinkRe.FindAllString(cleaned, -1) {
		l = strings.TrimRight(l, ".,;:!?")
		if l != "" && !seen[l] {
			seen[l] = true
			links = append(links, l)
		}
	}
	return links
}

func ExtractCodes(text string, customRegex string) []string {
	re := defaultCodeRe
	if strings.TrimSpace(customRegex) != "" {
		if compiled, err := regexp.Compile(customRegex); err == nil {
			re = compiled
		}
	}
	plain := StripHTML(text)
	matches := re.FindAllString(plain, -1)
	seen := make(map[string]bool)
	var out []string
	for _, m := range matches {
		if !seen[m] {
			seen[m] = true
			out = append(out, m)
		}
	}
	return out
}

func StripHTML(raw string) string {
	s := html.UnescapeString(raw)
	s = htmlTagRe.ReplaceAllString(s, " ")
	s = multiSpaceRe.ReplaceAllString(s, " ")
	return strings.TrimSpace(s)
}

// ParseImportRaw parses 4-part, 3-part, custom separator, CSV, or JSON/pool.json inputs.
func ParseImportRaw(raw string, customSep string) ([]store.ImportAccountInput, []string) {
	cleaned := strings.TrimPrefix(raw, "\uFEFF")
	cleaned = strings.ReplaceAll(cleaned, "\r\n", "\n")
	trimmed := strings.TrimSpace(cleaned)
	if trimmed == "" {
		return nil, []string{"导入内容为空"}
	}

	// JSON support (pool.json object, array, or single object)
	if strings.HasPrefix(trimmed, "{") || strings.HasPrefix(trimmed, "[") {
		type jsonAcc struct {
			Email        string         `json:"email"`
			Password     string         `json:"password"`
			ClientID     string         `json:"clientId"`
			ClientIDAlt  string         `json:"client_id"`
			RefreshToken string         `json:"refreshToken"`
			RefreshAlt   string         `json:"refresh_token"`
			Status       string         `json:"status"`
			Notes        string         `json:"notes"`
			Platforms    map[string]any `json:"platforms"`
		}
		type jsonPool struct {
			Accounts []jsonAcc `json:"accounts"`
		}

		var parsed []jsonAcc
		if strings.HasPrefix(trimmed, "{") {
			var pool jsonPool
			if err := json.Unmarshal([]byte(trimmed), &pool); err == nil && len(pool.Accounts) > 0 {
				parsed = pool.Accounts
			} else {
				var single jsonAcc
				if err2 := json.Unmarshal([]byte(trimmed), &single); err2 == nil && single.Email != "" {
					parsed = []jsonAcc{single}
				} else if err != nil {
					return nil, []string{fmt.Sprintf("JSON 解析失败: %v", err)}
				}
			}
		} else {
			if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
				return nil, []string{fmt.Sprintf("JSON 数组解析失败: %v", err)}
			}
		}

		dedup := map[string]int{}
		var out []store.ImportAccountInput
		var errs []string
		for idx, a := range parsed {
			cid := strings.TrimSpace(a.ClientID)
			if cid == "" {
				cid = strings.TrimSpace(a.ClientIDAlt)
			}
			rt := strings.TrimSpace(a.RefreshToken)
			if rt == "" {
				rt = strings.TrimSpace(a.RefreshAlt)
			}
			email := strings.ToLower(strings.TrimSpace(a.Email))
			if !strings.Contains(email, "@") || cid == "" || rt == "" {
				errs = append(errs, fmt.Sprintf("JSON 第 %d 项缺少 email / clientId / refreshToken", idx+1))
				continue
			}
			item := store.ImportAccountInput{
				Email:           email,
				Password:        a.Password,
				ClientID:        cid,
				RefreshToken:    rt,
				Status:          a.Status,
				Notes:           a.Notes,
				LegacyPlatforms: a.Platforms,
			}
			if pos, ok := dedup[email]; ok {
				out[pos] = item
			} else {
				dedup[email] = len(out)
				out = append(out, item)
			}
		}
		return out, errs
	}

	// CSV detection if header or comma-separated without ----
	if customSep == "," || (!strings.Contains(trimmed, "----") && !strings.Contains(trimmed, "\t") && strings.Contains(trimmed, ",")) {
		r := csv.NewReader(strings.NewReader(trimmed))
		r.FieldsPerRecord = -1
		records, err := r.ReadAll()
		if err == nil && len(records) > 0 {
			dedup := map[string]int{}
			var out []store.ImportAccountInput
			var errs []string
			for i, rec := range records {
				if len(rec) < 3 {
					if i == 0 && strings.Contains(strings.ToLower(strings.Join(rec, ",")), "email") {
						continue
					}
					errs = append(errs, fmt.Sprintf("第 %d 行 CSV 字段不足", i+1))
					continue
				}
				if i == 0 && strings.EqualFold(strings.TrimSpace(rec[0]), "email") {
					continue
				}
				item, msg := buildAccountFromParts(rec, ",", i+1)
				if msg != "" {
					errs = append(errs, msg)
					continue
				}
				if pos, ok := dedup[item.Email]; ok {
					out[pos] = item
				} else {
					dedup[item.Email] = len(out)
					out = append(out, item)
				}
			}
			return out, errs
		}
	}

	// Line text parsing (----, tab, |, :, or custom)
	lines := strings.Split(cleaned, "\n")
	dedup := map[string]int{}
	var out []store.ImportAccountInput
	var errs []string

	for i, line := range lines {
		ln := strings.TrimSpace(line)
		if ln == "" || strings.HasPrefix(ln, "#") {
			continue
		}

		sep := customSep
		if sep == "" {
			switch {
			case strings.Contains(ln, "----"):
				sep = "----"
			case strings.Contains(ln, "\t"):
				sep = "\t"
			case strings.Contains(ln, "|"):
				sep = "|"
			default:
				sep = "----"
			}
		}

		var parts []string
		for _, p := range strings.Split(ln, sep) {
			parts = append(parts, strings.TrimSpace(p))
		}
		item, msg := buildAccountFromParts(parts, sep, i+1)
		if msg != "" {
			errs = append(errs, msg)
			continue
		}
		if pos, ok := dedup[item.Email]; ok {
			out[pos] = item
		} else {
			dedup[item.Email] = len(out)
			out = append(out, item)
		}
	}

	return out, errs
}

func buildAccountFromParts(parts []string, sep string, lineNum int) (store.ImportAccountInput, string) {
	var email, password, clientID, rt string
	switch {
	case len(parts) >= 4:
		email = strings.TrimSpace(parts[0])
		password = strings.TrimSpace(parts[1])
		clientID = strings.TrimSpace(parts[2])
		rt = strings.TrimSpace(strings.Join(parts[3:], sep))
	case len(parts) == 3:
		email = strings.TrimSpace(parts[0])
		clientID = strings.TrimSpace(parts[1])
		rt = strings.TrimSpace(parts[2])
	default:
		return store.ImportAccountInput{}, fmt.Sprintf("第 %d 行格式无效，需 email----password----clientId----refreshToken 或三段式", lineNum)
	}

	email = strings.ToLower(email)
	if !strings.Contains(email, "@") || clientID == "" || rt == "" {
		return store.ImportAccountInput{}, fmt.Sprintf("第 %d 行字段不完整", lineNum)
	}
	if strings.ContainsAny(clientID, " \t") || strings.Contains(clientID, ".") {
		return store.ImportAccountInput{}, fmt.Sprintf("第 %d 行 Client ID 格式异常", lineNum)
	}

	return store.ImportAccountInput{
		Email:        email,
		Password:     password,
		ClientID:     clientID,
		RefreshToken: rt,
		Status:       store.StatusUnchecked,
	}, ""
}
