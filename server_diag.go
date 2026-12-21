package main

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

// Почему сервер не работает на этом компьютере. Проверка идёт по шагам, как само подключение: запрос
// через сервер → адрес и порт → начало шифрования. На каком шаге оборвалось, там и причина. Ничего
// не меняет и ключей никуда не отправляет.

type diagStep struct {
	Name string `json:"name"`
	OK   bool   `json:"ok"`
	Text string `json:"text"`
}

type diagResult struct {
	ID      string     `json:"id"`
	Verdict string     `json:"verdict"`
	OK      bool       `json:"ok"`
	Title   string     `json:"title"`
	Advice  string     `json:"advice"`
	Steps   []diagStep `json:"steps"`
	// Action — что может сделать кнопка: nozapret — повторить проверку без zapret, fragment — включить
	// маскировку начала соединения.
	Action string `json:"action,omitempty"`
}

// serverDiag — проверки, из которых складывается вывод (в тестах — подставные).
type serverDiag struct {
	dial     func(ctx context.Context, addr string) (net.Conn, error)
	quic     func(addr string) error
	lookup   func(host string) error
	internet func() bool
	request  func() (ms int, err error) // запрос через сервер; nil — VPN выключен
	clock    func() (time.Duration, bool)
	unusable string // почему сервер вообще не попадает в конфиг
	zapret   bool   // работает ли zapret
	own      bool   // свой сервер, поставленный Naivka
	timeout  time.Duration
}

const (
	stepRequest = "Запрос через сервер"
	stepPort    = "Адрес и порт"
	stepTLS     = "Начало шифрования"
)

func (d *serverDiag) run(sv Server) diagResult {
	r := diagResult{ID: sv.ID, Steps: []diagStep{}}
	step := func(name string, ok bool, text string) { r.Steps = append(r.Steps, diagStep{name, ok, text}) }
	end := func(verdict, title, advice string) diagResult {
		r.Verdict, r.Title, r.Advice = verdict, title, advice
		return r
	}
	owner := "Напишите тому, кто дал вам ссылку."
	if d.own {
		owner = "Перезагрузите сервер в панели хостера, а если не поможет — запустите установку из раздела «Свой сервер» ещё раз: ключи сохранятся."
	}

	if d.unusable != "" {
		return end("settings", "Сервер не подходит", capitalize(d.unusable)+".")
	}
	if d.request != nil {
		ms, err := d.request()
		if err == nil {
			step(stepRequest, true, fmt.Sprintf("%d мс", ms))
			r.OK = true
			return end("ok", "Сервер работает", "Запрос через него прошёл. Если не открывается отдельный сайт — дело в самом сайте или в правилах.")
		}
		step(stepRequest, false, humanErr(err))
	}

	addr := net.JoinHostPort(sv.Host, strconv.Itoa(sv.Port))
	if serverUDPOnly(sv) {
		return d.runUDP(sv, addr, owner, step, end)
	}

	start := time.Now()
	conn, err := d.open(addr)
	if err != nil {
		step(stepPort, false, humanErr(err))
		if !d.internet() {
			return end("offline", "Нет интернета", "Без VPN сейчас тоже ничего не открывается. Проверьте Wi-Fi, кабель или роутер.")
		}
		if net.ParseIP(sv.Host) == nil && d.lookup(sv.Host) != nil {
			return end("dns", "Адрес сервера не находится", "У домена «"+sv.Host+"» нет адреса, или его скрывает провайдер. "+owner)
		}
		if refused(err) {
			return end("closed", fmt.Sprintf("Порт %d закрыт", sv.Port), "Сам сервер включён, но программа VPN на нём не работает. "+owner)
		}
		if d.hostAlive(sv) {
			advice := "Сервер на связи, но этот порт не пускает: его режет провайдер или закрыл брандмауэр сервера. Проверьте с телефона через мобильный интернет: там работает — значит, режет провайдер."
			if d.own && sv.Port != 443 {
				advice += " Помогает порт 443: запустите установку из раздела «Свой сервер» ещё раз, Reality переедет на него."
			}
			return end("port", fmt.Sprintf("Порт %d не отвечает", sv.Port), advice)
		}
		return end("dead", "Сервер не отвечает", "Он выключен, или провайдер заблокировал его адрес. Проверьте с телефона через мобильный интернет. "+owner)
	}
	conn.Close()
	step(stepPort, true, fmt.Sprintf("отвечает, %d мс", time.Since(start).Milliseconds()))

	if serverSpeaksTLS(sv) {
		sni := tlsServerName(sv)
		if err := d.hello(addr, sni, false); err != nil {
			step(stepTLS, false, humanErr(err))
			if d.zapret {
				r.Action = "nozapret"
				return end("zapret?", "Соединение обрывается в самом начале", "Так бывает, когда его обрывает провайдер или в него вмешивается zapret. Проверьте без zapret: Naivka остановит его на несколько секунд и включит обратно.")
			}
			if sv.Fragment != "full" && fragmentSupported(sv) && d.hello(addr, sni, true) == nil {
				r.Action = "fragment"
				return end("fragment", "Провайдер обрывает соединение", "С маскировкой начала соединения оно проходит — включите её для этого сервера.")
			}
			if d.hello(addr, neutralSNI, false) == nil {
				advice := "Провайдер не пропускает соединения с именем «" + sni + "». Поменяйте сайт маскировки (SNI) на сервере и в ссылке. "
				return end("sni", "Провайдер блокирует имя сайта маскировки", advice+owner)
			}
			return end("tls", "Порт открыт, но соединение обрывается", "Его обрывает провайдер, или на сервере сломалась программа VPN. Проверьте с телефона через мобильный интернет: там работает — значит, режет провайдер.")
		}
		step(stepTLS, true, "проходит")
	}

	if d.request == nil {
		r.OK = true
		return end("reachable", "Сервер на связи", "Ключи проверяются только при подключении: включите VPN и проверьте ещё раз.")
	}
	if off, ok := d.clock(); ok && (off > clockLimit || off < -clockLimit) {
		return end("clock", "На компьютере неверное время", fmt.Sprintf("Часы расходятся с настоящим временем на %s. Серверы такое не пускают: включите в Windows «Устанавливать время автоматически».", humanDur(off)))
	}
	return end("keys", "Сервер на связи, но не пускает", "Скорее всего, устарела ссылка: ключ или пароль на сервере поменяли. Возьмите ссылку заново. Если на телефоне эта же ссылка работает — попробуйте выключить антивирус с проверкой HTTPS.")
}

