package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"sort"
	"strings"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"
)

// OllamaModelInfo describes a locally installed Ollama model for the UI selector.
type OllamaModelInfo struct {
	Name   string  `json:"name"`
	SizeGB float64 `json:"size_gb"`
	Vision bool    `json:"vision"`
}

// ListOllamaModels returns locally installed Ollama models (Vision models first)
// as a JSON array so the frontend dropdown only displays actually installed models.
func (a *App) ListOllamaModels() (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost:11434/api/tags", nil)
	if err != nil {
		return "[]", err
	}
	resp, err := (&http.Client{Timeout: 4 * time.Second}).Do(req)
	if err != nil {
		return "[]", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "[]", fmt.Errorf("ollama tags HTTP %d", resp.StatusCode)
	}
	var payload struct {
		Models []struct {
			Name string `json:"name"`
			Size int64  `json:"size"`
		} `json:"models"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return "[]", err
	}
	out := make([]OllamaModelInfo, 0, len(payload.Models))
	for _, m := range payload.Models {
		name := strings.TrimSpace(m.Name)
		if name == "" {
			continue
		}
		gb := math.Round((float64(m.Size)/1e9)*10) / 10
		out = append(out, OllamaModelInfo{
			Name:   name,
			SizeGB: gb,
			Vision: isVisionCapableModel(name),
		})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Vision != out[j].Vision {
			return out[i].Vision
		}
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	raw, err := json.Marshal(out)
	if err != nil {
		return "[]", err
	}
	return string(raw), nil
}

// VisionDetection is a single 2D bounding-box detection normalized to [0, 1]
// image space so the frontend can raycast its center onto the 3D mesh.
type VisionDetection struct {
	Label      string  `json:"label"`
	Kind       string  `json:"kind"` // "note" | "repair" | "replace"
	Confidence float64 `json:"confidence"`
	X1         float64 `json:"x1"`
	Y1         float64 `json:"y1"`
	X2         float64 `json:"x2"`
	Y2         float64 `json:"y2"`
	CX         float64 `json:"cx"`
	CY         float64 `json:"cy"`
}

// VisionDetectionResult is returned by DetectViewObjectsWithVision.
type VisionDetectionResult struct {
	Model      string            `json:"model"`
	Detections []VisionDetection `json:"detections"`
	Message    string            `json:"message,omitempty"`
}

var preferredVisionModels = []string{
	"qwen3.5:4b",
	"qwen2.5vl:7b",
	"qwen2.5vl:3b",
	"gemma3:4b",
	"llava",
}

func isVisionCapableModel(model string) bool {
	m := strings.ToLower(strings.TrimSpace(model))
	return strings.HasPrefix(m, "qwen3.5") ||
		strings.HasPrefix(m, "qwen2.5vl") ||
		strings.HasPrefix(m, "gemma3") ||
		strings.HasPrefix(m, "llava") ||
		strings.HasPrefix(m, "minicpm-v")
}

func listInstalledOllamaModels(ctx context.Context) []string {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost:11434/api/tags", nil)
	if err != nil {
		return nil
	}
	client := &http.Client{Timeout: 4 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	var payload struct {
		Models []struct {
			Name string `json:"name"`
		} `json:"models"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil
	}
	out := make([]string, 0, len(payload.Models))
	for _, m := range payload.Models {
		if n := strings.TrimSpace(m.Name); n != "" {
			out = append(out, n)
		}
	}
	return out
}

func selectBestVisionModel(requested string, installed []string) string {
	reqClean := strings.TrimSpace(requested)
	if reqClean != "" && isVisionCapableModel(reqClean) {
		if len(installed) == 0 {
			return reqClean
		}
		for _, inst := range installed {
			if strings.EqualFold(inst, reqClean) || strings.HasPrefix(strings.ToLower(inst), strings.ToLower(reqClean)+":") {
				return inst
			}
		}
	}
	for _, pref := range preferredVisionModels {
		for _, inst := range installed {
			if strings.EqualFold(inst, pref) || strings.HasPrefix(strings.ToLower(inst), strings.ToLower(pref)) {
				return inst
			}
		}
	}
	for _, inst := range installed {
		if isVisionCapableModel(inst) {
			return inst
		}
	}
	if reqClean != "" && isVisionCapableModel(reqClean) {
		return reqClean
	}
	return "qwen3.5:4b"
}

