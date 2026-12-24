package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// clashFixture — тот же набор, что отдают панели: якоря, строчный и блочный вид, числа без кавычек.
const clashFixture = `port: 7890
mode: rule
dns:
  nameserver: ["https://malicious.invalid/dns-query"]
common: &common
  type: vless
  server: 1.2.3.4
  port: 443
  uuid: ` + pcUUID + `
proxies:
  - name: "\U0001F1F3\U0001F1F1 Reality"
    <<: *common
    network: tcp
    tls: true
    udp: true
    flow: xtls-rprx-vision
    servername: a.com
    client-fingerprint: firefox
    reality-opts:
      public-key: ` + pcPBK + `
      short-id: 01234567
  - {name: 'VM: ws', type: vmess, server: 1.2.3.5, port: "443", uuid: ` + pcUUID + `, alterId: 0, cipher: auto, tls: true, servername: a.com, network: ws, ws-opts: {path: /vm, headers: {Host: cdn.a.com}, max-early-data: 2048, early-data-header-name: Sec-WebSocket-Protocol}}
  - {name: Trojan gRPC, type: trojan, server: t.example, port: 443, password: 0123, sni: a.com, network: grpc, grpc-opts: {grpc-service-name: svc}, alpn: [h2], skip-cert-verify: true}
  - {name: SS, type: ss, server: 1.2.3.6, port: 8388, cipher: aes-128-gcm, password: "p#w"}
  - {name: HY2, type: hysteria2, server: h.example, ports: 20000-30000/443, password: pw, obfs: salamander, obfs-password: ob, sni: a.com, up: "30 Mbps", down: 1 Gbps}
  - {name: TUIC, type: tuic, server: 1.2.3.7, port: 443, uuid: ` + pcUUID + `, password: pw, alpn: [h3], congestion-controller: cubic, udp-relay-mode: quic}
  - {name: AnyTLS, type: anytls, server: 1.2.3.8, port: 443, password: pw, sni: a.com}
  - {name: Mieru, type: mieru, server: 1.2.3.9, port-range: 2090-2099, transport: TCP, username: u, password: p}
  - name: XHTTP
    type: vless
    server: 1.2.3.10
    port: 443
    uuid: ` + pcUUID + `
    tls: true
    servername: a.com
    network: xhttp
    xhttp-opts:
      path: /x
      mode: packet-up
      no-grpc-header: true
  - {name: HTTP mask, type: vmess, server: 1.2.3.11, port: 80, uuid: ` + pcUUID + `, alterId: 0, cipher: auto, network: http, http-opts: {path: [/a, /b], headers: {Host: [x.com], Connection: [keep-alive]}}}
  - {name: Direct, type: direct}
  - {name: Chain, type: ss, server: 1.2.3.6, port: 1, cipher: aes-128-gcm, password: secret-pass, dialer-proxy: SS}
  - {name: Plugin, type: ss, server: 1.2.3.6, port: 1, cipher: aes-128-gcm, password: secret-pass, plugin: obfs}
  - {name: SSR, type: ssr, server: 1.2.3.6, port: 1, password: secret-pass}
  - {name: Pinned, type: trojan, server: 1.2.3.6, port: 1, password: secret-pass, fingerprint: "aa:bb"}
  - {name: Bad port, type: trojan, server: 1.2.3.6, port: 99999, password: secret-pass}
  - {name: Bad id, type: vless, server: 1.2.3.6, port: 443, uuid: "bad id with spaces", tls: true}
  - just a string
proxy-groups:
  - {name: PROXY, type: select, proxies: [Reality]}
rules:
  - MATCH,PROXY
`