func (d *serverDiag) runUDP(sv Server, addr, owner string, step func(string, bool, string), end func(string, string, string) diagResult) diagResult {
	if (sv.Type == "hysteria2" && sv.Obfs == "") || sv.Type == "tuic" {
		if err := d.quic(addr); err == nil {
			step(stepPort, true, "отвечает по UDP")
			if d.request == nil {
				r := end("reachable", "Сервер на связи", "Ключи проверяются только при подключении: включите VPN и проверьте ещё раз.")
				r.OK = true
				return r
			}
			return end("keys", "Сервер на связи, но не пускает", "Скорее всего, устарела ссылка: пароль на сервере поменяли. Возьмите ссылку заново.")
		}
		step(stepPort, false, "нет ответа по UDP")
	}
	switch {
	case !d.internet():
		return end("offline", "Нет интернета", "Без VPN сейчас тоже ничего не открывается. Проверьте Wi-Fi, кабель или роутер.")
	case net.ParseIP(sv.Host) == nil && d.lookup(sv.Host) != nil:
		return end("dns", "Адрес сервера не находится", "У домена «"+sv.Host+"» нет адреса, или его скрывает провайдер. "+owner)
	case d.request == nil && len(sv.Obfs) > 0 || d.request == nil && sv.Type != "hysteria2" && sv.Type != "tuic":
		return end("unknown", "Проверить можно только при подключении", "Этот сервер работает по UDP и не отвечает на проверки. Включите VPN и проверьте ещё раз.")
	case d.hostAlive(sv):
		return end("udp", "Сервер на связи, но UDP до него не доходит", "Этот протокол работает по UDP, а многие провайдеры его режут. Возьмите сервер на TCP: Reality, Naive или Trojan.")
	}
	return end("dead", "Сервер не отвечает", "Он выключен, или провайдер заблокировал его адрес. Проверьте с телефона через мобильный интернет. "+owner)
}

// neutralSNI — имя, которое никто не блокирует: если с ним начало шифрования проходит, а с именем
// сервера нет, мешает именно имя.
const neutralSNI = "www.microsoft.com"