type rawVisionDetection struct {
	Label      string    `json:"label"`
	Name       string    `json:"name"`
	Kind       string    `json:"kind"`
	Category   string    `json:"category"`
	Severity   string    `json:"severity"`
	Confidence float64   `json:"confidence"`
	BBox2D     []float64 `json:"bbox_2d"`
	BBox       []float64 `json:"bbox"`
	Box        []float64 `json:"box"`
}

func normalizePinKind(kind, severity, label string) string {
	joined := strings.ToLower(strings.TrimSpace(kind + " " + severity + " " + label))
	switch {
	case strings.Contains(joined, "replace"),
		strings.Contains(joined, "wymian"),
		strings.Contains(joined, "critical"),
		strings.Contains(joined, "severe"),
		strings.Contains(joined, "broken"):
		return "replace"
	case strings.Contains(joined, "repair"),
		strings.Contains(joined, "napraw"),
		strings.Contains(joined, "crack"),
		strings.Contains(joined, "pęk"),
		strings.Contains(joined, "damage"),
		strings.Contains(joined, "uszkodz"),
		strings.Contains(joined, "damp"),
		strings.Contains(joined, "wilgo"),
		strings.Contains(joined, "stain"),
		strings.Contains(joined, "zaciek"),
		strings.Contains(joined, "defect"):
		return "repair"
	default:
		return "note"
	}
}

func stripMarkdownJSONFence(raw string) string {
	s := strings.TrimSpace(raw)
	if strings.HasPrefix(s, "```") {
		if nl := strings.IndexByte(s, '\n'); nl != -1 {
			s = s[nl+1:]
		}
		if end := strings.LastIndex(s, "```"); end != -1 {
			s = s[:end]
		}
		s = strings.TrimSpace(s)
	}
	startObj := strings.IndexByte(s, '{')
	startArr := strings.IndexByte(s, '[')
	start := -1
	endChar := byte('}')
	if startObj >= 0 && (startArr < 0 || startObj < startArr) {
		start = startObj
		endChar = '}'
	} else if startArr >= 0 {
		start = startArr
		endChar = ']'
	}
	if start >= 0 {
		if end := strings.LastIndexByte(s, endChar); end > start {
			return s[start : end+1]
		}
	}
	return s
}

