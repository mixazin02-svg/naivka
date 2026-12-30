//go:build windows

package main

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Настоящий установщик с сайта Microsoft: скачивается, подпись верна; изменённый файл не проходит.
func TestLifecycleEngineInstaller(t *testing.T) {
	file := filepath.Join(t.TempDir(), "setup.exe")
	if err := os.WriteFile(file, []byte("MZ без подписи"), 0o600); err != nil {
		t.Fatal(err)
	}
	if trustedFile(file) == nil {
		t.Fatal("файл без подписи признан верным")
	}
	if os.Getenv("NAIVKA_TEST_BROWSER") == "" {
		t.Skip("NAIVKA_TEST_BROWSER не задан: без интернета")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if err := fetchEngine(ctx, &http.Client{}, engineURL, file, microsoftOnly); err != nil {
		t.Fatal(err)
	}
	if err := trustedFile(file); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("установщик: %d байт, WebView2 на этом компьютере нет: %v", len(b), engineMissing())
	b[len(b)/2] ^= 1
	if err := os.WriteFile(file, b, 0o600); err != nil {
		t.Fatal(err)
	}
	if trustedFile(file) == nil {
		t.Fatal("изменённый установщик признан верным")
	}
}

func TestLifecycleDeviceDPI(t *testing.T) {
	if d := deviceDPI(); d < 96 || d > 960 {
		t.Fatal(d)
	}
}
