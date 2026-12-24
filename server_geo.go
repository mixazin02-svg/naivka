package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Где стоит сервер и чей это хостинг. Ответ хранится на диске: владелец адреса меняется редко,
// а сервисы при запуске могут молчать — сеть ещё не поднялась, превышен лимит, провайдер режет.
//
// Порядок: через сервер (если подключены), напрямую, затем база владельцев адресов на диске.

const (
	geoCheckEvery = 30 * time.Minute    // как часто сверять, что домен ведёт на тот же адрес
	geoKeep       = 30 * 24 * time.Hour // сколько верить ответу сервиса
	geoKeepASN    = 24 * time.Hour      // ответ базы беднее (нет города) — потом спросим сервис снова
	geoTryTimeout = 9 * time.Second     // на один путь: через сервер или напрямую
)

type cachedGeo struct {
	Info    *GeoInfo  `json:"info"`
	At      time.Time `json:"at"`
	checked time.Time // когда последний раз сверяли адрес домена
	err     string
}

// known — ответ есть, и по нему видно, чей это сервер.
func (c cachedGeo) known() bool { return c.Info != nil && c.Info.ISP != "" }

func (c cachedGeo) fresh() bool {
	keep := geoKeep
	if c.Info != nil && c.Info.Source == asnSource {
		keep = geoKeepASN
	}
	return c.known() && time.Since(c.At) < keep
}

type serverGeoCache struct {
	mu     sync.Mutex
	loaded bool
	data   map[string]cachedGeo // ключ — host
}

func geoCachePath(dir string) string { return filepath.Join(dir, "geo", "servers.json") }

// get возвращает запись; при первом обращении читает файл прошлого запуска.
func (c *serverGeoCache) get(dir, host string) (cachedGeo, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.loaded {
		c.loaded = true
		c.data = map[string]cachedGeo{}
		if b, err := os.ReadFile(geoCachePath(dir)); err == nil {
			var saved map[string]cachedGeo
			if json.Unmarshal(b, &saved) == nil {
				for h, v := range saved {
					if v.known() {
						c.data[h] = v
					}
				}
			}
		}
	}
	v, ok := c.data[host]
	return v, ok
}

func (c *serverGeoCache) put(host string, v cachedGeo) {
	c.mu.Lock()
	c.data[host] = v
	c.mu.Unlock()
}

// save пишет найденное на диск и забывает серверы, которых больше нет в настройках.
func (c *serverGeoCache) save(dir string, hosts map[string]bool) {
	c.mu.Lock()
	keep := map[string]cachedGeo{}
	for h, v := range c.data {
		if !hosts[h] {
			delete(c.data, h)
		} else if v.known() {
			keep[h] = v
		}
	}
	c.mu.Unlock()
	b, err := json.Marshal(keep)
	if err != nil {
		return
	}
	p := geoCachePath(dir)
	if os.MkdirAll(filepath.Dir(p), 0o700) != nil {
		return
	}
	if os.WriteFile(p+".part", b, 0o600) == nil && os.Rename(p+".part", p) != nil {
		os.Remove(p + ".part")
	}
}

func (a *App) apiServerGeo(*http.Request) (any, error) {
	a.mu.Lock()
	servers := append([]Server(nil), a.settings.Servers...)
	a.mu.Unlock()
	directPort, proxyPort := a.core.ProbePorts()

	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()

	paths := []*geoPath{{hc: geoClient(directPort)}}
	if proxyPort > 0 && a.core.Running() {
		paths = append([]*geoPath{{hc: geoClient(proxyPort)}}, paths...)
	}
	base := &asnBase{path: filepath.Join(a.dir, "geo", "asn.mmdb")}

	hosts := map[string]bool{}
	var changed atomic.Bool
	sem := make(chan struct{}, 4) // не больше 4 запросов разом: у бесплатных сервисов есть лимиты
	var wg sync.WaitGroup
	for _, sv := range servers {
		if hosts[sv.Host] {
			continue
		}
		hosts[sv.Host] = true
		old, ok := a.geo.get(a.dir, sv.Host)
		if ok && old.fresh() && time.Since(old.checked) < geoCheckEvery {
			continue
		}
		wg.Add(1)
		go func(host string, old cachedGeo) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			v := serverGeo(ctx, host, old, paths, base)
			if !v.At.Equal(old.At) {
				changed.Store(true)
			}
			a.geo.put(host, v)
		}(sv.Host, old)
	}
	wg.Wait()
	if changed.Load() {
		a.geo.save(a.dir, hosts)
	}

	out := map[string]geoResult{}
	for _, sv := range servers {
		if c, ok := a.geo.get(a.dir, sv.Host); ok {
			out[sv.ID] = geoResult{Info: c.Info, Error: c.err}
		}
	}
	return out, nil
}

// geoPath — один путь к сервисам. Если по нему никто не ответил, остальные серверы его не ждут.
type geoPath struct {
	hc   *http.Client
	dead atomic.Bool
}

