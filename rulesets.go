package main

import (
	"bytes"
	"compress/zlib"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// Списки сайтов (rule-set) качает и обновляет само ядро. Но если списка ещё нет, а GitHub не отвечает,
// ядро просто не запускается — и подключиться нельзя совсем. Поэтому у каждого списка есть копия в папке run:
//   - копия есть — ядро берёт её, когда в его памяти списка нет (initial_path), и обновляет как обычно;
//   - копии нет — Naivka пробует скачать её до запуска; не вышло — ядро стартует с пустым списком-файлом,
//     а Naivka докачивает настоящий через сервер или напрямую. Ядро перечитывает файл само, без переподключения.

const (
	setMaxBytes  = 32 << 20
	setPreload   = 6 * time.Second  // сколько ждём GitHub до запуска ядра
	setPreRepeat = 10 * time.Minute // GitHub только что не ответил — подключаемся сразу, не ждём ещё раз
	setGrace     = 8 * time.Second  // список обычно докачивается сразу: не пугаем на пару секунд
)

// setDelays — паузы между попытками докачать список; последняя повторяется.
var setDelays = []time.Duration{0, 5 * time.Second, 15 * time.Second, 30 * time.Second, time.Minute, 5 * time.Minute}

var setNames = map[string]string{
	"geoip-ru":            "Российские адреса",
	"geosite-category-ru": "Российские сайты",
	"ru-blocked":          "Заблокированное в России",
	"ru-blocked-ip":       "Заблокированные адреса",
	"ru-inside":           "Только из России",
	"ads":                 "Реклама",
	"geoblock":            "Закрытое для россиян",
}

type remoteSet struct {
	tag, url, format, name, path string
	quiet                        bool // список есть в памяти ядра: копию качаем впрок, предупреждать не о чем
}

type setStore struct {
	a *App

	mu       sync.Mutex
	gen      int64
	missing  map[string]*remoteSet // ядро работает с пустым списком вместо настоящего
	since    time.Time             // когда ядро с пустыми списками заработало
	lastFail time.Time
	client   func(port int) *http.Client // подменяется в тестах
}

func newSetStore(a *App) *setStore { return &setStore{a: a, client: geoClient} }

func (st *setStore) dir() string { return st.a.core.runDir() }

func setID(tag, url string) string {
	h := sha256.Sum256([]byte(url))
	return tag + "-" + hex.EncodeToString(h[:4])
}

func setFile(dir, tag, url, format string) string {
	ext := ".srs"
	if format == "source" {
		ext = ".json"
	}
	return filepath.Join(dir, "set-"+setID(tag, url)+ext)
}

// emptySet — верный список без единого правила.
func emptySet(format string) []byte {
	if format == "source" {
		return []byte(`{"version":2,"rules":[]}`)
	}
	b := bytes.NewBufferString("SRS\x01")
	z := zlib.NewWriter(b)
	_, _ = z.Write([]byte{0})
	_ = z.Close()
	return b.Bytes()
}

// checkSet — это действительно список, а не страница «доступ ограничен» и не обрывок файла.
func checkSet(b []byte, format string) error {
	if format == "source" {
		t := bytes.TrimSpace(b)
		if len(t) == 0 || t[0] == '<' || !bytes.Contains(t, []byte(`"rules"`)) || bytes.Equal(t, emptySet(format)) {
			return errors.New("пришёл не список")
		}
		return nil
	}
	if len(b) < 5 || string(b[:3]) != "SRS" {
		return errors.New("пришёл не список")
	}
	z, err := zlib.NewReader(bytes.NewReader(b[4:]))
	if err != nil {
		return errors.New("список повреждён")
	}
	n, err := io.Copy(io.Discard, io.LimitReader(z, 256<<20))
	if err != nil {
		return errors.New("список повреждён")
	}
	if n < 2 {
		return errors.New("список пустой")
	}
	return nil
}

func goodSetFile(path, format string) bool {
	b, err := os.ReadFile(path)
	return err == nil && checkSet(b, format) == nil
}

func writeSetFile(path string, b []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp" // через временный файл: ядро не прочитает половину
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		os.Remove(tmp)
		return err
	}
	return nil
}

