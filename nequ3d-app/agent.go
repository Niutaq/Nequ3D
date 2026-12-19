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
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"go.opentelemetry.io/otel/attribute"
)

type agentRequest struct {
	Goal         string `json:"goal"`
	Model        string `json:"model"`
	Language     string `json:"language"`
	AssetPath    string `json:"asset_path"`
	Bpp          string `json:"bpp"`
	Steps        string `json:"steps"`
	Telemetry    string `json:"telemetry"`
	ImageBase64  string `json:"image_base64"`
	LocatePrompt string `json:"locate_prompt"`
}

type agentStep struct {
	Tool    string `json:"tool"`
	Status  string `json:"status"`
	Detail  string `json:"detail"`
	Payload any    `json:"payload,omitempty"`
}

type agentPlan struct {
	Tools []string `json:"tools"`
}

// RunRenovationAgent executes a local tool-using renovation workflow via Ollama planning + Go tools.
func (a *App) RunRenovationAgent(requestJSON string) (string, error) {
	_, agentSpan := edgeTracer().Start(context.Background(), "nequ3d.edge.renovation_agent")
	defer agentSpan.End()

	var req agentRequest
	if err := json.Unmarshal([]byte(requestJSON), &req); err != nil {
		return "", fmt.Errorf("invalid agent request: %w", err)
	}
	if req.Goal == "" {
		req.Goal = "Analyze the building scan for renovation priorities by zone."
	}
	if req.Language == "" {
		req.Language = "English"
	}
	if req.Bpp == "" {
		req.Bpp = "5"
	}
	if req.Steps == "" {
		req.Steps = "150"
	}
	hasLocatePrompt := strings.TrimSpace(req.LocatePrompt) != ""
	isPlReq := strings.EqualFold(strings.TrimSpace(req.Language), "pl") || strings.EqualFold(strings.TrimSpace(req.Language), "Polish")
	if ok, reason := ValidateBuildingPrompt(req.Goal, isPlReq); !ok {
		return "", fmt.Errorf("%s", reason)
	}
	if hasLocatePrompt {
		if ok, reason := ValidateBuildingPrompt(req.LocatePrompt, isPlReq); !ok {
			return "", fmt.Errorf("%s", reason)
		}
	} else {
		req.LocatePrompt = "damaged wall, crack, moisture stain, window, door"
	}
	if envWarn := EvaluateBuildingEnvelopeWarning(0, 0, nil, req.AssetPath, isPlReq); envWarn != "" {
		return "", fmt.Errorf("%s", envWarn)
	}

	emit := func(step agentStep) {
		if raw, err := json.Marshal(step); err == nil {
			application.Get().Event.Emit("agentStep", string(raw))
		}
	}

	plannedTools, err := a.planAgentTools(req)
	if err != nil {
		emit(agentStep{Tool: "plan", Status: "error", Detail: err.Error()})
	}
	tools := normalizeAgentPlan(plannedTools, req, hasLocatePrompt)
	agentSpan.SetAttributes(
		attribute.String("nequ3d.agent.model", sanitizeOllamaModel(req.Model)),
		attribute.StringSlice("nequ3d.agent.tools", tools),
	)
	emit(agentStep{Tool: "plan", Status: "ok", Detail: strings.Join(tools, ","), Payload: tools})

	telemetry := strings.TrimSpace(req.Telemetry)
	var locateResult string
	var manifestSummary any
	var boqReport *RenovationBoQReport
	var advice string

	for _, tool := range tools {
		switch strings.ToLower(strings.TrimSpace(tool)) {
		case "process_model":
			if req.AssetPath == "" {
				emit(agentStep{Tool: tool, Status: "skipped", Detail: "no asset_path"})
				continue
			}
			emit(agentStep{Tool: tool, Status: "running", Detail: filepath.Base(req.AssetPath)})
			out, err := a.ProcessModel(req.AssetPath, req.Bpp, req.Steps)
			if err != nil {
				emit(agentStep{Tool: tool, Status: "error", Detail: err.Error()})
				return "", err
			}
			telemetry = out
			emit(agentStep{Tool: tool, Status: "ok", Detail: "pipeline finished"})
		case "read_manifest":
			emit(agentStep{Tool: tool, Status: "running", Detail: "twin_manifest"})
			summary, err := summarizeTwinFromTelemetry(telemetry)
			if err != nil {
				emit(agentStep{Tool: tool, Status: "error", Detail: err.Error()})
			} else {
				manifestSummary = summary
				emit(agentStep{Tool: tool, Status: "ok", Detail: "manifest loaded", Payload: summary})
			}
		case "estimate_boq":
			emit(agentStep{Tool: tool, Status: "running", Detail: "BoQ & P1-P3"})
			rep := computeRenovationBoQ(BoQRequest{
				AssetName: filepath.Base(req.AssetPath),
				Language:  req.Language,
				Telemetry: json.RawMessage(preferRawJSON(telemetry)),
			})
			boqReport = &rep
			emit(agentStep{
				Tool:    tool,
				Status:  "ok",
				Detail:  fmt.Sprintf("P1:%d P2:%d · %.0f PLN", rep.P1Count, rep.P2Count, rep.EstimatedTotalPln),
				Payload: rep,
			})
		case "locate_objects":
			if req.ImageBase64 == "" {
				emit(agentStep{Tool: tool, Status: "skipped", Detail: "no image"})
				continue
			}
			emit(agentStep{Tool: tool, Status: "running", Detail: req.LocatePrompt})
			out, err := a.LocateObjects(req.ImageBase64, req.LocatePrompt)
			if err != nil {
				emit(agentStep{Tool: tool, Status: "error", Detail: err.Error()})
			} else {
				locateResult = out
				emit(agentStep{Tool: tool, Status: "ok", Detail: "detections ready"})
			}
		case "advice", "generate_advice":
			emit(agentStep{Tool: tool, Status: "running", Detail: "ollama"})
			adviceTelemetry := json.RawMessage("{}")
			if telemetry != "" {
				adviceTelemetry = json.RawMessage(preferRawJSON(telemetry))
			}
			advicePayload := map[string]any{
				"model":     sanitizeOllamaModel(req.Model),
				"language":  req.Language,
				"telemetry": adviceTelemetry,
			}
			if isVisionCapableModel(sanitizeOllamaModel(req.Model)) && req.ImageBase64 != "" {
				advicePayload["image_base64"] = req.ImageBase64
			}
			var ctxParts []string
			if manifestSummary != nil {
				var zoneSummary any = manifestSummary
				if m, ok := manifestSummary.(map[string]any); ok {
					zoneSummary = map[string]any{
						"zones":                 compactZonesForLLM(m["zones"]),
						"zone_count":            m["zone_count"],
						"prim_count":            m["prim_count"],
						"total_floor_area_m2":   roundMetric(m["total_floor_area_m2"]),
						"total_wall_area_m2":    roundMetric(m["total_wall_area_m2"]),
						"total_surface_area_m2": roundMetric(m["total_surface_area_m2"]),
						"total_volume_m3":       roundMetric(m["total_volume_m3"]),
					}
				}
				if rawZones, err := json.Marshal(zoneSummary); err == nil {
					ctxParts = append(ctxParts, "Use building zones from twin_manifest when prioritizing renovation (rounded m² only — do not invent bbox coordinates): "+string(rawZones))
				}
			}
			if boqReport != nil {
				boqDigest := map[string]any{
					"total_surface_area_m2":     boqReport.TotalSurfaceAreaM2,
					"active_renovation_area_m2": boqReport.ActiveRenovationAreaM2,
					"p1_count":                  boqReport.P1Count,
					"p2_count":                  boqReport.P2Count,
					"subtotal_pln":              boqReport.SubtotalPln,
					"estimated_total_pln":       boqReport.EstimatedTotalPln,
					"items":                     boqReport.Items,
				}
				if rawBoq, err := json.Marshal(boqDigest); err == nil {
					ctxParts = append(ctxParts, "Deterministic Bill of Quantities (BoQ) & P1-P3 priorities (cite exact m² and PLN only from here): "+string(rawBoq))
				}
			}
			if locateResult != "" && locateResult != "null" {
				ctxParts = append(ctxParts, "Locate detections: "+locateResult)
			}
			if len(ctxParts) > 0 {
				advicePayload["instruction_context"] = strings.Join(ctxParts, "\n")
			}
			body, _ := json.Marshal(advicePayload)
			out, err := a.GenerateRenovationAdvice(string(body))
			if err != nil {
				// Keep the agent usable when Ollama is offline (common on first demo).
				offline := buildOfflineAdvice(req, telemetry, manifestSummary, locateResult)
				emit(agentStep{Tool: tool, Status: "ok", Detail: "offline fallback (Ollama unavailable)", Payload: err.Error()})
				advice = offline
				application.Get().Event.Emit("llmDone", offline)
			} else {
				advice = out
				emit(agentStep{Tool: tool, Status: "ok", Detail: "advice ready"})
			}
		case "save_annotations":
			emit(agentStep{Tool: tool, Status: "skipped", Detail: "UI owns SaveTwinAnnotations"})
		default:
			emit(agentStep{Tool: tool, Status: "skipped", Detail: "unknown tool"})
		}
	}

	var faithReport *FaithfulnessReport
	if advice != "" {
		isPl := strings.EqualFold(req.Language, "Polish") || strings.EqualFold(req.Language, "pl")
		faithTel := preferStringJSON(telemetry)
		if boqReport != nil {
			var telObj map[string]any
			if json.Unmarshal([]byte(faithTel), &telObj) == nil && telObj != nil {
				telObj["boq"] = boqReport
				if mergedRaw, err := json.Marshal(telObj); err == nil {
					faithTel = string(mergedRaw)
				}
			}
		}
		rep := evaluateAdviceFaithfulnessInternal(advice, faithTel, sanitizeOllamaModel(req.Model), isPl)
		faithReport = &rep
		emit(agentStep{
			Tool:    "verify_faithfulness",
			Status:  "ok",
			Detail:  fmt.Sprintf("%d%% (%s)", rep.ScorePct, rep.Verdict),
			Payload: rep,
		})
		if app := application.Get(); app != nil {
			if rawFaith, err := json.Marshal(rep); err == nil {
				app.Event.Emit("llmFaithfulness", string(rawFaith))
			}
		}
	}

	agentSubject := filepath.Base(req.AssetPath)
	if agentSubject == "" || agentSubject == "." {
		agentSubject = "building_twin"
	}
	scorePct := 0
	if faithReport != nil {
		scorePct = faithReport.ScorePct
	}
	_, _ = publishTwinCloudEvent(context.Background(), "io.nequ3d.twin.agent.completed", agentSubject, map[string]any{
		"model":            sanitizeOllamaModel(req.Model),
		"tools":            tools,
		"faithfulness_pct": scorePct,
	})

	result, _ := json.Marshal(map[string]any{
		"status":           "ok",
		"tools":            tools,
		"telemetry":        json.RawMessage(preferRawJSON(telemetry)),
		"manifest_summary": manifestSummary,
		"boq":              boqReport,
		"locate":           json.RawMessage(preferRawJSON(locateResult)),
		"advice":           advice,
		"faithfulness":     faithReport,
		"completed_at":     time.Now().UTC().Format(time.RFC3339),
	})
	if app := application.Get(); app != nil {
		app.Event.Emit("agentDone", string(result))
	}
	return string(result), nil
}

