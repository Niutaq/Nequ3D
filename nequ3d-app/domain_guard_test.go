package main

import "testing"

func TestValidateBuildingPromptBlocksOffTopicAndNoise(t *testing.T) {
	cases := []struct {
		input string
		want  bool
	}{
		{"", true},
		{"Zabudowa szafy wnękowej i remont balkonu", true},
		{"Modernizacja kuchni: nowy blat i zlew", true},
		{"Built-in wardrobe and bathroom tile repair", true},
		{"Przepis na pierogi i ciasto czekoladowe", false},
		{"Write a poem about bitcoin and fortnite", false},
		{"Hmmm???", false},
		{"???", false},
		{"xddd", false},
	}

	for _, tc := range cases {
		ok, reason := ValidateBuildingPrompt(tc.input, true)
		if ok != tc.want {
			t.Fatalf("ValidateBuildingPrompt(%q) = (%v, %q), want %v", tc.input, ok, reason, tc.want)
		}
	}
}

func TestFilterBuildingPinsDropsNoiseAndNonBuilding(t *testing.T) {
	pins := []PlannerPin{
		{ID: 1, Text: "Hmmm???", Kind: "note"},
		{ID: 2, Text: "Balcony ... what to do with it?", Kind: "note"},
		{ID: 3, Text: "banana", Kind: "note"},
		{ID: 4, Text: "Pęknięcie ściany przy oknie", Kind: "repair"},
		{ID: 5, Text: "Notatka", Details: "Przepis na pizzę", Kind: "note"},
	}

	valid, ignored := FilterBuildingPins(pins)
	if len(valid) != 2 || valid[0].ID != 2 || valid[1].ID != 4 {
		t.Fatalf("expected pins P2 and P4 kept, got %+v", valid)
	}
	if len(ignored) != 3 || ignored[0] != 1 || ignored[1] != 3 || ignored[2] != 5 {
		t.Fatalf("expected P1, P3, P5 ignored, got %+v", ignored)
	}
}

func TestFilterVisionDetectionsAndEnvelopeWarning(t *testing.T) {
	dets := []VisionDetection{
		{Label: "window", Kind: "note"},
		{Label: "banana", Kind: "note"},
		{Label: "person", Kind: "note"},
		{Label: "szafa", Kind: "note"},
	}
	kept, dropped := FilterVisionDetectionsByDomain(dets)
	if len(kept) != 2 || dropped != 2 {
		t.Fatalf("expected 2 kept and 2 dropped, got kept=%+v dropped=%d", kept, dropped)
	}

	if msg := EvaluateBuildingEnvelopeWarning(0.12, 0.2, &PlanRoomExtents{MinX: -0.1, MaxX: 0.1, MinZ: -0.15, MaxZ: 0.15}, "Bananas.usdz", true); msg == "" {
		t.Fatalf("expected non-building envelope warning for Bananas.usdz")
	}
	if msg := EvaluateBuildingEnvelopeWarning(29.5, 83.5, &PlanRoomExtents{MinX: -1.95, MaxX: 1.95, MinZ: -4.75, MaxZ: 4.75}, "Flat.usdz", true); msg != "" {
		t.Fatalf("expected empty warning for Flat.usdz, got %q", msg)
	}
}
