package main

import (
	"encoding/json"
	"strconv"
	"strings"
)

// Extract server endpoints only. Remote routing, DNS, inbounds and executable
// helpers are never applied to the user's running configuration.
type subscriptionXrayOutbound struct {
	Tag      string `json:"tag"`
	Protocol string `json:"protocol"`
	Settings struct {
		// Новый Xray (с 25.9) пишет сервер прямо в settings, прежний — списками vnext и servers.
		Address    string `json:"address"`
		Port       int    `json:"port"`
		ID         string `json:"id"`
		Flow       string `json:"flow"`
		Encryption string `json:"encryption"`
		Security   string `json:"security"`
		AlterID    int    `json:"alterId"`
		Password   string `json:"password"`
		Method     string `json:"method"`

		Vnext []struct {
			Address string `json:"address"`
			Port    int    `json:"port"`
			Users   []struct {
				ID         string `json:"id"`
				Flow       string `json:"flow"`
				Encryption string `json:"encryption"`
				Security   string `json:"security"`
				AlterID    int    `json:"alterId"`
			} `json:"users"`
		} `json:"vnext"`
		Servers []struct {
			Address  string `json:"address"`
			Port     int    `json:"port"`
			Password string `json:"password"`
			Method   string `json:"method"`
		} `json:"servers"`
	} `json:"settings"`
	Stream map[string]json.RawMessage `json:"streamSettings"`
	Proxy  json.RawMessage            `json:"proxySettings"`
	Mux    struct {
		Enabled bool `json:"enabled"`
	} `json:"mux"`
}

type xrayTarget struct {
	Address, ID, Flow, Encryption, Security, Password, Method string
	Port, AlterID                                             int
}

// targets — серверы выхода в одном виде, в какой бы записи они ни пришли.
func (o *subscriptionXrayOutbound) targets() []xrayTarget {
	s := &o.Settings
	if s.Address != "" {
		return []xrayTarget{{Address: s.Address, Port: s.Port, ID: s.ID, Flow: s.Flow, Encryption: s.Encryption,
			Security: s.Security, AlterID: s.AlterID, Password: s.Password, Method: s.Method}}
	}
	var out []xrayTarget
	if o.Protocol == "vless" || o.Protocol == "vmess" {
		for _, v := range s.Vnext {
			for _, u := range v.Users {
				out = append(out, xrayTarget{Address: v.Address, Port: v.Port, ID: u.ID, Flow: u.Flow, Encryption: u.Encryption,
					Security: u.Security, AlterID: u.AlterID})
			}
		}
		return out
	}
	for _, v := range s.Servers {
		out = append(out, xrayTarget{Address: v.Address, Port: v.Port, Password: v.Password, Method: v.Method})
	}
	return out
}

func xrayText(m map[string]json.RawMessage, key string) string {
	var s string
	_ = json.Unmarshal(m[key], &s)
	return s
}
func xrayObject(raw json.RawMessage) (map[string]json.RawMessage, bool) {
	if len(raw) == 0 || string(raw) == "null" {
		return map[string]json.RawMessage{}, true
	}
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) != nil || m == nil {
		return nil, false
	}
	return m, true
}
func xrayBool(m map[string]json.RawMessage, key string) (bool, bool) {
	if len(m[key]) == 0 {
		return false, true
	}
	var value bool
	e := json.Unmarshal(m[key], &value)
	return value, e == nil
}

// xrayStrings — список строк; Xray принимает и одну строку через запятую.
func xrayStrings(raw json.RawMessage) ([]string, bool) {
	if len(raw) == 0 {
		return nil, true
	}
	var list []string
	if json.Unmarshal(raw, &list) == nil {
		return list, true
	}
	var one string
	if json.Unmarshal(raw, &one) != nil {
		return nil, false
	}
	return splitList(one), true
}
func xrayNonempty(raw json.RawMessage) bool {
	s := strings.TrimSpace(string(raw))
	return s != "" && s != "null" && s != "{}" && s != "[]" && s != `""` && s != "false" && s != "0"
}

