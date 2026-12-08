package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestParsePlannerPinsAndClassifyStages(t *testing.T) {
	raw := json.RawMessage(`[
		{"id":1,"text":"Balcony ... what to do with it?","kind":"note","point":{"x":1.1,"y":0.2,"z":2.3}},
		{"id":4,"text":"[AI] bed","kind":"note","point":[0.5,0.4,1.2]},
		{"id":7,"text":"[AI] toilet","kind":"repair","point":[0.2,0.5,-2.1]},
		{"id":9,"text":"[AI] wall crack","kind":"replace","point":[1.0,1.2,0.0]}
	]`)

	pins := parsePlannerPins(raw)
	if len(pins) != 4 {
		t.Fatalf("expected 4 pins, got %d", len(pins))
	}
	if pins[1].Point[0] != 0.5 || pins[1].Point[2] != 1.2 {
		t.Fatalf("expected array point parsed, got %+v", pins[1].Point)
	}
	if got := classifyPinStageKey(pins[0]); got != "floors" {
		t.Fatalf("expected balcony pin in floors, got %s", got)
	}
	if got := classifyPinStageKey(pins[1]); got != "fitout" {
		t.Fatalf("expected bed pin in fitout, got %s", got)
	}
	if got := classifyPinStageKey(pins[2]); got != "mep" {
		t.Fatalf("expected toilet pin in mep, got %s", got)
	}
	if got := classifyPinStageKey(pins[3]); got != "prep" {
		t.Fatalf("expected replace wall crack pin in prep, got %s", got)
	}
}

func TestValidatePlanGroundingStripsInvalidPinRefs(t *testing.T) {
	pins := []PlannerPin{
		{ID: 1, Text: "Balcony", Kind: "note"},
		{ID: 2, Text: "Bathroom", Kind: "repair"},
	}
	stages := []RenovationStage{
		{
			Order: 1,
			Key:   "surfaces",
			Title: "Walls",
			Tasks: []RenovationTask{
				{ID: "t1", Title: "Fix", Action: "Fix P1 and P99", PinRefs: []int{1, 99}},
			},
		},
	}

	cleaned, g := validatePlanGrounding(stages, pins)
	if len(cleaned[0].Tasks[0].PinRefs) != 1 || cleaned[0].Tasks[0].PinRefs[0] != 1 {
		t.Fatalf("expected only P1 kept, got %+v", cleaned[0].Tasks[0].PinRefs)
	}
	if g.ValidPinRefs != 1 || g.InvalidPinRefs != 1 || g.ScorePct != 50 || g.Verdict != "hallucinated" {
		t.Fatalf("unexpected grounding report: %+v", g)
	}
}

func TestRenderRenovationPlanMarkdownAndHTML(t *testing.T) {
	rep := RenovationPlanReport{
		SchemaVersion: 1,
		AssetName:     "Flat.usdz",
		Language:      "pl",
		Scope:         "full",
		ModelUsed:     "qwen3.5:4b",
		Summary:       "Testowe podsumowanie",
		EstimatedDays: 3.5,
		FloorAreaM2:   29.5,
		WallAreaM2:    83.5,
		Currency:      "PLN",
		Grounding:     PlanGrounding{ScorePct: 100, Verdict: "faithful", ReferencedPins: 1, TotalPins: 1},
		Stages: []RenovationStage{
			{
				Order:   1,
				Key:     "fitout",
				Title:   "Zabudowa i wyposażenie",
				Summary: "Ustawienie mebli.",
				Tasks: []RenovationTask{
					{ID: "t1", Title: "Szafa", Action: "Montaż zabudowy [P1]", Kind: "fitout", Priority: "P2", PinRefs: []int{1}, EstimatedHours: 4},
				},
			},
		},
	}

	md := renderRenovationPlanMarkdown(rep, true)
	if !strings.Contains(md, "Flat.usdz") || !strings.Contains(md, "P1") {
		t.Fatalf("unexpected markdown output: %s", md)
	}
	html := renderRenovationPlanHTML(rep, "data:image/jpeg;base64,abc", true)
	if !strings.Contains(html, "data:image/jpeg;base64,abc") || !strings.Contains(html, "Zabudowa") {
		t.Fatalf("unexpected html output")
	}
}
