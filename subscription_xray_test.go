package main

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
)

const xraySubscriptionFixture = `[{"remarks":"Тестовый профиль","outbounds":[{"tag":"proxy","protocol":"vless","settings":{"vnext":[{"address":"node.example.invalid","port":443,"users":[{"id":"6f1c2e1a-1b2c-4d3e-8f9a-0b1c2d3e4f50","encryption":"none","flow":""}]}]},"streamSettings":{"security":"tls","network":"ws","tlsSettings":{"serverName":"sni.example.invalid","fingerprint":"chrome","alpn":["http/1.1"]},"wsSettings":{"path":"/path","headers":{"Host":"ws.example.invalid"}}}},{"protocol":"freedom","tag":"direct"},{"protocol":"blackhole","tag":"block"}],"routing":{"rules":[{"outboundTag":"block"}]},"dns":{"servers":["malicious-config.invalid"]},"inbounds":[{"port":9999}]}]`

func TestSubscriptionXrayJSONAndBase64(t *testing.T) {
	for _, body := range []string{xraySubscriptionFixture, base64.StdEncoding.EncodeToString([]byte(xraySubscriptionFixture))} {
		list, skipped, e := parseSubscription(body)
		if e != nil || len(list) != 1 || skipped != 0 {
			t.Fatal(e, len(list), skipped)
		}
		sv := list[0]
		if sv.Type != "vless" || sv.Name != "Тестовый профиль" || sv.Host != "node.example.invalid" || sv.Port != 443 || sv.Transport != "ws" || sv.Path != "/path" || sv.HostHeader != "ws.example.invalid" || sv.SNI != "sni.example.invalid" || sv.Insecure || sv.ALPN != "http/1.1" {
			t.Fatal("lost server settings", sv.Type, sv.Transport, sv.SNI)
		}
		s := DefaultSettings()
		s.Servers = list
		s.normalize()
		cfg, e := BuildConfig(s, ConfigEnv{})
		if e != nil {
			t.Fatal(e)
		}
		data, _ := json.Marshal(cfg)
		if strings.Contains(string(data), "malicious-config.invalid") || strings.Contains(string(data), `"port":9999`) {
			t.Fatal("remote client policy imported")
		}
	}
}
func TestSubscriptionXrayRealityAndXHTTP(t *testing.T) {
	raw := `{"remarks":"Reality","outbounds":[{"protocol":"vless","settings":{"vnext":[{"address":"reality.example.invalid","port":443,"users":[{"id":"6f1c2e1a-1b2c-4d3e-8f9a-0b1c2d3e4f50","encryption":"none","flow":"xtls-rprx-vision"}]}]},"streamSettings":{"security":"reality","network":"xhttp","realitySettings":{"serverName":"example.invalid","fingerprint":"firefox","publicKey":"WJYfp1uxWwd2NXm6VQKrxMM-JymW4SvmpJAx1pk8RnY","shortId":"abcd"},"xhttpSettings":{"path":"/x","host":"cdn.example.invalid","mode":"packet-up","extra":{"noGRPCHeader":true}}}}]}`
	list, skipped, e := parseSubscription(raw)
	if e != nil || len(list) != 1 || skipped != 0 {
		t.Fatal(e, len(list), skipped)
	}
	sv := list[0]
	if sv.Security != "reality" || sv.ShortID != "abcd" || sv.Transport != "xhttp" || sv.XMode != "packet-up" || sv.XExtra != `{"noGRPCHeader":true}` || sv.Flow != "xtls-rprx-vision" {
		t.Fatal("lost Reality/xHTTP settings")
	}
	generated := xrayOutbound(sv, "proxy")
	b, _ := json.Marshal(generated)
	for _, part := range []string{`"security":"reality"`, `"path":"/x"`, `"shortId":"abcd"`, `"noGRPCHeader":true`} {
		if !strings.Contains(string(b), part) {
			t.Fatal("generated config missing", part)
		}
	}
}
func TestSubscriptionXrayTrojanAndShadowsocks(t *testing.T) {
	raw := `{"outbounds":[{"protocol":"trojan","settings":{"servers":[{"address":"trojan.example.invalid","port":443,"password":"fixture-pass"}]},"streamSettings":{"security":"tls","network":"grpc","tlsSettings":{"serverName":"example.invalid"},"grpcSettings":{"serviceName":"vpn"}}},{"protocol":"shadowsocks","settings":{"servers":[{"address":"ss.example.invalid","port":8388,"method":"aes-128-gcm","password":"fixture-pass"}]}},{"protocol":"vmess","settings":{}}]}`
	list, skipped, e := parseSubscription(raw)
	if e != nil || len(list) != 2 || skipped != 1 {
		t.Fatal(e, len(list), skipped)
	}
	if list[0].Type != "trojan" || list[0].ServiceName != "vpn" || list[1].Type != "shadowsocks" || list[1].Method != "aes-128-gcm" {
		t.Fatal("wrong protocol conversion")
	}
}
func TestSubscriptionXrayRejectsUnsupportedAndBrokenFields(t *testing.T) {
	for _, alter := range []func(map[string]any){
		func(ob map[string]any) { ob["protocol"] = "wireguard" },
		func(ob map[string]any) { ob["proxySettings"] = map[string]any{"tag": "another"} },
		func(ob map[string]any) { ob["streamSettings"].(map[string]any)["network"] = "kcp" },
		func(ob map[string]any) { ob["streamSettings"].(map[string]any)["security"] = "xtls" },
		func(ob map[string]any) { ob["streamSettings"].(map[string]any)["security"] = 123 },
		func(ob map[string]any) {
			ob["streamSettings"].(map[string]any)["tlsSettings"].(map[string]any)["pinnedPeerCertificateChainSha256"] = []any{"fixture-pin"}
		},
		func(ob map[string]any) {
			ob["streamSettings"].(map[string]any)["wsSettings"].(map[string]any)["headers"].(map[string]any)["Authorization"] = "secret-header"
		},
		func(ob map[string]any) {
			ob["settings"].(map[string]any)["vnext"].([]any)[0].(map[string]any)["users"].([]any)[0].(map[string]any)["encryption"] = "unsupported"
		},
		func(ob map[string]any) {
			ob["settings"].(map[string]any)["vnext"].([]any)[0].(map[string]any)["users"].([]any)[0].(map[string]any)["id"] = "6f1c2e1a-1b2c-4d3e-8f9a-0b1c2d3e4fzz"
		},
	} {
		var root []map[string]any
		_ = json.Unmarshal([]byte(xraySubscriptionFixture), &root)
		ob := root[0]["outbounds"].([]any)[0].(map[string]any)
		alter(ob)
		b, _ := json.Marshal(root)
		list, skipped, e := parseSubscription(string(b))
		if e == nil || len(list) != 0 || skipped < 1 {
			t.Fatal("unsupported profile was silently weakened", e, len(list), skipped)
		}
		if strings.Contains(e.Error(), "fixture-pin") || strings.Contains(e.Error(), "secret-header") {
			t.Fatal("error leaks profile secrets")
		}
	}
}