func clamp01(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

func parseVisionDetections(raw string) []VisionDetection {
	cleaned := stripMarkdownJSONFence(raw)
	if cleaned == "" {
		return nil
	}

	var items []rawVisionDetection
	var wrapper struct {
		Detections []rawVisionDetection `json:"detections"`
		Objects    []rawVisionDetection `json:"objects"`
		Items      []rawVisionDetection `json:"items"`
	}
	if err := json.Unmarshal([]byte(cleaned), &wrapper); err == nil &&
		(len(wrapper.Detections) > 0 || len(wrapper.Objects) > 0 || len(wrapper.Items) > 0) {
		items = append(items, wrapper.Detections...)
		items = append(items, wrapper.Objects...)
		items = append(items, wrapper.Items...)
	} else {
		_ = json.Unmarshal([]byte(cleaned), &items)
	}

	if len(items) == 0 {
		return nil
	}

	// Determine coordinate scale across all returned boxes (0..1, 0..100, or 0..1000).
	maxVal := 0.0
	for _, it := range items {
		box := firstNonEmptyBox(it.BBox2D, it.BBox, it.Box)
		for _, v := range box {
			if v > maxVal {
				maxVal = v
			}
		}
	}
	scale := 1000.0
	if maxVal <= 1.05 {
		scale = 1.0
	} else if maxVal <= 100.5 {
		scale = 100.0
	}

	out := make([]VisionDetection, 0, len(items))
	for _, it := range items {
		box := firstNonEmptyBox(it.BBox2D, it.BBox, it.Box)
		if len(box) < 4 {
			continue
		}
		label := strings.TrimSpace(it.Label)
		if label == "" {
			label = strings.TrimSpace(it.Name)
		}
		if label == "" {
			continue
		}
		x1 := clamp01(box[0] / scale)
		y1 := clamp01(box[1] / scale)
		x2 := clamp01(box[2] / scale)
		y2 := clamp01(box[3] / scale)
		if x2 < x1 {
			x1, x2 = x2, x1
		}
		if y2 < y1 {
			y1, y2 = y2, y1
		}
		if (x2-x1) < 0.01 || (y2-y1) < 0.01 {
			continue
		}
		conf := it.Confidence
		if conf <= 0 {
			conf = 0.75
		} else if conf > 1 && conf <= 100 {
			conf = conf / 100.0
		}
		conf = clamp01(conf)

		cx := (x1 + x2) / 2.0
		cy := (y1 + y2) / 2.0
		// Deduplicate near-identical label + center.
		dup := false
		for _, prev := range out {
			if strings.EqualFold(prev.Label, label) && math.Hypot(prev.CX-cx, prev.CY-cy) < 0.06 {
				dup = true
				break
			}
		}
		if dup {
			continue
		}

		out = append(out, VisionDetection{
			Label:      label,
			Kind:       normalizePinKind(it.Kind, it.Severity+" "+it.Category, label),
			Confidence: math.Round(conf*100) / 100,
			X1:         math.Round(x1*1000) / 1000,
			Y1:         math.Round(y1*1000) / 1000,
			X2:         math.Round(x2*1000) / 1000,
			Y2:         math.Round(y2*1000) / 1000,
			CX:         math.Round(cx*1000) / 1000,
			CY:         math.Round(cy*1000) / 1000,
		})
		if len(out) >= 8 {
			break
		}
	}
	return out
}

func firstNonEmptyBox(boxes ...[]float64) []float64 {
	for _, b := range boxes {
		if len(b) >= 4 {
			return b
		}
	}
	return nil
}

// DetectViewObjectsWithVision runs a local Ollama Vision-Language Model on a
// 3D viewport snapshot and returns normalized 2D bounding boxes for 2D->3D
// raycasting and automatic pin placement in annotations.usda.
func (a *App) DetectViewObjectsWithVision(imageBase64 string, prompt string, model string, lang string) (string, error) {
	rawB64 := strings.TrimSpace(imageBase64)
	if idx := strings.Index(rawB64, ","); idx != -1 {
		rawB64 = rawB64[idx+1:]
	}
	if rawB64 == "" {
		return "", fmt.Errorf("empty viewport image")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()

	installed := listInstalledOllamaModels(ctx)
	chosenModel := selectBestVisionModel(model, installed)

	ctx, span := edgeTracer().Start(ctx, "nequ3d.edge.vision_autopin",
		trace.WithAttributes(
			attribute.String("nequ3d.vision.model", chosenModel),
			attribute.String("nequ3d.vision.prompt", strings.TrimSpace(prompt)),
		),
	)
	defer span.End()

	isPL := strings.EqualFold(strings.TrimSpace(lang), "pl")
	focus := strings.TrimSpace(prompt)
	if ok, reason := ValidateBuildingPrompt(focus, isPL); !ok {
		return "", fmt.Errorf("%s", reason)
	}
	var userPrompt string
	if isPL {
		if focus != "" {
			userPrompt = fmt.Sprintf(
				`Zlokalizuj na tym widoku modelu 3D pomieszczenia/budynku maksymalnie 6 widocznych elementów pasujących do zapytania: "%s". Zwróć WYŁĄCZNIE poprawny obiekt JSON w formacie: {"detections":[{"label":"krótka polska nazwa","kind":"note|repair|replace","confidence":0.85,"bbox_2d":[x1,y1,x2,y2]}]}. Współrzędne bbox_2d podaj jako liczby całkowite od 0 do 1000 (0=lewa/góra, 1000=prawa/dół). Użyj kind="repair" dla uszkodzeń/usterek, "replace" dla poważnych zniszczeń, "note" dla elementów wyposażenia/architektury.`,
				focus,
			)
		} else {
			userPrompt = `Jesteś inspektorem budowlanym analizującym zrzut widoku 3D wnętrza lub budynku. Wskaż maksymalnie 6 najbardziej wyraźnych elementów architektonicznych, wyposażenia lub potencjalnych usterek (np. okno, szafa, ściana, drzwi, obraz, roślina, uszkodzenie). Zwróć WYŁĄCZNIE poprawny obiekt JSON: {"detections":[{"label":"krótka polska nazwa","kind":"note|repair|replace","confidence":0.85,"bbox_2d":[x1,y1,x2,y2]}]}. Współrzędne bbox_2d podaj w skali całkowitej 0..1000 (x1,y1 lewy górny róg; x2,y2 prawy dolny róg).`
		}
	} else {
		if focus != "" {
			userPrompt = fmt.Sprintf(
				`Locate up to 6 visible elements in this 3D building scan view matching: "%s". Return ONLY valid JSON: {"detections":[{"label":"short name","kind":"note|repair|replace","confidence":0.85,"bbox_2d":[x1,y1,x2,y2]}]}. Coordinates in bbox_2d must be integers in 0..1000 (0=left/top, 1000=right/bottom). Use kind="repair" for defects/damage, "replace" for severe damage, "note" for architectural elements.`,
				focus,
			)
		} else {
			userPrompt = `You are a building inspector analyzing a 3D scan viewport screenshot. Identify up to 6 prominent architectural elements, furniture, or visible defects (e.g. window, cabinet, door, wall, curtain, plant, crack). Return ONLY valid JSON: {"detections":[{"label":"short name","kind":"note|repair|replace","confidence":0.85,"bbox_2d":[x1,y1,x2,y2]}]}. Coordinates in bbox_2d must be integers in 0..1000 (x1,y1 top-left; x2,y2 bottom-right).`
		}
	}

	reqBody := map[string]any{
		"model":  chosenModel,
		"stream": false,
		"think":  false,
		"format": "json",
		"messages": []map[string]any{
			{
				"role":    "user",
				"content": userPrompt,
				"images":  []string{rawB64},
			},
		},
		"options": map[string]any{
			"temperature": 0.1,
			"num_predict": 512,
			"num_ctx":     4096,
		},
	}

	encoded, err := json.Marshal(reqBody)
	if err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		return "", err
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://localhost:11434/api/chat", bytes.NewReader(encoded))
	if err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		return "", err
	}
	httpReq.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 3 * time.Minute}
	resp, err := client.Do(httpReq)
	if err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		return "", fmt.Errorf("Ollama Vision request failed (%s): %w", chosenModel, err)
	}
	defer resp.Body.Close()

	bodyBytes, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		err := fmt.Errorf("Ollama Vision HTTP %d (%s): %s", resp.StatusCode, chosenModel, trimForError(bodyBytes))
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		return "", err
	}

	var chatResp struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
		Response string `json:"response"`
	}
	if err := json.Unmarshal(bodyBytes, &chatResp); err != nil {
		span.RecordError(err)
		span.SetStatus(codes.Error, err.Error())
		return "", fmt.Errorf("failed to decode Ollama Vision response: %w", err)
	}

	rawContent := strings.TrimSpace(chatResp.Message.Content)
	if rawContent == "" {
		rawContent = strings.TrimSpace(chatResp.Response)
	}

	detections, dropped := FilterVisionDetectionsByDomain(parseVisionDetections(rawContent))
	res := VisionDetectionResult{
		Model:      chosenModel,
		Detections: detections,
	}
	if len(detections) == 0 {
		if dropped > 0 {
			res.Message = ternaryStr(isPL, "Pominięto obiekty spoza domeny budowlanej.", "Ignored non-building detections.")
		} else {
			res.Message = "no 2D boxes parsed from model output"
		}
	}

	span.SetAttributes(attribute.Int("nequ3d.vision.detections", len(detections)))
	_, _ = publishTwinCloudEvent(ctx, "io.nequ3d.twin.vision.detected", chosenModel, map[string]any{
		"model":           chosenModel,
		"prompt":          focus,
		"detection_count": len(detections),
	})

	outJSON, err := json.Marshal(res)
	if err != nil {
		return "", err
	}
	return string(outJSON), nil
}
