package main

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// fakeEngine — движок-сценарий: отвечает на version и не принимает конфиг, где встречается одно из слов.
func fakeEngine(version, rejects, message string) string {
	return `#!/bin/sh
[ "$1" = version ] && { echo "` + version + `"; echo "Tags: with_naive_outbound"; exit 0; }
for f; do cfg="$f"; done
if [ -n "` + rejects + `" ] && grep -q "` + rejects + `" "$cfg"; then echo "` + message + `"; exit 1; fi
exit 0
`
}

func writeEngine(t *testing.T, path, script string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	_ = os.Remove(path)
	if err := os.WriteFile(path, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
}

func engineApp(t *testing.T) *App {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("поддельные движки — сценарии sh")
	}
	a := &App{dir: t.TempDir(), settings: DefaultSettings()}
	a.core = NewCore(a.dir)
	a.core.ConfigFor, a.core.ServerName = a.configFor, a.serverName
	a.wl = &WL{a: a}
	a.mon = newMonitor(a)
	a.zapret, a.tgws = newZapret(a), newTgWs(a)
	a.xray = newXray(a)
	a.naive = newExternalProxy(a, "naive", "x/naive")
	a.mieru = newExternalProxy(a, "mieru", "x/mieru")
	a.lists = newListCache(a.dir)
	return a
}

func TestXrayTriedBeforeReplacing(t *testing.T) {
	const removed = "Failed to start: x > y > The feature allowInsecure has been removed"
	install := func(a *App, tag, script string, force bool) error {
		stage, err := componentStage(a.xray.dir(), tag)
		if err != nil {
			t.Fatal(err)
		}
		defer os.RemoveAll(stage)
		writeEngine(t, filepath.Join(stage, xrayExe()), script)
		return a.xray.adopt(stage, tag, force)
	}
	version := func(a *App) string {
		b, _ := os.ReadFile(a.xray.exePath())
		return readVersion(a.xray.dir()) + " " + strings.TrimSpace(strings.Split(strings.Split(string(b), "echo \"")[1], "\"")[0])
	}
	a := engineApp(t)
	a.settings.Servers = []Server{xhttpServer("one", false), xhttpServer("two", true), xhttpServer("three", true)}
	a.settings.normalize()
	old := fakeEngine("Xray 26.3.27", "", "")
	strict := fakeEngine("Xray 27.1.1", "allowInsecure", removed)

	// Первая установка: терять нечего, примерка не нужна.
	if err := install(a, "v26.3.27", old, false); err != nil || version(a) != "v26.3.27 Xray 26.3.27" {
		t.Fatal(err, version(a))
	}
	// Новая версия не берёт два сервера, которые работали: остаётся прежняя, причина названа.
	err := install(a, "v27.1.1", strict, false)
	var refused *refusedError
	if !errors.As(err, &refused) || version(a) != "v26.3.27 Xray 26.3.27" {
		t.Fatal(err, version(a))
	}
	r := refused.refusal
	if r.Tag != "v27.1.1" || strings.Join(r.Servers, "|") != "Сервер three|Сервер two" || r.More != 0 || !strings.Contains(r.Why, "проверку сертификата") {
		t.Fatalf("%+v", r)
	}
	if !strings.Contains(err.Error(), "v26.3.27") || !strings.Contains(err.Error(), "v27.1.1") {
		t.Fatal(err)
	}
	// Отказ — не ошибка установки, и о нём помнят после перезапуска Naivka.
	a.xray.setBusy("download")
	a.xray.finish(err)
	if st := a.xray.snapshot(); st.Error != "" || st.Busy != "" || st.Refused == nil || st.Refused.Tag != "v27.1.1" {
		t.Fatalf("%+v", st)
	}
	if st := newXray(a).snapshot(); st.Refused == nil || st.Refused.Why != r.Why {
		t.Fatalf("%+v", st)
	}
	// Сервер, который не принимала и прежняя версия, обновлению не мешает.
	writeEngine(t, a.xray.exePath(), fakeEngine("Xray 26.3.27", "allowInsecure", removed))
	if err := install(a, "v27.1.1", strict, false); err != nil || version(a) != "v27.1.1 Xray 27.1.1" {
		t.Fatal(err, version(a))
	}
	if st := a.xray.snapshot(); st.Refused != nil || st.Installed != "v27.1.1" || fileExists(filepath.Join(a.xray.dir(), refusalFile)) {
		t.Fatalf("%+v", st)
	}
	// Человек настоял — ставится и неподходящая; не запустившаяся без этого не ставится.
	writeEngine(t, a.xray.exePath(), old)
	if err := install(a, "v27.1.2", strict, true); err != nil || !strings.HasPrefix(version(a), "v27.1.2") {
		t.Fatal(err, version(a))
	}
	if err := install(a, "v28.0.0", "#!/bin/sh\necho \"broken\"\nexit 3\n", false); !errors.As(err, &refused) || refused.refusal.Why != engineBroken || !strings.HasPrefix(version(a), "v27.1.2") {
		t.Fatal(err, version(a))
	}
	// Без серверов для Xray примерять не на чем.
	a.settings.Servers = nil
	if err := install(a, "v28.0.1", strict, false); err != nil {
		t.Fatal(err)
	}
}

