package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

const zapretRepo = "Flowseal/zapret-discord-youtube"

type SiteRes struct {
	Name string `json:"name"`
	URL  string `json:"url"`
	OK   bool   `json:"ok"`
	Ms   int    `json:"ms"`
	Mine bool   `json:"mine"` // из правил «Через zapret»
}

type PickResult struct {
	Strategy string    `json:"strategy"`
	OK       int       `json:"ok"`
	Total    int       `json:"total"`
	Ms       int       `json:"ms"`
	Sites    []SiteRes `json:"sites"`
}

// TrialState — ручная проверка: стратегия запущена, пользователь сам смотрит, работает ли.
type TrialState struct {
	Active   bool      `json:"active"`
	Strategy string    `json:"strategy"`
	Probing  bool      `json:"probing"`
	Sites    []SiteRes `json:"sites"`
	Error    string    `json:"error"`
}

type PickState struct {
	Active  bool         `json:"active"`
	Current string       `json:"current"`
	Index   int          `json:"index"`
	Count   int          `json:"count"`
	Results []PickResult `json:"results"`
	Best    string       `json:"best"`
	Error   string       `json:"error"`
	Full    bool         `json:"full"`  // полный перебор, а не быстрый подбор
	Early   bool         `json:"early"` // быстрый подбор остановился на первой стратегии, открывшей всё
}

// Подбор: адрес, не ответивший за pickTimeout, считается не открывшимся; после запуска
// winws.exe ждём pickWarmup, пока перехват заработает.
const (
	pickTimeout = 5 * time.Second
	pickWarmup  = 500 * time.Millisecond
)

// pickOrder — порядок проверки: сначала выбранная сейчас стратегия, потом лучшие по прошлому
// подбору, потом остальные в обычном порядке (general, ALT, ALT2…). Так быстрый подбор
// обычно находит рабочую с первой-второй попытки.
func pickOrder(strats []string, current string, prev []PickResult) []string {
	have := map[string]bool{}
	for _, s := range strats {
		have[s] = true
	}
	out, seen := []string{}, map[string]bool{}
	add := func(s string) {
		if have[s] && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	add(current)
	ranked := append([]PickResult(nil), prev...)
	sort.SliceStable(ranked, func(i, j int) bool {
		if ranked[i].OK != ranked[j].OK {
			return ranked[i].OK > ranked[j].OK
		}
		return ranked[i].Ms < ranked[j].Ms
	})
	for _, r := range ranked {
		if r.OK > 0 {
			add(r.Strategy)
		}
	}
	for _, s := range strats {
		add(s)
	}
	return out
}

type Zapret struct {
	addonBase
	a *App

	pmu     sync.Mutex
	startMu sync.Mutex // запуск и остановка winws — строго по одному, иначе второй мог остаться работать

	domMu     sync.Mutex // кэш доменов из списков Flowseal
	domKey    string
	domList   []string
	cmd       *exec.Cmd
	done      chan struct{}
	running   bool
	stopping  bool
	strategy  string
	startedAt time.Time
	lastErr   string
	health    map[string]*zapretHealth // справляется ли zapret: отдельно с YouTube и с остальными сайтами
	pick      PickState
	cancel    bool

	trial            TrialState
	trialPrev        string
	trialPrevRunning bool

	revives crashBudget
}

func newZapret(a *App) *Zapret {
	z := &Zapret{a: a}
	z.state.Installed = readVersion(z.dir())
	return z
}

func (z *Zapret) dir() string { return z.a.addonDir("zapret") }

func (z *Zapret) root() string {
	v := readVersion(z.dir())
	if v == "" {
		return ""
	}
	return filepath.Join(z.dir(), v)
}

func (z *Zapret) setLatest(tag string) {
	z.mu.Lock()
	z.state.Latest = tag
	z.mu.Unlock()
}

// Install скачивает последний релиз Flowseal. Предыдущая версия остаётся рядом — на случай отката.
var errZapretLegacy = errors.New("zapret в Naivka пока работает только на Windows 10 и 11: на Windows 7 и 8 нужен другой драйвер WinDivert")

func (z *Zapret) Install() error {
	if legacyWindows() {
		return errZapretLegacy
	}
	if runtime.GOOS == "windows" && !isAdmin() {
		return errNeedAdmin
	}
	if !z.setBusy("download") {
		return nil
	}
	go func() {
		err := z.install()
		z.finish(err)
		if err != nil {
			z.a.mon.Event("error", "zapret: не удалось установить: "+err.Error(), false)
			return
		}
		z.a.mon.Event("ok", "zapret обновлён до "+readVersion(z.dir()), false)
	}()
	return nil
}

func (z *Zapret) install() error {
	tag, err := latestTag(zapretRepo)
	if err != nil {
		return fmt.Errorf("не удалось узнать последнюю версию: %v", err)
	}
	z.setLatest(tag)
	if err := os.MkdirAll(z.dir(), 0o755); err != nil {
		return err
	}
	zipPath := filepath.Join(z.dir(), tag+".zip")
	url := fmt.Sprintf("https://github.com/%s/releases/download/%s/zapret-discord-youtube-%s.zip", zapretRepo, tag, tag)
	if err := downloadTo(url, zipPath, z.progress); err != nil {
		return err
	}
	defer os.Remove(zipPath)
	if err := verifyAsset(zapretRepo, tag, "zapret-discord-youtube-"+tag+".zip", zipPath); err != nil {
		return err
	}
	stage, err := componentStage(z.dir(), tag)
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	tmp := filepath.Join(stage, tag)
	if err = extractZip(zipPath, tmp); err != nil {
		return err
	}
	if err = validateZapretRelease(tmp); err != nil {
		return err
	}
	z.startMu.Lock()
	defer z.startMu.Unlock()
	prev := readVersion(z.dir())
	wasRunning := z.Running()
	var restart func() error
	if wasRunning {
		z.stop()
		settings := z.a.settingsCopy()
		restart = func() error { return z.startLocked(settings, settings.Zapret.Strategy) }
		defer func() { go z.a.applyZapretRoute() }()
	}
	if err = commitComponent(stage, z.dir(), []string{tag, "version.txt"}, restart); err != nil {
		if wasRunning {
			if e := restart(); e != nil {
				return fmt.Errorf("%w; повторный запуск: %v", err, e)
			}
		}
		return err
	}
	z.mu.Lock()
	z.state.Installed = tag
	z.mu.Unlock()
	// Оставляем текущую и предыдущую версии.
	entries, _ := os.ReadDir(z.dir())
	for _, e := range entries {
		if e.IsDir() && e.Name() != tag && e.Name() != prev && !strings.HasPrefix(e.Name(), ".") {
			_ = os.RemoveAll(filepath.Join(z.dir(), e.Name()))
		}
	}
	return nil
}

var stratNumRe = regexp.MustCompile(`^(.*?)(\d*)\)?$`)

// Strategies — имена bat-файлов general*.bat: «general», «general (ALT)», «general (ALT2)»…
func (z *Zapret) Strategies() []string {
	root := z.root()
	if root == "" {
		return nil
	}
	files, _ := filepath.Glob(filepath.Join(root, "general*.bat"))
	var out []string
	for _, f := range files {
		out = append(out, strings.TrimSuffix(filepath.Base(f), ".bat"))
	}
	key := func(s string) (string, int) {
		m := stratNumRe.FindStringSubmatch(s)
		n, _ := strconv.Atoi(m[2])
		return m[1], n
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i] == "general" || out[j] == "general" {
			return out[i] == "general"
		}
		a, an := key(out[i])
		b, bn := key(out[j])
		if a != b {
			return a < b
		}
		return an < bn
	})
	return out
}

