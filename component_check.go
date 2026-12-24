package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Новая версия движка примеряется к серверам человека до того, как заменит старую. Движки меняют формат
// настроек без предупреждения (Xray 26.12 убрал vnext, sing-box 1.15 — часть маскировки), и раньше
// обновление одной кнопкой могло оставить без связи. Теперь, если серверы, которые работали с прежней
// версией, новой не подходят, прежняя остаётся на месте, а причина видна в «Настройках».

// Refusal — новая версия, которую Naivka не стала ставить, и почему.
type Refusal struct {
	Tag     string   `json:"tag"`
	Why     string   `json:"why"`
	Servers []string `json:"servers,omitempty"` // какие серверы перестали бы работать (первые три)
	More    int      `json:"more,omitempty"`    // сколько ещё
}

const refusalFile = "refused.json"

func readRefusal(dir string) *Refusal {
	b, err := os.ReadFile(filepath.Join(dir, refusalFile))
	var r Refusal
	if err != nil || json.Unmarshal(b, &r) != nil || r.Tag == "" {
		return nil
	}
	return &r
}

func saveRefusal(dir string, r *Refusal) {
	path := filepath.Join(dir, refusalFile)
	if r == nil {
		_ = os.Remove(path)
		return
	}
	b, _ := json.Marshal(r)
	_ = os.WriteFile(path, b, 0o600)
}

func newRefusal(tag, why string, names []string) *Refusal {
	r := &Refusal{Tag: tag, Why: why}
	sort.Strings(names)
	if len(names) > 3 {
		r.More, names = len(names)-3, names[:3]
	}
	r.Servers = names
	return r
}

// refusedError — обновление отложено: это не сбой, прежняя версия работает как работала.
type refusedError struct {
	name, kept string
	refusal    *Refusal
}

func (e *refusedError) Error() string {
	return fmt.Sprintf("Новая версия %s %s не подошла — оставлена прежняя %s. Причина — в «Настройках» → «О программе»", e.name, e.refusal.Tag, e.kept)
}

func (a *App) componentFailed(prefix string, err error) {
	var refused *refusedError
	if errors.As(err, &refused) {
		a.mon.Event("warn", refused.Error(), false)
		return
	}
	a.mon.Event("error", prefix+err.Error(), false)
}

const engineBroken = "новая версия не запускается на этом компьютере"

// engineAnswer запускает движок с короткой командой вроде version и отдаёт его ответ.
func engineAnswer(exe string, args ...string) (string, error) {
	// Полминуты: первый запуск свежего файла антивирус может проверять долго.
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, args...)
	cmd.Dir = filepath.Dir(exe)
	hideWindow(cmd)
	out, err := cmd.CombinedOutput()
	return string(out), err
}

// ---------- sing-box ----------

// configFor — нынешние настройки человека в виде конфига для этого ядра; nil — проверять нечего.
func (a *App) configFor(core CoreInfo) M {
	s := a.settingsCopy()
	env := ConfigEnv{Secret: "check", CachePath: filepath.Join(a.core.runDir(), "cache.db"), CoreVersion: core.Version, NoNaive: !core.Naive}
	a.fillEnv(s, &env)
	cfg, err := BuildConfig(s, env)
	if err != nil {
		return nil // нет серверов или выбранный и так не запускается — новая версия ни при чём
	}
	return cfg
}

// accepts — принимает ли ядро exe этот конфиг. Не удалось проверить — конфиг не виноват.
func (c *Core) accepts(exe string, cfg M) (out string, ok bool) {
	restrictDir(c.runDir())
	if c.Protected() {
		sanitizePaths(cfg, c.runDir())
	}
	dir, err := os.MkdirTemp(c.runDir(), "core-check")
	if err != nil {
		return "", true
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "config.json")
	b, _ := json.Marshal(cfg)
	if os.WriteFile(path, b, 0o600) != nil {
		return "", true
	}
	out, err = engineAnswer(exe, "check", "-c", path)
	var exited *exec.ExitError
	if !errors.As(err, &exited) || exited.ExitCode() < 0 { // код -1 — прервали мы сами по времени
		return "", true
	}
	return ansiRe.ReplaceAllString(out, ""), false
}

