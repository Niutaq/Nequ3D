package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"
)

// PlannerPin mirrors a 3D pin note passed from the frontend (including Pin Inspector fields).
type PlannerPin struct {
	ID        int        `json:"id"`
	Text      string     `json:"text"`
	Kind      string     `json:"kind"`               // "note" | "repair" | "replace"
	Details   string     `json:"details,omitempty"`  // guidelines, dimensions, materials
	Status    string     `json:"status,omitempty"`   // "todo" | "in_progress" | "done"
	Priority  string     `json:"priority,omitempty"` // "P1" | "P2" | "P3"
	CostPln   float64    `json:"costPln,omitempty"`
	Point     [3]float64 `json:"point"`
	CreatedAt string     `json:"createdAt,omitempty"`
}

// PlannerPinInput accepts either object {x,y,z} or [x,y,z] coordinates from the UI (under "position" or "point").
type rawPlannerPin struct {
	ID        int             `json:"id"`
	Text      string          `json:"text"`
	Kind      string          `json:"kind"`
	Details   string          `json:"details,omitempty"`
	Status    string          `json:"status,omitempty"`
	Priority  string          `json:"priority,omitempty"`
	CostPln   float64         `json:"costPln,omitempty"`
	Point     json.RawMessage `json:"point"`
	Position  json.RawMessage `json:"position"`
	CreatedAt string          `json:"createdAt,omitempty"`
}

// PlanRoomExtents describes the horizontal footprint bounds (in meters) used to ground 2D fit-out modules.
type PlanRoomExtents struct {
	MinX   float64 `json:"min_x"`
	MaxX   float64 `json:"max_x"`
	MinZ   float64 `json:"min_z"`
	MaxZ   float64 `json:"max_z"`
	FloorY float64 `json:"floor_y"`
}

// FitoutProposal represents a 2D floorplan fit-out module anchored in room coordinates.
type FitoutProposal struct {
	ID        string  `json:"id"`
	Label     string  `json:"label"`
	WidthM    float64 `json:"width_m"`
	DepthM    float64 `json:"depth_m"`
	CenterX   float64 `json:"center_x"`
	CenterZ   float64 `json:"center_z"`
	PinRef    int     `json:"pin_ref,omitempty"`
	Clearance string  `json:"clearance"` // "ok" | "tight"
	Source    string  `json:"source"`    // "ai" | "user"
}

// RenovationPlanRequest carries current twin state for generating a structured renovation plan.
type RenovationPlanRequest struct {
	AssetName        string           `json:"asset_name"`
	AssetPath        string           `json:"asset_path"`
	Language         string           `json:"language"` // "en" | "pl"
	Model            string           `json:"model"`
	Scope            string           `json:"scope"` // "refresh" | "full" | "rental"
	Notes            string           `json:"notes,omitempty"`
	ImageBase64      string           `json:"image_base64,omitempty"`
	AreaBasis        string           `json:"area_basis,omitempty"`
	RepairRatePlnM2  float64          `json:"repair_rate_pln_m2,omitempty"`
	ReplaceRatePlnM2 float64          `json:"replace_rate_pln_m2,omitempty"`
	MetersPerUnit    float64          `json:"meters_per_unit,omitempty"`
	RoomExtents      *PlanRoomExtents `json:"room_extents,omitempty"`
	Zones            json.RawMessage  `json:"zones"`
	Annotations      json.RawMessage  `json:"annotations"`
	Measurements     json.RawMessage  `json:"measurements"`
	Telemetry        json.RawMessage  `json:"telemetry"`
}

// RenovationTask represents one actionable work item anchored to 3D pins or zones.
type RenovationTask struct {
	ID             string  `json:"id"`
	Title          string  `json:"title"`
	Action         string  `json:"action"`
	Kind           string  `json:"kind"`     // "note" | "repair" | "replace" | "fitout"
	Priority       string  `json:"priority"` // "P1" | "P2" | "P3"
	PinRefs        []int   `json:"pin_refs"`
	ZoneRef        string  `json:"zone_ref,omitempty"`
	EstimatedHours float64 `json:"estimated_hours"`
}

// RenovationStage groups tasks in technological renovation order.
type RenovationStage struct {
	Order   int              `json:"order"`
	Key     string           `json:"key"` // "prep" | "mep" | "surfaces" | "floors" | "fitout"
	Title   string           `json:"title"`
	Summary string           `json:"summary"`
	Tasks   []RenovationTask `json:"tasks"`
}

// PlanGrounding validates that every task reference corresponds to real twin pins/zones.
type PlanGrounding struct {
	ScorePct       int    `json:"score_pct"`
	Verdict        string `json:"verdict"` // "faithful" | "warning" | "hallucinated"
	ValidPinRefs   int    `json:"valid_pin_refs"`
	InvalidPinRefs int    `json:"invalid_pin_refs"`
	ReferencedPins int    `json:"referenced_pins"`
	TotalPins      int    `json:"total_pins"`
}

// RenovationPlanReport is the structured renovation schedule returned to the UI and exporter.
type RenovationPlanReport struct {
	SchemaVersion     int               `json:"schema_version"`
	GeneratedAt       string            `json:"generated_at"`
	AssetName         string            `json:"asset_name"`
	Language          string            `json:"language"`
	Scope             string            `json:"scope"`
	ModelUsed         string            `json:"model_used"`
	Summary           string            `json:"summary"`
	EstimatedDays     float64           `json:"estimated_days"`
	FloorAreaM2       float64           `json:"floor_area_m2"`
	WallAreaM2        float64           `json:"wall_area_m2"`
	CeilingAreaM2     float64           `json:"ceiling_area_m2"`
	EstimatedTotalPln float64           `json:"estimated_total_pln"`
	Currency          string            `json:"currency"`
	Stages            []RenovationStage `json:"stages"`
	Fitouts           []FitoutProposal  `json:"fitouts,omitempty"`
	Grounding         PlanGrounding     `json:"grounding"`
	IgnoredPinIDs     []int             `json:"ignored_pin_ids,omitempty"`
	DomainNotice      string            `json:"domain_notice,omitempty"`
	MarkdownPath      string            `json:"markdown_path,omitempty"`
	HTMLPath          string            `json:"html_path,omitempty"`
	ReportSHA256      string            `json:"report_sha256,omitempty"`
}

// RenovationBriefExportRequest carries a generated plan + optional viewport snapshot for export.
type RenovationBriefExportRequest struct {
	Plan           RenovationPlanReport `json:"plan"`
	SnapshotBase64 string               `json:"snapshot_base64,omitempty"`
	Language       string               `json:"language,omitempty"`
}

