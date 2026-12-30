package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Своё окно Naivka рисует WebView2 — компонент Microsoft. В Windows 10 и 11 он обычно есть, на Windows 7 и 8 его
// надо поставить (последняя версия для них — 109). Здесь то, что не зависит от Windows: память о неудачах и
// скачивание установщика; остальное — в window_engine_windows.go.

const (
	engineURL  = "https://go.microsoft.com/fwlink/p/?LinkId=2124703" // постоянный адрес установщика WebView2
	engineMax  = 32 << 20                                            // сам установщик — около 2 МБ
	engineWait = 45 * time.Second                                    // старый компьютер открывает окно долго
	engineTry  = 2                                                   // столько неудач подряд — и открываем в браузере
)

// windowHost — у интерфейса есть своё окно (Windows).
type windowHost interface {
	InBrowser() bool // окно пришлось открыть в браузере
	OwnWindow()      // открыть своим окном; нет WebView2 — поставить
}

// engineMemory помнит, как прошёл прошлый запуск своего окна. Сбой движка на старой Windows может закрыть всю
// программу, и без этой памяти она падала бы при каждом запуске.
type engineMemory struct {
	path string
	mu   sync.Mutex
}

type engineState struct {
	Version  string `json:"version"`  // версия Naivka: в новой пробуем заново
	Tries    int    `json:"tries"`    // сколько раз подряд окно не открылось
	Declined bool   `json:"declined"` // человек отказался ставить WebView2 — больше не спрашиваем
}

func newEngineMemory(dir string) *engineMemory {
	return &engineMemory{path: filepath.Join(dir, "window.json")}
}

func (m *engineMemory) load() (s engineState) {
	if b, err := os.ReadFile(m.path); err == nil {
		_ = json.Unmarshal(b, &s)
	}
	if s.Version != appVersion {
		s.Version, s.Tries = appVersion, 0
	}
	return s
}

func (m *engineMemory) change(f func(*engineState)) engineState {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.load()
	was := s
	f(&s)
	if s != was {
		if b, err := json.Marshal(s); err == nil {
			_ = os.WriteFile(m.path, b, 0o600)
		}
	}
	return s
}

// begin — сейчас откроем окно. false — уже дважды не вышло, нужен браузер. Запись снимет opened: если программа
// закроется раньше, попытка останется неудачной.
func (m *engineMemory) begin() bool {
	ok := false
	m.change(func(s *engineState) {
		if ok = s.Tries < engineTry; ok {
			s.Tries++
		}
	})
	return ok
}

func (m *engineMemory) opened()  { m.change(func(s *engineState) { s.Tries = 0 }) }
func (m *engineMemory) decline() { m.change(func(s *engineState) { s.Declined = true }) }
func (m *engineMemory) again()   { m.change(func(s *engineState) { s.Tries, s.Declined = 0, false }) }
func (m *engineMemory) declined() bool {
	return m.change(func(*engineState) {}).Declined
}

// fitSpan — отрезок окна [at, at+size) внутри экрана [from, to): на низком экране (1366×768) окно в 820 точек
// иначе уезжает вверх вместе с заголовком, и его не сдвинуть и не закрыть.
func fitSpan(at, size, from, to int) (int, int) {
	size = min(size, to-from)
	return max(from, min(at, to-size)), size
}

// waitPage ждёт, пока страница оживёт: seen — счётчик её запросов, from — каким он был до открытия окна.
func waitPage(seen func() int64, from int64, wait time.Duration) bool {
	for end := time.Now().Add(wait); time.Now().Before(end); time.Sleep(200 * time.Millisecond) {
		if seen() > from {
			return true
		}
	}
	return false
}

// microsoftOnly — установщик берём только у самой Microsoft и только по HTTPS, в том числе после перенаправлений.
func microsoftOnly(u *url.URL) error {
	host := strings.ToLower(u.Hostname())
	if u.Scheme != "https" || host != "microsoft.com" && !strings.HasSuffix(host, ".microsoft.com") {
		return fmt.Errorf("адрес не Microsoft: %s", u.Hostname())
	}
	return nil
}

func fetchEngine(ctx context.Context, hc *http.Client, from, dst string, allowed func(*url.URL) error) error {
	c := *hc
	c.CheckRedirect = func(r *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return errors.New("слишком много перенаправлений")
		}
		return allowed(r.URL)
	}
	req, err := http.NewRequestWithContext(ctx, "GET", from, nil)
	if err != nil {
		return err
	}
	if err := allowed(req.URL); err != nil {
		return err
	}
	resp, err := c.Do(req)
	if err != nil {
		return errors.New(humanErr(err))
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("сайт Microsoft ответил %s", resp.Status)
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, engineMax+1))
	if err != nil {
		return errors.New(humanErr(err))
	}
	if len(b) > engineMax || len(b) < 2 || string(b[:2]) != "MZ" {
		return errors.New("пришёл не установщик")
	}
	if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
		return err
	}
	return os.WriteFile(dst, b, 0o600)
}
