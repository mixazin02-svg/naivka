// Сборка для Windows 7/8: Go 1.20 (последний с их поддержкой), без WebView2; из внешнего — только разбор YAML.
// Сборка: build.bat win7
module naivka

go 1.20

replace go.yaml.in/yaml/v3 => github.com/yaml/go-yaml/v3 v3.0.4

require go.yaml.in/yaml/v3 v3.0.4
