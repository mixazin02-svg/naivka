package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Фоновое наблюдение за своими серверами (VPS, на которые Naivka ставила протоколы): раз в несколько
// минут — открывается ли хоть один TCP-порт сервера (протоколы или SSH). Без SSH-входа и паролей.
// Сбой подтверждается повторной проверкой через минуту и только если сам интернет есть, —
// тогда уведомление. История за сутки — для полоски доступности в «Свой сервер».

const (
	ownWatchEvery   = 5 * time.Minute
	ownWatchRecheck = time.Minute
	ownWatchKeep    = 24 * time.Hour
	ownDialTimeout  = 6 * time.Second
)

// ownSample — результат одной проверки: 1 — отвечает, 0 — не отвечает, -1 — нет интернета (не в счёт).
type ownSample struct {
	T int64 `json:"t"`
	S int8  `json:"s"`
}

type ownHostWatch struct {
	Samples []ownSample `json:"samples"`
	Down    bool        `json:"down"`  // сбой подтверждён (уведомление отправлено)
	Since   int64       `json:"since"` // с какого момента в нынешнем состоянии
	fails   int

	// Ранние предупреждения (own_alerts.go).
	UDP     map[string]*ownUDP `json:"udp,omitempty"`     // id сервера Hysteria2/TUIC → ответ по QUIC
	UDPAt   int64              `json:"udpAt,omitempty"`   // когда проверяли UDP
	Certs   map[string]int64   `json:"certs,omitempty"`   // id сервера → срок сертификата (unix)
	CertsAt int64              `json:"certsAt,omitempty"` // когда проверяли сертификаты
	Disk    *ownDisk           `json:"disk,omitempty"`    // из последнего отчёта VPS
	Alerted map[string]int64   `json:"alerted,omitempty"` // какие предупреждения уже показаны
}

type OwnWatch struct {
	a     *App
	mu    sync.Mutex
	hosts map[string]*ownHostWatch
	kick  chan struct{}
	now   func() time.Time
	// dial и internet подменяются в тестах.
	dial     func(ctx context.Context, addr string) error
	internet func(ctx context.Context) bool
	quic     func(addr string) error
	cert     func(sv Server) (time.Time, error)
}

func newOwnWatch(a *App) *OwnWatch {
	w := &OwnWatch{a: a, hosts: map[string]*ownHostWatch{}, kick: make(chan struct{}, 1), now: time.Now}
	w.dial = w.dialTCP
	w.internet = w.internetDirect
	w.quic = w.quicProbe
	w.cert = w.certExpiry
	if a != nil {
		if b, err := os.ReadFile(w.path()); err == nil {
			_ = json.Unmarshal(b, &w.hosts)
		}
		if w.hosts == nil {
			w.hosts = map[string]*ownHostWatch{}
		}
	}
	return w
}

func (w *OwnWatch) path() string { return filepath.Join(w.a.dir, "own-watch.json") }

// Check — проверить сейчас (кнопка в интерфейсе, добавленный сервер).
func (w *OwnWatch) Check() {
	select {
	case w.kick <- struct{}{}:
	default:
	}
}

func (w *OwnWatch) loop() {
	time.Sleep(20 * time.Second)
	for {
		wait := ownWatchEvery
		if w.round() {
			wait = ownWatchRecheck
		}
		select {
		case <-time.After(wait):
		case <-w.kick:
		}
	}
}

// ownTargets — адреса для проверки: TCP-порты протоколов на этом сервере и порт SSH.
func ownTargets(o OwnHost, servers []Server) []string {
	seen := map[string]bool{}
	var out []string
	add := func(port int) {
		if port < 1 || port > 65535 {
			return
		}
		addr := net.JoinHostPort(o.Host, strconv.Itoa(port))
		if !seen[addr] {
			seen[addr] = true
			out = append(out, addr)
		}
	}
	for _, sv := range servers {
		if !sameHost(sv.Host, o.Host) {
			continue
		}
		switch sv.Type {
		case "hysteria2", "tuic": // UDP — TCP-проверкой не увидеть
		case "naive":
			if !sv.QUIC {
				add(sv.Port)
			}
		default:
			add(sv.Port)
		}
	}
	ssh := o.SSHPort
	if ssh == 0 {
		ssh = 22
	}
	add(ssh)
	return out
}

func sameHost(a, b string) bool {
	return len(a) == len(b) && (a == b || equalFoldASCII(a, b))
}

func equalFoldASCII(a, b string) bool {
	for i := 0; i < len(a); i++ {
		x, y := a[i], b[i]
		if 'A' <= x && x <= 'Z' {
			x += 'a' - 'A'
		}
		if 'A' <= y && y <= 'Z' {
			y += 'a' - 'A'
		}
		if x != y {
			return false
		}
	}
	return true
}

