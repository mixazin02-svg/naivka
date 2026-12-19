package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// История переключений серверов: кто, когда и почему увёл трафик с одного сервера на другой —
// переход на резерв, возврат, автовыбор, умный выбор, белые списки и выбор человека.
// Хранится 30 дней (до 100 записей), чтобы после «вчера вечером всё тормозило» было что посмотреть.

const (
	switchKeep = 100
	switchAge  = 30 * 24 * time.Hour
)

type switchEntry struct {
	T    int64  `json:"t"`
	Kind string `json:"kind"` // failover | back | auto | smart | wl | manual | repair
	From string `json:"from,omitempty"`
	To   string `json:"to"`
	Why  string `json:"why,omitempty"`
	Ms   int    `json:"ms,omitempty"` // задержка нового сервера при переключении
}

type switchLog struct {
	mu   sync.Mutex
	list []switchEntry
	path string
	now  func() time.Time
}

func newSwitchLog(dir string) *switchLog {
	l := &switchLog{now: time.Now}
	if dir != "" {
		l.path = filepath.Join(dir, "switches.json")
		if b, err := os.ReadFile(l.path); err == nil {
			_ = json.Unmarshal(b, &l.list)
		}
	}
	return l
}

func (l *switchLog) add(kind, from, to, why string, ms int) {
	if l == nil || to == "" || from == to {
		return
	}
	l.mu.Lock()
	now := l.now()
	l.list = append(l.list, switchEntry{T: now.Unix(), Kind: kind, From: from, To: to, Why: why, Ms: ms})
	cut := now.Add(-switchAge).Unix()
	i := 0
	for i < len(l.list) && (l.list[i].T < cut || len(l.list)-i > switchKeep) {
		i++
	}
	l.list = append([]switchEntry(nil), l.list[i:]...)
	b, _ := json.Marshal(l.list)
	path := l.path
	l.mu.Unlock()
	if path != "" {
		_ = os.WriteFile(path, b, 0o600)
	}
}

// view — новые сверху.
func (l *switchLog) view() []switchEntry {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := make([]switchEntry, 0, len(l.list))
	for i := len(l.list) - 1; i >= 0; i-- {
		out = append(out, l.list[i])
	}
	return out
}