func zapretEngine(root string) (string, error) {
	for _, name := range []string{"winws2.exe", "winws.exe"} {
		if st, err := os.Stat(filepath.Join(root, "bin", name)); err == nil && st.Mode().IsRegular() {
			return name, nil
		}
	}
	return "", errors.New("в архиве zapret отсутствует ядро winws2.exe или winws.exe")
}

func validateZapretRelease(root string) error {
	engine, err := zapretEngine(root)
	if err != nil {
		return err
	}
	_, err = parseStrategy(filepath.Join(root, "general.bat"), filepath.Join(root, "bin"), filepath.Join(root, "lists"), "12", "12", engine)
	return err
}

func parseStrategy(bat, binDir, listsDir, gameTCP, gameUDP, engine string) ([]string, error) {
	raw, err := os.ReadFile(bat)
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.ReplaceAll(string(raw), "\r", ""), "\n")
	marker := `"%bin%` + engine + `"`
	var cmd string
	for i := 0; i < len(lines); i++ {
		l := strings.TrimSpace(lines[i])
		if !strings.HasPrefix(strings.ToLower(l), "start ") || !strings.Contains(strings.ToLower(l), marker) {
			continue
		}
		for strings.HasSuffix(l, "^") && i+1 < len(lines) {
			i++
			next := strings.TrimSpace(lines[i])
			if next != "" {
				l = strings.TrimSuffix(l, "^") + " " + next
			}
		}
		cmd = l[strings.Index(strings.ToLower(l), marker)+len(marker):]
		break
	}
	if cmd == "" {
		return nil, fmt.Errorf("в %s не найден запуск %s", filepath.Base(bat), engine)
	}
	args := cmd
	sep := string(filepath.Separator)
	// Стандартный режим ws-disorder из service.bat Flowseal 2.0.0.
	lua := filepath.Join(filepath.Dir(binDir), "lua") + sep
	args = strings.ReplaceAll(args, "%YoutubeWSOptions%", `--wf-tcp-empty=1 --ipcache-hostname=1 --lua-init=@"%LUA%wssize-compensate.lua" --lua-init=@"%LUA%wssize-retry.lua"`)
	args = strings.ReplaceAll(args, "%YoutubeWSProfile%", "--name=GooglevideoWS --filter-tcp=443 --hostlist-domains=googlevideo.com --payload=all --in-range=-s1 --lua-desync=wssize_first_retry --lua-desync=wssize_compensate --in-range=x --lua-desync=wssize:wsize=1:scale=1 --payload=tls_client_hello --lua-desync=multidisorder:pos=1,midsld-1:ip_id=zero --new")
	args = strings.NewReplacer("%LUA%", lua,
		"%BIN%", binDir+sep, "%LISTS%", listsDir+sep,
		"%GameFilterTCP%", gameTCP, "%GameFilterUDP%", gameUDP, "%GameFilter%", gameTCP,
	).Replace(args)
	if m := regexp.MustCompile(`%[A-Za-z~0-9_]+%`).FindString(args); m != "" {
		return nil, fmt.Errorf("в стратегии неизвестная переменная %s", m)
	}
	// Разбор как в командной строке: пробелы делят аргументы, кавычки — нет.
	var out []string
	var b strings.Builder
	inQ, has, esc := false, false, false
	for _, r := range args {
		switch {
		case esc: // ^x в bat-файле означает просто x
			b.WriteRune(r)
			esc, has = false, true
		case r == '^' && !inQ:
			esc = true
		case r == '"':
			inQ = !inQ
			has = true
		case (r == ' ' || r == '\t') && !inQ:
			if has {
				out = append(out, b.String())
				b.Reset()
				has = false
			}
		default:
			b.WriteRune(r)
			has = true
		}
	}
	if has {
		out = append(out, b.String())
	}
	return out, nil
}

