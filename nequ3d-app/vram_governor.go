package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// VRAMSample captures a single timestamped GPU/VRAM reading during a pipeline run.
type VRAMSample struct {
	OffsetMs    int64   `json:"t_ms"`
	UsedMB      float64 `json:"used_mb"`
	TotalMB     float64 `json:"total_mb"`
	GPUUtilPct  float64 `json:"gpu_pct"`
	Phase       string  `json:"phase"`
}

// VRAMGovernorAction summarizes active VRAM reclamation from idle Ollama models.
type VRAMGovernorAction struct {
	BeforeUsedMB         float64  `json:"before_used_mb"`
	AfterUsedMB          float64  `json:"after_used_mb"`
	TotalMB              float64  `json:"total_mb"`
	FreedMB              float64  `json:"freed_mb"`
	OllamaReportedVRAMMB float64  `json:"ollama_reported_vram_mb"`
	EvictedModels        []string `json:"evicted_models"`
	Timestamp            string   `json:"timestamp"`
}

// VRAMRunProfile summarizes GPU memory dynamics across an entire 3D processing run.
type VRAMRunProfile struct {
	TotalMB            float64      `json:"total_mb"`
	BaselineMB         float64      `json:"baseline_mb"`
	AfterEvictMB       float64      `json:"after_evict_mb"`
	FreedByGovernorMB  float64      `json:"freed_by_governor_mb"`
	EvictedModels      []string     `json:"evicted_models,omitempty"`
	PeakMB             float64      `json:"peak_mb"`
	MinMB              float64      `json:"min_mb"`
	NTCPeakMB          float64      `json:"ntc_peak_mb"`
	NTCDeltaMB         float64      `json:"ntc_delta_mb"`
	SampleCount        int          `json:"sample_count"`
	Samples            []VRAMSample `json:"samples"`
}

type ollamaPSResponse struct {
	Models []struct {
		Name     string `json:"name"`
		Model    string `json:"model"`
		SizeVRAM int64  `json:"size_vram"`
	} `json:"models"`
}

func emitSysStatsSafe(s SystemStats) {
	defer func() {
		_ = recover()
	}()
	if app := application.Get(); app != nil {
		app.Event.Emit("sysStats", s)
	}
}

