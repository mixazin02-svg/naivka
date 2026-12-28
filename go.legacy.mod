// Сборка для Windows 7/8: Go 1.20 (последний с их поддержкой). Своё окно — на WebView2 109, последнем для этих систем.
// Сборка: build.bat win7
module naivka

go 1.20

replace golang.org/x/sys => github.com/golang/sys v0.30.0

replace go.yaml.in/yaml/v3 => github.com/yaml/go-yaml/v3 v3.0.4

require (
	github.com/jchv/go-webview2 v0.0.0-20260205173254-56598839c808
	go.yaml.in/yaml/v3 v3.0.4
	golang.org/x/sys v0.30.0
)

require github.com/jchv/go-winloader v0.0.0-20250406163304-c1995be93bd1 // indirect
