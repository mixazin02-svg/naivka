package main

import (
	"errors"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestWindowOpener(t *testing.T) {
	var alive atomic.Int64
	var log, ran []string
	o := &windowOpener{dir: t.TempDir(), alive: alive.Load, log: func(s string) { log = append(log, s) }, wait: 1500 * time.Millisecond, after: 200 * time.Millisecond}
	closed := make(chan struct{})
	close(closed)
	way := func(name string, done <-chan struct{}, err error, works bool) openWay {
		return openWay{name, func() (<-chan struct{}, error) {
			ran = append(ran, name)
			if works {
				time.AfterFunc(150*time.Millisecond, func() { alive.Add(1) })
			}
			return done, err
		}}
	}
	ways := []openWay{
		way("нет файла", nil, errors.New("не найден"), false),
		way("ошибка профиля", closed, nil, false), // Opera показала ошибку, человек нажал OK
		way("вкладка", nil, nil, true),
		way("лишний", nil, nil, true),
	}
	begin := time.Now()
	if !o.open(ways) || strings.Join(ran, ",") != "нет файла,ошибка профиля,вкладка" {
		t.Fatalf("%v", ran)
	}
	if d := time.Since(begin); d > 1200*time.Millisecond {
		t.Fatalf("браузер закрылся, а ждали весь срок: %v", d)
	}
	if len(log) != 2 {
		t.Fatalf("%q", log)
	}
	// В следующий раз — сразу тем, что сработал.
	ran = nil
	if !o.open(ways) || strings.Join(ran, ",") != "вкладка" {
		t.Fatalf("%v", ran)
	}
	// Ничего не сработало — сообщаем и забываем прежний способ.
	ran = nil
	if o.open([]openWay{way("вкладка", closed, nil, false), way("другой", closed, nil, false)}) || len(ran) != 2 {
		t.Fatalf("%v", ran)
	}
	if _, err := os.Stat(o.file()); err == nil {
		t.Fatal("запомнен способ, который не работает")
	}
	// Пока окно открывается, второе нажатие на значок ничего не запускает.
	ran = nil
	res := make(chan bool)
	go func() { res <- o.open(ways[2:3]) }()
	time.Sleep(50 * time.Millisecond)
	if !o.open(ways[3:]) || !<-res || strings.Join(ran, ",") != "вкладка" {
		t.Fatalf("%v", ran)
	}
}
