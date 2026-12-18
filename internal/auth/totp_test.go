package auth_test

import (
	"testing"
	"time"

	"github.com/pquerna/otp/totp"

	"hotmailhub/internal/auth"
	"hotmailhub/internal/store"
)

func TestTOTPSetupLoginReplayAndRecovery(t *testing.T) {
	tmp := t.TempDir()
	st, err := store.Open(tmp)
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	defer st.Close()

	mgr := auth.NewManager(st, tmp)
	tok, err := mgr.EnsureSetupToken()
	if err != nil || tok == "" {
		t.Fatalf("ensure setup token failed: %v", err)
	}

	if _, err := mgr.InitSetup("wrong_token"); err == nil {
		t.Fatalf("expected invalid setup token error")
	}

	initRes, err := mgr.InitSetup(tok)
	if err != nil || initRes.Secret == "" || initRes.QRDataURL == "" {
		t.Fatalf("init setup failed: %v", err)
	}

	code, err := totp.GenerateCode(initRes.Secret, time.Now().UTC())
	if err != nil {
		t.Fatalf("generate totp code: %v", err)
	}

	sessTok, recovery, err := mgr.ConfirmSetup(tok, code, "127.0.0.1", "test")
	if err != nil {
		t.Fatalf("confirm setup failed: %v", err)
	}
	if sessTok == "" || len(recovery) != 8 {
		t.Fatalf("unexpected session or recovery codes: %d", len(recovery))
	}
	if !mgr.ValidateSession(sessTok) {
		t.Fatalf("session should be valid")
	}

	// Same step code cannot be replayed right after setup or login
	if _, _, err := mgr.VerifyLoginCode(code, "127.0.0.1", "test", 7); err == nil {
		t.Fatalf("expected replay rejection for same step TOTP code")
	}

	// Recovery code works once and is consumed
	rcSess, _, err := mgr.VerifyRecoveryCode(recovery[0], "127.0.0.1", "test")
	if err != nil || rcSess == "" {
		t.Fatalf("recovery login failed: %v", err)
	}
	if _, _, err := mgr.VerifyRecoveryCode(recovery[0], "127.0.0.1", "test"); err == nil {
		t.Fatalf("expected used recovery code to be rejected")
	}
}
