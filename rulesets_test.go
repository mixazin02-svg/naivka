package main

import (
	"bytes"
	"compress/zlib"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func testSRS(t *testing.T) []byte {
	t.Helper()
	b := bytes.NewBufferString("SRS\x01")
	z := zlib.NewWriter(b)
	// одно правило: домены «ya.ru» — вид, который пишет sing-box, здесь не важен: проверяется целость файла
	_, _ = z.Write([]byte("\x01\x00правило"))
	_ = z.Close()
	return b.Bytes()
}

func setsApp(t *testing.T, answer func(port int, u string) ([]byte, error)) *App {
	t.Helper()
	a := &App{dir: t.TempDir(), settings: DefaultSettings()}
	a.core = NewCore(a.dir)
	a.mon = newMonitor(a)
	a.sets = newSetStore(a)
	a.sets.client = func(port int) *http.Client {
		return &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
			b, err := answer(port, r.URL.String())
			if err != nil {
				return nil, err
			}
			return &http.Response{StatusCode: 200, Status: "200 OK", Body: io.NopCloser(bytes.NewReader(b)), Header: http.Header{}, Request: r}, nil
		})}
	}
	old := setDelays
	setDelays = []time.Duration{0, 10 * time.Millisecond}
	t.Cleanup(func() {
		a.sets.mu.Lock()
		a.sets.gen++ // остановить докачку
		a.sets.mu.Unlock()
		time.Sleep(300 * time.Millisecond)
		setDelays = old
	})
	return a
}

func remoteSets(cfg M) []M {
	var out []M
	for _, v := range cfg["route"].(M)["rule_set"].([]any) {
		out = append(out, v.(M))
	}
	return out
}

func setsConfig(t *testing.T, a *App) M {
	t.Helper()
	s := a.settings
	s.Servers = []Server{{ID: "a", Type: "trojan", Name: "A", Host: "a.example", Port: 443, Security: "tls", Password: "p"}}
	s.Selected = "a"
	cfg, err := BuildConfig(s, ConfigEnv{APIPort: 1, RemoteSets: func(ctx context.Context, sets []M) { a.sets.prepare(ctx, s, sets) }})
	if err != nil {
		t.Fatal(err)
	}
	if bin := os.Getenv("SINGBOX"); bin != "" {
		b, _ := json.Marshal(cfg)
		p := filepath.Join(a.dir, "c.json")
		_ = os.WriteFile(p, b, 0o600)
		if out, err := exec.Command(bin, "check", "-c", p).CombinedOutput(); err != nil {
			t.Fatalf("sing-box check: %v %s", err, out)
		}
	}
	return cfg
}

func TestCheckSet(t *testing.T) {
	if err := checkSet(testSRS(t), "binary"); err != nil {
		t.Fatal(err)
	}
	whole := testSRS(t)
	for name, b := range map[string][]byte{
		"страница провайдера": []byte("<html>доступ ограничен</html>"), "обрывок": whole[:len(whole)-6], "пустой файл": nil, "заглушка": emptySet("binary"),
	} {
		if checkSet(b, "binary") == nil {
			t.Errorf("%s принят за список", name)
		}
	}
	if checkSet([]byte("// свой список\n{\"version\":2,\"rules\":[{\"domain\":[\"a.com\"]}]}"), "source") != nil {
		t.Error("список с пояснением не принят")
	}
	if checkSet([]byte("<html>\"rules\"</html>"), "source") == nil || checkSet(emptySet("source"), "source") == nil {
		t.Error("не список принят")
	}
}

// GitHub не отвечает и списков ещё нет: конфиг не просит ядро ничего качать при запуске.
func TestSetsOffline(t *testing.T) {
	a := setsApp(t, func(int, string) ([]byte, error) { return nil, errors.New("i/o timeout") })
	for _, m := range remoteSets(setsConfig(t, a)) {
		if m["type"] != "local" || m["url"] != nil || m["update_interval"] != nil {
			t.Fatalf("ядро ждало бы GitHub: %v", m)
		}
		if b, err := os.ReadFile(m["path"].(string)); err != nil || !bytes.Equal(b, emptySet(m["format"].(string))) {
			t.Fatalf("нет заглушки: %v", err)
		}
	}
	if !a.sets.blind() || a.sets.waiting() != nil {
		t.Fatal("списков нет, но пока ядро не запущено, предупреждать рано")
	}
	// Без российского списка автоопределение молчит: иначе Яндекс осел бы в «через сервер».
	sm := newSmart(a)
	c := Conn{Rule: "final"}
	c.Metadata.Network, c.Metadata.Host, c.Metadata.DestPort = "tcp", "yandex.net", "443"
	sm.observe(c, a.settings)
	if len(sm.queue) != 0 {
		t.Fatal("автоопределение судит о сайтах без российского списка")
	}
	// Не хватает только рекламы или чужого списка — автоопределение работает.
	all := a.sets.missing
	a.sets.missing = map[string]*remoteSet{"ads": all["geoip-ru"], "list-0a0b0c0d": all["geoip-ru"]}
	if a.sets.blind() || a.sets.count() != 2 {
		t.Fatal("чужой список остановил автоопределение")
	}
	a.sets.missing = all
	// Второе подключение подряд GitHub заранее уже не ждёт.
	begin := time.Now()
	setsConfig(t, a)
	if time.Since(begin) > 3*time.Second {
		t.Fatal("повторное подключение снова ждёт GitHub")
	}
}