// tryEngine примеряет новое ядро к настройкам человека; nil — подходит.
func (c *Core) tryEngine(exe, tag string) *Refusal {
	out, err := engineAnswer(exe, "version")
	if err != nil {
		return newRefusal(tag, engineBroken, nil)
	}
	next := CoreInfo{Present: true}
	next.Version, next.Naive = singboxVersion(out)
	if c.ConfigFor == nil {
		return nil
	}
	c.mu.Lock()
	now := c.info
	c.mu.Unlock()
	before := c.ConfigFor(now)
	if before == nil {
		return nil
	}
	if now.Naive && !next.Naive {
		if names := c.outboundNames(before, func(ob M) bool { return ob["type"] == "naive" }); len(names) > 0 {
			return newRefusal(tag, "эта сборка sing-box не умеет Naive", names)
		}
	}
	after := c.ConfigFor(next)
	if after == nil {
		return nil
	}
	msg, ok := c.accepts(exe, after)
	if ok {
		return nil
	}
	// Прежнее ядро спотыкается о те же настройки — дело не в новой версии, обновлению мешать незачем.
	if _, ok := c.accepts(c.exePath(), before); !ok {
		return nil
	}
	index := -1
	if m := coreOutboundRe.FindStringSubmatch(msg); m != nil {
		index, _ = strconv.Atoi(m[1])
	}
	i := -1
	names := c.outboundNames(after, func(M) bool { i++; return i == index })
	return newRefusal(tag, "sing-box не принимает настройки: "+engineReason(msg), names)
}

var (
	coreOutboundRe = regexp.MustCompile(`outbounds?\[(\d+)\]`)
	coreLevelRe    = regexp.MustCompile(`^(FATAL|ERROR)\[\d+\]\s*`)
	coreFileRe     = regexp.MustCompile(`decode config at .*?config\.json: `)
)

// outboundNames — названия серверов, чьи выходы в конфиге подходят под условие.
func (c *Core) outboundNames(cfg M, match func(M) bool) []string {
	var names []string
	list, _ := cfg["outbounds"].([]any)
	for _, o := range list {
		ob, _ := o.(M)
		if !match(ob) {
			continue
		}
		tag, _ := ob["tag"].(string)
		if strings.HasPrefix(tag, "w-") {
			names = append(names, "Белые списки")
		} else if name := c.ServerName(tag); name != tag {
			names = append(names, name)
		}
	}
	return names
}

// engineReason — последняя содержательная строка ответа движка, без путей, времени и UUID.
func engineReason(out string) string {
	line := ""
	for _, l := range strings.Split(out, "\n") {
		if l = strings.TrimSpace(l); l != "" {
			line = l
		}
	}
	line = coreFileRe.ReplaceAllString(coreLevelRe.ReplaceAllString(line, ""), "")
	line = xrayUUIDRe.ReplaceAllString(line, "…")
	if r := []rune(line); len(r) > 160 {
		line = string(r[:160]) + "…"
	}
	return line
}

// ---------- Xray ----------

// xrayServers — серверы, которым нужен Xray: тег → сервер.
func xrayServers(own, wl []Server) map[string]Server {
	out := map[string]Server{}
	for _, sv := range own {
		if needsXray(sv) && serverUnusable(sv) == "" {
			out[serverTag(sv)] = sv
		}
	}
	for _, sv := range wl {
		if needsXray(sv) && serverUnusable(sv) == "" {
			out["w-"+sv.ID] = sv
		}
	}
	return out
}

// tryEngine примеряет новый Xray к серверам, которые без него не работают; nil — подходит.
func (x *Xray) tryEngine(exe, tag string) *Refusal {
	if _, err := engineAnswer(exe, "version"); err != nil {
		return newRefusal(tag, engineBroken, nil)
	}
	s := x.a.settingsCopy()
	servers := xrayServers(s.Servers, x.a.wl.Servers(s))
	if len(servers) == 0 {
		return nil
	}
	restrictDir(x.a.core.runDir())
	lost := x.rejectedBy(exe, tag, servers)
	if len(lost) == 0 {
		return nil
	}
	suspects := map[string]Server{}
	for t := range lost {
		suspects[t] = servers[t]
	}
	for t := range x.rejectedBy(x.exePath(), x.snapshot().Installed, suspects) {
		delete(lost, t) // и прежний Xray его не принимает — терять нечего
	}
	tags := make([]string, 0, len(lost))
	backup, backupLost := 0, 0
	for t := range servers {
		if strings.HasPrefix(t, "w-") {
			backup++
		}
	}
	for t := range lost {
		if strings.HasPrefix(t, "w-") {
			backupLost++
		} else {
			tags = append(tags, t)
		}
	}
	sort.Strings(tags)
	if len(tags) > 0 {
		names := make([]string, len(tags))
		for i, t := range tags {
			names[i] = servers[t].Name
		}
		return newRefusal(tag, lost[tags[0]], names)
	}
	// Запасная подписка — чужой список, он меняется каждый день: важно лишь, чтобы он не пропал целиком.
	if backupLost > 0 && backupLost == backup {
		for _, why := range lost {
			return newRefusal(tag, why, []string{"Белые списки"})
		}
	}
	return nil
}
