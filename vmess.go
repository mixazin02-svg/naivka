package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// VMess: ссылки vmess:// в формате v2rayN (base64 от JSON) и выход sing-box.
// Шифр VMess выбирает клиент — сервер принимает любой, поэтому старый aes-128-ctr, которого нет
// ни в sing-box, ни в Xray, заменяется на auto без вреда.

var vmessCiphers = map[string]bool{
	"auto": true, "none": true, "zero": true, "aes-128-gcm": true, "chacha20-poly1305": true,
}

func vmessCipher(c string) string {
	c = strings.ToLower(strings.TrimSpace(c))
	if c == "" || c == "aes-128-ctr" {
		return "auto"
	}
	return c
}

// vmessText — значение поля ссылки: v2rayN пишет числа то строками, то числами.
func vmessText(m map[string]any, key string) string {
	switch v := m[key].(type) {
	case string:
		return strings.TrimSpace(v)
	case float64:
		return strconv.FormatFloat(v, 'f', -1, 64)
	case bool:
		if v {
			return "1"
		}
	}
	return ""
}

func parseVMess(line string) (Server, error) {
	body := strings.TrimSpace(line[len("vmess://"):])
	if i := strings.IndexByte(body, '#'); i >= 0 {
		body = body[:i]
	}
	raw, err := b64any(body)
	if err != nil || !strings.HasPrefix(strings.TrimSpace(string(raw)), "{") {
		return Server{}, errors.New("ссылка VMess повреждена: ожидается формат v2rayN (base64 от JSON)")
	}
	var m map[string]any
	if json.Unmarshal(raw, &m) != nil {
		return Server{}, errors.New("ссылка VMess повреждена: неверный JSON")
	}
	sv := Server{ID: newID(), Type: "vmess", Host: strings.Trim(vmessText(m, "add"), "[]"), UUID: vmessText(m, "id"),
		Method: vmessCipher(vmessText(m, "scy")), SNI: vmessText(m, "sni"), ALPN: vmessText(m, "alpn"),
		Fingerprint: vmessText(m, "fp"), HostHeader: vmessText(m, "host"), Path: vmessText(m, "path"),
		Insecure: truthy(vmessText(m, "allowInsecure")) || truthy(vmessText(m, "insecure")) || truthy(vmessText(m, "skip-cert-verify"))}
	if sv.Host == "" || sv.UUID == "" {
		return Server{}, errors.New("нет UUID или адреса сервера")
	}
	port, err := strconv.Atoi(orDefault(vmessText(m, "port"), "443"))
	if err != nil || port < 1 || port > 65535 {
		return Server{}, errors.New("неверный порт")
	}
	sv.Port = port
	if a := vmessText(m, "aid"); a != "" {
		n, err := strconv.Atoi(a)
		if err != nil || n < 0 || n > 65535 {
			return Server{}, errors.New("неверный alterId")
		}
		sv.AlterID = n
	}
	switch tls := strings.ToLower(vmessText(m, "tls")); tls {
	case "tls", "1", "true", "xtls":
		sv.Security = "tls"
	case "", "none", "0", "false":
		sv.Security = "none"
	default:
		return Server{}, fmt.Errorf("VMess с шифрованием %q не поддерживается — только TLS или без него", tls)
	}
	kind := strings.ToLower(vmessText(m, "type"))
	switch tr := strings.ToLower(orDefault(vmessText(m, "net"), "tcp")); tr {
	case "tcp", "raw":
		sv.Transport = "tcp"
		switch kind {
		case "", "none":
			sv.HostHeader, sv.Path = "", ""
		case "http":
			sv.HeaderType = "http"
		default:
			return Server{}, fmt.Errorf("TCP с маскировкой %q не поддерживается", kind)
		}
	case "ws", "httpupgrade":
		sv.Transport = tr
	case "h2", "http":
		sv.Transport = "http"
	case "grpc":
		sv.Transport = "grpc"
		sv.ServiceName, sv.Path = sv.Path, ""
		sv.HostHeader = ""
	case "xhttp", "splithttp":
		sv.Transport = "xhttp"
		if kind != "" && kind != "none" {
			sv.XMode = kind
		}
	default:
		return Server{}, fmt.Errorf("транспорт %q не поддерживается", tr)
	}
	if sv.Security == "tls" && sv.Fingerprint == "" {
		sv.Fingerprint = "chrome"
	}
	if !vmessCiphers[sv.Method] {
		return Server{}, fmt.Errorf("шифр VMess %q не поддерживается", sv.Method)
	}
	sv.Name = vmessText(m, "ps")
	if sv.Name == "" {
		sv.Name = sv.Host
	}
	if err := validateServerProto(sv); err != nil {
		return Server{}, errors.New(strings.TrimPrefix(err.Error(), "У сервера «"+sv.Name+"» "))
	}
	if why := serverUnusable(sv); why != "" {
		return Server{}, errors.New(why)
	}
	return sv, nil
}

// shareVMess — ссылка vmess:// в формате v2rayN.
func shareVMess(sv Server) string {
	tls := ""
	if sv.Security == "tls" {
		tls = "tls"
	}
	kind, path, host := "none", sv.Path, sv.HostHeader
	switch sv.Transport {
	case "tcp":
		if sv.HeaderType == "http" {
			kind = "http"
		}
	case "grpc":
		kind, path, host = "gun", sv.ServiceName, ""
	case "xhttp":
		kind = orDefault(sv.XMode, "auto")
	}
	net := sv.Transport
	if net == "http" {
		net = "h2"
	}
	m := map[string]string{"v": "2", "ps": sv.Name, "add": sv.Host, "port": strconv.Itoa(sv.Port), "id": sv.UUID,
		"aid": strconv.Itoa(sv.AlterID), "scy": orDefault(sv.Method, "auto"), "net": net, "type": kind,
		"host": host, "path": path, "tls": tls, "sni": sv.SNI, "alpn": sv.ALPN, "fp": sv.Fingerprint}
	if sv.Insecure {
		m["allowInsecure"] = "1"
	}
	b, _ := json.Marshal(m)
	return "vmess://" + base64.StdEncoding.EncodeToString(b)
}

// vmessOutbound — выход sing-box для VMess.
func vmessOutbound(sv Server, tag string) M {
	ob := M{"type": "vmess", "tag": tag, "server": sv.Host, "server_port": sv.Port, "uuid": sv.UUID,
		"security": orDefault(sv.Method, "auto"), "alter_id": sv.AlterID}
	if sv.Security == "tls" {
		ob["tls"] = withFragment(protoTLS(sv, true, nil), sv)
	}
	if tr := transportFor(sv); tr != nil {
		ob["transport"] = tr
	}
	return ob
}
