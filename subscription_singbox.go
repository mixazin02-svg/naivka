package main

import (
	"encoding/json"
	"errors"
	"strings"
)

// Подписки в виде конфига sing-box: берём серверы из outbounds, остальное (маршруты, DNS, входы, группы)
// к настройкам человека не применяется.

// looksSingbox — конфиг sing-box, а не Xray: у выходов поле type, а не protocol.
func looksSingbox(text string) bool {
	for _, root := range jsonRoots(text) {
		var cfg struct {
			Outbounds []struct {
				Type     string `json:"type"`
				Protocol string `json:"protocol"`
			} `json:"outbounds"`
		}
		if json.Unmarshal(root, &cfg) != nil {
			continue
		}
		for _, ob := range cfg.Outbounds {
			if ob.Protocol != "" {
				return false
			}
			if ob.Type != "" {
				return true
			}
		}
	}
	return false
}

// jsonRoots — один конфиг или список конфигов.
func jsonRoots(text string) []json.RawMessage {
	raw := json.RawMessage(text)
	if !strings.HasPrefix(strings.TrimSpace(text), "[") {
		return []json.RawMessage{raw}
	}
	var roots []json.RawMessage
	if json.Unmarshal(raw, &roots) != nil {
		return nil
	}
	return roots
}

func parseSingbox(text string, notes *[]string) ([]Server, int, error) {
	var out []Server
	skipped, total := 0, 0
	for _, root := range jsonRoots(text) {
		var cfg struct {
			Outbounds []map[string]any `json:"outbounds"`
		}
		dec := json.NewDecoder(strings.NewReader(string(root)))
		dec.UseNumber()
		if dec.Decode(&cfg) != nil {
			skipped++
			continue
		}
		if total += len(cfg.Outbounds); total > 2000 {
			return nil, 0, errors.New("В подписке слишком много строк")
		}
		for _, m := range cfg.Outbounds {
			f := fields(m)
			kind := f.text("type")
			switch kind {
			case "direct", "block", "dns", "selector", "urltest", "":
				continue
			}
			sv, err := singboxServer(kind, f)
			if err == nil {
				sv, err = importedServer(sv)
			}
			if err != nil {
				addSkipNote(notes, xrayNote(strings.TrimSpace(f.text("tag")), kind, err.Error()))
				skipped++
				continue
			}
			out = append(out, sv)
		}
	}
	return out, skipped, nil
}

// singboxServer — выход sing-box в виде сервера Naivka.
func singboxServer(kind string, f fields) (Server, error) {
	sv := Server{Type: kind, Name: f.text("tag"), Host: f.text("server"), Password: f.text("password"), Security: "none"}
	switch kind {
	case "vless", "vmess", "trojan", "shadowsocks", "hysteria2", "tuic", "anytls", "naive":
	default:
		return sv, errImportProto
	}
	if f.text("detour") != "" {
		return sv, errImportChain
	}
	var err error
	if p := f.text("server_port"); p != "" || kind != "hysteria2" {
		if sv.Port, err = importPort(p); err != nil {
			return sv, err
		}
	}
	tls := f.obj("tls")
	if tls.flag("enabled") {
		reality := tls.obj("reality")
		switch {
		case tls.obj("ech").flag("enabled"):
			return sv, errImportECH
		case len(tls.list("certificate")) > 0 || tls.text("certificate_path") != "" || len(tls.list("client_certificate")) > 0:
			return sv, errImportCert
		case reality.flag("enabled") && kind != "vless":
			return sv, errImportReality
		}
		sv.Security, sv.SNI, sv.Insecure = "tls", tls.text("server_name"), tls.flag("insecure")
		sv.ALPN, sv.Fingerprint = strings.Join(tls.list("alpn"), ","), tls.obj("utls").text("fingerprint")
		if reality.flag("enabled") {
			sv.Security, sv.PublicKey, sv.ShortID = "reality", reality.text("public_key"), reality.text("short_id")
		}
		if pins := tls.list("certificate_public_key_sha256"); len(pins) > 0 {
			if len(pins) > 1 || (kind != "hysteria2" && kind != "tuic" && kind != "trojan" && kind != "anytls") {
				return sv, errImportCert
			}
			sv.PinSHA256 = pins[0]
		}
	} else if kind != "vless" && kind != "vmess" && kind != "shadowsocks" {
		return sv, errors.New("без TLS этот протокол не поддерживается")
	}
	switch kind {
	case "vless":
		sv.UUID, sv.Flow = f.text("uuid"), f.text("flow")
		return sv, singboxTransport(&sv, f.obj("transport"))
	case "vmess":
		sv.UUID, sv.Method, sv.AlterID = f.text("uuid"), f.text("security"), f.number("alter_id")
		return sv, singboxTransport(&sv, f.obj("transport"))
	case "trojan":
		return sv, singboxTransport(&sv, f.obj("transport"))
	case "shadowsocks":
		if f.text("plugin") != "" {
			return sv, errImportPlugin
		}
		sv.Security, sv.Method = "", strings.ToLower(f.text("method"))
	case "hysteria2":
		obfs := f.obj("obfs")
		sv.Security, sv.Fingerprint, sv.Obfs, sv.ObfsPassword = "", "", obfs.text("type"), obfs.text("password")
		sv.UpMbps, sv.DownMbps = f.number("up_mbps"), f.number("down_mbps")
		sv.Ports = strings.Join(f.list("server_ports"), ",")
		return sv, importHopping(&sv)
	case "tuic":
		sv.Security, sv.Fingerprint, sv.UUID = "", "", f.text("uuid")
		sv.Congestion, sv.UDPRelay = orDefault(f.text("congestion_control"), "bbr"), orDefault(f.text("udp_relay_mode"), "native")
	case "anytls":
		sv.Security = ""
	case "naive":
		if sv.Insecure {
			return sv, errImportCert
		}
		return Server{Type: kind, Name: sv.Name, Host: sv.Host, Port: sv.Port, SNI: sv.SNI, Username: f.text("username"), Password: sv.Password,
			QUIC: f.flag("quic"), UoT: f.flag("udp_over_tcp") || f.obj("udp_over_tcp").flag("enabled")}, nil
	}
	return sv, nil
}

func singboxTransport(sv *Server, t fields) error {
	switch kind := t.text("type"); kind {
	case "":
		sv.Transport = "tcp"
	case "ws":
		sv.Transport, sv.Path = "ws", t.text("path")
		if err := importEarlyData(sv, t.number("max_early_data"), t.text("early_data_header_name")); err != nil {
			return err
		}
		return importHeaders(sv, t.obj("headers"))
	case "httpupgrade":
		sv.Transport, sv.Path = "httpupgrade", t.text("path")
		if err := importHeaders(sv, t.obj("headers")); err != nil {
			return err
		}
		sv.HostHeader = orDefault(t.text("host"), sv.HostHeader)
	case "http":
		sv.Transport, sv.Path, sv.HostHeader = "http", t.text("path"), strings.Join(t.list("host"), ",")
	case "grpc":
		sv.Transport, sv.ServiceName = "grpc", t.text("service_name")
	default:
		return errImportTransport(kind)
	}
	return nil
}