func fetchSet(ctx context.Context, hc *http.Client, r *remoteSet) error {
	req, err := http.NewRequestWithContext(ctx, "GET", r.url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", "Naivka")
	resp, err := hc.Do(req)
	if err != nil {
		return errors.New(humanErr(err))
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("ответ %s", resp.Status)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, setMaxBytes+1))
	if err != nil {
		return errors.New(humanErr(err))
	}
	if len(b) > setMaxBytes {
		return fmt.Errorf("список больше %d МБ", setMaxBytes>>20)
	}
	if err := checkSet(b, r.format); err != nil {
		return err
	}
	return writeSetFile(r.path, b)
}

// cached — какие списки уже лежат в памяти ядра (cache.db). Прочитать её Naivka не может, поэтому при первом
// запуске этой версии верим, что там всё, чем человек пользовался; пропала сама память — не верим ничему.
func (st *setStore) cached(used []string) map[string]bool {
	p := filepath.Join(st.dir(), "sets.json")
	_, err := os.Stat(filepath.Join(st.dir(), "cache.db"))
	have := err == nil
	var keys []string
	if b, err := os.ReadFile(p); err != nil {
		if have {
			keys = used
		}
	} else if have {
		if json.Unmarshal(b, &keys) == nil {
			return keySet(keys)
		}
		keys = nil
	}
	if keys == nil {
		keys = []string{}
	}
	b, _ := json.Marshal(keys)
	_ = writeSetFile(p, b)
	return keySet(keys)
}

func keySet(keys []string) map[string]bool {
	m := map[string]bool{}
	for _, k := range keys {
		m[k] = true
	}
	return m
}

// prune убирает копии списков, которых больше нет в настройках.
func (st *setStore) prune(s *Settings) {
	keep := map[string]bool{}
	for tag, u := range ruleSetURL {
		keep[setFile(st.dir(), tag, u, "binary")] = true
	}
	for _, l := range s.RuleLists {
		format := "binary"
		if l.Format == "json" {
			format = "source"
		}
		keep[setFile(st.dir(), "list-"+l.ID, l.URL, format)] = true
	}
	old, _ := filepath.Glob(filepath.Join(st.dir(), "set-*"))
	for _, p := range old {
		if !keep[p] && !strings.HasPrefix(filepath.Base(p), "set-empty") {
			_ = os.Remove(p)
		}
	}
}