// xrayOnlyFragments — маскировка finalmask, которую сервер не замечает: режет или разбавляет лишь то,
// что отправляет клиент. Остальные её виды должны быть и на сервере, а Naivka их не умеет.
func xrayOnlyFragments(raw json.RawMessage) bool {
	mask, ok := xrayObject(raw)
	if !ok {
		return false
	}
	for _, key := range []string{"tcp", "udp"} {
		var layers []struct {
			Type string `json:"type"`
		}
		if len(mask[key]) > 0 && json.Unmarshal(mask[key], &layers) != nil {
			return false
		}
		for _, l := range layers {
			if l.Type != "fragment" && l.Type != "noise" {
				return false
			}
		}
	}
	return true
}

func xrayStreamServer(s *Server, stream map[string]json.RawMessage) bool {
	// Новые имена тех же полей: method вместо network, rawSettings вместо tcpSettings.
	if len(stream["method"]) > 0 {
		stream["network"] = stream["method"]
	}
	if len(stream["rawSettings"]) > 0 {
		stream["tcpSettings"] = stream["rawSettings"]
	}
	if xrayNonempty(stream["address"]) || !xrayOnlyFragments(stream["finalmask"]) {
		return false
	}
	for _, key := range []string{"network", "security"} {
		if len(stream[key]) > 0 {
			var value string
			if json.Unmarshal(stream[key], &value) != nil {
				return false
			}
		}
	}
	security := xrayText(stream, "security")
	if security == "" {
		security = "none"
	}
	s.Security = security
	switch security {
	case "none":
	case "tls", "reality":
		key := "tlsSettings"
		if security == "reality" {
			key = "realitySettings"
		}
		tls, ok := xrayObject(stream[key])
		if !ok {
			return false
		}
		s.SNI = xrayText(tls, "serverName")
		s.Fingerprint = xrayText(tls, "fingerprint")
		s.Insecure, ok = xrayBool(tls, "allowInsecure")
		if !ok {
			return false
		}
		for _, k := range []string{"pinnedPeerCertificateChainSha256", "pinnedPeerCertificatePublicKeySha256", "verifyPeerCertInNames", "certificates", "echConfigList", "disableSystemRoot", "pinnedPeerCertSha256", "verifyPeerCertByName"} {
			if xrayNonempty(tls[k]) {
				return false
			}
		}
		if security == "reality" {
			s.PublicKey = xrayText(tls, "publicKey")
			if s.PublicKey == "" {
				s.PublicKey = xrayText(tls, "password")
			}
			s.ShortID = xrayText(tls, "shortId")
			if xrayNonempty(tls["mldsa65Verify"]) {
				return false
			}
		}
		alpn, ok := xrayStrings(tls["alpn"])
		if !ok {
			return false
		}
		s.ALPN = strings.Join(alpn, ",")
	default:
		return false
	}
	network := xrayText(stream, "network")
	if network == "" || network == "raw" {
		network = "tcp"
	}
	switch network {
	case "splithttp":
		network = "xhttp"
	case "websocket":
		network = "ws"
	}
	s.Transport = network
	if sock, ok := xrayObject(stream["sockopt"]); !ok || xrayNonempty(sock["dialerProxy"]) {
		return false
	}
	switch network {
	case "tcp":
		tcp, ok := xrayObject(stream["tcpSettings"])
		if !ok {
			return false
		}
		header, ok := xrayObject(tcp["header"])
		if !ok {
			return false
		}
		switch kind := xrayText(header, "type"); kind {
		case "", "none":
		case "http":
			// Маскировка под HTTP/1.1: серверу важны лишь путь и Host — остальные заголовки клиент выбирает сам.
			s.HeaderType = "http"
			req, ok := xrayObject(header["request"])
			if !ok {
				return false
			}
			paths, ok := xrayStrings(req["path"])
			if !ok {
				return false
			}
			s.Path = strings.Join(paths, ",")
			headers, ok := xrayObject(req["headers"])
			if !ok {
				return false
			}
			for k, v := range headers {
				if strings.EqualFold(k, "Host") {
					hosts, ok := xrayStrings(v)
					if !ok {
						return false
					}
					s.HostHeader = strings.Join(hosts, ",")
				}
			}
		default:
			return false
		}
	case "ws", "httpupgrade":
		field := "wsSettings"
		if network == "httpupgrade" {
			field = "httpupgradeSettings"
		}
		tr, ok := xrayObject(stream[field])
		if !ok {
			return false
		}
		s.Path = xrayText(tr, "path")
		s.HostHeader = xrayText(tr, "host")
		headers, ok := xrayObject(tr["headers"])
		if !ok {
			return false
		}
		for k, v := range headers {
			if strings.EqualFold(k, "Host") {
				var host string
				if json.Unmarshal(v, &host) != nil {
					return false
				}
				s.HostHeader = host
			} else if xrayNonempty(v) {
				return false
			}
		}
		// Ранние данные в старом виде (v2fly): переводим в договорённость Xray — ?ed= в пути.
		if xrayNonempty(tr["maxEarlyData"]) {
			var ed int
			if json.Unmarshal(tr["maxEarlyData"], &ed) != nil || ed < 0 || network != "ws" {
				return false
			}
			if h := xrayText(tr, "earlyDataHeaderName"); h != "" && !strings.EqualFold(h, "Sec-WebSocket-Protocol") {
				return false
			}
			if ed > 0 {
				if _, have := wsEarlyData(s.Path); have == 0 {
					sep := "?"
					if strings.Contains(s.Path, "?") {
						sep = "&"
					}
					s.Path = orDefault(s.Path, "/") + sep + "ed=" + strconv.Itoa(ed)
				}
			}
		} else if xrayNonempty(tr["earlyDataHeaderName"]) {
			return false
		}
	case "grpc":
		tr, ok := xrayObject(stream["grpcSettings"])
		if !ok {
			return false
		}
		s.ServiceName = xrayText(tr, "serviceName")
		// multiMode — только способ упаковки на стороне клиента: сервер Xray принимает и обычный.
		if xrayNonempty(tr["authority"]) {
			return false
		}
	case "xhttp":
		if s.Type != "vless" && s.Type != "vmess" {
			return false
		}
		raw := stream["xhttpSettings"]
		if len(raw) == 0 {
			raw = stream["splithttpSettings"]
		}
		tr, ok := xrayObject(raw)
		if !ok {
			return false
		}
		s.Path = xrayText(tr, "path")
		s.HostHeader = xrayText(tr, "host")
		s.XMode = xrayText(tr, "mode")
		switch s.XMode {
		case "", "auto", "packet-up", "stream-up", "stream-one":
		default:
			return false
		}
		if xrayNonempty(tr["extra"]) {
			extra, ok := xrayObject(tr["extra"])
			if !ok {
				return false
			}
			b, _ := json.Marshal(extra)
			s.XExtra = string(b)
		}
	default:
		return false
	}
	if s.Type == "shadowsocks" && (security != "none" || network != "tcp") {
		return false
	}
	return true
}
func xrayNodeValid(s *Server) bool {
	s.Host = strings.TrimSpace(s.Host)
	if strings.ContainsAny(s.Host, " \r\n\t/?#@") {
		return false
	}
	if s.Name == "" {
		s.Name = s.Host
	}
	s.ID = "validate"
	settings := DefaultSettings()
	settings.Servers = []Server{*s}
	settings.normalize()
	if settings.Validate() != nil {
		return false
	}
	*s = settings.Servers[0]
	s.ID = ""
	return true
}