func gameRanges(mode string) (tcp, udp string) {
	const off, all = "12", "1024-65535" // «12» — заглушка Flowseal: порт, на котором ничего нет
	switch mode {
	case "all":
		return all, all
	case "tcp":
		return all, off
	case "udp":
		return off, all
	}
	return off, off
}

// writeLists: свои списки zapret формирует Naivka — из правил «Через zapret» и адресов серверов.
func (z *Zapret) writeLists(s *Settings) error {
	lists := filepath.Join(z.root(), "lists")
	hdr := "# Файл ведёт Naivka и перезаписывает при каждом запуске zapret.\n"
	var gen []string
	for _, r := range s.Rules {
		if r.Action == "zapret" && r.Kind == "domain" {
			gen = append(gen, r.Value)
		}
	}
	// Соединения с нашими серверами zapret трогать не должен.
	var exDom, exIP []string
	for _, sv := range zapretExcludedServers(s, z.a.wl.Servers(s)) {
		if ip := net.ParseIP(sv.Host); ip != nil {
			exIP = append(exIP, ip.String())
			continue
		}
		exDom = append(exDom, sv.Host)
		if ips, err := net.LookupIP(sv.Host); err == nil {
			for _, ip := range ips {
				exIP = append(exIP, ip.String())
			}
		}
	}
	// DNS-сервер для сайтов «напрямую» zapret тоже трогать не должен: иначе обрываются сами
	// запросы адресов (картинки ВКонтакте и прочее не грузятся с «unexpected EOF»).
	if d, err := parseDirectDNS(s.DNSDirect); err == nil && d.Host != "" {
		if ip := net.ParseIP(d.Host); ip != nil {
			exIP = append(exIP, ip.String())
		} else {
			exDom = append(exDom, d.Host)
			if ips, err := net.LookupIP(d.Host); err == nil {
				for _, ip := range ips {
					exIP = append(exIP, ip.String())
				}
			}
		}
	}
	exIP = append(exIP, googleDNSIP) // DNS Google для адресов YouTube — тоже мимо zapret
	files := map[string][]string{
		"list-general-user.txt":  append([]string{"domain.example.abc"}, gen...),
		"list-exclude-user.txt":  append([]string{"domain.example.abc"}, exDom...),
		"ipset-exclude-user.txt": append([]string{"203.0.113.113/32"}, exIP...),
	}
	for name, lines := range files {
		if err := os.WriteFile(filepath.Join(lists, name), []byte(hdr+strings.Join(lines, "\n")+"\n"), 0o644); err != nil {
			return err
		}
	}
	ipset := filepath.Join(lists, "ipset-all.txt")
	if s.Zapret.IPSet == "loaded" {
		b, err := os.ReadFile(ipset + ".backup")
		if err != nil {
			return errors.New("в этой версии zapret нет полного списка IP (ipset-all.txt.backup)")
		}
		return os.WriteFile(ipset, b, 0o644)
	}
	// Без списка IP: один заведомо пустой адрес (пустой файл winws понял бы как «любые IP»).
	return os.WriteFile(ipset, []byte("203.0.113.113/32\n"), 0o644)
}

// zapretExcludedServers — серверы, соединения с которыми zapret трогать не должен:
// свои и из подписки «белые списки» (без повторов).
func zapretExcludedServers(s *Settings, wl []Server) []Server {
	seen := map[string]bool{}
	var out []Server
	for _, sv := range append(append([]Server(nil), s.Servers...), wl...) {
		h := strings.ToLower(strings.TrimSpace(sv.Host))
		if h == "" || seen[h] {
			continue
		}
		seen[h] = true
		out = append(out, sv)
	}
	return out
}

// zapretServersKey — по чему видно, что список исключений zapret устарел.
func zapretServersKey(s *Settings, wl []Server) string {
	var hs []string
	for _, sv := range zapretExcludedServers(s, wl) {
		hs = append(hs, strings.ToLower(sv.Host))
	}
	sort.Strings(hs)
	return strings.Join(hs, ",")
}

// Domains — домены из списков Flowseal и правил «Через zapret»: их Naivka пускает напрямую.
// Domains берёт списки из кэша: их спрашивают каждую секунду (окно, статистика), а меняются
// они только при обновлении zapret. Кэш сбрасывается, когда у файлов меняется время или размер.
func (z *Zapret) Domains(s *Settings) []string {
	root := z.root()
	if root == "" {
		return nil
	}
	key := root
	for _, name := range []string{"list-general.txt", "list-google.txt"} {
		if st, err := os.Stat(filepath.Join(root, "lists", name)); err == nil {
			key += fmt.Sprintf("|%d|%d", st.ModTime().UnixNano(), st.Size())
		}
	}
	z.domMu.Lock()
	defer z.domMu.Unlock()
	if z.domKey != key {
		z.domList, z.domKey = readZapretDomains(root), key
	}
	return z.domList
}

