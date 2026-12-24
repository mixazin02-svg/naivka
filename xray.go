package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

const xrayRepo = "XTLS/Xray-core"

// Xray нужен только для серверов на транспорте xHTTP: sing-box его не умеет.
// Для каждого такого сервера Xray открывает локальный вход SOCKS, а sing-box шлёт туда трафик
// как в обычный сервер — правила, статистика и автовыбор остаются в sing-box.
type Xray struct {
	addonBase
	a *App

	installMu sync.Mutex
	pmu       sync.Mutex
	cmd       *exec.Cmd
	done      chan struct{}
	key       string
	ports     map[string]int

	stopping bool
	revives  crashBudget

	badMu sync.Mutex
	bad   map[string]string // серверы, которые не принимает установленный Xray: ключ → причина
}

func newXray(a *App) *Xray {
	x := &Xray{a: a}
	x.state.Installed, x.state.Refused = readVersion(x.dir()), readRefusal(x.dir())
	return x
}

func (x *Xray) dir() string { return x.a.addonDir("xray") }

func xrayExe() string {
	if runtime.GOOS == "windows" {
		return "xray.exe"
	}
	return "xray"
}

func (x *Xray) exePath() string { return filepath.Join(x.dir(), xrayExe()) }

func (x *Xray) Present() bool { return fileExists(x.exePath()) }

func (x *Xray) setLatest(tag string) {
	x.mu.Lock()
	x.state.Latest = tag
	x.mu.Unlock()
}

func xrayAsset() string {
	switch {
	case runtime.GOOS != "windows":
		return "Xray-linux-64.zip"
	case legacyWindows() && runtime.GOARCH == "386":
		return "Xray-win7-32.zip"
	case legacyWindows():
		return "Xray-win7-64.zip"
	case runtime.GOARCH == "arm64":
		return "Xray-windows-arm64-v8a.zip"
	case runtime.GOARCH == "386":
		return "Xray-windows-32.zip"
	}
	return "Xray-windows-64.zip"
}

// Install ставит последний Xray. force — человек согласен и на версию, которая его серверам не подошла.
func (x *Xray) Install(force bool) error {
	if x.Running() {
		return errors.New("сначала отключите VPN, затем повторите обновление Xray")
	}
	if !x.setBusy("download") {
		return nil
	}
	go func() {
		err := x.install(force)
		x.finish(err)
		if err != nil {
			x.a.componentFailed("Xray: не удалось установить: ", err)
			return
		}
		x.a.mon.Event("ok", "Xray "+readVersion(x.dir())+" установлен — серверы xHTTP заработают после переподключения", false)
	}()
	return nil
}

func (x *Xray) install(force bool) error {
	tag, err := latestTag(xrayRepo)
	if err != nil {
		return fmt.Errorf("не удалось узнать последнюю версию: %v", err)
	}
	x.setLatest(tag)
	if err := os.MkdirAll(x.dir(), 0o755); err != nil {
		return err
	}
	zipPath := filepath.Join(x.dir(), "xray.zip")
	url := fmt.Sprintf("https://github.com/%s/releases/download/%s/%s", xrayRepo, tag, xrayAsset())
	if err := downloadTo(url, zipPath, x.progress); err != nil {
		return err
	}
	defer os.Remove(zipPath)
	if err := verifyAsset(xrayRepo, tag, xrayAsset(), zipPath); err != nil {
		return err
	}
	stage, err := componentStage(x.dir(), tag)
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	if err = extractCore(zipPath, stage, []string{xrayExe()}); err != nil {
		return err
	}
	return x.adopt(stage, tag, force)
}

// adopt ставит подготовленный в stage Xray, если он подходит серверам человека.
func (x *Xray) adopt(stage, tag string, force bool) error {
	if !force && x.Present() {
		if r := x.tryEngine(filepath.Join(stage, xrayExe()), tag); r != nil {
			saveRefusal(x.dir(), r)
			return &refusedError{"Xray", x.snapshot().Installed, r}
		}
	}
	x.installMu.Lock()
	defer x.installMu.Unlock()
	if x.Running() {
		return errors.New("сначала отключите VPN, затем повторите обновление Xray")
	}
	if err := commitComponent(stage, x.dir(), []string{xrayExe(), "version.txt"}, nil); err != nil {
		return err
	}
	x.adopted(x.dir(), tag)
	return nil
}