// prepare получает из конфига списки, которые ядро качает само, и страхует каждый копией (вызывается перед запуском ядра).
func (st *setStore) prepare(ctx context.Context, s *Settings, sets []M) {
	if ctx == nil {
		ctx = context.Background()
	}
	names := map[string]string{}
	for _, l := range s.RuleLists {
		names["list-"+l.ID] = l.Name
	}
	st.prune(s)
	var all, unknown, quiet []*remoteSet
	var keys []string
	conf := map[*remoteSet]M{}
	for _, m := range sets {
		r := &remoteSet{}
		r.tag, _ = m["tag"].(string)
		r.url, _ = m["url"].(string)
		r.format, _ = m["format"].(string)
		r.name = setNames[r.tag]
		if r.name == "" {
			r.name = names[r.tag]
		}
		if r.name == "" {
			r.name = r.tag
		}
		r.path = setFile(st.dir(), r.tag, r.url, r.format)
		conf[r] = m
		all = append(all, r)
		keys = append(keys, setID(r.tag, r.url))
	}
	cached := st.cached(keys)
	for _, r := range all {
		switch {
		case goodSetFile(r.path, r.format):
			conf[r]["initial_path"] = r.path
		case cached[setID(r.tag, r.url)]:
			empty := filepath.Join(st.dir(), "set-empty"+filepath.Ext(r.path))
			if writeSetFile(empty, emptySet(r.format)) == nil {
				conf[r]["initial_path"] = empty
			}
			r.quiet = true
			quiet = append(quiet, r)
		default:
			unknown = append(unknown, r)
		}
	}
	st.mu.Lock()
	st.gen++
	gen := st.gen
	st.missing, st.since = map[string]*remoteSet{}, time.Time{}
	wait := !s.RuleSetViaProxy && time.Since(st.lastFail) > setPreRepeat
	st.mu.Unlock()
	if len(unknown) > 0 && wait {
		pctx, cancel := context.WithTimeout(ctx, setPreload)
		hc := st.client(0)
		each(unknown, func(r *remoteSet) { _ = fetchSet(pctx, hc, r) })
		cancel()
	}
	var missing []*remoteSet
	for _, r := range unknown {
		m := conf[r]
		if goodSetFile(r.path, r.format) {
			m["initial_path"] = r.path
			continue
		}
		if writeSetFile(r.path, emptySet(r.format)) != nil {
			continue // файл не записался — пусть ядро качает само, как раньше
		}
		for _, k := range []string{"url", "update_interval"} {
			delete(m, k)
		}
		m["type"], m["path"] = "local", r.path
		missing = append(missing, r)
	}
	st.mu.Lock()
	if wait && len(missing) > 0 && ctx.Err() == nil { // отменённое подключение — не сбой GitHub
		st.lastFail = time.Now()
	}
	for _, r := range missing {
		st.missing[r.tag] = r
	}
	st.mu.Unlock()
	if len(missing)+len(quiet) > 0 {
		go st.fill(gen, append(missing, quiet...))
	}
}

func each(sets []*remoteSet, f func(*remoteSet)) {
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for _, r := range sets {
		wg.Add(1)
		go func(r *remoteSet) {
			defer wg.Done()
			sem <- struct{}{}
			f(r)
			<-sem
		}(r)
	}
	wg.Wait()
}

func (st *setStore) current(gen int64) bool {
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.gen == gen
}

// fill докачивает недостающее, пока ядро работает: через сервер, потом напрямую.
func (st *setStore) fill(gen int64, todo []*remoteSet) {
	core := st.a.core
	for i := 0; !core.Running(); i++ {
		if i > 600 || !st.current(gen) {
			return
		}
		time.Sleep(200 * time.Millisecond)
	}
	st.mu.Lock()
	if st.gen == gen {
		st.since = time.Now()
	}
	st.mu.Unlock()
	warned := false
	for n := 0; len(todo) > 0; n++ {
		d := setDelays[len(setDelays)-1]
		if n < len(setDelays) {
			d = setDelays[n]
		}
		for end := time.Now().Add(d); time.Now().Before(end); time.Sleep(200 * time.Millisecond) {
			if !st.current(gen) || !core.Running() {
				return
			}
		}
		direct, proxy := core.ProbePorts()
		seq := core.logs.last()
		var mu sync.Mutex
		var left, got []*remoteSet
		why := ""
		each(todo, func(r *remoteSet) {
			// Большой список на медленном интернете: с каждой попыткой ждём дольше.
			limit := 25 * time.Second * time.Duration(min3(n))
			ctx, cancel := context.WithTimeout(context.Background(), 3*limit)
			defer cancel()
			via := func(port int) error {
				hc := st.client(port)
				hc.Timeout = limit
				return fetchSet(ctx, hc, r)
			}
			errP := via(proxy)
			var errD error
			if errP != nil {
				if errD = via(direct); errD != nil && ctx.Err() == nil && via(0) == nil {
					errD = nil // мимо ядра: не работает его прямой DNS, а системный — да
				}
			}
			mu.Lock()
			defer mu.Unlock()
			if errP != nil && errD != nil {
				left = append(left, r)
				if !r.quiet {
					why = fmt.Sprintf("через сервер — %v; напрямую — %v", errP, errD)
				}
			} else if !r.quiet {
				got = append(got, r)
			}
		})
		if !st.current(gen) {
			return
		}
		if len(got) > 0 && st.accept(gen, seq, got) {
			return // ядро перезапускается с полными списками
		}
		todo = left
		if why != "" {
			core.logs.Add("[naivka] списки сайтов не скачались: " + why)
		}
		if names := st.names(todo); !warned && len(names) > 0 {
			warned = true
			what := "Не скачался список: "
			if len(names) > 1 {
				what = "Не скачались списки: "
			}
			st.a.mon.Event("warn", what+strings.Join(names, ", ")+". Подключаюсь без них и докачаю сама", false)
		}
	}
}

