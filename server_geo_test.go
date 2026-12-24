package main

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// geoServices подменяет сервисы геолокации: answer получает адрес и возвращает код и тело.
func geoServices(t *testing.T, answer func(ip string) (int, string)) *atomic.Int32 {
	t.Helper()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		code, body := answer(strings.TrimPrefix(r.URL.Path, "/"))
		w.WriteHeader(code)
		fmt.Fprint(w, body)
	}))
	old, oldURL := geoProviders, asnDBURL
	one := old[0]
	one.url = func(ip string) string { return srv.URL + "/" + ip }
	geoProviders = []geoProvider{one}
	asnDBURL = srv.URL + "/нет-базы"
	asnRetry.Store(time.Now().Add(time.Hour).Unix()) // сама по себе база не скачивается
	t.Cleanup(func() { geoProviders, asnDBURL = old, oldURL; asnRetry.Store(0); srv.Close() })
	return &calls
}

const geoHetzner = `{"success":true,"ip":"x","country":"Германия","country_code":"DE","city":"Нюрнберг","connection":{"asn":24940,"org":"Hetzner","isp":"Hetzner Online GmbH"}}`

func geoApp(dir string, hosts ...string) *App {
	a := &App{dir: dir, core: &Core{}, settings: &Settings{}}
	for i, h := range hosts {
		a.settings.Servers = append(a.settings.Servers, Server{ID: fmt.Sprint(i), Host: h})
	}
	return a
}

func serverGeoOf(t *testing.T, a *App) map[string]geoResult {
	t.Helper()
	v, err := a.apiServerGeo(nil)
	if err != nil {
		t.Fatal(err)
	}
	return v.(map[string]geoResult)
}

// Хостинг хранится между запусками и не пропадает, когда сервисы молчат.
func TestServerGeoKept(t *testing.T) {
	code := http.StatusServiceUnavailable
	calls := geoServices(t, func(string) (int, string) { return code, geoHetzner })
	dir := t.TempDir()

	// Первый запуск без связи: ответа нет, но и сбой не запоминается.
	a := geoApp(dir, "5.9.0.1", "5.9.0.1", "192.168.1.5")
	r := serverGeoOf(t, a)
	if r["0"].Error == "" || r["0"].Info.ISP != "" || r["2"].Error != "адрес из домашней сети" {
		t.Fatalf("%+v", r)
	}
	if calls.Load() != 1 {
		t.Fatal("частный адрес и повтор хоста не отправляются:", calls.Load())
	}
	code = http.StatusOK
	if r = serverGeoOf(t, a); r["0"].Info.ISP != "Hetzner Online GmbH" || r["1"].Info.ASN != "AS24940" || r["0"].Error != "" {
		t.Fatalf("после неудачи нужно спросить снова: %+v", r["0"])
	}
	// Следующий запуск: всё из файла, сервисы не нужны.
	code = http.StatusTooManyRequests
	calls.Store(0)
	b := geoApp(dir, "5.9.0.1")
	if r = serverGeoOf(t, b); r["0"].Info == nil || r["0"].Info.City != "Нюрнберг" || calls.Load() != 0 {
		t.Fatalf("%+v, запросов %d", r["0"], calls.Load())
	}
	// Запись устарела, а сервисы молчат — прежний ответ остаётся.
	c, _ := b.geo.get(dir, "5.9.0.1")
	c.At, c.checked = time.Now().Add(-2*geoKeep), time.Time{}
	b.geo.put("5.9.0.1", c)
	if r = serverGeoOf(t, b); r["0"].Info.ISP != "Hetzner Online GmbH" || r["0"].Error != "" || calls.Load() != 1 {
		t.Fatalf("%+v, запросов %d", r["0"], calls.Load())
	}
	// Удалённый сервер из файла уходит.
	code = http.StatusOK
	serverGeoOf(t, geoApp(dir, "5.9.0.2"))
	raw, err := os.ReadFile(geoCachePath(dir))
	if err != nil || strings.Contains(string(raw), "5.9.0.1") || !strings.Contains(string(raw), "5.9.0.2") {
		t.Fatal(err, string(raw))
	}
	// Испорченный файл — просто нет ответа.
	_ = os.WriteFile(geoCachePath(dir), []byte("{"), 0o600)
	if r = serverGeoOf(t, geoApp(dir, "5.9.0.3")); r["0"].Info.ISP == "" {
		t.Fatalf("%+v", r)
	}
}

// Не ответил путь через сервер — берётся прямой; мёртвый путь остальные серверы не ждут.
func TestServerGeoPaths(t *testing.T) {
	geoServices(t, func(string) (int, string) { return 200, geoHetzner })
	var tried atomic.Int32
	dead := &geoPath{hc: &http.Client{Transport: scoreTransport(func(*http.Request) (*http.Response, error) {
		tried.Add(1)
		return nil, errors.New("обрыв")
	})}}
	paths := []*geoPath{dead, {hc: http.DefaultClient}}
	for i := 0; i < 3; i++ {
		v := serverGeo(context.Background(), "5.9.0.1", cachedGeo{}, paths, &asnBase{path: filepath.Join(t.TempDir(), "нет")})
		if !v.known() || v.Info.IP != "5.9.0.1" {
			t.Fatalf("%+v", v)
		}
	}
	if tried.Load() != 1 {
		t.Fatal(tried.Load())
	}
	// «Про этот адрес ничего не знаю» — не повод бросать путь.
	geoServices(t, func(string) (int, string) { return 200, `{"success":false,"message":"reserved"}` })
	p := &geoPath{hc: http.DefaultClient}
	if v := serverGeo(context.Background(), "5.9.0.1", cachedGeo{}, []*geoPath{p}, &asnBase{path: "нет"}); v.known() || v.err == "" || p.dead.Load() {
		t.Fatalf("%+v", v)
	}
}