func preferStringJSON(s string) string {
	if json.Valid([]byte(s)) {
		return s
	}
	return "{}"
}

func normalizeAgentPlan(raw []string, req agentRequest, hasLocatePrompt bool) []string {
	hasTelemetry := strings.TrimSpace(req.Telemetry) != ""
	hasAsset := strings.TrimSpace(req.AssetPath) != ""
	wantLocate := false
	for _, t := range raw {
		if strings.EqualFold(strings.TrimSpace(t), "locate_objects") {
			wantLocate = true
			break
		}
	}

	var normalized []string
	if !hasTelemetry && hasAsset {
		normalized = append(normalized, "process_model")
	}
	normalized = append(normalized, "read_manifest", "estimate_boq")
	if wantLocate && hasLocatePrompt && req.ImageBase64 != "" {
		normalized = append(normalized, "locate_objects")
	}
	normalized = append(normalized, "advice")
	return normalized
}

func (a *App) planAgentTools(req agentRequest) ([]string, error) {
	model := sanitizeOllamaModel(req.Model)
	prompt := fmt.Sprintf(`You are a renovation digital-twin planner. Reply with ONLY JSON: {"tools":["..."]}.
Allowed tools: process_model, read_manifest, estimate_boq, locate_objects, advice, save_annotations.
Goal: %s
Has asset_path: %t
Has telemetry: %t
Has image: %t
Language: %s
Prefer the minimal useful sequence.`, req.Goal, req.AssetPath != "", req.Telemetry != "", req.ImageBase64 != "", req.Language)

	body, _ := json.Marshal(OllamaRequest{
		Model:  model,
		Prompt: prompt,
		Stream: false,
		Options: map[string]any{
			"temperature": 0.0,
			"num_ctx":     4096,
		},
	})
	client := &http.Client{Timeout: 2 * time.Minute}
	resp, err := client.Post("http://localhost:11434/api/generate", "application/json", bytes.NewBuffer(body))
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		b, _ := io.ReadAll(resp.Body)
		return nil, fmt.Errorf("ollama plan HTTP %d: %s", resp.StatusCode, trimForError(b))
	}
	var ollamaResp OllamaResponse
	if err := json.NewDecoder(resp.Body).Decode(&ollamaResp); err != nil {
		return nil, err
	}
	text := strings.TrimSpace(ollamaResp.Response)
	start := strings.Index(text, "{")
	end := strings.LastIndex(text, "}")
	if start < 0 || end <= start {
		return nil, fmt.Errorf("no JSON plan in model response")
	}
	var plan agentPlan
	if err := json.Unmarshal([]byte(text[start:end+1]), &plan); err != nil {
		return nil, err
	}
	if len(plan.Tools) == 0 {
		return nil, fmt.Errorf("empty tool plan")
	}
	return plan.Tools, nil
}

