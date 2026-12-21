package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"unicode"
)

// Приглашение — серверы одной ссылкой naivka://invite/…: друг открывает её (или вставляет всё сообщение
// в Naivka), подтверждает, и сервер готов. Внутри те же обычные ссылки на серверы.
//
// Такую ссылку может открыть любая страница или программа, поэтому сама по себе она ничего не меняет:
// Naivka показывает окно с адресами серверов, а добавляет только после «Добавить».

const (
	inviteScheme   = "naivka"
	invitePrefix   = "naivka://invite/"
	inviteMaxLinks = 20
	inviteMaxLen   = 24 << 10
	downloadPage   = "https://github.com/" + appRepo + "/releases/latest"
)

var inviteRe = regexp.MustCompile(`(?i)naivka://invite/([A-Za-z0-9_-]+)`)

type invitePayload struct {
	V      int      `json:"v"`
	Name   string   `json:"n,omitempty"`
	Links  []string `json:"l"`
	Simple bool     `json:"s,omitempty"`
}

func makeInvite(name string, links []string, simple bool) (string, error) {
	if len(links) == 0 {
		return "", errors.New("Нечем поделиться: выберите сервер")
	}
	if len(links) > inviteMaxLinks {
		return "", errors.New("В одно приглашение помещается не больше 20 серверов")
	}
	b, err := json.Marshal(invitePayload{V: 1, Name: cleanInviteName(name), Links: links, Simple: simple})
	if err != nil {
		return "", err
	}
	s := invitePrefix + base64.RawURLEncoding.EncodeToString(b)
	if len(s) > inviteMaxLen {
		return "", errors.New("Приглашение получилось слишком длинным — выберите меньше серверов")
	}
	return s, nil
}

// cleanInviteName — имя показывается в окне подтверждения: без переводов строк и невидимых знаков,
// которыми можно было бы подделать текст окна.
func cleanInviteName(s string) string {
	s = strings.Map(func(r rune) rune {
		if unicode.IsPrint(r) {
			return r
		}
		return -1
	}, strings.TrimSpace(s))
	if r := []rune(s); len(r) > 60 {
		s = string(r[:60])
	}
	return s
}

// parseInvite находит приглашение в тексте — в том числе в целом сообщении — и разбирает серверы.
func parseInvite(text string) (invitePayload, []Server, error) {
	var p invitePayload
	bad := errors.New("Приглашение повреждено: скопируйте сообщение целиком ещё раз")
	m := inviteRe.FindStringSubmatch(text)
	if m == nil || len(m[1]) > inviteMaxLen {
		return p, nil, bad
	}
	b, err := base64.RawURLEncoding.DecodeString(m[1])
	if err != nil || json.Unmarshal(b, &p) != nil {
		return p, nil, bad
	}
	if p.V != 1 {
		return p, nil, errors.New("Приглашение сделано в более новой Naivka — обновите программу")
	}
	if len(p.Links) == 0 || len(p.Links) > inviteMaxLinks {
		return p, nil, bad
	}
	p.Name = cleanInviteName(p.Name)
	servers, errs, _ := parseShareLinksNotes(strings.Join(p.Links, "\n"))
	if len(servers) == 0 {
		if len(errs) > 0 {
			return p, nil, errors.New("В приглашении нет подходящих серверов")
		}
		return p, nil, bad
	}
	return p, servers, nil
}

// expandInvites: приглашение, вставленное туда, где ждут ссылки на серверы, превращается в эти ссылки.
func expandInvites(text string) string {
	if !inviteRe.MatchString(text) {
		return text
	}
	p, _, err := parseInvite(text)
	if err != nil {
		return text
	}
	return strings.Join(p.Links, "\n")
}

type inviteServer struct {
	Name  string `json:"name"`
	Host  string `json:"host"`
	Proto string `json:"proto"`
	Known bool   `json:"known"` // такой сервер уже есть
}

type inviteView struct {
	ID      string         `json:"id"`
	Name    string         `json:"name"`
	Simple  bool           `json:"simple"`
	Servers []inviteServer `json:"servers"`
}

type pendingInvite struct {
	view    inviteView
	servers []Server
}

func (a *App) openInvite(text string) (*inviteView, error) {
	p, servers, err := parseInvite(text)
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	known := map[string]bool{}
	for _, sv := range a.settings.Servers {
		known[subscriptionKey(sv)] = true
	}
	inv := &pendingInvite{servers: servers, view: inviteView{ID: randHex(8), Name: p.Name, Simple: p.Simple, Servers: []inviteServer{}}}
	for _, sv := range servers {
		inv.view.Servers = append(inv.view.Servers, inviteServer{Name: sv.Name, Host: sv.Host, Proto: protoTitle(sv), Known: known[subscriptionKey(sv)]})
	}
	a.invite = inv
	return &inv.view, nil
}

func (a *App) apiInviteMake(r *http.Request) (any, error) {
	var req struct {
		IDs    []string `json:"ids"`   // свои серверы
		Links  []string `json:"links"` // готовые ссылки (вход друга на своём сервере)
		Name   string   `json:"name"`
		Simple bool     `json:"simple"`
	}
	if err := decode(r, &req); err != nil {
		return nil, err
	}
	links := []string{}
	s := a.settingsCopy()
	for _, id := range req.IDs {
		for _, sv := range s.Servers {
			if sv.ID == id {
				links = append(links, ShareLink(sv))
			}
		}
	}
	links = append(links, req.Links...)
	inv, err := makeInvite(req.Name, links, req.Simple)
	if err != nil {
		return nil, err
	}
	if _, _, err := parseInvite(inv); err != nil { // друг не должен получить то, что не откроется
		return nil, err
	}
	return map[string]string{"invite": inv, "download": downloadPage}, nil
}

func (a *App) apiInviteOpen(r *http.Request) (any, error) {
	var req struct {
		Text string `json:"text"`
		Show bool   `json:"show"` // передано вторым запуском Naivka: показать окно
	}
	if err := decode(r, &req); err != nil {
		return nil, err
	}
	v, err := a.openInvite(req.Text)
	if req.Show {
		if err != nil {
			a.mon.Event("warn", err.Error(), true)
		}
		a.ui.Show()
	}
	return v, err
}

func (a *App) takeInvite(id string) *pendingInvite {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.invite == nil || a.invite.view.ID != id {
		return nil
	}
	inv := a.invite
	a.invite = nil
	return inv
}

func (a *App) apiInviteClose(r *http.Request) (any, error) {
	var req struct {
		ID     string `json:"id"`
		Accept bool   `json:"accept"`
	}
	if err := decode(r, &req); err != nil {
		return nil, err
	}
	inv := a.takeInvite(req.ID)
	if !req.Accept {
		return map[string]int{"added": 0}, nil
	}
	if inv == nil {
		return nil, errors.New("Приглашение уже закрыто — откройте ссылку ещё раз")
	}
	added, ns, err := a.addServers(inv.servers, true)
	if err != nil {
		return nil, err
	}
	return map[string]any{"added": added, "settings": ns}, nil
}