// GitHub отвечает: списки скачаны до запуска, дальше их обновляет ядро.
func TestSetsOnline(t *testing.T) {
	srs := testSRS(t)
	a := setsApp(t, func(int, string) ([]byte, error) { return srs, nil })
	a.settings.RuleLists = []RuleList{{ID: "0a0b0c0d", Name: "Мой", URL: "https://a.example/x.srs", Format: "srs", Action: "direct", Enabled: true}}
	sets := remoteSets(setsConfig(t, a))
	for _, m := range sets {
		p, _ := m["initial_path"].(string)
		if m["type"] != "remote" || m["url"] == nil || !goodSetFile(p, "binary") {
			t.Fatalf("список без копии: %v", m)
		}
	}
	if a.sets.count() > 0 {
		t.Fatal("все списки есть")
	}
	// Копии удалённого списка не остаются, остальные — на месте.
	mine := setFile(a.sets.dir(), "list-0a0b0c0d", "https://a.example/x.srs", "binary")
	if !goodSetFile(mine, "binary") {
		t.Fatal("нет копии своего списка")
	}
	a.settings.RuleLists = nil
	setsConfig(t, a)
	if _, err := os.Stat(mine); err == nil {
		t.Fatal("копия удалённого списка осталась")
	}
	if !goodSetFile(setFile(a.sets.dir(), "geoip-ru", ruleSetURL["geoip-ru"], "binary"), "binary") {
		t.Fatal("пропала копия нужного списка")
	}
}

// Обновление с прежней версии: списки уже в памяти ядра — оно берёт их оттуда, предупреждений нет.
func TestSetsUpgrade(t *testing.T) {
	a := setsApp(t, func(int, string) ([]byte, error) { return nil, errors.New("reset") })
	if err := os.MkdirAll(a.sets.dir(), 0o755); err != nil {
		t.Fatal(err)
	}
	db := filepath.Join(a.sets.dir(), "cache.db")
	_ = os.WriteFile(db, []byte("x"), 0o600)
	for _, m := range remoteSets(setsConfig(t, a)) {
		if m["type"] != "remote" || !strings.HasPrefix(filepath.Base(m["initial_path"].(string)), "set-empty") {
			t.Fatalf("список из памяти ядра подменён: %v", m)
		}
	}
	if a.sets.count() > 0 {
		t.Fatal("списки в памяти ядра — предупреждать не о чем")
	}
	// Включили новый список — его в памяти ядра точно нет.
	a.settings.AdBlock = true
	for _, m := range remoteSets(setsConfig(t, a)) {
		if want := map[bool]string{true: "local", false: "remote"}[m["tag"] == "ads"]; m["type"] != want {
			t.Fatalf("%v: %v, нужно %s", m["tag"], m["type"], want)
		}
	}
	// Память ядра пропала — прежним записям верить нельзя.
	_ = os.Remove(db)
	for _, m := range remoteSets(setsConfig(t, a)) {
		if m["type"] != "local" {
			t.Fatalf("память ядра пропала, а список из неё ждут: %v", m)
		}
	}
}

// Докачка: через сервер, без переподключения; список с IP для правил DNS — с одним переподключением.
func TestSetsFill(t *testing.T) {
	var mu sync.Mutex
	open, ports := false, map[int]int{}
	srs := testSRS(t)
	a := setsApp(t, func(port int, u string) ([]byte, error) {
		mu.Lock()
		defer mu.Unlock()
		if port > 0 {
			ports[port]++
		}
		if !open || port != 5002 {
			return nil, errors.New("i/o timeout")
		}
		return srs, nil
	})
	setsConfig(t, a)
	a.core.mu.Lock()
	a.core.running, a.core.probeD, a.core.probeP = true, 5001, 5002
	a.core.mu.Unlock()
	wait := func(what string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(8 * time.Second); !ok(); time.Sleep(20 * time.Millisecond) {
			if time.Now().After(end) {
				t.Fatalf("не дождались: %s\n%s", what, a.core.logs.Tail(12))
			}
		}
	}
	logged := func(text string) func() bool {
		return func() bool { return strings.Contains(a.core.logs.Tail(200), text) }
	}
	wait("предупреждение", logged("Не скачались списки"))
	a.sets.mu.Lock()
	a.sets.since = time.Now().Add(-time.Minute)
	a.sets.mu.Unlock()
	if w := strings.Join(a.sets.waiting(), ","); !strings.Contains(w, "Российские сайты") {
		t.Fatalf("окно не узнает о недостающих списках: %q", w)
	}
	mu.Lock()
	open = true
	if ports[5001] == 0 || ports[5002] == 0 {
		t.Errorf("пробуем и сервер, и прямой путь: %v", ports)
	}
	mu.Unlock()
	wait("докачка", func() bool { return a.sets.count() == 0 })
	if w := a.sets.waiting(); w != nil {
		t.Fatalf("списки докачаны, а предупреждение осталось: %v", w)
	}
	// Запись в журнале появляется сразу после того, как списки приняты, — отдельным шагом.
	wait("запись о докачанных списках", logged("докачаны и уже действуют"))
	if !goodSetFile(setFile(a.sets.dir(), "geosite-category-ru", ruleSetURL["geosite-category-ru"], "binary"), "binary") {
		t.Fatal("файл не подставлен")
	}
}
