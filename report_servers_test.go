package main

import (
	"fmt"
	"strings"
	"testing"
)

func TestReportServersShowsSelectionAndActualRoute(t *testing.T) {
	s := DefaultSettings()
	s.Servers = []Server{
		{ID: "a", Type: "vless", Security: "reality", Transport: "tcp", Fingerprint: "chrome"},
		{ID: "b", Type: "mieru"},
		{ID: "c", Type: "vless", Security: "tls", Transport: "xhttp"},
		{ID: "d", Type: "anytls", Fingerprint: "randomizednoalpn"},
	}
	s.Selected = "b"
	var out []string
	line := func(f string, v ...any) { out = append(out, fmt.Sprintf(f, v...)) }
	reportServers(line, s, &ProxyView{Selected: "s-a", Delays: map[string]int{"s-a": 0, "s-b": 120}}, false, func(Server) string { return "" })
	text := strings.Join(out, "\n")
	for _, want := range []string{
		"Выбран в настройках: сервер-2; переход на рабочий сервер: true",
		"Трафик сейчас идёт через: сервер-1",
		"сервер-1: Reality (vless, tcp) — не ответил на проверку",
		"сервер-2: Mieru (mieru) — выбран, 120 мс",
		"сервер-3: VLESS (vless, xhttp) — не в конфиге: нужен Xray",
		"сервер-4: AnyTLS (anytls) — не в конфиге: отпечаток браузера «randomizednoalpn»",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("нет %q в\n%s", want, text)
		}
	}
	if strings.Contains(text, "Трафик сейчас") && reportServersNoCore(s) {
		t.Error("без ядра строки о трафике быть не должно")
	}
}

func reportServersNoCore(s *Settings) bool {
	var out []string
	reportServers(func(f string, v ...any) { out = append(out, fmt.Sprintf(f, v...)) }, s, nil, true, func(Server) string { return "" })
	return strings.Contains(strings.Join(out, "\n"), "Трафик сейчас")
}

func TestReportCollapsesIPv6ProxyNoise(t *testing.T) {
	in := "a\n" + `+0300 ERROR [1 31ms] inbound/mixed[mixed-in]: process connection from 127.0.0.1:1: read http request: parse "http://2001:67c:4e8:f002::a:443": invalid port ":67c:4e8:f002::a:443" after host` + "\nb\n"
	got := reportLogLines(in)
	if strings.Contains(got, "invalid port") || !strings.Contains(got, "опущено строк: 1") || !strings.Contains(got, "a\nb\n") {
		t.Fatal(got)
	}
}

func TestNoLinkTextExplainsDisabledFailover(t *testing.T) {
	s := DefaultSettings()
	s.Servers = []Server{{ID: "a", Name: "NL"}}
	name := func(string) string { return "NL" }
	s.Selected = "auto"
	if got := noLinkText(s, name); got != "Нет связи через сервер — переподключаю соединения" {
		t.Fatal(got)
	}
	s.Selected, s.Failover = "a", false
	if got := noLinkText(s, name); !strings.Contains(got, "«NL» не отвечает") || !strings.Contains(got, "Переходить на рабочий сервер") {
		t.Fatal(got)
	}
}