// EvictIdleOllamaVRAM unloads resident Ollama LLM/VLM weights from GPU VRAM (keep_alive: 0)
// and returns the measured before/after VRAM delta as JSON.
func (a *App) EvictIdleOllamaVRAM() (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	act, err := evictResidentOllamaModels(ctx, "manual")
	if err != nil {
		return "", err
	}
	raw, err := json.Marshal(act)
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

func evictResidentOllamaModels(ctx context.Context, trigger string) (VRAMGovernorAction, error) {
	before := queryNVIDIAStats()
	action := VRAMGovernorAction{
		BeforeUsedMB:  roundMB(before.VRAMUsedMB),
		AfterUsedMB:   roundMB(before.VRAMUsedMB),
		TotalMB:       roundMB(before.VRAMTotalMB),
		EvictedModels: []string{},
		Timestamp:     time.Now().UTC().Format(time.RFC3339),
	}

	client := &http.Client{Timeout: 2500 * time.Millisecond}
	psReq, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://localhost:11434/api/ps", nil)
	if err != nil {
		return action, nil
	}
	resp, err := client.Do(psReq)
	if err != nil {
		// Ollama offline is normal; return clean zero-eviction result without failing pipeline.
		return action, nil
	}
	var ps ollamaPSResponse
	_ = json.NewDecoder(resp.Body).Decode(&ps)
	_ = resp.Body.Close()

	if len(ps.Models) == 0 {
		return action, nil
	}

	var reportedBytes int64
	evicted := make([]string, 0, len(ps.Models))
	for _, m := range ps.Models {
		name := strings.TrimSpace(m.Name)
		if name == "" {
			name = strings.TrimSpace(m.Model)
		}
		if name == "" {
			continue
		}
		reportedBytes += m.SizeVRAM
		payload, _ := json.Marshal(map[string]any{
			"model":      name,
			"keep_alive": 0,
		})
		unloadReq, reqErr := http.NewRequestWithContext(
			ctx,
			http.MethodPost,
			"http://localhost:11434/api/generate",
			bytes.NewReader(payload),
		)
		if reqErr != nil {
			continue
		}
		unloadReq.Header.Set("Content-Type", "application/json")
		if uResp, uErr := client.Do(unloadReq); uErr == nil {
			_ = uResp.Body.Close()
			evicted = append(evicted, name)
		}
	}

	action.EvictedModels = evicted
	action.OllamaReportedVRAMMB = roundMB(float64(reportedBytes) / (1024.0 * 1024.0))

	if len(evicted) == 0 {
		return action, nil
	}

	// Wait briefly (up to ~1.2s) for CUDA driver to release pages via cuMemFree.
	after := before
	for i := 0; i < 4; i++ {
		select {
		case <-ctx.Done():
			break
		case <-time.After(280 * time.Millisecond):
		}
		cur := queryNVIDIAStats()
		if cur.Available {
			after = cur
			if before.VRAMUsedMB-cur.VRAMUsedMB >= math.Max(128, action.OllamaReportedVRAMMB*0.5) {
				break
			}
		}
	}

	after.Phase = "llm_evict"
	emitSysStatsSafe(after)

	action.AfterUsedMB = roundMB(after.VRAMUsedMB)
	if after.VRAMTotalMB > 0 {
		action.TotalMB = roundMB(after.VRAMTotalMB)
	}
	if before.Available && after.Available && before.VRAMUsedMB > after.VRAMUsedMB {
		action.FreedMB = roundMB(before.VRAMUsedMB - after.VRAMUsedMB)
	} else if action.OllamaReportedVRAMMB > 0 {
		action.FreedMB = action.OllamaReportedVRAMMB
	}

	_, _ = publishTwinCloudEvent(ctx, "io.nequ3d.twin.vram.governor", strings.Join(evicted, ","), map[string]any{
		"trigger":         trigger,
		"evicted_models":  evicted,
		"before_used_mb":  action.BeforeUsedMB,
		"after_used_mb":   action.AfterUsedMB,
		"freed_mb":        action.FreedMB,
	})
	fmt.Printf("[VRAM Governor] Evicted %v -> freed %.1f MB VRAM (%.0f -> %.0f MB)\n",
		evicted, action.FreedMB, action.BeforeUsedMB, action.AfterUsedMB)

	return action, nil
}

// inferPipelinePhaseFromLog maps gRPC core log messages onto canonical VRAM timeline phases.
func inferPipelinePhaseFromLog(msg string) string {
	low := strings.ToLower(strings.TrimSpace(msg))
	switch {
	case strings.Contains(low, "ntc:") || strings.Contains(low, "ntc compression"):
		return "ntc_cuda"
	case strings.Contains(low, "proxy") || strings.Contains(low, "glb") || strings.Contains(low, "3dgs") || strings.Contains(low, "splat"):
		return "glb_2dgs"
	case strings.Contains(low, "twin_manifest") || strings.Contains(low, "provenance") || strings.Contains(low, "in-toto"):
		return "attestation"
	case strings.Contains(low, "usdz") || strings.Contains(low, "extract") || strings.Contains(low, "geometry"):
		return "usd_unpack"
	default:
		return ""
	}
}

type vramRunProfiler struct {
	mu       sync.Mutex
	t0       time.Time
	phase    string
	samples  []VRAMSample
	governor VRAMGovernorAction
	stopCh   chan struct{}
	doneCh   chan struct{}
	stopped  bool
}

func startVRAMRunProfiler(governor VRAMGovernorAction, initialPhase string) *vramRunProfiler {
	p := &vramRunProfiler{
		t0:       time.Now(),
		phase:    initialPhase,
		samples:  make([]VRAMSample, 0, 64),
		governor: governor,
		stopCh:   make(chan struct{}),
		doneCh:   make(chan struct{}),
	}
	// Seed T=0 pre-eviction and post-eviction points if governor evicted anything
	if governor.TotalMB > 0 {
		if len(governor.EvictedModels) > 0 && governor.BeforeUsedMB > governor.AfterUsedMB {
			p.samples = append(p.samples, VRAMSample{
				OffsetMs: 0,
				UsedMB:   governor.BeforeUsedMB,
				TotalMB:  governor.TotalMB,
				Phase:    "baseline",
			})
			p.samples = append(p.samples, VRAMSample{
				OffsetMs: 40,
				UsedMB:   governor.AfterUsedMB,
				TotalMB:  governor.TotalMB,
				Phase:    "llm_evict",
			})
		}
	}
	p.captureNow(initialPhase)

	go func() {
		defer close(p.doneCh)
		ticker := time.NewTicker(250 * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-p.stopCh:
				return
			case <-ticker.C:
				p.captureNow("")
			}
		}
	}()
	return p
}