func TestSubscriptionXrayVMessAndHTTPHeader(t *testing.T) {
	text := `{"outbounds":[{"tag":"vm","protocol":"vmess","settings":{"vnext":[{"address":"1.2.3.4","port":443,"users":[{"id":"` + pcUUID + `","security":"aes-128-gcm","alterId":0}]}]},
"streamSettings":{"network":"ws","security":"tls","tlsSettings":{"serverName":"a.com","fingerprint":"chrome"},"wsSettings":{"path":"/vm","headers":{"Host":"a.com"}}}},
{"tag":"hdr","protocol":"vless","settings":{"vnext":[{"address":"1.2.3.5","port":80,"users":[{"id":"` + pcUUID + `","encryption":"none"}]}]},
"streamSettings":{"network":"tcp","security":"none","tcpSettings":{"header":{"type":"http","request":{"path":["/a","/b"],"headers":{"Host":["x.com"],"User-Agent":["Mozilla"]}}}}}}]}`
	list, skipped, err := parseSubscription(text)
	if err != nil || skipped != 0 || len(list) != 2 {
		t.Fatal(err, skipped, len(list))
	}
	vm, hdr := list[0], list[1]
	if vm.Type != "vmess" || vm.Method != "aes-128-gcm" || vm.Transport != "ws" || vm.HostHeader != "a.com" || needsXray(vm) {
		t.Fatalf("vmess: %+v", vm)
	}
	if hdr.HeaderType != "http" || hdr.Path != "/a,/b" || hdr.HostHeader != "x.com" || !needsXray(hdr) {
		t.Fatalf("header: %+v", hdr)
	}
}