// RenovationBriefExportResult returns paths and SHA-256 digest of the exported brief.
type RenovationBriefExportResult struct {
	MarkdownPath string `json:"markdown_path"`
	HTMLPath     string `json:"html_path"`
	ReportSHA256 string `json:"report_sha256"`
}

type llmPlanStage struct {
	Key     string `json:"key"`
	Summary string `json:"summary"`
	Tasks   []struct {
		Title          string  `json:"title"`
		Action         string  `json:"action"`
		Priority       string  `json:"priority"`
		PinRefs        []int   `json:"pin_refs"`
		EstimatedHours float64 `json:"estimated_hours"`
	} `json:"tasks"`
}

type llmPlanPayload struct {
	Summary string         `json:"summary"`
	Stages  []llmPlanStage `json:"stages"`
}

func parsePlannerPins(raw json.RawMessage) []PlannerPin {
	if len(raw) == 0 {
		return nil
	}
	var items []rawPlannerPin
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil
	}
	out := make([]PlannerPin, 0, len(items))
	for _, it := range items {
		if it.ID <= 0 || strings.TrimSpace(it.Text) == "" {
			continue
		}
		rawCoord := it.Point
		if len(rawCoord) == 0 {
			rawCoord = it.Position
		}
		var pt [3]float64
		var ptObj struct {
			X float64 `json:"x"`
			Y float64 `json:"y"`
			Z float64 `json:"z"`
		}
		if len(rawCoord) > 0 {
			if err := json.Unmarshal(rawCoord, &ptObj); err == nil && (ptObj.X != 0 || ptObj.Y != 0 || ptObj.Z != 0 || strings.Contains(string(rawCoord), "{")) {
				pt = [3]float64{ptObj.X, ptObj.Y, ptObj.Z}
			} else {
				_ = json.Unmarshal(rawCoord, &pt)
			}
		}
		kind := strings.ToLower(strings.TrimSpace(it.Kind))
		if kind == "" {
			kind = "note"
		}
		status := strings.ToLower(strings.TrimSpace(it.Status))
		if status != "in_progress" && status != "done" {
			status = "todo"
		}
		prio := strings.ToUpper(strings.TrimSpace(it.Priority))
		if prio != "P1" && prio != "P2" && prio != "P3" {
			prio = ""
		}
		out = append(out, PlannerPin{
			ID:        it.ID,
			Text:      strings.TrimSpace(it.Text),
			Kind:      kind,
			Details:   strings.TrimSpace(it.Details),
			Status:    status,
			Priority:  prio,
			CostPln:   math.Max(0, it.CostPln),
			Point:     pt,
			CreatedAt: it.CreatedAt,
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func normalizePlanScope(scope string) string {
	switch strings.ToLower(strings.TrimSpace(scope)) {
	case "refresh", "full", "rental":
		return strings.ToLower(strings.TrimSpace(scope))
	default:
		return "full"
	}
}

func classifyPinStageKey(pin PlannerPin) string {
	text := strings.ToLower(pin.Text)
	if pin.Kind == "replace" {
		if containsAnyWord(text, "lamp", "light", "oświetl", "toilet", "toaleta", "wc", "sink", "zlew", "umywalk", "pipe", "rur", "window", "okn", "door", "drzwi", "balcon", "balkon") {
			return "mep"
		}
		return "prep"
	}
	if containsAnyWord(text, "demol", "rozbiór", "wyburz", "skuć", "remove", "strip", "gruz") {
		return "prep"
	}
	if containsAnyWord(text, "lamp", "light", "oświetl", "toilet", "toaleta", "wc", "sink", "zlew", "umywalk", "pipe", "rur", "electr", "gniazd", "prąd", "window", "okn", "door", "drzwi", "radiator", "grzejnik") {
		return "mep"
	}
	if containsAnyWord(text, "floor", "podłog", "parquet", "parkiet", "panel", "tile", "płytk", "terakot", "bathroom", "łazienk", "balcon", "balkon", "taras") {
		return "floors"
	}
	if pin.Kind == "repair" || containsAnyWord(text, "wall", "ścian", "ceiling", "sufit", "paint", "malow", "crack", "pęk", "wilgo", "moist", "damp", "tynk", "gładź", "plaster") {
		return "surfaces"
	}
	if containsAnyWord(text, "bed", "łóżk", "sofa", "kanap", "cabinet", "szaf", "wardrobe", "shelf", "regał", "desk", "biurk", "kitchen", "kuchn", "table", "stół", "chair", "krzes", "zabudow", "meble", "curtain", "zasłon", "plant", "roślin") {
		return "fitout"
	}
	return "surfaces"
}

func containsAnyWord(text string, needles ...string) bool {
	for _, n := range needles {
		if strings.Contains(text, n) {
			return true
		}
	}
	return false
}

func stageMeta(key string, isPl bool) (int, string, string) {
	switch key {
	case "prep":
		if isPl {
			return 1, "Przygotowanie i demontaż", "Zabezpieczenie powierzchni, demontaż zużytych elementów i przygotowanie frontu robót."
		}
		return 1, "Prep & Demolition", "Site protection, removal of worn elements, and clearing work areas."
	case "mep":
		if isPl {
			return 2, "Instalacje i stolarka", "Prace elektryczne, wod-kan, oświetlenie oraz regulacja/wymiana okien i drzwi."
		}
		return 2, "MEP & Openings", "Electrical, plumbing fixtures, lighting points, and window/door adjustments."
	case "surfaces":
		if isPl {
			return 3, "Ściany, sufity i naprawy", "Naprawa spękań, szpachlowanie, gruntowanie i malowanie powierzchni."
		}
		return 3, "Walls, Ceilings & Repairs", "Crack repairs, skimming, priming, and painting of interior surfaces."
	case "floors":
		if isPl {
			return 4, "Podłogi i strefy mokre", "Renowacja lub wymiana posadzek, hydroizolacja i wykończenie strefy balkonu/łazienki."
		}
		return 4, "Floors & Wet Zones", "Flooring renewal, waterproofing, and balcony/bathroom surface finishing."
	default:
		if isPl {
			return 5, "Zabudowa i wyposażenie", "Montaż zabudowy meblowej, ustawienie wyposażenia i odbiór końcowy."
		}
		return 5, "Built-in Fit-out & Furniture", "Cabinetry installation, furniture placement, and final walkthrough."
	}
}

func buildDeterministicStages(pins []PlannerPin, boq RenovationBoQReport, scope string, isPl bool) []RenovationStage {
	keys := []string{"prep", "mep", "surfaces", "floors", "fitout"}
	grouped := map[string][]PlannerPin{}
	for _, p := range pins {
		k := classifyPinStageKey(p)
		grouped[k] = append(grouped[k], p)
	}

	scopeFactor := 1.0
	if scope == "refresh" {
		scopeFactor = 0.75
	} else if scope == "rental" {
		scopeFactor = 0.85
	}

	stages := make([]RenovationStage, 0, len(keys))
	primaryZone := boqPrimaryZoneLabel(boq, isPl)

	for _, k := range keys {
		order, title, summary := stageMeta(k, isPl)
		stagePins := grouped[k]
		tasks := make([]RenovationTask, 0, len(stagePins)+1)

		for idx, p := range stagePins {
			prio := "P3"
			hours := 3.0 * scopeFactor
			kind := p.Kind
			combinedText := strings.ToLower(p.Text + " " + p.Details)
			if p.Kind == "replace" || containsAnyWord(combinedText, criticalDefectKeywords...) {
				prio = "P1"
				hours = 6.0 * scopeFactor
			} else if p.Kind == "repair" {
				prio = "P2"
				hours = 4.0 * scopeFactor
			} else if k == "fitout" {
				kind = "fitout"
				hours = 2.5 * scopeFactor
			}
			if p.Priority == "P1" || p.Priority == "P2" || p.Priority == "P3" {
				prio = p.Priority
			}

			cleanText := strings.TrimSpace(strings.TrimPrefix(p.Text, "[AI]"))
			taskTitle := cleanText
			if p.Status == "done" {
				hours = 0
				taskTitle = ternaryStr(isPl, "[GOTOWE] ", "[DONE] ") + cleanText
			}
			var action string
			if isPl {
				switch kind {
				case "replace":
					action = fmt.Sprintf("Wymiana i montaż nowego elementu dla punktu P%d (%s).", p.ID, cleanText)
				case "repair":
					action = fmt.Sprintf("Naprawa / renowacja usterki wskazanej w P%d (%s).", p.ID, cleanText)
				case "fitout":
					action = fmt.Sprintf("Dopasowanie zabudowy lub układu dla elementu P%d (%s).", p.ID, cleanText)
				default:
					action = fmt.Sprintf("Weryfikacja i wykonanie prac zgodnie z notatką P%d (%s).", p.ID, cleanText)
				}
			} else {
				switch kind {
				case "replace":
					action = fmt.Sprintf("Remove and replace item flagged at P%d (%s).", p.ID, cleanText)
				case "repair":
					action = fmt.Sprintf("Repair and restore surface/item noted at P%d (%s).", p.ID, cleanText)
				case "fitout":
					action = fmt.Sprintf("Plan built-in fit-out or placement around P%d (%s).", p.ID, cleanText)
				default:
					action = fmt.Sprintf("Inspect and execute scope from note P%d (%s).", p.ID, cleanText)
				}
			}
			if p.Details != "" && IsBuildingRelevantPinText(p.Text, p.Details) {
				action += " " + p.Details
			}
			if p.CostPln > 0 {
				action += fmt.Sprintf(" (%.0f PLN)", p.CostPln)
			}

			tasks = append(tasks, RenovationTask{
				ID:             fmt.Sprintf("%s-%d", k, idx+1),
				Title:          taskTitle,
				Action:         action,
				Kind:           kind,
				Priority:       prio,
				PinRefs:        []int{p.ID},
				ZoneRef:        primaryZone,
				EstimatedHours: math.Round(hours*10) / 10,
			})
		}

		// Ensure baseline spatial tasks exist for surfaces/floors when BoQ reports measurable area
		if k == "surfaces" && len(tasks) == 0 && boq.TotalWallAreaM2 > 0 {
			hrs := math.Max(4.0, math.Round((boq.TotalWallAreaM2/12.0)*scopeFactor*10)/10)
			tasks = append(tasks, RenovationTask{
				ID:             "surfaces-base",
				Title:          ternaryStr(isPl, "Odświeżenie i malowanie ścian", "Wall preparation and painting"),
				Action:         ternaryStr(isPl, fmt.Sprintf("Gruntowanie i dwukrotne malowanie ścian (%.1f m²).", boq.TotalWallAreaM2), fmt.Sprintf("Prime and apply two paint coats across %.1f m² of walls.", boq.TotalWallAreaM2)),
				Kind:           "repair",
				Priority:       "P2",
				PinRefs:        []int{},
				ZoneRef:        primaryZone,
				EstimatedHours: hrs,
			})
		}
		if k == "floors" && len(tasks) == 0 && boq.TotalFloorAreaM2 > 0 {
			hrs := math.Max(4.0, math.Round((boq.TotalFloorAreaM2/8.0)*scopeFactor*10)/10)
			tasks = append(tasks, RenovationTask{
				ID:             "floors-base",
				Title:          ternaryStr(isPl, "Przegląd i zabezpieczenie posadzki", "Floor inspection and finishing"),
				Action:         ternaryStr(isPl, fmt.Sprintf("Wyrównanie i wykończenie posadzki na powierzchni %.1f m².", boq.TotalFloorAreaM2), fmt.Sprintf("Inspect, level, and finish %.1f m² of floor area.", boq.TotalFloorAreaM2)),
				Kind:           "note",
				Priority:       "P3",
				PinRefs:        []int{},
				ZoneRef:        primaryZone,
				EstimatedHours: hrs,
			})
		}

		if len(tasks) > 0 {
			stages = append(stages, RenovationStage{
				Order:   order,
				Key:     k,
				Title:   title,
				Summary: summary,
				Tasks:   tasks,
			})
		}
	}
	return stages
}

func boqPrimaryZoneLabel(boq RenovationBoQReport, isPl bool) string {
	if len(boq.Items) > 0 && strings.TrimSpace(boq.Items[0].Label) != "" {
		return boq.Items[0].Label
	}
	if isPl {
		return "Główna strefa"
	}
	return "Main Zone"
}

func refinePlanWithOllama(
	ctx context.Context,
	req RenovationPlanRequest,
	pins []PlannerPin,
	boq RenovationBoQReport,
	baseStages []RenovationStage,
	isPl bool,
) (string, []RenovationStage, string) {
	chosenModel := sanitizeOllamaModel(req.Model)
	if len(pins) == 0 && len(baseStages) == 0 {
		return "", baseStages, chosenModel
	}

	installed := listInstalledOllamaModels(ctx)
	if len(installed) > 0 {
		found := false
		for _, m := range installed {
			if strings.EqualFold(m, chosenModel) {
				found = true
				break
			}
		}
		if !found {
			chosenModel = installed[0]
		}
	}

	pinLines := make([]string, 0, len(pins))
	for _, p := range pins {
		meta := p.Kind
		if p.Priority != "" {
			meta += ", " + p.Priority
		}
		if p.Status == "done" {
			meta += ", done"
		} else if p.Status == "in_progress" {
			meta += ", in_progress"
		}
		line := fmt.Sprintf("- P%d [%s]: %s", p.ID, meta, p.Text)
		if p.Details != "" {
			line += " — " + p.Details
		}
		if p.CostPln > 0 {
			line += fmt.Sprintf(" (est. %.0f PLN)", p.CostPln)
		}
		pinLines = append(pinLines, line)
	}
	stageKeys := make([]string, 0, len(baseStages))
	for _, st := range baseStages {
		stageKeys = append(stageKeys, st.Key)
	}

	scopeLabel := normalizePlanScope(req.Scope)
	langInstr := "Write all titles, summaries, and actions in concise natural English."
	if isPl {
		langInstr = "Wszystkie tytuły, podsumowania i opisy zadań napisz po polsku, zwięźle i konkretnie."
	}

	userNotes := strings.TrimSpace(req.Notes)
	if userNotes == "" {
		userNotes = "(none)"
	}

	prompt := fmt.Sprintf(
		`You are a senior renovation & interior fit-out planner working on a 3D digital twin.
Asset: %s
Scope: %s
Floor area: %.1f m2 | Wall area: %.1f m2 | Ceiling area: %.1f m2
Estimated BoQ total: %.0f PLN
User notes: %s
3D Pins:
%s

%s
Return ONLY valid JSON matching:
{"summary":"2-3 sentence executive renovation summary referencing real metrics","stages":[{"key":"%s","summary":"1 sentence stage focus","tasks":[{"title":"short task title","action":"concrete work instruction referencing P#","priority":"P1|P2|P3","pin_refs":[1],"estimated_hours":4.0}]}]}
Rules:
- Use ONLY stage keys from: prep, mep, surfaces, floors, fitout.
- Use ONLY pin IDs present in the 3D Pins list above in pin_refs. Never invent pin IDs or square meters.`,
		boq.AssetName,
		scopeLabel,
		boq.TotalFloorAreaM2,
		boq.TotalWallAreaM2,
		boq.TotalCeilingAreaM2,
		boq.EstimatedTotalPln,
		userNotes,
		strings.Join(pinLines, "\n"),
		langInstr,
		strings.Join(stageKeys, "|"),
	)

	msg := map[string]any{
		"role":    "user",
		"content": prompt,
	}
	rawB64 := strings.TrimSpace(req.ImageBase64)
	if idx := strings.Index(rawB64, ","); idx != -1 {
		rawB64 = rawB64[idx+1:]
	}
	if rawB64 != "" && isVisionCapableModel(chosenModel) {
		msg["images"] = []string{rawB64}
	}

	reqBody := map[string]any{
		"model":    chosenModel,
		"stream":   false,
		"think":    false,
		"format":   "json",
		"messages": []map[string]any{msg},
		"options": map[string]any{
			"temperature": 0.2,
			"num_predict": 1100,
			"num_ctx":     4096,
		},
	}

	encoded, err := json.Marshal(reqBody)
	if err != nil {
		return "", baseStages, chosenModel
	}
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://localhost:11434/api/chat", bytes.NewReader(encoded))
	if err != nil {
		return "", baseStages, chosenModel
	}
	httpReq.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 90 * time.Second}
	resp, err := client.Do(httpReq)
	if err != nil {
		return "", baseStages, chosenModel
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", baseStages, chosenModel
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", baseStages, chosenModel
	}

	var chatResp struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	}
	if err := json.Unmarshal(body, &chatResp); err != nil {
		return "", baseStages, chosenModel
	}

	jsonStr := extractPlannerJSONObject(chatResp.Message.Content)
	if jsonStr == "" {
		return "", baseStages, chosenModel
	}
	var parsed llmPlanPayload
	if err := json.Unmarshal([]byte(jsonStr), &parsed); err != nil || len(parsed.Stages) == 0 {
		return "", baseStages, chosenModel
	}

	primaryZone := boqPrimaryZoneLabel(boq, isPl)
	pinByID := map[int]PlannerPin{}
	for _, p := range pins {
		pinByID[p.ID] = p
	}

	stageByKey := map[string]RenovationStage{}
	for _, st := range baseStages {
		stageByKey[st.Key] = st
	}

	merged := make([]RenovationStage, 0, len(parsed.Stages))
	for _, llmSt := range parsed.Stages {
		key := strings.ToLower(strings.TrimSpace(llmSt.Key))
		order, defTitle, defSummary := stageMeta(key, isPl)
		if order == 5 && key != "fitout" && key != "prep" && key != "mep" && key != "surfaces" && key != "floors" {
			continue
		}
		summary := strings.TrimSpace(llmSt.Summary)
		if summary == "" {
			summary = defSummary
		}
		tasks := make([]RenovationTask, 0, len(llmSt.Tasks))
		for idx, t := range llmSt.Tasks {
			title := strings.TrimSpace(t.Title)
			action := strings.TrimSpace(t.Action)
			if title == "" || action == "" {
				continue
			}
			prio := strings.ToUpper(strings.TrimSpace(t.Priority))
			if prio != "P1" && prio != "P2" && prio != "P3" {
				prio = "P2"
			}
			hrs := t.EstimatedHours
			if hrs <= 0 || hrs > 200 {
				hrs = 3.0
			}
			kind := "note"
			if key == "fitout" {
				kind = "fitout"
			}
			for _, pid := range t.PinRefs {
				if p, ok := pinByID[pid]; ok && p.Kind != "" {
					kind = p.Kind
					break
				}
			}
			tasks = append(tasks, RenovationTask{
				ID:             fmt.Sprintf("%s-ai-%d", key, idx+1),
				Title:          title,
				Action:         action,
				Kind:           kind,
				Priority:       prio,
				PinRefs:        t.PinRefs,
				ZoneRef:        primaryZone,
				EstimatedHours: math.Round(hrs*10) / 10,
			})
		}
		if len(tasks) > 0 {
			merged = append(merged, RenovationStage{
				Order:   order,
				Key:     key,
				Title:   defTitle,
				Summary: summary,
				Tasks:   tasks,
			})
		}
	}

	if len(merged) == 0 {
		return strings.TrimSpace(parsed.Summary), baseStages, chosenModel
	}
	sort.Slice(merged, func(i, j int) bool { return merged[i].Order < merged[j].Order })
	return strings.TrimSpace(parsed.Summary), merged, chosenModel
}

func extractPlannerJSONObject(raw string) string {
	start := strings.IndexByte(raw, '{')
	end := strings.LastIndexByte(raw, '}')
	if start < 0 || end <= start {
		return ""
	}
	return strings.TrimSpace(raw[start : end+1])
}

func validatePlanGrounding(stages []RenovationStage, pins []PlannerPin) ([]RenovationStage, PlanGrounding) {
	validSet := map[int]bool{}
	for _, p := range pins {
		validSet[p.ID] = true
	}
	referencedSet := map[int]bool{}
	validRefs := 0
	invalidRefs := 0

	for si := range stages {
		for ti := range stages[si].Tasks {
			cleanRefs := make([]int, 0, len(stages[si].Tasks[ti].PinRefs))
			for _, pid := range stages[si].Tasks[ti].PinRefs {
				if validSet[pid] {
					validRefs++
					referencedSet[pid] = true
					cleanRefs = append(cleanRefs, pid)
				} else {
					invalidRefs++
				}
			}
			stages[si].Tasks[ti].PinRefs = cleanRefs
		}
	}

	score := 100
	if validRefs+invalidRefs > 0 {
		score = int(math.Round(float64(validRefs) / float64(validRefs+invalidRefs) * 100))
	}
	if len(pins) > 0 && len(referencedSet) < len(pins) {
		coverage := int(math.Round(float64(len(referencedSet)) / float64(len(pins)) * 100))
		score = (score*2 + coverage) / 3
	}

	verdict := "faithful"
	if invalidRefs > 0 || score < 85 {
		verdict = "warning"
	}
	if score < 55 {
		verdict = "hallucinated"
	}

	return stages, PlanGrounding{
		ScorePct:       score,
		Verdict:        verdict,
		ValidPinRefs:   validRefs,
		InvalidPinRefs: invalidRefs,
		ReferencedPins: len(referencedSet),
		TotalPins:      len(pins),
	}
}

func computeEstimatedDays(stages []RenovationStage) float64 {
	totalHours := 0.0
	for _, st := range stages {
		for _, t := range st.Tasks {
			totalHours += t.EstimatedHours
		}
	}
	if totalHours <= 0 {
		return 1.0
	}
	return math.Round((totalHours/7.5)*10) / 10
}

type fitoutPreset struct {
	keywords []string
	labelEn  string
	labelPl  string
	widthM   float64
	depthM   float64
}

var fitoutPresets = []fitoutPreset{
	{[]string{"cabinet", "wardrobe", "shelf", "szaf", "zabudow", "regał", "garderob"}, "Built-in wardrobe", "Zabudowa szafy", 1.60, 0.60},
	{[]string{"kitchen", "counter", "kuchn", "blat", "aneks"}, "Kitchenette unit", "Zabudowa kuchenna", 1.80, 0.65},
	{[]string{"desk", "table", "biurk", "stół"}, "Workstation / desk", "Strefa biurka", 1.40, 0.70},
	{[]string{"bed", "łóżk"}, "Bed zone", "Strefa łóżka", 2.00, 1.60},
	{[]string{"sofa", "couch", "kanap"}, "Lounge / sofa", "Strefa wypoczynku", 2.00, 0.90},
	{[]string{"balcon", "terrace", "balkon", "taras"}, "Balcony deck / seating", "Aranżacja balkonu", 1.50, 0.90},
	{[]string{"sink", "vanity", "umywalk", "zlew", "bathroom", "łazienk"}, "Vanity / wet module", "Moduł łazienkowy", 1.10, 0.60},
}

func clampFitoutToExtents(item FitoutProposal, ext *PlanRoomExtents) FitoutProposal {
	if ext == nil {
		item.Clearance = "ok"
		return item
	}
	roomW := ext.MaxX - ext.MinX
	roomD := ext.MaxZ - ext.MinZ
	if roomW <= 0.2 || roomD <= 0.2 {
		item.Clearance = "ok"
		return item
	}

	// Orient deeper dimension along deeper room axis if needed, and cap to 85% of room span
	if item.WidthM > roomW*0.85 && item.DepthM <= roomW*0.85 && item.WidthM <= roomD*0.85 {
		item.WidthM, item.DepthM = item.DepthM, item.WidthM
	}
	if item.WidthM > roomW*0.85 {
		item.WidthM = math.Round(roomW*0.80*100) / 100
	}
	if item.DepthM > roomD*0.85 {
		item.DepthM = math.Round(roomD*0.80*100) / 100
	}

	minCX := ext.MinX + item.WidthM/2
	maxCX := ext.MaxX - item.WidthM/2
	if minCX <= maxCX {
		item.CenterX = math.Max(minCX, math.Min(maxCX, item.CenterX))
	} else {
		item.CenterX = (ext.MinX + ext.MaxX) / 2
	}

	minCZ := ext.MinZ + item.DepthM/2
	maxCZ := ext.MaxZ - item.DepthM/2
	if minCZ <= maxCZ {
		item.CenterZ = math.Max(minCZ, math.Min(maxCZ, item.CenterZ))
	} else {
		item.CenterZ = (ext.MinZ + ext.MaxZ) / 2
	}

	item.CenterX = math.Round(item.CenterX*100) / 100
	item.CenterZ = math.Round(item.CenterZ*100) / 100

	passX := roomW - item.WidthM
	passZ := roomD - item.DepthM
	if math.Min(passX, passZ) < 0.80 {
		item.Clearance = "tight"
	} else {
		item.Clearance = "ok"
	}
	return item
}

func buildGroundedFitoutProposals(pins []PlannerPin, ext *PlanRoomExtents, notes string, isPl bool) []FitoutProposal {
	var out []FitoutProposal
	usedPreset := map[int]bool{}

	for _, p := range pins {
		low := strings.ToLower(p.Text)
		for idx, pr := range fitoutPresets {
			if containsAnyWord(low, pr.keywords...) {
				if usedPreset[idx] && len(out) >= 5 {
					break
				}
				usedPreset[idx] = true
				item := FitoutProposal{
					ID:      fmt.Sprintf("fit-%d", len(out)+1),
					Label:   ternaryStr(isPl, pr.labelPl, pr.labelEn),
					WidthM:  pr.widthM,
					DepthM:  pr.depthM,
					CenterX: p.Point[0],
					CenterZ: p.Point[2],
					PinRef:  p.ID,
					Source:  "ai",
				}
				out = append(out, clampFitoutToExtents(item, ext))
				break
			}
		}
		if len(out) >= 5 {
			break
		}
	}

	// Also honor user's explicit fit-out goal in notes if not already covered by pins
	lowNotes := strings.ToLower(strings.TrimSpace(notes))
	if lowNotes != "" && len(out) < 5 {
		for idx, pr := range fitoutPresets {
			if !usedPreset[idx] && containsAnyWord(lowNotes, pr.keywords...) {
				cx, cz := 0.0, 0.0
				if ext != nil {
					cx = ext.MinX + pr.widthM/2 + 0.15
					cz = (ext.MinZ + ext.MaxZ) / 2
				}
				item := FitoutProposal{
					ID:      fmt.Sprintf("fit-%d", len(out)+1),
					Label:   ternaryStr(isPl, pr.labelPl, pr.labelEn),
					WidthM:  pr.widthM,
					DepthM:  pr.depthM,
					CenterX: cx,
					CenterZ: cz,
					Source:  "ai",
				}
				out = append(out, clampFitoutToExtents(item, ext))
				usedPreset[idx] = true
				if len(out) >= 5 {
					break
				}
			}
		}
	}
	return out
}

func buildFallbackPlanSummary(rep RenovationPlanReport, isPl bool) string {
	if isPl {
		return fmt.Sprintf(
			"Plan remontu (%s) dla %s obejmuje %d etapów na powierzchni %.1f m² podłogi i %.1f m² ścian (szacowany czas: %.1f dni roboczych).",
			rep.Scope, rep.AssetName, len(rep.Stages), rep.FloorAreaM2, rep.WallAreaM2, rep.EstimatedDays,
		)
	}
	return fmt.Sprintf(
		"Renovation plan (%s) for %s covers %d stages across %.1f m² floor and %.1f m² walls (estimated duration: %.1f workdays).",
		rep.Scope, rep.AssetName, len(rep.Stages), rep.FloorAreaM2, rep.WallAreaM2, rep.EstimatedDays,
	)
}

// GenerateRenovationPlan builds a grounded, staged renovation & fit-out plan from 3D pins, zones, and BoQ telemetry.
func (a *App) GenerateRenovationPlan(payloadJSON string) (string, error) {
	ctx, span := edgeTracer().Start(context.Background(), "nequ3d.edge.renovation_plan")
	defer span.End()

	var req RenovationPlanRequest
	if err := json.Unmarshal([]byte(payloadJSON), &req); err != nil {
		return "", fmt.Errorf("invalid renovation plan request: %w", err)
	}

	isPl := strings.EqualFold(strings.TrimSpace(req.Language), "pl") || strings.EqualFold(strings.TrimSpace(req.Language), "Polish")
	scope := normalizePlanScope(req.Scope)
	allPins := parsePlannerPins(req.Annotations)
	pins, ignoredPinIDs := FilterBuildingPins(allPins)

	assetName := strings.TrimSpace(req.AssetName)
	if assetName == "" && strings.TrimSpace(req.AssetPath) != "" {
		assetName = filepath.Base(req.AssetPath)
	}
	if assetName == "" {
		assetName = "building_twin"
	}

	boq := computeRenovationBoQ(BoQRequest{
		AssetName:        assetName,
		Language:         req.Language,
		AreaBasis:        req.AreaBasis,
		RepairRatePlnM2:  req.RepairRatePlnM2,
		ReplaceRatePlnM2: req.ReplaceRatePlnM2,
		MetersPerUnit:    req.MetersPerUnit,
		Zones:            req.Zones,
		Annotations:      req.Annotations,
		Measurements:     req.Measurements,
		Telemetry:        req.Telemetry,
	})

	if envWarn := EvaluateBuildingEnvelopeWarning(boq.TotalFloorAreaM2, boq.TotalWallAreaM2, req.RoomExtents, assetName, isPl); envWarn != "" {
		return "", fmt.Errorf("%s", envWarn)
	}

	var notices []string
	if ok, reason := ValidateBuildingPrompt(req.Notes, isPl); !ok {
		if len(pins) == 0 && boq.TotalFloorAreaM2 <= 0 {
			return "", fmt.Errorf("%s", reason)
		}
		req.Notes = ""
		notices = append(notices, reason)
	}
	if len(ignoredPinIDs) > 0 {
		parts := make([]string, 0, len(ignoredPinIDs))
		for _, id := range ignoredPinIDs {
			parts = append(parts, fmt.Sprintf("P%d", id))
		}
		if isPl {
			notices = append(notices, fmt.Sprintf("Pominięto niebudowlane notatki: %s.", strings.Join(parts, ", ")))
		} else {
			notices = append(notices, fmt.Sprintf("Ignored non-building notes: %s.", strings.Join(parts, ", ")))
		}
	}

	pinExtraCost := 0.0
	for _, p := range pins {
		pinExtraCost += p.CostPln
	}

	baseStages := buildDeterministicStages(pins, boq, scope, isPl)
	llmCtx, cancel := context.WithTimeout(ctx, 95*time.Second)
	defer cancel()

	summary, refinedStages, modelUsed := refinePlanWithOllama(llmCtx, req, pins, boq, baseStages, isPl)
	validatedStages, grounding := validatePlanGrounding(refinedStages, pins)
	fitouts := buildGroundedFitoutProposals(pins, req.RoomExtents, req.Notes, isPl)

	report := RenovationPlanReport{
		SchemaVersion:     1,
		GeneratedAt:       time.Now().UTC().Format(time.RFC3339),
		AssetName:         boq.AssetName,
		Language:          ternaryStr(isPl, "pl", "en"),
		Scope:             scope,
		ModelUsed:         modelUsed,
		Summary:           summary,
		EstimatedDays:     computeEstimatedDays(validatedStages),
		FloorAreaM2:       boq.TotalFloorAreaM2,
		WallAreaM2:        boq.TotalWallAreaM2,
		CeilingAreaM2:     boq.TotalCeilingAreaM2,
		EstimatedTotalPln: boq.EstimatedTotalPln + pinExtraCost,
		Currency:          "PLN",
		Stages:            validatedStages,
		Fitouts:           fitouts,
		Grounding:         grounding,
		IgnoredPinIDs:     ignoredPinIDs,
		DomainNotice:      strings.Join(notices, " "),
	}
	if strings.TrimSpace(report.Summary) == "" {
		report.Summary = buildFallbackPlanSummary(report, isPl)
	}

	span.SetAttributes(
		attribute.String("nequ3d.plan.asset", report.AssetName),
		attribute.String("nequ3d.plan.scope", report.Scope),
		attribute.Int("nequ3d.plan.stages", len(report.Stages)),
		attribute.Int("nequ3d.plan.grounding_pct", report.Grounding.ScorePct),
	)

	_, _ = publishTwinCloudEvent(ctx, "io.nequ3d.twin.plan.generated", report.AssetName, map[string]any{
		"scope":         report.Scope,
		"stages":        len(report.Stages),
		"total_pins":    report.Grounding.TotalPins,
		"grounding_pct": report.Grounding.ScorePct,
		"model":         report.ModelUsed,
	})

	out, err := json.Marshal(report)
	if err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		return "", err
	}
	return string(out), nil
}

