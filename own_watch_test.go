package main

import (
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

func TestOwnTargets(t *testing.T) {
	o := OwnHost{ID: "h", Host: "VPS.example", SSHPort: 2222}
	got := ownTargets(o, []Server{
		{Type: "vless", Host: "vps.example", Port: 443},
		{Type: "hysteria2", Host: "vps.example", Port: 8443},
		{Type: "naive", Host: "vps.example", Port: 443}, // тот же порт — один раз
		{Type: "naive", Host: "vps.example", Port: 9443, QUIC: true},
		{Type: "trojan", Host: "other.example", Port: 444},
	})
	if strings.Join(got, " ") != "VPS.example:443 VPS.example:2222" {
		t.Fatal(got)
	}
}

func TestOwnWatchConfirmsAndRecovers(t *testing.T) {
	a := &App{dir: t.TempDir(), settings: DefaultSettings()}
	a.mon = &Monitor{a: a}
	a.core = &Core{logs: &LogRing{max: 50}}
	w := newOwnWatch(a)
	now := time.Unix(1_800_000_000, 0)
	w.now = func() time.Time { return now }
	up, inet := false, true
	w.dial = func(context.Context, string) error {
		if up {
			return nil
		}
		return errors.New("refused")
	}
	w.internet = func(context.Context) bool { return inet }
	o := OwnHost{ID: "h", Name: "Мой VPS", Host: "vps.example"}
	step := func(d time.Duration) bool {
		now = now.Add(d)
		return w.record(o, w.probe(o, []string{"vps.example:443"}))
	}
	if !networkUp() {
		t.Skip("нет сетевых интерфейсов")
	}
	if !step(0) {
		t.Fatal("первый сбой — нужна перепроверка")
	}
	if w.View()["h"].Down {
		t.Fatal("один сбой ещё не «не отвечает»")
	}
	if step(time.Minute) || !w.View()["h"].Down {
		t.Fatal("второй сбой подряд — подтверждено")
	}
	inet = false
	step(5 * time.Minute) // без интернета — не в счёт
	up = true
	step(5 * time.Minute)
	v := w.View()["h"]
	if v.Down || len(v.Samples) != 4 || v.Samples[2].S != -1 || v.Uptime != 33.3 {
		t.Fatalf("%+v", v)
	}
	var texts []string
	for _, e := range a.mon.events {
		texts = append(texts, e.Text)
	}
	all := strings.Join(texts, "\n")
	if !strings.Contains(all, "«Мой VPS» не отвечает") || !strings.Contains(all, "снова отвечает (не отвечал 11 мин)") {
		t.Fatal(all)
	}
	// старше суток — выбрасывается
	step(25 * time.Hour)
	if n := len(w.View()["h"].Samples); n != 1 {
		t.Fatal("история за сутки:", n)
	}
}

func TestSocks5Connect(t *testing.T) {
	for _, code := range []byte{0, 5} {
		cl, sv := net.Pipe()
		go func() {
			defer sv.Close()
			b := make([]byte, 3)
			io.ReadFull(sv, b)
			sv.Write([]byte{5, 0})
			head := make([]byte, 5)
			io.ReadFull(sv, head) // 5 1 0 3 len
			io.ReadFull(sv, make([]byte, int(head[4])+2))
			sv.Write([]byte{5, code, 0, 1, 0, 0, 0, 0, 0, 0})
			if code == 0 {
				sv.Write([]byte("данные"))
			}
		}()
		err := socks5Connect(cl, "vps.example:443")
		if (err == nil) != (code == 0) {
			t.Fatal(code, err)
		}
		if code == 0 { // после ответа идут сразу данные сервера, без остатков адреса
			b := make([]byte, len("данные"))
			if _, err := io.ReadFull(cl, b); err != nil || string(b) != "данные" {
				t.Fatalf("в начале данных мусор: %q %v", b, err)
			}
		}
		cl.Close()
	}
}
