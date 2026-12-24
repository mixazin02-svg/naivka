package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// Общее для подписок в виде чужих конфигов (Clash и sing-box): чтение полей и проверка готового сервера.
// Параметр, который Naivka не умеет, а сервер требует, — причина пропустить сервер, а не молча его упростить.

var (
	errImportProto   = errors.New("протокол не поддерживается")
	errImportChain   = errors.New("цепочка через другой сервер не поддерживается")
	errImportCert    = errors.New("свой или закреплённый сертификат из подписки не поддерживается")
	errImportECH     = errors.New("ECH не поддерживается")
	errImportPlugin  = errors.New("плагины Shadowsocks (obfs, v2ray-plugin) не поддерживаются")
	errImportReality = errors.New("Reality поддерживается только с VLESS")
)

func errImportTransport(name string) error {
	return fmt.Errorf("транспорт %q не поддерживается", name)
}

// fields — словарь из YAML или JSON: значения читаются одинаково, как бы их ни записали (443 или "443").
type fields map[string]any

func fieldText(v any) string {
	switch v := v.(type) {
	case string:
		return v
	case json.Number:
		return v.String()
	case bool:
		return strconv.FormatBool(v)
	}
	return ""
}

func (f fields) text(key string) string { return fieldText(f[key]) }

func (f fields) flag(key string) bool { return truthy(f.text(key)) }

func (f fields) number(key string) int {
	n, _ := strconv.Atoi(f.text(key))
	return n
}

func (f fields) obj(key string) fields {
	m, _ := f[key].(map[string]any)
	return m
}

