package main

import "testing"

func simpleSave(prev, ns *Settings) *Settings {
	mergeSubscriptionSettings(ns, prev)
	simpleTransition(prev, ns)
	ns.normalize()
	return ns
}

func TestSimpleModeRoundTrip(t *testing.T) {
	prev := DefaultSettings()
	prev.Servers = []Server{{ID: "s1", Type: "naive", Host: "a.example.com", Port: 443, Username: "u", Password: "p"}}
	prev.Selected, prev.Failover, prev.AutoConnect, prev.Routing = "s1", false, false, "global"
	prev.ZapretOnly, prev.Zapret.Enabled = false, false
	prev.normalize()

	// Вход: окно присылает только «включить» и выбор.
	ns := prev.clone()
	ns.Simple = SimpleSettings{Enabled: true, Use: simpleBoth}
	on := simpleSave(prev, ns)
	if on.Simple.Saved == nil || on.Simple.Saved.Routing != "global" || on.Simple.Saved.AutoConnect {
		t.Fatalf("прежние настройки не запомнены: %+v", on.Simple.Saved)
	}
	// Выбранный сервер остаётся выбранным: теперь его видно и можно сменить в простом режиме.
	if !on.Zapret.Enabled || on.ZapretOnly || !on.Failover || !on.AutoConnect || on.Selected != "s1" || on.Routing != "ru-direct" {
		t.Fatalf("«Оба»: %+v", on)
	}

	// Окно не может подменить запомненное.
	fake := on.clone()
	fake.Simple.Use = simpleZapret
	fake.Simple.Saved = &SimpleSaved{Selected: "evil", Routing: "ru-direct", Failover: true}
	z := simpleSave(on, fake)
	if z.Simple.Saved.Selected != "" || z.Simple.Saved.Routing != "global" || !z.ZapretOnly {
		t.Fatalf("«Только zapret» или подмена: %+v %+v", z.Simple.Saved, z)
	}
	vpn := z.clone()
	vpn.Simple.Use = simpleVPN
	v := simpleSave(z, vpn)
	if v.ZapretOnly || v.Zapret.Enabled {
		t.Fatalf("«VPN»: zapretOnly=%v zapret=%v", v.ZapretOnly, v.Zapret.Enabled)
	}

	// Выход: всё как было до простого режима.
	off := v.clone()
	off.Simple.Enabled = false
	back := simpleSave(v, off)
	if back.Simple.Saved != nil || back.Simple.Use != "" || back.Selected != "s1" || back.Failover || back.AutoConnect || back.Routing != "global" || back.ZapretOnly || back.Zapret.Enabled {
		t.Fatalf("настройки не вернулись: %+v", back)
	}
}

// Без серверов простой режим начинает с zapret; удалённый за это время сервер не возвращается.
func TestSimpleModeDefaultsAndMissingServer(t *testing.T) {
	prev := DefaultSettings()
	prev.normalize()
	ns := prev.clone()
	ns.Simple.Enabled = true
	on := simpleSave(prev, ns)
	if on.Simple.Use != simpleZapret || !on.ZapretOnly {
		t.Fatalf("без серверов: %+v", on.Simple)
	}
	on.Simple.Saved.Selected = "gone" // снимок 2.44.0 с удалённым сервером
	off := on.clone()
	off.Simple.Enabled = false
	if back := simpleSave(on, off); back.Selected != "auto" {
		t.Fatalf("исчезнувший сервер выбран: %q", back.Selected)
	}
	// В «Только zapret» кнопка сама включает и выключает zapret — режим это не трогает.
	z := on.clone()
	z.Zapret.Enabled = false
	if z.normalize(); z.Zapret.Enabled {
		t.Fatal("простой режим включил zapret без кнопки")
	}
}

// Выбор сервера и автоподключения в простом режиме — выбор человека: при выходе он остаётся.
// Снимок 2.44.0 (тогда простой режим всегда ставил автовыбор) возвращает прежний сервер.
func TestSimpleModeKeepsOwnChoices(t *testing.T) {
	prev := DefaultSettings()
	prev.Servers = []Server{
		{ID: "s1", Type: "naive", Host: "a.example.com", Port: 443, Username: "u", Password: "p"},
		{ID: "s2", Type: "naive", Host: "b.example.com", Port: 443, Username: "u", Password: "p"},
	}
	prev.Selected, prev.AutoConnect = "auto", true
	prev.normalize()
	ns := prev.clone()
	ns.Simple = SimpleSettings{Enabled: true, Use: simpleVPN}
	on := simpleSave(prev, ns)

	pick := on.clone()
	pick.Selected, pick.AutoConnect = "s2", false
	mid := simpleSave(on, pick)
	if mid.Selected != "s2" || mid.AutoConnect {
		t.Fatalf("простой режим не дал выбрать: selected=%q autoConnect=%v", mid.Selected, mid.AutoConnect)
	}
	gone := mid.clone()
	gone.Servers = gone.Servers[:1] // выбранный s2 удалили
	if g := simpleSave(mid, gone); g.Selected != "auto" {
		t.Fatalf("удалённый сервер выбран: %q", g.Selected)
	}
	off := mid.clone()
	off.Simple.Enabled = false
	if back := simpleSave(mid, off); back.Selected != "s2" || back.AutoConnect {
		t.Fatalf("выбор человека потерян: selected=%q autoConnect=%v", back.Selected, back.AutoConnect)
	}

	old := on.clone()
	old.Selected = "auto"
	old.Simple.Saved = &SimpleSaved{Selected: "s1", AutoConnect: false, Routing: "ru-direct", Failover: true}
	off2 := old.clone()
	off2.Simple.Enabled = false
	if back := simpleSave(old, off2); back.Selected != "s1" || back.AutoConnect {
		t.Fatalf("снимок 2.44.0 не вернулся: selected=%q autoConnect=%v", back.Selected, back.AutoConnect)
	}
}

// Простой режим сам по себе ядро не перезапускает.
func TestSimpleModeFingerprint(t *testing.T) {
	a := DefaultSettings()
	a.Simple = SimpleSettings{Enabled: true, Use: simpleVPN}
	b := a.clone()
	b.Simple.Saved = &SimpleSaved{Selected: "x"}
	if a.fingerprint() != b.fingerprint() {
		t.Fatal("запомненные настройки влияют на ядро")
	}
}