func renderRenovationPlanMarkdown(rep RenovationPlanReport, isPl bool) string {
	var b strings.Builder
	if isPl {
		fmt.Fprintf(&b, "# Plan remontu i zabudowy — %s\n\n", rep.AssetName)
		fmt.Fprintf(&b, "- **Wariant:** `%s` | **Model:** `%s` | **Wiarygodność (AI Grounding):** `%d%% (%s)`\n", rep.Scope, rep.ModelUsed, rep.Grounding.ScorePct, rep.Grounding.Verdict)
		fmt.Fprintf(&b, "- **Powierzchnia:** Podłoga `%.1f m²` · Ściany `%.1f m²` · Sufit `%.1f m²`\n", rep.FloorAreaM2, rep.WallAreaM2, rep.CeilingAreaM2)
		fmt.Fprintf(&b, "- **Szacowany czas:** `%.1f dni roboczych` | **Budżet orientacyjny:** `%.0f %s`\n\n", rep.EstimatedDays, rep.EstimatedTotalPln, rep.Currency)
		fmt.Fprintf(&b, "## Podsumowanie\n\n%s\n\n", rep.Summary)
	} else {
		fmt.Fprintf(&b, "# Renovation & Fit-out Brief — %s\n\n", rep.AssetName)
		fmt.Fprintf(&b, "- **Scope:** `%s` | **Model:** `%s` | **AI Grounding:** `%d%% (%s)`\n", rep.Scope, rep.ModelUsed, rep.Grounding.ScorePct, rep.Grounding.Verdict)
		fmt.Fprintf(&b, "- **Areas:** Floor `%.1f m²` · Walls `%.1f m²` · Ceiling `%.1f m²`\n", rep.FloorAreaM2, rep.WallAreaM2, rep.CeilingAreaM2)
		fmt.Fprintf(&b, "- **Estimated duration:** `%.1f workdays` | **Estimated budget:** `%.0f %s`\n\n", rep.EstimatedDays, rep.EstimatedTotalPln, rep.Currency)
		fmt.Fprintf(&b, "## Summary\n\n%s\n\n", rep.Summary)
	}

	for _, st := range rep.Stages {
		fmt.Fprintf(&b, "## %d. %s\n\n%s\n\n", st.Order, st.Title, st.Summary)
		if isPl {
			b.WriteString("| Priorytet | Zadanie | Zakres prac | Piny | Czas (h) |\n|---|---|---|---|---|\n")
		} else {
			b.WriteString("| Priority | Task | Action | Pins | Hours |\n|---|---|---|---|---|\n")
		}
		for _, t := range st.Tasks {
			refs := "-"
			if len(t.PinRefs) > 0 {
				parts := make([]string, 0, len(t.PinRefs))
				for _, r := range t.PinRefs {
					parts = append(parts, fmt.Sprintf("P%d", r))
				}
				refs = strings.Join(parts, ", ")
			}
			fmt.Fprintf(&b, "| %s | %s | %s | %s | %.1f |\n", t.Priority, t.Title, t.Action, refs, t.EstimatedHours)
		}
		b.WriteString("\n")
	}
	if len(rep.Fitouts) > 0 {
		if isPl {
			b.WriteString("## Moduły zabudowy (Rzut 2D)\n\n| Moduł | Wymiary (m) | Kotwica | Przejście |\n|---|---|---|---|\n")
		} else {
			b.WriteString("## 2D Fit-out Modules\n\n| Module | Dimensions (m) | Anchor | Clearance |\n|---|---|---|---|\n")
		}
		for _, f := range rep.Fitouts {
			pinStr := "-"
			if f.PinRef > 0 {
				pinStr = fmt.Sprintf("P%d", f.PinRef)
			}
			clr := ternaryStr(f.Clearance == "tight", ternaryStr(isPl, "< 0.80 m (wąsko)", "< 0.80 m (tight)"), "≥ 0.80 m OK")
			fmt.Fprintf(&b, "| %s | %.2f × %.2f | %s | %s |\n", f.Label, f.WidthM, f.DepthM, pinStr, clr)
		}
		b.WriteString("\n")
	}
	return b.String()
}

