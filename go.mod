module naivka

go 1.26.0

toolchain go1.26.12

// Зеркала golang.org/x/sys, x/crypto и yaml на GitHub: так сборка не зависит от proxy.golang.org.
replace golang.org/x/sys => github.com/golang/sys v0.51.0

replace golang.org/x/crypto => github.com/golang/crypto v0.62.0

replace go.yaml.in/yaml/v3 => github.com/yaml/go-yaml/v3 v3.0.4

require github.com/jchv/go-webview2 v0.0.0-20260205173254-56598839c808

require (
	github.com/jchv/go-winloader v0.0.0-20250406163304-c1995be93bd1 // indirect
	go.yaml.in/yaml/v3 v3.0.4
	golang.org/x/crypto v0.62.0
	golang.org/x/sys v0.51.0
)
