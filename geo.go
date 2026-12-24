package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// GeoInfo — что внешний мир знает об адресе.
type GeoInfo struct {
	IP          string  `json:"ip"`
	Country     string  `json:"country"`
	CountryCode string  `json:"countryCode"`
	City        string  `json:"city"`
	ISP         string  `json:"isp"`
	ASN         string  `json:"asn"`
	Hosting     *bool   `json:"hosting,omitempty"` // адрес дата-центра (nil — неизвестно)
	Lat         float64 `json:"lat,omitempty"`     // примерные координаты (для карты в интерфейсе)
	Lon         float64 `json:"lon,omitempty"`
	Source      string  `json:"source"`
}

type geoProvider struct {
	name  string
	url   func(ip string) string // ip == "" — «мой адрес»
	parse func([]byte) (*GeoInfo, error)
}

// Только сервисы с HTTPS: запрос с вашим IP и адресами серверов не идёт открытым текстом —
// провайдер (и его оборудование блокировок) не видит, к каким серверам вы подключаетесь.
// ip-api.com бесплатно отвечает только по HTTP, поэтому его здесь нет.
var geoProviders = []geoProvider{
	{
		name: "ipwho.is",
		url:  func(ip string) string { return "https://ipwho.is/" + url.PathEscape(ip) + "?lang=ru" },
		parse: func(b []byte) (*GeoInfo, error) {
			var v struct {
				Success     bool    `json:"success"`
				Message     string  `json:"message"`
				IP          string  `json:"ip"`
				Country     string  `json:"country"`
				CountryCode string  `json:"country_code"`
				City        string  `json:"city"`
				Latitude    float64 `json:"latitude"`
				Longitude   float64 `json:"longitude"`
				Connection  struct {
					ASN json.Number `json:"asn"`
					Org string      `json:"org"`
					ISP string      `json:"isp"`
				} `json:"connection"`
			}
			if err := json.Unmarshal(b, &v); err != nil {
				return nil, err
			}
			if !v.Success {
				return nil, errors.New(v.Message)
			}
			g := &GeoInfo{IP: v.IP, Country: v.Country, CountryCode: v.CountryCode, City: v.City, ISP: v.Connection.ISP, Lat: v.Latitude, Lon: v.Longitude}
			if g.ISP == "" {
				g.ISP = v.Connection.Org
			}
			if s := v.Connection.ASN.String(); s != "" && s != "0" {
				g.ASN = "AS" + s
			}
			return g, nil
		},
	},
	{
		name: "ipinfo.io",
		url: func(ip string) string {
			if ip == "" {
				return "https://ipinfo.io/json"
			}
			return "https://ipinfo.io/" + url.PathEscape(ip) + "/json"
		},
		parse: func(b []byte) (*GeoInfo, error) {
			var v struct {
				IP      string `json:"ip"`
				City    string `json:"city"`
				Country string `json:"country"`
				Loc     string `json:"loc"` // «52.3740,4.8897»
				Org     string `json:"org"` // «AS13335 Cloudflare, Inc.»
			}
			if err := json.Unmarshal(b, &v); err != nil {
				return nil, err
			}
			if v.IP == "" {
				return nil, errors.New("пустой ответ")
			}
			g := &GeoInfo{IP: v.IP, CountryCode: v.Country, City: v.City, ISP: v.Org}
			if la, lo, ok := strings.Cut(v.Loc, ","); ok {
				g.Lat, _ = strconv.ParseFloat(la, 64)
				g.Lon, _ = strconv.ParseFloat(lo, 64)
			}
			if strings.HasPrefix(v.Org, "AS") {
				if i := strings.IndexByte(v.Org, ' '); i > 0 {
					g.ASN, g.ISP = v.Org[:i], v.Org[i+1:]
				}
			}
			return g, nil
		},
	},
}

// geoClient — HTTP-клиент: напрямую (proxyPort == 0) или через служебный вход sing-box.
func geoClient(proxyPort int) *http.Client {
	// Клиент одноразовый: без keep-alive соединение закрывается сразу, а не висит в пуле, который больше никто не возьмёт.
	tr := &http.Transport{Proxy: nil, TLSHandshakeTimeout: 8 * time.Second, DisableKeepAlives: true}
	if proxyPort > 0 {
		u, _ := url.Parse(fmt.Sprintf("http://127.0.0.1:%d", proxyPort))
		tr.Proxy = http.ProxyURL(u)
	}
	return &http.Client{Timeout: 10 * time.Second, Transport: tr}
}

// errGeoOffline — ни один сервис не ответил: дело в связи, а не в адресе.
var errGeoOffline = errors.New("сервисы не отвечают")

func lookupGeo(ctx context.Context, hc *http.Client, ip string) (*GeoInfo, error) {
	var errs []string
	offline := true
	for _, p := range geoProviders {
		req, _ := http.NewRequestWithContext(ctx, "GET", p.url(ip), nil)
		req.Header.Set("User-Agent", "Naivka")
		resp, err := hc.Do(req)
		if err != nil {
			errs = append(errs, p.name+": "+humanErr(err))
			continue
		}
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		resp.Body.Close()
		if resp.StatusCode != 200 {
			errs = append(errs, fmt.Sprintf("%s: %s", p.name, resp.Status))
			continue
		}
		g, err := p.parse(body)
		if err != nil {
			offline = false
			errs = append(errs, p.name+": "+err.Error())
			continue
		}
		g.Source = p.name
		return g, nil
	}
	if offline {
		return nil, fmt.Errorf("не удалось определить адрес (%s): %w", strings.Join(errs, "; "), errGeoOffline)
	}
	return nil, errors.New("не удалось определить адрес (" + strings.Join(errs, "; ") + ")")
}

type geoResult struct {
	Info  *GeoInfo `json:"info,omitempty"`
	Error string   `json:"error,omitempty"`
}

// MyIP: как сайты видят вас напрямую и через сервер.
func (a *App) apiIP(*http.Request) (any, error) {
	directPort, proxyPort := a.core.ProbePorts()
	running := a.core.Running()
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()

	out := map[string]any{"running": running}
	var wg sync.WaitGroup
	var mu sync.Mutex
	run := func(key string, port int) {
		defer wg.Done()
		g, err := lookupGeo(ctx, geoClient(port), "")
		r := geoResult{Info: g}
		if err != nil {
			r.Error = err.Error()
		}
		mu.Lock()
		out[key] = r
		mu.Unlock()
	}
	wg.Add(1)
	go run("direct", directPort) // при отключении directPort == 0 — просто напрямую
	if running && proxyPort > 0 {
		wg.Add(1)
		go run("proxy", proxyPort)
	}
	wg.Wait()
	return out, nil
}
