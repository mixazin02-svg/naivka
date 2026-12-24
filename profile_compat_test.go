package main

import (
	"encoding/base64"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

const (
	pcUUID = "6f1c2e1a-1b2c-4d3e-8f9a-0b1c2d3e4f50"
	pcPBK  = "WJYfp1uxWwd2NXm6VQKrxMM-JymW4SvmpJAx1pk8RnY"
	// Ключ шифрования VLESS: 32 байта в base64url, как его выдаёт xray vlessenc.
	pcEnc = "mlkem768x25519plus.native.0rtt.SFDiNCmXgWVZ7zbamw4mzPGBBOPcwaWZO0hIQeqhy0Q"
)

// Профили, которые раньше не добавлялись или ломали запуск, — так их выдают подписки и v2rayN.
var profileCompatLinks = map[string]string{
	"cdn-ws":      "vless://" + pcUUID + "@1.2.3.4:443?security=tls&type=ws&host=cdn.example.com&path=%2Fws%3Fed%3D2048#CDN",
	"udp443":      "vless://" + pcUUID + "@1.2.3.4:443?security=reality&sni=a.com&pbk=" + pcPBK + "&sid=ab&flow=xtls-rprx-vision-udp443&type=tcp#udp443",
	"percent":     "vless://" + pcUUID + "@1.2.3.4:443?security=reality&sni=a.com&pbk=" + pcPBK + "&sid=ab&type=tcp#NL 100% fast",
	"xray-fp":     "vless://" + pcUUID + "@1.2.3.4:443?security=reality&sni=a.com&pbk=" + pcPBK + "&sid=ab12&fp=randomizednoalpn&type=tcp#fp",
	"encryption":  "vless://" + pcUUID + "@1.2.3.4:443?encryption=" + pcEnc + "&security=none&type=tcp#enc",
	"hy2-mport":   "hysteria2://pass@1.2.3.4:443?sni=a.com&mport=20000-30000#hop",
	"hy2-inline":  "hysteria2://pass@1.2.3.4:20000-30000,40000?sni=a.com#hop2",
	"trojan-cdn":  "trojan://pass@1.2.3.4:443?type=ws&host=cdn.example.com&path=%2F#trojan cdn",
	"short-id":    "vless://myname@1.2.3.4:443?security=tls&sni=a.com&type=tcp#non-uuid",
	"h2":          "vless://" + pcUUID + "@1.2.3.4:443?security=tls&sni=a.com&type=http&host=a.com&path=%2Fh2#h2",
	"trojan-fp":   "trojan://pass@1.2.3.4:443?sni=a.com&fp=hellochrome_131#trojan fp",
	"hy2-no-obfs": "hy2://pass@1.2.3.4:443/?sni=a.com&obfs=none#hy2",
	"vless-http":  "vless://" + pcUUID + "@1.2.3.4:80?security=none&type=tcp&headerType=http&host=a.com,b.com&path=%2Fx#http header",
	"trojan-http": "trojan://pass@1.2.3.4:443?sni=a.com&type=tcp&headerType=http&host=a.com#trojan http",
	"vmess-ws":    vmessLink(`{"v":"2","ps":"VM ws","add":"1.2.3.4","port":"443","id":"` + pcUUID + `","aid":"0","scy":"auto","net":"ws","type":"none","host":"cdn.example.com","path":"/vm?ed=2048","tls":"tls","sni":"","fp":"firefox"}`),
	"vmess-tcp":   vmessLink(`{"v":2,"ps":"VM tcp","add":"1.2.3.4","port":10086,"id":"` + pcUUID + `","aid":0,"scy":"chacha20-poly1305","net":"tcp","type":"none","tls":""}`),
	"vmess-grpc":  vmessLink(`{"v":"2","ps":"VM grpc","add":"1.2.3.4","port":"443","id":"` + pcUUID + `","aid":"0","net":"grpc","type":"gun","path":"svc","tls":"tls","sni":"a.com"}`),
	"vmess-h2":    vmessLink(`{"v":"2","ps":"VM h2","add":"1.2.3.4","port":"443","id":"` + pcUUID + `","aid":"0","net":"h2","host":"a.com","path":"/h2","tls":"tls"}`),
	"vmess-old":   vmessLink(`{"v":"2","ps":"VM legacy","add":"1.2.3.4","port":"443","id":"` + pcUUID + `","aid":"64","scy":"aes-128-ctr","net":"tcp","tls":""}`),
	"vmess-http":  vmessLink(`{"v":"2","ps":"VM http","add":"1.2.3.4","port":"80","id":"` + pcUUID + `","aid":"0","net":"tcp","type":"http","host":"a.com","path":"/","tls":""}`),
	"vmess-xhttp": vmessLink(`{"v":"2","ps":"VM xhttp","add":"1.2.3.4","port":"443","id":"` + pcUUID + `","aid":"0","net":"xhttp","type":"packet-up","path":"/x","tls":"tls","sni":"a.com"}`),
}

func vmessLink(js string) string { return "vmess://" + base64.StdEncoding.EncodeToString([]byte(js)) }

func parseOne(t *testing.T, link string) Server {
	t.Helper()
	sv, errs := ParseShareLinks(link)
	if len(errs) > 0 || len(sv) != 1 {
		t.Fatalf("%s: %v", link, errs)
	}
	return sv[0]
}

func outboundByTag(cfg M, tag string) M {
	for _, o := range cfg["outbounds"].([]any) {
		if o.(M)["tag"] == tag {
			return o.(M)
		}
	}
	return nil
}

func TestProfileCompatParsing(t *testing.T) {
	cdn := parseOne(t, profileCompatLinks["cdn-ws"])
	ob := vlessOutbound(cdn, "x")
	if ob["tls"].(M)["server_name"] != "cdn.example.com" {
		t.Fatal("SNI из заголовка Host не взят:", ob["tls"])
	}
	tr := ob["transport"].(M)
	if tr["path"] != "/ws" || tr["max_early_data"] != 2048 || tr["early_data_header_name"] != "Sec-WebSocket-Protocol" {
		t.Fatal("ранние данные WebSocket:", tr)
	}
	if !strings.Contains(ShareLink(cdn), "sni=cdn.example.com") {
		t.Fatal("в ссылке для телефона SNI = IP:", ShareLink(cdn))
	}
	tro := protoOutbound(parseOne(t, profileCompatLinks["trojan-cdn"]), "x")
	if tro["tls"].(M)["server_name"] != "cdn.example.com" {
		t.Fatal("Trojan за CDN:", tro["tls"])
	}

	u := parseOne(t, profileCompatLinks["udp443"])
	if u.Flow != "xtls-rprx-vision-udp443" || vlessOutbound(u, "x")["flow"] != "xtls-rprx-vision" {
		t.Fatal("flow udp443:", u.Flow)
	}
	if p := parseOne(t, profileCompatLinks["percent"]); p.Name != "NL 100% fast" {
		t.Fatalf("имя с %%: %q", p.Name)
	}

	fp := parseOne(t, profileCompatLinks["xray-fp"])
	if !needsXray(fp) || serverUnusable(fp) != "" {
		t.Fatal("отпечаток randomizednoalpn должен идти через Xray")
	}
	enc := parseOne(t, profileCompatLinks["encryption"])
	if enc.Encryption != pcEnc || !needsXray(enc) || !strings.Contains(ShareLink(enc), "encryption="+pcEnc) {
		t.Fatal("шифрование VLESS потеряно:", enc.Encryption)
	}
	if _, errs := ParseShareLinks("vless://" + pcUUID + "@1.2.3.4:443?encryption=aes-128-gcm&security=tls#x"); len(errs) == 0 {
		t.Fatal("неизвестное шифрование VLESS принято молча")
	}

	for name, want := range map[string]string{"hy2-mport": "20000-30000", "hy2-inline": "20000-30000,40000"} {
		h := parseOne(t, profileCompatLinks[name])
		if h.Ports != want {
			t.Fatalf("%s: порты %q", name, h.Ports)
		}
		ports := protoOutbound(h, "x")["server_ports"].([]any)
		if ports[0] != "20000:30000" {
			t.Fatal("server_ports:", ports)
		}
		back := parseOne(t, ShareLink(h))
		if back.Ports != want || back.Port != h.Port {
			t.Fatal("смена портов потерялась в ссылке:", ShareLink(h))
		}
	}
	if parseOne(t, profileCompatLinks["hy2-no-obfs"]).Obfs != "" {
		t.Fatal("obfs=none")
	}
	if id := parseOne(t, profileCompatLinks["short-id"]); id.UUID != "myname" {
		t.Fatal("короткий id VLESS")
	}
	h2 := vlessOutbound(parseOne(t, profileCompatLinks["h2"]), "x")["transport"].(M)
	if h2["type"] != "http" || h2["path"] != "/h2" {
		t.Fatal("транспорт HTTP/2:", h2)
	}
	if tf := parseOne(t, profileCompatLinks["trojan-fp"]); !needsXray(tf) {
		t.Fatal("Trojan с отпечатком из Xray")
	}
}

// Сервер с отпечатком, которого нет ни в sing-box, ни в Xray, больше не валит запуск остальных.
func TestUnusableServerDoesNotBreakConfig(t *testing.T) {
	good := parseOne(t, profileCompatLinks["udp443"])
	bad := parseOne(t, strings.Replace(profileCompatLinks["xray-fp"], "randomizednoalpn", "hellofirefox_148", 1))
	if serverUnusable(bad) == "" {
		t.Fatal("hellofirefox_148 нет ни в одном ядре")
	}
	s := DefaultSettings()
	s.Servers = []Server{good, bad}
	s.normalize()
	cfg, err := BuildConfig(s, ConfigEnv{XrayPorts: map[string]int{serverTag(bad): 40000}})
	if err != nil {
		t.Fatal(err)
	}
	if outboundByTag(cfg, serverTag(bad)) != nil || outboundByTag(cfg, serverTag(good)) == nil {
		t.Fatal("неподходящий сервер попал в конфиг")
	}
	s.Selected = s.Servers[1].ID
	if _, err := BuildConfig(s, ConfigEnv{}); err == nil || !strings.Contains(err.Error(), "hellofirefox_148") {
		t.Fatal("для выбранного сервера нужна понятная ошибка:", err)
	}
	// AnyTLS в Xray нет — только sing-box.
	any := Server{ID: "a", Type: "anytls", Host: "1.2.3.4", Port: 443, Password: "p", Fingerprint: "randomizednoalpn"}
	if needsXray(any) || serverUnusable(any) == "" {
		t.Fatal("AnyTLS с отпечатком только из Xray")
	}
}

func TestXraySubscriptionNewFields(t *testing.T) {
	var root []map[string]any
	_ = json.Unmarshal([]byte(xraySubscriptionFixture), &root)
	ob := root[0]["outbounds"].([]any)[0].(map[string]any)
	user := ob["settings"].(map[string]any)["vnext"].([]any)[0].(map[string]any)["users"].([]any)[0].(map[string]any)
	user["encryption"] = pcEnc
	ws := ob["streamSettings"].(map[string]any)["wsSettings"].(map[string]any)
	ws["maxEarlyData"] = 2048
	ws["earlyDataHeaderName"] = "Sec-WebSocket-Protocol"
	b, _ := json.Marshal(root)
	list, skipped, err := parseSubscription(string(b))
	if err != nil || skipped != 0 || len(list) != 1 {
		t.Fatal(err, skipped, len(list))
	}
	if list[0].Encryption != pcEnc || list[0].Path != "/path?ed=2048" {
		t.Fatal("поля Xray:", list[0].Encryption, list[0].Path)
	}
	grpc := `{"outbounds":[{"protocol":"vless","settings":{"vnext":[{"address":"g.example.invalid","port":443,"users":[{"id":"` + pcUUID + `","encryption":"none","flow":"xtls-rprx-vision-udp443"}]}]},"streamSettings":{"security":"tls","network":"grpc","tlsSettings":{"serverName":"g.example.invalid"},"grpcSettings":{"serviceName":"vpn","multiMode":true}}}]}`
	if list, skipped, err := parseSubscription(grpc); err != nil || skipped != 0 || len(list) != 1 {
		t.Fatal("gRPC multiMode / udp443:", err, skipped)
	}
}

// SINGBOX=/путь/sing-box XRAY=/путь/xray go test -run TestProfileCompatWithCores .
// Каждый профиль проверяется настоящим ядром: sing-box check и xray run -test.
// xrayBinaryVersion — версия настоящего Xray: в программе её хранит version.txt.
func xrayBinaryVersion(exe string) string {
	out, _ := exec.Command(exe, "version").Output()
	if f := strings.Fields(string(out)); len(f) > 1 {
		return "v" + f[1]
	}
	return ""
}

func TestProfileCompatWithCores(t *testing.T) {
	sb, xr := os.Getenv("SINGBOX"), os.Getenv("XRAY")
	if sb == "" || xr == "" {
		t.Skip("нужны SINGBOX и XRAY")
	}
	dir, version, sbVersion := t.TempDir(), xrayBinaryVersion(xr), singboxBinaryVersion(sb)
	run := func(name string, cfg any, cmd ...string) {
		b, _ := json.Marshal(cfg)
		p := filepath.Join(dir, name+".json")
		_ = os.WriteFile(p, b, 0o600)
		if out, err := exec.Command(cmd[0], append(cmd[1:], p)...).CombinedOutput(); err != nil {
			t.Errorf("%s: %s\n%s", name, out, b)
		}
	}
	for name, link := range profileCompatLinks {
		sv := parseOne(t, link)
		if sv.Security == "tls" || sv.Security == "reality" {
			sv.Fragment = "full" // и маскировка начала соединения должна приниматься ядром
		}
		if needsXray(sv) {
			if sv.Type == "vless" && sv.Security == "none" && sv.Encryption == "" {
				// Xray 26.11 не пускает VLESS без шифрования: тогда нужна понятная причина, а не сбой.
				b, _ := json.Marshal(xrayConfigFor(version, map[string]Server{"t": sv}, map[string]int{"t": 30001}))
				p := filepath.Join(dir, name+".json")
				_ = os.WriteFile(p, b, 0o600)
				if out, err := exec.Command(xr, "run", "-test", "-c", p).CombinedOutput(); err != nil && !strings.Contains(xrayRejectText(string(out)), "VLESS без шифрования") {
					t.Errorf("%s: %s", name, out)
				}
				continue
			}
			run(name, xrayConfigFor(version, map[string]Server{"t": sv}, map[string]int{"t": 30001}), xr, "run", "-test", "-c")
			continue
		}
		var ob M
		if sv.Type == "vless" {
			ob = vlessOutbound(sv, "t")
		} else {
			ob = protoOutbound(sv, "t")
		}
		fragmentForCore([]any{ob}, sbVersion)
		run(name, M{"outbounds": []any{ob}}, sb, "check", "-c")
	}
}

func TestVMessLinks(t *testing.T) {
	ws := parseOne(t, profileCompatLinks["vmess-ws"])
	if ws.Type != "vmess" || ws.Transport != "ws" || ws.Security != "tls" || ws.Fingerprint != "firefox" || ws.Method != "auto" || needsXray(ws) {
		t.Fatalf("ws: %+v", ws)
	}
	ob := protoOutbound(ws, "x")
	if ob["type"] != "vmess" || ob["uuid"] != pcUUID || ob["security"] != "auto" || ob["tls"].(M)["server_name"] != "cdn.example.com" {
		t.Fatalf("outbound: %v", ob)
	}
	if tr := ob["transport"].(M); tr["path"] != "/vm" || tr["max_early_data"] != 2048 {
		t.Fatalf("transport: %v", tr)
	}
	tcp := parseOne(t, profileCompatLinks["vmess-tcp"])
	if tcp.Port != 10086 || tcp.Method != "chacha20-poly1305" || tcp.Security != "none" || protoOutbound(tcp, "x")["tls"] != nil {
		t.Fatalf("tcp: %+v", tcp)
	}
	grpc := parseOne(t, profileCompatLinks["vmess-grpc"])
	if grpc.ServiceName != "svc" || grpc.Path != "" {
		t.Fatalf("grpc: %+v", grpc)
	}
	old := parseOne(t, profileCompatLinks["vmess-old"])
	if old.AlterID != 64 || old.Method != "auto" || needsXray(old) || protoOutbound(old, "x")["alter_id"] != 64 {
		t.Fatalf("legacy: %+v", old)
	}
	for _, k := range []string{"vmess-http", "vmess-xhttp"} {
		if sv := parseOne(t, profileCompatLinks[k]); !needsXray(sv) {
			t.Fatalf("%s должен идти через Xray", k)
		}
	}
	// Ссылка для телефона читается обратно в тот же сервер.
	for _, k := range []string{"vmess-ws", "vmess-tcp", "vmess-grpc", "vmess-h2", "vmess-old", "vmess-http", "vmess-xhttp"} {
		a := parseOne(t, profileCompatLinks[k])
		b := parseOne(t, ShareLink(a))
		a.ID, b.ID = "", ""
		if a != b {
			t.Fatalf("%s: ссылка не сохраняет сервер\n%+v\n%+v", k, a, b)
		}
	}
	// Старый VMess с маскировкой TCP под HTTP не запустить ни там, ни там — ссылку не принимаем.
	if _, errs := ParseShareLinks(vmessLink(`{"add":"1.2.3.4","port":"80","id":"` + pcUUID + `","aid":"4","net":"tcp","type":"http"}`)); len(errs) != 1 {
		t.Fatal("старый VMess через Xray должен отклоняться:", errs)
	}
	for _, bad := range []string{"vmess://not-base64!!", vmessLink(`{"add":"1.2.3.4","port":"443","id":"x"}`), vmessLink(`{"add":"1.2.3.4","id":"` + pcUUID + `","net":"kcp"}`), vmessLink(`{"add":"1.2.3.4","id":"` + pcUUID + `","tls":"reality"}`)} {
		if _, errs := ParseShareLinks(bad); len(errs) != 1 {
			t.Fatalf("%s: ожидалась ошибка", bad)
		}
	}
}

func TestXrayHeaderAndFragment(t *testing.T) {
	sv := parseOne(t, profileCompatLinks["vless-http"])
	if sv.HeaderType != "http" || !needsXray(sv) {
		t.Fatalf("%+v", sv)
	}
	ob := xrayOutbound(sv, "o")
	req := ob["streamSettings"].(map[string]any)["tcpSettings"].(map[string]any)["header"].(map[string]any)["request"].(map[string]any)
	if b, _ := json.Marshal(req); string(b) != `{"headers":{"Host":["a.com","b.com"]},"path":["/x"]}` {
		t.Fatal(string(b))
	}
	x := parseOne(t, profileCompatLinks["xray-fp"])
	x.Fragment = "record"
	cfg := buildXrayConfig(map[string]Server{"t": x}, map[string]int{"t": 1})
	b, _ := json.Marshal(cfg)
	if !strings.Contains(string(b), `"dialerProxy":"frag-record"`) || !strings.Contains(string(b), `"tag":"frag-record"`) || strings.Contains(string(b), "frag-full") {
		t.Fatal(string(b))
	}
	x.Fragment = ""
	if b, _ := json.Marshal(buildXrayConfig(map[string]Server{"t": x}, map[string]int{"t": 1})); strings.Contains(string(b), "frag-") {
		t.Fatal(string(b))
	}
}