// xrayFragment — выход Xray, режущий приветствие TLS, для сервера с маскировкой начала соединения;
// "" — не нужен.
func xrayFragment(sv Server) string {
	if (sv.Fragment != "record" && sv.Fragment != "full") || (sv.Security != "tls" && sv.Security != "reality") {
		return ""
	}
	return "frag-" + sv.Fragment
}

func splitList(s string) []string {
	var out []string
	for _, v := range strings.Split(s, ",") {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}

// xrayOutbound — сервер в формате Xray: VLESS, VMess или Trojan с тем, чего нет в sing-box
// (xHTTP, шифрование ML-KEM, маскировка TCP под HTTP, редкие отпечатки браузера).
func xrayOutbound(sv Server, tag string) map[string]any {
	sni := tlsServerName(sv)
	network := sv.Transport
	if network == "" {
		network = "tcp"
	}
	stream := map[string]any{"network": network, "security": sv.Security}
	switch network {
	case "xhttp":
		xh := map[string]any{"path": orDefault(sv.Path, "/")}
		if sv.HostHeader != "" {
			xh["host"] = sv.HostHeader
		}
		if sv.XMode != "" {
			xh["mode"] = sv.XMode
		}
		if sv.XExtra != "" {
			// Только объект: остаётся внутри xhttpSettings и не трогает остальной конфиг Xray.
			var extra map[string]any
			if json.Unmarshal([]byte(sv.XExtra), &extra) == nil && extra != nil {
				xh["extra"] = extra
			}
		}
		stream["xhttpSettings"] = xh
	case "ws", "httpupgrade":
		// Ранние данные Xray понимает сам из пути (?ed=2048).
		w := map[string]any{"path": orDefault(sv.Path, "/")}
		if h := firstHost(sv.HostHeader); h != "" {
			w["host"] = h
		}
		stream[network+"Settings"] = w
	case "grpc":
		stream["grpcSettings"] = map[string]any{"serviceName": sv.ServiceName}
	default:
		stream["network"] = "tcp"
		if sv.HeaderType == "http" {
			// Маскировка под HTTP/1.1: путь и Host — списки через запятую, как в ссылках v2rayN.
			req := map[string]any{"path": splitList(orDefault(sv.Path, "/"))}
			if hosts := splitList(sv.HostHeader); len(hosts) > 0 {
				req["headers"] = map[string]any{"Host": hosts}
			}
			stream["tcpSettings"] = map[string]any{"header": map[string]any{"type": "http", "request": req}}
		}
	}
	if xrayFragment(sv) != "" {
		stream["sockopt"] = map[string]any{"dialerProxy": xrayFragment(sv)}
	}
	switch sv.Security {
	case "reality":
		stream["realitySettings"] = map[string]any{"serverName": sni, "fingerprint": orDefault(sv.Fingerprint, "chrome"),
			"publicKey": sv.PublicKey, "shortId": sv.ShortID}
	case "tls":
		t := map[string]any{"serverName": sni, "fingerprint": orDefault(sv.Fingerprint, "chrome")}
		if sv.ALPN != "" {
			t["alpn"] = strings.Split(sv.ALPN, ",")
		}
		if sv.Insecure {
			t["allowInsecure"] = true
		}
		stream["tlsSettings"] = t
	default:
		stream["security"] = "none"
	}
	if sv.Type == "trojan" {
		return map[string]any{
			"tag": tag, "protocol": "trojan",
			"settings":       map[string]any{"address": sv.Host, "port": sv.Port, "password": sv.Password},
			"streamSettings": stream,
		}
	}
	if sv.Type == "vmess" {
		return map[string]any{
			"tag": tag, "protocol": "vmess",
			"settings":       map[string]any{"address": sv.Host, "port": sv.Port, "id": sv.UUID, "security": vmessCipher(sv.Method)},
			"streamSettings": stream,
		}
	}
	settings := map[string]any{"address": sv.Host, "port": sv.Port, "id": sv.UUID, "encryption": orDefault(sv.Encryption, "none")}
	if sv.Flow != "" {
		settings["flow"] = sv.Flow
	}
	return map[string]any{"tag": tag, "protocol": "vless", "settings": settings, "streamSettings": stream}
}

// xrayFlatSince — с этой версии Xray принимает адрес сервера прямо в settings, а с 26.12 — только так:
// прежние вложенные списки vnext и servers он удалил и с ними не запускается.
const xrayFlatSince = "v25.9.10"

// xrayConfigFor — конфиг для этой версии Xray. Старый Xray, который ещё не обновляли, прямой записи
// не понимает — ему сервер отдаётся прежними вложенными списками.
func xrayConfigFor(version string, servers map[string]Server, ports map[string]int) map[string]any {
	cfg := buildXrayConfig(servers, ports)
	if !versionNewer(xrayFlatSince, version) {
		return cfg
	}
	for _, o := range cfg["outbounds"].([]any) {
		ob := o.(map[string]any)
		flat, _ := ob["settings"].(map[string]any)
		target := map[string]any{"address": flat["address"], "port": flat["port"]}
		switch ob["protocol"] {
		case "trojan":
			target["password"] = flat["password"]
			ob["settings"] = map[string]any{"servers": []any{target}}
		case "vless", "vmess":
			user := map[string]any{}
			for k, v := range flat {
				if k != "address" && k != "port" {
					user[k] = v
				}
			}
			target["users"] = []any{user}
			ob["settings"] = map[string]any{"vnext": []any{target}}
		}
	}
	return cfg
}

func buildXrayConfig(servers map[string]Server, ports map[string]int) map[string]any {
	tags := make([]string, 0, len(servers))
	for t := range servers {
		tags = append(tags, t)
	}
	sort.Strings(tags)
	var in, out, rules []any
	for _, t := range tags {
		in = append(in, map[string]any{"tag": "in-" + t, "listen": "127.0.0.1", "port": ports[t], "protocol": "socks",
			"settings": map[string]any{"auth": "noauth", "udp": true, "ip": "127.0.0.1"}})
		out = append(out, xrayOutbound(servers[t], "out-"+t))
		rules = append(rules, map[string]any{"type": "field", "inboundTag": []any{"in-" + t}, "outboundTag": "out-" + t})
	}
	// Маскировка начала соединения: выход с TLS отдаёт соединение через freedom, который режет
	// приветствие TLS на части (как record_fragment / fragment у sing-box).
	used := map[string]bool{}
	for _, t := range tags {
		used[xrayFragment(servers[t])] = true
	}
	for _, f := range []string{"frag-record", "frag-full"} {
		if used[f] {
			frag := map[string]any{"packets": "tlshello", "length": "100-200", "interval": "0"}
			if f == "frag-full" {
				frag = map[string]any{"packets": "tlshello", "length": "10-30", "interval": "5-10"}
			}
			out = append(out, map[string]any{"tag": f, "protocol": "freedom", "settings": map[string]any{"fragment": frag}})
		}
	}
	return map[string]any{
		"log":       map[string]any{"loglevel": "warning", "access": "none"}, // без записи о каждом соединении
		"inbounds":  in,
		"outbounds": out,
		"routing":   map[string]any{"rules": rules},
	}
}

// Sync приводит запущенный Xray к нужному набору серверов (тег → сервер), которые sing-box не умеет.
// Если набор не изменился — Xray не перезапускается.
func (x *Xray) Sync(servers map[string]Server) map[string]int {
	if len(servers) == 0 || !x.Present() {
		x.Stop()
		return nil
	}
	b, _ := json.Marshal(servers)
	key := string(b)
	x.pmu.Lock()
	if x.cmd != nil && x.key == key {
		ports := x.ports
		x.pmu.Unlock()
		return ports
	}
	x.pmu.Unlock()
	x.Stop()
	good, _ := x.splitRejected(servers) // о ком уже знаем — не проверяем заново
	if len(good) == 0 {
		return nil
	}
	ports, err := x.run(good)
	if err != nil {
		if n := x.findRejected(good); n > 0 {
			var bad map[string]string
			good, bad = x.splitRejected(good)
			x.reportRejected(servers, bad)
			if len(good) == 0 {
				return nil
			}
			ports, err = x.run(good)
		}
	}
	if err != nil {
		x.a.mon.Event("error", "Xray не запустился: "+firstLine(err.Error())+" — серверы, которым он нужен, пропущены", false)
		return nil
	}
	x.pmu.Lock()
	if x.cmd != nil {
		x.key, x.ports = key, ports
	}
	x.pmu.Unlock()
	return ports
}

func (x *Xray) reportRejected(servers map[string]Server, bad map[string]string) {
	tags := make([]string, 0, len(bad))
	for t := range bad {
		tags = append(tags, t)
	}
	sort.Strings(tags)
	for i, t := range tags {
		if i == 3 {
			x.a.mon.Event("warn", fmt.Sprintf("Xray не принимает ещё серверов: %d — причины в списке серверов", len(tags)-i), false)
			return
		}
		x.a.mon.Event("warn", fmt.Sprintf("Сервер «%s» пропущен: %s", servers[t].Name, bad[t]), false)
	}
}

// run пишет конфиг и запускает Xray с этими серверами.
func (x *Xray) run(servers map[string]Server) (map[string]int, error) {
	ports := map[string]int{}
	for t := range servers {
		p, err := freePort()
		if err != nil {
			return nil, err
		}
		ports[t] = p
	}
	cfgPath := filepath.Join(x.a.core.runDir(), "xray.json")
	cb, _ := json.MarshalIndent(xrayConfigFor(x.snapshot().Installed, servers, ports), "", "  ")
	if err := os.WriteFile(cfgPath, cb, 0o600); err != nil {
		return nil, err
	}
	if err := x.start(cfgPath, ports); err != nil {
		return nil, err
	}
	return ports, nil
}

func (x *Xray) start(cfgPath string, ports map[string]int) error {
	x.installMu.Lock()
	defer x.installMu.Unlock()
	cmd := exec.Command(x.exePath(), "run", "-c", cfgPath)
	cmd.Dir = x.dir()
	hideWindow(cmd)
	pr, pw := io.Pipe()
	cmd.Stdout, cmd.Stderr = pw, pw
	if err := cmd.Start(); err != nil {
		pw.Close()
		return err
	}
	attachToJob(cmd.Process)
	go func() {
		sc := bufio.NewScanner(pr)
		for sc.Scan() {
			x.a.core.logs.Add("[xray] " + sc.Text())
		}
	}()
	done := make(chan struct{})
	go func() {
		werr := cmd.Wait()
		pw.Close()
		x.pmu.Lock()
		// Упал уже работавший Xray (входы были открыты), а не при запуске и не по Stop.
		crashed := x.cmd == cmd && !x.stopping && x.key != ""
		if x.cmd == cmd {
			x.cmd, x.key, x.ports = nil, "", nil
		}
		x.pmu.Unlock()
		close(done)
		if crashed {
			x.onCrash(werr)
		}
	}()
	x.pmu.Lock()
	x.cmd, x.done, x.stopping = cmd, done, false
	x.pmu.Unlock()
	// ждём, пока Xray откроет входы
	var any int
	for _, p := range ports {
		any = p
		break
	}
	for i := 0; i < 40; i++ {
		select {
		case <-done:
			return errors.New("Xray сразу завершился:\n" + x.a.core.logs.Tail(6))
		default:
		}
		if c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", any), 200*time.Millisecond); err == nil {
			c.Close()
			return nil
		}
		time.Sleep(100 * time.Millisecond)
	}
	return errors.New("Xray не открыл входы за 4 секунды")
}

