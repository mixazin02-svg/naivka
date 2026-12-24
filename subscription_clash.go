package main

import (
	"errors"
	"strconv"
	"strings"

	"go.yaml.in/yaml/v3"
)

// Подписки Clash и Mihomo: YAML со списком proxies. Берём только серверы — правила, DNS, группы и ссылки на
// чужие списки (proxy-providers) к настройкам человека не применяются.

var errClashProviders = errors.New("В этой подписке Clash нет самих серверов — только ссылка на другой список (proxy-providers). Попросите у сервиса обычную ссылку или ссылку для v2rayNG")

// looksClash — похоже ли на конфиг Clash: раздел proxies в начале строки (или то же самое в виде JSON).
func looksClash(text string) bool {
	if t := strings.TrimSpace(text); strings.HasPrefix(t, "{") {
		return strings.Contains(t, `"proxies"`) && !strings.Contains(t, `"outbounds"`)
	}
	for _, key := range []string{"proxies:", "proxy-providers:"} {
		if strings.HasPrefix(text, key) || strings.Contains(text, "\n"+key) {
			return true
		}
	}
	return false
}

// yamlFields превращает узел YAML в значения Go: словарь, список или строку. Числа и «да/нет» остаются
// строками ровно в том виде, как записаны: иначе пароль 0123 или short id 1e10 изменились бы.
type yamlReader struct{ left int }

func (r *yamlReader) value(n *yaml.Node, depth int) any {
	if r.left--; r.left < 0 || depth > 20 || n == nil {
		return nil
	}
	switch n.Kind {
	case yaml.AliasNode:
		return r.value(n.Alias, depth+1)
	case yaml.SequenceNode:
		out := []any{}
		for _, c := range n.Content {
			out = append(out, r.value(c, depth+1))
		}
		return out
	case yaml.MappingNode:
		out := M{}
		for i := 0; i+1 < len(n.Content); i += 2 {
			if n.Content[i].Tag != "!!merge" {
				continue
			}
			parts, list := r.value(n.Content[i+1], depth+1).([]any)
			if !list {
				parts = []any{r.value(n.Content[i+1], depth+1)}
			}
			for j := len(parts) - 1; j >= 0; j-- { // первый в списке главнее
				if m, ok := parts[j].(M); ok {
					for k, v := range m {
						out[k] = v
					}
				}
			}
		}
		for i := 0; i+1 < len(n.Content); i += 2 {
			if k := n.Content[i]; k.Kind == yaml.ScalarNode && k.Tag != "!!merge" {
				out[k.Value] = r.value(n.Content[i+1], depth+1)
			}
		}
		return out
	case yaml.ScalarNode:
		if n.Tag != "!!null" {
			return n.Value
		}
	}
	return nil
}

func parseClash(text string, notes *[]string) ([]Server, int, error) {
	var doc yaml.Node
	if err := yaml.Unmarshal([]byte(text), &doc); err != nil || len(doc.Content) == 0 || doc.Content[0].Kind != yaml.MappingNode {
		return nil, 0, errors.New("Подписка Clash повреждена: YAML не читается")
	}
	var proxies *yaml.Node
	providers := false
	root := doc.Content[0].Content
	for i := 0; i+1 < len(root); i += 2 {
		switch root[i].Value {
		case "proxies":
			proxies = root[i+1]
		case "proxy-providers":
			providers = len(root[i+1].Content) > 0
		}
	}
	if proxies != nil && proxies.Kind == yaml.AliasNode {
		proxies = proxies.Alias
	}
	if proxies == nil || len(proxies.Content) == 0 {
		if providers {
			return nil, 0, errClashProviders
		}
		return nil, 0, errSubscriptionFormat
	}
	if len(proxies.Content) > 2000 {
		return nil, 0, errors.New("В подписке слишком много строк")
	}
	reader := &yamlReader{left: 200000} // защита от «бомб» из вложенных ссылок YAML
	var out []Server
	skipped := 0
	for _, n := range proxies.Content {
		m, _ := reader.value(n, 0).(M)
		f := fields(m)
		kind := strings.ToLower(f.text("type"))
		if kind == "direct" || kind == "dns" || kind == "reject" {
			continue
		}
		sv, err := clashServer(kind, f)
		if err == nil {
			sv, err = importedServer(sv)
		}
		if err != nil {
			addSkipNote(notes, xrayNote(strings.TrimSpace(f.text("name")), orDefault(kind, "clash"), err.Error()))
			skipped++
			continue
		}
		out = append(out, sv)
	}
	return out, skipped, nil
}

