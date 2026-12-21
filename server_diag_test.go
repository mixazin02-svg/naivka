package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"math/big"
	"net"
	"strings"
	"testing"
	"time"
)

// diagPeer — сервер за «провайдером»: решает по первому куску данных, пропустить соединение или оборвать.
func diagPeer(t *testing.T, block func(first []byte) bool) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	cert := diagCert(t)
	go func() {
		for {
			c, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer c.Close()
				b := make([]byte, 4096)
				n, err := c.Read(b)
				if err != nil || block(b[:n]) {
					return
				}
				t := tls.Server(&replayConn{Conn: c, head: b[:n]}, &tls.Config{Certificates: []tls.Certificate{cert}})
				_ = t.Handshake()
				_, _ = io.Copy(io.Discard, t)
			}()
		}
	}()
	return ln.Addr().String()
}

type replayConn struct {
	net.Conn
	head []byte
}

func (c *replayConn) Read(b []byte) (int, error) {
	if len(c.head) > 0 {
		n := copy(b, c.head)
		c.head = c.head[n:]
		return n, nil
	}
	return c.Conn.Read(b)
}

func TestServerDiagnosis(t *testing.T) {
	const sni = "mask.example"
	reality := Server{ID: "r", Type: "vless", Host: "vps.example", Port: 8443, Security: "reality", SNI: sni}
	refusedErr := errors.New("dial: connection refused")
	timeoutErr := errors.New("i/o timeout")
	pass := func([]byte) bool { return false }
	bySNI := func(b []byte) bool { return bytes.Contains(b, []byte(sni)) }
	all := func([]byte) bool { return true }
	fail := func() (int, error) { return 0, errors.New("timeout") }

	tr := loadTranslator()
	cases := []struct {
		name, want, action string
		sv                 Server
		set                func(d *serverDiag, ports map[string]any)
	}{
		{"работает", "ok", "", reality, func(d *serverDiag, _ map[string]any) { d.request = func() (int, error) { return 80, nil } }},
		{"VPN выключен, сервер отвечает", "reachable", "", reality, func(d *serverDiag, p map[string]any) { d.request = nil; p["8443"] = pass }},
		{"ключи", "keys", "", reality, func(d *serverDiag, p map[string]any) { p["8443"] = pass }},
		{"часы", "clock", "", reality, func(d *serverDiag, p map[string]any) {
			p["8443"] = pass
			d.clock = func() (time.Duration, bool) { return -3 * time.Hour, true }
		}},
		{"порт закрыт", "closed", "", reality, func(d *serverDiag, p map[string]any) { p["8443"] = refusedErr }},
		{"порт закрыт на своём", "closed", "", reality, func(d *serverDiag, p map[string]any) { p["8443"], d.own = refusedErr, true }},
		{"порт режут на своём", "port", "", reality, func(d *serverDiag, p map[string]any) { p["22"], d.own = refusedErr, true }},
		{"порт режут", "port", "", reality, func(d *serverDiag, p map[string]any) { p["22"] = refusedErr }},
		{"сервер молчит", "dead", "", reality, func(*serverDiag, map[string]any) {}},
		{"нет интернета", "offline", "", reality, func(d *serverDiag, _ map[string]any) { d.internet = func() bool { return false } }},
		{"нет домена", "dns", "", reality, func(d *serverDiag, _ map[string]any) {
			d.lookup = func(string) error { return errors.New("no such host") }
		}},
		{"обрыв при zapret", "zapret?", "nozapret", reality, func(d *serverDiag, p map[string]any) { p["8443"] = all; d.zapret = true }},
		{"маскировка помогает", "fragment", "fragment", reality, func(d *serverDiag, p map[string]any) { p["8443"] = bySNI }},
		{"режут имя", "sni", "", func() Server { s := reality; s.Fragment = "full"; return s }(), func(d *serverDiag, p map[string]any) { p["8443"] = bySNI }},
		{"режут всё", "tls", "", reality, func(d *serverDiag, p map[string]any) { p["8443"] = all }},
		{"UDP не доходит", "udp", "", Server{ID: "h", Type: "hysteria2", Host: "vps.example", Port: 443}, func(d *serverDiag, p map[string]any) { p["22"] = refusedErr }},
		{"UDP отвечает", "keys", "", Server{ID: "h", Type: "hysteria2", Host: "vps.example", Port: 443}, func(d *serverDiag, p map[string]any) {
			d.quic = func(string) error { return nil }
		}},
		{"UDP с маскировкой без VPN", "unknown", "", Server{ID: "h", Type: "hysteria2", Obfs: "salamander", Host: "vps.example", Port: 443}, func(d *serverDiag, _ map[string]any) { d.request = nil }},
		{"не для Xray", "settings", "", reality, func(d *serverDiag, _ map[string]any) { d.unusable = "новый Xray не пускает" }},
	}
	for _, c := range cases {
		c := c
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			ports := map[string]any{} // порт → ошибка или поведение провайдера
			addrs := map[string]string{}
			d := &serverDiag{request: fail, timeout: 700 * time.Millisecond, internet: func() bool { return true },
				lookup: func(string) error { return nil }, quic: func(string) error { return timeoutErr },
				clock: func() (time.Duration, bool) { return time.Second, true }}
			c.set(d, ports)
			for p, v := range ports {
				if f, ok := v.(func([]byte) bool); ok {
					addrs[p] = diagPeer(t, f)
				}
			}
			d.dial = func(ctx context.Context, addr string) (net.Conn, error) {
				_, port, _ := net.SplitHostPort(addr)
				if a := addrs[port]; a != "" {
					return (&net.Dialer{}).DialContext(ctx, "tcp", a)
				}
				if err, ok := ports[port].(error); ok {
					return nil, err
				}
				return nil, timeoutErr
			}
			r := d.run(c.sv)
			if r.Verdict != c.want || r.Action != c.action || r.Title == "" || r.Advice == "" {
				t.Fatalf("вывод %q (кнопка %q), нужен %q: %+v", r.Verdict, r.Action, c.want, r)
			}
			for _, text := range append([]string{r.Title, r.Advice}, stepTexts(r)...) {
				if en := tr.translate(text); hasCyrillic(en) && c.want != "settings" {
					t.Errorf("не переведено: %q → %q", text, en)
				}
			}
			if r.OK != (c.want == "ok" || c.want == "reachable") {
				t.Fatalf("признак «работает»: %+v", r)
			}
		})
	}
	// Вывод не раскрывает ключи.
	r := (&serverDiag{unusable: "x"}).run(reality)
	if strings.Contains(r.Title+r.Advice, reality.Host) {
		t.Fatal(r)
	}
}

func stepTexts(r diagResult) (out []string) {
	for _, s := range r.Steps {
		out = append(out, s.Name, s.Text)
	}
	return
}

func diagCert(t *testing.T) tls.Certificate {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tpl := &x509.Certificate{SerialNumber: big.NewInt(1), NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, tpl, tpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
}
