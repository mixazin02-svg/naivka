package main

// Простой режим: одна кнопка и выбор «Обход блокировок / VPN / Оба». Новой сетевой логики нет —
// выбор включает то, что уже есть: «Только zapret», zapret вместе с сервером и переход на рабочий
// сервер. Перед включением запоминаются прежние значения этих настроек, при выходе в обычный режим
// они возвращаются. Сервер (или автовыбор) и автоподключение человек выбирает сам и в простом режиме:
// его выбор при выходе остаётся.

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
	ZapretOnly bool `json:"zapretOnly"`
	Zapret     bool `json:"zapret"`
	Failover   bool `json:"failover"`
	// Selected — выбор сервера до 2.45.0: тогда простой режим всегда ставил автовыбор. Теперь
	// выбор не трогается, и поле пустое; старый снимок возвращает выбор, если остался автовыбор.
	Selected    string `json:"selected"`
	AutoConnect bool   `json:"autoConnect"`
	Routing     string `json:"routing"`
}

func simpleSnapshot(s *Settings) *SimpleSaved {
	return &SimpleSaved{ZapretOnly: s.ZapretOnly, Zapret: s.Zapret.Enabled, Failover: s.Failover,
		AutoConnect: s.AutoConnect, Routing: s.Routing}
}

// simpleTransition переносит запомненные настройки из прежних (prev) в новые (ns): при входе в
// простой режим запоминает, при выходе возвращает. Окно не может их подменить: берутся с диска.
func simpleTransition(prev, ns *Settings) {
	switch {
	case ns.Simple.Enabled && !prev.Simple.Enabled:
		ns.Simple.Saved = simpleSnapshot(prev)
		ns.AutoConnect = true // по умолчанию; выключить можно в настройках простого режима
	case ns.Simple.Enabled:
		ns.Simple.Saved = cloneSimpleSaved(prev.Simple.Saved)
	case prev.Simple.Enabled && prev.Simple.Saved != nil:
		v := prev.Simple.Saved
		ns.ZapretOnly, ns.Zapret.Enabled, ns.Failover, ns.Routing = v.ZapretOnly, v.Zapret, v.Failover, v.Routing
		// Автоподключение простой режим включает сам; выключил человек — так и остаётся.
		if prev.AutoConnect {
			ns.AutoConnect = v.AutoConnect
		}
		if v.Selected != "" && ns.Selected == "auto" && (v.Selected == "wl" || serverExists(ns, v.Selected)) {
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
	// Выбор сервера не трогаем: его проверяет общий normalize (удалённый сервер — автовыбор).
	s.Failover = true
	s.Routing = "ru-direct"
}