// onCrash: Xray закрылся сам — серверы, которые идут через него, перестали работать. Входы Xray получают
// новые порты, поэтому поднимаем его вместе с ядром.
func (x *Xray) onCrash(werr error) {
	msg := "Xray неожиданно закрылся"
	if werr != nil {
		msg += ": " + werr.Error()
	}
	if !x.a.core.Running() {
		return
	}
	if !x.revives.allow(3, 10*time.Minute) {
		x.a.mon.Event("error", msg+". Он падает раз за разом — серверы, которые идут через Xray, не работают до переподключения. Подробности — в журнале", true)
		return
	}
	x.a.mon.Event("warn", msg+" — запускаю снова", false)
	time.Sleep(2 * time.Second)
	x.a.restartCore()
}

func (x *Xray) Stop() {
	x.pmu.Lock()
	cmd, done := x.cmd, x.done
	if cmd != nil {
		x.stopping = true
	}
	x.pmu.Unlock()
	if cmd == nil {
		return
	}
	_ = cmd.Process.Kill()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
	}
}

func (x *Xray) Running() bool {
	x.pmu.Lock()
	defer x.pmu.Unlock()
	return x.cmd != nil
}

type XrayView struct {
	AddonState
	Running bool `json:"running"`
	Servers int  `json:"servers"`
}

func (x *Xray) View() XrayView {
	v := XrayView{AddonState: x.snapshot()}
	x.pmu.Lock()
	v.Running, v.Servers = x.cmd != nil, len(x.ports)
	x.pmu.Unlock()
	return v
}