func TestSubscriptionClash(t *testing.T) {
	want := []string{
		"vless://" + pcUUID + "@1.2.3.4:443?security=reality&sni=a.com&fp=firefox&pbk=" + pcPBK + "&sid=01234567&flow=xtls-rprx-vision&type=tcp#🇳🇱 Reality",
		vmessLink(`{"v":"2","ps":"VM: ws","add":"1.2.3.5","port":"443","id":"` + pcUUID + `","aid":"0","scy":"auto","net":"ws","host":"cdn.a.com","path":"/vm?ed=2048","tls":"tls","sni":"a.com"}`),
		"trojan://0123@t.example:443?sni=a.com&type=grpc&serviceName=svc&alpn=h2&allowInsecure=1#Trojan gRPC",
		"ss://" + base64.RawURLEncoding.EncodeToString([]byte("aes-128-gcm:p#w")) + "@1.2.3.6:8388#SS",
		"hysteria2://pw@h.example:20000?mport=20000-30000,443&obfs=salamander&obfs-password=ob&sni=a.com&upmbps=30&downmbps=1000#HY2",
		"tuic://" + pcUUID + ":pw@1.2.3.7:443?alpn=h3&congestion_control=cubic&udp_relay_mode=quic#TUIC",
		"anytls://pw@1.2.3.8:443?sni=a.com#AnyTLS",
		"",
		"vless://" + pcUUID + "@1.2.3.10:443?security=tls&sni=a.com&type=xhttp&path=%2Fx&mode=packet-up&extra=%7B%22noGRPCHeader%22%3Atrue%7D#XHTTP",
		vmessLink(`{"v":"2","ps":"HTTP mask","add":"1.2.3.11","port":"80","id":"` + pcUUID + `","aid":"0","scy":"auto","net":"tcp","type":"http","host":"x.com","path":"/a,/b"}`),
	}
	for name, body := range map[string]string{"yaml": clashFixture, "crlf": strings.ReplaceAll(clashFixture, "\n", "\r\n"),
		"base64": base64.StdEncoding.EncodeToString([]byte(strings.ReplaceAll(clashFixture, "https://malicious.invalid/dns-query", "1.1.1.1")))} {
		var notes []string
		list, skipped, err := parseSubscriptionNotes(body, &notes)
		if err != nil || len(list) != len(want) || skipped != 7 || len(notes) != 7 {
			t.Fatalf("%s: %v, серверов %d, пропущено %d\n%s", name, err, len(list), skipped, strings.Join(notes, "\n"))
		}
		for i, link := range want {
			if link == "" {
				if m := list[i]; m.Type != "mieru" || m.Port != 2090 || m.Username != "u" || m.Mieru.Bindings[0].PortRange != "2090-2099" {
					t.Fatalf("mieru: %+v", m)
				}
				continue
			}
			sv := parseOne(t, link)
			if s := (&Settings{Servers: []Server{sv}}); true {
				s.normalize()
				sv = s.Servers[0]
			}
			got := list[i]
			sv.ID, got.ID = "", ""
			if sv != got {
				t.Errorf("%s: отличается от сервера из ссылки\nссылка: %+v\nClash:  %+v", name, sv, got)
			}
		}
		text := strings.Join(notes, "\n")
		for _, part := range []string{"«Chain» (ss): цепочка", "«Plugin» (ss): плагины", "«SSR» (ssr): протокол не поддерживается", "«Pinned» (trojan): свой или закреплённый", "«Bad port» (trojan): неверный порт", "«Bad id» (vless): неверный UUID"} {
			if !strings.Contains(text, part) {
				t.Errorf("нет заметки %q в\n%s", part, text)
			}
		}
		if strings.Contains(text, "secret-pass") {
			t.Fatal("в заметках пароль")
		}
	}
}

func TestSubscriptionClashDamaged(t *testing.T) {
	for name, body := range map[string]string{
		"нет серверов":            "proxies: []\nrules: []\n",
		"только ссылка на список": "proxy-providers:\n  a: {type: http, url: 'https://x.invalid/private-token'}\n",
		"сломан":                  "proxies:\n  - {name: a, type: ss\n   server: [\n",
		"не список":               "proxies: 5\n",
		"сам в себе":              "proxies: &a\n  - *a\n  - {name: x, <<: *a}\n",
	} {
		list, _, err := parseSubscription(body)
		if err == nil || len(list) != 0 || strings.Contains(err.Error(), "private-token") {
			t.Errorf("%s: %v %d", name, err, len(list))
		}
	}
	// «Бомба»: ссылки внутри ссылок — разбор заканчивается быстро и без памяти на миллиарды строк.
	bomb := "a0: &a0 [x, x, x, x, x, x, x, x, x, x]\n"
	for i := 1; i < 12; i++ {
		ref := "*a" + string(rune('0'+i-1))
		if i > 10 {
			ref = "*b"
		}
		name := "a" + string(rune('0'+i))
		if i >= 10 {
			name = "b"
		}
		bomb += name + ": &" + name + " [" + strings.Repeat(ref+", ", 9) + ref + "]\n"
	}
	if list, _, err := parseSubscription(bomb + "proxies:\n  - {name: x, type: ss, server: a.b, port: 1, cipher: *a9}\n"); err == nil || len(list) != 0 {
		t.Fatal(err, len(list))
	}
}

