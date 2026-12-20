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
	if on.Simple.Saved == nil || on.Simple.Saved.Selected != "s1" || on.Simple.Saved.Routing != "global" {
		t.Fatalf("прежние настройки не запомнены: %+v", on.Simple.Saved)
	}
	if !on.Zapret.Enabled || on.ZapretOnly || !on.Failover || !on.AutoConnect || on.Selected != "auto" || on.Routing != "ru-direct" {
		t.Fatalf("«Оба»: %+v", on)
	}

	// Окно не может подменить запомненное.
	fake := on.clone()
	fake.Simple.Use = simpleZapret
	fake.Simple.Saved = &SimpleSaved{Selected: "evil", Routing: "ru-direct", Failover: true}
	z := simpleSave(on, fake)
	if z.Simple.Saved.Selected != "s1" || !z.ZapretOnly {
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
	on.Simple.Saved.Selected = "gone"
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
