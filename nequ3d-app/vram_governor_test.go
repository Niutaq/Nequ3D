package main

import "testing"

func TestInferPipelinePhaseFromLog(t *testing.T) {
	cases := []struct {
		msg  string
		want string
	}{
		{"[Core Python] USDZ archive detected. Extracting...", "usd_unpack"},
		{"[Core Python] NTC: Starting compression for tex_diffuse.jpg in 5 BPP...", "ntc_cuda"},
		{"[Core Python] Action: Generating Proxy Mesh (GLB) for Web Viewer...", "glb_2dgs"},
		{"[Core Python] Action: Building twin_manifest + OpenUSD annotation layers...", "attestation"},
		{"random unrelated info", ""},
	}
	for _, tc := range cases {
		if got := inferPipelinePhaseFromLog(tc.msg); got != tc.want {
			t.Fatalf("inferPipelinePhaseFromLog(%q) = %q, want %q", tc.msg, got, tc.want)
		}
	}
}

func TestSummarizeVRAMProfileComputesEvictionAndNTCPeak(t *testing.T) {
	gov := VRAMGovernorAction{
		BeforeUsedMB:  6520,
		AfterUsedMB:   2100,
		TotalMB:       8192,
		FreedMB:       4420,
		EvictedModels: []string{"qwen3.5:4b"},
	}
	samples := []VRAMSample{
		{OffsetMs: 0, UsedMB: 6520, TotalMB: 8192, Phase: "baseline"},
		{OffsetMs: 40, UsedMB: 2100, TotalMB: 8192, Phase: "llm_evict"},
		{OffsetMs: 300, UsedMB: 2140, TotalMB: 8192, Phase: "usd_unpack"},
		{OffsetMs: 950, UsedMB: 3680, TotalMB: 8192, Phase: "ntc_cuda"},
		{OffsetMs: 1600, UsedMB: 2250, TotalMB: 8192, Phase: "glb_2dgs"},
	}
	prof := summarizeVRAMProfile(samples, gov)
	if prof.FreedByGovernorMB != 4420 {
		t.Fatalf("expected FreedByGovernorMB=4420, got %.1f", prof.FreedByGovernorMB)
	}
	if prof.NTCPeakMB != 3680 {
		t.Fatalf("expected NTCPeakMB=3680, got %.1f", prof.NTCPeakMB)
	}
	if prof.NTCDeltaMB != 1580 {
		t.Fatalf("expected NTCDeltaMB=1580 (3680-2100), got %.1f", prof.NTCDeltaMB)
	}
}
