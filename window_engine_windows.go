//go:build windows

package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"time"
	"unsafe"

	"github.com/jchv/go-webview2/pkg/edge"
	"github.com/jchv/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
)

var (
	procPostQuitMessage = user32.NewProc("PostQuitMessage")
	procGetDC           = user32.NewProc("GetDC")
	procReleaseDC       = user32.NewProc("ReleaseDC")
	procGetDeviceCaps   = gdi32.NewProc("GetDeviceCaps")
)

// deviceDPI — масштаб экрана в Windows 7 и 8: там он один на все мониторы, а новых функций ещё нет.
func deviceDPI() int {
	hdc, _, _ := procGetDC.Call(0)
	if hdc == 0 {
		return 96
	}
	defer procReleaseDC.Call(0, hdc)
	if d, _, _ := procGetDeviceCaps.Call(hdc, 88); d >= 96 && d <= 960 { // LOGPIXELSX
		return int(d)
	}
	return 96
}

// engineMissing — WebView2 не установлен. Не удалось узнать — считаем, что он есть: дальше покажет сам запуск.
func engineMissing() bool {
	v, err := webviewloader.GetInstalledVersion()
	return err == nil && v == ""
}

// startEngine запускает WebView2 в окне. При отказе движка обёртка go-webview2 обращается к пустому указателю;
// ловим это: окно откроется в браузере, а программа продолжит работать.
func startEngine(wv *edge.Chromium, hwnd uintptr) (ok bool) {
	defer func() {
		if r := recover(); r != nil {
			log.Println("WebView2 не запустился:", r)
			ok = false
		}
	}()
	return wv.Embed(hwnd) && wv.GetController() != nil
}

// installEngine скачивает установщик WebView2 с сайта Microsoft и ждёт, пока он закончит. Окно с ходом установки
// показывает сам установщик. С правами администратора файл лежит в защищённой папке: подменить его нельзя.
func installEngine(dir string) error {
	file := filepath.Join(dir, "MicrosoftEdgeWebview2Setup.exe")
	defer os.Remove(file)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	if err := fetchEngine(ctx, &http.Client{}, engineURL, file, microsoftOnly); err != nil {
		return err
	}
	if err := trustedFile(file); err != nil {
		return fmt.Errorf("Windows не подтвердила подпись установщика: %v", err)
	}
	cmd := exec.Command(file)
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan struct{})
	go func() { _ = cmd.Wait(); close(done) }()
	left := 15 * time.Second // установщик закрылся, а движок появляется не сразу
	for tick := time.Second; ; time.Sleep(tick) {
		if !engineMissing() {
			return nil
		}
		select {
		case <-done:
			if left -= tick; left <= 0 {
				return errors.New("установка не завершилась")
			}
		default:
		}
	}
}

// trustedFile — у файла верная цифровая подпись, которой доверяет Windows.
func trustedFile(path string) error {
	p, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return err
	}
	info := &windows.WinTrustFileInfo{FilePath: p}
	info.Size = uint32(unsafe.Sizeof(*info))
	data := &windows.WinTrustData{UIChoice: windows.WTD_UI_NONE, RevocationChecks: windows.WTD_REVOKE_NONE,
		UnionChoice: windows.WTD_CHOICE_FILE, StateAction: windows.WTD_STATEACTION_VERIFY, FileOrCatalogOrBlobOrSgnrOrCert: unsafe.Pointer(info)}
	data.Size = uint32(unsafe.Sizeof(*data))
	err = windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, data)
	data.StateAction = windows.WTD_STATEACTION_CLOSE
	_ = windows.WinVerifyTrustEx(windows.InvalidHWND, &windows.WINTRUST_ACTION_GENERIC_VERIFY_V2, data)
	return err
}

func askYesNo(title, text string) bool {
	r, _, _ := procMessageBoxW.Call(0, uintptr(unsafe.Pointer(u16(text))), uintptr(unsafe.Pointer(u16(title))),
		0x4|0x20|0x10000) // MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND
	return r == 6 // IDYES
}

