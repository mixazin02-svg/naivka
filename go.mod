module naivka

go 1.26.0

toolchain go1.26.12

// Зеркала golang.org/x/sys и x/crypto на GitHub: так сборка не зависит от proxy.golang.org.
replace golang.org/x/sys => github.com/golang/sys v0.51.0

replace golang.org/x/crypto => github.com/golang/crypto v0.62.0

require github.com/jchv/go-webview2 v0.0.0-20260205173254-56598839c808

require (
	github.com/jchv/go-winloader v0.0.0-20250406163304-c1995be93bd1 // indirect
	golang.org/x/crypto v0.62.0
	golang.org/x/sys v0.51.0
)