func readZapretDomains(root string) []string {
	seen := map[string]bool{}
	var out []string
	for _, name := range []string{"list-general.txt", "list-google.txt"} {
		f, err := os.Open(filepath.Join(root, "lists", name))
		if err != nil {
			continue
		}
		sc := bufio.NewScanner(f)
		for sc.Scan() {
			d := strings.TrimSpace(sc.Text())
			if d == "" || strings.HasPrefix(d, "#") {
				continue
			}
			if nd, err := normalizeDomain(d); err == nil && !seen[nd] {
				seen[nd] = true
				out = append(out, nd)
			}
		}
		f.Close()
	}
	sort.Strings(out)
	return out
}

// Since — когда zapret запущен (Unix-секунды), 0 — не работает.
func (z *Zapret) Since() int64 {
	z.pmu.Lock()
	defer z.pmu.Unlock()
	if !z.running {
		return 0
	}
	return z.startedAt.Unix()
}

func (z *Zapret) Running() bool {
	z.pmu.Lock()
	defer z.pmu.Unlock()
	return z.running
}

// conflict: уже работает чужой zapret (служба Flowseal или запущенный bat) — два сразу не уживутся.
func zapretConflict() string {
	if runtime.GOOS != "windows" {
		return ""
	}
	// Обе проверки ограничены по времени: подключение ждёт их под общей блокировкой.
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	sc := exec.CommandContext(ctx, sysExe("sc"), "query", "zapret")
	hideWindow(sc) // консольная программа: без этого на долю секунды мелькает окно
	out, _ := sc.CombinedOutput()
	if strings.Contains(string(out), "RUNNING") {
		return "Уже работает служба zapret, установленная через service.bat. Удалите её: service.bat → Remove Services."
	}
	for _, p := range listProcesses(func(string) bool { return false }) {
		if strings.EqualFold(p.Name, "winws.exe") || strings.EqualFold(p.Name, "winws2.exe") {
			return fmt.Sprintf("Уже запущен другой %s. Закройте его перед запуском zapret.", p.Name)
		}
	}
	return ""
}

func (z *Zapret) Start(s *Settings) error { return z.startStrategy(s, s.Zapret.Strategy) }

func (z *Zapret) startStrategy(s *Settings, strategy string) error {
	z.startMu.Lock()
	defer z.startMu.Unlock()
	return z.startLocked(s, strategy)
}

// zapretStartRetries — паузы перед повторным запуском winws, если Windows не смогла его загрузить.
var zapretStartRetries = []time.Duration{500 * time.Millisecond, 1500 * time.Millisecond}

// dllInitFailed: процесс завершился с STATUS_DLL_INIT_FAILED (0xC0000142) — Windows не смогла
// инициализировать его библиотеки. Бывает при нехватке ресурсов рабочего стола; повтор обычно помогает.
func dllInitFailed(err error) bool {
	var ee *exec.ExitError
	return errors.As(err, &ee) && uint32(ee.ExitCode()) == 0xC0000142
}

func (z *Zapret) startLocked(s *Settings, strategy string) error {
	if runtime.GOOS != "windows" {
		return errors.New("zapret работает только в Windows")
	}
	if legacyWindows() {
		return errZapretLegacy
	}
	if !isAdmin() {
		return errNeedAdmin
	}
	root := z.root()
	if root == "" {
		return errors.New("zapret ещё не установлен")
	}
	// Стратегия — только одна из файлов самого zapret: имя из настроек (или из присланной копии)
	// не должно указывать на чужой .bat, который winws выполнил бы с правами администратора.
	if !knownStrategy(z.Strategies(), strategy) {
		return fmt.Errorf("неизвестная стратегия zapret %q — выберите из списка", strategy)
	}
	z.stop()
	if c := zapretConflict(); c != "" {
		return errors.New(c)
	}
	if err := z.writeLists(s); err != nil {
		return err
	}
	bin := filepath.Join(root, "bin")
	tcp, udp := gameRanges(s.Zapret.GameFilter)
	engine, err := zapretEngine(root)
	if err != nil {
		return err
	}
	args, err := parseStrategy(filepath.Join(root, strategy+".bat"), bin, filepath.Join(root, "lists"), tcp, udp, engine)
	if err != nil {
		return err
	}
	for attempt := 0; ; attempt++ {
		cmd := exec.Command(filepath.Join(bin, engine), args...)
		cmd.Dir = bin
		hideWindow(cmd)
		pr, pw := io.Pipe()
		cmd.Stdout, cmd.Stderr = pw, pw
		if err := cmd.Start(); err != nil {
			pw.Close()
			return fmt.Errorf("не удалось запустить %s: %v", engine, err)
		}
		attachToJob(cmd.Process)
		// В журнал — только сбои; полный вывод держим рядом, чтобы показать, если winws не запустился.
		out := &tailBuf{max: 40}
		go func() {
			sc := bufio.NewScanner(pr)
			for sc.Scan() {
				line := sc.Text()
				out.add(line)
				if !routineZapretLine(line) {
					z.a.core.logs.Add("[zapret] " + line)
				}
			}
		}()
		done := make(chan struct{})
		var exitErr error // заполняется до close(done)
		z.pmu.Lock()
		if z.strategy != strategy {
			z.health = nil // новая стратегия — прежние неудачи к ней не относятся
		}
		z.resetCounts()
		z.cmd, z.done, z.running, z.stopping, z.strategy, z.startedAt, z.lastErr = cmd, done, true, false, strategy, time.Now(), ""
		z.pmu.Unlock()
		go func() {
			werr := cmd.Wait()
			pw.Close()
			z.pmu.Lock()
			crashed := z.cmd == cmd && !z.stopping
			if z.cmd == cmd {
				z.running, z.cmd = false, nil
			}
			if crashed {
				z.lastErr = engine + " завершился"
				if werr != nil {
					z.lastErr += ": " + werr.Error()
				}
			}
			msg := z.lastErr
			ranFor := time.Since(z.startedAt)
			z.pmu.Unlock()
			exitErr = werr
			close(done)
			// Упал при запуске — об этом скажет сам Start; упал на ходу — поднимаем снова.
			if crashed && ranFor > 3*time.Second {
				go z.revive(msg)
			}
		}()
		select {
		case <-done:
			time.Sleep(100 * time.Millisecond) // дочитать последние строки
			// Windows не смогла подгрузить библиотеки процесса (0xC0000142) — сбой самого запуска,
			// а не стратегии: обычно проходит со второй-третьей попытки.
			if dllInitFailed(exitErr) && attempt < len(zapretStartRetries) {
				z.a.core.logs.Add(fmt.Sprintf("[zapret] %s не запустился (0xC0000142), повтор через %v", engine, zapretStartRetries[attempt]))
				time.Sleep(zapretStartRetries[attempt])
				continue
			}
			return fmt.Errorf("%s сразу завершился («%s»):\n%s", engine, strategy, out.String())
		case <-time.After(1500 * time.Millisecond):
		}
		break
	}
	z.pmu.Lock()
	picking := z.pick.Active
	z.pmu.Unlock()
	if !picking {
		z.a.core.logs.Add("[zapret] запущена стратегия «" + strategy + "»")
	}
	return nil
}