// list — список строк; одиночное значение — список из него одного.
func (f fields) list(key string) []string {
	var out []string
	items, ok := f[key].([]any)
	if !ok {
		items = []any{f[key]}
	}
	for _, v := range items {
		if s := strings.TrimSpace(fieldText(v)); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func importPort(v string) (int, error) {
	n, err := strconv.Atoi(v)
	if err != nil || n < 1 || n > 65535 {
		return 0, errors.New("неверный порт")
	}
	return n, nil
}

// importMbps: «100 Mbps», «1 Gbps», «50» → мегабиты; непонятное — 0, скорость подберёт сам протокол.
func importMbps(v string) int {
	v = strings.ToLower(strings.TrimSpace(v))
	digits := v
	if i := strings.IndexFunc(v, func(r rune) bool { return r < '0' || r > '9' }); i >= 0 {
		digits = v[:i]
	}
	n, err := strconv.Atoi(digits)
	if err != nil || n > 100000 {
		return 0
	}
	switch strings.ReplaceAll(strings.TrimSpace(v[len(digits):]), " ", "") {
	case "", "m", "mbps", "mbit", "mbit/s":
		return n
	case "g", "gbps", "gbit", "gbit/s":
		return n * 1000
	}
	return 0
}

// importHopping: у Hysteria2 со сменой портов отдельного порта может не быть — тогда это первый из списка.
func importHopping(sv *Server) error {
	ports, err := normalizePorts(sv.Ports)
	if err != nil {
		return err
	}
	sv.Ports = ports
	if sv.Port == 0 {
		first := ports
		if i := strings.IndexAny(ports, "-,"); i >= 0 {
			first = ports[:i]
		}
		sv.Port, err = importPort(first)
	}
	return err
}

// importHeaders: из заголовков транспорта серверу важен Host. User-Agent — дело клиента, а другой заголовок
// сервер может требовать, и передать его Naivka не может.
func importHeaders(sv *Server, headers fields) error {
	for k := range headers {
		switch v := headers.list(k); {
		case strings.EqualFold(k, "Host"):
			sv.HostHeader = strings.Join(v, ",")
		case strings.EqualFold(k, "User-Agent") || len(v) == 0:
		default:
			// У маскировки под HTTP/1.1 заголовки — декорация, сервер их не сверяет.
			if sv.HeaderType != "http" {
				return errors.New("особые заголовки транспорта не поддерживаются")
			}
		}
	}
	return nil
}

// importEarlyData: ранние данные WebSocket хранятся как у Xray — «?ed=» в пути.
func importEarlyData(sv *Server, size int, header string) error {
	if size <= 0 {
		return nil
	}
	if !strings.EqualFold(header, "Sec-WebSocket-Protocol") {
		return errors.New("ранние данные WebSocket в адресе не поддерживаются")
	}
	if _, have := wsEarlyData(sv.Path); have == 0 {
		sep := "?"
		if strings.Contains(sv.Path, "?") {
			sep = "&"
		}
		sv.Path = orDefault(sv.Path, "/") + sep + "ed=" + strconv.Itoa(size)
	}
	return nil
}

// clashXHTTP переводит дополнительные настройки xHTTP в названия Xray.
func clashXHTTP(sv *Server, o fields) error {
	if len(o.obj("download-settings")) > 0 {
		return errors.New("xHTTP с отдельным адресом для загрузки не поддерживается")
	}
	extra := M{}
	if h := o.obj("headers"); len(h) > 0 {
		headers := M{}
		for k := range h {
			headers[k] = h.text(k)
		}
		extra["headers"] = headers
	}
	for from, to := range map[string]string{"x-padding-bytes": "xPaddingBytes", "x-padding-key": "xPaddingKey", "x-padding-header": "xPaddingHeader",
		"x-padding-placement": "xPaddingPlacement", "x-padding-method": "xPaddingMethod", "uplink-http-method": "uplinkHTTPMethod",
		"session-placement": "sessionPlacement", "session-key": "sessionKey", "seq-placement": "seqPlacement", "seq-key": "seqKey",
		"uplink-data-placement": "uplinkDataPlacement", "uplink-data-key": "uplinkDataKey"} {
		if v := o.text(from); v != "" {
			extra[to] = v
		}
	}
	for from, to := range map[string]string{"no-grpc-header": "noGRPCHeader", "x-padding-obfs-mode": "xPaddingObfsMode"} {
		if o.flag(from) {
			extra[to] = true
		}
	}
	for from, to := range map[string]string{"sc-max-each-post-bytes": "scMaxEachPostBytes", "sc-min-posts-interval-ms": "scMinPostsIntervalMs", "uplink-chunk-size": "uplinkChunkSize"} {
		if n := o.number(from); n > 0 {
			extra[to] = n
		} else if v := o.text(from); strings.Contains(v, "-") {
			extra[to] = v
		}
	}
	if len(extra) > 0 {
		b, _ := json.Marshal(extra)
		sv.XExtra = string(b)
	}
	return nil
}

// importedServer приводит сервер из подписки к тому же виду, что и сервер из ссылки, и проверяет его.
// Ошибка — причина пропуска без личных данных.
func importedServer(sv Server) (Server, error) {
	sv.Host, sv.Name = strings.TrimSpace(sv.Host), strings.TrimSpace(sv.Name)
	if sv.Host == "" || strings.ContainsAny(sv.Host, " \r\n\t/?#@") {
		return sv, errors.New("нет адреса сервера")
	}
	sv.Host = strings.Trim(sv.Host, "[]")
	switch sv.Type {
	case "mieru":
		if err := validateMieru(sv); err != nil {
			return sv, err
		}
	case "vless":
		enc, err := vlessEncryption(sv.Encryption)
		if err != nil {
			return sv, err
		}
		sv.Encryption = enc
		if sv.Transport != "tcp" {
			sv.Flow = "" // Vision работает только поверх TCP
		}
	case "vmess":
		if sv.Security == "reality" {
			return sv, errImportReality
		}
		if m := vmessCipher(sv.Method); !vmessCiphers[m] {
			return sv, fmt.Errorf("шифр VMess %q не поддерживается", m)
		}
	case "hysteria2":
		if sv.Obfs == "none" {
			sv.Obfs = ""
		}
	}
	if sv.Security == "none" {
		sv.SNI, sv.Fingerprint, sv.ALPN, sv.Insecure = "", "", "", false
	}
	if sv.Name == "" {
		sv.Name = sv.Host
	}
	s := DefaultSettings()
	s.Servers = []Server{sv}
	s.normalize()
	sv = s.Servers[0]
	if err := s.Validate(); err != nil {
		return sv, errors.New(strings.TrimPrefix(err.Error(), "У сервера «"+sv.Name+"» "))
	}
	if why := serverUnusable(sv); why != "" {
		return sv, errors.New(why)
	}
	sv.ID = ""
	return sv, nil
}