// round — одна проверка всех своих серверов. true — есть неподтверждённый сбой, нужна перепроверка.
func (w *OwnWatch) round() bool {
	s := w.a.settingsCopy()
	recheck := false
	alive := map[string]bool{}
	for _, o := range s.OwnHosts {
		alive[o.ID] = true
		state := w.probe(o, ownTargets(o, s.Servers))
		if w.record(o, state) {
			recheck = true
		}
		w.alerts(o, s.Servers, state)
	}
	w.mu.Lock()
	for id := range w.hosts {
		if !alive[id] {
			delete(w.hosts, id) // сервер удалён из «Свой сервер»
		}
	}
	b, _ := json.Marshal(w.hosts)
	w.mu.Unlock()
	_ = os.WriteFile(w.path(), b, 0o600)
	return recheck
}

// probe: 1 — ответил хоть один порт; 0 — ни один, а интернет есть; -1 — нет интернета.
func (w *OwnWatch) probe(o OwnHost, targets []string) int8 {
	ctx, cancel := context.WithTimeout(context.Background(), ownDialTimeout+2*time.Second)
	defer cancel()
	ok := make(chan bool, len(targets))
	for _, t := range targets {
		go func(t string) { ok <- w.dial(ctx, t) == nil }(t)
	}
	for range targets {
		if <-ok {
			return 1
		}
	}
	if !networkUp() || !w.internet(ctx) {
		return -1
	}
	return 0
}

// record сохраняет результат и решает об уведомлении. true — сбой ещё не подтверждён.
func (w *OwnWatch) record(o OwnHost, state int8) bool {
	now := w.now()
	w.mu.Lock()
	h := w.hosts[o.ID]
	if h == nil {
		h = &ownHostWatch{Since: now.Unix()}
		w.hosts[o.ID] = h
	}
	h.Samples = append(h.Samples, ownSample{T: now.Unix(), S: state})
	cut := now.Add(-ownWatchKeep).Unix()
	i := 0
	for i < len(h.Samples) && h.Samples[i].T < cut {
		i++
	}
	h.Samples = append([]ownSample(nil), h.Samples[i:]...)
	var msg, kind string
	pending := false
	switch state {
	case 1:
		if h.Down {
			msg, kind = fmt.Sprintf("Свой сервер «%s» снова отвечает (не отвечал %s)", ownName(o), shortDur(now.Sub(time.Unix(h.Since, 0)))), "info"
			h.Since = now.Unix()
		} else if h.fails > 0 {
			h.Since = now.Unix()
		}
		h.Down, h.fails = false, 0
	case 0:
		h.fails++
		if !h.Down && h.fails >= 2 {
			h.Down = true
			h.Since = now.Add(-ownWatchRecheck).Unix()
			msg, kind = fmt.Sprintf("Свой сервер «%s» не отвечает: не открывается ни один порт. Проверьте VPS в панели хостера", ownName(o)), "error"
		}
		pending = !h.Down
	}
	w.mu.Unlock()
	if msg != "" && w.a.mon != nil {
		w.a.mon.Event(kind, msg, true)
	}
	return pending
}

func ownName(o OwnHost) string {
	if o.Name != "" {
		return o.Name
	}
	return o.Host
}

func shortDur(d time.Duration) string {
	m := int(d.Round(time.Minute) / time.Minute)
	switch {
	case m < 1:
		return "меньше минуты"
	case m < 60:
		return strconv.Itoa(m) + " мин"
	case m < 48*60:
		return fmt.Sprintf("%d ч %d мин", m/60, m%60)
	}
	return strconv.Itoa(m/1440) + " д"
}

// ownWatchView — то, что видит интерфейс.
type ownWatchView struct {
	Samples []ownSample        `json:"samples"`
	Down    bool               `json:"down"`
	Since   int64              `json:"since"`
	Uptime  float64            `json:"uptime"` // доля ответов за сутки, 0–100; -1 — не было проверок
	UDP     map[string]*ownUDP `json:"udp,omitempty"`
	Certs   map[string]int64   `json:"certs,omitempty"`
	Disk    *ownDisk           `json:"disk,omitempty"`
}

func (w *OwnWatch) View() map[string]ownWatchView {
	w.mu.Lock()
	defer w.mu.Unlock()
	out := map[string]ownWatchView{}
	for id, h := range w.hosts {
		v := ownWatchView{Samples: append([]ownSample{}, h.Samples...), Down: h.Down, Since: h.Since, Uptime: -1,
			Certs: cloneMap(h.Certs), Disk: h.Disk}
		if len(h.UDP) > 0 {
			v.UDP = map[string]*ownUDP{}
			for k, u := range h.UDP {
				c := *u
				v.UDP[k] = &c
			}
		}
		up, all := 0, 0
		for _, s := range h.Samples {
			if s.S >= 0 {
				all++
				if s.S == 1 {
					up++
				}
			}
		}
		if all > 0 {
			v.Uptime = float64(int(1000*float64(up)/float64(all))) / 10
		}
		out[id] = v
	}
	return out
}

