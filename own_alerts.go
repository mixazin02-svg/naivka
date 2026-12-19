package main

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Ранние предупреждения о своём сервере — до того, как он перестанет работать:
// UDP (QUIC) у Hysteria2 и TUIC, срок сертификата TLS, срок аренды (дату вводит человек)
// и заполненный диск (из отчёта VPS). Каждое предупреждение показывается один раз на порог.

const (
	ownUDPEvery  = 30 * time.Minute
	ownCertEvery = 12 * time.Hour
	ownCertWarn  = 14 * 24 * time.Hour
	ownDiskFree  = 1 << 30 // меньше 1 ГиБ свободно — предупредить
)

// ownUDP — ответ сервера Hysteria2/TUIC по QUIC: OK — ответил, Fails — неудач подряд.
type ownUDP struct {
	OK    bool  `json:"ok"`
	Fails int   `json:"fails"`
	At    int64 `json:"at"`
}

type ownDisk struct {
	Free  int64 `json:"free"`
	Total int64 `json:"total"`
	At    int64 `json:"at"`
}

func cloneMap[K comparable, V any](m map[K]V) map[K]V {
	if m == nil {
		return nil
	}
	out := make(map[K]V, len(m))
	for k, v := range m {
		out[k] = v
	}
	return out
}

// quicTargets — серверы этого VPS, чей QUIC можно проверить без ключей: Hysteria2 без маскировки
// salamander (её пакеты без пароля не разобрать) и TUIC.
func quicTargets(o OwnHost, servers []Server) []Server {
	var out []Server
	for _, sv := range servers {
		if sameHost(sv.Host, o.Host) && ((sv.Type == "hysteria2" && sv.Obfs == "") || sv.Type == "tuic") {
			out = append(out, sv)
		}
	}
	return out
}

// certTargets — серверы этого VPS с собственным сертификатом TLS поверх TCP
// (у Reality сертификат чужого сайта — его срок не про этот сервер).
func certTargets(o OwnHost, servers []Server) []Server {
	var out []Server
	for _, sv := range servers {
		if !sameHost(sv.Host, o.Host) {
			continue
		}
		switch {
		case sv.Type == "naive" && !sv.QUIC, sv.Type == "trojan", sv.Type == "anytls",
			(sv.Type == "vless" || sv.Type == "vmess") && sv.Security == "tls":
			out = append(out, sv)
		}
	}
	return out
}

// alerts — проверки раннего предупреждения для одного сервера после основной проверки (state — её итог).
func (w *OwnWatch) alerts(o OwnHost, servers []Server, state int8) {
	now := w.now()
	w.mu.Lock()
	h := w.hosts[o.ID]
	if h == nil {
		w.mu.Unlock()
		return
	}
	udpDue := now.Unix()-h.UDPAt >= int64(ownUDPEvery/time.Second)
	certDue := now.Unix()-h.CertsAt >= int64(ownCertEvery/time.Second)
	w.mu.Unlock()

	w.paidAlert(o, now)
	if state != 1 {
		return // сервер целиком не отвечает или нет интернета — об этом уже есть своё уведомление
	}
	if q := quicTargets(o, servers); udpDue && len(q) > 0 {
		res := map[string]bool{}
		for _, sv := range q {
			res[sv.ID] = w.quic(net.JoinHostPort(sv.Host, strconv.Itoa(sv.Port))) == nil
		}
		w.recordUDP(o, q, res, now)
	}
	if c := certTargets(o, servers); certDue && len(c) > 0 {
		res := map[string]int64{}
		for _, sv := range c {
			if t, err := w.cert(sv); err == nil {
				res[sv.ID] = t.Unix()
			}
		}
		w.recordCerts(o, c, res, now)
	}
}

// alertOnce — показать предупреждение, если с этим ключом его ещё не было.
func (w *OwnWatch) alertOnce(o OwnHost, key, kind, msg string) {
	w.mu.Lock()
	h := w.hosts[o.ID]
	if h == nil {
		h = &ownHostWatch{Since: w.now().Unix()}
		w.hosts[o.ID] = h
	}
	if h.Alerted == nil {
		h.Alerted = map[string]int64{}
	}
	_, done := h.Alerted[key]
	if !done {
		h.Alerted[key] = w.now().Unix()
		// старые отметки не копятся: через 60 дней порог можно показать снова
		for k, t := range h.Alerted {
			if w.now().Unix()-t > 60*86400 {
				delete(h.Alerted, k)
			}
		}
	}
	w.mu.Unlock()
	if !done && w.a != nil && w.a.mon != nil {
		w.a.mon.Event(kind, msg, true)
	}
}