// revive: winws.exe закрылся на ходу. Пока его нет, сайты из списков zapret, которые идут
// напрямую, не открываются, — поэтому поднимаем его снова, а если не выходит, пускаем их через сервер.
func (z *Zapret) revive(msg string) {
	z.a.mon.Event("warn", "zapret: "+msg+" — запускаю снова", false)
	for _, d := range []time.Duration{2 * time.Second, 5 * time.Second, 15 * time.Second} {
		time.Sleep(d)
		s := z.a.settingsCopy()
		z.pmu.Lock()
		busy := z.pick.Active || z.trial.Active
		z.pmu.Unlock()
		if !s.Zapret.Enabled || z.Running() || busy {
			return
		}
		if !z.revives.allow(5, 10*time.Minute) {
			break
		}
		if err := z.Start(s); err == nil {
			z.a.mon.Event("ok", "zapret снова работает", false)
			z.a.applyZapretRoute()
			return
		}
	}
	msg = "zapret не удаётся запустить снова. Подробности — в журнале"
	if z.a.core.Running() {
		msg += ". Пока его сайты идут через сервер"
		z.a.applyZapretRoute() // zapret не работает — его сайты через сервер, остальное не трогаем
	}
	z.a.mon.Event("error", msg, true)
}

func (z *Zapret) Stop() {
	z.startMu.Lock()
	defer z.startMu.Unlock()
	z.stop()
}

// Paused ненадолго останавливает zapret, выполняет fn и запускает ту же стратегию снова.
func (z *Zapret) Paused(fn func()) error {
	z.startMu.Lock()
	defer z.startMu.Unlock()
	z.pmu.Lock()
	strategy, ok := z.strategy, z.running && !z.pick.Active && !z.trial.Active
	z.pmu.Unlock()
	if !ok {
		return errors.New("zapret сейчас не работает или идёт подбор стратегии")
	}
	z.stop()
	fn()
	if err := z.startLocked(z.a.settingsCopy(), strategy); err != nil {
		go z.a.applyZapretRoute() // не поднялся — его сайты через сервер
		return fmt.Errorf("zapret не запустился снова: %s", firstLine(err.Error()))
	}
	return nil
}

func (z *Zapret) stop() {
	z.pmu.Lock()
	cmd, done := z.cmd, z.done
	if cmd == nil {
		z.pmu.Unlock()
		return
	}
	z.stopping = true
	z.pmu.Unlock()
	_ = cmd.Process.Kill()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
	}
}

// ---------- проверка доступности ----------

type target struct {
	name, url string
	mine      bool
}

var targetRe = regexp.MustCompile(`^\s*(\w+)\s*=\s*"(https?://[^"]+)"`)

func (z *Zapret) targets() []target {
	out := []target{}
	if root := z.root(); root != "" {
		if f, err := os.Open(filepath.Join(root, "utils", "targets.txt")); err == nil {
			sc := bufio.NewScanner(f)
			for sc.Scan() {
				if m := targetRe.FindStringSubmatch(sc.Text()); m != nil {
					out = append(out, target{m[1], m[2], false})
				}
			}
			f.Close()
		}
	}
	if len(out) == 0 {
		out = []target{{"YouTube", "https://www.youtube.com", false}, {"YouTubeImage", "https://i.ytimg.com", false},
			{"Discord", "https://discord.com", false}, {"DiscordCDN", "https://cdn.discordapp.com", false}}
	}
	// Свои сайты — правила «Через zapret» (не больше 10, чтобы подбор не затягивался).
	n := 0
	for _, r := range z.a.settingsCopy().Rules {
		if r.Action == "zapret" && r.Kind == "domain" && n < 10 {
			out = append(out, target{r.Value, "https://" + r.Value, true})
			n++
		}
	}
	return out
}