func renderRenovationPlanHTML(rep RenovationPlanReport, snapshotDataURL string, isPl bool) string {
	var b strings.Builder
	title := ternaryStr(isPl, "Plan remontu i zabudowy", "Renovation & Fit-out Brief")
	b.WriteString("<!doctype html><html><head><meta charset=\"utf-8\">")
	fmt.Fprintf(&b, "<title>%s — %s</title>", title, escapeHTMLText(rep.AssetName))
	b.WriteString(`<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:980px;margin:28px auto;padding:0 20px;color:#0f172a;line-height:1.5}
h1{font-size:1.5rem;margin-bottom:6px}
.meta{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:16px 0}
.card{border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;background:#f8fafc}
.lbl{font-size:0.72rem;text-transform:uppercase;color:#475569;font-weight:700}
.val{font-size:1.05rem;font-weight:800;color:#0f766e}
.snap{margin:16px 0;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;background:#0b0f17;text-align:center}
.snap img{max-width:100%;max-height:420px;object-fit:contain}
table{width:100%;border-collapse:collapse;margin:10px 0 22px;font-size:0.9rem}
th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;vertical-align:top}
th{background:#f1f5f9;font-size:0.78rem;text-transform:uppercase}
.pill{display:inline-block;padding:2px 7px;border-radius:999px;font-size:0.75rem;font-weight:700;background:#e0f2fe;color:#0369a1}
@media print{body{margin:10px}}
</style></head><body>`)
	fmt.Fprintf(&b, "<h1>%s — %s</h1>", title, escapeHTMLText(rep.AssetName))
	fmt.Fprintf(&b, "<p>%s</p>", escapeHTMLText(rep.Summary))
	b.WriteString(`<div class="meta">`)
	fmt.Fprintf(&b, `<div class="card"><div class="lbl">%s</div><div class="val">%.1f m²</div></div>`, ternaryStr(isPl, "Podłoga", "Floor"), rep.FloorAreaM2)
	fmt.Fprintf(&b, `<div class="card"><div class="lbl">%s</div><div class="val">%.1f m²</div></div>`, ternaryStr(isPl, "Ściany", "Walls"), rep.WallAreaM2)
	fmt.Fprintf(&b, `<div class="card"><div class="lbl">%s</div><div class="val">%.1f d</div></div>`, ternaryStr(isPl, "Szac. czas", "Est. time"), rep.EstimatedDays)
	fmt.Fprintf(&b, `<div class="card"><div class="lbl">%s</div><div class="val">%d%%</div></div>`, "AI Grounding", rep.Grounding.ScorePct)
	b.WriteString(`</div>`)

	if strings.HasPrefix(snapshotDataURL, "data:image/") {
		fmt.Fprintf(&b, `<div class="snap"><img src="%s" alt="2D/3D Scan Snapshot"></div>`, snapshotDataURL)
	}

	for _, st := range rep.Stages {
		fmt.Fprintf(&b, "<h2>%d. %s</h2><p>%s</p><table><thead><tr><th>%s</th><th>%s</th><th>%s</th><th>%s</th><th>%s</th></tr></thead><tbody>",
			st.Order,
			escapeHTMLText(st.Title),
			escapeHTMLText(st.Summary),
			ternaryStr(isPl, "Priorytet", "Priority"),
			ternaryStr(isPl, "Zadanie", "Task"),
			ternaryStr(isPl, "Zakres", "Action"),
			ternaryStr(isPl, "Piny", "Pins"),
			ternaryStr(isPl, "Godz.", "Hours"),
		)
		for _, t := range st.Tasks {
			refs := "-"
			if len(t.PinRefs) > 0 {
				parts := make([]string, 0, len(t.PinRefs))
				for _, r := range t.PinRefs {
					parts = append(parts, fmt.Sprintf(`<span class="pill">P%d</span>`, r))
				}
				refs = strings.Join(parts, " ")
			}
			fmt.Fprintf(&b, "<tr><td><strong>%s</strong></td><td>%s</td><td>%s</td><td>%s</td><td>%.1f</td></tr>",
				escapeHTMLText(t.Priority),
				escapeHTMLText(t.Title),
				escapeHTMLText(t.Action),
				refs,
				t.EstimatedHours,
			)
		}
		b.WriteString("</tbody></table>")
	}
	if len(rep.Fitouts) > 0 {
		fmt.Fprintf(&b, "<h2>%s</h2><table><thead><tr><th>%s</th><th>%s</th><th>%s</th><th>%s</th></tr></thead><tbody>",
			ternaryStr(isPl, "Moduły zabudowy (Rzut 2D)", "2D Fit-out Modules"),
			ternaryStr(isPl, "Moduł", "Module"),
			ternaryStr(isPl, "Wymiary", "Dimensions"),
			ternaryStr(isPl, "Kotwica", "Anchor"),
			ternaryStr(isPl, "Przejście", "Clearance"),
		)
		for _, f := range rep.Fitouts {
			pinStr := "-"
			if f.PinRef > 0 {
				pinStr = fmt.Sprintf(`<span class="pill">P%d</span>`, f.PinRef)
			}
			clr := ternaryStr(f.Clearance == "tight", ternaryStr(isPl, "< 0.80 m (wąsko)", "< 0.80 m (tight)"), "≥ 0.80 m OK")
			fmt.Fprintf(&b, "<tr><td><strong>%s</strong></td><td>%.2f × %.2f m</td><td>%s</td><td>%s</td></tr>",
				escapeHTMLText(f.Label), f.WidthM, f.DepthM, pinStr, escapeHTMLText(clr),
			)
		}
		b.WriteString("</tbody></table>")
	}
	b.WriteString("</body></html>")
	return b.String()
}

