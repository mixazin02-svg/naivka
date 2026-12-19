package main

import (
	"strings"
	"testing"
)

func TestSkipNotesHideSecrets(t *testing.T) {
	text := strings.Join([]string{
		"vless://" + pcUUID + "@1.2.3.4:443?security=reality&sni=a.com&pbk=bad&sid=ab&type=tcp#NL%20Reality",
		"trojan://secretpass@1.2.3.4:443?type=kcp#Trojan%20KCP",
		"vmess://" + strings.TrimPrefix(vmessLink(`{"ps":"VM kcp","add":"1.2.3.4","port":"443","id":"`+pcUUID+`","net":"kcp"}`), "vmess://"),
		"wireguard://secretkey@1.2.3.4:51820#WG",
		"vless://" + pcUUID + "@1.2.3.4:abc#broken",
	}, "\n")
	_, errs, notes := parseShareLinksNotes(text)
	if len(errs) != 5 || len(notes) != 5 {
		t.Fatalf("%d %d %v", len(errs), len(notes), notes)
	}
	want := []string{"«NL Reality» (vless): ", "«Trojan KCP» (trojan): ", "«VM kcp» (vmess): транспорт \"kcp\"", "«WG» (wireguard): такие ссылки", "«broken» (vless): "}
	for i, n := range notes {
		if !strings.HasPrefix(n, want[i]) {
			t.Errorf("%d: %q", i, n)
		}
		for _, secret := range []string{pcUUID, "secretpass", "secretkey", "1.2.3.4"} {
			if strings.Contains(n, secret) {
				t.Errorf("заметка раскрывает %q: %s", secret, n)
			}
		}
	}
	// Подписка: причины доходят до заметок, ссылки — нет.
	var sub []string
	list, skipped, err := parseSubscriptionNotes(text+"\n"+profileCompatLinks["vmess-ws"], &sub)
	if err != nil || len(list) != 1 || skipped != 5 || len(sub) != 5 {
		t.Fatal(err, len(list), skipped, sub)
	}
}

func TestXraySkipNotes(t *testing.T) {
	text := `{"outbounds":[{"tag":"wg","protocol":"wireguard"},{"tag":"chain","protocol":"vless","proxySettings":{"tag":"x"},"settings":{}},
{"tag":"kcp","protocol":"vless","settings":{"vnext":[{"address":"1.2.3.4","port":443,"users":[{"id":"` + pcUUID + `"}]}]},"streamSettings":{"network":"kcp"}}]}`
	var notes []string
	_, skipped, _ := parseSubscriptionNotes(text, &notes)
	if skipped != 3 || len(notes) != 3 || !strings.HasPrefix(notes[0], "«wg» (wireguard)") || !strings.Contains(notes[1], "цепочка") || !strings.HasPrefix(notes[2], "«kcp» (vless): транспорт") {
		t.Fatal(skipped, notes)
	}
}

func TestSubscriptionLoses(t *testing.T) {
	a, b := Server{Type: "vless", Host: "a", Port: 1}, Server{Type: "vless", Host: "b", Port: 1}
	if subscriptionLoses([]Server{a}, []Server{a, b}) || !subscriptionLoses([]Server{a, b}, []Server{b}) {
		t.Fatal("неверное сравнение списков")
	}
	if e := skippedError("x", []string{"1", "2", "3", "4"}); e.Error() != "x. Не разобраны: 1; 2; 3; …" {
		t.Fatal(e)
	}
}
