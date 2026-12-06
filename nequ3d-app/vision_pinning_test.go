package main

import (
	"testing"
)

func TestParseVisionDetectionsScalesAndSanitizes(t *testing.T) {
	// Qwen-style 0..1000 coordinates wrapped in markdown fence
	raw := "```json\n" + `{
		"detections": [
			{"label": "okno", "kind": "note", "confidence": 0.92, "bbox_2d": [100, 200, 300, 600]},
			{"label": "pęknięcie ściany", "kind": "note", "confidence": 88, "bbox_2d": [500, 100, 700, 300]},
			{"label": "okno", "kind": "note", "confidence": 0.80, "bbox_2d": [105, 205, 295, 595]},
			{"label": "tiny", "kind": "note", "bbox_2d": [10, 10, 11, 11]}
		]
	}` + "\n```"

	dets := parseVisionDetections(raw)
	if len(dets) != 2 {
		t.Fatalf("expected 2 deduplicated valid detections, got %d: %+v", len(dets), dets)
	}
	if dets[0].Label != "okno" || dets[0].CX != 0.2 || dets[0].CY != 0.4 {
		t.Fatalf("unexpected first detection: %+v", dets[0])
	}
	if dets[1].Kind != "repair" || dets[1].Confidence != 0.88 {
		t.Fatalf("expected repair kind and 0.88 confidence, got: %+v", dets[1])
	}
}

func TestParseVisionDetectionsUnitScaleArray(t *testing.T) {
	raw := `[{"label":"cabinet","kind":"note","box":[0.4,0.3,0.8,0.9]}]`
	dets := parseVisionDetections(raw)
	if len(dets) != 1 {
		t.Fatalf("expected 1 detection, got %d", len(dets))
	}
	if dets[0].CX != 0.6 || dets[0].CY != 0.6 {
		t.Fatalf("unexpected center: %+v", dets[0])
	}
}

func TestSelectBestVisionModelPrefersInstalledQwen35(t *testing.T) {
	installed := []string{"qwen2.5-coder:7b", "qwen3.5:4b", "gemma:2b"}
	if got := selectBestVisionModel("gemma:2b", installed); got != "qwen3.5:4b" {
		t.Fatalf("expected qwen3.5:4b fallback for text-only request, got %q", got)
	}
	if got := selectBestVisionModel("qwen3.5:4b", installed); got != "qwen3.5:4b" {
		t.Fatalf("expected qwen3.5:4b, got %q", got)
	}
}