// clashServer — запись proxies в виде сервера Naivka.
func clashServer(kind string, f fields) (Server, error) {
	sv := Server{Name: f.text("name"), Host: f.text("server"), SNI: orDefault(f.text("servername"), f.text("sni")),
		Insecure: f.flag("skip-cert-verify"), ALPN: strings.Join(f.list("alpn"), ","), Fingerprint: f.text("client-fingerprint")}
	if sv.Fingerprint == "none" {
		sv.Fingerprint = ""
	}
	switch kind {
	case "vless", "vmess", "trojan", "ss", "hysteria2", "tuic", "anytls", "mieru":
	default:
		return sv, errImportProto
	}
	var err error
	if p := f.text("port"); p != "" || kind != "mieru" && kind != "hysteria2" {
		if sv.Port, err = importPort(p); err != nil {
			return sv, err
		}
	}
	switch {
	case f.text("dialer-proxy") != "":
		return sv, errImportChain
	case f.text("fingerprint") != "" || f.text("certificate") != "":
		return sv, errImportCert
	case f.obj("ech-opts").flag("enable"):
		return sv, errImportECH
	}
	reality := f.obj("reality-opts")
	switch kind {
	case "vless", "vmess":
		sv.Type, sv.UUID, sv.Security = kind, f.text("uuid"), "none"
		if f.flag("tls") {
			sv.Security = "tls"
		}
		if key := reality.text("public-key"); key != "" {
			sv.Security, sv.PublicKey, sv.ShortID = "reality", key, reality.text("short-id")
		}
		if kind == "vless" {
			sv.Flow, sv.Encryption = f.text("flow"), f.text("encryption")
		} else {
			sv.Method, sv.AlterID = f.text("cipher"), f.number("alterId")
		}
		return sv, clashProxyTransport(&sv, f)
	case "trojan":
		if reality.text("public-key") != "" {
			return sv, errImportReality
		}
		if f.obj("ss-opts").flag("enabled") {
			return sv, errors.New("Trojan с добавочным шифрованием Shadowsocks не поддерживается")
		}
		sv.Type, sv.Password, sv.Security = kind, f.text("password"), "tls"
		return sv, clashProxyTransport(&sv, f)
	case "ss":
		if f.text("plugin") != "" {
			return sv, errImportPlugin
		}
		return Server{Type: "shadowsocks", Name: sv.Name, Host: sv.Host, Port: sv.Port, Method: strings.ToLower(f.text("cipher")), Password: f.text("password")}, nil
	case "hysteria2":
		sv.Type, sv.Password, sv.Fingerprint = kind, orDefault(f.text("password"), f.text("auth")), ""
		sv.Obfs, sv.ObfsPassword = f.text("obfs"), f.text("obfs-password")
		sv.UpMbps, sv.DownMbps = importMbps(f.text("up")), importMbps(f.text("down"))
		sv.Ports = strings.ReplaceAll(f.text("ports"), "/", ",")
		return sv, importHopping(&sv)
	case "tuic":
		sv.Type, sv.UUID, sv.Password, sv.Fingerprint = kind, f.text("uuid"), f.text("password"), ""
		if f.text("token") != "" && sv.UUID == "" {
			return sv, errors.New("TUIC версии 4 не поддерживается — нужна версия 5")
		}
		sv.Congestion, sv.UDPRelay = orDefault(f.text("congestion-controller"), "bbr"), orDefault(f.text("udp-relay-mode"), "native")
		return sv, nil
	case "anytls":
		if reality.text("public-key") != "" {
			return sv, errImportReality
		}
		sv.Type, sv.Password = kind, f.text("password")
		return sv, nil
	case "mieru":
		if len(f.obj("traffic-pattern")) > 0 || f.text("traffic-pattern") != "" {
			return sv, errors.New("Mieru: trafficPattern не поддерживается")
		}
		bind := MieruBinding{Port: sv.Port, PortRange: f.text("port-range"), Protocol: strings.ToUpper(orDefault(f.text("transport"), "TCP"))}
		if bind.PortRange != "" {
			bind.Port = 0
			lo, _, _ := strings.Cut(bind.PortRange, "-")
			sv.Port, _ = strconv.Atoi(lo)
		}
		return Server{Type: kind, Name: sv.Name, Host: sv.Host, Port: sv.Port, Username: f.text("username"), Password: f.text("password"),
			Mieru: &MieruOptions{Bindings: []MieruBinding{bind}, Multiplexing: f.text("multiplexing"), Handshake: f.text("handshake-mode")}}, nil
	}
	return sv, errImportProto
}

// clashProxyTransport — транспорт VLESS, VMess и Trojan (network и его настройки).
func clashProxyTransport(sv *Server, f fields) error {
	switch net := orDefault(f.text("network"), "tcp"); net {
	case "tcp":
		sv.Transport = "tcp"
	case "ws":
		o := f.obj("ws-opts")
		sv.Transport, sv.Path = "ws", o.text("path")
		if o.flag("v2ray-http-upgrade") {
			sv.Transport = "httpupgrade"
		} else if err := importEarlyData(sv, o.number("max-early-data"), o.text("early-data-header-name")); err != nil {
			return err
		}
		return importHeaders(sv, o.obj("headers"))
	case "grpc":
		sv.Transport, sv.ServiceName = "grpc", f.obj("grpc-opts").text("grpc-service-name")
	case "h2":
		o := f.obj("h2-opts")
		sv.Transport, sv.Path, sv.HostHeader = "http", o.text("path"), strings.Join(o.list("host"), ",")
	case "http": // у Clash это TCP с маскировкой под HTTP/1.1
		o := f.obj("http-opts")
		sv.Transport, sv.HeaderType, sv.Path = "tcp", "http", strings.Join(o.list("path"), ",")
		return importHeaders(sv, o.obj("headers"))
	case "xhttp":
		o := f.obj("xhttp-opts")
		sv.Transport, sv.Path, sv.HostHeader, sv.XMode = "xhttp", o.text("path"), o.text("host"), o.text("mode")
		return clashXHTTP(sv, o)
	default:
		return errImportTransport(net)
	}
	return nil
}
