package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
)

// Заметки о пропущенных профилях: что не добавилось и почему — без UUID, паролей и адресов,
// которые есть в самой ссылке (ссылка подписки — личный ключ человека).

const maxSkipNotes = 30

// skipNote — «Название» (протокол): причина.
func skipNote(line, errText string) string {
	proto := ""
	if i := strings.Index(line, "://"); i > 0 && i <= 12 {
		proto = strings.ToLower(line[:i])
	}
	name := ""
	if proto == "vmess" {
		if raw, err := b64any(strings.SplitN(line[len("vmess://"):], "#", 2)[0]); err == nil {
			var m map[string]any
			if json.Unmarshal(raw, &m) == nil {
				name = vmessText(m, "ps")
			}
		}
	} else if i := strings.LastIndexByte(line, '#'); i >= 0 {
		name = line[i+1:]
		if v, err := url.PathUnescape(name); err == nil {
			name = v
		}
	}
	name = strings.TrimSpace(name)
	if r := []rune(name); len(r) > 60 {
		name = string(r[:60]) + "…"
	}
	why := strings.TrimSpace(strings.TrimPrefix(errText, short(line)+":"))
	switch {
	case strings.HasPrefix(why, "ожидается "):
		why = "такие ссылки Naivka не поддерживает"
	case strings.Contains(why, "://") || strings.Contains(why, "@") || why == "":
		why = "ссылка повреждена"
	}
	why = strings.TrimPrefix(why, "У сервера «"+name+"» ")
	switch {
	case name != "" && proto != "":
		return fmt.Sprintf("«%s» (%s): %s", name, proto, why)
	case proto != "":
		return proto + ": " + why
	}
	return why
}

// addSkipNote дописывает заметку, пока их не слишком много.
func addSkipNote(notes *[]string, note string) {
	if notes == nil {
		return
	}
	if len(*notes) == maxSkipNotes {
		*notes = append(*notes, "…и другие")
	}
	if len(*notes) < maxSkipNotes {
		*notes = append(*notes, note)
	}
}