func TestCoreTriedBeforeReplacing(t *testing.T) {
	a := engineApp(t)
	a.settings.Servers = []Server{
		{ID: "a", Type: "trojan", Name: "Обычный", Host: "a.example", Port: 443, Password: "p"},
		{ID: "b", Type: "trojan", Name: "Особый", Host: "b.example", Port: 443, Password: "secret-pass", ALPN: "h9"},
	}
	a.settings.normalize()
	files := []string{exeName()}
	install := func(tag, script string, force bool) error {
		stage, err := os.MkdirTemp(a.core.coreDir(), ".component-")
		if err != nil {
			t.Fatal(err)
		}
		defer os.RemoveAll(stage)
		writeEngine(t, filepath.Join(stage, exeName()), script)
		err = a.core.adopt(stage, tag, files, force)
		a.core.refreshInfo()
		return err
	}
	version := func() string { return a.core.Status().Info.Version }
	if err := install("v1.14.11", fakeEngine("sing-box version 1.14.11", "", ""), false); err != nil || version() != "1.14.11" {
		t.Fatal(err, version())
	}
	strict := fakeEngine("sing-box version 1.16.0", "h9", "FATAL[0000] decode config at /x/run/core-check1/config.json: outbounds[2].tls.alpn: unknown value")
	err := install("v1.16.0", strict, false)
	var refused *refusedError
	if !errors.As(err, &refused) || version() != "1.14.11" {
		t.Fatal(err, version())
	}
	if r := refused.refusal; strings.Join(r.Servers, "|") != "Особый" || r.Why != "sing-box не принимает настройки: outbounds[2].tls.alpn: unknown value" {
		t.Fatalf("%+v", r)
	}
	if r := readRefusal(a.core.coreDir()); r == nil || r.Tag != "v1.16.0" {
		t.Fatalf("%+v", r)
	}
	// Конфиг с паролями после примерки на диске не остаётся.
	if left, _ := filepath.Glob(filepath.Join(a.core.runDir(), "core-check*")); len(left) > 0 {
		t.Fatal(left)
	}
	if err := install("v1.16.0", strict, true); err != nil || version() != "1.16.0" || readRefusal(a.core.coreDir()) != nil {
		t.Fatal(err, version())
	}
	// Прежнее ядро этих настроек тоже не принимает — новая версия не виновата.
	if err := install("v1.16.1", strings.Replace(strict, "1.16.0", "1.16.1", 1), false); err != nil || version() != "1.16.1" {
		t.Fatal(err, version())
	}
	// Сборка без Naive, когда есть серверы Naive.
	a.settings.Servers = append(a.settings.Servers, Server{ID: "n", Type: "naive", Name: "Наив", Host: "n.example", Port: 443, Username: "u", Password: "p"})
	a.settings.normalize()
	plain := strings.Replace(fakeEngine("sing-box version 1.17.0", "", ""), "with_naive_outbound", "with_quic", 1)
	if err := install("v1.17.0", plain, false); !errors.As(err, &refused) || strings.Join(refused.refusal.Servers, "|") != "Наив" || version() != "1.16.1" {
		t.Fatal(err, version())
	}
}

