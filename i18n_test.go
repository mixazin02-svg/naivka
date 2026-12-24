package main

import "testing"

// Словарь общий со страницей: точные фразы, образцы с подстановками и склеенные строки.
func TestTranslator(t *testing.T) {
	tr := loadTranslator()
	if len(tr.exact) < 500 || len(tr.patterns) < 100 {
		t.Fatalf("dictionary not loaded: %d exact, %d patterns", len(tr.exact), len(tr.patterns))
	}
	cases := map[string]string{
		"Подключено":         "Connected",
		"Naivka: подключено": "Naivka: connected",
		"Порт локального прокси сменён на 2081":                                      "Local proxy port changed to 2081",
		"zapret включён: стратегия «general (ALT)»":                                  "zapret on: strategy “general (ALT)”",
		"Ядро упало: exit status 1":                                                  "The core crashed: exit status 1",
		"Discord не открывается через zapret. Попробуйте подобрать стратегию заново": "Discord doesn't open through zapret. Try picking a strategy again",
		"Сервер «NL» пропущен: новый Xray не пускает VLESS без шифрования — попросите у владельца сервера ссылку с TLS или Reality": "Server “NL” skipped: the new Xray doesn't allow VLESS without encryption: ask the server's owner for a link with TLS or Reality",
		"no cyrillic here": "no cyrillic here",
		"Новая версия Xray v27.1.1 не подошла — оставлена прежняя v26.3.27. Причина — в «Настройках» → «О программе»": "The new Xray version v27.1.1 did not fit — kept v26.3.27. See the reason in “Settings” → “About”",
		"«Pinned» (trojan): свой или закреплённый сертификат из подписки не поддерживается":                           "“Pinned” (trojan): a custom or pinned certificate from a subscription is not supported",
		"Оплата своего сервера «VPS» заканчивается 24.12.2026 (через 3 дня) — продлите аренду у хостера":              "Payment for your server “VPS” ends on 24.12.2026 (in 3 days) — renew the rental with your host",
		"«NL» (vless): неверный UUID": "“NL” (vless): invalid UUID",
		"Свой сервер «VPS» отвечает, но Hysteria2 не отвечает по UDP — провайдер мог начать резать UDP или служба на сервере остановилась. Пока подключайтесь через Reality": "Your server “VPS” is up, but Hysteria2 doesn't answer over UDP — your ISP may have started blocking UDP, or the service on the server stopped. Use Reality for now",
		"Xray неожиданно закрылся: exit status 2. Он падает раз за разом — серверы, которые идут через Xray, не работают до переподключения. Подробности — в журнале":        "Xray closed unexpectedly: exit status 2. It keeps crashing — servers routed through Xray won't work until you reconnect. Details are in the log",
	}
	for in, want := range cases {
		if got := tr.translate(in); got != want {
			t.Errorf("%q → %q, want %q", in, got, want)
		}
	}
	// Слово внутри другого слова не заменяется: «сервер» в «серверов».
	if got := tr.translate("3 серверов"); got != "3 servers" {
		t.Errorf("plural → %q", got)
	}
}