// serverGeo — всё, что известно о хосте. Прежний ответ не теряется, если новый получить не вышло.
func serverGeo(ctx context.Context, host string, old cachedGeo, paths []*geoPath, base *asnBase) cachedGeo {
	fail := func(ip, why string) cachedGeo {
		if old.known() && (ip == "" || old.Info.IP == ip) {
			old.checked, old.err = time.Now(), ""
			return old
		}
		v := cachedGeo{err: why}
		if ip != "" {
			v.Info = &GeoInfo{IP: ip}
		}
		return v
	}
	ip, err := resolveHost(ctx, host)
	if err != nil {
		return fail("", "домен не найден")
	}
	if old.fresh() && old.Info.IP == ip {
		return fail(ip, "")
	}
	addr := net.ParseIP(ip)
	if addr == nil || addr.IsPrivate() || !addr.IsGlobalUnicast() {
		return cachedGeo{err: "адрес из домашней сети", Info: &GeoInfo{IP: ip}}
	}
	var found *GeoInfo
	for _, p := range paths {
		if p.dead.Load() || ctx.Err() != nil {
			continue
		}
		c, cancel := context.WithTimeout(ctx, geoTryTimeout)
		g, err := lookupGeo(c, p.hc, ip)
		cancel()
		if errors.Is(err, errGeoOffline) {
			p.dead.Store(true)
		}
		if err == nil {
			found = g
			break
		}
	}
	if found == nil || found.ISP == "" {
		asn, isp := base.owner(addr)
		if isp != "" {
			if found == nil {
				found = &GeoInfo{Source: asnSource}
				if old.Info != nil && old.Info.IP == ip { // страна и город известны с прошлого раза
					*found = *old.Info
					found.Source = asnSource
				}
			}
			found.ISP, found.ASN = isp, asn
		}
	}
	if found == nil {
		return fail(ip, "не удалось определить страну")
	}
	found.IP = ip
	return cachedGeo{Info: found, At: time.Now(), checked: time.Now()}
}

func resolveHost(ctx context.Context, host string) (string, error) {
	if ip := net.ParseIP(host); ip != nil {
		return ip.String(), nil
	}
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip", host)
	if err != nil || len(ips) == 0 {
		return "", fmt.Errorf("не найден")
	}
	for _, ip := range ips {
		if ip.To4() != nil {
			return ip.String(), nil
		}
	}
	return ips[0].String(), nil
}

// ---------- база владельцев адресов ----------

// Открытая база IPtoASN (общественное достояние, PDDL; сборка sapics/ip-location-db, 11 МБ).
// Скачивается, только если сервисы не ответили, и читается на месте.
var asnDBURL = "https://github.com/sapics/ip-location-db/releases/download/latest/iptoasn-asn.mmdb"

const (
	asnSource = "IPtoASN"
	asnMaxAge = 90 * 24 * time.Hour
	asnLimit  = 64 << 20
)

// asnFetching и asnRetry — одна загрузка на программу; после неудачи — пауза.
var (
	asnFetching atomic.Bool
	asnRetry    atomic.Int64
)

// asnBase открывается на время одного запроса: держать 11 МБ в памяти незачем.
type asnBase struct {
	path string
	once sync.Once
	mu   sync.Mutex
	db   *mmdb
}

// owner — номер сети и её владелец. Пусто — базы ещё нет (скачивается) или адреса в ней нет.
func (b *asnBase) owner(ip net.IP) (asn, name string) {
	b.once.Do(func() {
		if raw, err := os.ReadFile(b.path); err == nil {
			b.db, _ = openMMDB(raw)
		}
		st, err := os.Stat(b.path)
		if b.db == nil || err != nil || time.Since(st.ModTime()) > asnMaxAge {
			b.fetch()
		}
	})
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.db == nil {
		return "", ""
	}
	defer func() {
		if recover() != nil { // повреждённая база не должна уронить Naivka
			b.db, asn, name = nil, "", ""
		}
	}()
	v, err := b.db.lookup(ip)
	m, ok := v.(map[string]any)
	if err != nil || !ok {
		return "", ""
	}
	if n, ok := m["autonomous_system_number"].(uint64); ok && n > 0 {
		asn = fmt.Sprintf("AS%d", n)
	}
	org, _ := m["autonomous_system_organization"].(string)
	return asn, asnOwner(org)
}

func (b *asnBase) fetch() {
	if time.Now().Unix() < asnRetry.Load() || !asnFetching.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer asnFetching.Store(false)
		asnRetry.Store(time.Now().Add(10 * time.Minute).Unix())
		raw, err := downloadBytes(asnDBURL, asnLimit, nil)
		if err != nil {
			return
		}
		if _, err := openMMDB(raw); err != nil { // только проверенный файл заменяет прежний
			return
		}
		if os.MkdirAll(filepath.Dir(b.path), 0o700) != nil {
			return
		}
		if os.WriteFile(b.path+".part", raw, 0o600) != nil || os.Rename(b.path+".part", b.path) != nil {
			os.Remove(b.path + ".part")
		}
	}()
}

// asnOwner убирает метку сети, с которой начинается каждая запись базы:
// «HETZNER-AS Hetzner Online GmbH» → «Hetzner Online GmbH», «GOOGLE - Google LLC» → «Google LLC».
func asnOwner(s string) string {
	s = strings.TrimSpace(s)
	if left, right, ok := strings.Cut(s, " - "); ok && (!strings.Contains(left, " ") || strings.EqualFold(left, right)) {
		return strings.TrimSpace(right)
	}
	if _, rest, ok := strings.Cut(s, " "); ok {
		return strings.TrimSpace(rest)
	}
	return strings.Trim(s, "-")
}