// probeOpen — дошёл ли запрос до самого сайта. По HTTPS сертификат уже проверен, значит, ответил
// настоящий сервер и обход сработал, какой бы код он ни вернул: служебные адреса Discord и YouTube
// (gateway.discord.gg, redirector.googlevideo.com) на «/» отвечают 404, а сайты за Cloudflare — 403.
// Исключение — 451 «закрыто по требованию закона». Без HTTPS ответить могла и заглушка провайдера,
// поэтому там нужен успешный код (или 403/404 у корня двух известных CDN).
func probeOpen(resp *http.Response) bool {
	u, code := resp.Request.URL, resp.StatusCode
	if u.Scheme == "https" {
		return code != http.StatusUnavailableForLegalReasons
	}
	if code >= 200 && code < 300 {
		return true
	}
	cdn := (u.Path == "" || u.Path == "/") && (u.Hostname() == "cdn.discordapp.com" || u.Hostname() == "i.ytimg.com")
	return cdn && (code == 403 || code == 404)
}

// probeTargets: какие адреса открываются напрямую (zapret обрабатывает именно прямые соединения).
func (z *Zapret) probeTargets(ts []target, timeout time.Duration) (ok, avgMs int, sites []SiteRes) {
	directPort, _ := z.a.core.ProbePorts()
	hc := geoClient(directPort)
	hc.Timeout = timeout
	sites = make([]SiteRes, len(ts))
	var wg sync.WaitGroup
	for i, t := range ts {
		sites[i] = SiteRes{Name: t.name, URL: t.url, Mine: t.mine}
		wg.Add(1)
		go func(i int, t target) {
			defer wg.Done()
			ctx, cancel := context.WithTimeout(context.Background(), timeout)
			defer cancel()
			req, err := http.NewRequestWithContext(ctx, "GET", t.url, nil)
			if err != nil {
				return
			}
			req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36")
			start := time.Now()
			resp, err := hc.Do(req)
			if err != nil {
				return
			}
			defer resp.Body.Close()
			if !probeOpen(resp) {
				return
			}
			if _, err := io.Copy(io.Discard, io.LimitReader(resp.Body, 16<<10)); err != nil {
				return
			}
			sites[i].OK, sites[i].Ms = true, int(time.Since(start)/time.Millisecond)
		}(i, t)
	}
	wg.Wait()
	total := 0
	for _, r := range sites {
		if r.OK {
			ok++
			total += r.Ms
		}
	}
	if ok > 0 {
		avgMs = total / ok
	}
	return
}

// Pick перебирает стратегии и выбирает ту, с которой открывается больше всего адресов.
// Pick подбирает стратегию. Быстрый подбор (full = false) останавливается на первой стратегии,
// которая открыла все адреса; полный проверяет все и выбирает лучшую по числу открывшихся и скорости.
// Стратегии проверяются по одной: winws.exe перехватывает весь трафик, две сразу мешали бы друг другу.
func (z *Zapret) Pick(full bool) error {
	if runtime.GOOS != "windows" {
		return errors.New("zapret работает только в Windows")
	}
	if !isAdmin() {
		return errNeedAdmin
	}
	strats := z.Strategies()
	if len(strats) == 0 {
		return errors.New("zapret ещё не установлен")
	}
	z.pmu.Lock()
	if z.trial.Active {
		z.pmu.Unlock()
		return errors.New("Сначала закончите ручную проверку")
	}
	if z.pick.Active {
		z.pmu.Unlock()
		return nil
	}
	strats = pickOrder(strats, z.a.settingsCopy().Zapret.Strategy, z.pick.Results)
	z.pick = PickState{Active: true, Count: len(strats) + 1, Results: []PickResult{}, Full: full}
	z.cancel = false
	z.pmu.Unlock()

	go func() {
		s := z.a.settingsCopy()
		wasRunning := z.Running()
		ts := z.targets()
		set := func(f func(p *PickState)) { z.pmu.Lock(); f(&z.pick); z.pmu.Unlock() }
		z.Stop()
		set(func(p *PickState) { p.Current = "без обхода"; p.Index = 0 })
		baseline, ms, sites := z.probeTargets(ts, pickTimeout)
		set(func(p *PickState) {
			p.Results = append(p.Results, PickResult{"без обхода", baseline, len(ts), ms, sites})
		})
		best, bestOK, bestMs := "", -1, 0
		for i, st := range strats {
			z.pmu.Lock()
			cancelled := z.cancel
			z.pmu.Unlock()
			if cancelled {
				break
			}
			set(func(p *PickState) { p.Current = st; p.Index = i + 1 })
			r := PickResult{Strategy: st, Total: len(ts)}
			if err := z.startStrategy(s, st); err == nil {
				time.Sleep(pickWarmup)
				r.OK, r.Ms, r.Sites = z.probeTargets(ts, pickTimeout)
				if !z.Running() {
					r.OK, r.Ms, r.Sites = 0, 0, nil
				}
				z.a.core.logs.Add(fmt.Sprintf("[zapret] подбор: «%s» — открылось %d из %d", st, r.OK, r.Total))
			} else {
				z.a.core.logs.Add(fmt.Sprintf("[zapret] подбор: «%s» не запустилась: %s", st, firstLine(err.Error())))
			}
			z.Stop()
			set(func(p *PickState) { p.Results = append(p.Results, r) })
			if r.OK > bestOK || (r.OK == bestOK && r.Ms < bestMs) {
				best, bestOK, bestMs = st, r.OK, r.Ms
			}
			if !full && r.OK == len(ts) && len(ts) > 0 {
				set(func(p *PickState) { p.Early = true })
				break
			}
		}
		z.pmu.Lock()
		cancelled := z.cancel
		z.pick.Current = ""
		if !cancelled && bestOK > 0 && bestOK >= baseline {
			z.pick.Best = best
		} else {
			best = ""
		}
		if best != "" {
			z.health = nil // подобранная стратегия только что открыла сайты — прежнее «не справляется» снято
		}
		z.pmu.Unlock()
		if cancelled {
			z.a.mon.Event("info", "Подбор zapret отменён. Сохранена прежняя стратегия", false)
		} else if best != "" {
			z.a.mu.Lock()
			z.a.settings.Zapret.Strategy = best
			_ = SaveSettings(z.a.dir, z.a.settings)
			z.a.mu.Unlock()
			z.a.mon.Event("ok", fmt.Sprintf("zapret: подобрана стратегия «%s» — открывается %d из %d адресов", best, bestOK, len(ts)), true)
		} else {
			set(func(p *PickState) {
				p.Error = fmt.Sprintf("Прежняя стратегия сохранена. Без обхода открыто %d из %d адресов, лучший результат со стратегией — %d.", baseline, len(ts), bestOK)
			})
			z.a.mon.Event("warn", "zapret: ни одна стратегия не помогла", true)
		}
		s = z.a.settingsCopy()
		if wasRunning || s.Zapret.Enabled {
			if err := z.Start(s); err != nil {
				z.a.mon.Event("error", "zapret: "+err.Error(), false)
			}
		}
		set(func(p *PickState) { p.Active = false })
		z.a.applyZapretRoute() // заработал — его сайты снова напрямую, не заработал — через сервер
	}()
	return nil
}