// Новый Xray (26.12) убрал vnext и servers: и подписка, и конфиг для него — без вложенных списков.
func TestSubscriptionXrayFlatFormat(t *testing.T) {
	text := `{"outbounds":[
{"tag":"vl","protocol":"vless","settings":{"address":"1.2.3.4","port":443,"id":"` + pcUUID + `","encryption":"none","flow":"xtls-rprx-vision"},
 "streamSettings":{"method":"raw","security":"reality","realitySettings":{"serverName":"example.invalid","fingerprint":"firefox","password":"WJYfp1uxWwd2NXm6VQKrxMM-JymW4SvmpJAx1pk8RnY","shortId":"abcd"},"finalmask":{"tcp":[{"type":"fragment","settings":{"packets":"tlshello"}}]}}},
{"tag":"vm","protocol":"vmess","settings":{"address":"1.2.3.5","port":80,"id":"` + pcUUID + `","security":"aes-128-gcm"},
 "streamSettings":{"network":"raw","rawSettings":{"header":{"type":"http","request":{"path":"/a","headers":{"Host":"x.com"}}}}}},
{"tag":"tr","protocol":"trojan","settings":{"address":"1.2.3.6","port":443,"password":"fixture-pass"},"streamSettings":{"network":"websocket","security":"tls","tlsSettings":{"serverName":"a.com","alpn":"http/1.1"},"wsSettings":{"path":"/w"}}},
{"tag":"ss","protocol":"shadowsocks","settings":{"address":"1.2.3.7","port":8388,"method":"aes-128-gcm","password":"fixture-pass"}},
{"tag":"mask","protocol":"vless","settings":{"address":"1.2.3.8","port":443,"id":"` + pcUUID + `","encryption":"none"},"streamSettings":{"security":"tls","finalmask":{"tcp":[{"type":"sudoku","settings":{}}]}}},
{"tag":"wg","protocol":"wireguard","settings":{"address":["10.0.0.2/32"],"secretKey":"x"}},
{"tag":"direct","protocol":"freedom"}]}`
	var notes []string
	list, skipped, err := parseSubscriptionNotes(text, &notes)
	if err != nil || skipped != 2 || len(list) != 4 {
		t.Fatal(err, skipped, len(list), notes)
	}
	vl, vm, tr, ss := list[0], list[1], list[2], list[3]
	if vl.Host != "1.2.3.4" || vl.Port != 443 || vl.UUID != pcUUID || vl.Flow != "xtls-rprx-vision" || vl.PublicKey == "" || vl.Transport != "tcp" {
		t.Fatalf("vless: %+v", vl)
	}
	if vm.Method != "aes-128-gcm" || vm.HeaderType != "http" || vm.Path != "/a" || vm.HostHeader != "x.com" {
		t.Fatalf("vmess: %+v", vm)
	}
	if tr.Password != "fixture-pass" || tr.Transport != "ws" || tr.Path != "/w" || tr.ALPN != "http/1.1" {
		t.Fatalf("trojan: %+v", tr)
	}
	if ss.Method != "aes-128-gcm" || ss.Port != 8388 {
		t.Fatalf("shadowsocks: %+v", ss)
	}
	if n := strings.Join(notes, "|"); !strings.Contains(n, "«mask»") || !strings.Contains(n, "«wg» (wireguard): протокол не поддерживается") {
		t.Fatal(n)
	}
}

func TestXrayConfigForVersion(t *testing.T) {
	servers, ports := map[string]Server{}, map[string]int{}
	for i, link := range []string{profileCompatLinks["vless-http"], profileCompatLinks["vmess-xhttp"],
		"trojan://pw@1.2.3.4:443?security=tls&sni=a.com&fp=hellochrome_120#T"} {
		sv := parseOne(t, link)
		if !needsXray(sv) {
			t.Fatal("серверу должен быть нужен Xray:", link)
		}
		tag := string(rune('a' + i))
		servers[tag], ports[tag] = sv, 30001+i
	}
	text := func(version string) string {
		b, _ := json.Marshal(xrayConfigFor(version, servers, ports))
		return string(b)
	}
	flat, nested := text("v26.12.22"), text("v25.8.3")
	for _, v := range []string{"v25.9.10", "v26.3.27", ""} {
		if text(v) != flat {
			t.Fatalf("%q: ожидалась новая запись", v)
		}
	}
	if strings.Contains(flat, "vnext") || strings.Contains(flat, `"servers"`) || !strings.Contains(flat, `"settings":{"address":"1.2.3.4"`) {
		t.Fatal(flat)
	}
	if strings.Count(nested, `"vnext":[{"address"`) != 2 || strings.Count(nested, `"servers":[{"address":"1.2.3.4","password":"pw","port":443}]`) != 1 {
		t.Fatal(nested)
	}
	if text("v25.9.5") != nested {
		t.Fatal("прежний Xray должен получить прежнюю запись")
	}
	// Прежняя запись читается обратно в те же серверы, что и новая.
	a, _ := parseXraySubscription(flat)
	b, _ := parseXraySubscription(nested)
	if len(a) == 0 || len(a) != len(b) {
		t.Fatal(len(a), len(b))
	}
	for i := range a {
		if a[i] != b[i] {
			t.Fatalf("%+v\n%+v", a[i], b[i])
		}
	}
}
