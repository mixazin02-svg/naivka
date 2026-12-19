package main

import (
	"testing"
	"time"
)

func TestSwitchLog(t *testing.T) {
	dir := t.TempDir()
	l := newSwitchLog(dir)
	now := time.Unix(1_800_000_000, 0)
	l.now = func() time.Time { return now }
	l.add("failover", "NL", "DE", "NL не отвечает", 80)
	l.add("manual", "DE", "DE", "", 0) // тот же сервер — не переключение
	now = now.Add(time.Hour)
	l.add("back", "DE", "NL", "основной сервер снова отвечает", 0)
	v := newSwitchLog(dir).view() // сохраняется между запусками
	if len(v) != 2 || v[0].Kind != "back" || v[1].Ms != 80 {
		t.Fatalf("%+v", v)
	}
	now = now.Add(31 * 24 * time.Hour)
	for i := 0; i < 120; i++ {
		l.add("auto", "A", "B", "", 0)
	}
	if v := l.view(); len(v) != switchKeep || v[len(v)-1].Kind != "auto" {
		t.Fatal("старые и лишние записи должны уходить", len(v))
	}
	var nilLog *switchLog
	nilLog.add("auto", "A", "B", "", 0) // без журнала — без паники
}
