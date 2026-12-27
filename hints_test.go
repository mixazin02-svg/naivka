package main

import (
	"strings"
	"testing"
	"time"
)

// Свои правила лежат в файлах, и ядро называет только список. Счётчик правил должен работать и так.
func TestUserRuleHits(t *testing.T) {
	a := &App{dir: t.TempDir(), settings: DefaultSettings()}
	m := newMonitor(a)
	s := &Settings{Rules: []Rule{
		{Kind: "domain", Value: "yandex.net", Action: "direct"}, {Kind: "process", Value: "Chrome.exe", Action: "proxy"},
		{Kind: "domain", Value: "youtube.com", Action: "proxy"}, {Kind: "ip", Value: "203.0.113.0/24", Action: "block"},
	}}
	hit := func(rule, host, ip, proc string) {
		var c Conn
		c.Rule, c.Metadata.Host, c.Metadata.DestIP, c.Metadata.ProcessPath = rule, host, ip, proc
		m.countHit(c, s)
	}
	hit("rule_set=user-proxy-o", "mc.yandex.net", "", `C:\Program Files\Google\chrome.exe`) // правило «напрямую» для сайта тут ни при чём
	hit("rule_set=[user-proxy-d user-proxy-o]", "www.youtube.com", "", `C:\firefox.exe`)
	hit("rule_set=user-direct-d", "mc.yandex.net", "", `C:\chrome.exe`)
	hit("rule_set=user-block-o", "", "203.0.113.9", "")
	hit("rule_set=geosite-category-ru", "mc.yandex.net", "", `C:\chrome.exe`) // сработал список, а не своё правило
	hit("domain_suffix=youtube.com", "youtube.com", "", "")                   // прежний вид, без файлов
	want := map[string]int{"process|chrome.exe": 1, "domain|youtube.com": 2, "domain|yandex.net": 1, "ip|203.0.113.0/24": 1}
	if len(m.userHits) != len(want) {
		t.Fatalf("%v", m.userHits)
	}
	for k, n := range want {
		if m.userHits[k] != n {
			t.Errorf("%s: %d, нужно %d", k, m.userHits[k], n)
		}
	}
}

// «Оставить» спорное правило не переподключает и переживает сохранение.
func TestKeptRules(t *testing.T) {
	s := DefaultSettings()
	s.normalize()
	before := s.fingerprint()
	s.Experience.KeptRules = []string{"process|chrome.exe", "мусор", strings.Repeat("x|", 200)}
	s.normalize()
	if got := s.clone().Experience.KeptRules; len(got) != 1 || got[0] != "process|chrome.exe" {
		t.Fatalf("%q", got)
	}
	if s.fingerprint() != before {
		t.Fatal("«Оставить» вызвало бы переподключение")
	}
}

func TestReportGPU(t *testing.T) {
	a := setsApp(t, nil)
	a.zapret, a.tgws, a.xray, a.smart, a.wl = newZapret(a), newTgWs(a), newXray(a), newSmart(a), newWL(a)
	if strings.Contains(a.buildReport(), "видеодрайвера") {
		t.Fatal("сбоев не было")
	}
	a.gpuLost.Add(3)
	a.gpuLostAt.Store(time.Now().Unix())
	if r := a.buildReport(); !strings.Contains(r, "Сбоев видеодрайвера с запуска Naivka: 3") {
		t.Fatal(r[:900])
	}
}