// ---------- окно или браузер ----------

func (u *nativeUI) InBrowser() bool { return u.inBrowser.Load() }

func (u *nativeUI) setFallback(on bool) {
	u.fallback = on
	u.inBrowser.Store(on)
}

// toBrowser — своего окна не будет, открываем в браузере. Вызывается в потоке интерфейса.
func (u *nativeUI) toBrowser() {
	u.setFallback(true)
	u.a.openBrowserWindow()
}

// engineReady — можно ли открывать своё окно. false — уже спрашиваем о WebView2 или открываем в браузере.
func (u *nativeUI) engineReady() bool {
	if u.asking {
		return false
	}
	if engineMissing() {
		if u.memory.declined() {
			u.toBrowser()
			return false
		}
		u.asking = true
		go u.offerEngine()
		return false
	}
	if legacyBuild && !u.memory.begin() {
		u.a.core.logs.Add("[naivka] своё окно дважды не открылось — открываю в браузере")
		u.toBrowser()
		return false
	}
	return true
}

func (u *nativeUI) offerEngine() {
	if askYesNo("Naivka", u.a.tr("Чтобы Naivka открывалась своим окном, а не в браузере, нужен WebView2 — бесплатный компонент Microsoft.\n\nСкачать его с сайта Microsoft и установить? Если нет, Naivka откроется в браузере.")) {
		u.setUpEngine()
		return
	}
	u.memory.decline()
	u.t.Do(func() { u.asking = false; u.toBrowser() })
}

// setUpEngine ставит WebView2 и открывает своё окно. u.asking уже поднят.
func (u *nativeUI) setUpEngine() {
	u.Notify(u.a.tr("Скачиваю WebView2 с сайта Microsoft…"), false)
	err := installEngine(u.a.core.runDir())
	if err != nil {
		u.a.core.logs.Add("[naivka] WebView2 не установился: " + err.Error())
	}
	u.t.Do(func() {
		u.asking = false
		if err != nil {
			open := !u.fallback // из браузера просьба пришла — он уже открыт
			if open {
				u.toBrowser()
			}
			go func() {
				if askYesNo("Naivka", u.a.tr("WebView2 не установился.")+"\n\n"+err.Error()+"\n\n"+u.a.tr("Скачать установщик в браузере?")) {
					_ = openURL(engineURL)
				}
			}()
			return
		}
		u.memory.again()
		u.setFallback(false)
		u.createMain()
	})
}

// OwnWindow — кнопка «Открывать своим окном» на странице в браузере.
func (u *nativeUI) OwnWindow() {
	u.t.Do(func() {
		if u.asking || u.creating || !u.fallback {
			return
		}
		u.memory.again()
		if !engineMissing() {
			u.setFallback(false)
			u.createMain()
			return
		}
		u.asking = true
		go u.setUpEngine()
	})
}

// watchPage: движок запущен, но страница может так и не открыться. Ждём её, а потом переходим в браузер.
func (u *nativeUI) watchPage(w *webWindow, seen int64) {
	if waitPage(u.a.pageSeen.Load, seen, engineWait) {
		u.memory.opened()
		return
	}
	u.t.Do(func() {
		if u.main != w && u.mini != w { // уже перешли в браузер
			return
		}
		u.a.core.logs.Add("[naivka] своё окно не ответило — открываю в браузере")
		// Запоздалый ответ движка придёт уже закрытому окну: он не должен уронить программу.
		u.t.tolerant = true
		if u.creating {
			procPostQuitMessage.Call(0) // Embed ждёт движок в своём цикле сообщений: прервать ожидание
			return
		}
		procDestroyWindow.Call(w.hwnd)
		if u.mini == w {
			u.mini = nil
		} else {
			u.main = nil
		}
		u.toBrowser()
	})
}
