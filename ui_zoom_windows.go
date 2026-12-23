//go:build windows && !legacy

package main

import (
	"math"
	"runtime"
	"syscall"
	"unsafe"
)

// zoom — «Размер интерфейса» из настроек: 1 — обычный. Масштаб экрана (DPI) к нему не относится.
func (u *nativeUI) zoom() float64 { return float64(u.scale) / 100 }

// setScale применяет размер к главному и мини-окну. Котёнок на панели задач размер не меняет.
func (u *nativeUI) setScale(percent int) {
	percent = clampScale(percent)
	if percent == u.scale {
		return
	}
	u.scale = percent
	for _, w := range []*webWindow{u.main, u.mini} {
		u.applyZoom(w)
	}
	if u.mini != nil && isVisible(u.mini.hwnd) {
		u.placeMini()
	}
	u.petSt.zoneMain = "" // граница для котёнка считается в пикселях страницы — пересчитать
}

func (u *nativeUI) applyZoom(w *webWindow) {
	if w == nil || w.pet || w.wv == nil || w.wv.GetController() == nil {
		return
	}
	putZoomFactor(unsafe.Pointer(w.wv.GetController()), u.zoom())
}

// putZoomFactor вызывает ICoreWebView2Controller::put_ZoomFactor: в обёртке go-webview2 его нет.
// Дробное число Windows ждёт на 64 битах в регистре XMM1 (Go копирует туда второй аргумент), на 32 — двумя словами в стеке.
func putZoomFactor(controller unsafe.Pointer, zoom float64) {
	const putZoom = 8 // место метода: IUnknown (3), IsVisible (2), Bounds (2), get_ZoomFactor, put_ZoomFactor
	method := (*(**[putZoom + 1]uintptr)(controller))[putZoom]
	bits := math.Float64bits(zoom)
	switch runtime.GOARCH {
	case "amd64":
		syscall.SyscallN(method, uintptr(controller), uintptr(bits))
	case "386":
		syscall.SyscallN(method, uintptr(controller), uintptr(uint32(bits)), uintptr(uint32(bits>>32)))
	}
}