func preferRawJSON(s string) []byte {
	if s == "" {
		return []byte("null")
	}
	if json.Valid([]byte(s)) {
		return []byte(s)
	}
	b, _ := json.Marshal(s)
	return b
}

func buildOfflineAdvice(req agentRequest, telemetry string, manifestSummary any, locateResult string) string {
	var b strings.Builder
	if strings.EqualFold(req.Language, "Polish") || strings.EqualFold(req.Language, "pl") {
		b.WriteString("## Raport remontowy (tryb offline — Ollama niedostępna)\n\n")
		b.WriteString("1. Uruchom lokalnie: `ollama serve` oraz `ollama pull gemma:2b`.\n")
		b.WriteString("2. Przejrzyj strefy w twin_manifest i ustaw status (ok / replace).\n")
		b.WriteString("3. Użyj pomiarów i Locate in view do priorytetyzacji uszkodzeń.\n\n")
	} else {
		b.WriteString("## Renovation report (offline — Ollama unavailable)\n\n")
		b.WriteString("1. Start local AI: `ollama serve` then `ollama pull gemma:2b`.\n")
		b.WriteString("2. Review building zones in twin_manifest and set status (ok / replace).\n")
		b.WriteString("3. Use measurements and Locate in view to prioritize damage.\n\n")
	}
	if req.Goal != "" {
		b.WriteString("**Goal:** ")
		b.WriteString(req.Goal)
		b.WriteString("\n\n")
	}
	if manifestSummary != nil {
		raw, _ := json.MarshalIndent(manifestSummary, "", "  ")
		b.WriteString("### Twin summary\n```json\n")
		b.Write(raw)
		b.WriteString("\n```\n\n")
	}
	if telemetry != "" {
		b.WriteString("### Pipeline telemetry present\n")
		b.WriteString("NTC/mesh metrics are available in the left panel; export Omniverse layers from twin_dir when ready.\n\n")
	}
	if locateResult != "" && locateResult != "null" {
		b.WriteString("### Locate detections\n```json\n")
		b.WriteString(locateResult)
		b.WriteString("\n```\n")
	}
	return b.String()
}