// Конфиг sing-box, собранный самой Naivka, читается обратно в те же серверы.
func TestSubscriptionSingbox(t *testing.T) {
	var outbounds []any
	want := map[string]Server{}
	for name, link := range profileCompatLinks {
		sv := parseOne(t, link)
		if needsXray(sv) {
			continue
		}
		s := &Settings{Servers: []Server{sv}}
		s.normalize()
		sv = s.Servers[0]
		sv.Name = name
		ob := protoOutbound(sv, name)
		if sv.Type == "vless" {
			ob = vlessOutbound(sv, name)
		}
		outbounds = append(outbounds, ob)
		sv.ID = ""
		want[name] = sv
	}
	for _, sv := range []Server{
		{Type: "naive", Name: "naive", Host: "n.example", Port: 443, SNI: "n.example", Username: "u", Password: "p", QUIC: true},
		{Type: "anytls", Name: "anytls", Host: "a.example", Port: 443, SNI: "a.example", Password: "p", Fingerprint: "chrome", PinSHA256: strings.Repeat("A", 43) + "="},
		{Type: "shadowsocks", Name: "ss", Host: "1.2.3.4", Port: 8388, Method: "aes-128-gcm", Password: "p"},
	} {
		if ob := protoOutbound(sv, sv.Name); ob != nil {
			outbounds = append(outbounds, ob)
		} else {
			outbounds = append(outbounds, M{"type": "naive", "tag": sv.Name, "server": sv.Host, "server_port": sv.Port, "username": sv.Username, "password": sv.Password,
				"quic": true, "tls": M{"enabled": true, "server_name": sv.SNI}})
		}
		want[sv.Name] = sv
	}
	good := len(outbounds)
	outbounds = append(outbounds, M{"type": "direct", "tag": "d"}, M{"type": "selector", "tag": "s", "outbounds": []any{"ss"}},
		M{"type": "wireguard", "tag": "wg", "server": "1.1.1.1"},
		M{"type": "shadowsocks", "tag": "chained", "server": "1.1.1.1", "server_port": 1, "method": "aes-128-gcm", "password": "secret-pass", "detour": "ss"},
		M{"type": "trojan", "tag": "own cert", "server": "1.1.1.1", "server_port": 1, "password": "secret-pass", "tls": M{"enabled": true, "certificate": []any{"-----BEGIN"}}},
		M{"type": "vless", "tag": "quic", "server": "1.1.1.1", "server_port": 1, "uuid": pcUUID, "transport": M{"type": "quic"}})
	cfg := M{"outbounds": outbounds, "route": M{"final": "d"}, "inbounds": []any{M{"type": "mixed", "listen_port": 9999}}, "dns": M{"servers": []any{"malicious.invalid"}}}
	single, _ := json.Marshal(cfg)
	list, _ := json.Marshal([]any{cfg})
	for _, body := range []string{string(single), string(list), base64.StdEncoding.EncodeToString(single)} {
		var notes []string
		got, skipped, err := parseSubscriptionNotes(body, &notes)
		if err != nil || skipped != 4 || len(got) != good {
			t.Fatalf("%v: серверов %d из %d, пропущено %d\n%s", err, len(got), good, skipped, strings.Join(notes, "\n"))
		}
		for _, sv := range got {
			w := want[sv.Name]
			// Имя сайта Naivka подставляет сама, когда его нет в профиле, — в конфиге оно уже есть.
			w.SNI = tlsServerName(w)
			if w.Security == "none" || w.Type == "shadowsocks" {
				w.SNI = ""
			}
			if w.Flow != "" {
				w.Flow = singboxFlow(w.Flow)
			}
			if w.Path == "" && (w.Transport == "ws" || w.Transport == "httpupgrade") {
				w.Path = "/"
			}
			sv.HostHeader, w.HostHeader = firstHost(sv.HostHeader), firstHost(w.HostHeader)
			a, _ := json.Marshal(protoOrVless(w))
			b, _ := json.Marshal(protoOrVless(sv))
			if string(a) != string(b) || sv.Type != w.Type || sv.Host != w.Host || sv.Port != w.Port {
				t.Errorf("%s:\nбыло  %s\nстало %s", sv.Name, a, b)
			}
		}
		text := strings.Join(notes, "\n")
		for _, part := range []string{"«wg» (wireguard): протокол", "«chained» (shadowsocks): цепочка", "«own cert» (trojan): свой", `«quic» (vless): транспорт "quic"`} {
			if !strings.Contains(text, part) {
				t.Errorf("нет заметки %q в\n%s", part, text)
			}
		}
		if strings.Contains(text, "secret-pass") {
			t.Fatal("в заметках пароль")
		}
	}
}

