package main

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// BoQRequest carries current Digital Twin state from the UI or Renovation Agent.
type BoQRequest struct {
	AssetName         string          `json:"asset_name"`
	TwinDir           string          `json:"twin_dir"`
	Language          string          `json:"language"`
	AreaBasis         string          `json:"area_basis"` // "floor" | "walls" | "walls_ceiling" | "total_mesh"
	RepairRatePlnM2   float64         `json:"repair_rate_pln_m2"`
	ReplaceRatePlnM2  float64         `json:"replace_rate_pln_m2"`
	MetersPerUnit     float64         `json:"meters_per_unit"`
	Zones             json.RawMessage `json:"zones"`
	Annotations       json.RawMessage `json:"annotations"`
	Measurements      json.RawMessage `json:"measurements"`
	Telemetry         json.RawMessage `json:"telemetry"`
}

// BoQZoneItem represents one prioritized zone line in the Bill of Quantities.
type BoQZoneItem struct {
	ZoneID           string   `json:"zone_id"`
	Label            string   `json:"label"`
	Status           string   `json:"status"`
	Priority         string   `json:"priority"` // "P1" | "P2" | "P3" | "OK"
	PriorityScore    int      `json:"priority_score"`
	PrimCount        int      `json:"prim_count"`
	FloorAreaM2      float64  `json:"floor_area_m2"`
	WallAreaM2       float64  `json:"wall_area_m2"`
	CeilingAreaM2    float64  `json:"ceiling_area_m2"`
	SurfaceAreaM2    float64  `json:"surface_area_m2"`
	FootprintM2      float64  `json:"footprint_m2"`
	VolumeM3         float64  `json:"volume_m3"`
	BasisAreaM2      float64  `json:"basis_area_m2"`
	DefectCount      int      `json:"defect_count"`
	CriticalDefects  int      `json:"critical_defects"`
	DefectNotes      []string `json:"defect_notes,omitempty"`
	UnitRatePlnM2    float64  `json:"unit_rate_pln_m2"`
	EstimatedCostPln float64  `json:"estimated_cost_pln"`
	ScopeDescription string   `json:"scope_description"`
}

// RenovationBoQReport contains the full zone-ordered renovation schedule & cost estimate.
type RenovationBoQReport struct {
	SchemaVersion          int           `json:"schema_version"`
	GeneratedAt            string        `json:"generated_at"`
	AssetName              string        `json:"asset_name"`
	Currency               string        `json:"currency"`
	AreaBasis              string        `json:"area_basis"`
	RepairRatePlnM2        float64       `json:"repair_rate_pln_m2"`
	ReplaceRatePlnM2       float64       `json:"replace_rate_pln_m2"`
	TotalFloorAreaM2       float64       `json:"total_floor_area_m2"`
	TotalWallAreaM2        float64       `json:"total_wall_area_m2"`
	TotalCeilingAreaM2     float64       `json:"total_ceiling_area_m2"`
	TotalSurfaceAreaM2     float64       `json:"total_surface_area_m2"`
	TotalBasisAreaM2       float64       `json:"total_basis_area_m2"`
	ActiveRenovationAreaM2 float64       `json:"active_renovation_area_m2"`
	TotalVolumeM3          float64       `json:"total_volume_m3"`
	TotalDefects           int           `json:"total_defects"`
	MeasurementCount       int           `json:"measurement_count"`
	TotalMeasuredSpanM     float64       `json:"total_measured_span_m"`
	P1Count                int           `json:"p1_count"`
	P2Count                int           `json:"p2_count"`
	P3Count                int           `json:"p3_count"`
	SubtotalPln            float64       `json:"subtotal_pln"`
	ContingencyPln         float64       `json:"contingency_pln"`
	EstimatedTotalPln      float64       `json:"estimated_total_pln"`
	Items                  []BoQZoneItem `json:"items"`
	MarkdownPath           string        `json:"markdown_path,omitempty"`
	CSVPath                string        `json:"csv_path,omitempty"`
	ReportSHA256           string        `json:"report_sha256,omitempty"`
}

var criticalDefectKeywords = []string{
	"wilgo", "moist", "damp", "mold", "pleś", "grzyb", "leak", "przeciek",
	"pęk", "crack", "szczelin", "spęk", "structural", "konstruk", "strop", "dach", "roof",
}

