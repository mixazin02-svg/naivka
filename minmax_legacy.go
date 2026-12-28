//go:build legacy

package main

// Встроенные min и max появились в Go 1.21, а сборка для Windows 7 идёт на Go 1.20.

type number interface {
	~int | ~int32 | ~int64 | ~float64
}

func min[T number](a T, rest ...T) T {
	for _, v := range rest {
		if v < a {
			a = v
		}
	}
	return a
}

func max[T number](a T, rest ...T) T {
	for _, v := range rest {
		if v > a {
			a = v
		}
	}
	return a
}