func (z *Zapret) CancelPick() {
	z.pmu.Lock()
	z.cancel = true
	z.pmu.Unlock()
}

// routed — в конфиге ядра есть переключатели сайтов zapret: zapret включён (или идёт ручная проверка)
// и установлен. Тогда сайты zapret переводятся между ним и сервером без перезапуска ядра.
func (z *Zapret) routed(s *Settings) bool {
	return (s.Zapret.Enabled || z.TrialActive()) && z.root() != ""
}

type ZapretView struct {
	AddonState
	Running    bool       `json:"running"`
	Strategy   string     `json:"strategy"`
	Strategies []string   `json:"strategies"`
	Since      int64      `json:"since"`
	Error      string     `json:"lastError"`
	Degraded   bool       `json:"degraded"`   // не справляется хотя бы с чем-то
	DegradedYT bool       `json:"degradedYt"` // не открывается YouTube
	DegradedDC bool       `json:"degradedDc"` // не открывается Discord (с ним уходят и остальные сайты списков)
	Domains    int        `json:"domains"`
	Pick       PickState  `json:"pick"`
	Trial      TrialState `json:"trial"`
	Path       string     `json:"path"`
	Targets    []string   `json:"targets"`
}

func (z *Zapret) View() ZapretView {
	v := ZapretView{AddonState: z.snapshot(), Strategies: z.Strategies(), Path: z.dir()}
	if v.Strategies == nil {
		v.Strategies = []string{}
	}
	v.Domains = len(z.Domains(z.a.settingsCopy()))
	for _, t := range z.targets() {
		v.Targets = append(v.Targets, t.name)
	}
	z.pmu.Lock()
	defer z.pmu.Unlock()
	v.Running, v.Strategy, v.Error, v.Pick, v.Trial = z.running, z.strategy, z.lastErr, z.pick, z.trial
	v.DegradedYT, v.DegradedDC = z.bad(zapretYouTube), z.bad(zapretRest)
	v.Degraded = v.DegradedYT || v.DegradedDC
	if z.running {
		v.Since = z.startedAt.Unix()
	}
	return v
}

// active — zapret запущен и включён (или идёт ручная проверка): его сайты можно пускать напрямую.
func (z *Zapret) active(s *Settings) bool {
	z.pmu.Lock()
	defer z.pmu.Unlock()
	return z.running && (s.Zapret.Enabled || z.trial.Active)
}

// activeFor — пускать ли напрямую сайты этой группы. Во время ручной проверки — да: иначе браузер
// открыл бы их через сервер и проверка не имела бы смысла.
func (z *Zapret) activeFor(s *Settings, group string) bool {
	if !z.active(s) {
		return false
	}
	z.pmu.Lock()
	defer z.pmu.Unlock()
	return z.trial.Active || !(z.bad(group) && s.Zapret.Fallback)
}

// busy — идёт автоподбор или ручная проверка: zapret сейчас запускают они.
func (z *Zapret) busy() bool {
	z.pmu.Lock()
	defer z.pmu.Unlock()
	return z.pick.Active || z.trial.Active
}

