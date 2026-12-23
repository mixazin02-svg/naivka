//go:build windows && !legacy

package main

import (
	"math"
	"runtime"
	"syscall"
	"testing"
)

// put_ZoomFactor принимает указатель и дробное число. Проверяем сам способ передачи на системной функции
// с такими же аргументами: _jn(int, double) — функция Бесселя, её значение умеет считать и Go.
func TestZoomFloatArgument(t *testing.T) {
	if runtime.GOARCH != "amd64" {
		t.Skip("дробный ответ в r2 есть только на amd64")
	}
	jn := syscall.NewLazyDLL("msvcrt.dll").NewProc("_jn")
	for _, zoom := range []float64{.8, .9, 1, 1.1, 1.2} {
		_, r2, _ := syscall.SyscallN(jn.Addr(), 1, uintptr(math.Float64bits(zoom)))
		if got, want := math.Float64frombits(uint64(r2)), math.J1(zoom); math.Abs(got-want) > 1e-9 {
			t.Errorf("_jn(1, %v) = %v, нужно %v: дробное число не доходит до системы", zoom, got, want)
		}
	}
}