func escapeHTMLText(s string) string {
	r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", `"`, "&quot;")
	return r.Replace(s)
}

// ExportRenovationBrief writes Markdown + printable HTML renovation briefs under exports/reports/<asset>/
// with a SHA-256 integrity sidecar and publishes a CloudEvent.
func (a *App) ExportRenovationBrief(payloadJSON string) (string, error) {
	var req RenovationBriefExportRequest
	if err := json.Unmarshal([]byte(payloadJSON), &req); err != nil {
		return "", fmt.Errorf("invalid brief export request: %w", err)
	}
	lang := req.Language
	if strings.TrimSpace(lang) == "" {
		lang = req.Plan.Language
	}
	isPl := strings.EqualFold(strings.TrimSpace(lang), "pl") || strings.EqualFold(strings.TrimSpace(lang), "Polish")

	cwd, _ := os.Getwd()
	safeAsset := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			return r
		}
		return '_'
	}, strings.TrimSuffix(req.Plan.AssetName, filepath.Ext(req.Plan.AssetName)))
	if safeAsset == "" {
		safeAsset = "building_twin"
	}

	outDir := filepath.Clean(filepath.Join(cwd, "..", "exports", "reports", safeAsset))
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return "", fmt.Errorf("create brief dir: %w", err)
	}

	stamp := time.Now().Format("20060102-150405")
	mdPath := filepath.Join(outDir, fmt.Sprintf("renovation_brief_%s.md", stamp))
	htmlPath := filepath.Join(outDir, fmt.Sprintf("renovation_brief_%s.html", stamp))

	if err := os.WriteFile(mdPath, []byte(renderRenovationPlanMarkdown(req.Plan, isPl)), 0o644); err != nil {
		return "", fmt.Errorf("write brief markdown: %w", err)
	}
	if err := os.WriteFile(htmlPath, []byte(renderRenovationPlanHTML(req.Plan, req.SnapshotBase64, isPl)), 0o644); err != nil {
		return "", fmt.Errorf("write brief html: %w", err)
	}

	digest, _ := writeIntegritySidecar(mdPath, map[string]any{
		"kind":          "renovation_brief",
		"scope":         req.Plan.Scope,
		"stages":        len(req.Plan.Stages),
		"grounding_pct": req.Plan.Grounding.ScorePct,
	})

	_, _ = publishTwinCloudEvent(context.Background(), "io.nequ3d.twin.plan.exported", req.Plan.AssetName, map[string]any{
		"scope":         req.Plan.Scope,
		"stages":        len(req.Plan.Stages),
		"report_sha256": hexShort(digest),
	})

	res := RenovationBriefExportResult{
		MarkdownPath: mdPath,
		HTMLPath:     htmlPath,
		ReportSHA256: digest,
	}
	raw, err := json.Marshal(res)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

var _ trace.Span