// Сервисы молчат или не назвали хостинг — владелец берётся из базы на диске.
func TestServerGeoFromBase(t *testing.T) {
	path := filepath.Join(t.TempDir(), "asn.mmdb")
	if err := os.WriteFile(path, tinyASN("HETZNER-AS Hetzner Online GmbH", 24940), 0o600); err != nil {
		t.Fatal(err)
	}
	geoServices(t, func(string) (int, string) { return 429, "" })
	paths := func() []*geoPath { return []*geoPath{{hc: http.DefaultClient}} }
	v := serverGeo(context.Background(), "5.9.0.1", cachedGeo{}, paths(), &asnBase{path: path})
	if !v.known() || v.Info.ISP != "Hetzner Online GmbH" || v.Info.ASN != "AS24940" || v.Info.Source != asnSource {
		t.Fatalf("%+v %+v", v, v.Info)
	}
	if v.At = time.Now().Add(-2 * geoKeepASN); v.fresh() {
		t.Fatal("ответ базы беднее: через сутки сервис спрашивают снова")
	}
	geoServices(t, func(string) (int, string) {
		return 200, `{"success":true,"country_code":"DE","city":"Нюрнберг","connection":{}}`
	})
	if v = serverGeo(context.Background(), "5.9.0.1", cachedGeo{}, paths(), &asnBase{path: path}); v.Info.City != "Нюрнберг" || v.Info.ISP != "Hetzner Online GmbH" {
		t.Fatalf("%+v", v.Info)
	}
	// Повреждённая база не роняет программу.
	b, _ := os.ReadFile(path)
	_ = os.WriteFile(path, b[:len(b)/2], 0o600)
	if asn, name := (&asnBase{path: path}).owner(net.ParseIP("5.9.0.1")); asn != "" || name != "" {
		t.Fatal(asn, name)
	}
}

func TestASNOwner(t *testing.T) {
	for in, want := range map[string]string{
		"HETZNER-AS Hetzner Online GmbH":                     "Hetzner Online GmbH",
		"GOOGLE - Google LLC":                                "Google LLC",
		"TimeWeb-AS JSC \"TIMEWEB\"":                         "JSC \"TIMEWEB\"",
		"AS12876 Scaleway SAS":                               "Scaleway SAS",
		"Orange Cameroun SA - Orange Cameroun SA":            "Orange Cameroun SA",
		"AS269427 - ONSTARK SISTEMAS INTELIGENTES LTDA -EPP": "ONSTARK SISTEMAS INTELIGENTES LTDA -EPP",
		"RENATER": "RENATER", "-": "", "": "",
	} {
		if got := asnOwner(in); got != want {
			t.Errorf("%q → %q, нужно %q", in, got, want)
		}
	}
}

// tinyASN — база MMDB из одного узла: любой адрес принадлежит одной сети.
func tinyASN(org string, asn uint32) []byte {
	str := func(s string) []byte {
		if len(s) < 29 {
			return append([]byte{2<<5 | byte(len(s))}, s...)
		}
		return append([]byte{2<<5 | 29, byte(len(s) - 29)}, s...)
	}
	num := func(v uint32) []byte { return binary.BigEndian.AppendUint32([]byte{6<<5 | 4}, v) }
	b := []byte{0, 0, 17, 0, 0, 17} // обе ветки → запись 0 (1 узел + 16 байт разделителя)
	b = append(b, make([]byte, 16)...)
	b = append(b, 7<<5|2)
	b = append(append(b, str("autonomous_system_number")...), num(asn)...)
	b = append(append(b, str("autonomous_system_organization")...), str(org)...)
	b = append(b, mmdbMarker...)
	b = append(b, 7<<5|3)
	for _, kv := range []struct {
		k string
		v uint32
	}{{"node_count", 1}, {"record_size", 24}, {"ip_version", 4}} {
		b = append(append(b, str(kv.k)...), num(kv.v)...)
	}
	return b
}

// Настоящая база: NAIVKA_ASN=путь к iptoasn-asn.mmdb.
func TestASNBaseReal(t *testing.T) {
	p := os.Getenv("NAIVKA_ASN")
	if p == "" {
		t.Skip("NAIVKA_ASN не задан")
	}
	b := &asnBase{path: p}
	for ip, want := range map[string]string{"5.9.0.1": "Hetzner Online GmbH", "2a01:4f8::1": "Hetzner Online GmbH", "134.122.0.1": "DigitalOcean, LLC"} {
		if _, name := b.owner(net.ParseIP(ip)); name != want {
			t.Errorf("%s → %q", ip, name)
		}
	}
}