// dialTCP — открыть TCP-соединение напрямую. Когда ядро запущено, — через его служебный вход
// «напрямую» (SOCKS5): иначе в режиме TUN проверка ушла бы через VPN и сервер «отвечал» бы через
// самого себя.
func (w *OwnWatch) dialTCP(ctx context.Context, addr string) error {
	c, err := w.dialConn(ctx, addr)
	if err == nil {
		c.Close()
	}
	return err
}

// dialConn — соединение с addr тем же прямым путём, что и dialTCP (для проверки сертификата).
func (w *OwnWatch) dialConn(ctx context.Context, addr string) (net.Conn, error) {
	d := net.Dialer{Timeout: ownDialTimeout}
	if port := w.directPort(); port > 0 {
		c, err := d.DialContext(ctx, "tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
		if err != nil {
			return nil, err
		}
		_ = c.SetDeadline(time.Now().Add(ownDialTimeout))
		seen := w.a.core.logs.last()
		if err := socks5Connect(c, addr); err != nil {
			c.Close()
			if errors.Is(err, errSocksFailed) && coreRefused(w.a.core.logs, seen, addr, 500*time.Millisecond) {
				return nil, errRefused
			}
			return nil, err
		}
		_ = c.SetDeadline(time.Time{})
		return c, nil
	}
	return d.DialContext(ctx, "tcp", addr)
}

// coreRefused — отказал ли сервер в соединении. В Windows ядро отвечает на отказ общим кодом ошибки:
// syscall.ECONNREFUSED в Go там не равен настоящему коду 10061. Настоящая причина есть только в журнале
// ядра, и попадает она туда сразу после ответа, поэтому строку немного ждём.
func coreRefused(logs *LogRing, after int64, addr string, wait time.Duration) bool {
	for end := time.Now().Add(wait); ; time.Sleep(20 * time.Millisecond) {
		for _, l := range logs.After(after) {
			if strings.Contains(l.Text, "open connection to "+addr+" ") {
				return refusedText(l.Text)
			}
		}
		if time.Now().After(end) {
			return false
		}
	}
}

// directPort — служебный вход ядра «напрямую» (0 — ядро не запущено).
func (w *OwnWatch) directPort() int {
	if w.a != nil && w.a.core != nil {
		port, _ := w.a.core.ProbePorts()
		return port
	}
	return 0
}

// internetDirect — открывается ли что-то известное (Cloudflare или Яндекс) тем же путём.
func (w *OwnWatch) internetDirect(ctx context.Context) bool {
	ok := make(chan bool, 2)
	for _, t := range []string{"1.1.1.1:443", "77.88.55.242:443"} {
		go func(t string) { ok <- w.dial(ctx, t) == nil }(t)
	}
	return <-ok || <-ok
}

var (
	errRefused     = errors.New("socks5: connection refused")
	errSocksFailed = errors.New("socks5: код 1")
)

// socks5Connect — CONNECT без авторизации; sing-box отвечает только после того, как сам дозвонился.
func socks5Connect(c net.Conn, addr string) error {
	host, portS, err := net.SplitHostPort(addr)
	if err != nil {
		return err
	}
	port, _ := strconv.Atoi(portS)
	if _, err := c.Write([]byte{5, 1, 0}); err != nil {
		return err
	}
	var hello [2]byte
	if _, err := io.ReadFull(c, hello[:]); err != nil || hello[0] != 5 || hello[1] != 0 {
		return errors.New("socks5: нет приветствия")
	}
	req := []byte{5, 1, 0}
	if ip := net.ParseIP(host); ip != nil && ip.To4() != nil {
		req = append(append(req, 1), ip.To4()...)
	} else if ip != nil {
		req = append(append(req, 4), ip.To16()...)
	} else {
		if len(host) > 255 {
			return errors.New("socks5: длинное имя")
		}
		req = append(append(req, 3, byte(len(host))), host...)
	}
	req = binary.BigEndian.AppendUint16(req, uint16(port))
	if _, err := c.Write(req); err != nil {
		return err
	}
	var rep [4]byte
	if _, err := io.ReadFull(c, rep[:]); err != nil {
		return err
	}
	if rep[1] != 0 {
		if rep[1] == 5 {
			return errRefused
		}
		if rep[1] == 1 {
			return errSocksFailed
		}
		return fmt.Errorf("socks5: код %d", rep[1])
	}
	// Адрес в конце ответа тоже дочитываем: иначе он попал бы в начало данных самого соединения.
	n := 4 + 2
	switch rep[3] {
	case 3:
		var l [1]byte
		if _, err := io.ReadFull(c, l[:]); err != nil {
			return err
		}
		n = int(l[0]) + 2
	case 4:
		n = 16 + 2
	}
	_, err = io.ReadFull(c, make([]byte, n))
	return err
}
