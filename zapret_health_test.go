package main

import (
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// zapretFixture — zapret «запущен», а «интернет» — прокси, который знает, какие сайты сейчас закрыты.
func zapretFixture(t *testing.T) (*Zapret, func(hosts ...string)) {
	t.Helper()
	var mu sync.Mutex
	blocked := map[string]bool{}
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		bad := blocked[r.URL.Hostname()]
		mu.Unlock()
		if bad {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_, _ = w.Write([]byte("ok"))
	}))
	t.Cleanup(proxy.Close)
	check, control, pause := zapretCheck, controlTargets, zapretRetryPause
	t.Cleanup(func() { zapretCheck, controlTargets, zapretRetryPause = check, control, pause })
	zapretRetryPause = time.Millisecond
	zapretCheck = map[string][]target{
		zapretYouTube: {{"YouTube", "http://yt.test/", false}, {"YouTubeVideo", "http://video.test/", false}},
		zapretRest:    {{"Discord", "http://discord.test/", false}},
	}
	controlTargets = []target{{"Yandex", "http://ya.test/", false}}
	s := DefaultSettings()
	s.Zapret.Enabled, s.Zapret.Fallback = true, true
	a := &App{settings: s, core: &Core{running: true, probeD: proxy.Listener.Addr().(*net.TCPAddr).Port, logs: &LogRing{max: 50}}}
	a.mon = newMonitor(a)
	a.zapret = newZapret(a)
	a.zapret.running = true
	return a.zapret, func(hosts ...string) {
		mu.Lock()
		defer mu.Unlock()
		blocked = map[string]bool{}
		for _, h := range hosts {
			blocked[h] = true
		}
	}
}

func zapretDirect(z *Zapret) (yt, rest bool) {
	s := z.a.settingsCopy()
	return z.activeFor(s, zapretYouTube), z.activeFor(s, zapretRest)
}

// Сбой Discord уводит через сервер только Discord; YouTube не трогаем, и всё возвращается само.
func TestZapretGroupsAreIndependent(t *testing.T) {
	z, block := zapretFixture(t)
	want := func(step string, yt, rest bool) {
		t.Helper()
		if a, b := zapretDirect(z); a != yt || b != rest {
			t.Fatalf("%s: YouTube напрямую=%v, Discord напрямую=%v", step, a, b)
		}
	}
	z.healthRound()
	want("всё открывается", true, true)
	block("discord.test")
	z.healthRound()
	want("одна неудача ещё ничего не меняет", true, true)
	z.healthRound()
	want("Discord не открывается", true, false)
	block()
	z.healthRound()
	want("одной удачи мало", true, false)
	z.healthRound()
	want("Discord вернулся", true, true)
	block("video.test")
	z.healthRound()
	z.healthRound()
	want("не играет видео YouTube", false, true)
	z.Restore()
	want("вернули вручную", true, true)
	block("yt.test", "video.test", "discord.test", "ya.test")
	z.healthRound()
	z.healthRound()
	z.healthRound()
	want("нет связи совсем — zapret ни при чём", true, true)
	block("yt.test")
	z.a.settings.Zapret.Fallback = false
	z.healthRound()
	z.healthRound()
	want("подстраховка выключена — маршрут не меняется", true, true)
	if v := z.View(); !v.Degraded || !v.DegradedYT || v.DegradedDC {
		t.Fatalf("в окне должно быть видно, что не открывается именно YouTube: %+v", v)
	}
}

// Обрывы у мёртвых сайтов из списков не уводят ни YouTube, ни Discord.
func TestZapretManyFails(t *testing.T) {
	z, block := zapretFixture(t)
	if z.onManyFails(zapretRest) {
		t.Fatal("Discord открывается, а сайты увели через сервер")
	}
	block("discord.test")
	if !z.onManyFails(zapretRest) {
		t.Fatal("Discord не открывается, а маршрут прежний")
	}
	if yt, rest := zapretDirect(z); !yt || rest {
		t.Fatalf("должен уйти только Discord: YouTube=%v Discord=%v", yt, rest)
	}
	block("yt.test", "video.test", "discord.test", "ya.test")
	z.onManyFails(zapretYouTube)
	if yt, _ := zapretDirect(z); !yt {
		t.Fatal("нет связи — YouTube не трогаем")
	}
}

// По HTTPS ответ любого кода — от настоящего сайта; без HTTPS это может быть заглушка провайдера.
func TestProbeOpen(t *testing.T) {
	for _, c := range []struct {
		url  string
		code int
		want bool
	}{
		{"https://gateway.discord.gg/", 404, true}, {"https://redirector.googlevideo.com/", 404, true},
		{"https://site.example/", 403, true}, {"https://site.example/", 503, true}, {"https://site.example/", 451, false},
		{"http://site.example/", 404, false}, {"http://site.example/", 200, true}, {"http://i.ytimg.com/", 404, true},
	} {
		req := httptest.NewRequest("GET", c.url, nil)
		if got := probeOpen(&http.Response{StatusCode: c.code, Request: req}); got != c.want {
			t.Errorf("%s %d: %v", c.url, c.code, got)
		}
	}
	for g, ts := range zapretCheck {
		for _, x := range ts {
			if isYouTubeDomain(strings.TrimPrefix(x.url, "https://")) != (g == zapretYouTube) {
				t.Errorf("%s не в своей группе", x.url)
			}
		}
	}
}

func TestZapretFailLine(t *testing.T) {
	var hits []zapretFail
	for _, l := range []string{
		"ERROR [1] connection: open connection to 95.217.169.233:443 using outbound/selector[zapret-out]: dial tcp 95.217.169.233:443: i/o timeout",
		"ERROR [2] connection: open connection to dead.example.com:443 using outbound/selector[zapret-out]: read: An existing connection was forcibly closed by the remote host.",
		"ERROR [3] connection: open connection to dead.example.com:443 using outbound/selector[zapret-out]: dial tcp: i/o timeout",
		"ERROR [4] connection: open connection to [2a00::1]:443 using outbound/selector[zapret-out]: read: connection reset by peer",
	} {
		g, host, ok := parseZapretFail(l)
		if !ok || g != zapretRest {
			t.Fatal("должна считаться:", l)
		}
		hits = append(hits, zapretFail{time.Now(), host})
	}
	if got := strings.Join(topFailHosts(hits, 2), ", "); got != "dead.example.com (2), 2a00::1 (1)" {
		t.Fatalf("адреса обрывов: %q", got)
	}
	if g, _, ok := parseZapretFail("ERROR connection: open connection to www.youtube.com:443 using outbound/selector[zapret-yt]: dial tcp 1.1.1.1:443: i/o timeout"); !ok || g != zapretYouTube {
		t.Fatal("обрыв YouTube")
	}
	for _, l := range []string{
		"ERROR [5] connection: open connection to 149.154.167.220:443 using outbound/direct[direct]: dial tcp: i/o timeout",
		"INFO [6] outbound/selector[zapret-out]: connected",
	} {
		if _, _, ok := parseZapretFail(l); ok {
			t.Fatal("не должна считаться:", l)
		}
	}
}