func (w *OwnWatch) recordUDP(o OwnHost, list []Server, ok map[string]bool, now time.Time) {
	var lost []string
	w.mu.Lock()
	h := w.hosts[o.ID]
	if h.UDP == nil {
		h.UDP = map[string]*ownUDP{}
	}
	keep := map[string]bool{}
	for _, sv := range list {
		keep[sv.ID] = true
		u := h.UDP[sv.ID]
		if u == nil {
			u = &ownUDP{OK: true}
			h.UDP[sv.ID] = u
		}
		u.At = now.Unix()
		if ok[sv.ID] {
			u.OK, u.Fails = true, 0
			continue
		}
		u.Fails++
		if u.Fails == 2 { // две проверки подряд (час) — не случайная потеря пакета
			u.OK = false
			lost = append(lost, protoTitle(sv))
		}
	}
	for id := range h.UDP {
		if !keep[id] {
			delete(h.UDP, id)
		}
	}
	h.UDPAt = now.Unix()
	w.mu.Unlock()
	if len(lost) > 0 {
		w.alertOnce(o, "udp-"+now.Format("2006-01-02"), "warn", fmt.Sprintf(
			"Свой сервер «%s» отвечает, но %s не отвечает по UDP — провайдер мог начать резать UDP или служба на сервере остановилась. Пока подключайтесь через Reality",
			ownName(o), strings.Join(uniq(lost), " и ")))
	}
}

