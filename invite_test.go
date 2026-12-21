package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func inviteApp(t *testing.T) *App {
	a, _ := qualityApp(t)
	a.core.running = false
	a.settings.Servers = nil
	return a
}

func TestInviteRoundTrip(t *testing.T) {
	a := inviteApp(t)
	link := "vless://11111111-2222-3333-4444-555555555555@vps.example:443?security=reality&pbk=Y2hlY2tjaGVja2NoZWNrY2hlY2tjaGVja2NoZWNrMTI&sid=ab&sni=www.example.com&fp=chrome&flow=xtls-rprx-vision&type=tcp#VPS"
	inv, err := makeInvite("Аня\n\u202eзлой текст", []string{link}, true)
	if err != nil {
		t.Fatal(err)
	}
	// Мессенджер отдаёт сообщение целиком, с текстом вокруг.
	v, err := a.openInvite("Приглашение\n1. Скачайте: https://github.com/x/y\n" + inv + "\nудачи!")
	if err != nil {
		t.Fatal(err)
	}
	if v.Name != "Анязлой текст" || !v.Simple || len(v.Servers) != 1 || v.Servers[0].Host != "vps.example" || v.Servers[0].Known {
		t.Fatalf("%+v", v)
	}
	if len(a.settingsCopy().Servers) != 0 {
		t.Fatal("сервер добавлен без подтверждения")
	}
	closeInvite := func(id string, accept bool) (any, error) {
		b, _ := json.Marshal(map[string]any{"id": id, "accept": accept})
		return a.apiInviteClose(httptest.NewRequest("POST", "/api/invite/close", strings.NewReader(string(b))))
	}
	if _, err := closeInvite("чужой", true); err == nil {
		t.Fatal("принято чужое приглашение")
	}
	if _, err := closeInvite(v.ID, true); err != nil {
		t.Fatal(err)
	}
	s := a.settingsCopy()
	if len(s.Servers) != 1 || s.Servers[0].PublicKey == "" || s.Servers[0].Name != "VPS" {
		t.Fatalf("%+v", s.Servers)
	}
	if _, err := closeInvite(v.ID, true); err == nil {
		t.Fatal("приглашение принято второй раз")
	}
	// То же приглашение снова — сервер не повторяется.
	v, _ = a.openInvite(inv)
	if !v.Servers[0].Known {
		t.Fatal("не видно, что сервер уже есть")
	}
	_, _ = closeInvite(v.ID, true)
	if len(a.settingsCopy().Servers) != 1 {
		t.Fatal("сервер добавлен дважды")
	}
	// Вставлено в обычное поле для ссылок.
	if got := expandInvites("текст " + inv); got != link {
		t.Fatal(got)
	}
}

func TestInviteRejectsBad(t *testing.T) {
	enc := func(v any) string {
		b, _ := json.Marshal(v)
		return invitePrefix + base64.RawURLEncoding.EncodeToString(b)
	}
	many := make([]string, inviteMaxLinks+1)
	for i := range many {
		many[i] = "trojan://p@h.example:443"
	}
	for name, text := range map[string]string{
		"пусто": "", "мусор": invitePrefix + "%%%", "не JSON": invitePrefix + "aGVsbG8", "нет ссылок": enc(invitePayload{V: 1}),
		"новая версия": enc(invitePayload{V: 2, Links: []string{"trojan://p@h.example:443"}}), "много": enc(invitePayload{V: 1, Links: many}),
		"не сервер": enc(invitePayload{V: 1, Links: []string{"file:///etc/passwd", "https://evil.example/sub"}}),
	} {
		if _, sv, err := parseInvite(text); err == nil {
			t.Errorf("%s: принято %+v", name, sv)
		}
	}
	if _, err := makeInvite("", nil, false); err == nil {
		t.Error("пустое приглашение")
	}
}

func TestStartArgs(t *testing.T) {
	args, inv := startArgs([]string{"--invite", invitePrefix + "QUJD", "--replace", "--connect"})
	if len(args) != 0 || inv != invitePrefix+"QUJD" {
		t.Fatalf("ссылка подставила ключи запуска: %v %q", args, inv)
	}
	args, inv = startArgs([]string{"--no-elevate", "--replace", "--invite", invitePrefix + "QUJD"})
	if !args["--no-elevate"] || !args["--replace"] || len(args) != 2 || inv == "" {
		t.Fatalf("%v %q", args, inv)
	}
	if _, inv = startArgs([]string{"--invite", `naivka://settings/reset" --replace`}); inv != "" {
		t.Fatal(inv)
	}
	if _, inv = startArgs([]string{"--invite"}); inv != "" {
		t.Fatal(inv)
	}
}
