package main

// Простой режим: одна кнопка и выбор «Обход блокировок / VPN / Оба». Новой сетевой логики нет —
// выбор включает то, что уже есть: «Только zapret», zapret вместе с сервером, автовыбор сервера и
// переход на рабочий. Перед включением запоминаются прежние значения этих настроек, при выходе
// в обычный режим они возвращаются.

const (
	simpleZapret = "zapret" // только zapret, без сервера
	simpleVPN    = "vpn"    // только сервер
	simpleBoth   = "both"   // zapret для своих сайтов, сервер для остального
)

type SimpleSettings struct {
	Enabled bool         `json:"enabled"`
	Use     string       `json:"use,omitempty"`
	Saved   *SimpleSaved `json:"saved,omitempty"` // настройки обычного режима, вернутся при выходе
}

// SimpleSaved — то, что простой режим меняет сам.
type SimpleSaved struct {
	ZapretOnly  bool   `json:"zapretOnly"`
	Zapret      bool   `json:"zapret"`
	Failover    bool   `json:"failover"`
	Selected    string `json:"selected"`
	AutoConnect bool   `json:"autoConnect"`
	Routing     string `json:"routing"`
}

func simpleSnapshot(s *Settings) *SimpleSaved {
	return &SimpleSaved{ZapretOnly: s.ZapretOnly, Zapret: s.Zapret.Enabled, Failover: s.Failover,
		Selected: s.Selected, AutoConnect: s.AutoConnect, Routing: s.Routing}
}

// simpleTransition переносит запомненные настройки из прежних (prev) в новые (ns): при входе в
// простой режим запоминает, при выходе возвращает. Окно не может их подменить: берутся с диска.
func simpleTransition(prev, ns *Settings) {
	switch {
	case ns.Simple.Enabled && !prev.Simple.Enabled:
		ns.Simple.Saved = simpleSnapshot(prev)
	case ns.Simple.Enabled:
		ns.Simple.Saved = cloneSimpleSaved(prev.Simple.Saved)
	case prev.Simple.Enabled && prev.Simple.Saved != nil:
		v := prev.Simple.Saved
		ns.ZapretOnly, ns.Zapret.Enabled, ns.Failover, ns.AutoConnect, ns.Routing = v.ZapretOnly, v.Zapret, v.Failover, v.AutoConnect, v.Routing
		ns.Selected = "auto"
		if v.Selected == "wl" || serverExists(ns, v.Selected) {
			ns.Selected = v.Selected
		}
		ns.Simple.Saved = nil
	default:
		ns.Simple.Saved = nil
	}
}

func cloneSimpleSaved(v *SimpleSaved) *SimpleSaved {
	if v == nil {
		return nil
	}
	c := *v
	return &c
}

func serverExists(s *Settings, id string) bool {
	for _, sv := range s.Servers {
		if sv.ID == id {
			return true
		}
	}
	return false
}

// normalizeSimple выставляет то, что в простом режиме решает Naivka, а не человек.
func (s *Settings) normalizeSimple() {
	if !s.Simple.Enabled {
		s.Simple.Use = ""
		return
	}
	switch s.Simple.Use {
	case simpleZapret, simpleVPN, simpleBoth:
	default:
		s.Simple.Use = simpleBoth
		if len(s.Servers) == 0 {
			s.Simple.Use = simpleZapret
		}
	}
	s.ZapretOnly = s.Simple.Use == simpleZapret
	switch s.Simple.Use {
	case simpleVPN:
		s.Zapret.Enabled = false
	case simpleBoth:
		s.Zapret.Enabled = true
	} // «Только zapret»: Zapret.Enabled — это и есть «включено/выключено», его меняет кнопка
	if s.Selected != "wl" {
		s.Selected = "auto"
	}
	s.Failover = true
	s.AutoConnect = true
	s.Routing = "ru-direct"
}
