package main

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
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

// Прямая проверка через работающее ядро видит закрытый порт: ядро не должно отвечать «открыто» раньше,
// чем дозвонилось. SINGBOX=/путь/sing-box go test -run TestDirectProbeThroughCore .
func TestDirectProbeThroughCore(t *testing.T) {
	bin := os.Getenv("SINGBOX")
	if bin == "" {
		t.Skip("нужен SINGBOX")
	}
	ports := make([]int, 4)
	for i := range ports {
		p, err := freePort()
		if err != nil {
			t.Fatal(err)
		}
		ports[i] = p
	}
	s := DefaultSettings()
	s.MixedPort, s.Routing = ports[0], "global"
	s.Servers = []Server{{ID: "a", Type: "trojan", Name: "A", Host: "127.0.0.1", Port: 9, Security: "tls", Password: "p"}}
	s.Selected = "a"
	cfg, err := BuildConfig(s, ConfigEnv{ProbeDirectPort: ports[1], ProbeProxyPort: ports[2]})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	b, _ := json.Marshal(cfg)
	b = withoutRuleSets(b)
	_ = os.WriteFile(filepath.Join(dir, "c.json"), b, 0o600)
	cmd := exec.Command(bin, "run", "-D", dir, "-c", filepath.Join(dir, "c.json"))
	out := &bytes.Buffer{}
	cmd.Stdout, cmd.Stderr = out, out
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Kill(); _ = cmd.Wait() }()
	open := diagPeer(t, func([]byte) bool { return false })
	try := func(addr string) error {
		var c net.Conn
		var err error
		for i := 0; i < 50; i++ {
			if c, err = net.Dial("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(ports[1]))); err == nil {
				break
			}
			time.Sleep(100 * time.Millisecond)
		}
		if err != nil {
			t.Fatalf("ядро не запустилось: %s", out)
		}
		defer c.Close()
		_ = c.SetDeadline(time.Now().Add(5 * time.Second))
		return socks5Connect(c, addr)
	}
	if err := try(open); err != nil {
		t.Fatalf("открытый порт: %v", err)
	}
	if err := try(net.JoinHostPort("127.0.0.1", strconv.Itoa(ports[3]))); err == nil || !refused(err) {
		t.Fatalf("закрытый порт выглядит открытым: %v", err)
	}
}

// withoutRuleSets убирает списки, которые ядро качает из интернета при запуске, и правила с ними.
// Порядок остальных правил не меняется.
func withoutRuleSets(b []byte) []byte {
	var cfg map[string]any
	_ = json.Unmarshal(b, &cfg)
	for _, part := range []string{"route", "dns"} {
		m, _ := cfg[part].(map[string]any)
		delete(m, "rule_set")
		rules, _ := m["rules"].([]any)
		keep := []any{}
		for _, r := range rules {
			if rb, _ := json.Marshal(r); !bytes.Contains(rb, []byte(`"rule_set"`)) {
				keep = append(keep, r)
			}
		}
		m["rules"] = keep
	}
	out, _ := json.Marshal(cfg)
	return out
}

// В Windows ядро отвечает на отказ общим кодом, а причину пишет в журнал — на языке системы.
func TestCoreRefused(t *testing.T) {
	const addr = "vps.example:443"
	line := func(addr, why string) string {
		return "ERROR [1 22ms] connection: open connection to " + addr + " using outbound/direct[direct]: dial tcp 203.0.113.5:443: " + why
	}
	english := "connectex: No connection could be made because the target machine actively refused it."
	for _, c := range []struct {
		name, text string
		want       bool
	}{
		{"отказ по-английски", line(addr, english), true},
		{"отказ на языке системы", line(addr, "connectex: "+winConnRefused.Error()), true},
		{"нет ответа", line(addr, "i/o timeout"), false},
		{"отказал другой порт", line("vps.example:4430", english), false},
		{"тишина", "", false},
	} {
		logs := &LogRing{max: 10}
		logs.Add(line(addr, english)) // прошлая проверка не считается
		seen := logs.last()
		go func() {
			time.Sleep(30 * time.Millisecond)
			logs.Add(c.text)
		}()
		if got := coreRefused(logs, seen, addr, 200*time.Millisecond); got != c.want {
			t.Errorf("%s: %v", c.name, got)
		}
	}
	native := &net.OpError{Op: "dial", Net: "tcp", Err: os.NewSyscallError("connectex", winConnRefused)}
	if !refused(native) || humanErr(native) != "соединение отклонено" {
		t.Error("отказ Windows не узнан:", humanErr(native))
	}
	reset := &net.OpError{Op: "read", Net: "tcp", Err: os.NewSyscallError("wsarecv", winConnReset)}
	if refused(reset) || humanErr(reset) != "соединение сброшено" {
		t.Error("обрыв Windows не узнан:", humanErr(reset))
	}
}

// Русская Windows пишет ошибки по-русски — следящие за журналом должны их понимать.
func TestRussianWindowsErrors(t *testing.T) {
	const reset = "Удаленный хост принудительно разорвал существующее подключение."
	const refuse = "Подключение не установлено, т.к. конечный компьютер отверг запрос на подключение."
	tr := func(l string) string { return translateErrors(l, reset, refuse) }
	smart := "ERROR [1 22ms] connection: open connection to example.com:443 using outbound/direct[direct]: read tcp 10.0.0.2:5->203.0.113.5:443: wsarecv: " + reset
	if smartFailRe.MatchString(smart) || !smartFailRe.MatchString(tr(smart)) {
		t.Error("умный режим:", tr(smart))
	}
	zap := strings.Replace(smart, "outbound/direct[direct]", "outbound/selector["+tagZapretOut+"]", 1)
	if _, _, ok := parseZapretFail(tr(zap)); !ok {
		t.Error("zapret:", tr(zap))
	}
	dns := "ERROR dns: exchange: read tcp 10.0.0.2:5->77.88.8.8:853: wsarecv: " + reset
	if !dnsFailLine(tr(dns), "77.88.8.8") {
		t.Error("DNS:", tr(dns))
	}
	if !refusedText(tr("connectex: " + refuse)) {
		t.Error("отказ:", tr(refuse))
	}
	if english := "dial tcp 203.0.113.5:443: i/o timeout"; tr(english) != english {
		t.Error("лишняя замена")
	}
}
