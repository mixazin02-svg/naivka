package main

import (
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

// Совместимость профилей из подписок и чужих клиентов: что умеет sing-box, что — только Xray,
// и как привести параметры, которые клиенты пишут по-разному, к одному виду.

// singboxFingerprints — отпечатки uTLS, которые принимает sing-box (иначе он не запускается целиком).
var singboxFingerprints = map[string]bool{
	"chrome": true, "firefox": true, "edge": true, "safari": true, "ios": true, "android": true,
	"360": true, "qq": true, "random": true, "randomized": true,
	"chrome_psk": true, "chrome_psk_shuffle": true, "chrome_padding_psk_shuffle": true,
	"chrome_pq": true, "chrome_pq_psk": true,
}

// xrayFingerprints — отпечатки, которые принимает Xray (transport/internet/tls: Preset, Modern и Other).
var xrayFingerprints = map[string]bool{
	"chrome": true, "firefox": true, "safari": true, "ios": true, "android": true, "edge": true,
	"360": true, "qq": true, "random": true, "randomized": true, "randomizednoalpn": true,
	"hellofirefox_99": true, "hellofirefox_102": true, "hellofirefox_105": true, "hellofirefox_120": true,
	"hellochrome_83": true, "hellochrome_87": true, "hellochrome_96": true, "hellochrome_100": true,
	"hellochrome_102": true, "hellochrome_106_shuffle": true, "hellochrome_120": true, "hellochrome_131": true,
	"helloios_13": true, "helloios_14": true, "helloedge_85": true, "helloedge_106": true,
	"hellosafari_16_0": true, "hello360_11_0": true, "helloqq_11_1": true,
	"hellorandomized": true, "hellorandomizedalpn": true, "hellorandomizednoalpn": true,
	"hellofirefox_auto": true, "hellofirefox_55": true, "hellofirefox_56": true, "hellofirefox_63": true,
	"hellofirefox_65": true, "hellochrome_auto": true, "hellochrome_58": true, "hellochrome_62": true,
	"hellochrome_70": true, "hellochrome_72": true, "helloios_auto": true, "helloios_11_1": true,
	"helloios_12_1": true, "helloandroid_11_okhttp": true, "helloedge_auto": true, "hellosafari_auto": true,
	"hello360_auto": true, "hello360_7_5": true, "helloqq_auto": true,
	"hellochrome_100_psk": true, "hellochrome_112_psk_shuf": true, "hellochrome_114_padding_psk_shuf": true,
	"hellochrome_115_pq": true, "hellochrome_115_pq_psk": true, "hellochrome_120_pq": true,
}

func singboxFingerprintOK(name string) bool { return singboxFingerprints[singboxFingerprint(name)] }

func xrayFingerprintOK(name string) bool {
	n := strings.ToLower(strings.TrimSpace(name))
	return n == "" || xrayFingerprints[n]
}

// usesUTLS — сервер с TLS поверх TCP, где важен отпечаток браузера.
func usesUTLS(sv Server) bool {
	switch sv.Type {
	case "vless":
		return sv.Security != "none"
	case "vmess":
		return sv.Security == "tls"
	case "trojan", "anytls":
		return true
	}
	return false
}

// needsXray — сервер, который sing-box не умеет, а Xray умеет: xHTTP, шифрование VLESS (ML-KEM),
// TCP с маскировкой под HTTP и отпечатки браузера, которых нет в sing-box. Такие серверы идут
// через локальный мост к Xray.
func needsXray(sv Server) bool {
	switch sv.Type {
	case "vless", "vmess", "trojan":
		if sv.Transport == "xhttp" || sv.Encryption != "" || (sv.Transport == "tcp" && sv.HeaderType == "http") {
			return true
		}
	default:
		return false
	}
	return usesUTLS(sv) && !singboxFingerprintOK(sv.Fingerprint) && xrayFingerprintOK(sv.Fingerprint)
}

// serverUnusable — почему сервер не запустится ни в sing-box, ни через Xray ("" — запустится).
// Один такой выход в общем конфиге не дал бы запуститься ядру целиком, поэтому его пропускают.
func serverUnusable(sv Server) string {
	if usesUTLS(sv) && !singboxFingerprintOK(sv.Fingerprint) && (sv.Type == "anytls" || !xrayFingerprintOK(sv.Fingerprint)) {
		return fmt.Sprintf("отпечаток браузера «%s» не знает ни sing-box, ни Xray — выберите другой в настройках сервера", sv.Fingerprint)
	}
	if needsXray(sv) && sv.Transport == "http" {
		return "транспорт HTTP/2 не сочетается с шифрованием VLESS и отпечатками, которые есть только в Xray"
	}
	if needsXray(sv) && sv.PinSHA256 != "" {
		return "закрепление сертификата не сочетается с параметрами, которые есть только в Xray"
	}
	if needsXray(sv) && sv.Type == "vmess" && sv.AlterID > 0 {
		return "старый VMess (alterId больше 0) не работает через Xray, а этому серверу Xray нужен"
	}
	return ""
}

// tlsServerName — имя сайта для TLS. Если в профиле нет sni, а у WebSocket/HTTP есть заголовок Host
// (так выглядят серверы за CDN), имя берётся из него, как в v2rayN: иначе в TLS ушёл бы IP-адрес
// и CDN отклонил бы соединение.
func tlsServerName(sv Server) string {
	if sv.SNI != "" {
		return sv.SNI
	}
	if sv.Security != "reality" {
		if h := firstHost(sv.HostHeader); h != "" {
			return h
		}
	}
	return sv.Host
}

func firstHost(list string) string {
	for _, h := range strings.Split(list, ",") {
		if h = strings.TrimSpace(h); h != "" {
			return h
		}
	}
	return ""
}

// singboxFlow: у Xray есть вариант Vision с пропуском UDP 443, серверу же клиент всё равно сообщает
// обычный xtls-rprx-vision — sing-box знает только его.
func singboxFlow(flow string) string {
	if flow == "xtls-rprx-vision-udp443" {
		return "xtls-rprx-vision"
	}
	return flow
}

func vlessFlowOK(flow string) bool {
	return flow == "" || flow == "xtls-rprx-vision" || flow == "xtls-rprx-vision-udp443"
}

// vlessIDOK: UUID или короткая строка (1–30 байт): и sing-box, и Xray превращают её в UUID v5 одинаково.
func vlessIDOK(id string) bool {
	if uuidRe.MatchString(id) || (len(id) == 32 && hexOrDash(id) && !strings.Contains(id, "-")) {
		return true
	}
	return len(id) >= 1 && len(id) <= 30 && !strings.ContainsAny(id, " \t\r\n") && !(len(id) >= 32 && hexOrDash(id))
}

func hexOrDash(s string) bool {
	for _, r := range s {
		if !strings.ContainsRune("0123456789abcdefABCDEF-", r) {
			return false
		}
	}
	return true
}

// vlessEncryption проверяет шифрование VLESS из ссылки: none — нет, mlkem768x25519plus.… — через Xray.
func vlessEncryption(v string) (string, error) {
	v = strings.TrimSpace(v)
	if v == "" || v == "none" {
		return "", nil
	}
	p := strings.Split(v, ".")
	if len(p) < 4 || p[0] != "mlkem768x25519plus" || (p[1] != "native" && p[1] != "xorpub" && p[1] != "random") || (p[2] != "1rtt" && p[2] != "0rtt") {
		return "", fmt.Errorf("шифрование VLESS %q не поддерживается", short(v))
	}
	return v, nil
}

// fixStrayPercent: «%» без двух шестнадцатеричных цифр (например, «100% скорость» в имени) url.Parse
// считает ошибкой, и вся ссылка отбрасывалась. Такой знак — просто символ: кодируем его как %25.
func fixStrayPercent(s string) string {
	if !strings.Contains(s, "%") {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '%' && !(i+2 < len(s) && isHex(s[i+1]) && isHex(s[i+2])) {
			b.WriteString("%25")
			continue
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func isHex(c byte) bool {
	return c >= '0' && c <= '9' || c >= 'a' && c <= 'f' || c >= 'A' && c <= 'F'
}

// hy2PortList: в ссылках Hysteria2 смену портов пишут прямо в адресе (host:20000-30000 или
// host:443,20000-30000) — url.Parse такое не разбирает. Первый порт остаётся портом сервера,
// а весь список уходит в параметр mport, как у v2rayN.
func hy2PortList(line string) string {
	low := strings.ToLower(line)
	var rest string
	switch {
	case strings.HasPrefix(low, "hysteria2://"):
		rest = line[len("hysteria2://"):]
	case strings.HasPrefix(low, "hy2://"):
		rest = line[len("hy2://"):]
	default:
		return line
	}
	scheme := line[:len(line)-len(rest)]
	end := strings.IndexAny(rest, "/?#")
	if end < 0 {
		end = len(rest)
	}
	auth, tail := rest[:end], rest[end:]
	hostStart := strings.LastIndex(auth, "@") + 1
	hostport := auth[hostStart:]
	colon := strings.LastIndex(hostport, ":")
	if colon < 0 || strings.LastIndex(hostport, "]") > colon {
		return line
	}
	ports := hostport[colon+1:]
	if !strings.ContainsAny(ports, "-,") || strings.Trim(ports, "0123456789-,") != "" {
		return line
	}
	first := ports
	if i := strings.IndexAny(ports, "-,"); i >= 0 {
		first = ports[:i]
	}
	if first == "" {
		return line
	}
	frag := ""
	if i := strings.Index(tail, "#"); i >= 0 {
		tail, frag = tail[:i], tail[i:]
	}
	if i := strings.Index(tail, "?"); i >= 0 {
		tail = tail[:i+1] + "mport=" + ports + "&" + tail[i+1:]
	} else {
		tail += "?mport=" + ports
	}
	return scheme + auth[:hostStart] + hostport[:colon+1] + first + tail + frag
}

// normalizePorts приводит список портов Hysteria2 к виду «443,20000-30000» (диапазоны и через «:»).
func normalizePorts(v string) (string, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return "", nil
	}
	var out []string
	for _, item := range strings.Split(v, ",") {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		a, b, isRange := strings.Cut(strings.ReplaceAll(item, ":", "-"), "-")
		lo, err1 := strconv.Atoi(strings.TrimSpace(a))
		hi := lo
		var err2 error
		if isRange {
			hi, err2 = strconv.Atoi(strings.TrimSpace(b))
		}
		if err1 != nil || err2 != nil || lo < 1 || hi > 65535 || lo > hi {
			return "", fmt.Errorf("неверный список портов %q (пример: 20000-30000 или 443,8443)", short(v))
		}
		if isRange {
			out = append(out, fmt.Sprintf("%d-%d", lo, hi))
		} else {
			out = append(out, strconv.Itoa(lo))
		}
	}
	if len(out) == 0 {
		return "", errors.New("пустой список портов")
	}
	return strings.Join(out, ","), nil
}

// singboxPorts — список портов для server_ports в sing-box: каждый элемент «начало:конец».
func singboxPorts(v string) []any {
	var out []any
	for _, item := range strings.Split(v, ",") {
		if item == "" {
			continue
		}
		a, b, ok := strings.Cut(item, "-")
		if !ok {
			b = a
		}
		out = append(out, a+":"+b)
	}
	return out
}

// wsEarlyData: путь WebSocket вида /ws?ed=2048 — договорённость Xray о «ранних данных».
// sing-box ждёт их отдельными параметрами, а сам параметр ed в пути сервер не понял бы.
func wsEarlyData(path string) (string, int) {
	p, q, ok := strings.Cut(path, "?")
	if !ok {
		return path, 0
	}
	vals, err := url.ParseQuery(q)
	if err != nil {
		return path, 0
	}
	n, err := strconv.Atoi(vals.Get("ed"))
	if err != nil || n <= 0 {
		return path, 0
	}
	vals.Del("ed")
	if rest := vals.Encode(); rest != "" {
		p += "?" + rest
	}
	return p, n
}