const clockLimit = 90 * time.Second

func (d *serverDiag) wait() time.Duration {
	if d.timeout > 0 {
		return d.timeout
	}
	return ownDialTimeout
}

func (d *serverDiag) open(addr string) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(context.Background(), d.wait())
	defer cancel()
	return d.dial(ctx, addr)
}

// hostAlive — отвечает ли сервер на других обычных портах. Отказ (порт закрыт) — тоже ответ.
func (d *serverDiag) hostAlive(sv Server) bool {
	ports := []int{22, 80, 443, 8443}
	found := make(chan bool, len(ports))
	for _, p := range ports {
		go func(p int) {
			if p == sv.Port && !serverUDPOnly(sv) {
				found <- false
				return
			}
			c, err := d.open(net.JoinHostPort(sv.Host, strconv.Itoa(p)))
			if err == nil {
				c.Close()
			}
			found <- err == nil || refused(err)
		}(p)
	}
	for range ports {
		if <-found {
			return true
		}
	}
	return false
}

// hello — начинается ли шифрование. Чей пришёл сертификат, неважно: сервер Reality чужим показывает
// сертификат сайта маскировки. Любой ответ, даже отказ, значит, что соединение не обрывают.
func (d *serverDiag) hello(addr, sni string, fragment bool) error {
	c, err := d.open(addr)
	if err != nil {
		return err
	}
	defer c.Close()
	_ = c.SetDeadline(time.Now().Add(d.wait()))
	heard := &heardConn{Conn: c}
	var t net.Conn = heard
	if fragment {
		t = &pieceConn{Conn: heard}
	}
	err = tls.Client(t, &tls.Config{ServerName: sni, InsecureSkipVerify: true, NextProtos: []string{"h2", "http/1.1"}}).Handshake() //nolint:gosec // проверяем связь, данных не шлём
	if err == nil {
		return nil
	}
	// Обрыв посреди ответа — тоже обрыв; отказ сервера (alert) — ответ.
	if heard.any() && strings.Contains(err.Error(), "tls:") {
		return nil
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
		return errors.New("соединение оборвалось")
	}
	return err
}

type heardConn struct {
	net.Conn
	mu sync.Mutex
	n  int
}

func (c *heardConn) Read(b []byte) (int, error) {
	n, err := c.Conn.Read(b)
	c.mu.Lock()
	c.n += n
	c.mu.Unlock()
	return n, err
}

func (c *heardConn) any() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.n > 0
}

// pieceConn отправляет начало соединения мелкими частями — как «сильная» маскировка.
type pieceConn struct {
	net.Conn
	sent bool
}

func (c *pieceConn) Write(b []byte) (int, error) {
	if c.sent {
		return c.Conn.Write(b)
	}
	c.sent = true
	total := 0
	for len(b) > 0 {
		n := 24
		if len(b) < n {
			n = len(b)
		}
		w, err := c.Conn.Write(b[:n])
		total += w
		if err != nil {
			return total, err
		}
		b = b[n:]
		time.Sleep(5 * time.Millisecond)
	}
	return total, nil
}

// Коды Windows: текст ошибки там на языке системы, поэтому узнавать её по английским словам нельзя.
const (
	winConnReset   = syscall.Errno(10054)
	winConnRefused = syscall.Errno(10061)
)

// englishErrors переводит обрыв и отказ в строке ядра на английский. В русской Windows ядро пишет их
// по-русски, и всё, что следит за журналом (запасной DNS, «Умный режим», проверка zapret), их не узнавало.
func englishErrors(line string) string {
	return translateErrors(line, winConnReset.Error(), winConnRefused.Error())
}

func translateErrors(line, reset, refused string) string {
	line = strings.ReplaceAll(line, reset, "An existing connection was forcibly closed by the remote host.")
	return strings.ReplaceAll(line, refused, "No connection could be made because the target machine actively refused it.")
}

func refused(err error) bool {
	return errors.Is(err, winConnRefused) || refusedText(err.Error())
}

// refusedText узнаёт отказ по тексту. Ядро пишет ошибку теми же словами, что и Naivka на этом
// компьютере, — какой бы ни был язык Windows.
func refusedText(s string) bool {
	return strings.Contains(s, "refused") || strings.Contains(s, winConnRefused.Error())
}