func (z *Zapret) TrialActive() bool {
	z.pmu.Lock()
	defer z.pmu.Unlock()
	return z.trial.Active
}

// TrialStart запускает стратегию для ручной проверки. Выбор сохраняется только по TrialAccept.
func (z *Zapret) TrialStart(strategy string) error {
	if runtime.GOOS != "windows" {
		return errors.New("zapret работает только в Windows")
	}
	if legacyWindows() {
		return errZapretLegacy
	}
	if !isAdmin() {
		return errNeedAdmin
	}
	found := false
	for _, st := range z.Strategies() {
		if st == strategy {
			found = true
		}
	}
	if !found {
		return fmt.Errorf("нет стратегии «%s»", strategy)
	}
	s := z.a.settingsCopy()
	z.pmu.Lock()
	if z.pick.Active {
		z.pmu.Unlock()
		return errors.New("Дождитесь окончания автоподбора")
	}
	first := !z.trial.Active
	if first {
		z.trialPrev, z.trialPrevRunning = s.Zapret.Strategy, z.running
	}
	z.trial = TrialState{Active: true, Strategy: strategy, Probing: true, Sites: []SiteRes{}}
	z.pmu.Unlock()

	if err := z.startStrategy(s, strategy); err != nil {
		z.pmu.Lock()
		z.trial.Probing, z.trial.Error = false, firstLine(err.Error())
		z.pmu.Unlock()
		return nil // ошибка видна в окне проверки, можно перейти к следующей
	}
	// В фоне: если для этого нужен перезапуск ядра, окно не должно его ждать.
	go func() {
		if first {
			z.a.applyZapretRoute() // сайты zapret на время проверки — напрямую
		}
		z.TrialProbe()
	}()
	return nil
}

func (z *Zapret) TrialProbe() {
	z.pmu.Lock()
	if !z.trial.Active {
		z.pmu.Unlock()
		return
	}
	z.trial.Probing = true
	strategy := z.trial.Strategy
	z.pmu.Unlock()
	time.Sleep(time.Second)
	_, _, sites := z.probeTargets(z.targets(), 6*time.Second)
	z.pmu.Lock()
	if z.trial.Active && z.trial.Strategy == strategy {
		z.trial.Probing, z.trial.Sites = false, sites
	}
	z.pmu.Unlock()
}

// TrialAccept — «Работает»: стратегия запоминается, zapret включается.
func (z *Zapret) TrialAccept() error {
	z.pmu.Lock()
	if !z.trial.Active || z.trial.Strategy == "" {
		z.pmu.Unlock()
		return errors.New("Проверка не идёт")
	}
	strategy := z.trial.Strategy
	z.trial = TrialState{}
	z.health = nil // человек сам убедился, что стратегия работает
	z.pmu.Unlock()
	z.a.mu.Lock()
	z.a.settings.Zapret.Strategy = strategy
	z.a.settings.Zapret.Enabled = true
	_ = SaveSettings(z.a.dir, z.a.settings)
	z.a.mu.Unlock()
	z.a.mon.Event("ok", "zapret: выбрана стратегия «"+strategy+"»", false)
	if !z.Running() {
		if err := z.Start(z.a.settingsCopy()); err != nil {
			return err
		}
	}
	go z.a.applyZapretRoute()
	return nil
}

// TrialCancel — закончить без выбора: возвращаем всё как было.
func (z *Zapret) TrialCancel() {
	z.pmu.Lock()
	if !z.trial.Active {
		z.pmu.Unlock()
		return
	}
	prev, prevRunning := z.trialPrev, z.trialPrevRunning
	z.trial = TrialState{}
	z.pmu.Unlock()
	if prevRunning {
		if err := z.startStrategy(z.a.settingsCopy(), prev); err != nil {
			z.a.mon.Event("error", "zapret: "+firstLine(err.Error()), false)
		}
	} else {
		z.Stop()
	}
	go z.a.applyZapretRoute()
}

// routineZapretLine — обычные строки запуска winws, которые не несут информации:
// версия, число профилей, «загружен такой-то список», «перехват запущен».
func routineZapretLine(line string) bool {
	l := strings.TrimSpace(line)
	if l == "" {
		return true
	}
	for _, p := range []string{"github version", "we have ", "Loading hostlist", "Loading ipset", "loading plain text list",
		"Loaded ", "windivert initialized", "capture is started"} {
		if strings.HasPrefix(l, p) {
			return true
		}
	}
	return false
}

// tailBuf — последние строки вывода программы.
type tailBuf struct {
	mu    sync.Mutex
	max   int
	lines []string
}

func (t *tailBuf) add(s string) {
	t.mu.Lock()
	t.lines = append(t.lines, s)
	if len(t.lines) > t.max {
		t.lines = t.lines[len(t.lines)-t.max:]
	}
	t.mu.Unlock()
}

func (t *tailBuf) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	var keep []string
	for _, l := range t.lines {
		if !routineZapretLine(l) {
			keep = append(keep, l)
		}
	}
	if len(keep) == 0 { // ничего необычного — покажем хотя бы конец
		keep = t.lines
		if len(keep) > 6 {
			keep = keep[len(keep)-6:]
		}
	}
	return strings.Join(keep, "\n")
}

func knownStrategy(list []string, name string) bool {
	if name == "" || strings.ContainsAny(name, `/\:`) || strings.Contains(name, "..") {
		return false
	}
	for _, s := range list {
		if s == name {
			return true
		}
	}
	return false
}