func isCriticalDefectText(text string) bool {
	low := strings.ToLower(text)
	for _, kw := range criticalDefectKeywords {
		if strings.Contains(low, kw) {
			return true
		}
	}
	return false
}

func isStructuralOrWetZone(id, label string) bool {
	blob := strings.ToLower(id + " " + label)
	for _, kw := range []string{"roof", "dach", "facade", "elewac", "struct", "konstruk", "bath", "łazien", "kitchen", "kuchni"} {
		if strings.Contains(blob, kw) {
			return true
		}
	}
	return false
}

func cleanAssetBasename(raw string) string {
	trimmed := strings.TrimSpace(strings.ReplaceAll(raw, "\\", "/"))
	if trimmed == "" {
		return ""
	}
	base := filepath.Base(trimmed)
	if base == "." || base == "/" {
		return ""
	}
	return base
}

func normalizeAreaBasis(basis string) string {
	switch strings.ToLower(strings.TrimSpace(basis)) {
	case "walls", "wall":
		return "walls"
	case "walls_ceiling", "walls+ceiling", "interior":
		return "walls_ceiling"
	case "total_mesh", "mesh", "all":
		return "total_mesh"
	default:
		return "floor"
	}
}

func floatFromMap(m map[string]any, key string) float64 {
	if m == nil {
		return 0
	}
	switch v := m[key].(type) {
	case float64:
		return v
	case int:
		return float64(v)
	case int64:
		return float64(v)
	case string:
		f, _ := strconv.ParseFloat(strings.TrimSpace(v), 64)
		return f
	}
	return 0
}

type zoneSpatialMetrics struct {
	floorM2     float64
	wallM2      float64
	ceilingM2   float64
	surfaceM2   float64
	footprintM2 float64
	volM3       float64
}

func resolveZoneMetrics(zm map[string]any, mpu float64) zoneSpatialMetrics {
	floorM2 := floatFromMap(zm, "floor_area_m2")
	wallM2 := floatFromMap(zm, "wall_area_m2")
	ceilingM2 := floatFromMap(zm, "ceiling_area_m2")
	surfaceM2 := floatFromMap(zm, "surface_area_m2")
	footprintM2 := floatFromMap(zm, "footprint_m2")
	volM3 := floatFromMap(zm, "volume_m3")

	scale := 1.0
	rawBox, ok := zm["bbox_m"].(map[string]any)
	if !ok || rawBox == nil {
		rawBox, _ = zm["bbox"].(map[string]any)
		if mpu > 0 {
			scale = mpu
		}
	}
	var dx, dy, dz float64
	if rawBox != nil {
		mn, ok1 := rawBox["min"].([]any)
		mx, ok2 := rawBox["max"].([]any)
		if ok1 && ok2 && len(mn) >= 3 && len(mx) >= 3 {
			dx = math.Max(0, (floatVal(mx[0])-floatVal(mn[0]))*scale)
			dy = math.Max(0, (floatVal(mx[1])-floatVal(mn[1]))*scale)
			dz = math.Max(0, (floatVal(mx[2])-floatVal(mn[2]))*scale)
		}
	}

	if footprintM2 <= 0 && (dx > 0 || dz > 0) {
		footprintM2 = dx * dz
		if footprintM2 <= 0 {
			footprintM2 = dx * dy
		}
	}
	if volM3 <= 0 && dx > 0 && dy > 0 && dz > 0 {
		volM3 = dx * dy * dz
	}
	if surfaceM2 <= 0 && (dx > 0 || dy > 0 || dz > 0) {
		surfaceM2 = 2.0 * (dx*dy + dy*dz + dx*dz)
	}
	// Fallback decomposition when only total mesh or bbox exists
	if floorM2 <= 0 && wallM2 <= 0 && ceilingM2 <= 0 {
		if footprintM2 > 0 {
			floorM2 = footprintM2
			ceilingM2 = footprintM2
			if dx > 0 && dy > 0 && dz > 0 {
				wallM2 = 2.0 * (dx + dz) * dy
			} else if surfaceM2 > 2*footprintM2 {
				wallM2 = surfaceM2 - 2*footprintM2
			}
		} else if surfaceM2 > 0 {
			// Single-value fallback when neither normals nor bbox exist
			floorM2 = surfaceM2
			wallM2 = surfaceM2
		}
	}

	return zoneSpatialMetrics{
		floorM2:     round2(floorM2),
		wallM2:      round2(wallM2),
		ceilingM2:   round2(ceilingM2),
		surfaceM2:   round2(surfaceM2),
		footprintM2: round2(footprintM2),
		volM3:       round2(volM3),
	}
}

