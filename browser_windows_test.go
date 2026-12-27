//go:build windows

package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestLifecycleBrowserWithoutAssociation(t *testing.T) {
	root := t.TempDir()
	create := func(path string) string {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("fixture"), 0600); err != nil {
			t.Fatal(err)
		}
		return path
	}
	edge := create(filepath.Join(root, browserLocations[0]))
	firefox := create(filepath.Join(root, `Mozilla Firefox\firefox.exe`))
	user := create(filepath.Join(t.TempDir(), "chrome.exe"))
	for _, tc := range []struct {
		preferred string
		elevated  bool
		first     string
	}{{"", false, edge}, {firefox, false, firefox}, {user, false, user}, {user, true, edge}} {
		got := installedBrowsers(tc.preferred, []string{root}, tc.elevated)
		if len(got) == 0 || got[0] != tc.first {
			t.Fatalf("candidates: %v", got)
		}
		if tc.elevated {
			for _, p := range got {
				if p == user {
					t.Fatal("untrusted browser path")
				}
			}
		}
	}
	if got := installedBrowsers("", []string{t.TempDir()}, false); len(got) != 0 {
		t.Fatal(got)
	}
}

func wayNames(ways []openWay) string {
	var out []string
	for _, w := range ways {
		out = append(out, strings.ToLower(filepath.Base(w.name)))
	}
	return strings.Join(out, " ")
}

func TestLifecycleWindowWays(t *testing.T) {
	const chrome, opera, firefox = `C:\a\chrome.exe`, `C:\a\Opera\launcher.exe`, `C:\a\firefox.exe`
	for _, tc := range []struct {
		browsers []string
		elevated bool
		want     string
	}{
		{nil, false, "explorer"},
		{[]string{chrome, firefox}, false, "chrome.exe explorer firefox.exe"},
		{[]string{opera, chrome}, false, "launcher.exe explorer chrome.exe"},
		// С правами администратора вкладку лучше открыть в обычном браузере человека, с его обычными правами.
		{[]string{opera, chrome}, true, "explorer launcher.exe chrome.exe"},
		{[]string{chrome}, true, "chrome.exe explorer"},
	} {
		if got := wayNames(windowWays("http://127.0.0.1:1/?k=1", `C:\p`, tc.browsers, tc.elevated)); got != tc.want {
			t.Errorf("%v %v: %s", tc.browsers, tc.elevated, got)
		}
	}
}

// Настоящий браузер на настоящей Windows показывает страницу: и с обычной папкой профиля, и с защищённой в Program Files.
// Открывает окна, поэтому только по NAIVKA_TEST_BROWSER=1 (в CI).
func TestLifecycleRealBrowserWindow(t *testing.T) {
	if os.Getenv("NAIVKA_TEST_BROWSER") == "" {
		t.Skip("NAIVKA_TEST_BROWSER не задан")
	}
	browsers := browserCandidates("http")
	if len(browsers) == 0 {
		t.Fatal("на Windows не нашлось ни одного браузера")
	}
	dir, err := os.MkdirTemp("", "naivka-window-") // не TempDir: браузер ещё держит свой профиль
	if err != nil {
		t.Fatal(err)
	}
	for _, profile := range []string{filepath.Join(dir, "window"), browserProfile(dir)} {
		var seen atomic.Int64
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/alive.js" {
				seen.Add(1)
			}
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte(`<!doctype html><title>Naivka</title><script src="/alive.js"></script>`))
		}))
		o := &windowOpener{dir: t.TempDir(), alive: seen.Load, log: func(s string) { t.Log(s) }, wait: 45 * time.Second, after: windowAfter}
		if !o.open(windowWays(srv.URL+"/?k=1", profile, browsers, isAdmin())) {
			t.Errorf("окно не открылось, профиль %s, браузеры %v", profile, browsers)
		}
		b, _ := os.ReadFile(o.file())
		t.Logf("профиль %s, права администратора %v: %s", profile, isAdmin(), b)
		srv.CloseClientConnections()
	}
}