// min3: 1, 2, 3, 3, 3… (без встроенного min: сборка для Windows 7 идёт на Go 1.20).
func min3(attempt int) int {
	if attempt > 2 {
		return 3
	}
	return attempt + 1
}

func (st *setStore) names(sets []*remoteSet) []string {
	var out []string
	for _, r := range sets {
		if !r.quiet {
			out = append(out, "«"+r.name+"»")
		}
	}
	sort.Strings(out)
	return out
}

// accept: ядро перечитало скачанные файлы? Список с IP-адресами, который нужен и правилам DNS, на ходу оно
// не принимает — тогда переподключаемся один раз: файл уже есть. Возвращает true, если переподключаемся.
func (st *setStore) accept(gen, seq int64, got []*remoteSet) bool {
	core := st.a.core
	time.Sleep(2500 * time.Millisecond)
	restart := false
	var done []*remoteSet
	for _, r := range got {
		bad := ""
		for _, l := range core.logs.After(seq) {
			if strings.Contains(l.Text, "reload rule-set "+r.tag+":") {
				bad = l.Text
			}
		}
		switch {
		case bad == "":
			done = append(done, r)
		case strings.Contains(bad, "DNS") || strings.Contains(bad, "dns"):
			restart = true
		default: // ядро не понимает этот файл: остаёмся без списка
			_ = writeSetFile(r.path, emptySet(r.format))
			st.a.mon.Event("warn", "Список «"+r.name+"» не подходит этому ядру", false)
		}
	}
	st.mu.Lock()
	if st.gen != gen {
		st.mu.Unlock()
		return true
	}
	for _, r := range done {
		delete(st.missing, r.tag)
	}
	st.mu.Unlock()
	if names := st.names(done); len(names) > 0 {
		what := "Список докачан и уже действует: "
		if len(names) > 1 {
			what = "Списки докачаны и уже действуют: "
		}
		st.a.mon.Event("ok", what+strings.Join(names, ", "), false)
	}
	if restart {
		core.logs.Add("[naivka] список докачан — переподключаюсь, чтобы он заработал")
		st.a.restartCore()
	}
	return restart
}

// blind — нет списков, по которым Naivka отличает российское и заблокированное. Реклама и списки по ссылке не в счёт.
func (st *setStore) blind() bool {
	if st == nil {
		return false
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	for tag := range st.missing {
		if setNames[tag] != "" && tag != "ads" {
			return true
		}
	}
	return false
}

// count — сколько списков ядру сейчас не хватает.
func (st *setStore) count() int {
	if st == nil {
		return 0
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	return len(st.missing)
}

// waiting — названия недостающих списков для главного окна.
func (st *setStore) waiting() []string {
	if st == nil {
		return nil
	}
	st.mu.Lock()
	defer st.mu.Unlock()
	if st.since.IsZero() || time.Since(st.since) < setGrace {
		return nil
	}
	var out []string
	for _, r := range st.missing {
		out = append(out, r.name)
	}
	sort.Strings(out)
	return out
}