func selectBasisArea(m zoneSpatialMetrics, basis string) float64 {
	switch basis {
	case "walls":
		if m.wallM2 > 0 {
			return m.wallM2
		}
		return m.surfaceM2
	case "walls_ceiling":
		sum := m.wallM2 + m.ceilingM2
		if sum > 0 {
			return round2(sum)
		}
		return m.surfaceM2
	case "total_mesh":
		return m.surfaceM2
	default: // "floor"
		if m.floorM2 > 0 {
			return m.floorM2
		}
		if m.footprintM2 > 0 {
			return m.footprintM2
		}
		return m.surfaceM2
	}
}

func matchPinToZoneID(pin map[string]any, zones []map[string]any, mpu float64) string {
	if explicit, _ := pin["zone_id"].(string); strings.TrimSpace(explicit) != "" {
		return strings.TrimSpace(explicit)
	}
	if len(zones) == 0 {
		return ""
	}
	if len(zones) == 1 {
		id, _ := zones[0]["id"].(string)
		return id
	}
	pos, ok := pin["position"].(map[string]any)
	if !ok || pos == nil {
		id, _ := zones[0]["id"].(string)
		return id
	}
	px := floatFromMap(pos, "x")
	py := floatFromMap(pos, "y")
	pz := floatFromMap(pos, "z")

	bestID := ""
	bestDistSq := math.MaxFloat64

	for _, zm := range zones {
		zid, _ := zm["id"].(string)
		if zid == "" {
			continue
		}
		scale := 1.0
		box, ok := zm["bbox_m"].(map[string]any)
		if !ok || box == nil {
			box, _ = zm["bbox"].(map[string]any)
			if mpu > 0 {
				scale = mpu
			}
		}
		if box == nil {
			continue
		}
		mn, ok1 := box["min"].([]any)
		mx, ok2 := box["max"].([]any)
		if !ok1 || !ok2 || len(mn) < 3 || len(mx) < 3 {
			continue
		}
		minX, maxX := floatVal(mn[0])*scale, floatVal(mx[0])*scale
		minY, maxY := floatVal(mn[1])*scale, floatVal(mx[1])*scale
		minZ, maxZ := floatVal(mn[2])*scale, floatVal(mx[2])*scale

		dx := math.Max(0, math.Max(minX-px, px-maxX))
		dy := math.Max(0, math.Max(minY-py, py-maxY))
		dz := math.Max(0, math.Max(minZ-pz, pz-maxZ))
		dSq := dx*dx + dy*dy + dz*dz
		if dSq < bestDistSq {
			bestDistSq = dSq
			bestID = zid
		}
	}
	if bestID != "" {
		return bestID
	}
	fallback, _ := zones[0]["id"].(string)
	return fallback
}