func summarizeTwinFromTelemetry(telemetry string) (map[string]any, error) {
	if telemetry == "" {
		return nil, fmt.Errorf("no telemetry")
	}
	var tel map[string]any
	if err := json.Unmarshal([]byte(telemetry), &tel); err != nil {
		return nil, err
	}
	summary := map[string]any{
		"zones":                compactZonesForLLM(tel["zones"]),
		"twin_manifest_path":   tel["twin_manifest_path"],
		"twin_dir":             tel["twin_dir"],
		"omniverse_export_dir": tel["omniverse_export_dir"],
		"simready_ready":       tel["simready_ready"],
		"total_floor_area_m2":  roundMetric(tel["total_floor_area_m2"]),
		"total_wall_area_m2":   roundMetric(tel["total_wall_area_m2"]),
		"total_surface_area_m2": roundMetric(tel["total_surface_area_m2"]),
		"total_volume_m3":      roundMetric(tel["total_volume_m3"]),
	}
	if twinDir, _ := tel["twin_dir"].(string); twinDir != "" {
		manifestPath := filepath.Join(twinDir, "twin_manifest.json")
		if raw, err := os.ReadFile(manifestPath); err == nil {
			var manifest map[string]any
			if json.Unmarshal(raw, &manifest) == nil {
				summary["zone_count"] = len(asSlice(manifest["zones"]))
				summary["prim_count"] = len(asSlice(manifest["prims"]))
				summary["up_axis"] = manifest["up_axis"]
				summary["meters_per_unit"] = manifest["meters_per_unit"]
				if z := compactZonesForLLM(manifest["zones"]); len(z) > 0 {
					summary["zones"] = z
				}
				summary["total_floor_area_m2"] = roundMetric(manifest["total_floor_area_m2"])
				summary["total_wall_area_m2"] = roundMetric(manifest["total_wall_area_m2"])
				summary["total_surface_area_m2"] = roundMetric(manifest["total_surface_area_m2"])
				summary["total_volume_m3"] = roundMetric(manifest["total_volume_m3"])
			}
		}
	}
	return summary, nil
}

func roundMetric(v any) any {
	switch x := v.(type) {
	case float64:
		return math.Round(x*100) / 100
	case float32:
		return math.Round(float64(x)*100) / 100
	case int:
		return x
	case int64:
		return x
	default:
		return v
	}
}

func compactZonesForLLM(zones any) []map[string]any {
	items := asSlice(zones)
	out := make([]map[string]any, 0, len(items))
	for _, z := range items {
		zm, ok := z.(map[string]any)
		if !ok {
			continue
		}
		row := map[string]any{
			"id":     zm["id"],
			"label":  zm["label"],
			"status": zm["status"],
		}
		if p, ok := zm["priority"]; ok && p != nil && p != "" {
			row["priority"] = p
		}
		if pc, ok := zm["prim_count"]; ok {
			row["prim_count"] = pc
		}
		for _, k := range []string{
			"floor_area_m2", "wall_area_m2", "ceiling_area_m2",
			"surface_area_m2", "footprint_m2", "volume_m3",
		} {
			if v, ok := zm[k]; ok && v != nil {
				row[k] = roundMetric(v)
			}
		}
		out = append(out, row)
	}
	return out
}

func asSlice(v any) []any {
	if s, ok := v.([]any); ok {
		return s
	}
	return nil
}