func (p *vramRunProfiler) SetPhase(phase string) {
	if phase == "" {
		return
	}
	p.mu.Lock()
	changed := p.phase != phase
	p.phase = phase
	p.mu.Unlock()
	if changed {
		p.captureNow(phase)
	}
}

func (p *vramRunProfiler) captureNow(overridePhase string) {
	s := queryNVIDIAStats()
	if !s.Available || s.VRAMTotalMB <= 0 {
		return
	}
	p.mu.Lock()
	if overridePhase != "" {
		p.phase = overridePhase
	}
	curPhase := p.phase
	elapsed := time.Since(p.t0).Milliseconds()
	if len(p.samples) > 0 && elapsed <= p.samples[len(p.samples)-1].OffsetMs {
		elapsed = p.samples[len(p.samples)-1].OffsetMs + 10
	}
	if len(p.samples) < 480 {
		p.samples = append(p.samples, VRAMSample{
			OffsetMs:   elapsed,
			UsedMB:     roundMB(s.VRAMUsedMB),
			TotalMB:    roundMB(s.VRAMTotalMB),
			GPUUtilPct: roundMB(s.GPU),
			Phase:      curPhase,
		})
	}
	p.mu.Unlock()

	s.Phase = curPhase
	emitSysStatsSafe(s)
}

func (p *vramRunProfiler) Stop() VRAMRunProfile {
	p.mu.Lock()
	if !p.stopped {
		p.stopped = true
		close(p.stopCh)
	}
	p.mu.Unlock()
	<-p.doneCh

	p.captureNow("done")

	p.mu.Lock()
	defer p.mu.Unlock()
	return summarizeVRAMProfile(p.samples, p.governor)
}

func summarizeVRAMProfile(samples []VRAMSample, gov VRAMGovernorAction) VRAMRunProfile {
	prof := VRAMRunProfile{
		TotalMB:           gov.TotalMB,
		BaselineMB:        gov.BeforeUsedMB,
		AfterEvictMB:      gov.AfterUsedMB,
		FreedByGovernorMB: gov.FreedMB,
		EvictedModels:     gov.EvictedModels,
		SampleCount:       len(samples),
		Samples:           samples,
	}
	if len(samples) == 0 {
		return prof
	}
	if prof.TotalMB <= 0 {
		prof.TotalMB = samples[0].TotalMB
	}
	if prof.BaselineMB <= 0 {
		prof.BaselineMB = samples[0].UsedMB
	}
	if prof.AfterEvictMB <= 0 {
		prof.AfterEvictMB = samples[0].UsedMB
	}

	minMB := samples[0].UsedMB
	peakMB := samples[0].UsedMB
	ntcPeak := 0.0
	preNTCBaseline := prof.AfterEvictMB

	for _, s := range samples {
		if s.UsedMB < minMB {
			minMB = s.UsedMB
		}
		if s.UsedMB > peakMB {
			peakMB = s.UsedMB
		}
		if s.Phase == "usd_unpack" || s.Phase == "s3_upload" || s.Phase == "llm_evict" {
			if s.UsedMB < preNTCBaseline || preNTCBaseline <= 0 {
				preNTCBaseline = s.UsedMB
			}
		}
		if s.Phase == "ntc_cuda" && s.UsedMB > ntcPeak {
			ntcPeak = s.UsedMB
		}
	}
	if ntcPeak <= 0 {
		ntcPeak = peakMB
	}
	prof.MinMB = roundMB(minMB)
	prof.PeakMB = roundMB(peakMB)
	prof.NTCPeakMB = roundMB(ntcPeak)
	if ntcPeak > preNTCBaseline && preNTCBaseline > 0 {
		prof.NTCDeltaMB = roundMB(ntcPeak - preNTCBaseline)
	}
	return prof
}

func enrichTelemetryWithVRAMProfile(telemetryJSON string, prof VRAMRunProfile) string {
	if prof.SampleCount == 0 && prof.TotalMB <= 0 {
		return telemetryJSON
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(telemetryJSON), &m); err != nil || m == nil {
		return telemetryJSON
	}
	m["vram_profile"] = prof
	out, err := json.Marshal(m)
	if err != nil {
		return telemetryJSON
	}
	return string(out)
}

func roundMB(v float64) float64 {
	return math.Round(v*10) / 10
}
