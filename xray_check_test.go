package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Настоящий или поддельный Xray в пустой папке программы. Поддельный (fakeXrayScript) не принимает конфиг
// с allowInsecure и открывает входы, как настоящий.
func xrayFixture(t *testing.T, exe string) *App {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("поддельный Xray — сценарий sh")
	}
	a := &App{dir: t.TempDir(), settings: DefaultSettings()}
	a.core = NewCore(a.dir)
	a.wl = &WL{a: a}
	a.mon = newMonitor(a)
	a.xray = newXray(a)
	for _, d := range []string{a.xray.dir(), a.core.runDir()} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(exe, a.xray.exePath()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(a.xray.Stop)
	return a
}

const fakeXrayScript = `#!/bin/sh
echo run >> "$(dirname "$0")/calls"
for f; do cfg="$f"; done
if grep -q allowInsecure "$cfg"; then echo "Failed to start: x > y > The feature allowInsecure has been removed"; exit 23; fi
[ "$2" = "-test" ] && exit 0
exec python3 -I -c '
import json,socket,sys,time
ss=[]
for i in json.load(open(sys.argv[1]))["inbounds"]:
    s=socket.socket(); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); s.bind(("127.0.0.1",i["port"])); s.listen(); ss.append(s)
time.sleep(60)' "$cfg"
`

func xhttpServer(id string, insecure bool) Server {
	return Server{ID: id, Type: "vless", Name: "Сервер " + id, Host: id + ".example", Port: 443, UUID: "11111111-2222-3333-4444-555555555555",
		Transport: "xhttp", Security: "tls", SNI: "a.example", Fingerprint: "chrome", Insecure: insecure}
}

func checkXrayRejects(t *testing.T, a *App) {
	t.Helper()
	servers := map[string]Server{}
	for i := 0; i < 9; i++ {
		sv := xhttpServer(fmt.Sprintf("s%d", i), i == 2 || i == 7)
		servers["s-"+sv.ID] = sv
	}
	ports := a.xray.Sync(servers)
	if len(ports) != 7 || ports["s-s2"] != 0 || ports["s-s7"] != 0 || !a.xray.Running() {
		t.Fatalf("должны работать 7 серверов из 9: %v", ports)
	}
	for tag, sv := range servers {
		why := a.xray.Rejected(sv)
		if sv.Insecure != strings.Contains(why, "проверку сертификата") {
			t.Errorf("%s: причина %q", tag, why)
		}
	}
	// Тот же набор — Xray не перезапускается.
	pid := a.xray.cmd.Process.Pid
	if again := a.xray.Sync(servers); len(again) != 7 || a.xray.cmd.Process.Pid != pid {
		t.Fatal("Xray перезапущен без причины")
	}
	// Выбран неподходящий — причина вместо молчаливого перехода на другой сервер.
	s := DefaultSettings()
	s.Servers = []Server{servers["s-s1"], servers["s-s2"]}
	s.Selected = "s2"
	_, bad := a.xray.splitRejected(servers)
	if _, err := BuildConfig(s, ConfigEnv{XrayPorts: ports, XrayBad: bad}); err == nil || !strings.Contains(err.Error(), "Сервер s2") || !strings.Contains(err.Error(), "сертификат") {
		t.Fatalf("нет причины для выбранного сервера: %v", err)
	}
	s.Selected = "s1"
	if _, err := BuildConfig(s, ConfigEnv{XrayPorts: ports, XrayBad: bad}); err != nil {
		t.Fatalf("рабочий сервер не запускается: %v", err)
	}
	// Сервер поправили — прежний приговор не действует.
	fixed := servers["s-s2"]
	fixed.Insecure = false
	if a.xray.Rejected(fixed) != "" {
		t.Fatal("исправленный сервер всё ещё считается неподходящим")
	}
}

func TestXrayRejectedServer(t *testing.T) {
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("нужен python3")
	}
	exe := filepath.Join(t.TempDir(), "xray.sh")
	if err := os.WriteFile(exe, []byte(fakeXrayScript), 0o755); err != nil {
		t.Fatal(err)
	}
	a := xrayFixture(t, exe)
	checkXrayRejects(t, a)
	// Уже известно, кто не подходит: новый набор запускается с первого раза.
	calls := filepath.Join(a.xray.dir(), "calls")
	os.Remove(calls)
	if ports := a.xray.Sync(map[string]Server{"s-s1": xhttpServer("s1", false), "s-s2": xhttpServer("s2", true)}); len(ports) != 1 {
		t.Fatalf("порты: %v", ports)
	}
	if b, _ := os.ReadFile(calls); strings.Count(string(b), "run") != 1 {
		t.Fatalf("лишние проверки: %q", b)
	}
}

// XRAY=/путь/xray go test -run TestXrayRejectedWithCore .
func TestXrayRejectedWithCore(t *testing.T) {
	exe := os.Getenv("XRAY")
	if exe == "" {
		t.Skip("нужен XRAY")
	}
	checkXrayRejects(t, xrayFixture(t, exe))
}

func TestXrayRejectText(t *testing.T) {
	got := xrayRejectText("Xray 26\nFailed to start: main: failed > infra/conf: bad id 11111111-2222-3333-4444-555555555555\n")
	if strings.Contains(got, "11111111") || !strings.Contains(got, "bad id …") {
		t.Fatal(got)
	}
}
