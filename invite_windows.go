package main

import (
	"fmt"
	"os"
	"syscall"
)

// registerInvites — ссылки naivka:// открывает эта Naivka. Запись только для текущего пользователя
// (HKCU), права администратора не нужны; обновляется, если программу перенесли в другую папку.
func registerInvites() {
	exe, err := os.Executable()
	if err != nil {
		return
	}
	const root = `Software\Classes\` + inviteScheme
	for _, v := range []struct{ key, name, value string }{
		{root, "", "URL:Naivka"},
		{root, "URL Protocol", ""},
		{root + `\DefaultIcon`, "", fmt.Sprintf(`"%s",0`, exe)},
		{root + `\shell\open\command`, "", fmt.Sprintf(`"%s" --invite "%%1"`, exe)},
	} {
		k, err := createKey(v.key)
		if err != nil {
			return
		}
		if old, ok := readString(k, v.name); !ok || old != v.value {
			_ = setString(k, v.name, v.value)
		}
		syscall.RegCloseKey(k)
	}
}
