package main

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Справляется ли zapret — отдельно с YouTube и отдельно с остальными своими сайтами (Discord и другие
// из списков). Не справляется с чем-то одним — через сервер идёт только оно: сбой Discord или мёртвый
// сайт из списков не уводит YouTube с zapret, и наоборот.
const (
	zapretYouTube = "youtube"
	zapretRest    = "rest"
)

var zapretGroups = []string{zapretYouTube, zapretRest}

// zapretCheck — адреса, по которым видно, работает ли обход. Свои, а не из targets.txt: там вперемешку
// Google, Cloudflare и служебные адреса, а первыми четырьмя стоит один Discord.
var zapretCheck = map[string][]target{
	zapretYouTube: {{"YouTube", "https://www.youtube.com", false}, {"YouTubeImage", "https://i.ytimg.com", false},
		{"YouTubeVideo", "https://redirector.googlevideo.com", false}},
	zapretRest: {{"Discord", "https://discord.com", false}, {"DiscordCDN", "https://cdn.discordapp.com", false},
		{"DiscordGateway", "https://gateway.discord.gg", false}},
}

// controlTargets — российские сайты, которые открываются напрямую без всякого обхода.
// Если не открываются и они — это не zapret, а нет связи вообще.
var controlTargets = []target{{"Yandex", "https://ya.ru", false}, {"VK", "https://vk.com", false}}

// zapretRetryPause — пауза перед повторной проверкой неоткрывшихся адресов (в тестах — короче).
var zapretRetryPause = 5 * time.Second

type zapretHealth struct {
	bad        bool // не справляется: сайты группы идут через сервер (если включена подстраховка)
	fails, oks int  // неудачных и удачных проверок подряд
}

// isYouTubeDomain — домен YouTube: сами сайты, картинки, видео и плеер.
func isYouTubeDomain(host string) bool {
	host = strings.ToLower(host)
	for _, part := range youtubeKeywords {
		if strings.Contains(host, part.(string)) {
			return true
		}
	}
	return false
}

func splitYouTube(domains []string) (yt, rest []string) {
	for _, d := range domains {
		if isYouTubeDomain(d) {
			yt = append(yt, d)
		} else {
			rest = append(rest, d)
		}
	}
	return
}

// Под z.pmu.
func (z *Zapret) healthOf(group string) *zapretHealth {
	if z.health == nil {
		z.health = map[string]*zapretHealth{}
	}
	h := z.health[group]
	if h == nil {
		h = &zapretHealth{}
		z.health[group] = h
	}
	return h
}

func (z *Zapret) bad(group string) bool {
	h := z.health[group]
	return h != nil && h.bad
}

func (z *Zapret) resetCounts() {
	for _, h := range z.health {
		h.fails, h.oks = 0, 0
	}
}

// groupOpen — открывается ли группа напрямую. Не открывшиеся адреса проверяем ещё раз через
// несколько секунд: одна случайная неудача не в счёт.
func (z *Zapret) groupOpen(group string) bool {
	ts := zapretCheck[group]
	for try := 0; ; try++ {
		ok, _, sites := z.probeTargets(ts, 8*time.Second)
		if ok == len(ts) {
			return true
		}
		if try == 1 {
			return false
		}
		var again []target
		for i, r := range sites {
			if !r.OK {
				again = append(again, ts[i])
			}
		}
		ts = again
		time.Sleep(zapretRetryPause)
	}
}

// healthLoop: раз в 3 минуты проверяем, справляется ли zapret. С чем не справляется — временно идёт
// через сервер (если включена подстраховка), а когда снова открывается напрямую — обратно.
func (z *Zapret) healthLoop() {
	last := time.Now()
	for {
		time.Sleep(3 * time.Minute)
		// Компьютер спал (пауза сильно больше 3 минут) или только что проснулся — начинаем счёт заново.
		slept := time.Since(last) > 6*time.Minute || z.a.mon.SinceWake() < wakeGrace
		last = time.Now()
		if slept {
			z.pmu.Lock()
			z.resetCounts()
			z.pmu.Unlock()
			continue
		}
		z.healthRound()
	}
}

// healthRound — одна проверка. Две неудачи подряд — «не справляется», две удачи подряд — «снова
// справляется»: сайты не перескакивают между zapret и сервером при каждой случайности.
func (z *Zapret) healthRound() {
	s := z.a.settingsCopy()
	z.pmu.Lock()
	cmd := z.cmd
	busy := z.pick.Active || z.trial.Active || !z.running
	z.pmu.Unlock()
	if !s.Zapret.Enabled || busy {
		return
	}
	open := map[string]bool{}
	results := make(chan struct {
		group string
		ok    bool
	}, len(zapretGroups))
	for _, g := range zapretGroups {
		go func(g string) {
			results <- struct {
				group string
				ok    bool
			}{g, z.groupOpen(g)}
		}(g)
	}
	all := true
	for range zapretGroups {
		r := <-results
		open[r.group] = r.ok
		all = all && r.ok
	}
	offline := false
	if !all {
		n, _, _ := z.probeTargets(controlTargets, 8*time.Second)
		offline = n == 0
	}
	type change struct {
		group string
		bad   bool
	}
	var changes []change
	z.pmu.Lock()
	if z.cmd != cmd || !z.running || z.pick.Active || z.trial.Active {
		z.pmu.Unlock()
		return
	}
	for _, g := range zapretGroups {
		h := z.healthOf(g)
		switch {
		case offline:
			h.fails, h.oks = 0, 0
		case open[g]:
			h.fails, h.oks = 0, h.oks+1
			if h.bad && h.oks >= 2 {
				h.bad = false
				changes = append(changes, change{g, false})
			}
		default:
			h.fails, h.oks = h.fails+1, 0
			if !h.bad && h.fails >= 2 {
				h.bad = true
				changes = append(changes, change{g, true})
			}
		}
	}
	z.pmu.Unlock()
	if len(changes) == 0 {
		return
	}
	z.a.applyZapretRoute()
	for _, c := range changes {
		if c.bad {
			z.a.mon.Event("warn", zapretBadText(c.group, s.Zapret.Fallback && z.a.core.Running()), true)
		} else {
			z.a.mon.Event("ok", zapretGoodText(c.group), true)
		}
	}
}

func zapretBadText(group string, viaServer bool) string {
	switch {
	case group == zapretYouTube && viaServer:
		return "YouTube не открывается через zapret — пока идёт через сервер. Попробуйте подобрать стратегию заново"
	case group == zapretYouTube:
		return "YouTube не открывается через zapret. Попробуйте подобрать стратегию заново"
	case viaServer:
		return "Discord не открывается через zapret — пока он и другие сайты из списков идут через сервер, YouTube это не касается. Попробуйте подобрать стратегию заново"
	}
	return "Discord не открывается через zapret. Попробуйте подобрать стратегию заново"
}

// zapretPartText — сам YouTube или Discord открывается, а рвутся отдельные сайты.
func zapretPartText(group, hosts string) string {
	name := "Discord"
	if group == zapretYouTube {
		name = "YouTube"
	}
	return "Часть сайтов из списков zapret не открывается напрямую: " + hosts + ". Сам " + name + " открывается — маршрут не меняю"
}

func zapretGoodText(group string) string {
	if group == zapretYouTube {
		return "YouTube снова открывается через zapret"
	}
	return "Discord снова открывается через zapret"
}

// ---------- обрывы в журнале ядра ----------

// zapretFailRe — строка журнала о том, что соединение с сайтом zapret напрямую не удалось:
// куда оно шло и через какой переключатель.
var zapretFailRe = regexp.MustCompile(`open connection to (\S+?):\d+ using outbound/selector\[(` +
	regexp.QuoteMeta(tagZapretOut) + `|` + regexp.QuoteMeta(tagZapretYT) + `)\]`)

type zapretFail struct {
	at   time.Time
	host string
}

func parseZapretFail(l string) (group, host string, ok bool) {
	m := zapretFailRe.FindStringSubmatch(l)
	if m == nil {
		return "", "", false
	}
	for _, e := range []string{"i/o timeout", "forcibly closed", "connection reset", "connection refused"} {
		if strings.Contains(l, e) {
			group = zapretRest
			if m[2] == tagZapretYT {
				group = zapretYouTube
			}
			return group, strings.Trim(m[1], "[]"), true
		}
	}
	return "", "", false
}

// topFailHosts — до n адресов, где обрывов больше всего: «host (k)».
func topFailHosts(hits []zapretFail, n int) []string {
	count := map[string]int{}
	for _, h := range hits {
		count[h.host]++
	}
	hosts := make([]string, 0, len(count))
	for h := range count {
		hosts = append(hosts, h)
	}
	sort.Slice(hosts, func(i, j int) bool {
		if count[hosts[i]] != count[hosts[j]] {
			return count[hosts[i]] > count[hosts[j]]
		}
		return hosts[i] < hosts[j]
	})
	if len(hosts) > n {
		hosts = hosts[:n]
	}
	for i, h := range hosts {
		hosts[i] = fmt.Sprintf("%s (%d)", h, count[h])
	}
	return hosts
}

// failWatch замечает сбой быстрее, чем проверка раз в 3 минуты: много обрывов подряд у сайтов группы —
// сразу проверяем YouTube или Discord. Не открываются — пускаем группу через сервер. Открываются —
// маршрут не трогаем: обрывы дают отдельные сайты из списков (заблокированные по IP или нерабочие).
func (z *Zapret) failWatch() {
	const window, limit = 3 * time.Minute, 8
	var seq int64
	fails := map[string][]zapretFail{}
	noted := map[string]time.Time{}
	for {
		time.Sleep(20 * time.Second)
		lines := z.a.core.logs.After(seq)
		if len(lines) > 0 {
			seq = lines[len(lines)-1].Seq
		}
		s := z.a.settingsCopy()
		if z.busy() || !s.Zapret.Fallback || !z.Running() || z.a.mon.SinceWake() < wakeGrace {
			fails = map[string][]zapretFail{}
			continue
		}
		now := time.Now()
		for _, l := range lines {
			if g, host, ok := parseZapretFail(l.Text); ok {
				fails[g] = append(fails[g], zapretFail{now, host})
			}
		}
		for _, g := range zapretGroups {
			// Считаем только обрывы, пока сайты группы правда идут напрямую.
			if _, applied := z.a.zr.get(g); applied != tagDirect {
				fails[g] = nil
				continue
			}
			var keep []zapretFail
			for _, f := range fails[g] {
				if now.Sub(f.at) < window {
					keep = append(keep, f)
				}
			}
			fails[g] = keep
			if len(keep) < limit {
				continue
			}
			fails[g] = nil
			hosts := strings.Join(topFailHosts(keep, 3), ", ")
			if !z.a.internetUp() {
				continue // пропал сам интернет — zapret тут ни при чём
			}
			z.a.core.logs.Add(fmt.Sprintf("[naivka] обрывы у сайтов zapret: %d за 3 минуты — %s", len(keep), hosts))
			if z.onManyFails(g) || now.Sub(noted[g]) < 30*time.Minute {
				continue
			}
			noted[g] = now
			z.a.mon.Event("info", zapretPartText(g, hosts), false)
		}
	}
}

// onManyFails проверяет группу после обрывов и, если она не открывается, уводит её через сервер.
func (z *Zapret) onManyFails(group string) (moved bool) {
	if z.groupOpen(group) {
		return false
	}
	if n, _, _ := z.probeTargets(controlTargets, 8*time.Second); n == 0 {
		return true // связи нет совсем: и не zapret, и сообщать о сайтах незачем
	}
	z.pmu.Lock()
	if z.pick.Active || z.trial.Active || !z.running || z.bad(group) {
		z.pmu.Unlock()
		return true // за время проверки начался подбор или это уже замечено
	}
	h := z.healthOf(group)
	h.bad, h.fails, h.oks = true, 0, 0
	z.pmu.Unlock()
	z.a.applyZapretRoute()
	z.a.mon.Event("warn", zapretBadText(group, true), true)
	return true
}

// Restore — человек сам вернул сайты zapret напрямую: снимаем «не справляется».
// Если zapret правда не справляется, проверка раз в 3 минуты снова это заметит.
func (z *Zapret) Restore() {
	z.pmu.Lock()
	was := z.bad(zapretYouTube) || z.bad(zapretRest)
	z.health = nil
	z.pmu.Unlock()
	if !was {
		return
	}
	z.a.applyZapretRoute()
	z.a.mon.Event("ok", "Сайты zapret снова идут напрямую", false)
}