func uniq(list []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, s := range list {
		if !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

func (w *OwnWatch) recordCerts(o OwnHost, list []Server, res map[string]int64, now time.Time) {
	w.mu.Lock()
	h := w.hosts[o.ID]
	h.Certs, h.CertsAt = res, now.Unix()
	w.mu.Unlock()
	for _, sv := range list {
		t, ok := res[sv.ID]
		if !ok {
			continue
		}
		left := time.Unix(t, 0).Sub(now)
		if left > ownCertWarn {
			continue
		}
		date := time.Unix(t, 0).Format("02.01.2006")
		if left <= 0 {
			w.alertOnce(o, "cert-expired-"+sv.ID+"-"+date, "error", fmt.Sprintf(
				"Сертификат протокола «%s» на своём сервере «%s» истёк %s — клиенты не подключатся. Переустановите протокол в «Свой сервер»",
				sv.Name, ownName(o), date))
			continue
		}
		step := "14"
		if left <= 3*24*time.Hour {
			step = "3"
		}
		w.alertOnce(o, "cert-"+step+"-"+sv.ID+"-"+date, "warn", fmt.Sprintf(
			"Сертификат протокола «%s» на своём сервере «%s» истекает %s (через %s). Обычно он продлевается сам; если дата не сдвинется — переустановите протокол",
			sv.Name, ownName(o), date, daysWord(int(left.Hours()/24))))
	}
}

// paidAlert — срок аренды VPS, который человек ввёл сам: за 7, 3 и 1 день и в день окончания.
func (w *OwnWatch) paidAlert(o OwnHost, now time.Time) {
	end, err := time.ParseInLocation("2006-01-02", o.PaidUntil, time.Local)
	if o.PaidUntil == "" || err != nil {
		return
	}
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.Local)
	days := int(end.Sub(today).Hours() / 24)
	date := end.Format("02.01.2006")
	switch {
	case days < 0:
		w.alertOnce(o, "paid-over-"+o.PaidUntil, "error", fmt.Sprintf("Оплата своего сервера «%s» закончилась %s. Если вы продлили аренду — обновите дату в «Свой сервер»", ownName(o), date))
	case days == 0:
		w.alertOnce(o, "paid-0-"+o.PaidUntil, "warn", fmt.Sprintf("Оплата своего сервера «%s» заканчивается сегодня — продлите аренду у хостера, иначе сервер отключат", ownName(o)))
	case days <= 7:
		step := "7"
		if days <= 1 {
			step = "1"
		} else if days <= 3 {
			step = "3"
		}
		w.alertOnce(o, "paid-"+step+"-"+o.PaidUntil, "warn", fmt.Sprintf("Оплата своего сервера «%s» заканчивается %s (через %s) — продлите аренду у хостера", ownName(o), date, daysWord(days)))
	}
}

func daysWord(n int) string {
	if n < 1 {
		return "меньше дня"
	}
	m := n % 100
	switch d := n % 10; {
	case m > 10 && m < 20:
		return strconv.Itoa(n) + " дней"
	case d == 1:
		return strconv.Itoa(n) + " день"
	case d > 1 && d < 5:
		return strconv.Itoa(n) + " дня"
	}
	return strconv.Itoa(n) + " дней"
}

// noteReport — из отчёта VPS (SSH) запоминается место на диске; мало места — предупреждение.
func (w *OwnWatch) noteReport(o OwnHost, metrics map[string]float64) {
	total, used := metrics["disk_total"], metrics["disk_used"]
	if total <= 0 {
		return
	}
	d := &ownDisk{Free: int64(total - used), Total: int64(total), At: w.now().Unix()}
	w.mu.Lock()
	h := w.hosts[o.ID]
	if h == nil {
		h = &ownHostWatch{Since: w.now().Unix()}
		w.hosts[o.ID] = h
	}
	h.Disk = d
	w.mu.Unlock()
	if d.Free < ownDiskFree || float64(d.Free) < 0.05*total {
		w.alertOnce(o, "disk-"+w.now().Format("2006-01-02"), "warn", fmt.Sprintf(
			"На своём сервере «%s» почти закончилось место: свободно %s из %s. Когда диск заполнится, протоколы и журналы перестанут работать — очистите журналы или увеличьте диск",
			ownName(o), gibText(d.Free), gibText(d.Total)))
	}
}

func gibText(b int64) string {
	g := float64(b) / (1 << 30)
	if g < 10 {
		return strings.Replace(strconv.FormatFloat(g, 'f', 1, 64), ".", ",", 1) + " ГиБ"
	}
	return strconv.FormatFloat(g, 'f', 0, 64) + " ГиБ"
}

// certExpiry — срок сертификата сервера: рукопожатие TLS без проверки доверия, только чтобы
// увидеть дату (и истёкший, и самоподписанный сертификат читаются).
func (w *OwnWatch) certExpiry(sv Server) (time.Time, error) {
	ctx, cancel := context.WithTimeout(context.Background(), ownDialTimeout+4*time.Second)
	defer cancel()
	raw, err := w.dialConn(ctx, net.JoinHostPort(sv.Host, strconv.Itoa(sv.Port)))
	if err != nil {
		return time.Time{}, err
	}
	defer raw.Close()
	_ = raw.SetDeadline(time.Now().Add(ownDialTimeout))
	name := tlsServerName(sv)
	if sv.Type == "naive" && sv.SNI == "" {
		name = sv.Host
	}
	c := tls.Client(raw, &tls.Config{ServerName: name, InsecureSkipVerify: true, NextProtos: []string{"h2", "http/1.1"}}) //nolint:gosec // только чтение даты
	if err := c.HandshakeContext(ctx); err != nil {
		return time.Time{}, err
	}
	certs := c.ConnectionState().PeerCertificates
	if len(certs) == 0 {
		return time.Time{}, errors.New("нет сертификата")
	}
	return certs[0].NotAfter, nil
}

// quicVN — пакет QUIC с версией, которую не знает ни один сервер: настоящий сервер QUIC (quic-go
// в Hysteria2 и TUIC) отвечает списком своих версий. Так проверяется, что UDP доходит до службы, без
// ключей и рукопожатия.
func quicVN() []byte {
	p := make([]byte, 1200)
	p[0] = 0xc0
	binary.BigEndian.PutUint32(p[1:5], 0x1a2a3a4a)
	p[5] = 8
	_, _ = rand.Read(p[6:14])
	p[14] = 8
	_, _ = rand.Read(p[15:23])
	return p
}

func isVersionNegotiation(b []byte) bool {
	return len(b) >= 7 && b[0]&0x80 != 0 && binary.BigEndian.Uint32(b[1:5]) == 0
}

// quicProbe отправляет пакет и ждёт согласования версий; две попытки на случай потери пакета.
func (w *OwnWatch) quicProbe(addr string) error {
	ctx, cancel := context.WithTimeout(context.Background(), ownDialTimeout)
	defer cancel()
	var last error
	for i := 0; i < 2; i++ {
		resp, err := w.udpExchange(ctx, addr, quicVN(), 2500*time.Millisecond)
		if err == nil && isVersionNegotiation(resp) {
			return nil
		}
		if err == nil {
			err = errors.New("ответ не QUIC")
		}
		last = err
	}
	return last
}

// udpExchange — один датаграммный обмен: напрямую или, когда ядро запущено, через его вход
// «напрямую» (SOCKS5 UDP ASSOCIATE), чтобы проверка не ушла в VPN.
func (w *OwnWatch) udpExchange(ctx context.Context, addr string, payload []byte, wait time.Duration) ([]byte, error) {
	if port := w.directPort(); port > 0 {
		return socks5UDP(ctx, net.JoinHostPort("127.0.0.1", strconv.Itoa(port)), addr, payload, wait)
	}
	c, err := (&net.Dialer{}).DialContext(ctx, "udp", addr)
	if err != nil {
		return nil, err
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(wait))
	if _, err := c.Write(payload); err != nil {
		return nil, err
	}
	buf := make([]byte, 2048)
	n, err := c.Read(buf)
	return buf[:n], err
}

func socks5UDP(ctx context.Context, proxy, addr string, payload []byte, wait time.Duration) ([]byte, error) {
	host, portS, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	port, _ := strconv.Atoi(portS)
	ctl, err := (&net.Dialer{Timeout: ownDialTimeout}).DialContext(ctx, "tcp", proxy)
	if err != nil {
		return nil, err
	}
	defer ctl.Close()
	_ = ctl.SetDeadline(time.Now().Add(ownDialTimeout))
	if _, err := ctl.Write([]byte{5, 1, 0}); err != nil {
		return nil, err
	}
	var hello [2]byte
	if _, err := io.ReadFull(ctl, hello[:]); err != nil || hello[0] != 5 || hello[1] != 0 {
		return nil, errors.New("socks5: нет приветствия")
	}
	if _, err := ctl.Write([]byte{5, 3, 0, 1, 0, 0, 0, 0, 0, 0}); err != nil {
		return nil, err
	}
	rep := make([]byte, 4)
	if _, err := io.ReadFull(ctl, rep); err != nil || rep[1] != 0 {
		return nil, errors.New("socks5: UDP не разрешён")
	}
	var bind net.IP
	switch rep[3] {
	case 1:
		b := make([]byte, 4)
		if _, err := io.ReadFull(ctl, b); err != nil {
			return nil, err
		}
		bind = b
	case 4:
		b := make([]byte, 16)
		if _, err := io.ReadFull(ctl, b); err != nil {
			return nil, err
		}
		bind = b
	default:
		return nil, errors.New("socks5: неизвестный адрес")
	}
	var bp [2]byte
	if _, err := io.ReadFull(ctl, bp[:]); err != nil {
		return nil, err
	}
	if bind.IsUnspecified() {
		bind = net.IPv4(127, 0, 0, 1)
	}
	relay := &net.UDPAddr{IP: bind, Port: int(binary.BigEndian.Uint16(bp[:]))}
	uc, err := net.DialUDP("udp", nil, relay)
	if err != nil {
		return nil, err
	}
	defer uc.Close()
	pkt := []byte{0, 0, 0}
	if ip := net.ParseIP(host); ip != nil && ip.To4() != nil {
		pkt = append(append(pkt, 1), ip.To4()...)
	} else if ip != nil {
		pkt = append(append(pkt, 4), ip.To16()...)
	} else {
		pkt = append(append(pkt, 3, byte(len(host))), host...)
	}
	pkt = binary.BigEndian.AppendUint16(pkt, uint16(port))
	_ = uc.SetDeadline(time.Now().Add(wait))
	if _, err := uc.Write(append(pkt, payload...)); err != nil {
		return nil, err
	}
	buf := make([]byte, 2048)
	n, err := uc.Read(buf)
	if err != nil {
		return nil, err
	}
	b := buf[:n]
	if len(b) < 4 {
		return nil, errors.New("socks5: короткий ответ")
	}
	skip := 4
	switch b[3] {
	case 1:
		skip += 4
	case 4:
		skip += 16
	case 3:
		if len(b) < 5 {
			return nil, errors.New("socks5: короткий ответ")
		}
		skip += 1 + int(b[4])
	}
	skip += 2
	if len(b) < skip {
		return nil, errors.New("socks5: короткий ответ")
	}
	return b[skip:], nil
}

// apiOwnPaid — дата, до которой оплачен VPS ("" — не следить).
func (a *App) apiOwnPaid(r *http.Request) (any, error) {
	var req struct {
		Host string `json:"host"`
		Date string `json:"date"`
	}
	if err := decode(r, &req); err != nil {
		return nil, err
	}
	req.Date = strings.TrimSpace(req.Date)
	if req.Date != "" {
		if _, err := time.Parse("2006-01-02", req.Date); err != nil {
			return nil, errors.New("Дата должна быть в виде ГГГГ-ММ-ДД")
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	ns := a.settings.clone()
	found := false
	for i := range ns.OwnHosts {
		if ns.OwnHosts[i].ID == req.Host {
			ns.OwnHosts[i].PaidUntil, found = req.Date, true
		}
	}
	if !found {
		return nil, errors.New("Сервер не найден")
	}
	if err := SaveSettings(a.dir, ns); err != nil {
		return nil, err
	}
	a.settings = ns
	a.own.Check()
	return map[string]any{"settings": ns}, nil
}