func TestExternalTriedBeforeReplacing(t *testing.T) {
	a := engineApp(t)
	install := func(tag, script string) error {
		stage, err := componentStage(a.mieru.dir(), tag)
		if err != nil {
			t.Fatal(err)
		}
		defer os.RemoveAll(stage)
		writeEngine(t, filepath.Join(stage, "current", a.mieru.exe()), script)
		return a.mieru.adopt(stage, tag, false)
	}
	if err := install("v3.1.0", fakeEngine("3.1.0", "", "")); err != nil {
		t.Fatal(err)
	}
	var refused *refusedError
	if err := install("v3.2.0", "#!/bin/sh\nexit 1\n"); !errors.As(err, &refused) || a.mieru.snapshot().Installed != "v3.1.0" || readVersion(a.mieru.dir()) != "v3.1.0" {
		t.Fatal(err)
	}
	if err := install("v3.2.1", fakeEngine("3.2.1", "", "")); err != nil || a.mieru.snapshot().Installed != "v3.2.1" {
		t.Fatal(err)
	}
}

// Настоящие движки: обновление с прежней версии на новую проходит примерку, а серверы, которым новая
// версия не подходит, называются по имени.
//
//	SINGBOX=…/1.14 SINGBOX_NEXT=…/1.15 XRAY=…/26.3 XRAY_NEXT=…/26.12 go test -run TestEnginesUpgrade .
func TestEnginesUpgrade(t *testing.T) {
	sb, sbNext, xr, xrNext := os.Getenv("SINGBOX"), os.Getenv("SINGBOX_NEXT"), os.Getenv("XRAY"), os.Getenv("XRAY_NEXT")
	if sb == "" || sbNext == "" || xr == "" || xrNext == "" {
		t.Skip("нужны SINGBOX, SINGBOX_NEXT, XRAY и XRAY_NEXT")
	}
	put := func(from, to string) {
		b, err := os.ReadFile(from)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(to, b, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	a := engineApp(t)
	for name, link := range profileCompatLinks {
		sv := parseOne(t, link)
		if name == "vless-http" { // новый Xray такой сервер не принимает — проверяется ниже
			continue
		}
		sv.ID, sv.Name = name, name
		if fragmentSupported(sv) {
			sv.Fragment = "full"
		}
		a.settings.Servers = append(a.settings.Servers, sv)
	}
	a.settings.normalize()

	upgradeXray := func() error {
		if err := os.MkdirAll(a.xray.dir(), 0o755); err != nil {
			t.Fatal(err)
		}
		put(xr, a.xray.exePath())
		a.xray.state.Installed = xrayBinaryVersion(xr)
		tag := xrayBinaryVersion(xrNext)
		stage, err := componentStage(a.xray.dir(), tag)
		if err != nil {
			t.Fatal(err)
		}
		defer os.RemoveAll(stage)
		put(xrNext, filepath.Join(stage, xrayExe()))
		return a.xray.adopt(stage, tag, false)
	}
	if err := upgradeXray(); err != nil {
		t.Fatalf("%v\n%+v", err, readRefusal(a.xray.dir()))
	}

	files := []string{exeName(), cronetName()}
	for _, f := range files {
		put(filepath.Join(filepath.Dir(sb), f), filepath.Join(a.core.coreDir(), f))
	}
	a.core.refreshInfo()
	stage := t.TempDir()
	for _, f := range files {
		put(filepath.Join(filepath.Dir(sbNext), f), filepath.Join(stage, f))
	}
	if msg, ok := a.core.accepts(a.core.exePath(), a.configFor(a.core.Status().Info)); !ok {
		t.Fatal("прежнее ядро не принимает настройки: ", msg)
	}
	if err := a.core.adopt(stage, "v"+singboxBinaryVersion(sbNext), files, false); err != nil {
		t.Fatalf("%v\n%+v", err, readRefusal(a.core.coreDir()))
	}

	// Сервер с отключённой проверкой сертификата не принимает уже и прежний Xray — обновлению он не мешает,
	// а VLESS без шифрования перестал бы работать только с новым.
	plain := parseOne(t, profileCompatLinks["vless-http"])
	plain.ID, plain.Name = "plain", "Без шифрования"
	a.settings.Servers = append(a.settings.Servers, xhttpServer("insecure", true), plain)
	a.settings.normalize()
	var refused *refusedError
	if err := upgradeXray(); !errors.As(err, &refused) || strings.Join(refused.refusal.Servers, "|") != "Без шифрования" || !strings.Contains(refused.refusal.Why, "VLESS без шифрования") {
		t.Fatalf("%v", err)
	}
}