// xrayNote — заметка о пропущенном выходе Xray: тег, протокол и причина.
func xrayNote(name, proto, why string) string {
	if r := []rune(name); len(r) > 60 {
		name = string(r[:60]) + "…"
	}
	if name == "" {
		return proto + ": " + why
	}
	return "«" + name + "» (" + proto + "): " + why
}

func parseXrayOutboundNotes(raw json.RawMessage, name string, notes *[]string) ([]Server, int) {
	// Сначала протокол: у чужих протоколов поля settings бывают другого вида, и это не «повреждённый JSON».
	var head struct{ Tag, Protocol string }
	if json.Unmarshal(raw, &head) != nil {
		addSkipNote(notes, xrayNote(name, "xray", "повреждённый JSON"))
		return nil, 1
	}
	label := orDefault(name, head.Tag)
	switch head.Protocol {
	case "freedom", "blackhole", "dns":
		return nil, 0
	case "vless", "vmess", "trojan", "shadowsocks":
	default:
		addSkipNote(notes, xrayNote(label, head.Protocol, "протокол не поддерживается"))
		return nil, 1
	}
	var node subscriptionXrayOutbound
	if json.Unmarshal(raw, &node) != nil {
		addSkipNote(notes, xrayNote(label, head.Protocol, "повреждённый JSON"))
		return nil, 1
	}
	if xrayNonempty(node.Proxy) {
		addSkipNote(notes, xrayNote(label, node.Protocol, "цепочка через другой сервер не поддерживается"))
		return nil, 1
	}
	if name == "" {
		name = node.Tag
	}
	prototype := Server{Type: node.Protocol, Name: name}
	if !xrayStreamServer(&prototype, node.Stream) {
		addSkipNote(notes, xrayNote(label, node.Protocol, "транспорт или настройки TLS, которых нет ни в sing-box, ни в Xray-мосте Naivka"))
		return nil, 1
	}
	bad := func(s Server) {
		why := serverUnusable(s)
		if why == "" {
			why = "неверный UUID, пароль, шифр или flow"
		}
		addSkipNote(notes, xrayNote(label, node.Protocol, why))
	}
	var out []Server
	skipped := 0
	for _, target := range node.targets() {
		s := prototype
		s.Host, s.Port = target.Address, target.Port
		switch node.Protocol {
		case "vless":
			enc, err := vlessEncryption(target.Encryption)
			if err != nil || !vlessFlowOK(target.Flow) {
				addSkipNote(notes, xrayNote(label, node.Protocol, "шифрование или flow не поддерживается"))
				skipped++
				continue
			}
			s.UUID, s.Flow, s.Encryption = target.ID, target.Flow, enc
		case "vmess":
			s.UUID, s.Method, s.AlterID = target.ID, vmessCipher(target.Security), target.AlterID
		default:
			s.Password, s.Method = target.Password, target.Method
		}
		if (s.Type == "vmess" && serverUnusable(s) != "") || !xrayNodeValid(&s) {
			bad(s)
			skipped++
			continue
		}
		out = append(out, s)
		if len(out) > 500 {
			return nil, 1
		}
	}
	if len(out) == 0 && skipped == 0 {
		skipped = 1
	}
	return out, skipped
}
func parseXraySubscription(text string) ([]Server, int) {
	return parseXraySubscriptionNotes(text, nil)
}

