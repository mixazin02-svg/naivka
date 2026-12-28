package main

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Окно Naivka в браузере: там, где нет WebView2 или он не запускается (window_engine.go). Мало запустить браузер — он может не показать
// страницу: не открылся отдельный профиль, слишком старый движок, браузер сам сбросил права администратора.
// Поэтому Naivka ждёт, пока страница оживёт, и если этого не случилось, открывает окно другим способом.

const (
	windowWait  = 20 * time.Second // старый компьютер с холодным браузером запускается долго
	windowAfter = 8 * time.Second  // браузер уже закрылся, а страницы нет
)

// openWay — один способ показать окно. run возвращает канал, который закроется вместе с браузером;
// nil — конец процесса ни о чём не говорит (вкладку открыл уже запущенный браузер).
type openWay struct {
	name string
	run  func() (<-chan struct{}, error)
}

type windowOpener struct {
	dir   string
	alive func() int64 // растёт, пока открытая страница опрашивает Naivka
	log   func(string)
	wait  time.Duration
	after time.Duration

	mu   sync.Mutex
	busy bool
}

func newWindowOpener(a *App) *windowOpener {
	return &windowOpener{dir: a.dir, alive: a.pageSeen.Load, log: func(s string) { a.core.logs.Add("[naivka] " + s) }, wait: windowWait, after: windowAfter}
}

// Способ, который сработал в прошлый раз: с него и начинаем, чтобы не показывать ту же ошибку при каждом запуске.
func (o *windowOpener) file() string { return filepath.Join(o.dir, "window-browser.txt") }

func (o *windowOpener) ordered(ways []openWay) []openWay {
	b, _ := os.ReadFile(o.file())
	last := strings.TrimSpace(string(b))
	for i, w := range ways {
		if w.name == last && i > 0 {
			out := append([]openWay{w}, ways[:i]...)
			return append(out, ways[i+1:]...)
		}
	}
	return ways
}

// open показывает окно; false — ни один способ не сработал. Пока одно окно открывается, второй вызов ничего не делает.
func (o *windowOpener) open(ways []openWay) bool {
	o.mu.Lock()
	if o.busy {
		o.mu.Unlock()
		return true
	}
	o.busy = true
	o.mu.Unlock()
	defer func() {
		o.mu.Lock()
		o.busy = false
		o.mu.Unlock()
	}()
	for _, w := range o.ordered(ways) {
		before := o.alive()
		done, err := w.run()
		if err != nil {
			o.log("окно не открылось, " + w.name + ": " + err.Error())
			continue
		}
		if o.shown(before, done) {
			_ = os.WriteFile(o.file(), []byte(w.name), 0o600)
			return true
		}
		o.log("окно не открылось, " + w.name + ": браузер запущен, но страница не ответила")
	}
	_ = os.Remove(o.file())
	return false
}

func (o *windowOpener) shown(before int64, done <-chan struct{}) bool {
	end := time.Now().Add(o.wait)
	for time.Now().Before(end) {
		if o.alive() > before {
			return true
		}
		select {
		case <-done:
			done = nil
			if t := time.Now().Add(o.after); t.Before(end) {
				end = t
			}
		case <-time.After(100 * time.Millisecond):
		}
	}
	return o.alive() > before
}
