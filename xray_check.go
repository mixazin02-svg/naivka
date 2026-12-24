package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Все серверы, которым нужен Xray, работают в одном процессе и в одном конфиге. Xray проверяет конфиг
// целиком: один сервер, который новая версия больше не принимает, не давал запуститься остальным.
// Поэтому, если Xray не запустился, находим такие серверы и запускаем его без них.

// xrayServerKey — сервер и версия Xray: поменялось что-то одно — проверяем заново.
func (x *Xray) xrayServerKey(sv Server) string {
	sv.Name, sv.ID = "", ""
	b, _ := json.Marshal(sv)
	h := sha256.Sum256(append(b, []byte("\x00"+x.snapshot().Installed)...))
	return hex.EncodeToString(h[:12])
}

// Rejected — почему установленный Xray не принимает этот сервер ("" — принимает или ещё не проверяли).
func (x *Xray) Rejected(sv Server) string {
	x.badMu.Lock()
	n := len(x.bad)
	x.badMu.Unlock()
	if n == 0 || !needsXray(sv) {
		return ""
	}
	k := x.xrayServerKey(sv)
	x.badMu.Lock()
	defer x.badMu.Unlock()
	return x.bad[k]
}

func (a *App) xrayRejected(sv Server) string {
	if a.xray == nil {
		return ""
	}
	return a.xray.Rejected(sv)
}

func (x *Xray) splitRejected(servers map[string]Server) (good map[string]Server, bad map[string]string) {
	good, bad = map[string]Server{}, map[string]string{}
	for t, sv := range servers {
		if why := x.Rejected(sv); why != "" {
			bad[t] = why
		} else {
			good[t] = sv
		}
	}
	return
}

// findRejected ищет серверы, из-за которых Xray не принимает конфиг, и запоминает их. Делит список
// пополам, а не проверяет каждый: в подписке бывают сотни серверов. Возвращает, сколько нашлось.
func (x *Xray) findRejected(servers map[string]Server) int {
	found := x.rejectedBy(x.exePath(), x.snapshot().Installed, servers)
	x.badMu.Lock()
	defer x.badMu.Unlock()
	if x.bad == nil {
		x.bad = map[string]string{}
	}
	for t, why := range found {
		x.bad[x.xrayServerKey(servers[t])] = why
	}
	return len(found)
}

// rejectedBy — какие из серверов не принимает этот Xray и почему: тег → причина.
func (x *Xray) rejectedBy(exe, version string, servers map[string]Server) map[string]string {
	tags := make([]string, 0, len(servers))
	for t := range servers {
		tags = append(tags, t)
	}
	sort.Strings(tags)
	dir, err := os.MkdirTemp(x.a.core.runDir(), "xray-check")
	if err != nil {
		return nil
	}
	defer os.RemoveAll(dir)
	var (
		mu    sync.Mutex
		found = map[string]string{}
		slots = make(chan struct{}, 4)
		file  int
	)
	test := func(tags []string) (string, bool) {
		slots <- struct{}{}
		defer func() { <-slots }()
		set, ports := map[string]Server{}, map[string]int{}
		for i, t := range tags {
			set[t], ports[t] = servers[t], 20000+i // проверка порты не занимает
		}
		mu.Lock()
		file++
		p := filepath.Join(dir, fmt.Sprintf("%d.json", file))
		mu.Unlock()
		b, _ := json.Marshal(xrayConfigFor(version, set, ports))
		if os.WriteFile(p, b, 0o600) != nil {
			return "", true
		}
		return testXrayConfig(exe, p)
	}
	var walk func(tags []string)
	walk = func(tags []string) {
		out, ok := test(tags)
		if ok {
			return
		}
		if len(tags) == 1 {
			mu.Lock()
			found[tags[0]] = xrayRejectText(out)
			mu.Unlock()
			return
		}
		var wg sync.WaitGroup
		for _, half := range [][]string{tags[:len(tags)/2], tags[len(tags)/2:]} {
			wg.Add(1)
			go func(half []string) { defer wg.Done(); walk(half) }(half)
		}
		wg.Wait()
	}
	walk(tags)
	return found
}

// testXrayConfig — принимает ли Xray конфиг. Не удалось проверить (антивирус, нет файла) — сервер не виноват.
func testXrayConfig(exe, path string) (out string, ok bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "run", "-test", "-c", path)
	cmd.Dir = filepath.Dir(exe)
	hideWindow(cmd)
	b, err := cmd.CombinedOutput()
	if _, exited := err.(*exec.ExitError); !exited || ctx.Err() != nil {
		return "", true
	}
	return string(b), false
}

var xrayUUIDRe = regexp.MustCompile(`[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}`)

// xrayRejectText — понятная причина вместо сообщения Xray.
func xrayRejectText(out string) string {
	low := strings.ToLower(out)
	switch {
	case strings.Contains(low, "allowinsecure"):
		return "новый Xray больше не разрешает отключать проверку сертификата — снимите «Не проверять сертификат» или попросите у владельца сервера ссылку с настоящим сертификатом"
	case strings.Contains(low, "without tls or other encryption"):
		return "новый Xray не пускает VLESS без шифрования — попросите у владельца сервера ссылку с TLS или Reality"
	}
	line := ""
	for _, l := range strings.Split(out, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			line = l // причина — в последней строке
		}
	}
	if i := strings.LastIndex(line, " > "); i >= 0 {
		line = line[i+3:]
	}
	return "Xray не принимает настройки сервера: " + engineReason(line)
}