func parseXraySubscriptionNotes(text string, notes *[]string) ([]Server, int) {
	raw := json.RawMessage(text)
	var roots []json.RawMessage
	if strings.HasPrefix(strings.TrimSpace(text), "[") {
		if json.Unmarshal(raw, &roots) != nil {
			return nil, 1
		}
	} else {
		roots = []json.RawMessage{raw}
	}
	if len(roots) > 500 {
		return nil, 1
	}
	var out []Server
	skipped := 0
	total := 0
	for _, root := range roots {
		var cfg struct {
			Remarks   string            `json:"remarks"`
			Name      string            `json:"name"`
			Outbounds []json.RawMessage `json:"outbounds"`
			Protocol  string            `json:"protocol"`
		}
		if json.Unmarshal(root, &cfg) != nil {
			skipped++
			continue
		}
		name := cfg.Remarks
		if name == "" {
			name = cfg.Name
		}
		if cfg.Protocol != "" && len(cfg.Outbounds) == 0 {
			cfg.Outbounds = []json.RawMessage{root}
		}
		if len(cfg.Outbounds) == 0 {
			skipped++
			continue
		}
		total += len(cfg.Outbounds)
		if total > 2000 {
			return nil, 1
		}
		for _, ob := range cfg.Outbounds {
			nodes, bad := parseXrayOutboundNotes(ob, name, notes)
			out = append(out, nodes...)
			skipped += bad
			if len(out) > 500 {
				return nil, 1
			}
		}
	}
	return out, skipped
}
