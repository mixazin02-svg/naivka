package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestEngineMemory(t *testing.T) {
	dir := t.TempDir()
	m := newEngineMemory(dir)
	if !m.begin() || !newEngineMemory(dir).begin() {
		t.Fatal("две попытки должны быть")
	}
	for i := 0; i < 2; i++ {
		if newEngineMemory(dir).begin() {
			t.Fatal("два раза подряд окно не открылось — нужен браузер")
		}
	}
	m.again()
	for i := 0; i < 5; i++ { // окно открывается — счёт не копится
		if !m.begin() {
			t.Fatal(i)
		}
		m.opened()
	}
	m.decline()
	if !newEngineMemory(dir).declined() {
		t.Fatal("отказ не запомнился")
	}
	was := appVersion
	defer func() { appVersion = was }()
	m.begin()
	m.begin()
	appVersion = was + "-новая"
	if !m.begin() || !m.declined() {
		t.Fatal("в новой версии пробуем снова, но об установке больше не спрашиваем")
	}
	m.again()
	if m.declined() {
		t.Fatal("человек сам попросил своё окно")
	}
	if err := os.WriteFile(m.path, []byte("{обрыв"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !m.begin() {
		t.Fatal("испорченная запись не должна мешать окну")
	}
}

func TestFitSpan(t *testing.T) {
	for _, tc := range [][6]int{ // место, размер, экран от и до → место, размер
		{-26, 820, 0, 728, 0, 728},         // 1366×768 с панелью задач
		{100, 820, 0, 1040, 100, 820},      // помещается — не трогаем
		{500, 820, 0, 1040, 220, 820},      // ниже края
		{-40, 600, 0, 1040, 0, 600},        // заголовок выше края
		{-1000, 820, -1080, 0, -1000, 820}, // экран сверху
	} {
		if at, size := fitSpan(tc[0], tc[1], tc[2], tc[3]); at != tc[4] || size != tc[5] {
			t.Errorf("%v: %d %d", tc, at, size)
		}
	}
}

func TestWaitPage(t *testing.T) {
	var seen atomic.Int64
	seen.Store(7)
	time.AfterFunc(100*time.Millisecond, func() { seen.Add(1) })
	if !waitPage(seen.Load, 7, 5*time.Second) || waitPage(seen.Load, 8, 300*time.Millisecond) {
		t.Fatal()
	}
}

func TestMicrosoftOnly(t *testing.T) {
	for raw, ok := range map[string]bool{
		engineURL: true,
		"https://msedge.sf.dl.delivery.mp.microsoft.com/a/MicrosoftEdgeWebview2Setup.exe": true,
		"http://go.microsoft.com/a":        false,
		"https://microsoft.com.evil.net/a": false,
		"https://evilmicrosoft.com/a":      false,
		"https://evil.net/microsoft.com":   false,
	} {
		u, err := url.Parse(raw)
		if err != nil {
			t.Fatal(err)
		}
		if got := microsoftOnly(u) == nil; got != ok {
			t.Errorf("%s: %v", raw, got)
		}
	}
}

func TestFetchEngine(t *testing.T) {
	body := "MZ установщик"
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/link":
			http.Redirect(w, r, "/setup.exe", http.StatusFound)
		case "/away":
			http.Redirect(w, r, "http://чужой.example/setup.exe", http.StatusFound)
		case "/gone":
			http.NotFound(w, r)
		case "/page":
			_, _ = w.Write([]byte("<html>войдите в сеть</html>"))
		default:
			_, _ = w.Write([]byte(body))
		}
	}))
	defer srv.Close()
	allowed := func(u *url.URL) error {
		if "https://"+u.Host != srv.URL {
			return microsoftOnly(u)
		}
		return nil
	}
	dst := filepath.Join(t.TempDir(), "run", "setup.exe")
	if err := fetchEngine(context.Background(), srv.Client(), srv.URL+"/link", dst, allowed); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(dst); string(b) != body {
		t.Fatalf("%q", b)
	}
	for _, p := range []string{"/away", "/gone", "/page"} {
		dst := filepath.Join(t.TempDir(), "setup.exe")
		err := fetchEngine(context.Background(), srv.Client(), srv.URL+p, dst, allowed)
		if err == nil || fileExists(dst) {
			t.Errorf("%s: %v", p, err)
		}
		if p == "/gone" && !strings.Contains(err.Error(), "404") {
			t.Error(err)
		}
	}
	if err := fetchEngine(context.Background(), srv.Client(), srv.URL+"/setup.exe", dst, microsoftOnly); err == nil {
		t.Error("скачал не с сайта Microsoft")
	}
}
