package main

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

func TestComputeRenovationBoQPrioritiesAndExport(t *testing.T) {
	zonesJSON, _ := json.Marshal([]map[string]any{
		{
			"id":              "living",
			"label":           "Living Room",
			"status":          "ok",
			"prim_count":      2,
			"floor_area_m2":   22.0,
			"wall_area_m2":    48.0,
			"surface_area_m2": 92.0,
			"volume_m3":       58.0,
		},
		{
			"id":              "bathroom",
			"label":           "Bathroom",
			"status":          "replace",
			"prim_count":      4,
			"floor_area_m2":   6.5,
			"wall_area_m2":    24.0,
			"surface_area_m2": 37.0,
			"volume_m3":       17.5,
			"bbox_m":          map[string]any{"min": []float64{0, 0, 0}, "max": []float64{2.5, 2.6, 2.6}},
		},
		{
			"id":              "corridor",
			"label":           "Corridor",
			"status":          "repair",
			"prim_count":      1,
			"floor_area_m2":   5.0,
			"wall_area_m2":    20.0,
			"surface_area_m2": 30.0,
			"volume_m3":       13.0,
			"bbox_m":          map[string]any{"min": []float64{5, 0, 0}, "max": []float64{8, 2.6, 1.7}},
		},
		{
			"id":              "balcony",
			"label":           "Balcony",
			"status":          "unknown",
			"prim_count":      1,
			"floor_area_m2":   4.0,
			"wall_area_m2":    6.0,
			"surface_area_m2": 14.0,
			"bbox_m":          map[string]any{"min": []float64{10, 0, 0}, "max": []float64{12, 1.2, 2.0}},
		},
	})

	pinsJSON, _ := json.Marshal([]map[string]any{
		{
			"id":       1,
			"text":     "Silna wilgoć i pęknięcie przy odpływie",
			"position": map[string]any{"x": 1.0, "y": 0.4, "z": 1.2},
		},
		{
			"id":       2,
			"text":     "Balcony ... what to do with it?",
			"position": map[string]any{"x": 11.0, "y": 0.5, "z": 1.0},
		},
	})

	req := BoQRequest{
		AssetName:        `D:\Studia\Magisterskie\data\objects\Flat.usdz`,
		Language:         "pl",
		AreaBasis:        "floor",
		RepairRatePlnM2:  200,
		ReplaceRatePlnM2: 500,
		Zones:            zonesJSON,
		Annotations:      pinsJSON,
	}

	rep := computeRenovationBoQ(req)
	if rep.AssetName != "Flat.usdz" {
		t.Fatalf("expected clean basename Flat.usdz, got %q", rep.AssetName)
	}
	if len(rep.Items) != 4 {
		t.Fatalf("expected 4 BoQ items, got %d", len(rep.Items))
	}
	// Bathroom must rank #1 (P1) with exact floor cost: 6.5 m² * 500 PLN = 3250 PLN (no hidden pin fee!)
	if rep.Items[0].ZoneID != "bathroom" || rep.Items[0].Priority != "P1" || rep.Items[0].EstimatedCostPln != 3250 {
		t.Fatalf("expected bathroom P1 with exact 3250 PLN, got %+v", rep.Items[0])
	}
	// Balcony is "unknown" with 1 question pin -> P2 inspection priority, strictly 0 PLN!
	var balconyItem *BoQZoneItem
	for i := range rep.Items {
		if rep.Items[i].ZoneID == "balcony" {
			balconyItem = &rep.Items[i]
		}
	}
	if balconyItem == nil || balconyItem.Priority != "P2" || balconyItem.EstimatedCostPln != 0 || balconyItem.UnitRatePlnM2 != 0 {
		t.Fatalf("expected unknown balcony with pin to have P2 priority and 0 PLN, got %+v", balconyItem)
	}

	// Subtotal = 3250 (bathroom: 6.5*500) + 1000 (corridor: 5.0*200) = 4250 PLN; +10% (425) = 4675 PLN
	if rep.SubtotalPln != 4250 || rep.EstimatedTotalPln != 4675 || rep.ActiveRenovationAreaM2 != 11.5 {
		t.Fatalf("unexpected floor BoQ math: active=%.2f subtotal=%.2f total=%.2f", rep.ActiveRenovationAreaM2, rep.SubtotalPln, rep.EstimatedTotalPln)
	}

	// Switching basis to "walls" must price wall areas: 24*500 (12000) + 20*200 (4000) = 16000 + 10% = 17600 PLN
	req.AreaBasis = "walls"
	repWalls := computeRenovationBoQ(req)
	if repWalls.SubtotalPln != 16000 || repWalls.EstimatedTotalPln != 17600 {
		t.Fatalf("unexpected walls BoQ math: subtotal=%.2f total=%.2f", repWalls.SubtotalPln, repWalls.EstimatedTotalPln)
	}

	md := renderBoQMarkdown(rep, true)
	if !strings.Contains(md, "Flat.usdz") || strings.Contains(md, `D:\Studia`) || !strings.Contains(md, "4675.00 PLN") {
		t.Fatalf("markdown report missing expected summary or leaked full path:\n%s", md)
	}

	csvFile := t.TempDir() + "/boq.csv"
	if err := writeBoQCSV(csvFile, rep); err != nil {
		t.Fatalf("writeBoQCSV failed: %v", err)
	}
	rawCSV, err := os.ReadFile(csvFile)
	if err != nil || !strings.Contains(string(rawCSV), "floor_area_m2") {
		t.Fatalf("CSV missing normal-split columns: %v", err)
	}
}