func protoOrVless(sv Server) M {
	if sv.Type == "vless" {
		return vlessOutbound(sv, "x")
	}
	if ob := protoOutbound(sv, "x"); ob != nil {
		return ob
	}
	return M{"server": sv.Host, "port": sv.Port, "user": sv.Username, "password": sv.Password, "quic": sv.QUIC, "uot": sv.UoT, "sni": tlsServerName(sv)}
}

// Конфиг берётся, только если сервис не отдаёт обычных ссылок: иначе у прежних подписок сменились бы серверы.
func TestSubscriptionPrefersLinks(t *testing.T) {
	const clash = "proxies:\n  - {name: From Clash, type: trojan, server: c.example, port: 443, password: p}\n"
	const links = "trojan://p@l.example:443#From links"
	for _, c := range []struct{ name, first, second, client, want string }{
		{"есть ссылки", clash, links, "", "From links"},
		{"ссылок нет", clash, clash, "", "From Clash"},
		{"второй ответ сломан", clash, "<html>", "", "From Clash"},
		{"второй ответ — отказ", clash, "403", "", "From Clash"},
		{"режим Happ — один запрос", clash, "unused", "happ", "From Clash"},
		{"сразу ссылки", links, "unused", "", "From links"},
	} {
		requests := 0
		hc := &http.Client{Transport: scoreTransport(func(r *http.Request) (*http.Response, error) {
			body, code := c.first, 200
			if requests++; requests > 1 {
				body = c.second
			}
			if body == "403" {
				code = 403
			}
			return &http.Response{StatusCode: code, Header: http.Header{}, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
		})}
		var notes []string
		list, _, err := fetchSubscription(context.Background(), hc, "https://provider.example/token", subscriptionFetchOptions{client: c.client, notes: &notes})
		if err != nil || len(list) != 1 || list[0].Name != c.want {
			t.Errorf("%s: %v %+v", c.name, err, list)
		}
		if one := c.second == "unused"; one != (requests == 1) {
			t.Errorf("%s: запросов %d", c.name, requests)
		}
	}
}

// Целый конфиг можно и вставить вместо ссылок.
func TestPasteConfig(t *testing.T) {
	for _, text := range []string{clashFixture, xraySubscriptionFixture, `{"outbounds":[{"type":"trojan","tag":"T","server":"a.example","server_port":443,"password":"p","tls":{"enabled":true}}]}`, "trojan://p@l.example:443#L"} {
		if servers, _, _ := parsePasted("\n" + text); len(servers) == 0 {
			t.Errorf("не разобрано: %.60s", text)
		}
	}
	if servers, errs, notes := parsePasted(`{"foo":1}`); len(servers) != 0 || len(errs) != 1 || len(notes) != 1 {
		t.Fatal(servers, errs, notes)
	}
}

// Серверы из подписки Clash запускаются настоящими движками.
func TestSubscriptionClashWithCores(t *testing.T) {
	sb, xr := os.Getenv("SINGBOX"), os.Getenv("XRAY")
	if sb == "" || xr == "" {
		t.Skip("нужны SINGBOX и XRAY")
	}
	list, _, err := parseSubscription(clashFixture)
	if err != nil {
		t.Fatal(err)
	}
	s := DefaultSettings()
	s.Servers = list
	s.normalize()
	servers, ports := xrayServers(s.Servers, nil), map[string]int{}
	for tag := range servers {
		ports[tag] = 30000 + len(ports)
	}
	if len(servers) != 2 {
		t.Fatal("через Xray идут xHTTP и маскировка под HTTP:", len(servers))
	}
	cfg, err := BuildConfig(s, ConfigEnv{APIPort: 9090, Secret: "x", CachePath: "c.db", XrayPorts: ports, CoreVersion: singboxBinaryVersion(sb)})
	if err != nil {
		t.Fatal(err)
	}
	for exe, run := range map[string]struct {
		cfg  any
		args []string
	}{sb: {cfg, []string{"check", "-c"}}, xr: {xrayConfigFor(xrayBinaryVersion(xr), servers, ports), []string{"run", "-test", "-c"}}} {
		b, _ := json.Marshal(run.cfg)
		p := filepath.Join(t.TempDir(), "config.json")
		_ = os.WriteFile(p, b, 0o600)
		if out, err := exec.Command(exe, append(run.args, p)...).CombinedOutput(); err != nil {
			t.Errorf("%s: %s", exe, out)
		}
	}
}
