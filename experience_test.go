package main

import (
	"math"
	"reflect"
	"testing"
)

func TestExperienceDoesNotRestartCore(t *testing.T) {
	s := DefaultSettings()
	original := s.fingerprint()
	s.Experience = ExperienceSettings{Landscape: "lake", Weather: "snow", Economy: true, Home: "compact", Activity: "services", Expanded: true, Diagram: "tree", Effects: "off", Sound: "retro", Volume: 87, Atmosphere: "night", Density: "roomy", Scale: 90, PinnedPrograms: []string{"firefox.exe"}, Labels: "full",
		Branches: map[string]BranchShape{"proxy": {Node: []float64{.6, -.2}, Out: []float64{0, .1, 0, .2}}}}
	if s.fingerprint() != original {
		t.Fatal("presentation settings restart core")
	}
	dir := t.TempDir()
	if err := SaveSettings(dir, s); err != nil {
		t.Fatal(err)
	}
	got, err := LoadSettings(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got.Experience, s.Experience) {
		t.Fatal("experience settings not preserved", got.Experience)
	}
}
func TestExperienceNormalization(t *testing.T) {
	s := DefaultSettings()
	s.Experience = ExperienceSettings{Effects: "bad", Sound: "bad", Atmosphere: "bad", Volume: 200, Labels: "bad"}
	s.normalize()
	if s.Experience.Effects != "balanced" || s.Experience.Sound != "off" || s.Experience.Atmosphere != "off" || s.Experience.Volume != 100 || s.Experience.Labels != "minimal" {
		t.Fatal(s.Experience)
	}
	if DefaultSettings().Experience.Sound != "off" {
		t.Fatal("sound enabled by default")
	}
}

func TestScenePreferences(t *testing.T) {
	s := DefaultSettings()
	s.normalize()
	original := s.fingerprint()
	s.Experience.Landscape, s.Experience.Weather, s.Experience.Economy = "lake", "rain", true
	s.normalize()
	if s.Experience.Landscape != "lake" || s.Experience.Weather != "rain" || !s.Experience.Economy || s.fingerprint() != original {
		t.Fatal("presentation must persist independently of connection settings")
	}
	s.Experience.Landscape, s.Experience.Weather = "unknown", "unknown"
	s.normalize()
	if s.Experience.Landscape != "" || s.Experience.Weather != "" {
		t.Fatal("unknown scenes must use local defaults")
	}
}

// Плотность: прежний «просторный» вид был у всех, кто ничего не выбирал, поэтому старая запись
// «comfortable» становится новым компактным видом. Крупный вид — только по своему выбору.
func TestDensityAndScale(t *testing.T) {
	for in, want := range map[string]string{"": "compact", "comfortable": "compact", "bad": "compact", "compact": "compact", "roomy": "roomy"} {
		s := DefaultSettings()
		s.Experience.Density = in
		s.normalize()
		if s.Experience.Density != want {
			t.Errorf("density %q: got %q, want %q", in, s.Experience.Density, want)
		}
	}
	for in, want := range map[int]int{0: 0, 100: 0, 90: 90, 120: 120, 80: 80, 10: 80, -5: 80, 500: 120} {
		s := DefaultSettings()
		s.Experience.Scale = in
		s.normalize()
		if s.Experience.Scale != want {
			t.Errorf("scale %d: got %d, want %d", in, s.Experience.Scale, want)
		}
	}
	for in, want := range map[int]int{0: 100, 100: 100, 79: 80, 121: 120, 110: 110} {
		if got := clampScale(in); got != want {
			t.Errorf("clampScale(%d) = %d, want %d", in, got, want)
		}
	}
}

// Подвинутые ветви: чужие имена и негодные числа отбрасываются, а копия настроек не делит с оригиналом карту.
func TestBranchShapes(t *testing.T) {
	s := DefaultSettings()
	s.Experience.Branches = map[string]BranchShape{
		"proxy":  {Node: []float64{.6, -.2}, In: []float64{1, 2, 3}, Out: []float64{0, .1, 0, 99}},
		"direct": {In: []float64{0, math.NaN(), 0, 0}},
		"tg":     {In: []float64{0, .1, 0, .2}},
		"other":  {Node: []float64{.5, .5}},
	}
	s.normalize()
	want := map[string]BranchShape{"proxy": {Node: []float64{.6, -.2}}, "tg": {In: []float64{0, .1, 0, .2}}}
	if !reflect.DeepEqual(s.Experience.Branches, want) {
		t.Fatal(s.Experience.Branches)
	}
	c := s.clone()
	c.Experience.Branches["proxy"].Node[0] = 5
	delete(c.Experience.Branches, "tg")
	if !reflect.DeepEqual(s.Experience.Branches, want) {
		t.Fatal("копия меняет исходные настройки")
	}
	s.Experience.Branches = nil
	if s.normalize(); s.Experience.Branches != nil {
		t.Fatal("ничего не двигали — и хранить нечего")
	}
}