func floatVal(v any) float64 {
	if f, ok := v.(float64); ok {
		return f
	}
	return 0
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

func computeRenovationBoQ(req BoQRequest) RenovationBoQReport {
	isPl := strings.EqualFold(strings.TrimSpace(req.Language), "pl") || strings.EqualFold(strings.TrimSpace(req.Language), "Polish")
	basis := normalizeAreaBasis(req.AreaBasis)

	repairRate := req.RepairRatePlnM2
	if repairRate <= 0 {
		repairRate = 180.0
	}
	replaceRate := req.ReplaceRatePlnM2
	if replaceRate <= 0 {
		replaceRate = 460.0
	}

	var telMap map[string]any
	if len(req.Telemetry) > 0 && string(req.Telemetry) != "null" {
		_ = json.Unmarshal(req.Telemetry, &telMap)
	}

	mpu := req.MetersPerUnit
	if mpu <= 0 && telMap != nil {
		if tm, ok := telMap["twin_manifest"].(map[string]any); ok {
			mpu = floatFromMap(tm, "meters_per_unit")
		}
	}
	if mpu <= 0 {
		mpu = 1.0
	}

	assetName := cleanAssetBasename(req.AssetName)
	if (assetName == "" || assetName == "building_twin") && telMap != nil {
		if s, _ := telMap["source_asset"].(string); s != "" {
			if b := cleanAssetBasename(s); b != "" {
				assetName = b
			}
		}
	}
	if assetName == "" {
		assetName = "building_twin"
	}

	var zones []map[string]any
	if len(req.Zones) > 0 && string(req.Zones) != "null" {
		_ = json.Unmarshal(req.Zones, &zones)
	}
	if len(zones) == 0 && telMap != nil {
		if rawZ, err := json.Marshal(telMap["zones"]); err == nil {
			_ = json.Unmarshal(rawZ, &zones)
		}
	}
	twinDir := strings.TrimSpace(req.TwinDir)
	if twinDir == "" && telMap != nil {
		twinDir, _ = telMap["twin_dir"].(string)
	}
	if twinDir != "" {
		if rawManifest, err := os.ReadFile(filepath.Join(twinDir, "twin_manifest.json")); err == nil {
			var diskManifest map[string]any
			if json.Unmarshal(rawManifest, &diskManifest) == nil {
				if mpu <= 0 {
					mpu = floatFromMap(diskManifest, "meters_per_unit")
				}
				if len(zones) == 0 {
					if rawZ, err := json.Marshal(diskManifest["zones"]); err == nil {
						_ = json.Unmarshal(rawZ, &zones)
					}
				} else {
					diskByID := map[string]map[string]any{}
					for _, dz := range asSlice(diskManifest["zones"]) {
						if dm, ok := dz.(map[string]any); ok {
							if id, _ := dm["id"].(string); id != "" {
								diskByID[id] = dm
							}
						}
					}
					for _, z := range zones {
						zid, _ := z["id"].(string)
						if dm, ok := diskByID[zid]; ok {
							for k, v := range dm {
								if _, exists := z[k]; !exists || z[k] == nil {
									z[k] = v
								}
							}
						}
					}
				}
			}
		}
	}

	var pins []map[string]any
	if len(req.Annotations) > 0 && string(req.Annotations) != "null" {
		_ = json.Unmarshal(req.Annotations, &pins)
	}
	var measurements []map[string]any
	if len(req.Measurements) > 0 && string(req.Measurements) != "null" {
		_ = json.Unmarshal(req.Measurements, &measurements)
	}

	var totalMeasuredSpan float64
	for _, m := range measurements {
		totalMeasuredSpan += floatFromMap(m, "distance")
	}

	pinsByZone := map[string][]string{}
	critByZone := map[string]int{}
	for _, p := range pins {
		txt, _ := p["text"].(string)
		txt = strings.TrimSpace(txt)
		if txt == "" {
			continue
		}
		zid := matchPinToZoneID(p, zones, mpu)
		pinsByZone[zid] = append(pinsByZone[zid], txt)
		if isCriticalDefectText(txt) {
			critByZone[zid]++
		}
	}

	items := make([]BoQZoneItem, 0, len(zones))
	var totalFloor, totalWall, totalCeiling, totalSurface, totalBasis, activeArea, totalVol, subtotal float64
	var p1Count, p2Count, p3Count int

	for _, zm := range zones {
		zid, _ := zm["id"].(string)
		if zid == "" {
			zid = "zone"
		}
		label, _ := zm["label"].(string)
		if label == "" || strings.HasPrefix(strings.ToLower(label), "zone jan") || strings.Contains(strings.ToLower(label), "poly") {
			if isPl {
				label = "Główna strefa skanu"
			} else {
				label = "Main Scan Zone"
			}
		}
		status, _ := zm["status"].(string)
		status = strings.ToLower(strings.TrimSpace(status))
		if status == "" {
			status = "unknown"
		}
		primCount := int(floatFromMap(zm, "prim_count"))
		if primCount == 0 {
			primCount = len(asSlice(zm["prim_paths"]))
		}

		m := resolveZoneMetrics(zm, mpu)
		basisArea := selectBasisArea(m, basis)
		zPins := pinsByZone[zid]
		defCount := len(zPins)
		critCount := critByZone[zid]

		// Deterministic priority score (0..100). Pins elevate inspection priority without inventing hidden PLN fees.
		score := 0
		switch status {
		case "replace":
			score += 58
		case "repair":
			score += 34
		case "unknown":
			score += 10
		case "ok":
			score += 0
		}
		if isStructuralOrWetZone(zid, label) && status != "ok" {
			score += 12
		}
		score += defCount * 12
		score += critCount * 15
		if basisArea >= 15 && (status == "repair" || status == "replace") {
			score += 6
		}
		if score > 100 {
			score = 100
		}

		priority := "P3"
		if status == "ok" && defCount == 0 {
			priority = "OK"
			score = 0
		} else if score >= 55 || status == "replace" || critCount > 0 {
			priority = "P1"
			p1Count++
		} else if score >= 22 || status == "repair" || defCount > 0 {
			priority = "P2"
			p2Count++
		} else {
			priority = "P3"
			p3Count++
		}

		// Strictly transparent pricing: Cost = BasisAreaM2 * UnitRatePlnM2 (0 PLN for unknown/ok)
		var unitRate, estCost float64
		switch status {
		case "replace":
			unitRate = replaceRate
			estCost = round2(basisArea * replaceRate)
			activeArea += basisArea
		case "repair":
			unitRate = repairRate
			estCost = round2(basisArea * repairRate)
			activeArea += basisArea
		default: // "unknown" | "ok"
			unitRate = 0
			estCost = 0
		}

		scope := buildZoneScopeDescription(status, defCount, critCount, isPl)
		subtotal += estCost
		totalFloor += m.floorM2
		totalWall += m.wallM2
		totalCeiling += m.ceilingM2
		totalSurface += m.surfaceM2
		totalBasis += basisArea
		totalVol += m.volM3

		items = append(items, BoQZoneItem{
			ZoneID:           zid,
			Label:            label,
			Status:           status,
			Priority:         priority,
			PriorityScore:    score,
			PrimCount:        primCount,
			FloorAreaM2:      m.floorM2,
			WallAreaM2:       m.wallM2,
			CeilingAreaM2:    m.ceilingM2,
			SurfaceAreaM2:    m.surfaceM2,
			FootprintM2:      m.footprintM2,
			VolumeM3:         m.volM3,
			BasisAreaM2:      basisArea,
			DefectCount:      defCount,
			CriticalDefects:  critCount,
			DefectNotes:      zPins,
			UnitRatePlnM2:    round2(unitRate),
			EstimatedCostPln: estCost,
			ScopeDescription: scope,
		})
	}

	prioRank := map[string]int{"P1": 0, "P2": 1, "P3": 2, "OK": 3}
	sort.SliceStable(items, func(i, j int) bool {
		ri, rj := prioRank[items[i].Priority], prioRank[items[j].Priority]
		if ri != rj {
			return ri < rj
		}
		if items[i].PriorityScore != items[j].PriorityScore {
			return items[i].PriorityScore > items[j].PriorityScore
		}
		return items[i].BasisAreaM2 > items[j].BasisAreaM2
	})

	subtotal = round2(subtotal)
	contingency := round2(subtotal * 0.10)
	grandTotal := round2(subtotal + contingency)

	return RenovationBoQReport{
		SchemaVersion:          2,
		GeneratedAt:            time.Now().UTC().Format(time.RFC3339),
		AssetName:              assetName,
		Currency:               "PLN",
		AreaBasis:              basis,
		RepairRatePlnM2:        repairRate,
		ReplaceRatePlnM2:       replaceRate,
		TotalFloorAreaM2:       round2(totalFloor),
		TotalWallAreaM2:        round2(totalWall),
		TotalCeilingAreaM2:     round2(totalCeiling),
		TotalSurfaceAreaM2:     round2(totalSurface),
		TotalBasisAreaM2:       round2(totalBasis),
		ActiveRenovationAreaM2: round2(activeArea),
		TotalVolumeM3:          round2(totalVol),
		TotalDefects:           len(pins),
		MeasurementCount:       len(measurements),
		TotalMeasuredSpanM:     round2(totalMeasuredSpan),
		P1Count:                p1Count,
		P2Count:                p2Count,
		P3Count:                p3Count,
		SubtotalPln:            subtotal,
		ContingencyPln:         contingency,
		EstimatedTotalPln:      grandTotal,
		Items:                  items,
	}
}

func buildZoneScopeDescription(status string, defects int, critDefects int, isPl bool) string {
	if isPl {
		switch status {
		case "replace":
			if critDefects > 0 {
				return fmt.Sprintf("Demontaż i pełna wymiana warstw + pilna naprawa %d usterek krytycznych", critDefects)
			}
			return "Demontaż okładzin/elementów i pełne odtworzenie strefy"
		case "repair":
			if defects > 0 {
				return fmt.Sprintf("Naprawa powierzchniowa i wykończenie (%d notatek 3D)", defects)
			}
			return "Naprawa powierzchniowa, szpachlowanie i malowanie"
		case "ok":
			if defects > 0 {
				return fmt.Sprintf("Stan dobry — przypięto %d notatek 3D (0 PLN do zmiany statusu)", defects)
			}
			return "Stan bez zastrzeżeń — brak prac remontowych (0 PLN)"
		default:
			if defects > 0 {
				return fmt.Sprintf("Status nieznany (%d notatek 3D) — ustaw 'do naprawy' lub 'do wymiany', aby wycenić", defects)
			}
			return "Status nieznany — ustaw zakres, aby włączyć strefę do kosztorysu"
		}
	}
	switch status {
	case "replace":
		if critDefects > 0 {
			return fmt.Sprintf("Full strip-out & replacement + urgent remediation of %d critical defects", critDefects)
		}
		return "Full strip-out and replacement of zone finishes/elements"
	case "repair":
		if defects > 0 {
			return fmt.Sprintf("Surface repair, patching, and refinishing (%d 3D notes)", defects)
		}
		return "Surface repair, patching, and refinishing"
	case "ok":
		if defects > 0 {
			return fmt.Sprintf("Good condition — %d 3D notes attached (0 PLN until status changed)", defects)
		}
		return "Good condition — no renovation work required (0 PLN)"
	default:
		if defects > 0 {
			return fmt.Sprintf("Status unknown (%d 3D notes) — set 'repair' or 'replace' to price this zone", defects)
		}
		return "Status unknown — select scope to include zone in budget"
	}
}

func basisHumanLabel(basis string, isPl bool) string {
	if isPl {
		switch basis {
		case "walls":
			return "Powierzchnia ścian (|n_y| ≤ 0.45)"
		case "walls_ceiling":
			return "Ściany + sufit"
		case "total_mesh":
			return "Cała siatka 3D"
		default:
			return "Powierzchnia podłogi (n_y ≥ 0.65)"
		}
	}
	switch basis {
	case "walls":
		return "Wall surface (|n_y| ≤ 0.45)"
	case "walls_ceiling":
		return "Walls + ceiling"
	case "total_mesh":
		return "Total 3D mesh surface"
	default:
		return "Floor surface (n_y ≥ 0.65)"
	}
}

func renderBoQMarkdown(rep RenovationBoQReport, isPl bool) string {
	var b strings.Builder
	if isPl {
		b.WriteString(fmt.Sprintf("# Raport Przedmiarowy i Priorytetyzacja Cyfrowego Bliźniaka — %s\n\n", rep.AssetName))
		b.WriteString(fmt.Sprintf("- **Data wygenerowania:** `%s`\n", rep.GeneratedAt))
		b.WriteString(fmt.Sprintf("- **Rozkład powierzchni z wektorów normalnych:** Podłoga `%.2f m²` · Ściany `%.2f m²` · Sufit `%.2f m²` (cała siatka 3D: `%.2f m²`, kubatura obwiedni: `%.2f m³`)\n", rep.TotalFloorAreaM2, rep.TotalWallAreaM2, rep.TotalCeilingAreaM2, rep.TotalSurfaceAreaM2, rep.TotalVolumeM3))
		b.WriteString(fmt.Sprintf("- **Podstawa wyceny (baza m²):** %s — objęto remontem `%.2f / %.2f m²`\n", basisHumanLabel(rep.AreaBasis, true), rep.ActiveRenovationAreaM2, rep.TotalBasisAreaM2))
		b.WriteString(fmt.Sprintf("- **Priorytety stref:** `P1: %d` · `P2: %d` · `P3: %d` · Notatki 3D: `%d` · Pomiary: `%d` (`%.2f m`)\n", rep.P1Count, rep.P2Count, rep.P3Count, rep.TotalDefects, rep.MeasurementCount, rep.TotalMeasuredSpanM))
		b.WriteString(fmt.Sprintf("- **Wzór kosztorysowy:** `Koszt strefy = Baza m² × Stawka PLN/m²` (`unknown` / `ok` = `0 PLN`)\n"))
		b.WriteString(fmt.Sprintf("- **Koszt netto:** `%.2f PLN` + 10%% rezerwy (`%.2f PLN`) = **`%.2f PLN`**\n\n", rep.SubtotalPln, rep.ContingencyPln, rep.EstimatedTotalPln))
		b.WriteString("## Harmonogram i Przedmiar Stref (P1 → P3)\n\n")
		b.WriteString("| Priorytet | Strefa | Status | Podłoga (m²) | Ściany (m²) | Baza wyceny (m²) | Stawka (PLN/m²) | Koszt (PLN) | Zakres prac |\n")
		b.WriteString("| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |\n")
	} else {
		b.WriteString(fmt.Sprintf("# Digital Twin Renovation BoQ & Priority Report — %s\n\n", rep.AssetName))
		b.WriteString(fmt.Sprintf("- **Generated at:** `%s`\n", rep.GeneratedAt))
		b.WriteString(fmt.Sprintf("- **Normal-vector surface breakdown:** Floor `%.2f m²` · Walls `%.2f m²` · Ceiling `%.2f m²` (total 3D mesh: `%.2f m²`, bounding volume: `%.2f m³`)\n", rep.TotalFloorAreaM2, rep.TotalWallAreaM2, rep.TotalCeilingAreaM2, rep.TotalSurfaceAreaM2, rep.TotalVolumeM3))
		b.WriteString(fmt.Sprintf("- **Pricing area basis:** %s — active renovation `%.2f / %.2f m²`\n", basisHumanLabel(rep.AreaBasis, false), rep.ActiveRenovationAreaM2, rep.TotalBasisAreaM2))
		b.WriteString(fmt.Sprintf("- **Zone priorities:** `P1: %d` · `P2: %d` · `P3: %d` · 3D notes: `%d` · Measurements: `%d` (`%.2f m`)\n", rep.P1Count, rep.P2Count, rep.P3Count, rep.TotalDefects, rep.MeasurementCount, rep.TotalMeasuredSpanM))
		b.WriteString(fmt.Sprintf("- **Formula:** `Zone Cost = Basis Area (m²) × Unit Rate (PLN/m²)` (`unknown` / `ok` = `0 PLN`)\n"))
		b.WriteString(fmt.Sprintf("- **Estimated cost (subtotal):** `%.2f PLN` + 10%% contingency (`%.2f PLN`) = **`%.2f PLN`**\n\n", rep.SubtotalPln, rep.ContingencyPln, rep.EstimatedTotalPln))
		b.WriteString("## Zone-Ordered Renovation Schedule (P1 → P3)\n\n")
		b.WriteString("| Priority | Zone | Status | Floor (m²) | Walls (m²) | Pricing Basis (m²) | Rate (PLN/m²) | Est. Cost (PLN) | Work Scope |\n")
		b.WriteString("| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |\n")
	}

	for _, it := range rep.Items {
		b.WriteString(fmt.Sprintf(
			"| **%s** (%d) | %s | `%s` | %.2f | %.2f | %.2f | %.2f | **%.2f** | %s |\n",
			it.Priority, it.PriorityScore, it.Label, it.Status,
			it.FloorAreaM2, it.WallAreaM2, it.BasisAreaM2,
			it.UnitRatePlnM2, it.EstimatedCostPln, it.ScopeDescription,
		))
	}

	hasNotes := false
	for _, it := range rep.Items {
		if len(it.DefectNotes) > 0 {
			if !hasNotes {
				if isPl {
					b.WriteString("\n## Zarejestrowane Notatki Inżynierskie 3D wg Stref\n\n")
				} else {
					b.WriteString("\n## Recorded 3D Engineering Pin Notes by Zone\n\n")
				}
				hasNotes = true
			}
			b.WriteString(fmt.Sprintf("- **%s (%s):** %s\n", it.Label, it.Priority, strings.Join(it.DefectNotes, "; ")))
		}
	}
	return b.String()
}

func writeBoQCSV(path string, rep RenovationBoQReport) error {
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	defer f.Close()
	_, _ = f.Write([]byte{0xEF, 0xBB, 0xBF})

	w := csv.NewWriter(f)
	defer w.Flush()

	_ = w.Write([]string{
		"priority", "priority_score", "zone_id", "label", "status",
		"floor_area_m2", "wall_area_m2", "ceiling_area_m2", "surface_area_m2",
		"area_basis", "basis_area_m2", "unit_rate_pln_m2", "estimated_cost_pln",
		"defect_count", "scope_description",
	})
	for _, it := range rep.Items {
		_ = w.Write([]string{
			it.Priority,
			strconv.Itoa(it.PriorityScore),
			it.ZoneID,
			it.Label,
			it.Status,
			fmt.Sprintf("%.2f", it.FloorAreaM2),
			fmt.Sprintf("%.2f", it.WallAreaM2),
			fmt.Sprintf("%.2f", it.CeilingAreaM2),
			fmt.Sprintf("%.2f", it.SurfaceAreaM2),
			rep.AreaBasis,
			fmt.Sprintf("%.2f", it.BasisAreaM2),
			fmt.Sprintf("%.2f", it.UnitRatePlnM2),
			fmt.Sprintf("%.2f", it.EstimatedCostPln),
			strconv.Itoa(it.DefectCount),
			it.ScopeDescription,
		})
	}
	return w.Error()
}

// ComputeTwinBoQ calculates the prioritized Bill of Quantities and P1-P3 renovation schedule.
func (a *App) ComputeTwinBoQ(payloadJSON string) (string, error) {
	var req BoQRequest
	if err := json.Unmarshal([]byte(payloadJSON), &req); err != nil {
		return "", fmt.Errorf("invalid BoQ request: %w", err)
	}
	rep := computeRenovationBoQ(req)
	raw, err := json.Marshal(rep)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

// ExportRenovationReport writes Markdown + CSV Bill of Quantities reports under exports/reports/<asset>/
// with a SHA-256 integrity sidecar and publishes a NATS JetStream CloudEvent.
func (a *App) ExportRenovationReport(payloadJSON string) (string, error) {
	var req BoQRequest
	if err := json.Unmarshal([]byte(payloadJSON), &req); err != nil {
		return "", fmt.Errorf("invalid BoQ export request: %w", err)
	}
	isPl := strings.EqualFold(strings.TrimSpace(req.Language), "pl") || strings.EqualFold(strings.TrimSpace(req.Language), "Polish")
	rep := computeRenovationBoQ(req)

	cwd, _ := os.Getwd()
	safeAsset := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, strings.TrimSuffix(rep.AssetName, filepath.Ext(rep.AssetName)))
	if safeAsset == "" {
		safeAsset = "building_twin"
	}

	outDir := filepath.Clean(filepath.Join(cwd, "..", "exports", "reports", safeAsset))
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return "", fmt.Errorf("create report dir: %w", err)
	}

	stamp := time.Now().Format("20060102-150405")
	mdPath := filepath.Join(outDir, fmt.Sprintf("renovation_report_%s.md", stamp))
	csvPath := filepath.Join(outDir, fmt.Sprintf("renovation_boq_%s.csv", stamp))

	mdContent := renderBoQMarkdown(rep, isPl)
	if err := os.WriteFile(mdPath, []byte(mdContent), 0o644); err != nil {
		return "", fmt.Errorf("write markdown report: %w", err)
	}
	if err := writeBoQCSV(csvPath, rep); err != nil {
		return "", fmt.Errorf("write CSV BoQ: %w", err)
	}

	digest, _ := writeIntegritySidecar(mdPath, map[string]any{
		"kind":                "renovation_boq_report",
		"area_basis":          rep.AreaBasis,
		"estimated_total_pln": rep.EstimatedTotalPln,
		"p1_zones":            rep.P1Count,
	})
	rep.MarkdownPath = mdPath
	rep.CSVPath = csvPath
	rep.ReportSHA256 = digest

	_, _ = publishTwinCloudEvent(context.Background(), "io.nequ3d.twin.boq.exported", rep.AssetName, map[string]any{
		"area_basis":          rep.AreaBasis,
		"active_area_m2":      rep.ActiveRenovationAreaM2,
		"estimated_total_pln": rep.EstimatedTotalPln,
		"p1_count":            rep.P1Count,
		"report_sha256":       hexShort(digest),
	})

	raw, err := json.Marshal(rep)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}
