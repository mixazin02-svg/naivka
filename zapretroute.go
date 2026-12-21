package main

import "sync"

// Сайты zapret идут через переключатели: zapret-yt (YouTube) и zapret-out (Discord и остальные) —
// напрямую, пока zapret с ними справляется, или через сервер, если перестал или упал. Раньше каждое
// такое переключение перезапускало ядро — рвались все соединения, в том числе через сервер. Теперь
// переключается только нужная группа, и переподключаются только её соединения.
type zapretRouteState struct {
	mu      sync.Mutex
	routed  bool              // в работающем конфиге есть переключатели
	applied map[string]string // группа → куда она сейчас направлена: direct или proxy
}

func (z *zapretRouteState) set(routed bool, applied map[string]string) {
	z.mu.Lock()
	z.routed, z.applied = routed, applied
	z.mu.Unlock()
}

func (z *zapretRouteState) setGroup(group, to string) {
	z.mu.Lock()
	defer z.mu.Unlock()
	m := map[string]string{group: to}
	for g, v := range z.applied {
		if g != group {
			m[g] = v
		}
	}
	z.applied = m
}

func (z *zapretRouteState) get(group string) (routed bool, applied string) {
	z.mu.Lock()
	defer z.mu.Unlock()
	return z.routed, z.applied[group]
}

// zapretRouteTarget — куда направить сайты zapret сейчас.
func zapretRouteTarget(active bool) string {
	if active {
		return tagDirect
	}
	return tagProxy
}

func zapretSelector(group string) string {
	if group == zapretYouTube {
		return tagZapretYT
	}
	return tagZapretOut
}

// applyZapretRoute приводит маршрут сайтов zapret к состоянию zapret. Если переключателей
// в конфиге нет, а нужны (или наоборот) — перезапускает ядро; иначе переключает на ходу.
func (a *App) applyZapretRoute() {
	if !a.core.Running() {
		return // при подключении маршрут возьмётся из состояния zapret
	}
	s := a.settingsCopy()
	routed, _ := a.zr.get("")
	if routed != a.zapret.routed(s) {
		a.restartCore()
		return
	}
	if !routed {
		return
	}
	for _, g := range zapretGroups {
		_, applied := a.zr.get(g)
		want := zapretRouteTarget(a.zapret.activeFor(s, g))
		if want == applied {
			continue
		}
		cl := a.core.Clash()
		if cl == nil {
			return
		}
		if err := cl.SelectIn(zapretSelector(g), want); err != nil {
			a.core.logs.Add("[naivka] не удалось переключить маршрут zapret: " + err.Error())
			a.restartCore()
			return
		}
		a.zr.setGroup(g, want)
		name := "YouTube"
		if g == zapretRest {
			name = "Discord и остальные сайты zapret"
		}
		if want == tagDirect {
			a.core.logs.Add("[naivka] " + name + " — снова напрямую")
		} else {
			a.core.logs.Add("[naivka] " + name + " — через сервер")
		}
	}
}
