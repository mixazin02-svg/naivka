package main

import (
	"context"
	"errors"
	"net"
	"strings"
	"testing"
	"time"
)

func alertApp(t *testing.T) (*App, *OwnWatch, *time.Time) {
	t.Helper()
	a := &App{dir: t.TempDir(), settings: DefaultSettings()}
	a.mon = &Monitor{a: a}
	a.core = &Core{logs: &LogRing{max: 50}}
	w := newOwnWatch(a)
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.Local)
	w.now = func() time.Time { return now }
	w.dial = func(context.Context, string) error { return nil }
	w.internet = func(context.Context) bool { return true }
	return a, w, &now
}

func eventTexts(a *App) string {
	var out []string
	for _, e := range a.mon.events {
		out = append(out, e.Kind+": "+e.Text)
	}
	return strings.Join(out, "\n")
}

func TestOwnAlertsUDPAndCerts(t *testing.T) {
	a, w, now := alertApp(t)
	o := OwnHost{ID: "h", Name: "VPS", Host: "vps.example"}
	servers := []Server{
		{ID: "hy", Type: "hysteria2", Name: "HY", Host: "vps.example", Port: 8443},
		{ID: "hyo", Type: "hysteria2", Name: "HY obfs", Host: "vps.example", Port: 8444, Obfs: "salamander"},
		{ID: "tr", Type: "trojan", Name: "Trojan", Host: "vps.example", Port: 443},
		{ID: "re", Type: "vless", Security: "reality", Host: "vps.example", Port: 8443},
	}
	if q := quicTargets(o, servers); len(q) != 1 || q[0].ID != "hy" {
		t.Fatal("QUIC без маскировки:", q)
	}
	if c := certTargets(o, servers); len(c) != 1 || c[0].ID != "tr" {
		t.Fatal("сертификат только у своего TLS:", c)
	}
	udpOK := false
	w.quic = func(string) error {
		if udpOK {
			return nil
		}
		return errors.New("timeout")
	}
	expiry := now.Add(10 * 24 * time.Hour)
	w.cert = func(Server) (time.Time, error) { return expiry, nil }
	w.record(o, 1)
	w.alerts(o, servers, 1)
	if strings.Contains(eventTexts(a), "UDP") {
		t.Fatal("одна неудача UDP — ещё не повод")
	}
	if !strings.Contains(eventTexts(a), "«Trojan» на своём сервере «VPS» истекает 29.12.2026 (через 10 дней)") {
		t.Fatal(eventTexts(a))
	}
	*now = now.Add(31 * time.Minute)
	w.alerts(o, servers, 1)
	if !strings.Contains(eventTexts(a), "отвечает, но Hysteria2 не отвечает по UDP") || w.View()["h"].UDP["hy"].OK {
		t.Fatal(eventTexts(a))
	}
	n := len(a.mon.events)
	*now = now.Add(13 * time.Hour)
	w.alerts(o, servers, 1) // тот же порог сертификата и тот же день UDP — без повторов
	if len(a.mon.events) != n {
		t.Fatal("повтор:", eventTexts(a))
	}
	udpOK = true
	*now = now.Add(31 * time.Minute)
	w.alerts(o, servers, 1)
	if !w.View()["h"].UDP["hy"].OK || w.View()["h"].Certs["tr"] != expiry.Unix() {
		t.Fatalf("%+v", w.View()["h"])
	}
	// Сервер целиком не отвечает — ранние проверки не запускаются.
	w.quic = func(string) error {
		t.Fatal("проверка при недоступном сервере")
		return nil
	}
	*now = now.Add(time.Hour)
	w.alerts(o, servers, 0)
}

func TestOwnAlertsPaidAndDisk(t *testing.T) {
	a, w, now := alertApp(t)
	o := OwnHost{ID: "h", Name: "VPS", Host: "vps.example", PaidUntil: "2026-12-24"}
	w.paidAlert(o, *now)
	w.paidAlert(o, *now)
	*now = now.Add(48 * time.Hour)
	w.paidAlert(o, *now)
	*now = now.Add(72 * time.Hour)
	w.paidAlert(o, *now)
	*now = now.Add(24 * time.Hour)
	w.paidAlert(o, *now)
	all := eventTexts(a)
	for _, want := range []string{"заканчивается 24.12.2026 (через 5 дней)", "заканчивается 24.12.2026 (через 3 дня)", "заканчивается сегодня", "закончилась 24.12.2026"} {
		if !strings.Contains(all, want) {
			t.Fatal(want, "\n", all)
		}
	}
	if strings.Count(all, "через 5 дней") != 1 {
		t.Fatal("повтор напоминания:", all)
	}
	w.noteReport(o, map[string]float64{"disk_total": 20 << 30, "disk_used": 19.5 * (1 << 30)})
	if !strings.Contains(eventTexts(a), "свободно 0,5 ГиБ из 20 ГиБ") || w.View()["h"].Disk.Free != 1<<29 {
		t.Fatal(eventTexts(a))
	}
}

func TestQuicProbeAgainstFakeServer(t *testing.T) {
	pc, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Skip(err)
	}
	defer pc.Close()
	go func() {
		buf := make([]byte, 2048)
		for {
			n, from, err := pc.ReadFrom(buf)
			if err != nil {
				return
			}
			if n >= 1200 && buf[0]&0x80 != 0 {
				// Version Negotiation: версия 0, затем списки соединений и версий.
				pc.WriteTo([]byte{0x80, 0, 0, 0, 0, 8, 1, 2, 3, 4, 5, 6, 7, 8, 8, 1, 2, 3, 4, 5, 6, 7, 8, 0, 0, 0, 1}, from)
			}
		}
	}()
	w := newOwnWatch(nil)
	if err := w.quicProbe(pc.LocalAddr().String()); err != nil {
		t.Fatal(err)
	}
	silent, _ := net.ListenPacket("udp", "127.0.0.1:0")
	defer silent.Close()
	if w.quicProbe(silent.LocalAddr().String()) == nil {
		t.Fatal("молчащий порт не должен считаться ответом")
	}
}

func TestDaysWord(t *testing.T) {
	for n, want := range map[int]string{1: "1 день", 3: "3 дня", 5: "5 дней", 11: "11 дней", 21: "21 день", 0: "меньше дня"} {
		if got := daysWord(n); got != want {
			t.Fatal(n, got)
		}
	}
}