func capitalize(s string) string {
	r := []rune(s)
	if len(r) == 0 {
		return s
	}
	return strings.ToUpper(string(r[:1])) + string(r[1:])
}

func humanDur(d time.Duration) string {
	if d < 0 {
		d = -d
	}
	switch {
	case d < 2*time.Hour:
		return fmt.Sprintf("%d мин", int(d.Minutes()+0.5))
	case d < 48*time.Hour:
		return fmt.Sprintf("%d ч", int(d.Hours()+0.5))
	}
	return fmt.Sprintf("%d дн", int(d.Hours()/24+0.5))
}

// serverUDPOnly — сервер, до которого идут только по UDP: проверять порт TCP бессмысленно.
func serverUDPOnly(sv Server) bool {
	return sv.QUIC || sv.Type == "hysteria2" || sv.Type == "tuic" || (sv.Type == "mieru" && offlineProbeKind(sv) == "unavailable")
}

func serverSpeaksTLS(sv Server) bool {
	switch sv.Type {
	case "naive", "trojan", "anytls":
		return sv.Type != "trojan" || sv.Security != "none"
	}
	return sv.Security == "tls" || sv.Security == "reality"
}

// clockOffset — на сколько часы компьютера расходятся с настоящим временем (по заголовку Date).
func (a *App) clockOffset() (time.Duration, bool) {
	tr := &http.Transport{DisableKeepAlives: true, DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) { return a.own.dialConn(ctx, addr) }}
	cl := &http.Client{Transport: tr, Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	for _, u := range []string{"http://ya.ru/", "http://www.msftconnecttest.com/connecttest.txt"} {
		resp, err := cl.Head(u)
		if err != nil {
			continue
		}
		resp.Body.Close()
		if t, err := http.ParseTime(resp.Header.Get("Date")); err == nil {
			return time.Since(t), true
		}
	}
	return 0, false
}

func (a *App) serverDiag(s *Settings, sv Server) *serverDiag {
	d := &serverDiag{dial: a.own.dialConn, quic: a.own.quic, clock: a.clockOffset, zapret: a.zapret.Running()}
	d.lookup = func(host string) error {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_, err := net.DefaultResolver.LookupHost(ctx, host)
		return err
	}
	d.internet = func() bool {
		ctx, cancel := context.WithTimeout(context.Background(), ownDialTimeout)
		defer cancel()
		return a.own.internet(ctx)
	}
	if d.unusable = serverUnusable(sv); d.unusable == "" {
		d.unusable = a.xrayRejected(sv)
	}
	if d.unusable == "" && needsXray(sv) && !a.xray.Present() {
		d.unusable = "этому серверу нужен Xray — установите его в «Настройках» → «О программе»"
	}
	for _, o := range s.OwnHosts {
		d.own = d.own || sameHost(o.Host, sv.Host)
	}
	if cl := a.core.Clash(); cl != nil {
		d.request = func() (int, error) { return cl.Delay(serverTag(sv), s.TestURL) }
	}
	return d
}

// apiDiagnose — «Почему не работает?». withoutZapret — остановить zapret на время проверки.
func (a *App) apiDiagnose(r *http.Request) (any, error) {
	var req struct {
		ID            string `json:"id"`
		WithoutZapret bool   `json:"withoutZapret"`
	}
	if err := decode(r, &req); err != nil {
		return nil, err
	}
	s := a.settingsCopy()
	for _, sv := range s.Servers {
		if sv.ID != req.ID {
			continue
		}
		if !req.WithoutZapret {
			return a.serverDiag(s, sv).run(sv), nil
		}
		var res diagResult
		err := a.zapret.Paused(func() {
			time.Sleep(500 * time.Millisecond) // драйвер отпускает соединения не мгновенно
			d := a.serverDiag(s, sv)
			d.zapret = false
			res = d.run(sv)
		})
		if err != nil {
			return nil, err
		}
		if res.OK {
			res.OK, res.Verdict, res.Title = false, "zapret", "Серверу мешает zapret"
			res.Advice = "Без zapret он отвечает. Подберите другую стратегию или выключите в настройках zapret «Расширенный список адресов» и режим для игр."
		}
		return res, nil
	}
	return nil, errors.New("Сервер не найден")
}
