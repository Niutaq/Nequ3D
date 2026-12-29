// frontend/src/main.ts
// Global base styles are loaded via /style.css in index.html
import {
  ComputeTwinBoQ,
  DetectViewObjectsWithVision,
  EvaluateAdviceFaithfulness,
  EvictIdleOllamaVRAM,
  ExportRenovationBrief,
  ExportRenovationReport,
  GenerateRenovationAdvice,
  GenerateRenovationPlan,
  GetTwinEvents,
  ListOllamaModels,
  ProcessModel,
  SelectFile,
  DownloadFromSketchfab,
  LocateObjects,
  SaveTwinAnnotations,
  RunRenovationAgent,
  VerifyTwinProvenance,
} from "../bindings/changeme/app";
import "@google/model-viewer";
import { $renderer } from "@google/model-viewer/lib/model-viewer-base.js";
import { Events } from "@wailsio/runtime";
import { IntLayer, type Language } from "./i18n";
import { Chart, registerables } from "chart.js";
import {
  addPinNote,
  applySectionPlane,
  bindViewerTools,
  clearMeasurements,
  clearPinNotes,
  clearZoneHighlight,
  enrichZonesFromViewer,
  focusPinNote,
  resolveViewerUpAxis,
  focusMeasurement,
  formatDistance,
  getMeasurements,
  getPinNotes,
  getSectionAxis,
  raycastNormalizedBox,
  getSectionT,
  getToolMode,
  highlightZone3D,
  isSectionEnabled,
  loadPinNotes,
  readModelExtents,
  readRoomFloorBounds,
  reattachPinHotspots,
  removeMeasurement,
  removePinNote,
  rotateDiagnostics90,
  setMeasureCompleteListener,
  setMeasurementsListener,
  setPendingListener,
  setPinInspectListener,
  setPinSurfaceClickListener,
  setPinsListener,
  setSectionAxis,
  setSectionEnabled,
  setSectionT,
  setHeatmapEnabled,
  setHeatmapRadiusM,
  setToolMode,
  setUnitScale,
  updatePinNote,
  getHeatmapRadiusM,
  isHeatmapEnabled,
  refreshDamageHeatmap,
  type MeasurePoint,
  type Measurement,
  type PinNote,
  type PinPriority,
  type PinStatus,
  type SectionAxis,
  type ToolMode,
} from "./viewer-tools";
import {
  bindFitoutDrawGesture,
  compositeImageWithLayoutSVG,
  renderLayout2DOverlay,
  type FitoutModule,
} from "./layout-overlay";
import {
  convertViewerMeshToSplatBuffer,
  mountSplatViewer,
  resetSplatCamera,
  setSplatTopView,
  unmountSplatViewer,
  type ConvertedSplat,
  type SplatSource,
} from "./splat-viewer";
import { initFloatingPanel, initStackDragDrop } from "./panel-layout";
Chart.register(...registerables);

type ViewerMode = "mesh" | "quality" | "splat" | "hybrid";
type BuildingZone = {
  id?: string;
  label?: string;
  status?: string;
  priority?: string;
  priority_score?: number;
  prim_count?: number;
  floor_area_m2?: number;
  wall_area_m2?: number;
  ceiling_area_m2?: number;
  surface_area_m2?: number;
  footprint_m2?: number;
  volume_m3?: number;
  bbox?: { min?: number[]; max?: number[] };
  bbox_m?: { min?: number[]; max?: number[] };
};
type ModelChoice = string;

function isVisionModelChoice(model: ModelChoice): boolean {
  const m = String(model || "").trim().toLowerCase();
  return (
    m.startsWith("qwen3.5") ||
    m.startsWith("qwen2.5vl") ||
    m.startsWith("gemma3") ||
    m.startsWith("llava") ||
    m.startsWith("minicpm-v") ||
    m.startsWith("llama3.2-vision")
  );
}
type TextScale = "sm" | "md" | "lg";

type SysStats = {
  time: string;
  gpu: number;
  vram: number;
  vram_used_mb?: number;
  vram_total_mb?: number;
  phase?: string;
  available?: boolean;
  message?: string;
};

type NtcAsset = {
  original?: string;
  original_path?: string;
  reconstructed_path?: string;
  status?: string;
  error?: string;
  metrics?: string;
};

type PipelineTelemetry = {
  status?: string;
  message?: string;
  details?: string;
  file_path?: string;
  proxy_glb_path?: string;
  ntc_bypassed?: boolean;
  ntc_bypass_reason?: string;
  has_ntc_quality?: boolean;
  ntc_compressed_files?: NtcAsset[];
  [key: string]: unknown;
};

// Fallback used only until the backend publishes the dynamically-assigned
// local-file server URL via the "localServerUrl" event.
let LOCAL_FILE_ENDPOINT = "http://localhost:9387/api/local-file?path=";
const MIN_LEFT_PANEL = 320;
const MIN_RIGHT_PANEL = 340;
const MIN_CENTER_PANEL = 420;
const TEXT_SCALE_OPTIONS: Record<TextScale, string> = {
  sm: "16px",
  md: "18px",
  lg: "20px",
};

const style = document.createElement("style");
style.textContent = `
  :root {
    --base-font-size: 18px;
    --bg-base: #0b0f17;
    --bg-panel: #111827;
    --bg-surface: #1e293b;
    --bg-surface-hover: #263349;
    --bg-darker: #090d14;
    --border-color: rgba(148, 163, 184, 0.22);
    --border-strong: rgba(148, 163, 184, 0.36);
    --accent-teal: #00d2e6;
    --accent-solid: #008ca8;
    --accent-solid-hover: #00728a;
    --accent-contrast: #ffffff;
    --accent-teal-dim: rgba(0, 210, 230, 0.16);
    --accent-warm: #f59e0b;
    --text-main: #f8fafc;
    --text-muted: #94a3b8;
    --font-sans: 'Sora', system-ui, sans-serif;
    --font-mono: 'JetBrains Mono', ui-monospace, monospace;
    --left-panel-width: 370px;
    --right-panel-width: 380px;
    --radius: 10px;
    --glass: rgba(15, 23, 42, 0.85);
  }

  body[data-theme="light"] {
    --bg-base: #dfe6ee;
    --bg-panel: #f1f5f9;
    --bg-surface: #ffffff;
    --bg-surface-hover: #e2e8f0;
    --bg-darker: #ffffff;
    --border-color: #cbd5e1;
    --border-strong: #94a3b8;
    --accent-teal: #007c96;
    --accent-solid: #008ca8;
    --accent-solid-hover: #00728a;
    --accent-contrast: #ffffff;
    --accent-teal-dim: rgba(0, 140, 168, 0.14);
    --text-main: #0f172a;
    --text-muted: #475569;
    --glass: rgba(255, 255, 255, 0.92);
  }

  * { box-sizing: border-box; }

  html {
    font-size: var(--base-font-size, 18px);
    transition: font-size 0.18s ease;
  }

  body {
    margin: 0;
    background: var(--bg-base);
    color: var(--text-main);
    font-family: var(--font-sans);
    overflow: hidden;
    height: 100vh;
    user-select: none;
  }

  .workspace {
    display: grid;
    grid-template-columns: var(--left-panel-width) 1fr var(--right-panel-width);
    grid-template-rows: 68px 1fr;
    grid-template-areas:
      "topbar topbar topbar"
      "leftpanel viewport rightpanel";
    height: 100vh;
    width: 100vw;
    background: var(--bg-base);
    transition: grid-template-columns 0.28s cubic-bezier(0.22, 1, 0.36, 1), filter 0.85s cubic-bezier(0.16, 1, 0.3, 1), transform 0.85s cubic-bezier(0.16, 1, 0.3, 1);
  }
  .workspace.left-collapsed {
    grid-template-columns: 0px 1fr var(--right-panel-width);
  }
  .workspace.right-collapsed {
    grid-template-columns: var(--left-panel-width) 1fr 0px;
  }
  .workspace.left-collapsed.right-collapsed {
    grid-template-columns: 0px 1fr 0px;
  }
  .workspace.left-collapsed .leftpanel,
  .workspace.right-collapsed .rightpanel {
    opacity: 0;
    filter: blur(4px);
    padding-left: 0;
    padding-right: 0;
    border-width: 0;
    overflow: hidden;
    pointer-events: none;
  }
  .workspace.left-collapsed [data-gutter="left"],
  .workspace.right-collapsed [data-gutter="right"] {
    display: none;
  }

  .panel-collapse-btn {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    z-index: 34;
    width: 22px;
    height: 58px;
    display: grid;
    place-items: center;
    background: var(--glass);
    backdrop-filter: blur(10px);
    border: 1px solid var(--border-color);
    color: var(--text-muted);
    cursor: pointer;
    padding: 0;
    transition: background 0.16s, border-color 0.16s, color 0.16s, width 0.16s;
  }
  .panel-collapse-btn:hover {
    background: var(--bg-surface-hover);
    border-color: var(--accent-teal);
    color: var(--accent-teal);
    width: 26px;
  }
  .panel-collapse-btn.left {
    left: 0;
    border-left: none;
    border-radius: 0 10px 10px 0;
  }
  .panel-collapse-btn.right {
    right: 0;
    border-right: none;
    border-radius: 10px 0 0 10px;
  }
  .panel-collapse-btn svg {
    transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .workspace.left-collapsed .panel-collapse-btn.left svg,
  .workspace.right-collapsed .panel-collapse-btn.right svg {
    transform: rotate(180deg);
  }

  .topbar {
    grid-area: topbar;
    background: var(--bg-darker);
    border-bottom: 1px solid var(--border-color);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 22px 0 24px;
    z-index: 100;
    gap: 24px;
  }

  .brand-block {
    display: flex;
    align-items: center;
    min-width: 120px;
  }
  .brand-mark {
    font-family: var(--font-sans);
    font-weight: 700;
    font-size: 1.4rem;
    letter-spacing: -0.04em;
    line-height: 1;
  }
  .brand-mark span { color: var(--accent-teal); }

  .leftpanel {
    grid-area: leftpanel;
    background: var(--bg-panel);
    border-right: 1px solid var(--border-color);
    padding: 12px 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow: hidden;
    min-width: 0;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
    transition: opacity 0.22s ease, filter 0.22s ease;
  }
  .left-tab-bar {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    flex-shrink: 0;
  }
  .left-tab-btn {
    appearance: none;
    border: 1px solid var(--border-color);
    background: var(--bg-surface);
    color: var(--text-muted);
    border-radius: 8px;
    padding: 8px 6px;
    font-family: var(--font-mono);
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s, background 0.15s;
  }
  .left-tab-btn:hover { border-color: var(--border-strong); color: var(--text-main); }
  .left-tab-btn.active {
    border-color: var(--accent-teal);
    color: var(--accent-teal);
    background: var(--accent-teal-dim);
  }
  .left-tab-panels {
    flex: 1 1 auto;
    min-height: 0;
    position: relative;
  }
  .left-tab-panel {
    display: none;
    flex-direction: column;
    gap: 12px;
    height: 100%;
    overflow-y: auto;
    padding-right: 2px;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
  }
  .left-tab-panel.active { display: flex; }

  .viewport {
    grid-area: viewport;
    background:
      radial-gradient(circle at 50% 40%, #141a20 0%, #050607 70%);
    position: relative;
    overflow: hidden;
  }

  .rightpanel {
    grid-area: rightpanel;
    background: var(--bg-panel);
    border-left: 1px solid var(--border-color);
    padding: 12px 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow: hidden;
    min-width: 0;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
    transition: opacity 0.22s ease, filter 0.22s ease;
  }
  .right-tab-bar {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    flex-shrink: 0;
  }
  .right-tab-btn {
    appearance: none;
    border: 1px solid var(--border-color);
    background: var(--bg-surface);
    color: var(--text-muted);
    border-radius: 8px;
    padding: 8px 6px;
    font-family: var(--font-mono);
    font-size: 0.68rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    cursor: pointer;
    transition: border-color 0.15s, color 0.15s, background 0.15s;
  }
  .right-tab-btn:hover { border-color: var(--border-strong); color: var(--text-main); }
  .right-tab-btn.active {
    border-color: var(--accent-teal);
    color: var(--accent-teal);
    background: var(--accent-teal-dim);
  }
  .right-tab-panels {
    flex: 1 1 auto;
    min-height: 0;
    position: relative;
  }
  .right-tab-panel {
    display: none;
    flex-direction: column;
    gap: 12px;
    height: 100%;
    overflow-y: auto;
    padding-right: 2px;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
  }
  .right-tab-panel.active { display: flex; }

  .telemetry-group {
    display: flex;
    gap: 28px;
    align-items: center;
    justify-content: flex-start;
    margin-left: 16px;
    margin-right: auto;
  }
  .telemetry-item { display: flex; flex-direction: column; gap: 4px; min-width: 92px; }
  .telemetry-label { font-family: var(--font-mono); font-size: 0.74rem; font-weight: 600; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em; }
  .telemetry-value { font-family: var(--font-mono); font-size: 1.05rem; font-weight: 700; color: var(--accent-teal); font-variant-numeric: tabular-nums; white-space: nowrap; }

  .sys-bar-bg { width: 88px; height: 4px; background: var(--border-color); margin-top: 2px; border-radius: 99px; overflow: hidden; }
  .sys-bar-fill { width: 100%; height: 100%; background: var(--accent-solid); transform-origin: left center; transform: scaleX(0); transition: transform 0.3s ease; will-change: transform; }

  .technical-button {
    background: var(--bg-surface);
    border: 1px solid var(--border-strong);
    color: var(--text-main);
    padding: 13px 18px;
    cursor: pointer;
    font-family: var(--font-sans);
    font-size: 0.84rem;
    font-weight: 600;
    letter-spacing: 0.03em;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    transition: border-color 0.2s, background 0.2s, color 0.2s, transform 0.15s;
    border-radius: var(--radius);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .technical-button:active:not(:disabled) { transform: translateY(1px); }
  .technical-button:hover:not(:disabled) { border-color: var(--accent-teal); background: var(--bg-surface-hover); color: var(--accent-teal); }
  .technical-button:disabled { opacity: 0.55; cursor: not-allowed; background: var(--bg-surface); border-color: var(--border-color); color: var(--text-muted); box-shadow: none; }
  .technical-button.primary { background: var(--accent-solid); border-color: var(--accent-solid); color: var(--accent-contrast); font-weight: 700; }
  .technical-button.primary:hover:not(:disabled) { background: var(--accent-solid-hover); border-color: var(--accent-solid-hover); color: var(--accent-contrast); }

  .panel-section {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-color);
    border-radius: var(--radius);
    padding: 16px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
  }
  .section-label { font-family: var(--font-mono); font-size: 0.78rem; font-weight: 700; color: var(--text-main); text-transform: uppercase; letter-spacing: 0.05em; border-left: 3px solid var(--accent-teal); padding-left: 10px; }
  .section-label.is-collapsible {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    user-select: none;
    transition: color 0.15s ease;
  }
  .section-label.is-collapsible:hover {
    color: var(--accent-teal);
  }
  .section-label.is-collapsible::after {
    content: "▾";
    font-size: 0.78rem;
    color: var(--text-muted);
    transition: transform 0.18s ease, color 0.15s ease;
    flex-shrink: 0;
  }
  .section-collapsed .section-label.is-collapsible::after {
    transform: rotate(-90deg);
  }
  .panel-section.section-collapsed,
  .dnd-block.section-collapsed {
    gap: 0;
    padding-top: 11px;
    padding-bottom: 11px;
    flex: 0 0 auto !important;
  }
  .panel-section.section-collapsed > :not(.section-label):not(.section-header-row):not(.dnd-handle),
  .dnd-block.section-collapsed > :not(.section-label):not(.section-header-row):not(.dnd-handle) {
    display: none !important;
  }

  .technical-select { background: var(--bg-panel); border: 1px solid var(--border-strong); color: var(--text-main); padding: 11px 14px; font-family: var(--font-mono); font-size: 0.86rem; width: 100%; outline: none; border-radius: 8px; }
  .technical-select:focus { border-color: var(--accent-teal); }

  input[type="range"]:not(.comp-slider) { -webkit-appearance: none; width: 100%; background: transparent; }
  input[type="range"]:not(.comp-slider)::-webkit-slider-runnable-track { width: 100%; height: 4px; background: var(--border-strong); border-radius: 99px; }
  input[type="range"]:not(.comp-slider)::-webkit-slider-thumb { -webkit-appearance: none; height: 16px; width: 16px; background: var(--accent-solid); margin-top: -6px; cursor: pointer; border-radius: 50%; box-shadow: 0 0 0 3px var(--accent-teal-dim); }

  .viewer-chrome {
    position: absolute; top: 14px; left: 14px; right: 14px;
    display: flex; align-items: center; flex-wrap: wrap; row-gap: 8px; column-gap: 8px; z-index: 20; pointer-events: none;
  }
  .viewer-chrome > * { pointer-events: auto; }
  .viewer-chrome-meta {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .viewer-tabs {
    display: flex; align-items: center; gap: 2px; flex-wrap: nowrap;
    max-width: 100%; overflow-x: auto; scrollbar-width: none;
    background: var(--glass); backdrop-filter: blur(14px);
    border: 1px solid var(--border-color); border-radius: 999px; padding: 4px;
  }
  .viewer-tabs::-webkit-scrollbar { display: none; }
  .view-tab {
    background: transparent; border: none; color: var(--text-muted);
    padding: 7px 12px; font-family: var(--font-sans); font-size: 0.8rem;
    font-weight: 600; letter-spacing: 0.02em; cursor: pointer;
    white-space: nowrap; flex-shrink: 0;
    border-radius: 999px;
  }
  .view-tab.active { color: var(--accent-contrast); background: var(--accent-solid); font-weight: 700; }
  .view-tab:hover:not(.active) { color: var(--text-main); background: var(--bg-surface-hover); }

  .viewer-layer { position: absolute; inset: 0; width: 100%; height: 100%; }
  .comparison-wrapper { display: block; overflow: hidden; position: absolute; inset: 0; background: #000; }
  .comparison-layer { position: absolute; inset: 0; width: 100%; height: 100%; }
  .comp-img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .img-after { position: absolute; inset: 0; z-index: 2; }
  .comp-slider { display: none; }
  .comp-divider { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--accent-teal); pointer-events: auto; cursor: ew-resize; z-index: 10; box-shadow: 0 0 18px rgba(20,184,166,0.45); display: flex; align-items: center; justify-content: center; }
  .comp-divider::after { content: ""; background: var(--bg-panel); border: 2px solid var(--accent-teal); border-radius: 50%; width: 22px; height: 22px; }

  .viewer-placeholder { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; color: var(--text-muted); font-family: var(--font-sans); letter-spacing: 0.04em; gap: 16px; font-size: 0.95rem; text-align: center; padding: 0 24px; }

  .viewport-toolbar {
    position: absolute; left: 50%; bottom: 20px; transform: translateX(-50%);
    display: flex; align-items: center; gap: 3px; flex-wrap: nowrap;
    background: var(--glass); backdrop-filter: blur(16px);
    border: 1px solid var(--border-color); border-radius: 999px; padding: 5px 6px;
    z-index: 30; box-shadow: 0 12px 40px rgba(0,0,0,0.35);
    max-width: calc(100% - 32px);
  }
  .tool-btn {
    border: none; background: transparent; color: var(--text-muted);
    font-family: var(--font-sans); font-size: 0.8rem; font-weight: 600;
    letter-spacing: 0.02em; padding: 9px 14px; border-radius: 999px; cursor: pointer;
    white-space: nowrap; flex-shrink: 0;
    transition: background 0.2s, color 0.2s;
  }
  .tool-btn:hover:not(.active) { color: var(--text-main); background: var(--bg-surface-hover); }
  .tool-btn.active { color: var(--accent-contrast); background: var(--accent-solid); font-weight: 700; }
  .tool-sep { width: 1px; height: 22px; background: var(--border-color); margin: 0 4px; }

  .dims-badge {
    background: var(--glass); backdrop-filter: blur(14px);
    border: 1px solid var(--border-color); border-radius: 999px;
    padding: 7px 12px; font-family: var(--font-mono); font-size: 0.78rem;
    color: var(--accent-teal); font-weight: 600; letter-spacing: 0.02em; white-space: nowrap;
  }

  .fps-pill {
    background: var(--glass); backdrop-filter: blur(14px);
    border: 1px solid var(--border-color); border-radius: 999px;
    padding: 7px 11px; font-family: var(--font-mono); font-size: 0.78rem;
    color: var(--accent-teal); font-weight: 700; white-space: nowrap;
    min-width: 72px; text-align: center; font-variant-numeric: tabular-nums;
  }

  .section-rail {
    position: absolute; right: 34px; top: 50%; transform: translateY(-50%);
    width: 44px; height: min(42vh, 280px);
    display: none; flex-direction: column; align-items: center; gap: 10px;
    background: var(--glass); backdrop-filter: blur(14px);
    border: 1px solid var(--border-color); border-radius: 999px; padding: 14px 0;
    z-index: 25;
  }
  .section-rail.visible { display: flex; }
  .section-rail input[type="range"] {
    writing-mode: vertical-lr; direction: rtl;
    width: 18px; height: 100%; flex: 1;
  }
  .section-axis-row { display: flex; gap: 8px; }
  .axis-chip {
    flex: 1; border: 1px solid var(--border-strong); background: var(--bg-panel);
    color: var(--text-main); border-radius: 8px; padding: 9px 0;
    font-family: var(--font-mono); font-size: 0.84rem; font-weight: 600; cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }
  .axis-chip:hover:not(.active) { background: var(--bg-surface-hover); border-color: var(--accent-teal); }
  .axis-chip.active { border-color: var(--accent-solid); background: var(--accent-solid); color: var(--accent-contrast); }

  .measure-hotspot {
    display: grid; place-items: center; width: 22px; height: 22px;
    border-radius: 50%; border: 2px solid var(--accent-teal);
    background: rgba(7, 9, 11, 0.85); color: var(--accent-teal);
    font-family: var(--font-mono); font-size: 0.7rem; font-weight: 700;
    transform: translate(-50%, -50%); cursor: default; pointer-events: none;
    box-shadow: 0 0 0 4px var(--accent-teal-dim);
  }

  .pin-hotspot {
    display: inline-flex; align-items: center; gap: 6px;
    padding: 3px 9px 3px 4px; border-radius: 999px;
    border: 1px solid rgba(245, 158, 11, 0.72);
    background: rgba(11, 15, 23, 0.88); color: #f8fafc;
    font-family: var(--font-sans); font-size: 0.72rem; font-weight: 600;
    transform: translate(-12px, -50%); cursor: pointer; pointer-events: auto;
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.42), 0 0 0 3px rgba(245, 158, 11, 0.16);
    max-width: 210px;
    transition: transform 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
  }
  .pin-hotspot:hover {
    transform: translate(-12px, -50%) scale(1.05);
    border-color: var(--accent-teal);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55), 0 0 0 3px var(--accent-teal-dim);
  }
  .pin-hotspot.kind-replace {
    border-color: rgba(239, 68, 68, 0.82);
  }
  .pin-hotspot.status-done {
    border-color: rgba(20, 184, 166, 0.85);
    opacity: 0.88;
  }
  .pin-hotspot.status-done .pin-badge {
    background: var(--accent-teal);
    color: #042f2e;
  }
  model-viewer[data-tool-active="true"] .pin-hotspot {
    pointer-events: none;
  }

  .pin-inspector-backdrop {
    position: absolute;
    inset: 0;
    z-index: 48;
    background: rgba(5, 8, 14, 0.52);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  .pin-inspector-backdrop[hidden] { display: none; }
  .pin-inspector-window {
    width: 100%;
    max-width: 400px;
    background: var(--bg-surface);
    border: 1px solid var(--border-strong);
    border-radius: 14px;
    padding: 14px 16px;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
    display: flex;
    flex-direction: column;
    gap: 10px;
    color: var(--text-main);
    animation: blurReveal 0.16s ease;
  }
  .pin-insp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border-color);
  }
  .pin-insp-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .pin-insp-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .pin-insp-field label {
    font-family: var(--font-mono);
    font-size: 0.66rem;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--text-muted);
  }
  .pin-insp-field input,
  .pin-insp-field select,
  .pin-insp-field textarea {
    background: var(--bg-panel);
    color: var(--text-main);
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    padding: 7px 9px;
    font-family: var(--font-sans);
    font-size: 0.78rem;
    outline: none;
    box-sizing: border-box;
    width: 100%;
  }
  .pin-insp-field textarea {
    resize: vertical;
    min-height: 64px;
    line-height: 1.4;
  }
  .pin-insp-field input:focus,
  .pin-insp-field select:focus,
  .pin-insp-field textarea:focus {
    border-color: var(--accent-teal);
  }
  .pin-insp-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 4px;
  }
  .domain-warn-banner {
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid rgba(245, 158, 11, 0.48);
    background: rgba(245, 158, 11, 0.13);
    color: var(--accent-warm);
    font-size: 0.72rem;
    line-height: 1.35;
  }
  .domain-warn-banner[hidden] { display: none; }
  .pin-hotspot .pin-badge {
    background: var(--accent-warm); color: #0b0f17;
    border-radius: 999px; padding: 1px 6px; font-family: var(--font-mono);
    font-size: 0.66rem; font-weight: 800; flex-shrink: 0;
  }
  .pin-hotspot .pin-label {
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }

  .pin-popover {
    position: absolute;
    left: 50%;
    bottom: 78px;
    transform: translateX(-50%);
    z-index: 36;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 12px;
    background: var(--glass);
    backdrop-filter: blur(14px);
    border: 1px solid var(--accent-teal);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.36);
    min-width: 320px;
    max-width: min(420px, calc(100% - 24px));
    animation: blurReveal 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .pin-popover[hidden] { display: none; }
  .pin-kind-row {
    display: flex;
    gap: 6px;
    width: 100%;
  }
  .pin-popover input {
    flex: 1;
    min-width: 140px;
    background: var(--bg-surface);
    color: var(--text-main);
    border: 1px solid var(--border-strong);
    border-radius: 8px;
    padding: 7px 10px;
    font-family: var(--font-sans);
    font-size: 0.8rem;
    outline: none;
  }
  .pin-popover input:focus { border-color: var(--accent-teal); }

  .autopin-bar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-bottom: 6px;
    padding-bottom: 8px;
    border-bottom: 1px dashed var(--border-color);
  }
  .autopin-bar input {
    width: 100%;
    padding: 6px 9px;
    font-size: 0.76rem;
    border-radius: 6px;
    border: 1px solid var(--border-color);
    background: var(--bg-base);
    color: var(--text-primary);
    box-sizing: border-box;
  }
  .autopin-bar input:focus { outline: none; border-color: var(--accent-teal); }
  .vision-box-overlay {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 25;
    overflow: hidden;
  }
  .vision-box-overlay[hidden] { display: none; }
  .layout-2d-overlay {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 24;
    overflow: hidden;
  }
  .layout-2d-overlay.drawing {
    pointer-events: auto;
    cursor: crosshair;
  }
  .layout-2d-overlay:not(.drawing) .fitout-tag-group {
    pointer-events: all;
  }
  .layout-2d-overlay:not(.drawing) .fitout-del-hit {
    pointer-events: all;
    cursor: pointer;
  }
  .layout-2d-overlay:not(.drawing) .fitout-del-hit:hover circle {
    fill: rgba(239, 68, 68, 0.42);
    stroke: #fca5a5;
  }
  .layout-2d-overlay[hidden] { display: none; }
  .vision-box {
    position: absolute;
    border: 2px solid var(--accent-teal);
    background: rgba(13, 148, 136, 0.10);
    border-radius: 4px;
    box-sizing: border-box;
    animation: visionBoxFade 4.5s ease forwards;
  }
  .vision-box.kind-repair { border-color: #f59e0b; background: rgba(245, 158, 11, 0.12); }
  .vision-box.kind-replace { border-color: #ef4444; background: rgba(239, 68, 68, 0.12); }
  .vision-box-label {
    position: absolute;
    top: -19px;
    left: -2px;
    padding: 1px 6px;
    font-size: 0.68rem;
    font-weight: 600;
    color: #fff;
    background: var(--accent-teal);
    border-radius: 3px;
    white-space: nowrap;
  }
  .vision-box.kind-repair .vision-box-label { background: #d97706; }
  .vision-box.kind-replace .vision-box-label { background: #dc2626; }
  .vision-box-dot {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 8px;
    height: 8px;
    margin: -4px 0 0 -4px;
    border-radius: 50%;
    background: #fff;
    border: 2px solid var(--accent-teal);
  }
  @keyframes visionBoxFade {
    0% { opacity: 0; transform: scale(0.97); }
    8% { opacity: 1; transform: scale(1); }
    78% { opacity: 1; }
    100% { opacity: 0; }
  }
  .inspect-intro {
    display: none; /* parked: keep viewport first, less sidebar copy */
  }
  .ce-item.ce-compact {
    padding: 6px 8px;
    gap: 2px;
  }
  .ce-item.ce-compact .ce-sub { display: none; }
  .pin-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
    width: 100%;
    margin-top: 2px;
    font-family: var(--font-mono);
    font-size: 0.66rem;
    color: var(--text-muted);
  }
  .pin-kind-chip {
    padding: 1px 6px;
    border-radius: 999px;
    border: 1px solid var(--border-color);
    color: var(--text-main);
    background: var(--bg-surface);
  }
  .pin-kind-chip.repair { border-color: rgba(245, 158, 11, 0.45); color: var(--accent-warm); }
  .pin-kind-chip.replace { border-color: rgba(239, 68, 68, 0.4); color: #ef4444; }
  .measure-row.pin-row {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
  }
  .pin-row-head {
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 8px;
    width: 100%;
    min-width: 0;
  }
  .pin-row-head .measure-del-btn {
    flex-shrink: 0;
  }
  .heatmap-block-compact summary {
    list-style: none;
    cursor: pointer;
    font-family: var(--font-mono);
    font-size: 0.74rem;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--text-main);
    padding-right: 34px;
  }
  .heatmap-block-compact summary::-webkit-details-marker { display: none; }
  .heatmap-block-compact[open] summary { margin-bottom: 8px; }
  .heatmap-toggle {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-family: var(--font-sans);
    font-size: 0.8rem;
    line-height: 1.35;
    letter-spacing: 0;
    color: var(--text-main);
    cursor: pointer;
    user-select: none;
  }
  .heatmap-toggle input {
    accent-color: var(--accent-teal);
    width: 15px;
    height: 15px;
    margin-top: 2px;
    flex-shrink: 0;
  }
  .heatmap-toggle span { min-width: 0; }
  #pin-list {
    max-height: 220px;
    overflow-x: hidden;
    overflow-y: auto;
    min-width: 0;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
  }
  #zones-list {
    max-height: 220px;
    overflow-x: hidden;
    overflow-y: auto;
    min-width: 0;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
  }

  .quality-metrics-row {
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--border-color);
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    font-family: var(--font-mono);
  }
  .quality-pill {
    background: var(--bg-surface);
    border: 1px solid var(--border-color);
    border-radius: 8px;
    padding: 8px 10px;
    text-align: center;
  }
  .quality-pill .q-lbl {
    display: block;
    font-size: 0.65rem;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 3px;
  }
  .quality-pill .q-val {
    font-size: 0.98rem;
    font-weight: 800;
    color: var(--accent-teal);
  }

  .simready-card {
    margin-top: 12px;
    background: var(--bg-panel);
    border: 1px solid var(--border-color);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .simready-card summary {
    list-style: none;
    cursor: pointer;
    padding: 11px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-family: var(--font-mono);
    font-size: 0.74rem;
    font-weight: 700;
    text-transform: uppercase;
    color: var(--text-main);
  }
  .simready-card summary::-webkit-details-marker { display: none; }
  .simready-badge {
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 0.68rem;
    font-weight: 700;
  }
  .simready-badge.ok {
    background: var(--accent-teal-dim);
    color: var(--accent-teal);
    border: 1px solid rgba(0, 210, 230, 0.35);
  }
  .simready-badge.warn {
    background: rgba(245, 158, 11, 0.14);
    color: var(--accent-warm);
    border: 1px solid rgba(245, 158, 11, 0.35);
  }
  .simready-checks {
    padding: 8px 12px 12px;
    border-top: 1px solid var(--border-color);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .simready-row {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-family: var(--font-sans);
    font-size: 0.76rem;
    color: var(--text-muted);
    line-height: 1.35;
  }
  .simready-row .sr-icon {
    font-family: var(--font-mono);
    font-weight: 800;
    width: 14px;
    flex-shrink: 0;
  }
  .simready-row.ok .sr-icon { color: var(--accent-teal); }
  .simready-row.warn .sr-icon { color: var(--accent-warm); }
  .simready-row.info .sr-icon { color: var(--text-muted); }
  .simready-row.error .sr-icon { color: #ef4444; }

  .otel-actions {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 8px;
  }
  .otel-trace-id {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    color: var(--accent-teal);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .otel-stage-row {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-bottom: 6px;
  }
  .otel-stage-head {
    display: flex;
    justify-content: space-between;
    font-family: var(--font-mono);
    font-size: 0.68rem;
    color: var(--text-muted);
  }
  .otel-stage-head strong { color: var(--text-main); }
  .otel-bar-track {
    width: 100%;
    height: 5px;
    border-radius: 999px;
    background: var(--border-color);
    overflow: hidden;
  }
  .otel-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent-solid), var(--accent-teal));
  }

  .ce-list {
    max-height: 168px;
    overflow-x: hidden;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-right: 3px;
    min-width: 0;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
  }
  .ce-list > * {
    flex: 0 0 auto;
  }
  .ce-item {
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    gap: 4px;
    padding: 9px 10px;
    border-radius: 8px;
    background: var(--bg-surface);
    border: 1px solid var(--border-color);
    font-size: 0.76rem;
    line-height: 1.4;
    min-width: 0;
    overflow: hidden;
  }
  .ce-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    font-family: var(--font-sans);
    font-size: 0.76rem;
    line-height: 1.35;
    min-width: 0;
  }
  .ce-type {
    color: var(--accent-teal);
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
    flex: 1 1 auto;
    line-height: 1.35;
  }
  .ce-seq {
    color: var(--text-muted);
    flex-shrink: 0;
    font-family: var(--font-mono);
    font-size: 0.68rem;
    line-height: 1.35;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .ce-sub {
    display: block;
    color: var(--text-muted);
    font-family: var(--font-sans);
    font-size: 0.72rem;
    line-height: 1.35;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .measure-list { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .measure-list > * { flex: 0 0 auto; }
  #measure-list {
    max-height: 152px;
    overflow-x: hidden;
    overflow-y: auto;
    padding-right: 4px;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
  }
  .measure-summary-bar {
    display: flex;
    flex: 0 0 auto;
    align-items: center;
    justify-content: space-between;
    font-family: var(--font-mono);
    font-size: 0.72rem;
    color: var(--text-muted);
    padding: 0 2px 2px;
  }
  .measure-row {
    display: flex; flex: 0 0 auto; flex-wrap: nowrap; justify-content: space-between; align-items: center; gap: 8px;
    padding: 8px 10px; border-radius: 8px; background: var(--bg-panel);
    border: 1px solid var(--border-color); font-family: var(--font-mono); font-size: 0.82rem;
    min-width: 0; overflow: hidden; box-sizing: border-box;
    transition: border-color 0.18s ease, background 0.18s ease;
  }
  .measure-row .measure-text {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-sans);
    font-size: 0.78rem;
    color: var(--text-main);
  }
  .measure-row.clickable { cursor: pointer; }
  .measure-row.clickable:hover { border-color: var(--accent-teal); background: var(--bg-surface-hover); }
  .measure-row.zone-active { border-color: var(--accent-teal); background: var(--accent-teal-dim); box-shadow: 0 0 0 1px rgba(0, 210, 230, 0.25); }
  .prio-badge {
    display: inline-flex; align-items: center; justify-content: center;
    padding: 1px 6px; border-radius: 6px; font-family: var(--font-mono);
    font-size: 0.66rem; font-weight: 800; letter-spacing: 0.03em; margin-right: 6px;
  }
  .prio-badge.p1 { background: rgba(239, 68, 68, 0.18); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.45); }
  .prio-badge.p2 { background: rgba(245, 158, 11, 0.18); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.45); }
  .prio-badge.p3 { background: rgba(148, 163, 184, 0.15); color: var(--text-muted); border: 1px solid var(--border-color); }
  .prio-badge.ok { background: rgba(16, 185, 129, 0.16); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.4); }
  .boq-kpi-grid {
    display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px;
  }
  .boq-kpi-box {
    background: var(--bg-surface); border: 1px solid var(--border-color);
    border-radius: 7px; padding: 6px 8px; display: flex; flex-direction: column; gap: 2px;
  }
  .boq-kpi-lbl { font-family: var(--font-mono); font-size: 0.62rem; color: var(--text-muted); text-transform: uppercase; }
  .boq-kpi-val { font-family: var(--font-mono); font-size: 0.82rem; font-weight: 800; color: var(--accent-teal); }
  .boq-rates-row {
    display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px;
  }
  .boq-rate-field { display: flex; flex-direction: column; gap: 3px; }
  .boq-rate-field label { font-family: var(--font-mono); font-size: 0.63rem; color: var(--text-muted); }
  .boq-rate-field input {
    background: var(--bg-surface); border: 1px solid var(--border-strong); color: var(--text-main);
    border-radius: 6px; padding: 5px 8px; font-family: var(--font-mono); font-size: 0.76rem; width: 100%; outline: none;
  }
  .boq-rate-field input:focus { border-color: var(--accent-teal); }
  .boq-item-row {
    display: flex; flex: 0 0 auto; flex-direction: column; gap: 2px; padding: 6px 8px;
    border-radius: 7px; background: var(--bg-surface); border: 1px solid var(--border-color);
    font-size: 0.72rem;
  }
  .boq-item-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; font-family: var(--font-mono); }
  .boq-item-scope { font-family: var(--font-sans); font-size: 0.7rem; color: var(--text-muted); line-height: 1.3; }
  .boq-hud {
    position: absolute;
    left: 18px;
    bottom: 78px;
    z-index: 33;
    background: rgba(15, 23, 42, 0.9);
    backdrop-filter: blur(14px);
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 12px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    width: 248px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
    color: #f8fafc;
    animation: blurReveal 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .boq-hud[hidden] { display: none; }
  .telemetry-item.clickable {
    cursor: pointer;
    padding: 3px 8px;
    margin: -3px -8px;
    border-radius: 8px;
    transition: background 0.16s ease, box-shadow 0.16s ease;
  }
  .telemetry-item.clickable:hover,
  .telemetry-item.clickable.active {
    background: var(--accent-teal-dim);
    box-shadow: inset 0 0 0 1px rgba(0, 210, 230, 0.35);
  }
  .vram-hud {
    position: absolute;
    left: 16px;
    top: 62px;
    z-index: 34;
    background: var(--glass);
    backdrop-filter: blur(16px);
    border: 1px solid var(--border-strong);
    border-radius: 12px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 7px;
    width: 262px;
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.24);
    color: var(--text-main);
    user-select: none;
    animation: blurReveal 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .vram-hud[hidden] { display: none; }
  .vram-hud-close {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    border: 1px solid var(--border-color);
    background: transparent;
    color: var(--text-muted);
    font-size: 0.85rem;
    line-height: 1;
    display: grid;
    place-items: center;
    cursor: pointer;
    padding: 0;
    transition: color 0.15s, border-color 0.15s, background 0.15s;
  }
  .vram-hud-close:hover {
    color: var(--text-main);
    border-color: var(--border-strong);
    background: var(--bg-surface-hover);
  }
  .vram-hud-action {
    width: 100%;
    padding: 5px 10px;
    border-radius: 8px;
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--text-main);
    font-family: var(--font-sans);
    font-size: 0.72rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 0.15s, background 0.15s, color 0.15s;
  }
  .vram-hud-action:hover:not(:disabled) {
    border-color: var(--accent-solid);
    background: var(--bg-surface-hover);
    color: var(--accent-teal);
  }
  .vram-hud-action:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
  .vram-phase-pill {
    font-family: var(--font-mono);
    font-size: 0.6rem;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg-surface);
    color: var(--text-muted);
    border: 1px solid var(--border-color);
    white-space: nowrap;
  }
  .boq-formula-box {
    border-top: 1px solid rgba(148, 163, 184, 0.2);
    padding-top: 6px;
    font-family: var(--font-mono);
    font-size: 0.63rem;
    line-height: 1.42;
    color: #94a3b8;
  }
  .boq-formula-box strong { color: #00d2e6; }
  .boq-math-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px;
    font-family: var(--font-mono);
    font-size: 0.66rem;
  }
  .boq-math-pill {
    background: rgba(30, 41, 59, 0.88);
    border: 1px solid rgba(148, 163, 184, 0.26);
    border-radius: 7px;
    padding: 5px 7px;
    display: flex;
    flex-direction: column;
    gap: 1px;
    color: #94a3b8;
    white-space: nowrap;
  }
  .boq-math-pill strong { color: #f8fafc; font-size: 0.74rem; }
  .measure-row strong { color: var(--accent-teal); font-size: 0.9rem; flex-shrink: 0; }
  .measure-row-actions { display: flex; align-items: center; gap: 8px; }
  .measure-del-btn {
    width: 22px; height: 22px; border-radius: 6px; border: 1px solid transparent;
    background: transparent; color: var(--text-muted); font-size: 0.95rem; line-height: 1;
    display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
    transition: background 0.15s, color 0.15s, border-color 0.15s;
  }
  .measure-del-btn:hover { background: rgba(239, 68, 68, 0.14); border-color: rgba(239, 68, 68, 0.4); color: #f87171; }
  .measure-hint { font-size: 0.84rem; color: var(--text-muted); line-height: 1.45; margin: 0; overflow-wrap: anywhere; word-break: break-word; }
  .measure-hint.pending { color: var(--accent-warm); font-weight: 600; }

  #agent-log {
    display: flex;
    flex-direction: row;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 4px;
  }
  .agent-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 999px;
    background: var(--bg-panel);
    border: 1px solid var(--border-color);
    font-family: var(--font-sans);
    font-size: 0.74rem;
    color: var(--text-muted);
    animation: blurReveal 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .agent-pill strong { color: var(--text-main); font-weight: 600; font-size: 0.75rem; }
  .agent-dot {
    width: 7px; height: 7px; border-radius: 50%; flex-shrink: 0;
    background: var(--accent-teal);
  }
  .agent-pill.running .agent-dot { background: var(--accent-warm); box-shadow: 0 0 8px var(--accent-warm); }
  .agent-pill.error .agent-dot { background: #ef4444; }
  .agent-pill.skipped .agent-dot { background: var(--text-muted); opacity: 0.5; }

  .ingest-details {
    border: 1px solid var(--border-color); border-radius: var(--radius);
    background: var(--bg-panel);
    padding: 0;
  }
  .ingest-details summary {
    list-style: none; cursor: pointer; padding: 11px 14px;
    font-family: var(--font-sans); font-size: 0.8rem; font-weight: 600;
    letter-spacing: 0.02em; color: var(--text-main);
  }
  .ingest-details summary::-webkit-details-marker { display: none; }
  .ingest-details[open] summary { color: var(--accent-teal); border-bottom: 1px solid var(--border-color); }
  .ingest-body { padding: 12px; display: flex; flex-direction: column; gap: 10px; }

  #output {
    min-height: 120px;
    background: transparent;
    margin: 0;
  }

  .metric-card { background: var(--bg-panel); border: 1px solid var(--border-color); border-radius: var(--radius); padding: 14px; display: flex; flex-direction: column; gap: 4px; }
  .metric-title { font-family: var(--font-mono); font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; font-weight: 600; }
  .metric-value { font-size: 1.35rem; font-weight: 700; color: var(--text-main); letter-spacing: -0.02em; }
  .metric-value.highlight { color: var(--accent-teal); }
  .telemetry-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 12px; }
  .telemetry-grid > .metric-card:last-child:nth-child(odd) { grid-column: 1 / -1; }
  .chart-container { background: var(--bg-panel); border: 1px solid var(--border-color); border-radius: var(--radius); padding: 14px; margin-top: 12px; display: flex; flex-direction: column; position: relative; }
  .chart-canvas-wrapper { position: relative; height: 160px; width: 100%; display: flex; justify-content: center; }

  #ai-output {
    padding-right: 4px;
    font-family: var(--font-sans);
    font-size: 0.88rem;
    line-height: 1.72;
    color: var(--text-main);
  }
  .ai-insight-card {
    background: linear-gradient(180deg, var(--bg-panel), var(--bg-surface));
    border: 1px solid var(--border-color);
    border-left: 3px solid var(--accent-teal);
    border-radius: 12px;
    padding: 14px 16px;
    margin-bottom: 12px;
    font-family: var(--font-sans);
    font-size: 0.88rem;
    line-height: 1.68;
    color: var(--text-main);
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.14);
    overflow-wrap: anywhere;
    word-break: break-word;
    animation: blurReveal 0.34s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .ai-insight-card ul {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }
  .ai-insight-card li {
    color: var(--text-main);
    padding-left: 2px;
  }
  .ai-insight-card li::marker { color: var(--accent-teal); }
  .left-tab-btn.tab-secondary:not(.active),
  .right-tab-btn.tab-secondary:not(.active) {
    opacity: 0.74;
    font-weight: 500;
  }
  .left-tab-btn.tab-secondary:hover,
  .right-tab-btn.tab-secondary:hover {
    opacity: 1;
  }

  .ai-insight-card strong { color: var(--accent-teal); font-weight: 600; }

  .plan-controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 6px;
  }
  .plan-actions-row {
    display: flex;
    gap: 8px;
  }
  .plan-actions-row > button {
    flex: 1 1 0;
    min-width: 0;
    padding: 9px 10px;
    font-size: 0.76rem;
  }
  .plan-summary-card {
    background: var(--bg-panel);
    border: 1px solid var(--border-color);
    border-radius: 10px;
    padding: 10px 12px;
    font-size: 0.78rem;
    line-height: 1.45;
    color: var(--text-main);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .plan-kpis {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .plan-kpi {
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid var(--border-color);
    background: var(--bg-surface);
    font-family: var(--font-mono);
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--accent-teal);
  }
  .plan-stage-card {
    background: var(--bg-panel);
    border: 1px solid var(--border-color);
    border-radius: 10px;
    padding: 10px 11px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .plan-stage-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-family: var(--font-mono);
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--text-main);
  }
  .plan-stage-sub {
    font-size: 0.72rem;
    color: var(--text-muted);
    line-height: 1.35;
  }
  .plan-task-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 7px 8px;
    border-radius: 8px;
    background: var(--bg-surface);
    border: 1px solid var(--border-color);
  }
  .plan-task-top {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.76rem;
    font-weight: 600;
    color: var(--text-main);
  }
  .plan-task-action {
    font-size: 0.72rem;
    color: var(--text-muted);
    line-height: 1.35;
  }
  .plan-pin-refs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
  }
  .plan-pin-btn {
    border: 1px solid rgba(245, 158, 11, 0.45);
    background: rgba(245, 158, 11, 0.14);
    color: var(--accent-warm);
    border-radius: 999px;
    padding: 1px 7px;
    font-family: var(--font-mono);
    font-size: 0.66rem;
    font-weight: 700;
    cursor: pointer;
  }
  .plan-pin-btn:hover {
    background: rgba(245, 158, 11, 0.28);
  }

  @keyframes blurReveal {
    from { opacity: 0; filter: blur(6px); transform: translateY(3px); }
    to { opacity: 1; filter: blur(0); transform: translateY(0); }
  }
  .viewer-blur-enter {
    animation: blurReveal 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  }

  .workspace.intro-blur {
    filter: blur(14px) brightness(0.62);
    transform: scale(1.018);
  }

  .intro-overlay {
    position: fixed;
    inset: 0;
    z-index: 9999;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    background: radial-gradient(circle at 50% 48%, rgba(8, 22, 34, 0.84) 0%, rgba(5, 8, 14, 0.96) 56%, rgba(2, 4, 8, 0.99) 100%);
    backdrop-filter: blur(18px);
    cursor: pointer;
    transition: opacity 0.75s cubic-bezier(0.16, 1, 0.3, 1), transform 0.85s cubic-bezier(0.16, 1, 0.3, 1), filter 0.75s ease;
  }
  .intro-overlay.reveal {
    opacity: 0;
    transform: scale(1.16);
    filter: blur(12px);
    pointer-events: none;
  }
  .intro-wordmark {
    font-family: var(--font-sans);
    font-size: 2.75rem;
    font-weight: 800;
    letter-spacing: -0.045em;
    color: #f8fafc;
    text-shadow: 0 0 28px rgba(0, 210, 230, 0.24);
    animation: introPulse 0.75s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  .intro-wordmark span { color: #00d2e6; }
  @keyframes introPulse {
    from { opacity: 0; transform: scale(0.84); filter: blur(8px); }
    to { opacity: 1; transform: scale(1); filter: blur(0); }
  }
  @media (prefers-reduced-motion: reduce) {
    .intro-overlay { display: none !important; }
    .workspace.intro-blur { filter: none !important; transform: none !important; }
  }

  .spinner { width: 16px; height: 16px; border: 2px solid rgba(160, 174, 192, 0.18); border-top-color: var(--accent-teal); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

  .panel-gutter:hover { background: var(--accent-teal-dim); }
  .panel-gutter.dragging { background: var(--accent-teal); }

  .topbar-actions { display: flex; gap: 10px; align-items: center; }
  .segmented { display: flex; border: 1px solid var(--border-strong); background: var(--bg-surface); border-radius: 999px; overflow: hidden; }
  .segmented .view-tab { min-width: 44px; height: 38px; padding: 0 13px; font-size: 0.82rem; display: flex; align-items: center; justify-content: center; background: transparent; border-right: 1px solid var(--border-color); border-radius: 0; }
  .segmented .view-tab.active { background: var(--accent-solid); color: var(--accent-contrast); box-shadow: none; }
  .segmented .view-tab:hover:not(.active) { background: var(--bg-surface-hover); color: var(--text-main); }
  .segmented .view-tab:last-child { border-right: none; }
  .text-scale-control .view-tab { min-width: 46px; height: 38px; font-size: 0.9rem; font-weight: 700; text-shadow: none; }

  model-viewer { --poster-color: transparent; background-color: transparent; }

  .nav-hud {
    position: absolute;
    right: 18px;
    top: 112px;
    z-index: 32;
    background: rgba(15, 23, 42, 0.88);
    backdrop-filter: blur(14px);
    border: 1px solid rgba(148, 163, 184, 0.28);
    border-radius: 12px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 226px;
    max-width: calc(100% - 24px);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);
    user-select: none;
    color: #f8fafc;
    animation: blurReveal 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .float-handle {
    cursor: grab;
    touch-action: none;
  }
  .float-handle.float-dragging,
  .float-handle:active {
    cursor: grabbing;
  }
  .nav-hud-header.float-handle {
    margin: -2px -2px 0;
    padding: 2px 2px 4px;
    border-radius: 8px;
  }
  .nav-hud .nav-key {
    background: rgba(30, 41, 59, 0.92);
    border-color: rgba(148, 163, 184, 0.34);
    color: #f8fafc;
  }
  .nav-hud .nav-reset-btn {
    background: rgba(30, 41, 59, 0.92);
    border-color: rgba(148, 163, 184, 0.3);
    color: #e2e8f0;
  }
  .nav-hud .nav-legend,
  .nav-hud .nav-mouse-hint {
    color: #94a3b8;
    border-color: rgba(148, 163, 184, 0.2);
  }
  .pins-drawer {
    border: 1px solid var(--border-color);
    border-radius: 10px;
    background: var(--bg-panel);
    overflow: hidden;
    min-width: 0;
  }
  .pins-drawer summary {
    list-style: none;
    cursor: pointer;
    padding: 8px 11px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-family: var(--font-sans);
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--accent-warm);
  }
  .pins-drawer summary::-webkit-details-marker { display: none; }
  .pins-drawer-body {
    max-height: 148px;
    overflow-x: hidden;
    overflow-y: auto;
    padding: 8px;
    border-top: 1px solid var(--border-color);
    display: flex;
    flex-direction: column;
    gap: 6px;
    scrollbar-width: thin;
    scrollbar-color: var(--border-strong) transparent;
  }
  .pins-drawer-body > * {
    flex: 0 0 auto;
  }
  .dnd-stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-width: 0;
  }
  .dnd-block {
    position: relative;
    flex: 0 0 auto;
    min-width: 0;
    border-radius: 12px;
    padding: 12px;
    border: 1px solid var(--border-color);
    background: var(--bg-panel);
    box-shadow: 0 1px 0 rgba(15, 23, 42, 0.04);
    transition: box-shadow 0.15s ease, opacity 0.15s ease, border-color 0.15s ease;
  }
  .dnd-block > .section-label,
  .dnd-block > .simready-card > summary {
    padding-right: 34px;
  }
  .dnd-block > .simready-card {
    margin-top: 0;
    border: none;
    background: transparent;
    border-radius: 0;
  }
  .dnd-block > .simready-card summary {
    padding-left: 0;
    padding-right: 34px;
  }
  .dnd-block > .simready-checks,
  .dnd-block > .simready-card > .simready-checks {
    border-top-color: var(--border-color);
  }
  .pin-hotspot.pin-clipped {
    opacity: 0.28;
    filter: grayscale(0.4);
    pointer-events: none;
  }
  .dnd-block.dragging {
    opacity: 0.55;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  }
  .dnd-block.drag-over {
    box-shadow: inset 0 0 0 2px var(--accent-teal);
  }
  .dnd-handle {
    position: absolute;
    top: 2px;
    right: 2px;
    z-index: 2;
    width: 28px;
    height: 28px;
    border: 1px solid var(--border-color);
    border-radius: 8px;
    background: var(--bg-surface);
    color: var(--text-muted);
    cursor: grab;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 0.85rem;
    line-height: 1;
    user-select: none;
  }
  .dnd-handle:active { cursor: grabbing; }
  .dnd-handle:hover { color: var(--accent-teal); border-color: var(--accent-teal); }
  .nav-hud[hidden] { display: none; }
  .nav-hud-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .nav-hud-title {
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--accent-teal);
  }
  .nav-reset-btn {
    border: 1px solid var(--border-color);
    background: var(--bg-surface);
    color: var(--text-main);
    border-radius: 6px;
    padding: 3px 8px;
    font-size: 0.68rem;
    font-family: var(--font-mono);
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }
  .nav-reset-btn:hover {
    border-color: var(--accent-teal);
    color: var(--accent-teal);
  }
  .nav-key-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 5px;
  }
  .nav-key {
    height: 32px;
    border-radius: 7px;
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--text-main);
    font-family: var(--font-mono);
    font-size: 0.78rem;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    box-shadow: 0 2px 0 rgba(0, 0, 0, 0.25);
    transition: background 0.1s, border-color 0.1s, transform 0.08s, color 0.1s;
  }
  .nav-key:hover {
    border-color: var(--accent-teal);
    color: var(--accent-teal);
  }
  .nav-key.active {
    background: var(--accent-solid);
    border-color: var(--accent-teal);
    color: var(--accent-contrast);
    transform: translateY(1px);
    box-shadow: 0 0 12px var(--accent-teal-dim);
  }
  .nav-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 10px;
    font-family: var(--font-mono);
    font-size: 0.64rem;
    color: var(--text-muted);
    line-height: 1.35;
  }
  .nav-mouse-hint {
    font-family: var(--font-mono);
    font-size: 0.62rem;
    color: var(--text-muted);
    border-top: 1px solid var(--border-color);
    padding-top: 6px;
    opacity: 0.9;
  }
`;
document.head.appendChild(style);

const Icons = {
  box: `<svg width="42" height="42" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <path d="M18 20h24l8 8v16H18V20Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>
    <path d="M42 20v8h8" stroke="var(--accent-teal)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M26 32h16" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" opacity="0.5"/>
    <circle cx="48" cy="44" r="3.5" fill="var(--accent-teal)"/>
  </svg>`,
  orbDark: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="nequOrbDark" cx="34%" cy="28%" r="72%">
        <stop offset="0%" stop-color="#64748b"/>
        <stop offset="48%" stop-color="#1e293b"/>
        <stop offset="100%" stop-color="#020617"/>
      </radialGradient>
    </defs>
    <circle cx="12" cy="12" r="8.2" fill="url(#nequOrbDark)" stroke="rgba(56, 189, 248, 0.55)" stroke-width="1.3"/>
    <ellipse cx="9.3" cy="8.8" rx="2.4" ry="1.4" transform="rotate(-28 9.3 8.8)" fill="rgba(226, 232, 240, 0.28)"/>
  </svg>`,
  orbLight: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <defs>
      <radialGradient id="nequOrbLight" cx="34%" cy="28%" r="72%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="52%" stop-color="#e0f2fe"/>
        <stop offset="100%" stop-color="#7dd3fc"/>
      </radialGradient>
    </defs>
    <circle cx="12" cy="12" r="8.2" fill="url(#nequOrbLight)" stroke="rgba(2, 132, 199, 0.5)" stroke-width="1.3"/>
    <ellipse cx="9.3" cy="8.8" rx="2.6" ry="1.5" transform="rotate(-28 9.3 8.8)" fill="rgba(255, 255, 255, 0.85)"/>
  </svg>`,
  folder: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h4l2 2h7A2.5 2.5 0 0 1 21 9.5v7A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5v-9Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
  play: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m8 5 11 7-11 7V5Z" fill="currentColor"/></svg>`,
};

let currentAbsolutePath = "";
let currentModelDir = "";
let currentSplatPath = "";
let autoSplatCache: { meshSrc: string; splat: ConvertedSplat } | null = null;
let currentBpp = "5";
let currentSteps = "150";
let activeMode: ViewerMode = "mesh";
let activeTextScale: TextScale = "md";
let timerInterval: number | null = null;
let fpsFrames = 0;
let lastFpsTime = performance.now();
let qualityAvailable = false;
let pendingQualitySpec: {
  originalUrl: string;
  reconstructedUrl: string;
  glbUrl: string;
} | null = null;
let hydratedQualityKey = "";
let tabSwitchSeq = 0;
let lastDetections: unknown = null;

// Global state to allow re-translating telemetry and LLM without re-running analysis
let currentRawTelemetry: string | null = null;
let currentTelemetryData: any = null;
let currentFaithfulness: any = null;
let twinCloudEvents: any[] = [];
let activeZonesState: BuildingZone[] = [];
let activeHighlightedZoneId = "";
let currentBoQReport: any = null;

/**
 * BoQ UI is parked for now — diagnostics-first demos (thesis supervisor).
 * Flip to true when ready to show costing again. Backend (boq.go) stays intact.
 */
const BOQ_UI_ENABLED = false;

/**
 * Locate / OWLv2 UI parked — 8 GB laptops freeze; use GPU cluster / cloud later.
 * Flip to true when a capable locate backend is available. gRPC path stays intact.
 */
const LOCATE_UI_ENABLED = false;

const comparisonState = {
  split: 50,
  hybridSplit: 50,
};

let rotX = 0;
let rotY = 0;
let rotZ = 0;

function initUI(): void {
  document.querySelector<HTMLDivElement>("#app")!.innerHTML = `
    <div class="workspace">
      <header class="topbar">
        <div class="brand-block">
          <div class="brand-mark">nequ<span>3D</span></div>
        </div>

        <div class="telemetry-group">
          <div class="telemetry-item">
            <span class="telemetry-label" data-i18n="gpuEngine"></span>
            <span id="gpu-text" class="telemetry-value">0.0%</span>
            <div class="sys-bar-bg"><div id="gpu-bar" class="sys-bar-fill"></div></div>
          </div>
          <div id="vram-telemetry-item" class="telemetry-item clickable" role="button" tabindex="0" data-i18n-title="vramClickHint">
            <span class="telemetry-label"><span data-i18n="vramLoad"></span> <span style="color:var(--accent-teal);font-size:0.65rem;">▾</span></span>
            <span id="vram-text" class="telemetry-value">0.0%</span>
            <div class="sys-bar-bg"><div id="vram-bar" class="sys-bar-fill"></div></div>
          </div>
          <div class="telemetry-item">
            <span class="telemetry-label" data-i18n="sysClock"></span>
            <span id="sys-time" class="telemetry-value">--:--:--</span>
          </div>
          <div class="telemetry-item">
            <span class="telemetry-label" data-i18n="pipelineTimer"></span>
            <span id="process-timer" class="telemetry-value">0.0s</span>
          </div>
        </div>

        <div class="topbar-actions">
          <div class="segmented language-control">
            <button id="btn-lang-en" class="view-tab">EN</button>
            <button id="btn-lang-pl" class="view-tab">PL</button>
          </div>
          <div class="segmented text-scale-control">
            <button id="btn-size-sm" class="view-tab" data-i18n-title="sizeSmall" data-i18n-aria="sizeSmall">A-</button>
            <button id="btn-size-md" class="view-tab" data-i18n-title="sizeMedium" data-i18n-aria="sizeMedium">A</button>
            <button id="btn-size-lg" class="view-tab" data-i18n-title="sizeLarge" data-i18n-aria="sizeLarge">A+</button>
          </div>
          <button id="theme-toggle" class="technical-button" style="padding: 0; width: 38px; height: 38px; display: grid; place-items: center; border-radius: 999px;" data-i18n-title="themeToggle">${Icons.orbDark}</button>
        </div>
      </header>

      <aside class="leftpanel panel-left">
        <div class="left-tab-bar" role="tablist" aria-label="Left panel">
          <button type="button" class="left-tab-btn active" role="tab" id="left-tab-run" data-left-tab="run" aria-selected="true" data-i18n="leftTabRun"></button>
          <button type="button" class="left-tab-btn" role="tab" id="left-tab-results" data-left-tab="results" aria-selected="false" data-i18n="leftTabResults"></button>
          <button type="button" class="left-tab-btn tab-secondary" role="tab" id="left-tab-audit" data-left-tab="audit" aria-selected="false" data-i18n="leftTabAudit"></button>
        </div>
        <div class="left-tab-panels">
          <div class="left-tab-panel active" id="left-panel-run" role="tabpanel" data-left-panel="run">
            <div class="panel-section">
              <span class="section-label" data-i18n="dataIngestion"></span>
              <button id="select-btn" class="technical-button primary">
                ${Icons.folder}
                <span data-i18n="loadAssetBtn"></span>
              </button>
              <div id="file-path" class="telemetry-label" style="text-transform: none; word-break: break-all;" data-i18n="noFile"></div>

              <details class="ingest-details">
                <summary data-i18n="ingestCollapse"></summary>
                <div class="ingest-body">
                  <input type="text" id="sketchfab-url" name="sketchfab-url" autocomplete="off" data-i18n-placeholder="sketchfabUrl" placeholder="Model URL or UID" class="technical-select">
                  <input type="password" id="sketchfab-token" name="sketchfab-token" autocomplete="off" data-i18n-placeholder="sketchfabToken" placeholder="API Token" class="technical-select">
                  <button id="sketchfab-btn" class="technical-button primary">
                    <span data-i18n="loadSketchfabBtn">Pobierz i Analizuj</span>
                  </button>
                  <div id="sketchfab-status" class="telemetry-label" style="text-transform: none; text-align: center; word-wrap: break-word;"></div>
                </div>
              </details>
            </div>

            <div class="panel-section">
              <span class="section-label" data-i18n="neuralBitrate"></span>
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span class="telemetry-label" data-i18n="targetBitrate"></span>
                <span id="bpp-val" class="telemetry-value" style="font-size: 0.9rem;"></span>
              </div>
              <input type="range" id="bpp-slider" name="bpp-slider" min="1" max="8" step="1" value="5">

              <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px;">
                <span class="telemetry-label" data-i18n="trainingSteps"></span>
                <span id="steps-val" class="telemetry-value" style="font-size: 0.9rem;"></span>
              </div>
              <input type="range" id="steps-slider" name="steps-slider" min="50" max="1000" step="50" value="150">
            </div>

            <div class="panel-section">
              <div class="section-header-row" style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                <span class="section-label" style="margin:0; flex:1;" data-i18n="modelLabel"></span>
                <button type="button" id="btn-refresh-models" class="nav-reset-btn" title="Refresh Ollama models" style="padding:2px 7px; font-size:0.75rem;">↻</button>
              </div>
              <select id="llm-model" name="llm-model" class="technical-select">
                <option value="qwen3.5:4b">qwen3.5:4b (Vision)</option>
                <option value="gemma:2b">gemma:2b</option>
              </select>
            </div>

            <button id="analyze-btn" class="technical-button primary" disabled>
              ${Icons.play}
              <span data-i18n="btnAnalyze"></span>
            </button>
          </div>

          <div class="left-tab-panel" id="left-panel-results" role="tabpanel" data-left-panel="results">
            <div class="panel-section" style="flex: 1 0 auto;">
              <span class="section-label" data-i18n="telemetryTitle"></span>
              <div id="output" class="telemetry-table-container"></div>
            </div>
          </div>

          <div class="left-tab-panel" id="left-panel-audit" role="tabpanel" data-left-panel="audit">
            <div class="panel-section" style="flex: 1 0 auto;">
              <span class="section-label" data-i18n="auditTitle"></span>
              <p class="measure-hint" data-i18n="auditHint" style="margin:0 0 8px;"></p>
              <div id="audit-output" class="telemetry-table-container"></div>
            </div>
          </div>
        </div>
      </aside>

      <div class="panel-gutter" data-gutter="left" role="separator" style="grid-column: 1; grid-row: 2; justify-self: end; z-index: 1000; width: 5px; cursor: col-resize;"></div>

      <main class="viewport panel-center">
        <div class="viewer-chrome">
          <div class="viewer-tabs">
            <button id="tab-mesh" class="view-tab active" data-i18n="tabMesh"></button>
            <button id="tab-quality" class="view-tab" data-i18n="tabQuality" hidden></button>
            <button id="tab-splat" class="view-tab" data-i18n="tabSplatShort"></button>
            <button id="tab-hybrid" class="view-tab" data-i18n="tabHybrid"></button>
            <button id="btn-rot-x" class="view-tab" title="Rotate X">X</button>
            <button id="btn-rot-y" class="view-tab" title="Rotate Y">Y</button>
            <button id="btn-rot-z" class="view-tab" title="Rotate Z">Z</button>
            <button id="btn-top-view" class="view-tab" data-i18n="topViewBtn"></button>
            <button id="btn-layout-2d" class="view-tab" data-i18n="layoutBtn"></button>
          </div>
          <div class="viewer-chrome-meta">
            <div id="dims-badge" class="dims-badge" hidden></div>
            <div id="fps-counter" class="fps-pill">0 FPS</div>
          </div>
        </div>

        <div id="viewer-placeholder" class="viewer-placeholder">
          <div data-i18n="viewerEmptyTitle"></div>
        </div>

        <model-viewer id="viewer-usd" class="viewer-layer" style="display: none;" camera-controls exposure="1.05" shadow-intensity="0.45" interaction-prompt="none"></model-viewer>
        <div id="viewer-splat" class="viewer-layer" style="display: none; width: 100%; height: 100%; background: var(--bg-base);"></div>
        <div id="viewer-hybrid" class="viewer-layer" style="display: none; width: 100%; height: 100%;">
          <model-viewer id="viewer-hybrid-mesh" class="viewer-layer" style="position:absolute; inset:0; width:100%; height:100%;" camera-controls exposure="1.05" shadow-intensity="0.45" interaction-prompt="none"></model-viewer>
          <div id="viewer-hybrid-splat" style="position:absolute; inset:0; pointer-events:none; background: var(--bg-base);"></div>
          <div id="hybrid-loading" class="measure-hint" style="display:none; position:absolute; inset:0; z-index:15; align-items:center; justify-content:center; background: rgba(7, 9, 11, 0.62); color: #f1f5f9; font-weight: 600; font-size: 0.92rem; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.75); pointer-events:none;"></div>
          <div id="hybrid-divider" class="comp-divider"></div>
          <div class="telemetry-label" style="position: absolute; top: 70px; left: 18px; z-index: 20; background: var(--glass); backdrop-filter: blur(8px); border-radius: 999px; padding: 6px 12px; pointer-events: none; border: 1px solid var(--border-color);">MESH</div>
          <div class="telemetry-label" style="position: absolute; top: 70px; right: 18px; z-index: 20; background: var(--glass); backdrop-filter: blur(8px); border-radius: 999px; padding: 6px 12px; pointer-events: none; border: 1px solid var(--border-color);">3DGS</div>
        </div>

        <div id="viewer-quality" class="comparison-wrapper" style="display: none;">
          <div id="comparison-layer" class="comparison-layer">
            <model-viewer id="viewer-orig" class="comp-img" camera-controls exposure="1.05" shadow-intensity="0.45" style="width: 100%; height: 100%;" interaction-prompt="none"></model-viewer>
            <model-viewer id="viewer-ntc" class="comp-img img-after" disable-zoom disable-pan disable-tap exposure="1.05" shadow-intensity="0.45" style="width: 100%; height: 100%; pointer-events: none;"></model-viewer>
            <div id="comp-divider" class="comp-divider"></div>
            <div class="telemetry-label" style="position: absolute; top: 70px; left: 18px; z-index: 20; background: var(--glass); backdrop-filter: blur(8px); border-radius: 999px; padding: 6px 12px; pointer-events: none; border: 1px solid var(--border-color);" data-i18n="origLabel"></div>
            <div class="telemetry-label" style="position: absolute; top: 70px; right: 18px; z-index: 20; background: var(--glass); backdrop-filter: blur(8px); border-radius: 999px; padding: 6px 12px; pointer-events: none; border: 1px solid var(--border-color);" data-i18n="ntcLabel"></div>
          </div>
        </div>

        <div class="viewport-toolbar" id="viewport-toolbar">
          <button type="button" class="tool-btn active" data-tool="orbit" data-i18n="toolOrbit"></button>
          <button type="button" class="tool-btn" data-tool="measure" data-i18n="toolMeasure"></button>
          <button type="button" class="tool-btn" data-tool="pin" data-i18n="toolPin"></button>
          <button type="button" class="tool-btn" data-tool="fitout" data-i18n="toolFitout"></button>
          <button type="button" class="tool-btn" data-tool="section" data-i18n="toolSection"></button>
          <div class="tool-sep"></div>
          <button type="button" class="tool-btn" id="btn-clear-measure" data-i18n="measureClear"></button>
          <div class="tool-sep"></div>
          <button type="button" class="tool-btn" id="btn-nav-hud" data-i18n="navToggle"></button>
          ${
            BOQ_UI_ENABLED
              ? `<button type="button" class="tool-btn" id="btn-boq-hud" data-i18n="boqMathToggle"></button>`
              : `<!-- BoQ toolbar btn parked (BOQ_UI_ENABLED=false) -->`
          }
        </div>

        <svg id="layout-2d-overlay" class="layout-2d-overlay" hidden></svg>
        <div id="vision-box-overlay" class="vision-box-overlay" hidden></div>

        <div id="pin-popover" class="pin-popover" hidden>
          <div class="pin-kind-row" id="pin-kind-row">
            <button type="button" class="axis-chip active" data-pin-kind="note" data-i18n="pinKindNote"></button>
            <button type="button" class="axis-chip" data-pin-kind="repair" data-i18n="pinKindRepair"></button>
            <button type="button" class="axis-chip" data-pin-kind="replace" data-i18n="pinKindReplace"></button>
          </div>
          <input type="text" id="pin-input" name="pin-input" autocomplete="off" data-i18n-placeholder="pinPlaceholder" placeholder="Note…" />
          <button type="button" id="btn-pin-confirm" class="nav-reset-btn" data-i18n="pinAdd"></button>
          <button type="button" id="btn-pin-cancel" class="nav-reset-btn" data-i18n="pinCancel"></button>
          <div id="pin-domain-warn" class="domain-warn-banner" style="width:100%;" hidden></div>
        </div>

        <div id="pin-inspector-modal" class="pin-inspector-backdrop" hidden>
          <div class="pin-inspector-window" role="dialog" aria-modal="true">
            <div class="pin-insp-head">
              <div style="display:flex;align-items:center;gap:8px;">
                <span id="pin-insp-badge" style="background:var(--accent-warm);color:#0b0f17;border-radius:999px;padding:2px 8px;font-family:var(--font-mono);font-size:0.74rem;font-weight:800;">P1</span>
                <span style="font-family:var(--font-mono);font-size:0.78rem;font-weight:700;" data-i18n="pinInspTitle"></span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span id="pin-insp-coords" style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);"></span>
                <button type="button" id="btn-pin-insp-close" class="measure-del-btn" aria-label="Close">&times;</button>
              </div>
            </div>

            <div class="pin-insp-field">
              <label for="pin-insp-title" data-i18n="pinInspName"></label>
              <input type="text" id="pin-insp-title" autocomplete="off" />
            </div>

            <div class="pin-insp-grid">
              <div class="pin-insp-field">
                <label for="pin-insp-kind" data-i18n="pinInspKind"></label>
                <select id="pin-insp-kind">
                  <option value="note" data-i18n="pinKindNote"></option>
                  <option value="repair" data-i18n="pinKindRepair"></option>
                  <option value="replace" data-i18n="pinKindReplace"></option>
                </select>
              </div>
              <div class="pin-insp-field">
                <label for="pin-insp-priority" data-i18n="pinInspPriority"></label>
                <select id="pin-insp-priority">
                  <option value="" data-i18n="pinInspPrioAuto"></option>
                  <option value="P1">P1</option>
                  <option value="P2">P2</option>
                  <option value="P3">P3</option>
                </select>
              </div>
            </div>

            <div class="pin-insp-grid">
              <div class="pin-insp-field">
                <label for="pin-insp-status" data-i18n="pinInspStatus"></label>
                <select id="pin-insp-status">
                  <option value="todo" data-i18n="pinStatusTodo"></option>
                  <option value="in_progress" data-i18n="pinStatusProg"></option>
                  <option value="done" data-i18n="pinStatusDone"></option>
                </select>
              </div>
              <div class="pin-insp-field">
                <label for="pin-insp-cost" data-i18n="pinInspCost"></label>
                <input type="number" id="pin-insp-cost" min="0" step="50" placeholder="0" />
              </div>
            </div>

            <div class="pin-insp-field">
              <label for="pin-insp-details" data-i18n="pinInspDetails"></label>
              <textarea id="pin-insp-details" data-i18n-placeholder="pinInspDetailsPh" placeholder="Guidelines, dimensions, materials..."></textarea>
            </div>

            <div id="pin-insp-domain-warn" class="domain-warn-banner" hidden data-i18n="domainWarnInspector"></div>

            <div class="pin-insp-actions">
              <button type="button" id="btn-pin-insp-save" class="technical-button primary" style="flex:1;padding:9px 12px;font-size:0.78rem;">
                <span data-i18n="pinInspSave"></span>
              </button>
              <button type="button" id="btn-pin-insp-focus" class="technical-button" style="padding:9px 12px;font-size:0.76rem;">
                <span data-i18n="pinInspFocus"></span>
              </button>
              <button type="button" id="btn-pin-insp-delete" class="technical-button" style="padding:9px 12px;font-size:0.76rem;color:#ef4444;border-color:rgba(239,68,68,0.4);">
                <span data-i18n="pinInspDelete"></span>
              </button>
            </div>
          </div>
        </div>

        <div id="vram-hud" class="vram-hud" hidden>
          <div class="nav-hud-header float-handle" data-float-handle data-i18n-title="floatDrag">
            <span class="nav-hud-title" style="color:var(--text-main);" data-i18n="vramHudTitle"></span>
            <div style="display:flex;align-items:center;gap:5px;">
              <span id="vram-live-phase" class="vram-phase-pill">Idle</span>
              <button type="button" id="btn-vram-hud-close" class="vram-hud-close" aria-label="Close">&times;</button>
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:baseline;font-family:var(--font-mono);font-size:0.7rem;">
            <span id="vram-live-mb" style="font-weight:700;color:var(--text-main);">-- / -- GB</span>
            <span id="vram-live-peak" style="font-size:0.64rem;color:var(--text-muted);">Peak --</span>
          </div>
          <div style="height:88px;width:100%;position:relative;">
            <canvas id="vramLiveChart"></canvas>
          </div>
          <button type="button" id="btn-vram-evict" class="vram-hud-action" data-i18n="vramEvictBtn"></button>
          <div id="vram-evict-status" style="font-family:var(--font-mono);font-size:0.63rem;color:var(--text-muted);line-height:1.3;" hidden></div>
        </div>

        <div id="nav-hud" class="nav-hud" hidden>
          <div class="nav-hud-header float-handle" data-float-handle data-i18n-title="floatDrag">
            <span class="nav-hud-title" data-i18n="navTitle"></span>
            <button type="button" id="btn-nav-reset" class="nav-reset-btn" data-i18n="navReset"></button>
          </div>
          <div class="nav-key-grid">
            <button type="button" class="nav-key" data-nav-key="KeyQ" title="Turn left">Q</button>
            <button type="button" class="nav-key" data-nav-key="KeyW" title="Forward">W</button>
            <button type="button" class="nav-key" data-nav-key="KeyE" title="Turn right">E</button>
            <button type="button" class="nav-key" data-nav-key="KeyR" title="Tilt up">R</button>
            <button type="button" class="nav-key" data-nav-key="KeyA" title="Left">A</button>
            <button type="button" class="nav-key" data-nav-key="KeyS" title="Back">S</button>
            <button type="button" class="nav-key" data-nav-key="KeyD" title="Right">D</button>
            <button type="button" class="nav-key" data-nav-key="KeyF" title="Tilt down">F</button>
          </div>
          <div class="nav-legend">
            <span data-i18n="navMove"></span>
            <span data-i18n="navTurn"></span>
            <span data-i18n="navPitch"></span>
          </div>
          <div class="nav-mouse-hint" data-i18n="navMouseHint"></div>
        </div>

        ${
          BOQ_UI_ENABLED
            ? `<div id="boq-hud" class="boq-hud" hidden>
          <div class="nav-hud-header float-handle" data-float-handle data-i18n-title="floatDrag">
            <span class="nav-hud-title" data-i18n="boqMathTitle"></span>
            <button type="button" id="btn-boq-hud-close" class="nav-reset-btn" data-i18n="boqMathClose"></button>
          </div>
          <div id="boq-hud-body" style="display:flex;flex-direction:column;gap:7px;"></div>
        </div>`
            : `<!-- BoQ HUD parked (BOQ_UI_ENABLED=false) -->`
        }

        <div id="section-rail" class="section-rail" aria-hidden="true">
          <input type="range" id="section-slider" name="section-slider" min="0" max="100" value="50" orient="vertical" />
        </div>

        <button type="button" id="toggle-left-panel" class="panel-collapse-btn left" aria-label="Collapse panel">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 6l-6 6 6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <button type="button" id="toggle-right-panel" class="panel-collapse-btn right" aria-label="Collapse panel">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6l6 6-6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
      </main>

      <div class="panel-gutter" data-gutter="right" role="separator" style="grid-column: 3; grid-row: 2; justify-self: start; z-index: 1000; width: 5px; cursor: col-resize;"></div>

      <aside class="rightpanel panel-right">
        <div class="right-tab-bar" role="tablist" aria-label="Right panel">
          <button type="button" class="right-tab-btn active" role="tab" id="right-tab-tools" data-right-tab="inspect" aria-selected="true" data-i18n="rightTabTools"></button>
          <button type="button" class="right-tab-btn" role="tab" id="right-tab-agent" data-right-tab="agent" aria-selected="false" data-i18n="rightTabAgent"></button>
          <button type="button" class="right-tab-btn tab-secondary" role="tab" id="right-tab-twin" data-right-tab="evidence" aria-selected="false" data-i18n="rightTabTwin"></button>
        </div>
        <div class="right-tab-panels">
          <div class="right-tab-panel active" id="right-panel-tools" role="tabpanel" data-right-panel="inspect">
            <div class="panel-section dnd-stack" data-dnd-stack="inspect">
              <div class="dnd-block" data-dnd-id="tools-measure" draggable="false">
                <button type="button" class="dnd-handle" data-dnd-handle title="Drag" aria-label="Drag">⋮⋮</button>
                <span class="section-label" data-i18n="toolsTitle"></span>
                <p id="measure-hint" class="measure-hint" data-i18n="measureHint"></p>
                <div class="section-axis-row" id="section-axis-row">
                  <button type="button" class="axis-chip active" id="btn-section-off" data-i18n="sectionOff"></button>
                  <button type="button" class="axis-chip" data-axis="x">X</button>
                  <button type="button" class="axis-chip" data-axis="y">Y</button>
                  <button type="button" class="axis-chip" data-axis="z">Z</button>
                </div>
                <div style="display: flex; justify-content: space-between; align-items: center;">
                  <span class="telemetry-label" data-i18n="sectionDepth"></span>
                  <span id="section-val" class="telemetry-value" style="font-size: 0.9rem;">50%</span>
                </div>
                <input type="range" id="section-slider-panel" name="section-slider-panel" min="0" max="100" value="50">
                <div id="measure-list" class="measure-list"></div>
                <div id="fitout-list" class="measure-list" hidden></div>
              </div>

              <div class="dnd-block" data-dnd-id="tools-pins" draggable="false">
                <button type="button" class="dnd-handle" data-dnd-handle title="Drag" aria-label="Drag">⋮⋮</button>
                <span class="section-label" data-i18n="pinsTitle"></span>
                <div class="autopin-bar">
                  <input type="text" id="autopin-prompt" name="autopin-prompt" autocomplete="off" data-i18n-placeholder="autoPinPlaceholder" placeholder="okno, szafa, pęknięcie..." />
                  <button type="button" id="btn-auto-pin" class="technical-button" style="width:100%; padding:7px 10px; font-size:0.78rem;">
                    <span data-i18n="autoPinBtn"></span>
                  </button>
                  <div id="autopin-status" class="measure-hint"></div>
                </div>
                <div id="pin-list" class="measure-list"></div>
              </div>

              <div class="dnd-block heatmap-block-compact" data-dnd-id="tools-field" draggable="false">
                <button type="button" class="dnd-handle" data-dnd-handle title="Drag" aria-label="Drag">⋮⋮</button>
                <details>
                  <summary data-i18n="heatmapTitle"></summary>
                  <p class="measure-hint" data-i18n="heatmapHint" style="margin:0 0 6px;"></p>
                  <label class="heatmap-toggle" for="heatmap-toggle">
                    <input type="checkbox" id="heatmap-toggle" name="heatmap-toggle" />
                    <span data-i18n="heatmapToggle"></span>
                  </label>
                  <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 6px;">
                    <span class="telemetry-label" data-i18n="heatmapRadius"></span>
                    <span id="heatmap-radius-val" class="telemetry-value" style="font-size: 0.9rem;">0.8 m</span>
                  </div>
                  <input type="range" id="heatmap-radius" name="heatmap-radius" min="20" max="300" step="10" value="80">
                </details>
              </div>

              <div class="dnd-block" data-dnd-id="twin-zones" draggable="false">
                <button type="button" class="dnd-handle" data-dnd-handle title="Drag" aria-label="Drag">⋮⋮</button>
                <span class="section-label" data-i18n="zonesTitle"></span>
                <div id="zones-list" class="measure-list">
                  <div class="measure-hint" data-i18n="zonesEmpty"></div>
                </div>
                <button id="btn-save-twin" class="technical-button" style="width:100%; margin-top:2px; padding:10px 14px;" type="button">
                  <span data-i18n="saveTwinBtn"></span>
                </button>
                <div id="twin-save-status" class="measure-hint"></div>
              </div>

              ${
                LOCATE_UI_ENABLED
                  ? `<div class="dnd-block" data-dnd-id="twin-locate" draggable="false">
                <button type="button" class="dnd-handle" data-dnd-handle title="Drag" aria-label="Drag">⋮⋮</button>
                <details class="simready-card">
                  <summary>
                    <span data-i18n="locateTitle"></span>
                    <span class="simready-badge ok">AI</span>
                  </summary>
                  <div class="simready-checks">
                    <p class="measure-hint" data-i18n="locateHint" style="margin:0 0 6px;"></p>
                    <input type="text" id="locate-prompt" name="locate-prompt" autocomplete="off" class="technical-select" style="padding:7px 10px;font-size:0.78rem;" data-i18n-placeholder="locatePrompt" placeholder="lamp, window, crack">
                    <button id="btn-locate" class="technical-button" style="width:100%; margin-top:4px; padding:8px 12px;" type="button">
                      <span data-i18n="locateBtn"></span>
                    </button>
                    <div id="locate-list" class="measure-list"></div>
                  </div>
                </details>
              </div>`
                  : `<!-- twin-locate parked (LOCATE_UI_ENABLED=false) — flip flag for GPU/cloud locate -->`
              }
            </div>
          </div>

          <div class="right-tab-panel" id="right-panel-twin" role="tabpanel" data-right-panel="evidence">
            <div class="panel-section dnd-stack" data-dnd-stack="evidence">
              ${
                BOQ_UI_ENABLED
                  ? `<div class="dnd-block" data-dnd-id="twin-boq" draggable="false">
                <button type="button" class="dnd-handle" data-dnd-handle title="Drag" aria-label="Drag">⋮⋮</button>
                <details id="boq-drawer" class="simready-card" open>
                  <summary>
                    <span data-i18n="boqTitle"></span>
                    <span id="boq-total-badge" class="simready-badge ok">0 PLN</span>
                  </summary>
                  <div class="simready-checks">
                    <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
                      <select id="boq-basis" name="boq-basis" aria-label="Basis" class="technical-select" style="padding:6px 10px;font-size:0.76rem;flex:1;">
                        <option value="floor" data-i18n="boqBasisFloor"></option>
                        <option value="walls" data-i18n="boqBasisWalls"></option>
                        <option value="walls_ceiling" data-i18n="boqBasisInterior"></option>
                        <option value="total_mesh" data-i18n="boqBasisMesh"></option>
                      </select>
                      <button type="button" id="btn-boq-hud-inline" class="nav-reset-btn" style="padding:5px 9px;font-size:0.72rem;" data-i18n-title="boqMathTitle" data-i18n="boqMathToggle"></button>
                    </div>
                    <div id="boq-summary" class="boq-kpi-grid"></div>
                    <div class="boq-rates-row">
                      <div class="boq-rate-field">
                        <label for="boq-repair-rate" data-i18n="boqRepairRate"></label>
                        <input type="number" id="boq-repair-rate" name="boq-repair-rate" min="10" max="5000" step="10" value="180" />
                      </div>
                      <div class="boq-rate-field">
                        <label for="boq-replace-rate" data-i18n="boqReplaceRate"></label>
                        <input type="number" id="boq-replace-rate" name="boq-replace-rate" min="10" max="10000" step="10" value="460" />
                      </div>
                    </div>
                    <div id="boq-items-list" class="ce-list" style="max-height:160px;"></div>
                    <button id="btn-export-boq" class="technical-button" style="width:100%; margin-top:4px; padding:8px 12px;" type="button">
                      <span data-i18n="boqExportBtn"></span>
                    </button>
                    <div id="boq-export-status" class="measure-hint" style="font-size:0.72rem;"></div>
                  </div>
                </details>
              </div>`
                  : `<!-- twin-boq drawer parked (BOQ_UI_ENABLED=false) -->`
              }

              <div class="dnd-block" data-dnd-id="twin-events" draggable="false">
                <button type="button" class="dnd-handle" data-dnd-handle title="Drag" aria-label="Drag">⋮⋮</button>
                <details id="ce-drawer" class="simready-card" open>
                  <summary>
                    <span data-i18n="ceTitle"></span>
                    <span id="ce-count-badge" class="simready-badge ok">0</span>
                  </summary>
                  <div class="simready-checks">
                    <div id="ce-timeline-list" class="ce-list"></div>
                  </div>
                </details>
              </div>

              <div class="dnd-block" data-dnd-id="twin-export" draggable="false">
                <button type="button" class="dnd-handle" data-dnd-handle title="Drag" aria-label="Drag">⋮⋮</button>
                <button id="btn-export-pack" class="technical-button" style="width:100%; padding:10px 14px;" type="button">
                  <span data-i18n="exportPackBtn"></span>
                </button>
                <div id="export-pack-status" class="measure-hint"></div>
              </div>
            </div>
          </div>

          <div class="right-tab-panel" id="right-panel-agent" role="tabpanel" data-right-panel="agent">
            <div class="panel-section" style="flex: 0 0 auto; display: flex; flex-direction: column;">
              <span class="section-label" data-i18n="aiTitle"></span>
              <button id="btn-agent" class="technical-button" style="width:100%; margin-bottom:4px;" type="button">
                <span data-i18n="agentBtn"></span>
              </button>
              <div id="agent-log" class="measure-list"></div>
              <div id="ai-output"></div>
              <div id="ai-faithfulness"></div>
            </div>

            <div class="panel-section" style="flex: 0 0 auto; display: flex; flex-direction: column;">
              <span class="section-label" data-i18n="planTitle"></span>
              <div class="plan-controls">
                <select id="plan-scope" class="technical-select" style="padding: 8px 10px; font-size: 0.78rem;">
                  <option value="full" data-i18n="planScopeFull"></option>
                  <option value="refresh" data-i18n="planScopeRefresh"></option>
                  <option value="rental" data-i18n="planScopeRental"></option>
                </select>
                <input type="text" id="plan-notes" class="technical-select" style="padding: 8px 10px; font-size: 0.76rem;" data-i18n-placeholder="planNotesPlaceholder" placeholder="Goal: e.g. built-in wardrobe, balcony..." />
                <div class="plan-actions-row">
                  <button id="btn-generate-plan" class="technical-button primary" type="button">
                    <span data-i18n="planGenerateBtn"></span>
                  </button>
                  <button id="btn-export-plan" class="technical-button" type="button" disabled>
                    <span data-i18n="planExportBtn"></span>
                  </button>
                </div>
                <div id="plan-export-status" class="measure-hint"></div>
              </div>
              <div id="plan-output" class="plan-controls"></div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  `;

  document.body.dataset.theme = "dark";

  IntLayer.init();
  initTheme();
  initTextScale();
  updateLanguageButtons();
  updateCollapseButtonTitles();
  updateBppLabel();
  attachEventListeners();
  initViewerToolsUI();
  initNavHud();
  initCollapsiblePanels();
  initLeftPanelTabs();
  initRightPanelTabs();
  initHeatmapControls();
  initCollapsibleSections();
  initPanelDragDrop();
  initFloatingOverlays();
  initResizablePanels();
  initComparisonResize();
  guardModelViewerArBug();
  startLocalClock();
  startFpsCounter();
  void refreshTwinEventsTimeline();
  playStartupIntro();
}

function guardModelViewerArBug(): void {
  // Work around upstream @google/model-viewer v4 ARRenderer.onUpdateScene bug:
  // mutating viewer.orientation outside WebXR creates XRMenuPanel (leaking 3 svg+xml blobs)
  // and crashes on null presentedScene.add(...).
  for (const id of [
    "viewer-usd",
    "viewer-orig",
    "viewer-ntc",
    "viewer-hybrid-mesh",
  ]) {
    try {
      const v = document.getElementById(id) as any;
      const ar = v?.[$renderer]?.arRenderer;
      if (ar && !ar.__nequ3dGuarded && typeof ar.onUpdateScene === "function") {
        const orig = ar.onUpdateScene;
        ar.onUpdateScene = () => {
          if (!ar.isPresenting || !ar.presentedScene) return;
          orig();
        };
        ar.__nequ3dGuarded = true;
      }
    } catch {
      /* ignore */
    }
  }
}

function startLocalClock(): void {
  const timeEl = getEl<HTMLSpanElement>("sys-time");
  const updateClock = () => {
    if (document.hidden) return;
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    const str = `${hh}:${mm}:${ss}`;
    if (timeEl.textContent !== str) timeEl.textContent = str;
  };
  updateClock();
  window.setInterval(updateClock, 1000);
}

function playStartupIntro(): void {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const workspace = document.querySelector<HTMLElement>(".workspace");
  if (!workspace) return;

  workspace.classList.add("intro-blur");

  const overlay = document.createElement("div");
  overlay.id = "nequ3d-intro";
  overlay.className = "intro-overlay";
  overlay.innerHTML = `<div class="intro-wordmark">nequ<span>3D</span></div>`;
  document.body.appendChild(overlay);

  let dismissed = false;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    overlay.classList.add("reveal");
    workspace.classList.remove("intro-blur");
    window.setTimeout(() => overlay.remove(), 860);
  };

  overlay.addEventListener("click", dismiss, { once: true });
  window.setTimeout(dismiss, 1600);
}

const COLLAPSED_SECTIONS_KEY = "nequ3d.collapsedSections";

function initCollapsibleSections(): void {
  let saved = new Set<string>();
  try {
    const raw = localStorage.getItem(COLLAPSED_SECTIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      saved = new Set(parsed.map((x) => String(x)));
    }
  } catch {
    /* ignore */
  }

  const persist = () => {
    try {
      localStorage.setItem(
        COLLAPSED_SECTIONS_KEY,
        JSON.stringify(Array.from(saved)),
      );
    } catch {
      /* ignore */
    }
  };

  document
    .querySelectorAll<HTMLElement>(".panel-section:not(.dnd-stack), .dnd-block")
    .forEach((container) => {
      const directLabel = Array.from(container.children).find((c) =>
        c.classList.contains("section-label"),
      ) as HTMLElement | undefined;
      const headerRow = Array.from(container.children).find((c) =>
        c.classList.contains("section-header-row"),
      ) as HTMLElement | undefined;
      const labelEl =
        directLabel ||
        (headerRow?.querySelector(".section-label") as HTMLElement | null) ||
        null;
      if (!labelEl) return;

      const key =
        container.dataset.dndId ||
        labelEl.getAttribute("data-i18n") ||
        "";
      labelEl.classList.add("is-collapsible");
      labelEl.setAttribute("role", "button");
      labelEl.tabIndex = 0;

      if (key && saved.has(key)) {
        container.classList.add("section-collapsed");
      }

      const toggle = () => {
        const collapsed = container.classList.toggle("section-collapsed");
        if (key) {
          if (collapsed) saved.add(key);
          else saved.delete(key);
          persist();
        }
      };

      labelEl.addEventListener("click", (e) => {
        e.stopPropagation();
        toggle();
      });
      labelEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggle();
        }
      });
    });
}

function animateBlurValue(el: HTMLElement | null, nextText: string): void {
  if (!el) return;
  if (el.textContent === nextText) return;
  el.textContent = nextText;
  if (typeof el.animate !== "function") return;
  try {
    el.getAnimations().forEach((a) => a.cancel());
    el.animate(
      [
        { opacity: 0.35, filter: "blur(3.5px)", transform: "translateY(2px)" },
        { opacity: 1, filter: "blur(0px)", transform: "translateY(0)" },
      ],
      { duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  } catch {
    /* ignore */
  }
}

function triggerViewerBlurEnter(el: HTMLElement): void {
  el.classList.remove("viewer-blur-enter");
  void el.offsetWidth;
  el.classList.add("viewer-blur-enter");
}

function startFpsCounter() {
  const fpsEl = getEl("fps-counter");
  let lastLabel = "";
  function loop() {
    if (!document.hidden) {
      fpsFrames++;
      const now = performance.now();
      if (now - lastFpsTime >= 1000) {
        const nextLabel = `${Math.round((fpsFrames * 1000) / (now - lastFpsTime))} FPS`;
        if (fpsEl && nextLabel !== lastLabel) {
          fpsEl.textContent = nextLabel;
          lastLabel = nextLabel;
        }
        fpsFrames = 0;
        lastFpsTime = now;
      }
    } else {
      fpsFrames = 0;
      lastFpsTime = performance.now();
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

function syncSectionUI(): void {
  const on = isSectionEnabled();
  const axis = getSectionAxis();
  getEl<HTMLButtonElement>("btn-section-off").classList.toggle("active", !on);
  getEl("section-axis-row")
    .querySelectorAll<HTMLButtonElement>("[data-axis]")
    .forEach((chip) => {
      chip.classList.toggle("active", on && chip.dataset.axis === axis);
    });
  const rail = getEl<HTMLDivElement>("section-rail");
  const showRail = getToolMode() === "section" && on;
  rail.classList.toggle("visible", showRail);
  rail.setAttribute("aria-hidden", showRail ? "false" : "true");
}

function initViewerToolsUI(): void {
  const toolbar = getEl<HTMLDivElement>("viewport-toolbar");
  toolbar.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.tool as ToolMode;
      if (!mode) return;
      if (mode === "section" && getToolMode() === "section" && isSectionEnabled()) {
        setSectionEnabled(false);
        activateToolMode("orbit");
        syncSectionUI();
        return;
      }
      activateToolMode(mode);
    });
  });

  getEl<HTMLButtonElement>("btn-clear-measure").addEventListener("click", () => {
    // Clear temporary A->B measurements; when 2D Plan or Fit-out mode is active, also clear 2D fit-out sketches. 3D notes stay persistent.
    clearMeasurements();
    renderMeasureList([]);
    setMeasureHint(false);
    if (layout2DActive || getToolMode() === "fitout") {
      clearAllFitoutModules();
    }
  });

  const syncSectionSliders = (raw: string) => {
    const t = Number(raw) / 100;
    setSectionT(t);
    getEl<HTMLInputElement>("section-slider").value = raw;
    getEl<HTMLInputElement>("section-slider-panel").value = raw;
    animateBlurValue(getEl("section-val"), `${raw}%`);
    if (!isSectionEnabled()) {
      setSectionEnabled(true);
      activateToolMode("section");
    }
    syncSectionUI();
  };

  getEl<HTMLInputElement>("section-slider").addEventListener("input", (e) => {
    syncSectionSliders((e.target as HTMLInputElement).value);
  });
  getEl<HTMLInputElement>("section-slider-panel").addEventListener(
    "input",
    (e) => {
      syncSectionSliders((e.target as HTMLInputElement).value);
    },
  );

  getEl<HTMLButtonElement>("btn-section-off").addEventListener("click", () => {
    setSectionEnabled(false);
    if (getToolMode() === "section") {
      activateToolMode("orbit");
    }
    syncSectionUI();
  });

  getEl("section-axis-row")
    .querySelectorAll<HTMLButtonElement>("[data-axis]")
    .forEach((chip) => {
      chip.addEventListener("click", () => {
        const axis = chip.dataset.axis as SectionAxis;
        if (!axis) return;
        if (isSectionEnabled() && getSectionAxis() === axis) {
          setSectionEnabled(false);
          if (getToolMode() === "section") {
            activateToolMode("orbit");
          }
          syncSectionUI();
          return;
        }
        setSectionAxis(axis);
        setSectionEnabled(true);
        applySectionPlane();
        syncSectionUI();
      });
    });

  setMeasurementsListener((items) => {
    renderMeasureList(items);
    void refreshTwinBoQ();
  });
  setPinsListener((items) => {
    persistPinsForCurrentAsset(items);
    renderPinList(items);
    void refreshTwinBoQ();
  });
  setPinSurfaceClickListener((point) => openPinPopover(point));
  setPinInspectListener((note) => openPinInspector(note.id));
  setPendingListener((pending) => setMeasureHint(pending));
  setMeasureCompleteListener(() => {
    activateToolMode("orbit");
  });

  initPinInspectorModal();

  const pinPopover = getEl<HTMLDivElement>("pin-popover");
  const pinInput = getEl<HTMLInputElement>("pin-input");
  const pinDomainWarn = getEl<HTMLDivElement>("pin-domain-warn");
  pinInput.addEventListener("input", () => {
    pinDomainWarn.hidden = true;
  });
  const commitPin = () => {
    if (!pendingPinPoint) {
      pinPopover.hidden = true;
      return;
    }
    const text = pinInput.value.trim();
    if (!text) {
      pendingPinPoint = null;
      pinPopover.hidden = true;
      activateToolMode("orbit");
      return;
    }
    if (!isClientBuildingDomainText(text)) {
      pinDomainWarn.textContent = IntLayer.t.domainBlockedPin;
      pinDomainWarn.hidden = false;
      return;
    }
    pinDomainWarn.hidden = true;
    addPinNote(pendingPinPoint, text, pendingPinKind);
    pendingPinPoint = null;
    pinInput.value = "";
    pinPopover.hidden = true;
    activateToolMode("orbit");
  };
  const cancelPin = () => {
    pendingPinPoint = null;
    pinInput.value = "";
    pinDomainWarn.hidden = true;
    pinPopover.hidden = true;
  };
  getEl("pin-kind-row")
    .querySelectorAll<HTMLButtonElement>("[data-pin-kind]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.pinKind || "note";
        pendingPinKind = kind;
        getEl("pin-kind-row")
          .querySelectorAll<HTMLButtonElement>("[data-pin-kind]")
          .forEach((b) => b.classList.toggle("active", b === btn));
      });
    });
  getEl<HTMLButtonElement>("btn-pin-confirm").addEventListener("click", commitPin);
  getEl<HTMLButtonElement>("btn-pin-cancel").addEventListener("click", cancelPin);
  pinInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      commitPin();
    } else if (e.key === "Escape") {
      e.preventDefault();
      cancelPin();
    }
  });

  getEl<HTMLButtonElement>("btn-auto-pin").addEventListener("click", () => {
    void runAutoPinFromVision();
  });
  getEl<HTMLInputElement>("autopin-prompt").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void runAutoPinFromVision();
    }
  });
  getEl<HTMLButtonElement>("btn-refresh-models").addEventListener("click", () => {
    void refreshOllamaModelSelect();
  });
  void refreshOllamaModelSelect();

  const viewer = getEl("viewer-usd") as any;
  bindViewerTools(viewer);
  viewer.addEventListener("load", () => {
    reattachPinHotspots();
    updateDimsBadge(viewer);
    if (isSectionEnabled()) applySectionPlane();
    if (isHeatmapEnabled()) {
      // Wait a frame so materials/textures settle before vertex color paint.
      window.requestAnimationFrame(() => refreshDamageHeatmap());
    }
    const enriched = enrichZonesFromViewer(
      viewer,
      activeZonesState,
      resolveTelemetryUpAxis(currentTelemetryData),
    );
    if (enriched.length > 0) {
      activeZonesState = enriched;
      if (currentTelemetryData) {
        currentTelemetryData.zones = enriched;
        paintTelemetryPanels(currentTelemetryData);
        initTelemetryCharts(currentTelemetryData);
      }
      renderZonesList(activeZonesState);
    }
  });

  activateToolMode("orbit");
  syncSectionUI();
  renderMeasureList(getMeasurements());
}

let navHudVisible = false;
let navHudUserToggled = false;
const heldNavKeys = new Set<string>();
let navDriveRaf = 0;

function setNavHudVisible(visible: boolean): void {
  navHudVisible = visible;
  const hud = getEl<HTMLDivElement>("nav-hud");
  const btn = getEl<HTMLButtonElement>("btn-nav-hud");
  hud.hidden = !visible;
  btn.classList.toggle("active", visible);
}

function getActiveModelViewer(): any | null {
  if (activeMode === "mesh") return getEl("viewer-usd");
  if (activeMode === "quality") return getEl("viewer-orig");
  if (activeMode === "hybrid") return getEl("viewer-hybrid-mesh");
  return null;
}

function stepModelViewerNav(): void {
  if (heldNavKeys.size === 0) {
    navDriveRaf = 0;
    return;
  }
  navDriveRaf = requestAnimationFrame(stepModelViewerNav);
  if (activeMode === "splat") return;

  const viewer = getActiveModelViewer();
  if (!viewer || !viewer.src || !viewer.getCameraOrbit || !viewer.getCameraTarget) {
    return;
  }
  try {
    const orbit = viewer.getCameraOrbit();
    const target = viewer.getCameraTarget();
    let theta = Number(orbit.theta) || 0;
    let phi = Number(orbit.phi) || Math.PI / 2;
    let radius = Number(orbit.radius) || 5;
    let tx = Number(target.x) || 0;
    let ty = Number(target.y) || 0;
    let tz = Number(target.z) || 0;

    const rotStep = 0.028;
    const moveStep = Math.max(0.03, radius * 0.014);

    if (heldNavKeys.has("KeyQ")) theta -= rotStep;
    if (heldNavKeys.has("KeyE")) theta += rotStep;
    if (heldNavKeys.has("KeyR")) phi = clamp(phi - rotStep, 0.08, Math.PI - 0.08);
    if (heldNavKeys.has("KeyF")) phi = clamp(phi + rotStep, 0.08, Math.PI - 0.08);

    // Camera horizontal forward & right vectors in Three.js Y-up
    const fwdX = -Math.sin(theta);
    const fwdZ = -Math.cos(theta);
    const rightX = Math.cos(theta);
    const rightZ = -Math.sin(theta);

    if (heldNavKeys.has("KeyW")) {
      tx += fwdX * moveStep;
      tz += fwdZ * moveStep;
    }
    if (heldNavKeys.has("KeyS")) {
      tx -= fwdX * moveStep;
      tz -= fwdZ * moveStep;
    }
    if (heldNavKeys.has("KeyD")) {
      tx += rightX * moveStep;
      tz += rightZ * moveStep;
    }
    if (heldNavKeys.has("KeyA")) {
      tx -= rightX * moveStep;
      tz -= rightZ * moveStep;
    }

    viewer.cameraOrbit = `${theta}rad ${phi}rad ${radius}m`;
    viewer.cameraTarget = `${tx}m ${ty}m ${tz}m`;
  } catch {
    /* ignore before model ready */
  }
}

function normalizeNavKeyCode(code: string): string | null {
  switch (code) {
    case "KeyW":
    case "ArrowUp":
      return "KeyW";
    case "KeyS":
    case "ArrowDown":
      return "KeyS";
    case "KeyA":
    case "ArrowLeft":
      return "KeyA";
    case "KeyD":
    case "ArrowRight":
      return "KeyD";
    case "KeyQ":
    case "KeyE":
    case "KeyR":
    case "KeyF":
      return code;
    default:
      return null;
  }
}

function initNavHud(): void {
  const hud = getEl<HTMLDivElement>("nav-hud");
  const toggleBtn = getEl<HTMLButtonElement>("btn-nav-hud");
  const resetBtn = getEl<HTMLButtonElement>("btn-nav-reset");

  toggleBtn.addEventListener("click", () => {
    navHudUserToggled = true;
    setNavHudVisible(!navHudVisible);
  });

  resetBtn.addEventListener("click", () => {
    topViewActive = false;
    getEl<HTMLButtonElement>("btn-top-view").classList.remove("active");
    if (activeMode === "splat") {
      resetSplatCamera();
      return;
    }
    const viewer = getActiveModelViewer();
    if (viewer) {
      viewer.cameraOrbit = "auto auto auto";
      viewer.cameraTarget = "auto auto auto";
      viewer.fieldOfView = "auto";
    }
  });

  const setKeyVisual = (code: string, active: boolean) => {
    const el = hud.querySelector<HTMLButtonElement>(`[data-nav-key="${code}"]`);
    if (el) el.classList.toggle("active", active);
  };

  const pressKey = (code: string, fromPointer: boolean) => {
    if (!heldNavKeys.has(code)) {
      heldNavKeys.add(code);
      setKeyVisual(code, true);
      if (fromPointer && activeMode === "splat") {
        window.dispatchEvent(new KeyboardEvent("keydown", { code }));
      }
      if (!navDriveRaf) {
        navDriveRaf = requestAnimationFrame(stepModelViewerNav);
      }
    }
  };

  const releaseKey = (code: string, fromPointer: boolean) => {
    if (heldNavKeys.delete(code)) {
      setKeyVisual(code, false);
      if (fromPointer && activeMode === "splat") {
        window.dispatchEvent(new KeyboardEvent("keyup", { code }));
      }
    }
  };

  hud.querySelectorAll<HTMLButtonElement>("[data-nav-key]").forEach((btn) => {
    const code = btn.dataset.navKey;
    if (!code) return;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      btn.setPointerCapture(e.pointerId);
      pressKey(code, true);
    });
    const end = (e: PointerEvent) => {
      releaseKey(code, true);
      try {
        btn.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    btn.addEventListener("pointerup", end);
    btn.addEventListener("pointercancel", end);
    btn.addEventListener("lostpointercapture", () => releaseKey(code, true));
  });

  window.addEventListener("keydown", (e) => {
    const tag = (document.activeElement?.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const code = normalizeNavKeyCode(e.code);
    if (!code) return;
    pressKey(code, false);
  });

  window.addEventListener("keyup", (e) => {
    const code = normalizeNavKeyCode(e.code);
    if (!code) return;
    releaseKey(code, false);
  });

  window.addEventListener("blur", () => {
    Array.from(heldNavKeys).forEach((code) => releaseKey(code, true));
  });
}

let pendingPinPoint: MeasurePoint | null = null;
let pendingPinKind = "note";
let topViewActive = false;
let layout2DActive = false;
let fitoutModules: FitoutModule[] = [];
let fitoutDraftRect: { x1: number; z1: number; x2: number; z2: number } | null = null;

function getFitoutStorageKey(assetPath = currentAbsolutePath): string | null {
  const clean = assetPath.trim().toLowerCase().replace(/\\/g, "/");
  return clean ? `nequ3d.fitouts.${clean}` : null;
}

function persistFitoutsForCurrentAsset(): void {
  const key = getFitoutStorageKey();
  if (!key) return;
  try {
    if (!fitoutModules.length) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(fitoutModules));
    }
  } catch {
    /* ignore storage errors */
  }
}

function restoreFitoutsForCurrentAsset(): void {
  const key = getFitoutStorageKey();
  if (!key) {
    fitoutModules = [];
    renderFitoutList();
    return;
  }
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    fitoutModules = Array.isArray(parsed) ? (parsed as FitoutModule[]) : [];
  } catch {
    fitoutModules = [];
  }
  renderFitoutList();
}

function removeFitoutModule(id: string): void {
  if (!id) return;
  fitoutModules = fitoutModules.filter((m) => m.id !== id);
  persistFitoutsForCurrentAsset();
  renderFitoutList();
  if (currentRenovationPlan) {
    currentRenovationPlan.fitouts = fitoutModules.slice();
    renderRenovationPlan(currentRenovationPlan);
  }
  refreshLayout2DOverlay();
}

function clearAllFitoutModules(): void {
  if (!fitoutModules.length) return;
  fitoutModules = [];
  fitoutDraftRect = null;
  persistFitoutsForCurrentAsset();
  renderFitoutList();
  if (currentRenovationPlan) {
    currentRenovationPlan.fitouts = [];
    renderRenovationPlan(currentRenovationPlan);
  }
  refreshLayout2DOverlay();
}

function renderFitoutList(): void {
  const list = document.getElementById("fitout-list") as HTMLDivElement | null;
  if (!list) return;
  if (!fitoutModules.length) {
    list.innerHTML = "";
    list.hidden = true;
    return;
  }
  list.hidden = false;
  const delTitle =
    IntLayer.currentLang === "pl" ? "Usuń moduł zabudowy" : "Delete fit-out module";
  const rowsHtml = fitoutModules
    .map((f) => {
      const clrTxt =
        f.clearance === "tight"
          ? IntLayer.t.fitoutClearanceTight
          : IntLayer.t.fitoutClearanceOk;
      const clrColor =
        f.clearance === "tight" ? "var(--accent-warm)" : "var(--accent-teal)";
      return `
        <div class="measure-row clickable" data-fitout-focus="${escapeHtml(f.id)}" style="justify-content:space-between;gap:8px;">
          <div style="min-width:0;display:flex;flex-direction:column;gap:2px;">
            <span class="measure-text" style="font-weight:600;" title="${escapeHtml(f.label)}">${escapeHtml(f.label)}</span>
            <span style="font-family:var(--font-mono);font-size:0.67rem;color:${clrColor};">${f.width_m.toFixed(2)}×${f.depth_m.toFixed(2)} m · ${escapeHtml(clrTxt)}</span>
          </div>
          <button type="button" class="measure-del-btn" data-fitout-item-del="${escapeHtml(f.id)}" title="${delTitle}" aria-label="${delTitle}">&times;</button>
        </div>`;
    })
    .join("");

  list.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px;padding-top:6px;border-top:1px dashed var(--border-color);">
      <span class="telemetry-label" style="font-size:0.66rem;">${escapeHtml(IntLayer.t.fitoutSectionTitle)} (${fitoutModules.length})</span>
      <button type="button" id="btn-fitout-clear-all" class="technical-button" style="padding:2px 7px;font-size:0.65rem;">${escapeHtml(IntLayer.t.fitoutClearBtn)}</button>
    </div>
    ${rowsHtml}`;

  list.querySelector("#btn-fitout-clear-all")?.addEventListener("click", (e) => {
    e.stopPropagation();
    clearAllFitoutModules();
  });
  list.querySelectorAll<HTMLElement>("[data-fitout-focus]").forEach((row) => {
    row.addEventListener("click", () => {
      void setLayout2DActive(true);
    });
  });
  list.querySelectorAll<HTMLButtonElement>("[data-fitout-item-del]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.dataset.fitoutItemDel;
      if (id) removeFitoutModule(id);
    });
  });
}

function refreshLayout2DOverlay(): void {
  const svg = document.getElementById("layout-2d-overlay") as SVGSVGElement | null;
  const btn = document.getElementById("btn-layout-2d");
  if (!svg) return;
  const visible = layout2DActive && activeMode === "mesh";
  svg.toggleAttribute("hidden", !visible);
  svg.classList.toggle("drawing", visible && getToolMode() === "fitout");
  btn?.classList.toggle("active", visible);
  if (!visible) return;
  const viewer = document.getElementById("viewer-usd");
  const deleteTitle =
    IntLayer.currentLang === "pl" ? "Usuń moduł zabudowy" : "Delete fit-out module";
  renderLayout2DOverlay(
    svg,
    viewer,
    fitoutModules,
    fitoutDraftRect,
    {
      ok: IntLayer.t.fitoutClearanceOk,
      tight: IntLayer.t.fitoutClearanceTight,
      draftLabel: IntLayer.t.fitoutDefaultLabel,
      deleteTitle,
    },
    (id) => removeFitoutModule(id),
  );
}

async function setLayout2DActive(next: boolean): Promise<void> {
  if (next) {
    if (activeMode !== "mesh") {
      await switchTab("mesh");
    }
    if (!topViewActive) {
      toggleTopView();
    }
  }
  layout2DActive = next;
  if (!next && getToolMode() === "fitout") {
    activateToolMode("orbit");
  }
  refreshLayout2DOverlay();
  window.setTimeout(refreshLayout2DOverlay, 140);
  window.setTimeout(refreshLayout2DOverlay, 380);
}

function openPinPopover(point: MeasurePoint): void {
  pendingPinPoint = point;
  pendingPinKind = "note";
  const popover = getEl<HTMLDivElement>("pin-popover");
  const input = getEl<HTMLInputElement>("pin-input");
  getEl("pin-kind-row")
    .querySelectorAll<HTMLButtonElement>("[data-pin-kind]")
    .forEach((b) =>
      b.classList.toggle("active", b.dataset.pinKind === "note"),
    );
  popover.hidden = false;
  input.value = "";
  window.setTimeout(() => input.focus(), 10);
}

function getPinStorageKey(assetPath = currentAbsolutePath): string | null {
  const clean = assetPath.trim().toLowerCase().replace(/\\/g, "/");
  return clean ? `nequ3d.pins.${clean}` : null;
}

function persistPinsForCurrentAsset(items: PinNote[]): void {
  const key = getPinStorageKey();
  if (!key) return;
  try {
    if (items.length === 0) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(items));
    }
  } catch {
    /* ignore storage quota errors */
  }
}

function restorePinsForCurrentAsset(): void {
  const key = getPinStorageKey();
  if (!key) {
    clearPinNotes();
    return;
  }
  try {
    const raw = localStorage.getItem(key);
    if (!raw) {
      clearPinNotes();
      return;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      loadPinNotes(parsed as PinNote[]);
      return;
    }
  } catch {
    /* ignore malformed cache */
  }
  clearPinNotes();
}

const CLIENT_OFF_TOPIC_WORDS = [
  "przepis na", "pierog", "obiad", "ciasto", "pizza", "burger", "sushi", "banan", "banana",
  "wiersz", "poem", "haiku", "żart", "dowcip", "joke", "horoskop", "horoscope",
  "bitcoin", "ethereum", "krypto", "crypto", "forex", "fortnite", "minecraft", "valorant",
  "fizzbuzz", "leetcode", "bubble sort", "chomik", "selfie",
];

const CLIENT_BUILDING_WORDS = [
  "ścian", "scian", "podłog", "podlog", "sufit", "dach", "okn", "drzwi", "balkon", "taras",
  "łazien", "lazien", "kuchn", "pokój", "pokoj", "salon", "szaf", "zabudow", "mebl", "łóżk",
  "kanap", "sofa", "biurk", "stół", "blat", "krzes", "lustr", "lamp", "oświetl", "gniazd",
  "prąd", "rur", "zlew", "umywalk", "toalet", "wc", "prysznic", "płytk", "panel", "parkiet",
  "malow", "tynk", "gładź", "pęk", "wilgo", "pleś", "uszkodz", "usterk", "remont", "napraw",
  "wymian", "montaż", "demontaż", "izolac", "grzejnik", "elewac",
  "wall", "floor", "ceiling", "roof", "window", "door", "balcon", "bath", "kitchen", "room",
  "wardrobe", "cabinet", "shelf", "bed", "desk", "table", "chair", "mirror", "lamp", "light",
  "pipe", "sink", "toilet", "shower", "tile", "paint", "plaster", "crack", "moist", "mold",
  "leak", "damage", "defect", "renovat", "repair", "replace", "install", "fitout", "fit-out",
];

const CLIENT_NOISE_EXACT = new Set([
  "hmmm", "hmm", "hm", "uhh", "idk", "xd", "xdd", "lol", "wtf", "test", "asdf", "qwerty", "blabla",
]);

function isClientBuildingDomainText(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const letterChars: string[] = [];
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch.toLowerCase() !== ch.toUpperCase()) {
      letterChars.push(ch.toLowerCase());
    }
  }
  const letters = letterChars.join("");
  if (letters.length < 2) return false;
  if (CLIENT_NOISE_EXACT.has(letters)) return false;
  if (new Set(letterChars).size === 1) return false;
  const low = trimmed.toLowerCase();
  if (CLIENT_BUILDING_WORDS.some((w) => low.includes(w))) return true;
  if (CLIENT_OFF_TOPIC_WORDS.some((w) => low.includes(w))) return false;
  return true;
}

let activeInspectedPinId: number | null = null;

function openPinInspector(pinId: number): void {
  const note = getPinNotes().find((p) => p.id === pinId);
  if (!note) return;
  activeInspectedPinId = note.id;

  const modal = getEl<HTMLDivElement>("pin-inspector-modal");
  getEl("pin-insp-badge").textContent = `P${note.id}`;
  getEl("pin-insp-coords").textContent = `(${note.position.x.toFixed(2)}, ${note.position.y.toFixed(2)}, ${note.position.z.toFixed(2)} m)`;
  getEl<HTMLInputElement>("pin-insp-title").value = note.text;
  getEl<HTMLSelectElement>("pin-insp-kind").value = String(note.kind || "note").toLowerCase();
  getEl<HTMLSelectElement>("pin-insp-priority").value = note.priority || "";
  getEl<HTMLSelectElement>("pin-insp-status").value = note.status || "todo";
  getEl<HTMLInputElement>("pin-insp-cost").value = note.costPln && note.costPln > 0 ? String(note.costPln) : "";
  getEl<HTMLTextAreaElement>("pin-insp-details").value = note.details || "";

  const warn = getEl<HTMLDivElement>("pin-insp-domain-warn");
  warn.hidden = isClientBuildingDomainText(`${note.text} ${note.details || ""}`);
  modal.hidden = false;
  window.setTimeout(() => getEl<HTMLInputElement>("pin-insp-title").focus(), 20);
}

function closePinInspector(): void {
  activeInspectedPinId = null;
  const modal = document.getElementById("pin-inspector-modal") as HTMLDivElement | null;
  if (modal) modal.hidden = true;
}

function initPinInspectorModal(): void {
  const modal = getEl<HTMLDivElement>("pin-inspector-modal");
  const titleInput = getEl<HTMLInputElement>("pin-insp-title");
  const detailsInput = getEl<HTMLTextAreaElement>("pin-insp-details");
  const warn = getEl<HTMLDivElement>("pin-insp-domain-warn");

  const syncDomainWarn = () => {
    const combined = `${titleInput.value} ${detailsInput.value}`.trim();
    warn.hidden = !combined || isClientBuildingDomainText(combined);
  };
  titleInput.addEventListener("input", syncDomainWarn);
  detailsInput.addEventListener("input", syncDomainWarn);

  getEl<HTMLButtonElement>("btn-pin-insp-close").addEventListener("click", closePinInspector);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) closePinInspector();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) {
      closePinInspector();
    }
  });

  getEl<HTMLButtonElement>("btn-pin-insp-focus").addEventListener("click", () => {
    if (activeInspectedPinId === null) return;
    const id = activeInspectedPinId;
    if (activeMode !== "mesh") {
      void switchTab("mesh").then(() => focusPinNote(id));
    } else {
      focusPinNote(id);
    }
  });

  getEl<HTMLButtonElement>("btn-pin-insp-delete").addEventListener("click", () => {
    if (activeInspectedPinId === null) return;
    const id = activeInspectedPinId;
    closePinInspector();
    removePinNote(id);
  });

  getEl<HTMLButtonElement>("btn-pin-insp-save").addEventListener("click", () => {
    if (activeInspectedPinId === null) return;
    const title = titleInput.value.trim();
    if (!title || !isClientBuildingDomainText(`${title} ${detailsInput.value}`)) {
      warn.textContent = IntLayer.t.domainBlockedPin;
      warn.hidden = false;
      return;
    }
    const kind = getEl<HTMLSelectElement>("pin-insp-kind").value || "note";
    const prioRaw = getEl<HTMLSelectElement>("pin-insp-priority").value;
    const priority: PinPriority | undefined =
      prioRaw === "P1" || prioRaw === "P2" || prioRaw === "P3" ? prioRaw : undefined;
    const statusRaw = getEl<HTMLSelectElement>("pin-insp-status").value;
    const status: PinStatus =
      statusRaw === "in_progress" || statusRaw === "done" ? statusRaw : "todo";
    const costNum = Number(getEl<HTMLInputElement>("pin-insp-cost").value);
    const details = detailsInput.value.trim();

    updatePinNote(activeInspectedPinId, {
      text: title,
      kind,
      priority,
      status,
      costPln: Number.isFinite(costNum) && costNum > 0 ? costNum : undefined,
      details: details || undefined,
    });
    refreshLayout2DOverlay();
    closePinInspector();
  });
}

function pinStatusLabel(status?: PinStatus): string {
  if (status === "done") return IntLayer.t.pinStatusDone;
  if (status === "in_progress") return IntLayer.t.pinStatusProg;
  return "";
}

function pinKindLabel(kind: string): string {
  const k = String(kind || "note").toLowerCase();
  if (k === "repair") return IntLayer.t.pinKindRepair;
  if (k === "replace") return IntLayer.t.pinKindReplace;
  return IntLayer.t.pinKindNote;
}

function formatPinTime(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function latestAnnotationSaveTime(): string {
  for (const ev of twinCloudEvents) {
    const t = String(ev?.type || "").toLowerCase();
    if (t.includes("annotations.saved") && typeof ev.time === "string") {
      return formatPinTime(ev.time);
    }
  }
  return "";
}

let lastPinRenderAsset = "";
let lastPinRenderCount = 0;

function renderPinList(items: PinNote[]): void {
  const list = getEl<HTMLDivElement>("pin-list");
  const assetKey = currentAbsolutePath || "__none__";
  const assetChanged = assetKey !== lastPinRenderAsset;
  const prevCount = assetChanged ? 0 : lastPinRenderCount;
  const prevScrollTop = assetChanged ? 0 : list.scrollTop;

  lastPinRenderAsset = assetKey;
  lastPinRenderCount = items.length;

  if (!items.length) {
    list.innerHTML = `<div class="measure-hint" data-i18n="pinsEmpty">${IntLayer.t.pinsEmpty}</div>`;
    list.scrollTop = 0;
    return;
  }
  const delTitle = IntLayer.currentLang === "pl" ? "Usuń notatkę" : "Delete note";
  const savedAt = latestAnnotationSaveTime();
  const evidenceLabel = savedAt
    ? `${IntLayer.t.pinEvidenceSaved} ${savedAt}`
    : IntLayer.t.pinEvidenceLocal;

  const rows = items
    .map((p) => {
      const kind = String(p.kind || "note").toLowerCase();
      const created = formatPinTime(p.createdAt);
      const statusTxt = pinStatusLabel(p.status);
      const prioHtml = p.priority
        ? `<span class="prio-badge ${p.priority.toLowerCase()}" style="margin-right:0;">${escapeHtml(p.priority)}</span>`
        : "";
      const statusHtml = statusTxt
        ? `<span class="pin-kind-chip" style="${p.status === "done" ? "border-color:rgba(20,184,166,0.5);color:var(--accent-teal);" : ""}">${escapeHtml(statusTxt)}</span>`
        : "";
      const costHtml =
        p.costPln && p.costPln > 0
          ? `<span style="color:var(--accent-teal);font-weight:700;">${Math.round(p.costPln)} PLN</span>`
          : "";
      const detailsHtml = p.details
        ? `<div style="font-size:0.71rem;color:var(--text-muted);line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(p.details)}">${escapeHtml(p.details)}</div>`
        : "";
      return `
      <div class="measure-row pin-row clickable" data-pin-inspect="${p.id}">
        <div class="pin-row-head">
          <span style="color:var(--accent-warm);font-weight:700;flex-shrink:0;">P${p.id}</span>
          <span class="measure-text" title="${escapeHtml(p.text)}">${p.status === "done" ? "✓ " : ""}${escapeHtml(p.text)}</span>
          <button type="button" class="measure-del-btn" data-pin-del="${p.id}" title="${delTitle}" aria-label="${delTitle}">&times;</button>
        </div>
        ${detailsHtml}
        <div class="pin-meta">
          ${prioHtml}
          <span class="pin-kind-chip ${escapeHtml(kind)}">${escapeHtml(pinKindLabel(kind))}</span>
          ${statusHtml}
          ${costHtml}
          ${created ? `<span>${escapeHtml(created)}</span>` : ""}
          <span title="${escapeHtml(evidenceLabel)}">${escapeHtml(evidenceLabel)}</span>
        </div>
      </div>`;
    })
    .join("");

  list.innerHTML = rows;

  list.querySelectorAll<HTMLButtonElement>("[data-pin-del]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const id = Number(btn.dataset.pinDel);
      if (Number.isFinite(id)) removePinNote(id);
    });
  });
  list.querySelectorAll<HTMLDivElement>("[data-pin-inspect]").forEach((row) => {
    row.addEventListener("click", () => {
      const id = Number(row.dataset.pinInspect);
      if (!Number.isFinite(id)) return;
      focusPinNote(id);
      openPinInspector(id);
    });
  });

  if (assetChanged) {
    list.scrollTop = 0;
  } else if (items.length > prevCount) {
    list.scrollTop = list.scrollHeight;
  } else {
    list.scrollTop = prevScrollTop;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toggleTopView(): void {
  const btn = getEl<HTMLButtonElement>("btn-top-view");
  if (activeMode === "splat") {
    topViewActive = !topViewActive;
    btn.classList.toggle("active", topViewActive);
    setSplatTopView(topViewActive);
    return;
  }
  const viewer = getActiveModelViewer();
  if (!viewer) {
    topViewActive = false;
    btn.classList.remove("active");
    return;
  }
  topViewActive = !topViewActive;
  btn.classList.toggle("active", topViewActive);
  if (topViewActive) {
    viewer.cameraOrbit = "0deg 0.5deg auto";
    viewer.fieldOfView = "14deg";
  } else {
    viewer.cameraOrbit = "auto auto auto";
    viewer.fieldOfView = "auto";
    if (layout2DActive) {
      layout2DActive = false;
    }
  }
  window.setTimeout(refreshLayout2DOverlay, 120);
}

function activateToolMode(mode: ToolMode): void {
  setToolMode(mode);
  if (mode === "section") setSectionEnabled(true);
  if (mode === "fitout") {
    void setLayout2DActive(true);
  }
  if (mode !== "pin") {
    pendingPinPoint = null;
    getEl<HTMLDivElement>("pin-popover").hidden = true;
  }

  document.querySelectorAll<HTMLButtonElement>("[data-tool]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tool === mode);
  });

  const hint = getEl<HTMLParagraphElement>("measure-hint");
  if (mode === "pin") {
    hint.hidden = false;
    hint.classList.remove("pending");
    hint.textContent = IntLayer.t.pinHint;
  } else if (mode === "fitout") {
    hint.hidden = false;
    hint.classList.remove("pending");
    hint.textContent = IntLayer.t.fitoutHint;
  } else if (mode === "measure") {
    hint.hidden = false;
    setMeasureHint(false);
  } else {
    hint.hidden = true;
  }

  if (mode === "section") {
    const pct = Math.round(getSectionT() * 100);
    getEl<HTMLInputElement>("section-slider").value = String(pct);
    getEl<HTMLInputElement>("section-slider-panel").value = String(pct);
    getEl("section-val").textContent = `${pct}%`;
    applySectionPlane();
  }
  syncSectionUI();
  refreshLayout2DOverlay();
}

function setMeasureHint(pending: boolean): void {
  const hint = getEl<HTMLParagraphElement>("measure-hint");
  hint.classList.toggle("pending", pending);
  hint.setAttribute(
    "data-i18n",
    pending ? "measurePending" : "measureHint",
  );
  hint.textContent = pending
    ? IntLayer.t.measurePending
    : IntLayer.t.measureHint;
}

function renderMeasureList(items: Measurement[]): void {
  const list = getEl<HTMLDivElement>("measure-list");
  if (!items.length) {
    list.innerHTML = `<div class="measure-hint" data-i18n="measureEmpty">${IntLayer.t.measureEmpty}</div>`;
    return;
  }
  const labelCount =
    IntLayer.currentLang === "pl"
      ? `Pomiary (${items.length})`
      : `Measurements (${items.length})`;
  const delTitle =
    IntLayer.currentLang === "pl" ? "Usuń pomiar" : "Delete measurement";

  list.innerHTML =
    `<div class="measure-summary-bar"><span>${labelCount}</span></div>` +
    items
      .map(
        (m, i) => `
        <div class="measure-row clickable" data-measure-focus="${m.id}">
          <span>#${i + 1}</span>
          <div class="measure-row-actions">
            <strong>${formatDistance(m.distance)}</strong>
            <button type="button" class="measure-del-btn" data-measure-del="${m.id}" title="${delTitle}" aria-label="${delTitle}">&times;</button>
          </div>
        </div>`,
      )
      .join("");

  list.querySelectorAll<HTMLElement>("[data-measure-focus]").forEach((row) => {
    row.addEventListener("click", () => {
      const id = Number(row.dataset.measureFocus);
      if (Number.isFinite(id)) focusMeasurement(id);
    });
  });

  list
    .querySelectorAll<HTMLButtonElement>("[data-measure-del]")
    .forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const id = Number(btn.dataset.measureDel);
        if (Number.isFinite(id)) removeMeasurement(id);
      });
    });

  list.scrollTop = list.scrollHeight;
}

function updateDimsBadge(viewer: any): void {
  const badge = getEl<HTMLDivElement>("dims-badge");
  const extents = readModelExtents(viewer);
  if (!extents) {
    badge.hidden = true;
    return;
  }
  const { size } = extents;
  badge.hidden = false;
  const fmtCompact = (m: number) =>
    Math.abs(m) >= 1 ? `${m.toFixed(1)}` : `${Math.round(m * 1000)}mm`;
  animateBlurValue(
    badge,
    `${fmtCompact(size.x)} × ${fmtCompact(size.y)} × ${fmtCompact(size.z)} m`,
  );
}

function updateViewerOrientations(): void {
  guardModelViewerArBug();
  const orientation = `${rotX}deg ${rotY}deg ${rotZ}deg`;
  const viewers = ["viewer-usd", "viewer-orig", "viewer-ntc", "viewer-hybrid-mesh"];
  viewers.forEach((id) => {
    const v = getEl<any>(id);
    if (v && v.orientation !== orientation) v.orientation = orientation;
  });
  autoSplatCache = null;
  // Orientation can drop / desync annotation overlays — reattach after the transform settles.
  window.requestAnimationFrame(() => {
    reattachPinHotspots();
    if (isSectionEnabled()) applySectionPlane();
    if (isHeatmapEnabled()) refreshDamageHeatmap();
    const mesh = getEl<any>("viewer-usd");
    if (mesh) updateDimsBadge(mesh);
  });
}

function attachEventListeners(): void {
  const selectBtn = getEl<HTMLButtonElement>("select-btn");
  const analyzeBtn = getEl<HTMLButtonElement>("analyze-btn");

  const bindSplitDivider = (
    dividerId: string,
    containerId: string,
    onSplit: (split: number) => void,
  ): void => {
    const divider = getEl<HTMLDivElement>(dividerId);
    const container = getEl<HTMLDivElement>(containerId);
    let dragging = false;

    divider.addEventListener("pointerdown", (e) => {
      dragging = true;
      divider.setPointerCapture(e.pointerId);
      e.preventDefault();
    });

    divider.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const rect = container.getBoundingClientRect();
      if (!rect.width) return;
      const split = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
      onSplit(split);
    });

    divider.addEventListener("pointerup", (e) => {
      dragging = false;
      divider.releasePointerCapture(e.pointerId);
    });
  };

  bindSplitDivider("comp-divider", "comparison-layer", (split) => {
    comparisonState.split = split;
    syncComparisonLayout();
  });

  bindSplitDivider("hybrid-divider", "viewer-hybrid", (split) => {
    comparisonState.hybridSplit = split;
    syncHybridLayout();
  });

  getEl<HTMLButtonElement>("tab-mesh").addEventListener("click", () =>
    switchTab("mesh"),
  );
  getEl<HTMLButtonElement>("tab-quality").addEventListener("click", () =>
    switchTab("quality"),
  );
  getEl<HTMLButtonElement>("tab-splat").addEventListener("click", () =>
    switchTab("splat"),
  );
  getEl<HTMLButtonElement>("tab-hybrid").addEventListener("click", () =>
    switchTab("hybrid"),
  );
  getEl<HTMLButtonElement>("btn-save-twin").addEventListener("click", () => {
    void saveTwinAnnotations();
  });
  if (BOQ_UI_ENABLED) {
    getEl<HTMLButtonElement>("btn-export-boq").addEventListener("click", () => {
      void exportTwinBoQReport();
    });
    getEl<HTMLInputElement>("boq-repair-rate").addEventListener("change", () => {
      void refreshTwinBoQ();
    });
    getEl<HTMLInputElement>("boq-replace-rate").addEventListener("change", () => {
      void refreshTwinBoQ();
    });
    getEl<HTMLSelectElement>("boq-basis").addEventListener("change", () => {
      void refreshTwinBoQ();
    });
    getEl<HTMLButtonElement>("btn-boq-hud").addEventListener("click", () => {
      setBoqHudVisible(!boqHudVisible);
    });
    getEl<HTMLButtonElement>("btn-boq-hud-inline").addEventListener(
      "click",
      () => {
        setBoqHudVisible(!boqHudVisible);
      },
    );
    getEl<HTMLButtonElement>("btn-boq-hud-close").addEventListener(
      "click",
      () => {
        setBoqHudVisible(false);
      },
    );
  }
  if (LOCATE_UI_ENABLED) {
    getEl<HTMLButtonElement>("btn-locate").addEventListener("click", () => {
      void runLocateFromViewer();
    });
  }
  getEl<HTMLButtonElement>("btn-export-pack").addEventListener("click", () => {
    void exportEvidencePack();
  });
  getEl<HTMLButtonElement>("btn-agent").addEventListener("click", () => {
    void runRenovationAgent();
  });
  getEl<HTMLButtonElement>("btn-generate-plan").addEventListener("click", () => {
    void generateRenovationPlan();
  });
  getEl<HTMLButtonElement>("btn-export-plan").addEventListener("click", () => {
    void exportRenovationBrief();
  });
  Events.On("agentStep", (event: any) => {
    appendAgentStep(unwrapWailsPayload(event));
  });
  Events.On("twinCloudEvent", (event: any) => {
    const raw = unwrapWailsPayload(event);
    const parsed = typeof raw === "string" ? safeJsonParse<any>(raw) : raw;
    if (parsed && parsed.id) {
      twinCloudEvents = [
        parsed,
        ...twinCloudEvents.filter((x) => x.id !== parsed.id),
      ].slice(0, 40);
      renderCloudEventsTimeline();
    }
  });
  Events.On("llmFaithfulness", (event: any) => {
    const raw = unwrapWailsPayload(event);
    const parsed = typeof raw === "string" ? safeJsonParse<any>(raw) : raw;
    if (parsed && typeof parsed.score_pct === "number") {
      currentFaithfulness = parsed;
      renderFaithfulnessCard(parsed);
    }
  });

  getEl<HTMLDivElement>("vram-telemetry-item").addEventListener("click", () => {
    setVramHudVisible(!vramHudVisible);
  });
  getEl<HTMLButtonElement>("btn-vram-hud-close").addEventListener("click", () => {
    setVramHudVisible(false);
  });
  getEl<HTMLButtonElement>("btn-vram-evict").addEventListener("click", () => {
    void triggerManualVramEvict();
  });

  getEl<HTMLButtonElement>("btn-rot-x").addEventListener("click", () => {
    rotateDiagnostics90("x");
    rotX = (rotX + 90) % 360;
    updateViewerOrientations();
  });
  getEl<HTMLButtonElement>("btn-rot-y").addEventListener("click", () => {
    rotateDiagnostics90("y");
    rotY = (rotY + 90) % 360;
    updateViewerOrientations();
  });
  getEl<HTMLButtonElement>("btn-rot-z").addEventListener("click", () => {
    rotateDiagnostics90("z");
    rotZ = (rotZ + 90) % 360;
    updateViewerOrientations();
  });
  getEl<HTMLButtonElement>("btn-top-view").addEventListener("click", () => {
    toggleTopView();
  });
  getEl<HTMLButtonElement>("btn-layout-2d").addEventListener("click", () => {
    void setLayout2DActive(!layout2DActive);
  });

  const layoutSvg = getEl<HTMLElement>("layout-2d-overlay") as unknown as SVGSVGElement;
  bindFitoutDrawGesture(
    layoutSvg,
    () => document.getElementById("viewer-usd"),
    () => layout2DActive && activeMode === "mesh" && getToolMode() === "fitout",
    (draft) => {
      fitoutDraftRect = draft;
      refreshLayout2DOverlay();
    },
    (rect) => {
      const noteGoal = (document.getElementById("plan-notes") as HTMLInputElement | null)?.value.trim() || "";
      const userIdx = fitoutModules.filter((m) => m.source === "user").length + 1;
      const label = noteGoal
        ? noteGoal.slice(0, 22)
        : `${IntLayer.t.fitoutDefaultLabel} #${userIdx}`;
      fitoutModules.push({
        id: `user-fit-${Date.now()}`,
        label,
        width_m: rect.widthM,
        depth_m: rect.depthM,
        center_x: rect.centerX,
        center_z: rect.centerZ,
        clearance: "ok",
        source: "user",
      });
      persistFitoutsForCurrentAsset();
      renderFitoutList();
      if (currentRenovationPlan) {
        currentRenovationPlan.fitouts = fitoutModules.slice();
        renderRenovationPlan(currentRenovationPlan);
      }
      activateToolMode("orbit");
      refreshLayout2DOverlay();
    },
  );

  getEl("viewer-usd").addEventListener("camera-change", () => {
    if (layout2DActive && activeMode === "mesh") {
      refreshLayout2DOverlay();
    }
  });
  window.addEventListener("resize", () => {
    if (layout2DActive) refreshLayout2DOverlay();
  });


  getEl<HTMLInputElement>("bpp-slider").addEventListener("input", (event) => {
    currentBpp = (event.target as HTMLInputElement).value;
    updateBppLabel();
  });

  getEl<HTMLInputElement>("steps-slider").addEventListener("input", (event) => {
    currentSteps = (event.target as HTMLInputElement).value;
    updateBppLabel();
  });

  getEl<HTMLButtonElement>("btn-lang-en").addEventListener("click", () =>
    setLanguage("en"),
  );
  getEl<HTMLButtonElement>("btn-lang-pl").addEventListener("click", () =>
    setLanguage("pl"),
  );
  getEl<HTMLButtonElement>("btn-size-sm").addEventListener("click", () =>
    setTextScale("sm"),
  );
  getEl<HTMLButtonElement>("btn-size-md").addEventListener("click", () =>
    setTextScale("md"),
  );
  getEl<HTMLButtonElement>("btn-size-lg").addEventListener("click", () =>
    setTextScale("lg"),
  );
  getEl<HTMLButtonElement>("theme-toggle").addEventListener(
    "click",
    toggleTheme,
  );

  const viewerOrig = getEl<any>("viewer-orig");
  viewerOrig.addEventListener("camera-change", () => {
    if (activeMode !== "quality") return;
    syncQualityCamera(false);
  });

  try {
    Events.On("localServerUrl", (event: unknown) => {
      const data = (event as any)?.data;
      const url = Array.isArray(data) ? data[0] : data;
      if (typeof url === "string" && url.length > 0 && LOCAL_FILE_ENDPOINT !== url) {
        LOCAL_FILE_ENDPOINT = url;
        // The local-file server may have started after the user already
        // picked a mesh (dynamic port race). Re-render the preview so the
        // model actually shows.
        if (currentAbsolutePath && isMeshRenderable(currentAbsolutePath)) {
          previewMeshAsset(currentAbsolutePath);
        }
      }
    });
    Events.On("sysStats", (event: unknown) => {
      const stats = normalizeStatsEvent(event);
      if (stats) updateSystemStats(stats);
    });
    void Events.Emit("requestLocalServerUrl");
  } catch {
    console.warn("[Nequ3D] Wails event bridge unavailable.");
  }

  selectBtn.addEventListener("click", async () => {
    const path = await SelectFile();
    if (!path) return;
    await routeSelectedAsset(path);
  });

  const sketchfabBtn = getEl<HTMLButtonElement>("sketchfab-btn");
  const sketchfabStatus = getEl<HTMLDivElement>("sketchfab-status");
  sketchfabBtn.addEventListener("click", async () => {
    const urlInput = getEl<HTMLInputElement>("sketchfab-url").value;
    const tokenInput = getEl<HTMLInputElement>("sketchfab-token").value;
    if (!urlInput || !tokenInput) {
        sketchfabStatus.style.color = "red";
        sketchfabStatus.textContent = IntLayer.t.sketchfabMissing;
        return;
    }
    
    sketchfabBtn.disabled = true;
    const oldHtml = sketchfabBtn.innerHTML;
    sketchfabBtn.innerHTML = `<div class="spinner"></div><span style="font-size: 0.6rem;">${IntLayer.t.sketchfabDownloading}</span>`;
    sketchfabStatus.style.color = "var(--text-muted)";
    sketchfabStatus.textContent = IntLayer.t.sketchfabConnecting;
    
    try {
        const path = await DownloadFromSketchfab(urlInput, tokenInput);
        if (path) {
            sketchfabStatus.style.color = "var(--accent-teal)";
            sketchfabStatus.textContent = IntLayer.t.sketchfabSuccess;
            await routeSelectedAsset(path);
        }
    } catch (e) {
        sketchfabStatus.style.color = "red";
        sketchfabStatus.textContent = friendlySketchfabError(e);
    } finally {
        sketchfabBtn.disabled = false;
        sketchfabBtn.innerHTML = oldHtml;
    }
  });

  analyzeBtn.addEventListener("click", runAnalysis);
}

function updateCollapseButtonTitles(): void {
  const workspace = document.querySelector<HTMLDivElement>(".workspace");
  if (!workspace) return;
  const leftBtn = getEl<HTMLButtonElement>("toggle-left-panel");
  const rightBtn = getEl<HTMLButtonElement>("toggle-right-panel");
  const leftCollapsed = workspace.classList.contains("left-collapsed");
  const rightCollapsed = workspace.classList.contains("right-collapsed");
  leftBtn.title = `${leftCollapsed ? IntLayer.t.panelExpand : IntLayer.t.panelCollapse} (Ctrl+[)`;
  leftBtn.setAttribute("aria-label", leftBtn.title);
  rightBtn.title = `${rightCollapsed ? IntLayer.t.panelExpand : IntLayer.t.panelCollapse} (Ctrl+])`;
  rightBtn.setAttribute("aria-label", rightBtn.title);
}

function initSidePanelTabs(
  tabAttr: "left" | "right",
  defaultTab: string,
): void {
  const buttons = Array.from(
    document.querySelectorAll<HTMLButtonElement>(`[data-${tabAttr}-tab]`),
  );
  const panels = Array.from(
    document.querySelectorAll<HTMLElement>(`[data-${tabAttr}-panel]`),
  );
  if (!buttons.length || !panels.length) return;

  const tabKey = tabAttr === "left" ? "leftTab" : "rightTab";
  const panelKey = tabAttr === "left" ? "leftPanel" : "rightPanel";

  const activate = (tab: string) => {
    for (const btn of buttons) {
      const on = (btn.dataset as Record<string, string | undefined>)[tabKey] === tab;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    }
    for (const panel of panels) {
      const on =
        (panel.dataset as Record<string, string | undefined>)[panelKey] === tab;
      panel.classList.toggle("active", on);
    }
  };

  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      const tab =
        (btn.dataset as Record<string, string | undefined>)[tabKey] || defaultTab;
      activate(tab);
    });
  }
  activate(defaultTab);
}

function initLeftPanelTabs(): void {
  initSidePanelTabs("left", "run");
}

function initHeatmapControls(): void {
  const toggle = document.getElementById(
    "heatmap-toggle",
  ) as HTMLInputElement | null;
  const radius = document.getElementById(
    "heatmap-radius",
  ) as HTMLInputElement | null;
  const radiusVal = document.getElementById("heatmap-radius-val");
  if (!toggle || !radius) return;

  let radiusTimer = 0;
  const syncLabel = () => {
    const m = Number(radius.value) / 100;
    if (radiusVal) radiusVal.textContent = `${m.toFixed(1)} m`;
  };

  toggle.checked = isHeatmapEnabled();
  radius.value = String(Math.round(getHeatmapRadiusM() * 100));
  syncLabel();

  toggle.addEventListener("change", () => {
    setHeatmapEnabled(toggle.checked);
  });
  radius.addEventListener("input", () => {
    syncLabel();
    window.clearTimeout(radiusTimer);
    radiusTimer = window.setTimeout(() => {
      setHeatmapRadiusM(Number(radius.value) / 100);
    }, 180);
  });
}

function initPanelDragDrop(): void {
  initStackDragDrop({ dndHandle: IntLayer.t.dndHandle });
}

function initFloatingOverlays(): void {
  const navHud = document.getElementById("nav-hud");
  if (navHud) initFloatingPanel(navHud, "nav-hud");
  const vramHud = document.getElementById("vram-hud");
  if (vramHud) initFloatingPanel(vramHud, "vram-hud");
  if (BOQ_UI_ENABLED) {
    const boqHud = document.getElementById("boq-hud");
    if (boqHud) initFloatingPanel(boqHud, "boq-hud");
  }
}

function initRightPanelTabs(): void {
  initSidePanelTabs("right", "inspect");
}

function setLeftPanelTab(tab: "run" | "results" | "audit"): void {
  const btn = document.querySelector<HTMLButtonElement>(
    `[data-left-tab="${tab}"]`,
  );
  btn?.click();
}

function paintTelemetryPanels(data: any): void {
  const results = document.getElementById("output");
  const audit = document.getElementById("audit-output");
  if (results) {
    results.innerHTML = renderTelemetryResultsHTML(data);
    const drawer = document.getElementById("tech-attestation-drawer") as HTMLDetailsElement | null;
    if (drawer) {
      drawer.addEventListener("toggle", () => {
        if (drawer.open && currentTelemetryData) {
          initTelemetryCharts(currentTelemetryData);
        }
      });
    }
  }
  if (audit) audit.innerHTML = renderTelemetryAuditHTML(data);
}

function initCollapsiblePanels(): void {
  const workspace = document.querySelector<HTMLDivElement>(".workspace");
  if (!workspace) return;

  const toggleSide = (side: "left" | "right") => {
    workspace.classList.toggle(`${side}-collapsed`);
    updateCollapseButtonTitles();
    window.setTimeout(() => requestViewerResize(), 300);
  };

  getEl<HTMLButtonElement>("toggle-left-panel").addEventListener("click", () =>
    toggleSide("left"),
  );
  getEl<HTMLButtonElement>("toggle-right-panel").addEventListener("click", () =>
    toggleSide("right"),
  );

  window.addEventListener("keydown", (e) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.code === "BracketLeft") {
      e.preventDefault();
      toggleSide("left");
    } else if (e.code === "BracketRight") {
      e.preventDefault();
      toggleSide("right");
    }
  });

  updateCollapseButtonTitles();
}

function initResizablePanels(): void {
  const workspace = document.querySelector<HTMLDivElement>(".workspace");
  if (!workspace) return;
  const leftPanel = document.querySelector<HTMLElement>(".panel-left")!;
  const rightPanel = document.querySelector<HTMLElement>(".panel-right")!;

  workspace.querySelectorAll<HTMLElement>(".panel-gutter").forEach((gutter) => {
    gutter.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      const side = gutter.dataset.gutter;
      const startX = event.clientX;
      const startLeft = leftPanel.getBoundingClientRect().width;
      const startRight = rightPanel.getBoundingClientRect().width;
      const workspaceWidth = workspace.getBoundingClientRect().width;

      gutter.classList.add("dragging");
      gutter.setPointerCapture(event.pointerId);

      const onMove = (moveEvent: PointerEvent): void => {
        const dx = moveEvent.clientX - startX;
        if (side === "left") {
          const maxLeft = Math.max(
            MIN_LEFT_PANEL,
            workspaceWidth - startRight - MIN_CENTER_PANEL - 28,
          );
          const nextLeft = clamp(startLeft + dx, MIN_LEFT_PANEL, maxLeft);
          document.documentElement.style.setProperty(
            "--left-panel-width",
            `${nextLeft}px`,
          );
        }

        if (side === "right") {
          const maxRight = Math.max(
            MIN_RIGHT_PANEL,
            workspaceWidth - startLeft - MIN_CENTER_PANEL - 28,
          );
          const nextRight = clamp(startRight - dx, MIN_RIGHT_PANEL, maxRight);
          document.documentElement.style.setProperty(
            "--right-panel-width",
            `${nextRight}px`,
          );
        }
      };

      const onUp = (upEvent: PointerEvent): void => {
        gutter.classList.remove("dragging");
        gutter.releasePointerCapture(upEvent.pointerId);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        requestViewerResize();
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
  });
}

function initComparisonResize(): void {
  syncComparisonLayout();
}

// Maps the backend's machine-readable Sketchfab error code to a localized,
// user-friendly message. Always returns a complete, self-contained message
// with the "Error:" prefix applied exactly once (no double-prefix like
// "Błąd: Błąd"). Unknown/legacy errors fall back to the raw text.
function friendlySketchfabError(err: unknown): string {
  const prefix = IntLayer.t.sketchfabError + ": ";
  const text = String(err);
  const m = text.match(/(SKETCHFAB_[A-Z_]+)(?::|$)/);
  if (m) {
    const key = m[1] as keyof typeof IntLayer.t;
    const localized = (IntLayer.t as Record<string, string>)[key];
    if (localized && localized !== IntLayer.t.sketchfabError) {
      return prefix + localized;
    }
  }
  const cleaned = text.replace("Sketchfab API error (", "").replace("):", "");
  return prefix + cleaned;
}

async function runAnalysis(): Promise<void> {
  if (!currentAbsolutePath) return;

  const analyzeBtn = getEl<HTMLButtonElement>("analyze-btn");
  const processTimer = getEl<HTMLDivElement>("process-timer");

  switchTab("mesh");
  analyzeBtn.disabled = true;
  analyzeBtn.innerHTML =
    '<div class="spinner"></div><span data-i18n="btnAnalyzeLoad"></span>';
  IntLayer.translateAll(analyzeBtn);
  setQualityAvailability(false);

  const startTime = Date.now();
  timerInterval = window.setInterval(() => {
    processTimer.textContent = `${((Date.now() - startTime) / 1000).toFixed(1)}s`;
  }, 100);

  try {
    const result = await ProcessModel(
      currentAbsolutePath,
      currentBpp,
      currentSteps,
    );
    const parsedJson = parseTelemetry(result);
    currentRawTelemetry = result;
    currentTelemetryData = parsedJson;
    activeZonesState = ((parsedJson.zones as BuildingZone[]) || []).slice();
    await hydrateViewers(parsedJson);
    renderZonesList(activeZonesState);
    if (typeof parsedJson.environment_splat_path === "string" && parsedJson.environment_splat_path) {
      currentSplatPath = String(parsedJson.environment_splat_path);
      autoSplatCache = null;
    }
    paintTelemetryPanels(parsedJson);
    initTelemetryCharts(parsedJson);
    setLeftPanelTab("results");
    analyzeBtn.innerHTML = '<span data-i18n="btnAnalyzeSuccess"></span>';
    IntLayer.translateAll(analyzeBtn);
    await runAdvice(result, parsedJson);
  } catch (error) {
    const outputPre = document.getElementById("output");
    if (outputPre) {
      outputPre.innerHTML = `<div style="color: red;">${IntLayer.t.errorFailed}: ${String(error)}</div>`;
    }
    setLeftPanelTab("results");
    analyzeBtn.innerHTML = '<span data-i18n="btnAnalyzeFailed"></span>';
    IntLayer.translateAll(analyzeBtn);
  } finally {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    analyzeBtn.disabled = false;
  }
}

async function hydrateViewers(telemetry: PipelineTelemetry): Promise<void> {
  const viewerUSD = getEl("viewer-usd") as any;
  const viewerPlaceholder = getEl<HTMLDivElement>("viewer-placeholder");

  // Respect USD stage metersPerUnit when running against an older Core image that exported raw units
  const twinMeta = telemetry.twin_manifest as
    | { meters_per_unit?: number }
    | undefined;
  const rawMpu = Number(twinMeta?.meters_per_unit ?? 1);
  const alreadyScaled = Boolean(telemetry.proxy_scaled_to_meters);
  setUnitScale(!alreadyScaled && Number.isFinite(rawMpu) && rawMpu > 0 ? rawMpu : 1);
  activeHighlightedZoneId = "";
  clearZoneHighlight();
  clearMeasurements();
  restorePinsForCurrentAsset();
  restoreFitoutsForCurrentAsset();
  topViewActive = false;
  layout2DActive = false;
  getEl<HTMLButtonElement>("btn-top-view").classList.remove("active");
  refreshLayout2DOverlay();

  // Reset camera framing when loading a fresh processed model
  viewerUSD.cameraOrbit = "auto auto auto";
  viewerUSD.cameraTarget = "auto auto auto";
  viewerUSD.fieldOfView = "auto";

  const meshPath = resolveMeshPath(telemetry);
  if (meshPath) {
    const meshUrl = localFileUrl(meshPath);
    viewerUSD.src = meshUrl;
    viewerUSD.style.display = "block";
    viewerPlaceholder.style.display = "none";

    // Fix trimesh black base color export and apply texture
    viewerUSD.addEventListener(
      "load",
      async () => {
        if (viewerUSD.src !== meshUrl) return; // Prevent race conditions
        const materials = viewerUSD.model?.materials ?? [];
        for (const mat of materials) {
          mat.pbrMetallicRoughness.setBaseColorFactor([1, 1, 1, 1]);
        }
        const material = materials[0];
        if (material && !material.pbrMetallicRoughness.baseColorTexture?.texture) {
          // Fallback only if GLB did not embed a baseColor texture (never bind a normal/roughness map)
          const originalPath = findPrimaryColorAsset(telemetry)?.original_path;
          if (originalPath) {
            try {
              const hostPath = toHostPath(originalPath);
              const texUrl = localFileUrl(hostPath);
              const texture = await viewerUSD.createTexture(texUrl);
              if (viewerUSD.src === meshUrl) {
                material.pbrMetallicRoughness.baseColorTexture.setTexture(
                  texture,
                );
                autoSplatCache = null;
              }
            } catch (e) {
              console.warn("[Nequ3D] Failed to apply texture to MESH tab", e);
            }
          }
        }
        if (isSectionEnabled()) applySectionPlane();
      },
      { once: true },
    );
  } else {
    viewerUSD.src = "";
    viewerUSD.style.display = "none";
    viewerPlaceholder.style.display = "flex";
  }

  await hydrateQualityViewer(telemetry);
  switchTab(activeMode);
}

async function hydrateQualityViewer(
  telemetry: PipelineTelemetry,
): Promise<void> {
  const qualityAsset = findQualityAsset(telemetry);

  if (!qualityAsset?.original_path || !qualityAsset?.reconstructed_path) {
    pendingQualitySpec = null;
    hydratedQualityKey = "";
    setQualityAvailability(false);
    return;
  }

  const originalPath = toHostPath(qualityAsset.original_path);
  const reconstructedPath = toHostPath(qualityAsset.reconstructed_path);
  const glbPath = resolveMeshPath(telemetry);

  if (!originalPath || !reconstructedPath || !glbPath) {
    pendingQualitySpec = null;
    hydratedQualityKey = "";
    setQualityAvailability(false);
    return;
  }

  // Defer mounting the 2 extra <model-viewer> instances until the user opens the Quality tab.
  pendingQualitySpec = {
    originalUrl: localFileUrl(originalPath),
    reconstructedUrl: localFileUrl(reconstructedPath),
    glbUrl: localFileUrl(glbPath),
  };
  hydratedQualityKey = "";
  comparisonState.split = 50;
  setQualityAvailability(true);
}

function syncQualityCamera(jump = false): void {
  const viewerOrig = getEl<any>("viewer-orig");
  const viewerNtc = getEl<any>("viewer-ntc");
  if (!viewerOrig?.src || !viewerNtc?.src) return;
  try {
    const orbit = viewerOrig.getCameraOrbit?.();
    const target = viewerOrig.getCameraTarget?.();
    const fov = viewerOrig.getFieldOfView?.();
    if (orbit) {
      viewerNtc.cameraOrbit = `${orbit.theta}rad ${orbit.phi}rad ${orbit.radius}m`;
    }
    if (target) {
      viewerNtc.cameraTarget = `${target.x}m ${target.y}m ${target.z}m`;
    }
    if (typeof fov === "number" && Number.isFinite(fov)) {
      viewerNtc.fieldOfView = `${fov}deg`;
    }
    if (jump) {
      viewerNtc.jumpCameraToGoal?.();
    }
  } catch {
    /* ignore until both models finish framing */
  }
}

async function setQualityTextures(
  originalUrl: string,
  reconstructedUrl: string,
  glbUrl: string,
): Promise<void> {
  const viewerOrig = getEl<any>("viewer-orig");
  const viewerNtc = getEl<any>("viewer-ntc");

  setQualityAvailability(true);
  comparisonState.split = 50;

  // Reset BOTH cameras before loading a new model so previous model's orbit radius never lingers
  for (const v of [viewerOrig, viewerNtc]) {
    v.cameraOrbit = "auto auto auto";
    v.cameraTarget = "auto auto auto";
    v.fieldOfView = "auto";
  }

  viewerOrig.src = glbUrl;
  viewerNtc.src = glbUrl;

  const applyTexture = async (viewer: any, textureUrl: string) => {
    try {
      if (viewer.src !== glbUrl) return;
      const material = viewer.model?.materials[0];
      if (material) {
        material.pbrMetallicRoughness.setBaseColorFactor([1, 1, 1, 1]);
        const texture = await viewer.createTexture(textureUrl);
        if (viewer.src === glbUrl) {
          material.pbrMetallicRoughness.baseColorTexture.setTexture(texture);
        }
      }
    } catch (e) {
      console.warn("[Nequ3D] Failed to apply texture to model-viewer", e);
    }
  };

  viewerOrig.addEventListener(
    "load",
    async () => {
      await applyTexture(viewerOrig, originalUrl);
      viewerOrig.jumpCameraToGoal?.();
      syncQualityCamera(true);
    },
    { once: true },
  );
  viewerNtc.addEventListener(
    "load",
    async () => {
      await applyTexture(viewerNtc, reconstructedUrl);
      syncQualityCamera(true);
    },
    { once: true },
  );

  syncComparisonLayout();
}

function syncComparisonLayout(): void {
  const layer = getEl<HTMLDivElement>("comparison-layer");
  const viewerNtc = getEl<HTMLElement>("viewer-ntc");
  const divider = getEl<HTMLDivElement>("comp-divider");
  const split = clamp(comparisonState.split, 0, 100);

  layer.style.setProperty("--split", `${split}%`);
  divider.style.left = `${split}%`;
  viewerNtc.style.clipPath = `polygon(${split}% 0, 100% 0, 100% 100%, ${split}% 100%)`;
}

function syncHybridLayout(): void {
  const splatLayer = getEl<HTMLDivElement>("viewer-hybrid-splat");
  const divider = getEl<HTMLDivElement>("hybrid-divider");
  const split = clamp(comparisonState.hybridSplit, 0, 100);

  divider.style.left = `${split}%`;
  splatLayer.style.clipPath = `polygon(${split}% 0, 100% 0, 100% 100%, ${split}% 100%)`;
}

async function resolveSplatSource(
  viewerUSD: HTMLElement & { src?: string },
): Promise<SplatSource | null> {
  // Prefer anisotropic mesh→2DGS conversion (sharp surfels + texture colors).
  // Core's isotropic .splat is only a fallback / export artifact — using it first
  // made the 3DGS tab look soft and "blobby" even when a good mesh was available.
  const meshSrc = viewerUSD.src || "";
  if (meshSrc) {
    if (
      autoSplatCache &&
      autoSplatCache.meshSrc === meshSrc &&
      autoSplatCache.splat.buffer.byteLength > 0
    ) {
      return {
        kind: "buffer",
        buffer: autoSplatCache.splat.buffer,
        radius: autoSplatCache.splat.radius,
        center: autoSplatCache.splat.center,
      };
    }

    const converted = await convertViewerMeshToSplatBuffer(viewerUSD, 980000);
    if (converted) {
      autoSplatCache = { meshSrc, splat: converted };
      return {
        kind: "buffer",
        buffer: converted.buffer,
        radius: converted.radius,
        center: converted.center,
      };
    }
  }

  if (currentSplatPath) {
    return {
      kind: "url",
      url: localFileUrl(currentSplatPath),
      ext: getExt(currentSplatPath),
    };
  }
  return null;
}

function showSplatFallback(placeholder: HTMLDivElement, text: string): void {
  placeholder.style.display = "flex";
  placeholder.innerHTML = `<div>${text}</div>`;
}

async function hydrateHybridMeshMaterial(
  meshViewer: any,
  meshSrc: string,
): Promise<void> {
  const apply = async () => {
    if (meshViewer.src !== meshSrc) return;
    const materials = meshViewer.model?.materials ?? [];
    for (const mat of materials) {
      mat.pbrMetallicRoughness.setBaseColorFactor([1, 1, 1, 1]);
    }
    const material = materials[0];
    if (!material) return;
    if (!material.pbrMetallicRoughness.baseColorTexture?.texture) {
      const originalPath = currentTelemetryData
        ? findPrimaryColorAsset(currentTelemetryData)?.original_path
        : undefined;
      if (originalPath) {
        try {
          const texUrl = localFileUrl(toHostPath(originalPath));
          const texture = await meshViewer.createTexture(texUrl);
          if (meshViewer.src === meshSrc) {
            material.pbrMetallicRoughness.baseColorTexture.setTexture(texture);
          }
        } catch (e) {
          console.warn("[Nequ3D] Failed to apply texture to HYBRID mesh", e);
        }
      }
    }
  };
  if (meshViewer.src !== meshSrc) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = window.setTimeout(finish, 4000);
      meshViewer.addEventListener(
        "load",
        () => {
          window.clearTimeout(timer);
          void apply().finally(finish);
        },
        { once: true },
      );
      meshViewer.src = meshSrc;
    });
  } else if (!meshViewer.loaded) {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 4000);
      meshViewer.addEventListener(
        "load",
        () => {
          window.clearTimeout(timer);
          void apply().finally(resolve);
        },
        { once: true },
      );
    });
  } else if (meshViewer.model) {
    await apply();
  }
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.setTimeout(resolve, 0);
      });
    });
  });
}

async function switchTab(mode: ViewerMode): Promise<void> {
  const seq = ++tabSwitchSeq;
  activeMode = mode;

  const viewerUSD = getEl<HTMLElement>("viewer-usd") as HTMLElement & {
    src?: string;
  };
  const qualityLayer = getEl<HTMLDivElement>("viewer-quality");
  const splatHost = getEl<HTMLDivElement>("viewer-splat");
  const hybridHost = getEl<HTMLDivElement>("viewer-hybrid");
  const hybridLoading = getEl<HTMLDivElement>("hybrid-loading");
  const placeholder = getEl<HTMLDivElement>("viewer-placeholder");

  const tabByMode: Record<ViewerMode, HTMLButtonElement> = {
    mesh: getEl<HTMLButtonElement>("tab-mesh"),
    quality: getEl<HTMLButtonElement>("tab-quality"),
    splat: getEl<HTMLButtonElement>("tab-splat"),
    hybrid: getEl<HTMLButtonElement>("tab-hybrid"),
  };
  Object.values(tabByMode).forEach((tab) => tab.classList.remove("active"));
  tabByMode[mode].classList.add("active");

  [viewerUSD, qualityLayer, splatHost, hybridHost, placeholder].forEach(
    (layer) => {
      layer.style.display = "none";
    },
  );
  hybridLoading.style.display = "none";

  if (mode !== "splat" && mode !== "hybrid") {
    await unmountSplatViewer();
    if (seq !== tabSwitchSeq) return;
  }

  if (mode === "mesh") {
    const hasMesh = Boolean(viewerUSD.src);
    viewerUSD.style.display = hasMesh ? "block" : "none";
    if (hasMesh) triggerViewerBlurEnter(viewerUSD);
    placeholder.style.display = hasMesh ? "none" : "flex";
    if (!hasMesh) {
      placeholder.innerHTML = `<div data-i18n="viewerEmptyTitle">${IntLayer.t.viewerEmptyTitle}</div>`;
    }
  }

  if (mode === "quality") {
    if (qualityAvailable) {
      qualityLayer.style.display = "block";
      syncComparisonLayout();
      if (pendingQualitySpec) {
        const key = `${pendingQualitySpec.glbUrl}|${pendingQualitySpec.originalUrl}|${pendingQualitySpec.reconstructedUrl}`;
        if (hydratedQualityKey !== key) {
          hydratedQualityKey = key;
          await nextPaint();
          if (seq !== tabSwitchSeq) return;
          await setQualityTextures(
            pendingQualitySpec.originalUrl,
            pendingQualitySpec.reconstructedUrl,
            pendingQualitySpec.glbUrl,
          );
        }
      }
      requestAnimationFrame(() => syncQualityCamera(true));
    } else {
      placeholder.style.display = "flex";
    }
  }

  if (mode === "splat") {
    if (!navHudUserToggled) setNavHudVisible(true);
    splatHost.innerHTML = `<div class="measure-hint" style="padding:16px; display:flex; align-items:center; justify-content:center; height:100%;">${escapeHtml(IntLayer.t.splatLoading)}</div>`;
    splatHost.style.display = "block";
    // Yield to browser paint before reading textures / launching worker (keeps INP < 10 ms)
    await nextPaint();
    if (seq !== tabSwitchSeq) return;
    const source = await resolveSplatSource(viewerUSD);
    if (seq !== tabSwitchSeq) return;
    if (!source) {
      splatHost.style.display = "none";
      showSplatFallback(placeholder, IntLayer.t.hybridWaiting);
      return;
    }
    try {
      await mountSplatViewer(splatHost, source);
    } catch (e) {
      console.error("[Nequ3D] 3DGS mount failed", e);
      splatHost.style.display = "none";
      showSplatFallback(
        placeholder,
        IntLayer.currentLang === "pl"
          ? `Nie udało się wyrenderować 3DGS: ${String(e)}`
          : `Failed to render 3DGS: ${String(e)}`,
      );
    }
  }

  if (mode === "hybrid") {
    const meshViewer = getEl("viewer-hybrid-mesh") as any;
    const meshSrc = viewerUSD.src;
    if (!meshSrc) {
      showSplatFallback(placeholder, IntLayer.t.hybridWaiting);
      return;
    }
    hybridHost.style.display = "block";
    hybridLoading.textContent = IntLayer.t.hybridLoading;
    hybridLoading.style.display = "flex";
    syncHybridLayout();
    await nextPaint();
    if (seq !== tabSwitchSeq) return;
    const source = await resolveSplatSource(viewerUSD);
    if (seq !== tabSwitchSeq) return;
    if (!source) {
      hybridLoading.style.display = "none";
      hybridHost.style.display = "none";
      showSplatFallback(placeholder, IntLayer.t.hybridWaiting);
      return;
    }
    guardModelViewerArBug();
    const targetOrientation = `${rotX}deg ${rotY}deg ${rotZ}deg`;
    if (meshViewer.orientation !== targetOrientation) {
      meshViewer.orientation = targetOrientation;
    }
    await hydrateHybridMeshMaterial(meshViewer, meshSrc);
    if (seq !== tabSwitchSeq) return;
    try {
      const orbit = (viewerUSD as any).getCameraOrbit?.();
      const target = (viewerUSD as any).getCameraTarget?.();
      const fov = (viewerUSD as any).getFieldOfView?.();
      if (orbit) {
        meshViewer.cameraOrbit = `${orbit.theta}rad ${orbit.phi}rad ${orbit.radius}m`;
      }
      if (target) {
        meshViewer.cameraTarget = `${target.x}m ${target.y}m ${target.z}m`;
      }
      if (typeof fov === "number" && Number.isFinite(fov)) {
        meshViewer.fieldOfView = `${fov}deg`;
      }
      meshViewer.jumpCameraToGoal?.();
    } catch {
      /* ignore if orbit not yet ready */
    }
    try {
      await mountSplatViewer(
        getEl<HTMLDivElement>("viewer-hybrid-splat"),
        source,
        {
          syncViewer: meshViewer,
          syncCenter: source.kind === "buffer" ? source.center : undefined,
        },
      );
    } catch (e) {
      console.error("[Nequ3D] Hybrid 3DGS mount failed", e);
    } finally {
      if (seq === tabSwitchSeq) {
        hybridLoading.style.display = "none";
      }
    }
  }
  if (mode !== "mesh" && layout2DActive) {
    refreshLayout2DOverlay();
  } else if (mode === "mesh" && layout2DActive) {
    window.setTimeout(refreshLayout2DOverlay, 60);
  }
}

function setQualityAvailability(available: boolean): void {
  qualityAvailable = available;
  const tabQuality = getEl<HTMLButtonElement>("tab-quality");
  tabQuality.hidden = !available;
  if (!available && activeMode === "quality") {
    switchTab("mesh");
  }
}

async function routeSelectedAsset(path: string): Promise<void> {
  if (!isSupportedAsset(path)) {
    currentAbsolutePath = "";
    currentModelDir = "";
    getEl<HTMLDivElement>("file-path").textContent =
      `Unsupported asset format: ${getExt(path) || "unknown"}`;
    getEl<HTMLButtonElement>("analyze-btn").disabled = true;
    return;
  }

  if (isSplatAsset(path)) {
    currentSplatPath = path;
    autoSplatCache = null;
    getEl<HTMLDivElement>("file-path").textContent = path;
    getEl<HTMLButtonElement>("analyze-btn").disabled = !currentAbsolutePath;
    await switchTab("splat");
    return;
  }

  setMeshPath(path);
  lastAutoPinStatus = null;
  renderAutoPinStatus();
  lastPlanExportFile = null;
  renderPlanExportStatus();
  setQualityAvailability(false);

  if (isMeshRenderable(path)) {
    await previewMeshAsset(path);
  } else {
    clearMeshPreview();
  }

  await switchTab("mesh");
}

function setMeshPath(path: string): void {
  currentAbsolutePath = path;
  currentModelDir = getDirectory(path);
  currentSplatPath = "";
  autoSplatCache = null;
  setUnitScale(1);
  activeHighlightedZoneId = "";
  activeZonesState = [];
  clearZoneHighlight();
  clearMeasurements();
  restorePinsForCurrentAsset();
  restoreFitoutsForCurrentAsset();
  topViewActive = false;
  layout2DActive = false;
  getEl<HTMLButtonElement>("btn-top-view").classList.remove("active");
  refreshLayout2DOverlay();
  getEl<HTMLDivElement>("file-path").textContent = path;
  getEl<HTMLButtonElement>("analyze-btn").disabled = false;
}

async function previewMeshAsset(path: string): Promise<void> {
  const viewerUSD = getEl("viewer-usd") as HTMLElement & { src?: string };
  const viewerPlaceholder = getEl<HTMLDivElement>("viewer-placeholder");
  const meshUrl = localFileUrl(path);

  viewerUSD.src = meshUrl;
  viewerUSD.style.display = "block";
  viewerPlaceholder.style.display = "none";
}

function clearMeshPreview(): void {
  const viewerUSD = getEl("viewer-usd") as HTMLElement & { src?: string };
  const viewerPlaceholder = getEl<HTMLDivElement>("viewer-placeholder");

  viewerUSD.src = "";
  viewerUSD.style.display = "none";
  viewerPlaceholder.style.display = "flex";
}

async function runAdvice(
  rawTelemetry: string,
  parsedTelemetry: PipelineTelemetry,
): Promise<void> {
  const aiOutput = getEl<HTMLDivElement>("ai-output");
  aiOutput.innerHTML = `<div class="status-pill"><div class="spinner"></div><span>${IntLayer.t.aiLoading}</span></div>`;

  let imageBase64 = "";
  const selectedModel = getSelectedModel();

  let debugHtml = "";
  if (isVisionModelChoice(selectedModel)) {
    // Wait slightly to ensure the model-viewer has fully rendered the new mesh
    await new Promise((resolve) => setTimeout(resolve, 800));
    try {
      const viewerId = activeMode === "quality" ? "viewer-ntc" : "viewer-usd";
      const viewer = getEl<any>(viewerId);

      if (viewer && typeof viewer.toBlob === "function") {
        const blob = await viewer.toBlob();
        if (blob) {
          imageBase64 = await new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.readAsDataURL(blob);
          });
        } else {
          debugHtml = `<div style="color:red; font-size:10px;">[Debug] toBlob returned null</div>`;
        }
      } else if (viewer && viewer.shadowRoot) {
        const canvas = viewer.shadowRoot.querySelector("canvas");
        if (canvas) {
          imageBase64 = canvas.toDataURL("image/jpeg", 0.85);
        } else {
          debugHtml = `<div style="color:red; font-size:10px;">[Debug] No canvas found in shadowRoot</div>`;
        }
      }
    } catch (e) {
      debugHtml = `<div style="color:red; font-size:10px;">[Debug] Exception: ${e}</div>`;
    }

    if (imageBase64) {
      debugHtml = `<img src="${imageBase64}" style="width:116px; border-radius:8px; border:1px solid var(--border-strong); background:var(--bg-panel); box-shadow:0 2px 8px rgba(0,0,0,0.10); display:block; margin-bottom:10px;" alt="Viewport preview" />`;
    } else {
      debugHtml = "";
    }

    aiOutput.innerHTML =
      `<div class="status-pill"><div class="spinner"></div><span>${IntLayer.t.aiLoading}</span></div>` +
      debugHtml;
  }

  const enrichedTelemetry = currentBoQReport
    ? { ...parsedTelemetry, boq: currentBoQReport }
    : parsedTelemetry;

  const payload = JSON.stringify({
    model: selectedModel,
    language: IntLayer.currentLang === "pl" ? "Polish" : "English",
    analysis_mode: qualityAvailable ? "mesh_ntc" : "geometry_only",
    ntc_bypassed: !qualityAvailable || Boolean(parsedTelemetry.ntc_bypassed),
    telemetry: enrichedTelemetry,
    raw_telemetry: rawTelemetry,
    image_base64: imageBase64,
  });

  let streamedText = "";
  let isStreaming = false;

  const unbindToken = Events.On("llmToken", (event: any) => {
    const token = event.data[0] || "";
    if (!isStreaming) {
      aiOutput.innerHTML = "";
      isStreaming = true;
    }
    streamedText += token;

    // Clean conversational preamble dynamically (EN + PL)
    let displayText = streamedText;
    const objectMatch =
      displayText.match(/- (?:\*\*)?(?:Object|Obiekt):/i) ||
      displayText.match(/\* (?:\*\*)?(?:Object|Obiekt):/i);
    if (objectMatch && objectMatch.index && objectMatch.index > 0) {
      displayText = displayText.substring(objectMatch.index);
    }

    aiOutput.innerHTML =
      debugHtml +
      `<div class="ai-insight-card">${formatMarkdown(displayText)}</div>`;
    aiOutput.scrollTop = aiOutput.scrollHeight;
  });

  const unbindDone = Events.On("llmDone", () => {
    unbindToken();
    unbindDone();
  });

  try {
    const aiResponse = await GenerateRenovationAdvice(payload);
    if (!isStreaming) {
      aiOutput.innerHTML = debugHtml;
      typeWriter(
        `<div class="ai-insight-card">${formatMarkdown(aiResponse)}</div>`,
        aiOutput,
      );
    } else {
      let finalResponse = aiResponse;
      const objectMatch =
        finalResponse.match(/- Object:/i) ||
        finalResponse.match(/- \*\*Object:/i);
      if (objectMatch && objectMatch.index && objectMatch.index > 0) {
        finalResponse = finalResponse.substring(objectMatch.index);
      }
      aiOutput.innerHTML =
        debugHtml +
        `<div class="ai-insight-card">${formatMarkdown(finalResponse)}</div>`;
    }
  } catch (error) {
    aiOutput.textContent = String(error);
  } finally {
    unbindToken();
    unbindDone();
  }
}

function formatMarkdown(markdown: string): string {
  return markdown
    .replace(
      /\*\*(.*?)\*\*/g,
      '<strong style="color: var(--accent-teal);">$1</strong>',
    )
    .replace(
      /(?:^|\n)(?:-|\*) (.*?)(?=\n|$)/g,
      '<div style="margin-left: 12px; margin-bottom: 6px; display: flex; gap: 8px; align-items: start;"><span style="color: var(--accent-teal);">•</span> <span>$1</span></div>',
    )
    .replace(/\n/g, "<br>");
}

function typeWriter(html: string, target: HTMLElement): void {
  let charIndex = 0;
  target.innerHTML = "";

  const tick = (): void => {
    if (charIndex >= html.length) return;
    if (html.charAt(charIndex) === "<") {
      let tag = "";
      while (html.charAt(charIndex) !== ">" && charIndex < html.length) {
        tag += html.charAt(charIndex);
        charIndex++;
      }
      target.innerHTML += `${tag}>`;
      charIndex++;
      tick();
      return;
    }
    target.innerHTML += html.charAt(charIndex);
    charIndex++;
    window.setTimeout(tick, 5);
  };

  tick();
}

function normalizeStatsEvent(event: unknown): SysStats | null {
  const eventLike = event as { data?: unknown };
  const candidates = [eventLike?.data, event];

  for (const candidate of candidates) {
    const payload = Array.isArray(candidate) ? candidate[0] : candidate;
    const parsed =
      typeof payload === "string"
        ? safeJsonParse<Record<string, unknown>>(payload)
        : payload;
    if (!parsed || typeof parsed !== "object") continue;

    const record = parsed as Record<string, unknown>;
    const gpu = Number(record.gpu ?? record.GPU);
    const vram = Number(record.vram ?? record.VRAM);
    const vramUsedRaw = Number(record.vram_used_mb ?? record.VRAMUsedMB);
    const vramTotalRaw = Number(record.vram_total_mb ?? record.VRAMTotalMB);
    const phaseRaw = record.phase ?? record.Phase;
    const time = String(record.time ?? record.Time ?? "");
    const availableRaw = record.available ?? record.Available;
    const available =
      typeof availableRaw === "boolean" ? availableRaw : undefined;
    const messageValue = record.message ?? record.Message;
    const message = typeof messageValue === "string" ? messageValue : undefined;

    if (Number.isFinite(gpu) && Number.isFinite(vram)) {
      return {
        time,
        gpu,
        vram,
        vram_used_mb: Number.isFinite(vramUsedRaw) ? vramUsedRaw : undefined,
        vram_total_mb: Number.isFinite(vramTotalRaw) ? vramTotalRaw : undefined,
        phase: typeof phaseRaw === "string" ? phaseRaw : undefined,
        available,
        message,
      };
    }
  }

  return null;
}

type LiveVramPoint = {
  label: string;
  usedMB: number;
  totalMB: number;
  phase: string;
};

let vramHudVisible = false;
const liveVramHistory: LiveVramPoint[] = [];
let liveVramPeakMB = 0;
let liveVramChart: Chart | null = null;
let lastVramGovernorOutcome: { freedMB: number; models: string[] } | null = null;

function formatVramPhaseLabel(phase?: string): string {
  switch (phase) {
    case "llm_evict":
      return IntLayer.t.vramPhaseEvict;
    case "s3_upload":
      return IntLayer.t.vramPhaseUpload;
    case "usd_unpack":
      return IntLayer.t.vramPhaseUsd;
    case "ntc_cuda":
      return IntLayer.t.vramPhaseNtc;
    case "glb_2dgs":
    case "attestation":
      return IntLayer.t.vramPhaseGlb;
    default:
      return IntLayer.t.vramPhaseIdle;
  }
}

let vramStatusHideTimer = 0;

function renderVramGovernorStatus(autoHide = false): void {
  const el = document.getElementById("vram-evict-status") as HTMLDivElement | null;
  if (!el || !lastVramGovernorOutcome) return;
  el.hidden = false;
  if (!lastVramGovernorOutcome.models.length) {
    el.style.color = "var(--text-muted)";
    el.textContent = IntLayer.t.vramEvictIdle;
  } else {
    el.style.color = "var(--accent-teal)";
    el.textContent = IntLayer.t.vramEvictFreed
      .replace("{mb}", String(Math.round(lastVramGovernorOutcome.freedMB)))
      .replace("{models}", lastVramGovernorOutcome.models.join(", "));
  }
  if (autoHide) {
    window.clearTimeout(vramStatusHideTimer);
    vramStatusHideTimer = window.setTimeout(() => {
      el.hidden = true;
    }, 4200);
  }
}

function setVramHudVisible(next: boolean): void {
  vramHudVisible = next;
  const hud = document.getElementById("vram-hud") as HTMLDivElement | null;
  const item = document.getElementById("vram-telemetry-item");
  if (hud) hud.hidden = !next;
  item?.classList.toggle("active", next);
  if (next) {
    syncLiveVramHud();
  }
}

function syncLiveVramHud(): void {
  if (!vramHudVisible) return;
  const latest = liveVramHistory[liveVramHistory.length - 1];
  const mbEl = document.getElementById("vram-live-mb");
  const peakEl = document.getElementById("vram-live-peak");
  const phaseEl = document.getElementById("vram-live-phase");
  if (latest) {
    if (mbEl) {
      mbEl.textContent = `${(latest.usedMB / 1024).toFixed(2)} / ${(latest.totalMB / 1024).toFixed(1)} GB`;
    }
    if (peakEl) {
      peakEl.textContent = `Peak ${(liveVramPeakMB / 1024).toFixed(2)}G`;
    }
    if (phaseEl) {
      phaseEl.textContent = formatVramPhaseLabel(latest.phase);
    }
  }
  const canvas = document.getElementById("vramLiveChart") as HTMLCanvasElement | null;
  if (!canvas) return;

  const labels = liveVramHistory.map((p) => p.label);
  const values = liveVramHistory.map((p) => Math.round(p.usedMB));
  const maxY = latest && latest.totalMB > 0 ? Math.round(latest.totalMB) : undefined;

  if (!liveVramChart || Chart.getChart(canvas) !== liveVramChart) {
    Chart.getChart(canvas)?.destroy();
    liveVramChart = new Chart(canvas, {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "VRAM",
            data: values,
            borderColor: "#008ca8",
            backgroundColor: "rgba(0, 140, 168, 0.11)",
            fill: true,
            tension: 0.3,
            borderWidth: 1.75,
            pointRadius: 0,
            pointHoverRadius: 3.5,
            pointHoverBackgroundColor: "#008ca8",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const pt = liveVramHistory[ctx.dataIndex];
                const ph = pt ? formatVramPhaseLabel(pt.phase) : "";
                return ` ${ctx.raw} MB${ph ? ` · ${ph}` : ""}`;
              },
            },
          },
        },
        scales: {
          x: {
            display: false,
          },
          y: {
            min: 0,
            max: maxY,
            ticks: {
              color: "#64748b",
              maxTicksLimit: 3,
              font: { family: "'JetBrains Mono', monospace", size: 9 },
              callback: (val) => `${(Number(val) / 1024).toFixed(0)}G`,
            },
            grid: { color: "rgba(148, 163, 184, 0.14)" },
            border: { display: false },
          },
        },
      },
    });
  } else {
    liveVramChart.data.labels = labels;
    liveVramChart.data.datasets[0].data = values;
    if (maxY && liveVramChart.options.scales?.y) {
      liveVramChart.options.scales.y.max = maxY;
    }
    liveVramChart.update("none");
  }
}

async function triggerManualVramEvict(): Promise<void> {
  const btn = document.getElementById("btn-vram-evict") as HTMLButtonElement | null;
  const statusEl = document.getElementById("vram-evict-status") as HTMLDivElement | null;
  if (!btn) return;
  btn.disabled = true;
  if (statusEl) {
    statusEl.hidden = false;
    statusEl.style.color = "var(--text-muted)";
    statusEl.textContent = "…";
  }
  try {
    const raw = await EvictIdleOllamaVRAM();
    const parsed = safeJsonParse<{
      freed_mb?: number;
      evicted_models?: string[];
    }>(raw);
    lastVramGovernorOutcome = {
      freedMB: Number(parsed?.freed_mb) || 0,
      models: Array.isArray(parsed?.evicted_models) ? parsed!.evicted_models! : [],
    };
    renderVramGovernorStatus(true);
  } catch (e) {
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.style.color = "#ef4444";
      statusEl.textContent = String(e);
    }
  } finally {
    btn.disabled = false;
  }
}

function updateSystemStats(stats: SysStats): void {
  const gpu = clamp(stats.gpu, 0, 100);
  const vram = clamp(stats.vram, 0, 100);
  const gpuText = getEl<HTMLSpanElement>("gpu-text");
  const vramText = getEl<HTMLSpanElement>("vram-text");
  const gpuBar = getEl<HTMLDivElement>("gpu-bar");
  const vramBar = getEl<HTMLDivElement>("vram-bar");

  if (stats.available === false) {
    if (gpuText.textContent !== "N/A") gpuText.textContent = "N/A";
    if (vramText.textContent !== "--") vramText.textContent = "--";
    gpuBar.style.transform = "scaleX(0)";
    vramBar.style.transform = "scaleX(0)";
    return;
  }

  const usedMB = Number(stats.vram_used_mb) || 0;
  const totalMB = Number(stats.vram_total_mb) || 0;
  const gpuStr = `${gpu.toFixed(1)}%`;
  const vramStr =
    totalMB > 0
      ? `${vram.toFixed(1)}% (${(usedMB / 1024).toFixed(1)}G)`
      : `${vram.toFixed(1)}%`;
  if (gpuText.textContent !== gpuStr) gpuText.textContent = gpuStr;
  if (vramText.textContent !== vramStr) vramText.textContent = vramStr;
  gpuBar.style.transform = `scaleX(${(gpu / 100).toFixed(3)})`;
  vramBar.style.transform = `scaleX(${(vram / 100).toFixed(3)})`;

  if (totalMB > 0) {
    if (usedMB > liveVramPeakMB) liveVramPeakMB = usedMB;
    const stamp = stats.time || new Date().toLocaleTimeString([], { hour12: false });
    liveVramHistory.push({
      label: stamp,
      usedMB,
      totalMB,
      phase: stats.phase || "idle",
    });
    if (liveVramHistory.length > 72) {
      liveVramHistory.splice(0, liveVramHistory.length - 72);
    }
    syncLiveVramHud();
  }
}

function parseTelemetry(raw: string): PipelineTelemetry {
  // Usuwamy absolutnie wszystko co jest ANSI i carriage returns
  const cleanRaw = raw
    .replace(
      /[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g,
      "",
    )
    .replace(/\r/g, "");
  const parsed = JSON.parse(cleanRaw) as PipelineTelemetry;
  return parsed;
}

function resolveTelemetryUpAxis(telemetry: PipelineTelemetry | null | undefined): "Y" | "Z" {
  const twin = telemetry?.twin_manifest as { up_axis?: string } | undefined;
  return resolveViewerUpAxis(
    String(telemetry?.up_axis || twin?.up_axis || "Y"),
  );
}

function resolveMeshPath(telemetry: PipelineTelemetry): string {
  const proxy = telemetry.proxy_glb_path
    ? toHostPath(telemetry.proxy_glb_path)
    : "";
  if (proxy) return proxy;
  if (isMeshRenderable(currentAbsolutePath)) return currentAbsolutePath;
  if (isUSDAsset(currentAbsolutePath)) {
    return currentAbsolutePath.replace(
      /\.(usd|usdc|usda|usdz)$/i,
      "_proxy.glb",
    );
  }
  return "";
}

const NON_COLOR_TEXTURE_TOKENS = new Set([
  "normal",
  "normals",
  "nrm",
  "norm",
  "bump",
  "rough",
  "roughness",
  "metal",
  "metallic",
  "metalness",
  "ao",
  "occlusion",
  "ambientocclusion",
  "emissive",
  "emission",
  "opacity",
  "alpha",
  "disp",
  "displacement",
  "height",
  "specular",
  "spec",
  "orm",
  "arm",
  "mra",
]);

const COLOR_TEXTURE_TOKENS = new Set([
  "diffuse",
  "diffusecolor",
  "basecolor",
  "albedo",
  "color",
  "col",
  "bc",
]);

function texturePathTokens(path: string | undefined): string[] {
  if (!path) return [];
  const base = path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") ?? "";
  return base
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function findPrimaryColorAsset(telemetry: PipelineTelemetry): NtcAsset | null {
  const assets = telemetry.ntc_compressed_files;
  if (!Array.isArray(assets)) return null;
  const valid = assets.filter(
    (asset) =>
      Boolean(asset.original_path) &&
      !asset.error &&
      !String(asset.status || "")
        .toLowerCase()
        .includes("skipped"),
  );
  if (valid.length === 0) return null;

  const isNonColor = (a: NtcAsset) =>
    texturePathTokens(a.original_path).some((t) =>
      NON_COLOR_TEXTURE_TOKENS.has(t),
    );
  const isExplicitColor = (a: NtcAsset) =>
    texturePathTokens(a.original_path).some((t) => COLOR_TEXTURE_TOKENS.has(t));

  return (
    valid.find((a) => !isNonColor(a) && isExplicitColor(a)) ||
    valid.find((a) => !isNonColor(a)) ||
    null
  );
}

function findQualityAsset(telemetry: PipelineTelemetry): NtcAsset | null {
  const colorAsset = findPrimaryColorAsset(telemetry);
  if (colorAsset) return colorAsset;
  const assets = telemetry.ntc_compressed_files;
  if (!Array.isArray(assets)) return null;
  return (
    assets.find(
      (asset) =>
        asset.original_path &&
        !asset.error &&
        !String(asset.status || "")
          .toLowerCase()
          .includes("skipped"),
    ) || null
  );
}

function localFileUrl(path: string): string {
  return `${LOCAL_FILE_ENDPOINT}${encodeURIComponent(toHostPath(path))}`;
}

function toHostPath(path: string): string {
  if (!path) return "";
  const trimmed = path.replace(/^file:\/\//i, "");
  const workspacePrefix = "/tmp/workspace/";
  const windowsWorkspacePrefix = "\\tmp\\workspace\\";

  // Container workspace paths are resolved by the Go preview server.
  if (trimmed.startsWith(workspacePrefix)) return trimmed;
  if (trimmed.startsWith(windowsWorkspacePrefix)) {
    return trimmed.replace(/\\/g, "/");
  }
  if (isWindowsAbsolute(trimmed) || trimmed.startsWith("/")) return trimmed;
  if (currentModelDir)
    return `${currentModelDir}${trimmed.replace(/\//g, "\\")}`;
  return trimmed;
}

function getDirectory(path: string): string {
  const slash = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  if (slash < 0) return "";
  return `${path.slice(0, slash)}${path.includes("\\") ? "\\" : "/"}`;
}

function isWindowsAbsolute(path: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(path) || path.startsWith("\\\\");
}

function getExt(path: string): string {
  const dot = path.lastIndexOf(".");
  return dot >= 0 ? path.slice(dot).toLowerCase() : "";
}

function isMeshRenderable(path: string): boolean {
  return [".glb", ".gltf"].includes(getExt(path));
}

function isSplatAsset(path: string): boolean {
  return [".splat", ".ply"].includes(getExt(path));
}

function isUSDAsset(path: string): boolean {
  return [".usd", ".usdc", ".usda", ".usdz"].includes(getExt(path));
}

function isSupportedAsset(path: string): boolean {
  return isUSDAsset(path) || isMeshRenderable(path) || isSplatAsset(path);
}

let boqHudVisible = false;

function setBoqHudVisible(visible: boolean): void {
  if (!BOQ_UI_ENABLED) {
    boqHudVisible = false;
    return;
  }
  boqHudVisible = visible;
  const hud = document.getElementById("boq-hud");
  const btn = document.getElementById("btn-boq-hud");
  const inlineBtn = document.getElementById("btn-boq-hud-inline");
  if (hud) hud.hidden = !visible;
  if (btn) btn.classList.toggle("active", visible);
  if (inlineBtn) inlineBtn.classList.toggle("active", visible);
  if (visible) renderBoqHudContent(currentBoQReport);
}

function renderBoqHudContent(rep: any): void {
  const body = document.getElementById("boq-hud-body");
  if (!body) return;
  const isPl = IntLayer.currentLang === "pl";

  const floor = Number(rep?.total_floor_area_m2 ?? 0);
  const wall = Number(rep?.total_wall_area_m2 ?? 0);
  const ceiling = Number(rep?.total_ceiling_area_m2 ?? 0);
  const mesh = Number(rep?.total_surface_area_m2 ?? 0);
  const subtotal = Number(rep?.subtotal_pln ?? 0);
  const grandTotal = Number(rep?.estimated_total_pln ?? 0);

  const footer = isPl
    ? `<strong>Koszt</strong> = m² × stawka (+10%)<br>nieznany / OK = <strong>0 PLN</strong>` +
      (subtotal > 0 ? `<br>Razem: <strong>${Math.round(grandTotal).toLocaleString()} PLN</strong>` : "")
    : `<strong>Cost</strong> = m² × rate (+10%)<br>unknown / OK = <strong>0 PLN</strong>` +
      (subtotal > 0 ? `<br>Total: <strong>${Math.round(grandTotal).toLocaleString()} PLN</strong>` : "");

  body.innerHTML = `
    <div class="boq-math-grid">
      <div class="boq-math-pill" title="n_y ≥ 0.65"><span>${IntLayer.t.zoneFloorShort}</span><strong>${floor.toFixed(1)} m²</strong></div>
      <div class="boq-math-pill" title="|n_y| ≤ 0.45"><span>${IntLayer.t.zoneWallsShort}</span><strong>${wall.toFixed(1)} m²</strong></div>
      <div class="boq-math-pill" title="n_y ≤ -0.65"><span>${IntLayer.t.zoneCeilingShort}</span><strong>${ceiling.toFixed(1)} m²</strong></div>
      <div class="boq-math-pill" title="Σ 3D"><span>3D Σ</span><strong>${mesh.toFixed(1)} m²</strong></div>
    </div>
    <div class="boq-formula-box">${footer}</div>
  `;
}

function formatZoneDisplayLabel(rawLabel?: string, id?: string): string {
  const lbl = (rawLabel || id || "zone").trim();
  const low = lbl.toLowerCase();
  if (
    lbl === "Main Scan Zone" ||
    lbl === "Main Zone" ||
    lbl === "Główna strefa skanu" ||
    lbl === "Główna strefa" ||
    lbl === "Scan Envelope" ||
    low.startsWith("zone jan") ||
    low.includes("poly")
  ) {
    return IntLayer.t.mainScanZoneLabel;
  }
  return lbl;
}

function formatZoneMetaLine(z: BuildingZone, _status: string): string {
  const parts: string[] = [];
  if (typeof z.floor_area_m2 === "number" && z.floor_area_m2 > 0) {
    parts.push(`${IntLayer.t.zoneFloorShort} ${z.floor_area_m2.toFixed(1)} m²`);
  }
  if (typeof z.wall_area_m2 === "number" && z.wall_area_m2 > 0) {
    parts.push(`${IntLayer.t.zoneWallsShort} ${z.wall_area_m2.toFixed(1)} m²`);
  } else if (typeof z.surface_area_m2 === "number" && z.surface_area_m2 > 0) {
    parts.push(`${z.surface_area_m2.toFixed(1)} m²`);
  }
  if (!parts.length) {
    parts.push(`${z.prim_count ?? 0} ${IntLayer.t.zonePrims}`);
  }
  return parts.join(", ");
}

function priorityBadgeCls(prio?: string): string {
  switch ((prio || "").toUpperCase()) {
    case "P1":
      return "p1";
    case "P2":
      return "p2";
    case "OK":
      return "ok";
    default:
      return "p3";
  }
}

function renderZonesList(zones: BuildingZone[]): void {
  activeZonesState = zones;
  const list = getEl<HTMLDivElement>("zones-list");
  if (!zones.length) {
    list.innerHTML = `<div class="measure-hint" data-i18n="zonesEmpty">${IntLayer.t.zonesEmpty}</div>`;
    renderBoQPanel(null);
    return;
  }

  // Preserve unsaved status selections across language switches
  const liveStatuses = new Map<string, string>();
  list
    .querySelectorAll<HTMLSelectElement>("[data-zone-status]")
    .forEach((sel) => {
      const id = sel.getAttribute("data-zone-status");
      if (id) liveStatuses.set(id, sel.value);
    });

  list.innerHTML = zones
    .map((z) => {
      const id = z.id || "zone";
      const label = formatZoneDisplayLabel(z.label, id);
      const status = liveStatuses.get(id) || z.status || "unknown";
      z.status = status;
      const prio = z.priority || (status === "replace" ? "P1" : status === "repair" ? "P2" : status === "ok" ? "OK" : "P3");
      const safeId = escapeHtml(id);
      const safeLabel = escapeHtml(label);
      const isHighlighted = activeHighlightedZoneId === id;
      return `<div class="measure-row clickable${isHighlighted ? " zone-active" : ""}" data-zone-id="${safeId}" title="${escapeHtml(IntLayer.t.zoneFocusHint)}">
        <div style="flex:1;min-width:120px;">
          <div style="display:flex;align-items:center;flex-wrap:wrap;gap:2px;">
            <span class="prio-badge ${priorityBadgeCls(prio)}" data-zone-prio="${safeId}">${escapeHtml(prio)}</span>
            <strong>${safeLabel}</strong>
          </div>
          <div class="measure-hint" style="font-size:0.74rem;margin-top:2px;" data-zone-meta="${safeId}">${escapeHtml(formatZoneMetaLine(z, status))}</div>
        </div>
        <select id="zone-status-${safeId}" name="zone-status-${safeId}" aria-label="${safeLabel}" data-zone-status="${safeId}" class="technical-select" style="width:auto;min-width:112px;padding:7px 10px;font-size:0.78rem;">
          <option value="unknown"${status === "unknown" ? " selected" : ""}>${IntLayer.t.zoneStatusUnknown}</option>
          <option value="ok"${status === "ok" ? " selected" : ""}>${IntLayer.t.zoneStatusOk}</option>
          <option value="repair"${status === "repair" ? " selected" : ""}>${IntLayer.t.zoneStatusRepair}</option>
          <option value="replace"${status === "replace" ? " selected" : ""}>${IntLayer.t.zoneStatusReplace}</option>
        </select>
      </div>`;
    })
    .join("");

  list.querySelectorAll<HTMLElement>("[data-zone-id]").forEach((row) => {
    row.addEventListener("click", (ev) => {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === "SELECT" || target.tagName === "OPTION")) {
        return;
      }
      const id = row.getAttribute("data-zone-id") || "";
      if (!id) return;
      if (activeHighlightedZoneId === id) {
        activeHighlightedZoneId = "";
        clearZoneHighlight();
        row.classList.remove("zone-active");
        return;
      }
      activeHighlightedZoneId = id;
      list
        .querySelectorAll<HTMLElement>("[data-zone-id]")
        .forEach((r) => r.classList.toggle("zone-active", r === row));
      const zone = zones.find((z) => (z.id || "zone") === id);
      if (zone) {
        if (activeMode !== "mesh") {
          void switchTab("mesh").then(() => highlightZone3D(zone));
        } else {
          highlightZone3D(zone);
        }
      }
    });
  });

  list
    .querySelectorAll<HTMLSelectElement>("[data-zone-status]")
    .forEach((sel) => {
      sel.addEventListener("change", () => {
        const id = sel.getAttribute("data-zone-status") || "";
        const nextStatus = sel.value;
        const zone = zones.find((z) => (z.id || "zone") === id);
        if (zone) {
          zone.status = nextStatus;
          if (activeHighlightedZoneId === id && activeMode === "mesh") {
            highlightZone3D(zone);
          }
        }
        const meta = list.querySelector<HTMLElement>(
          `[data-zone-meta="${CSS.escape(id)}"]`,
        );
        if (meta && zone) {
          meta.textContent = formatZoneMetaLine(zone, nextStatus);
        }
        void refreshTwinBoQ();
      });
    });

  void refreshTwinBoQ();
}

function buildBoQPayload(): string {
  const repairRate = Number(
    (document.getElementById("boq-repair-rate") as HTMLInputElement | null)?.value || 180,
  );
  const replaceRate = Number(
    (document.getElementById("boq-replace-rate") as HTMLInputElement | null)?.value || 460,
  );
  const areaBasis =
    (document.getElementById("boq-basis") as HTMLSelectElement | null)?.value || "floor";
  const twinDir = String(currentTelemetryData?.twin_dir || "");
  const mpu = Number(currentTelemetryData?.twin_manifest?.meters_per_unit || 1);
  return JSON.stringify({
    asset_name: currentAbsolutePath || "building_twin",
    twin_dir: twinDir,
    language: IntLayer.currentLang,
    area_basis: areaBasis,
    repair_rate_pln_m2: repairRate > 0 ? repairRate : 180,
    replace_rate_pln_m2: replaceRate > 0 ? replaceRate : 460,
    meters_per_unit: mpu > 0 ? mpu : 1,
    zones: activeZonesState,
    annotations: getPinNotes(),
    measurements: getMeasurements(),
    telemetry: currentTelemetryData || null,
  });
}

async function refreshTwinBoQ(): Promise<void> {
  // Parked with UI — keep call sites; no-op until BOQ_UI_ENABLED.
  if (!BOQ_UI_ENABLED) return;
  if (!activeZonesState.length) {
    currentBoQReport = null;
    renderBoQPanel(null);
    return;
  }
  try {
    const raw = await ComputeTwinBoQ(buildBoQPayload());
    const rep = safeJsonParse<any>(raw);
    if (!rep) return;
    currentBoQReport = rep;
    if (Array.isArray(rep.items)) {
      for (const it of rep.items) {
        const zid = String(it.zone_id || "");
        const zone = activeZonesState.find((z) => (z.id || "zone") === zid);
        if (zone) {
          zone.priority = String(it.priority || "P3");
          zone.priority_score = Number(it.priority_score || 0);
          if (!zone.floor_area_m2 && typeof it.floor_area_m2 === "number") {
            zone.floor_area_m2 = it.floor_area_m2;
          }
          if (!zone.wall_area_m2 && typeof it.wall_area_m2 === "number") {
            zone.wall_area_m2 = it.wall_area_m2;
          }
          if (!zone.ceiling_area_m2 && typeof it.ceiling_area_m2 === "number") {
            zone.ceiling_area_m2 = it.ceiling_area_m2;
          }
          if (!zone.surface_area_m2 && typeof it.surface_area_m2 === "number") {
            zone.surface_area_m2 = it.surface_area_m2;
          }
          if (!zone.volume_m3 && typeof it.volume_m3 === "number") {
            zone.volume_m3 = it.volume_m3;
          }
        }
        const badge = document.querySelector<HTMLElement>(
          `[data-zone-prio="${CSS.escape(zid)}"]`,
        );
        if (badge && it.priority) {
          badge.className = `prio-badge ${priorityBadgeCls(String(it.priority))}`;
          badge.textContent = String(it.priority);
        }
        const meta = document.querySelector<HTMLElement>(
          `[data-zone-meta="${CSS.escape(zid)}"]`,
        );
        if (meta && zone) {
          meta.textContent = formatZoneMetaLine(zone, zone.status || "unknown");
        }
      }
    }
    renderBoQPanel(rep);
  } catch (e) {
    console.warn("[Nequ3D] ComputeTwinBoQ skipped", e);
  }
}

function renderBoQPanel(rep: any): void {
  const badge = document.getElementById("boq-total-badge");
  const summary = document.getElementById("boq-summary");
  const itemsEl = document.getElementById("boq-items-list");
  if (boqHudVisible) renderBoqHudContent(rep);
  if (!badge || !summary || !itemsEl) return;

  if (!rep || !Array.isArray(rep.items) || !rep.items.length) {
    badge.className = "simready-badge ok";
    badge.textContent = "0 PLN";
    summary.innerHTML = "";
    itemsEl.innerHTML = `<div class="measure-hint" data-i18n="zonesEmpty">${IntLayer.t.zonesEmpty}</div>`;
    return;
  }

  const totalPln = Number(rep.estimated_total_pln || 0);
  const p1 = Number(rep.p1_count || 0);
  badge.className = `simready-badge ${p1 > 0 ? "warn" : "ok"}`;
  badge.textContent = `${Math.round(totalPln).toLocaleString()} PLN`;

  const activeArea = Number(rep.active_renovation_area_m2 || 0);
  const totalBasis = Number(rep.total_basis_area_m2 || rep.total_floor_area_m2 || 0);
  summary.innerHTML = `
    <div class="boq-kpi-box">
      <span class="boq-kpi-lbl">${IntLayer.t.boqActiveArea}</span>
      <span class="boq-kpi-val">${activeArea.toFixed(1)} / ${totalBasis.toFixed(1)} m²</span>
    </div>
    <div class="boq-kpi-box">
      <span class="boq-kpi-lbl">${IntLayer.t.boqTotalCost}</span>
      <span class="boq-kpi-val">${totalPln.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })} PLN</span>
    </div>
  `;

  const pricedItems = rep.items.filter(
    (it: any) => Number(it.estimated_cost_pln || 0) > 0,
  );
  itemsEl.innerHTML = pricedItems
    .map((it: any) => {
      const prio = String(it.priority || "P3");
      const cost = Number(it.estimated_cost_pln || 0);
      const basisArea = Number(it.basis_area_m2 || 0);
      const rate = Number(it.unit_rate_pln_m2 || 0);
      const rightLabel = `${basisArea.toFixed(1)} × ${Math.round(rate)} = ${Math.round(cost).toLocaleString()} PLN`;
      return `<div class="boq-item-row">
        <div class="boq-item-head">
          <span><span class="prio-badge ${priorityBadgeCls(prio)}">${escapeHtml(prio)}</span><strong>${escapeHtml(formatZoneDisplayLabel(String(it.label || ""), String(it.zone_id || "")))}</strong></span>
          <span style="color:var(--accent-teal);font-weight:700;white-space:nowrap;">${escapeHtml(rightLabel)}</span>
        </div>
      </div>`;
    })
    .join("");
}

async function exportTwinBoQReport(): Promise<void> {
  if (!BOQ_UI_ENABLED) return;
  const btn = getEl<HTMLButtonElement>("btn-export-boq");
  const statusEl = getEl<HTMLDivElement>("boq-export-status");
  if (!activeZonesState.length) return;
  btn.disabled = true;
  btn.innerHTML = `<span>${IntLayer.t.boqExporting}</span>`;
  try {
    const raw = await ExportRenovationReport(buildBoQPayload());
    const rep = safeJsonParse<any>(raw);
    if (rep) {
      currentBoQReport = rep;
      renderBoQPanel(rep);
      const mdPath = shortenStepPath(String(rep.markdown_path || ""));
      const csvPath = shortenStepPath(String(rep.csv_path || ""));
      const shortSha = rep.report_sha256 ? `  sha256 ${String(rep.report_sha256).slice(0, 10)}…` : "";
      statusEl.textContent = `${IntLayer.t.boqExportOk}: ${mdPath} + ${csvPath}${shortSha}`;
    }
  } catch (e) {
    statusEl.textContent = String(e);
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<span data-i18n="boqExportBtn">${IntLayer.t.boqExportBtn}</span>`;
  }
}

async function saveTwinAnnotations(): Promise<void> {
  const status = getEl<HTMLDivElement>("twin-save-status");
  const twinDir = String(currentTelemetryData?.twin_dir || "");
  if (!twinDir) {
    status.innerHTML = `<span data-i18n="saveTwinFail">${IntLayer.t.saveTwinFail}</span>`;
    return;
  }
  const zoneSelects = Array.from(
    document.querySelectorAll<HTMLSelectElement>("[data-zone-status]"),
  );
  const zones = zoneSelects.map((el) => {
    const id = el.getAttribute("data-zone-status") || "";
    const existing = activeZonesState.find((z) => (z.id || "zone") === id);
    return {
      ...existing,
      id,
      status: el.value,
    };
  });
  try {
    const result = await SaveTwinAnnotations(
      JSON.stringify({
        twin_dir: twinDir,
        measurements: getMeasurements(),
        zones,
        detections: lastDetections,
        annotations: getPinNotes(),
      }),
    );
    const parsed = safeJsonParse<{
      twin_manifest_path?: string;
      status?: string;
      sha256?: string;
    }>(result);
    const path =
      parsed?.twin_manifest_path ||
      String(currentTelemetryData?.twin_manifest_path || twinDir);
    const hash = parsed?.sha256 ? `  sha256 ${parsed.sha256.slice(0, 12)}…` : "";
    status.innerHTML = `<span data-i18n="saveTwinOk">${IntLayer.t.saveTwinOk}</span>: ${escapeHtml(path)}${escapeHtml(hash)}`;
    void refreshTwinEventsTimeline();
    renderPinList(getPinNotes());
  } catch (e) {
    status.innerHTML = `<span data-i18n="saveTwinFail">${IntLayer.t.saveTwinFail}</span>: ${escapeHtml(String(e))}`;
  }
}

async function captureViewerImage(): Promise<string> {
  const viewerId =
    activeMode === "quality"
      ? "viewer-ntc"
      : activeMode === "hybrid"
        ? "viewer-hybrid-mesh"
        : "viewer-usd";
  const viewer = getEl<any>(viewerId);
  if (viewer && typeof viewer.toBlob === "function") {
    try {
      const blob = await viewer.toBlob();
      if (blob && blob.size > 256) {
        return await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result || ""));
          reader.readAsDataURL(blob);
        });
      }
    } catch {
      /* fall through to canvas */
    }
  }
  if (viewer?.shadowRoot) {
    const canvas = viewer.shadowRoot.querySelector("canvas") as
      | HTMLCanvasElement
      | null;
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      return canvas.toDataURL("image/jpeg", 0.85);
    }
  }
  return "";
}

async function runLocateFromViewer(): Promise<void> {
  if (!LOCATE_UI_ENABLED) return;
  const list = getEl<HTMLDivElement>("locate-list");
  const btn = getEl<HTMLButtonElement>("btn-locate");
  btn.disabled = true;
  list.innerHTML = `<div class="measure-hint">${IntLayer.t.locateRunning}</div>
    <div class="measure-hint" style="margin-top:4px;">${IntLayer.t.locateGpuWarn}</div>`;
  try {
    if (activeMode === "splat") {
      throw new Error(
        IntLayer.currentLang === "pl"
          ? "Lokalizacja działa na widoku Siatka / Hybryda (nie czysty 3DGS)."
          : "Locate works on Mesh / Hybrid view (not pure 3DGS).",
      );
    }
    const image = await captureViewerImage();
    if (!image) throw new Error("viewer snapshot unavailable");
    const prompt =
      getEl<HTMLInputElement>("locate-prompt").value.trim() || "lamp";
    const raw = await LocateObjects(image, prompt);
    lastDetections = JSON.parse(raw);
    const payload = lastDetections as {
      detections?: Array<Record<string, unknown>>;
      message?: string;
    };
    const detections = payload?.detections || [];
    const apiMsg = String(payload?.message || "").trim();
    if (!detections.length) {
      list.innerHTML = `<div class="measure-hint">${IntLayer.t.locateEmpty}</div>
        <div class="measure-hint" style="margin-top:4px;">${escapeHtml(
          apiMsg ||
            (IntLayer.currentLang === "pl"
              ? "Spróbuj: lamp / window (EN) i wyraźny widok siatki."
              : "Try: lamp / window and a clear mesh view."),
        )}</div>`;
      return;
    }
    list.innerHTML = detections
      .map(
        (d) =>
          `<div class="measure-row"><strong>${escapeHtml(String(d.label || "obj"))}</strong><span>${Number(d.confidence || 0).toFixed(2)}</span></div>`,
      )
      .join("");
  } catch (e) {
    const msg = String(e);
    const locateDown =
      msg.includes("Connection refused") ||
      msg.includes("LocateAnything on :8000");
    list.innerHTML = "";
    const err = document.createElement("div");
    err.className = "measure-hint";
    err.style.color = "var(--danger, #c44)";
    err.textContent = locateDown
      ? IntLayer.currentLang === "pl"
        ? "Usługa LocateAnything (:8000) nie działa. Uruchom: task run-all-locate"
        : "LocateAnything (:8000) is down. Start: task run-all-locate"
      : msg;
    list.appendChild(err);
  } finally {
    btn.disabled = false;
  }
}

function unwrapWailsPayload(event: unknown): unknown {
  const data = (event as { data?: unknown } | null)?.data;
  // Wails may deliver a single string arg as data itself OR as data[0].
  // Indexing a string (data[0]) yields the first character — that broke agent steps.
  if (Array.isArray(data)) return data.length <= 1 ? data[0] : data;
  if (data !== undefined) return data;
  return event;
}

function shortenStepPath(detail: string): string {
  const trimmed = detail.trim();
  if (!trimmed || (!trimmed.includes("\\") && !trimmed.includes("/"))) {
    return trimmed;
  }
  if (/\.[A-Za-z0-9]{1,8}$/.test(trimmed)) {
    const parts = trimmed.split(/[\\/]/);
    const base = parts[parts.length - 1];
    if (base) return base;
  }
  return trimmed;
}

function formatAgentToolLabel(tool: string): string {
  const isPl = IntLayer.currentLang === "pl";
  const map: Record<string, [string, string]> = {
    plan: ["Plan", "Plan"],
    read_manifest: ["Read manifest", "Odczyt manifestu"],
    estimate_boq: ["BoQ & priorities", "Przedmiar BoQ"],
    process_model: ["Process model", "Przetwarzanie modelu"],
    locate_objects: ["Locate objects", "Detekcja obiektów"],
    advice: ["AI summary", "Rekomendacja AI"],
    verify_faithfulness: ["Faithfulness eval", "Weryfikacja wierności"],
    save_annotations: ["Save annotations", "Zapis adnotacji"],
    agent: ["Agent", "Agent"],
  };
  const pair = map[tool];
  return pair ? (isPl ? pair[1] : pair[0]) : tool;
}

function formatAgentStatus(status: string): string {
  const isPl = IntLayer.currentLang === "pl";
  switch (status.toLowerCase()) {
    case "running":
      return isPl ? "w toku" : "running";
    case "ok":
      return isPl ? "gotowe" : "done";
    case "error":
      return isPl ? "błąd" : "error";
    case "skipped":
      return isPl ? "pominięto" : "skipped";
    default:
      return status;
  }
}

function formatAgentDetail(detail: string): string {
  const isPl = IntLayer.currentLang === "pl";
  if (!isPl) return detail;
  const exact: Record<string, string> = {
    "twin_manifest": "manifest bliźniaka 3D",
    "manifest loaded": "manifest wczytany",
    "ollama": "model Ollama",
    "advice ready": "podsumowanie gotowe",
    "offline fallback (Ollama unavailable)": "tryb offline (brak Ollama)",
  };
  return exact[detail] || detail;
}

function appendAgentStep(raw: unknown): void {
  const log = getEl<HTMLDivElement>("agent-log");
  let step: { tool?: string; status?: string; detail?: string } = {};
  try {
    if (typeof raw === "string") {
      step = JSON.parse(raw);
    } else if (raw && typeof raw === "object") {
      const record = raw as Record<string, unknown>;
      step = {
        tool: String(record.tool ?? record.Tool ?? ""),
        status: String(record.status ?? record.Status ?? ""),
        detail: String(record.detail ?? record.Detail ?? ""),
      };
    } else {
      step = { detail: String(raw) };
    }
  } catch {
    step = { detail: String(raw) };
  }
  const tool = step.tool?.trim() || "step";
  const status = step.status?.trim() || "…";
  let detail = formatAgentDetail(shortenStepPath(step.detail || ""));
  if (detail.length > 180) detail = `${detail.slice(0, 177)}…`;

  if (log.querySelector("[data-i18n='agentEmpty']")) log.innerHTML = "";

  const statusNorm = status.toLowerCase();
  const pillState =
    statusNorm === "running" ||
    statusNorm === "error" ||
    statusNorm === "skipped"
      ? statusNorm
      : "ok";

  // Compact inline pill per tool (updated in place without taking half the sidebar)
  let pill = log.querySelector<HTMLDivElement>(
    `[data-agent-tool="${CSS.escape(tool)}"]`,
  );
  if (!pill) {
    pill = document.createElement("div");
    pill.className = `agent-pill ${pillState}`;
    pill.setAttribute("data-agent-tool", tool);
    const dot = document.createElement("span");
    dot.className = "agent-dot";
    const title = document.createElement("strong");
    const meta = document.createElement("span");
    pill.append(dot, title, meta);
    log.appendChild(pill);
  } else {
    pill.className = `agent-pill ${pillState}`;
  }

  const title = pill.querySelector("strong")!;
  const meta = pill.querySelector("span:last-child")!;
  pill.setAttribute("data-agent-status", status);
  title.textContent = formatAgentToolLabel(tool);
  meta.textContent = formatAgentStatus(status);
  pill.title = detail ? `${title.textContent}: ${detail}` : title.textContent;
}

function retranslateAgentPills(): void {
  document
    .querySelectorAll<HTMLDivElement>("#agent-log [data-agent-tool]")
    .forEach((pill) => {
      const tool = pill.getAttribute("data-agent-tool") || "";
      const st = pill.getAttribute("data-agent-status") || "";
      const title = pill.querySelector("strong");
      const meta = pill.querySelector("span:last-child");
      if (title && tool) title.textContent = formatAgentToolLabel(tool);
      if (meta && st) meta.textContent = formatAgentStatus(st);
    });
}

async function runRenovationAgent(): Promise<void> {
  const btn = getEl<HTMLButtonElement>("btn-agent");
  getEl<HTMLDivElement>("agent-log").innerHTML = "";
  btn.disabled = true;
  btn.innerHTML = `<span>${IntLayer.t.agentRunning}</span>`;
  try {
    const selectedModel = getSelectedModel();
    const locatePrompt = LOCATE_UI_ENABLED
      ? (document.getElementById("locate-prompt") as HTMLInputElement | null)
          ?.value.trim() || ""
      : "";
    const image =
      isVisionModelChoice(selectedModel) || locatePrompt.length > 0
        ? await captureViewerImage()
        : "";
    const result = await RunRenovationAgent(
      JSON.stringify({
        goal: "Prioritize building renovation zones from the Reality Scan twin.",
        model: selectedModel,
        language: IntLayer.currentLang === "pl" ? "Polish" : "English",
        asset_path: currentAbsolutePath,
        bpp: currentBpp,
        steps: currentSteps,
        telemetry: currentRawTelemetry || "",
        image_base64: image,
        locate_prompt: locatePrompt,
      }),
    );
    const parsed = JSON.parse(result);
    if (parsed.telemetry) {
      const rawTelemetry =
        typeof parsed.telemetry === "string"
          ? parsed.telemetry
          : JSON.stringify(parsed.telemetry);
      currentRawTelemetry = rawTelemetry;
      currentTelemetryData = parseTelemetry(rawTelemetry);
      const nextZones = enrichZonesFromViewer(
        getEl("viewer-usd"),
        ((currentTelemetryData?.zones as BuildingZone[]) || []).slice(),
        resolveTelemetryUpAxis(currentTelemetryData),
      );
      renderZonesList(nextZones);
    }
    if (parsed.boq) {
      currentBoQReport = parsed.boq;
      renderBoQPanel(parsed.boq);
    }
    if (parsed.advice) {
      const cleanedAdvice = stripAiPreamble(String(parsed.advice));
      getEl<HTMLDivElement>("ai-output").innerHTML =
        `<div class="ai-insight-card">${formatMarkdown(cleanedAdvice)}</div>`;
      if (parsed.faithfulness) {
        currentFaithfulness = parsed.faithfulness;
        renderFaithfulnessCard(parsed.faithfulness);
      } else if (currentRawTelemetry) {
        try {
          const evalRaw = await EvaluateAdviceFaithfulness(
            cleanedAdvice,
            currentRawTelemetry,
            IntLayer.currentLang,
          );
          const rep = safeJsonParse<any>(evalRaw);
          if (rep) {
            currentFaithfulness = rep;
            renderFaithfulnessCard(rep);
          }
        } catch {
          /* ignore */
        }
      }
    }
  } catch (e) {
    appendAgentStep({ tool: "agent", status: "error", detail: String(e) });
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<span data-i18n="agentBtn">${IntLayer.t.agentBtn}</span>`;
  }
}

type RenovationPlanData = {
  schema_version: number;
  generated_at: string;
  asset_name: string;
  language: string;
  scope: string;
  model_used: string;
  summary: string;
  estimated_days: number;
  floor_area_m2: number;
  wall_area_m2: number;
  ceiling_area_m2: number;
  estimated_total_pln: number;
  currency: string;
  stages: Array<{
    order: number;
    key: string;
    title: string;
    summary: string;
    tasks: Array<{
      id: string;
      title: string;
      action: string;
      kind: string;
      priority: string;
      pin_refs: number[];
      zone_ref?: string;
      estimated_hours: number;
    }>;
  }>;
  fitouts?: FitoutModule[];
  ignored_pin_ids?: number[];
  domain_notice?: string;
  grounding: {
    score_pct: number;
    verdict: string;
    valid_pin_refs: number;
    invalid_pin_refs: number;
    referenced_pins: number;
    total_pins: number;
  };
};

let currentRenovationPlan: RenovationPlanData | null = null;

async function generateRenovationPlan(): Promise<void> {
  const btn = getEl<HTMLButtonElement>("btn-generate-plan");
  const exportBtn = getEl<HTMLButtonElement>("btn-export-plan");
  const out = getEl<HTMLDivElement>("plan-output");
  const statusEl = getEl<HTMLDivElement>("plan-export-status");
  const pins = getPinNotes();
  const zones = activeZonesState.length
    ? activeZonesState
    : ((currentTelemetryData?.zones as BuildingZone[]) || []);

  if (!currentAbsolutePath && !pins.length && !zones.length) {
    out.innerHTML = `<div class="measure-hint">${escapeHtml(IntLayer.t.planEmpty)}</div>`;
    return;
  }

  btn.disabled = true;
  exportBtn.disabled = true;
  statusEl.textContent = "";
  btn.innerHTML = `<span>${escapeHtml(IntLayer.t.planGenerating)}</span>`;

  try {
    const scope = getEl<HTMLSelectElement>("plan-scope").value || "full";
    const notes = getEl<HTMLInputElement>("plan-notes").value.trim();
    const selectedModel = getSelectedModel();
    let image = "";
    if (isVisionModelChoice(selectedModel)) {
      try {
        image = await captureViewerImage();
      } catch {
        image = "";
      }
    }

    const boqBase = JSON.parse(buildBoQPayload());
    const bounds = readRoomFloorBounds(document.getElementById("viewer-usd"));
    const payload = {
      ...boqBase,
      asset_name: currentAbsolutePath
        ? currentAbsolutePath.split(/[/\\]/).pop() || "building_twin"
        : "building_twin",
      asset_path: currentAbsolutePath,
      language: IntLayer.currentLang,
      model: selectedModel,
      scope,
      notes,
      image_base64: image,
      room_extents: bounds
        ? {
            min_x: bounds.minX,
            max_x: bounds.maxX,
            min_z: bounds.minZ,
            max_z: bounds.maxZ,
            floor_y: bounds.floorY,
          }
        : undefined,
      zones,
    };

    const raw = await GenerateRenovationPlan(JSON.stringify(payload));
    const parsed = JSON.parse(raw) as RenovationPlanData;
    const userDrawn = fitoutModules.filter((m) => m.source === "user");
    const aiProposed = (parsed.fitouts || []).map((f) => ({
      ...f,
      clearance: (f.clearance === "tight" ? "tight" : "ok") as "ok" | "tight",
      source: "ai" as const,
    }));
    fitoutModules = [...userDrawn, ...aiProposed];
    parsed.fitouts = fitoutModules.slice();
    persistFitoutsForCurrentAsset();
    renderFitoutList();
    currentRenovationPlan = parsed;
    renderRenovationPlan(parsed);
    refreshLayout2DOverlay();
    exportBtn.disabled = false;
  } catch (e) {
    out.innerHTML = `<div class="measure-hint" style="color:#ef4444;">${escapeHtml(String(e))}</div>`;
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<span data-i18n="planGenerateBtn">${escapeHtml(IntLayer.t.planGenerateBtn)}</span>`;
  }
}

function renderRenovationPlan(plan: RenovationPlanData | null): void {
  const out = getEl<HTMLDivElement>("plan-output");
  if (!plan || !plan.stages?.length) {
    out.innerHTML = `<div class="measure-hint" data-i18n="planEmpty">${escapeHtml(IntLayer.t.planEmpty)}</div>`;
    return;
  }

  const groundingVerdict =
    plan.grounding.verdict === "faithful"
      ? IntLayer.t.faithFaithful
      : plan.grounding.verdict === "warning"
        ? IntLayer.t.faithWarning
        : IntLayer.t.faithHallucinated;

  const domainBannerHtml = plan.domain_notice
    ? `<div class="domain-warn-banner">${escapeHtml(plan.domain_notice)}</div>`
    : "";

  const summaryHtml = `
    ${domainBannerHtml}
    <div class="plan-summary-card">
      <div>${escapeHtml(plan.summary)}</div>
      <div class="plan-kpis">
        <span class="plan-kpi">${plan.floor_area_m2.toFixed(1)} m²</span>
        <span class="plan-kpi">${plan.estimated_days.toFixed(1)} ${escapeHtml(IntLayer.t.planDaysUnit)}</span>
        <span class="plan-kpi">AI Grounding: ${plan.grounding.score_pct}% ${escapeHtml(groundingVerdict)}</span>
      </div>
    </div>`;

  const stagesHtml = plan.stages
    .map((st) => {
      const tasksHtml = st.tasks
        .map((t) => {
          const prioCls = t.priority.toLowerCase();
          const refsHtml = (t.pin_refs || [])
            .map(
              (pid) =>
                `<button type="button" class="plan-pin-btn" data-plan-pin="${pid}" title="Focus P${pid}">P${pid}</button>`,
            )
            .join("");
          return `
            <div class="plan-task-row">
              <div class="plan-task-top">
                <span class="prio-badge ${escapeHtml(prioCls)}">${escapeHtml(t.priority)}</span>
                <span style="flex:1;min-width:0;">${escapeHtml(t.title)}</span>
                <span style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);">${t.estimated_hours.toFixed(1)}h</span>
              </div>
              <div class="plan-task-action">${escapeHtml(t.action)}</div>
              ${refsHtml ? `<div class="plan-pin-refs">${refsHtml}</div>` : ""}
            </div>`;
        })
        .join("");

      return `
        <div class="plan-stage-card">
          <div class="plan-stage-head">
            <span>${st.order}. ${escapeHtml(st.title)}</span>
            <span style="color:var(--text-muted);font-size:0.68rem;">${st.tasks.length}</span>
          </div>
          <div class="plan-stage-sub">${escapeHtml(st.summary)}</div>
          ${tasksHtml}
        </div>`;
    })
    .join("");

  const fitouts = plan.fitouts || [];
  const fitoutsHtml = fitouts.length
    ? `
      <div class="plan-stage-card">
        <div class="plan-stage-head">
          <span>${escapeHtml(IntLayer.t.fitoutSectionTitle)}</span>
          <button type="button" class="plan-pin-btn" id="btn-plan-show-2d">${escapeHtml(IntLayer.t.layoutBtn)}</button>
        </div>
        ${fitouts
          .map((f) => {
            const clrTxt =
              f.clearance === "tight"
                ? IntLayer.t.fitoutClearanceTight
                : IntLayer.t.fitoutClearanceOk;
            const clrColor = f.clearance === "tight" ? "var(--accent-warm)" : "var(--accent-teal)";
            return `
              <div class="plan-task-row" style="flex-direction:row;align-items:center;justify-content:space-between;">
                <div style="min-width:0;">
                  <div style="font-size:0.75rem;font-weight:600;color:var(--text-main);">${escapeHtml(f.label)}</div>
                  <div style="font-family:var(--font-mono);font-size:0.68rem;color:${clrColor};">${f.width_m.toFixed(2)} × ${f.depth_m.toFixed(2)} m · ${escapeHtml(clrTxt)}</div>
                </div>
                <button type="button" class="measure-del-btn" data-fitout-del="${escapeHtml(f.id)}" title="Remove">&times;</button>
              </div>`;
          })
          .join("")}
      </div>`
    : "";

  out.innerHTML = summaryHtml + fitoutsHtml + stagesHtml;
  document.getElementById("btn-plan-show-2d")?.addEventListener("click", () => {
    void setLayout2DActive(true);
  });
  out.querySelectorAll<HTMLButtonElement>("[data-fitout-del]").forEach((delBtn) => {
    delBtn.addEventListener("click", () => {
      const id = delBtn.dataset.fitoutDel;
      if (id) removeFitoutModule(id);
    });
  });
  out.querySelectorAll<HTMLButtonElement>("[data-plan-pin]").forEach((pinBtn) => {
    pinBtn.addEventListener("click", () => {
      const id = Number(pinBtn.dataset.planPin);
      if (!Number.isFinite(id)) return;
      if (activeMode !== "mesh") {
        void switchTab("mesh").then(() => {
          focusPinNote(id);
        });
      } else {
        focusPinNote(id);
      }
    });
  });
}

let lastPlanExportFile: string | null = null;

function renderPlanExportStatus(): void {
  const statusEl = document.getElementById("plan-export-status");
  if (!statusEl || lastPlanExportFile === null) return;
  if (lastPlanExportFile === "") {
    statusEl.textContent = "";
    return;
  }
  statusEl.textContent = `${IntLayer.t.planExported}: ${lastPlanExportFile}`;
}

async function exportRenovationBrief(): Promise<void> {
  if (!currentRenovationPlan) return;
  const btn = getEl<HTMLButtonElement>("btn-export-plan");
  const statusEl = getEl<HTMLDivElement>("plan-export-status");
  btn.disabled = true;
  lastPlanExportFile = null;
  statusEl.textContent = "…";
  try {
    let snapshot = "";
    try {
      snapshot = await captureViewerImage();
      const layoutSvg = document.getElementById("layout-2d-overlay") as SVGSVGElement | null;
      snapshot = await compositeImageWithLayoutSVG(snapshot, layoutSvg);
    } catch {
      snapshot = "";
    }
    if (currentRenovationPlan) {
      currentRenovationPlan.fitouts = fitoutModules.slice();
    }
    const raw = await ExportRenovationBrief(
      JSON.stringify({
        plan: currentRenovationPlan,
        snapshot_base64: snapshot,
        language: IntLayer.currentLang,
      }),
    );
    const res = JSON.parse(raw) as { html_path?: string; markdown_path?: string };
    const shortName = (res.html_path || res.markdown_path || "").split(/[/\\]/).pop() || "";
    lastPlanExportFile = shortName || "brief";
    renderPlanExportStatus();
  } catch (e) {
    statusEl.textContent = `${IntLayer.t.planExportFail}: ${String(e)}`;
  } finally {
    btn.disabled = false;
  }
}

type VisionBoxDetection = {
  label: string;
  kind: "note" | "repair" | "replace";
  confidence: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
};

let visionOverlayTimer: number | null = null;

function showVisionBoxOverlay(detections: VisionBoxDetection[]): void {
  const overlay = document.getElementById("vision-box-overlay");
  if (!overlay) return;
  if (visionOverlayTimer !== null) {
    window.clearTimeout(visionOverlayTimer);
    visionOverlayTimer = null;
  }
  if (!detections.length) {
    overlay.innerHTML = "";
    overlay.hidden = true;
    return;
  }
  overlay.innerHTML = detections
    .map((d) => {
      const left = (d.x1 * 100).toFixed(2);
      const top = (d.y1 * 100).toFixed(2);
      const width = Math.max((d.x2 - d.x1) * 100, 1.5).toFixed(2);
      const height = Math.max((d.y2 - d.y1) * 100, 1.5).toFixed(2);
      const cls =
        d.kind === "replace"
          ? "vision-box kind-replace"
          : d.kind === "repair"
            ? "vision-box kind-repair"
            : "vision-box";
      return `<div class="${cls}" style="left:${left}%;top:${top}%;width:${width}%;height:${height}%;">
        <span class="vision-box-label">${escapeHtml(d.label)}</span>
        <span class="vision-box-dot"></span>
      </div>`;
    })
    .join("");
  overlay.hidden = false;
  visionOverlayTimer = window.setTimeout(() => {
    overlay.hidden = true;
    overlay.innerHTML = "";
    visionOverlayTimer = null;
  }, 4600);
}

async function downscaleDataUrl(
  dataUrl: string,
  maxWidth = 1024,
): Promise<string> {
  return await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.width <= maxWidth || img.width === 0) {
        resolve(dataUrl);
        return;
      }
      const scale = maxWidth / img.width;
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const ctx = c.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

type AutoPinStatusState =
  | { kind: "no_model" }
  | { kind: "running" }
  | { kind: "empty"; model: string }
  | { kind: "done"; model: string; placed: number; missed: number };

let lastAutoPinStatus: AutoPinStatusState | null = null;

function renderAutoPinStatus(): void {
  const status = document.getElementById("autopin-status");
  if (!status) return;
  if (!lastAutoPinStatus) {
    status.textContent = "";
    return;
  }
  switch (lastAutoPinStatus.kind) {
    case "no_model":
      status.textContent = IntLayer.t.autoPinNoModel;
      return;
    case "running":
      status.textContent = IntLayer.t.autoPinRunning;
      return;
    case "empty":
      status.textContent = `${lastAutoPinStatus.model}: ${IntLayer.t.autoPinEmpty}`;
      return;
    case "done": {
      const { model, placed, missed } = lastAutoPinStatus;
      if (IntLayer.currentLang === "pl") {
        status.textContent =
          missed > 0
            ? `${model}: dodano ${placed} pinezek 3D (${missed} poza siatką)`
            : `${model}: dodano ${placed} pinezek 3D`;
      } else {
        status.textContent =
          missed > 0
            ? `${model}: placed ${placed} 3D pins (${missed} missed mesh)`
            : `${model}: placed ${placed} 3D pins`;
      }
      return;
    }
  }
}

async function runAutoPinFromVision(): Promise<void> {
  const btn = getEl<HTMLButtonElement>("btn-auto-pin");
  const status = getEl<HTMLDivElement>("autopin-status");
  const promptInput = getEl<HTMLInputElement>("autopin-prompt");
  const viewerUSD = getEl<any>("viewer-usd");

  if (!viewerUSD?.src) {
    lastAutoPinStatus = { kind: "no_model" };
    renderAutoPinStatus();
    return;
  }
  if (activeMode !== "mesh") {
    switchTab("mesh");
    await new Promise((r) => setTimeout(r, 150));
  }

  btn.disabled = true;
  lastAutoPinStatus = { kind: "running" };
  renderAutoPinStatus();
  try {
    const rawImage = await captureViewerImage();
    if (!rawImage) {
      throw new Error(IntLayer.t.autoPinNoMesh);
    }
    const image = await downscaleDataUrl(rawImage, 1024);
    const prompt = promptInput.value.trim();
    const raw = await DetectViewObjectsWithVision(
      image,
      prompt,
      getSelectedModel(),
      IntLayer.currentLang,
    );
    const parsed = JSON.parse(raw) as {
      model?: string;
      detections?: VisionBoxDetection[];
      message?: string;
    };
    const detections = parsed.detections || [];
    const modelLabel = parsed.model || getSelectedModel();
    if (!detections.length) {
      showVisionBoxOverlay([]);
      lastAutoPinStatus = { kind: "empty", model: modelLabel };
      renderAutoPinStatus();
      return;
    }

    showVisionBoxOverlay(detections);

    let placed = 0;
    let missed = 0;
    for (const det of detections) {
      const hit = raycastNormalizedBox(det.x1, det.y1, det.x2, det.y2);
      if (hit) {
        addPinNote(hit, det.label, det.kind || "note");
        placed++;
      } else {
        missed++;
      }
    }

    lastAutoPinStatus = { kind: "done", model: modelLabel, placed, missed };
    renderAutoPinStatus();
  } catch (err) {
    lastAutoPinStatus = null;
    status.textContent = String(err);
  } finally {
    btn.disabled = false;
  }
}

type OllamaModelEntry = {
  name: string;
  size_gb: number;
  vision: boolean;
};

async function refreshOllamaModelSelect(): Promise<void> {
  const select = document.getElementById("llm-model") as HTMLSelectElement | null;
  if (!select) return;
  const previous = select.value;
  try {
    const raw = await ListOllamaModels();
    const models = JSON.parse(raw) as OllamaModelEntry[];
    if (!Array.isArray(models) || models.length === 0) return;

    const vision = models.filter((m) => m.vision);
    const textOnly = models.filter((m) => !m.vision);
    const fmt = (m: OllamaModelEntry) =>
      m.size_gb > 0 ? `${m.name} (${m.size_gb.toFixed(1)} GB)` : m.name;

    const groups: string[] = [];
    if (vision.length > 0) {
      groups.push(
        `<optgroup label="Vision + Text">${vision
          .map((m) => `<option value="${escapeHtml(m.name)}">${escapeHtml(fmt(m))}</option>`)
          .join("")}</optgroup>`,
      );
    }
    if (textOnly.length > 0) {
      groups.push(
        `<optgroup label="Text">${textOnly
          .map((m) => `<option value="${escapeHtml(m.name)}">${escapeHtml(fmt(m))}</option>`)
          .join("")}</optgroup>`,
      );
    }
    select.innerHTML = groups.join("");

    if (models.some((m) => m.name === previous)) {
      select.value = previous;
    } else if (vision.length > 0) {
      select.value = vision[0].name;
    } else {
      select.value = models[0].name;
    }
  } catch {
    /* keep static fallback options when Ollama is offline */
  }
}

function getSelectedModel(): ModelChoice {
  const value = (getEl<HTMLSelectElement>("llm-model").value || "").trim();
  if (!value || value === "gemma2") return "gemma:2b";
  return value;
}

function setLanguage(lang: Language): void {
  if (IntLayer.currentLang === lang) return;
  IntLayer.setLanguage(lang);
  updateLanguageButtons();
  updateCollapseButtonTitles();
  updateBppLabel();
  setMeasureHint(false);
  renderMeasureList(getMeasurements());
  renderFitoutList();
  renderPinList(getPinNotes());
  renderAutoPinStatus();
  renderPlanExportStatus();
  renderVramGovernorStatus();
  syncLiveVramHud();
  refreshLayout2DOverlay();
  renderZonesList(
    activeZonesState.length
      ? activeZonesState
      : ((currentTelemetryData?.zones as BuildingZone[]) || []),
  );
  renderCloudEventsTimeline();
  retranslateAgentPills();
  if (boqHudVisible) renderBoqHudContent(currentBoQReport);
  if (currentFaithfulness) renderFaithfulnessCard(currentFaithfulness);
  if (currentRenovationPlan) renderRenovationPlan(currentRenovationPlan);
  updateDimsBadge(getEl("viewer-usd") as any);

  // Re-render telemetry immediately in new language
  if (currentTelemetryData) {
    paintTelemetryPanels(currentTelemetryData);
    initTelemetryCharts(currentTelemetryData);
  }

  // Re-run LLM advice immediately in new language
  if (currentRawTelemetry && currentTelemetryData) {
    runAdvice(currentRawTelemetry, currentTelemetryData);
  }
}

function updateLanguageButtons(): void {
  getEl<HTMLButtonElement>("btn-lang-en").classList.toggle(
    "active",
    IntLayer.currentLang === "en",
  );
  getEl<HTMLButtonElement>("btn-lang-pl").classList.toggle(
    "active",
    IntLayer.currentLang === "pl",
  );
}

function initTextScale(): void {
  const savedScale = localStorage.getItem("nequ3d.textScale");
  const scale =
    savedScale === "sm" || savedScale === "md" || savedScale === "lg"
      ? savedScale
      : "md";
  setTextScale(scale);
}

function setTextScale(scale: TextScale): void {
  activeTextScale = scale;
  document.documentElement.style.setProperty(
    "--base-font-size",
    TEXT_SCALE_OPTIONS[scale],
  );
  localStorage.setItem("nequ3d.textScale", scale);
  updateTextScaleButtons();
}

function updateTextScaleButtons(): void {
  (["sm", "md", "lg"] as const).forEach((scale) => {
    getEl<HTMLButtonElement>(`btn-size-${scale}`).classList.toggle(
      "active",
      activeTextScale === scale,
    );
  });
}

function initTheme(): void {
  const savedTheme = localStorage.getItem("nequ3d.theme");
  const theme = savedTheme === "light" ? "light" : "dark";
  applyTheme(theme);
}

function toggleTheme(event?: MouseEvent): void {
  const nextTheme = document.body.dataset.theme === "light" ? "dark" : "light";

  if (!document.startViewTransition || !event) {
    applyTheme(nextTheme);
    return;
  }

  const x = event.clientX;
  const y = event.clientY;
  const endRadius = Math.hypot(
    Math.max(x, innerWidth - x),
    Math.max(y, innerHeight - y),
  );

  const transition = document.startViewTransition(() => {
    applyTheme(nextTheme);
  });

  transition.ready.then(() => {
    const clipPath = [
      `circle(0px at ${x}px ${y}px)`,
      `circle(${endRadius}px at ${x}px ${y}px)`,
    ];
    document.documentElement.animate(
      {
        clipPath: nextTheme === "dark" ? clipPath.reverse() : clipPath,
      },
      {
        duration: 500,
        easing: "ease-in",
        pseudoElement:
          nextTheme === "dark"
            ? "::view-transition-old(root)"
            : "::view-transition-new(root)",
      },
    );
  });
}

function applyTheme(theme: string): void {
  document.body.dataset.theme = theme;
  localStorage.setItem("nequ3d.theme", theme);
  getEl<HTMLButtonElement>("theme-toggle").innerHTML =
    theme === "light" ? Icons.orbLight : Icons.orbDark;
}

function updateBppLabel(): void {
  animateBlurValue(
    getEl<HTMLSpanElement>("bpp-val"),
    `${currentBpp} ${IntLayer.t.bppUnit}`,
  );

  const stepsVal = getEl<HTMLSpanElement>("steps-val");
  if (stepsVal) {
    animateBlurValue(stepsVal, currentSteps);
  }
}

function stripAiPreamble(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/(?:^|\n)\s*[-*•]\s+/);
  if (match && match.index !== undefined && match.index > 0) {
    return trimmed.slice(match.index).trim();
  }
  return trimmed;
}

function requestViewerResize(): void {
  syncComparisonLayout();
  syncHybridLayout();
}

function safeJsonParse<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

initUI();

function renderTelemetryResultsHTML(data: any): string {
  if (!data || typeof data !== "object") return String(data);
  const lang = IntLayer.currentLang || "en";
  const t = (en: string, pl: string) => (lang === "pl" ? pl : en);

  const floorFromZones = activeZonesState.reduce(
    (s, z) => s + (Number(z.floor_area_m2) || 0),
    0,
  );
  const wallsFromZones = activeZonesState.reduce(
    (s, z) => s + (Number(z.wall_area_m2) || 0),
    0,
  );

  // Primary renovation-facing summary: room areas + status
  const boundsCheck = readRoomFloorBounds(document.getElementById("viewer-usd"));
  const maxSpanM = boundsCheck
    ? Math.max(boundsCheck.maxX - boundsCheck.minX, boundsCheck.maxZ - boundsCheck.minZ)
    : 0;
  const assetLow = (currentAbsolutePath || "").toLowerCase();
  const isSmallNonBuilding =
    (maxSpanM > 0 && maxSpanM < 0.85) ||
    (floorFromZones > 0 && floorFromZones < 0.75 && wallsFromZones < 1.0) ||
    assetLow.includes("banana");

  let html = isSmallNonBuilding
    ? `<div class="domain-warn-banner" style="margin-bottom:8px;">${escapeHtml(IntLayer.t.domainSmallObjectWarn)}</div>`
    : "";
  html += `<div class="telemetry-grid">`;
  if (floorFromZones > 0) {
    html += `
      <div class="metric-card">
        <span class="metric-title">${t("Floor", "Podłoga")}</span>
        <span class="metric-value highlight">${floorFromZones.toFixed(1)} m²</span>
      </div>
    `;
  }
  if (wallsFromZones > 0) {
    html += `
      <div class="metric-card">
        <span class="metric-title">${t("Walls", "Ściany")}</span>
        <span class="metric-value">${wallsFromZones.toFixed(1)} m²</span>
      </div>
    `;
  }
  if (boundsCheck) {
    const spanW = boundsCheck.maxX - boundsCheck.minX;
    const spanD = boundsCheck.maxZ - boundsCheck.minZ;
    if (spanW >= 0.2 && spanD >= 0.2) {
      html += `
        <div class="metric-card">
          <span class="metric-title">${t("Footprint", "Obrys")}</span>
          <span class="metric-value">${spanW.toFixed(1)}×${spanD.toFixed(1)} m</span>
        </div>
      `;
    }
  }
  if (data.status !== undefined) {
    const rawStatus = String(data.status).toLowerCase();
    const statusLabel =
      rawStatus === "success"
        ? t("OK", "OK")
        : rawStatus === "error" || rawStatus === "failed"
          ? t("ERR", "BŁĄD")
          : String(data.status).toUpperCase();
    html += `
      <div class="metric-card">
        <span class="metric-title">${t("Status", "Status")}</span>
        <span class="metric-value" style="color: ${rawStatus === "success" ? "var(--accent-teal)" : "#e53e3e"}">${statusLabel}</span>
      </div>
    `;
  }
  html += `</div>`;

  // Secondary technical attestation (OpenUSD geometry + NTC compression), collapsed by default
  let savedTotal = 0;
  let totalTime = 0;
  let avgReduction = 0;
  let validFiles = 0;
  const hasNtc =
    Array.isArray(data.ntc_compressed_files) &&
    data.ntc_compressed_files.length > 0;
  if (hasNtc) {
    data.ntc_compressed_files.forEach((file: any) => {
      savedTotal += Number(file.vram_saved_mb) || 0;
      totalTime += Number(file.compression_time_sec) || 0;
      const redNum = parseFloat(String(file.vram_reduction || "").replace("%", ""));
      if (!isNaN(redNum)) {
        avgReduction += redNum;
        validFiles++;
      }
    });
    if (validFiles > 0) avgReduction /= validFiles;
  }

  const badgeSummary = hasNtc
    ? `-${avgReduction.toFixed(0)}% VRAM`
    : t("Verified", "Zweryfikowano");

  let techHtml = `<div class="telemetry-grid" style="margin-bottom:8px;">`;
  if (data.total_faces !== undefined) {
    techHtml += `
      <div class="metric-card">
        <span class="metric-title">${t("Polygons", "Wielokąty")}</span>
        <span class="metric-value highlight">${data.total_faces?.toLocaleString()}</span>
      </div>
    `;
  }
  if (data.texture_count !== undefined) {
    techHtml += `
      <div class="metric-card">
        <span class="metric-title">${t("Textures", "Tekstury")}</span>
        <span class="metric-value">${data.texture_count}</span>
      </div>
    `;
  }
  techHtml += `</div>`;

  const subMeta: string[] = [];
  if (typeof data.total_vertices === "number") {
    subMeta.push(
      `${data.total_vertices.toLocaleString()} ${t("vertices", "wierzchołków")}`,
    );
  }
  if (typeof data.mesh_count === "number") {
    subMeta.push(`${data.mesh_count} ${t("meshes", "siatki")}`);
  }
  if (typeof data.total_prim_count === "number") {
    subMeta.push(
      `${data.total_prim_count} ${t("parts", "elementów")}`,
    );
  }
  if (subMeta.length > 0) {
    techHtml += `<div style="font-family:var(--font-mono);font-size:0.68rem;color:var(--text-muted);margin:0 2px 10px;">${subMeta.join(", ")}</div>`;
  }

  if (hasNtc) {
    const psnrNum =
      typeof data.avg_psnr_db === "number" ? data.avg_psnr_db : null;
    const ssimNum = typeof data.avg_ssim === "number" ? data.avg_ssim : null;
    const psnrColor =
      psnrNum === null
        ? "var(--text-muted)"
        : psnrNum >= 35
          ? "var(--accent-teal)"
          : psnrNum >= 28
            ? "var(--accent-warm)"
            : "#ef4444";
    const ssimColor =
      ssimNum === null
        ? "var(--text-muted)"
        : ssimNum >= 0.94
          ? "var(--accent-teal)"
          : ssimNum >= 0.88
            ? "var(--accent-warm)"
            : "#ef4444";

    techHtml += `
      <div class="chart-container">
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
           <span style="font-family: var(--font-mono); font-size: 0.75rem; color: var(--text-muted); text-transform: uppercase; font-weight: 700;">${t("Texture savings", "Oszczędność tekstur")}</span>
           <span style="font-family: var(--font-mono); font-size: 1rem; color: var(--accent-teal); font-weight: 800;">-${avgReduction.toFixed(1)}%</span>
        </div>
        <div class="chart-canvas-wrapper" style="height: 120px;">
          <canvas id="vramChart"></canvas>
        </div>
        <div style="margin-top: 12px; display: flex; justify-content: space-around; font-family: var(--font-mono);">
          <div style="text-align: center;">
            <span style="color: var(--text-muted); font-size: 0.7rem; display: block; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px;">${t("Saved", "Zaoszczędzono")}</span>
            <span style="font-weight: 800; font-size: 1.1rem; color: var(--accent-teal);">${savedTotal.toFixed(2)} MB</span>
          </div>
          <div style="text-align: center;">
            <span style="color: var(--text-muted); font-size: 0.7rem; display: block; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px;">${t("Time", "Czas")}</span>
            <span style="font-weight: 800; font-size: 1.1rem; color: var(--text-main);">${totalTime.toFixed(2)}s</span>
          </div>
        </div>
        <div class="quality-metrics-row">
          <div class="quality-pill">
            <span class="q-lbl">${IntLayer.t.metricPsnr}</span>
            <span id="ntc-psnr-val" class="q-val" style="color:${psnrColor};" title="Peak Signal-to-Noise Ratio">${psnrNum !== null ? `${psnrNum.toFixed(1)} dB` : "…"}</span>
          </div>
          <div class="quality-pill">
            <span class="q-lbl">${IntLayer.t.metricSsim}</span>
            <span id="ntc-ssim-val" class="q-val" style="color:${ssimColor};" title="Structural Similarity Index">${ssimNum !== null ? ssimNum.toFixed(3) : "…"}</span>
          </div>
        </div>
      </div>
    `;
  }

  const vramProf = data.vram_profile as
    | {
        total_mb?: number;
        freed_by_governor_mb?: number;
        evicted_models?: string[];
        ntc_peak_mb?: number;
        ntc_delta_mb?: number;
        samples?: Array<{ t_ms: number; used_mb: number; phase?: string }>;
      }
    | undefined;
  if (vramProf && Array.isArray(vramProf.samples) && vramProf.samples.length >= 2) {
    const freed = Number(vramProf.freed_by_governor_mb) || 0;
    const ntcPeak = Number(vramProf.ntc_peak_mb) || 0;
    const govNote =
      freed > 0
        ? `<div style="font-family:var(--font-mono);font-size:0.66rem;color:var(--accent-teal);margin-bottom:6px;">Governor: -${Math.round(freed)} MB (${escapeHtml((vramProf.evicted_models || []).join(", "))})</div>`
        : "";
    techHtml += `
      <div class="chart-container" style="margin-top:8px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <span style="font-family:var(--font-mono);font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;font-weight:700;">${escapeHtml(IntLayer.t.vramRunChartTitle)}</span>
          <span style="font-family:var(--font-mono);font-size:0.76rem;color:var(--accent-warm);font-weight:700;">Peak ${Math.round(ntcPeak)} MB</span>
        </div>
        ${govNote}
        <div class="chart-canvas-wrapper" style="height:118px;">
          <canvas id="vramTimelineChart"></canvas>
        </div>
      </div>
    `;
  }

  html += `
    <details id="tech-attestation-drawer" class="simready-card" style="margin-top:8px;">
      <summary>
        <span>${t("Technical attestation", "Poświadczenie techniczne")}</span>
        <span class="simready-badge ok">${badgeSummary}</span>
      </summary>
      <div style="padding:10px 12px 12px; border-top:1px solid var(--border-color);">
        ${techHtml}
      </div>
    </details>
  `;

  return html;
}

function renderTelemetryAuditHTML(data: any): string {
  if (!data || typeof data !== "object") return "";
  return (
    renderSimReadyCardHTML(data) +
    renderProvenanceCardHTML(data) +
    renderOtelTraceCardHTML(data)
  );
}

async function refreshTwinEventsTimeline(): Promise<void> {
  try {
    const raw = await GetTwinEvents(30);
    const parsed = safeJsonParse<any[]>(raw);
    if (Array.isArray(parsed)) {
      twinCloudEvents = parsed;
    }
  } catch {
    /* ignore before backend ready */
  }
  renderCloudEventsTimeline();
}

function renderCloudEventsTimeline(): void {
  const list = document.getElementById("ce-timeline-list");
  const badge = document.getElementById("ce-count-badge");
  if (!list || !badge) return;
  badge.textContent = String(twinCloudEvents.length);
  if (!twinCloudEvents.length) {
    list.innerHTML = `<div class="measure-hint" data-i18n="ceEmpty">${IntLayer.t.ceEmpty}</div>`;
    return;
  }
  const isPl = IntLayer.currentLang === "pl";
  list.innerHTML = twinCloudEvents
    .map((ev) => {
      const rawType = String(ev.type || "").replace(/^io\.nequ3d\.twin\./, "");
      const shortType = humanizeTwinEventType(rawType, isPl);
      const seq = ev.streamseq ? `#${ev.streamseq}` : "";
      let hhmmss = "";
      if (typeof ev.time === "string") {
        const d = new Date(ev.time);
        if (!Number.isNaN(d.getTime())) {
          hhmmss = d.toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
          });
        }
      }
      const subj = escapeHtml(String(ev.subject || "twin"));
      return `<div class="ce-item ce-compact" title="${subj}">
        <div class="ce-head">
          <span class="ce-type" title="${escapeHtml(String(ev.type || ""))}">${escapeHtml(shortType)}</span>
          <span class="ce-seq"><span>${escapeHtml(seq)}</span><span>${escapeHtml(hhmmss)}</span></span>
        </div>
        <div class="ce-sub" title="${subj}">${subj}</div>
      </div>`;
    })
    .join("");
}

async function exportEvidencePack(): Promise<void> {
  const status = document.getElementById("export-pack-status");
  const btn = document.getElementById("btn-export-pack") as HTMLButtonElement | null;
  if (btn) btn.disabled = true;
  if (status) status.textContent = "…";
  try {
    const pins = getPinNotes();
    const measures = getMeasurements();
    let snapshot = "";
    try {
      snapshot = await captureViewerImage();
      const layoutSvg = document.getElementById("layout-2d-overlay") as SVGSVGElement | null;
      snapshot = await compositeImageWithLayoutSVG(snapshot, layoutSvg);
    } catch {
      snapshot = "";
    }
    if (currentRenovationPlan) {
      currentRenovationPlan.fitouts = fitoutModules.slice();
    }
    const pack = {
      schema: "nequ3d.evidence_pack.v1",
      exported_at: new Date().toISOString(),
      asset: currentAbsolutePath || currentTelemetryData?.asset_name || "",
      pins,
      measurements: measures,
      zones: activeZonesState,
      events: twinCloudEvents.slice(0, 40),
      snapshot_jpeg_data_url: snapshot || null,
    };
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const jsonName = `nequ3d-evidence-${stamp}.json`;
    const mdName = `nequ3d-evidence-${stamp}.md`;
    const md = [
      `# Nequ3D evidence pack`,
      ``,
      `- Exported: ${pack.exported_at}`,
      `- Asset: ${pack.asset || "n/a"}`,
      `- Pins: ${pins.length}`,
      `- Measurements: ${measures.length}`,
      `- Zones: ${activeZonesState.length}`,
      `- Events: ${Math.min(twinCloudEvents.length, 40)}`,
      ``,
      `## Pins`,
      ...pins.map(
        (p) =>
          `- P${p.id} [${p.kind || "note"}] ${p.text}${p.createdAt ? ` (${p.createdAt})` : ""}`,
      ),
      ``,
      `## Measurements`,
      ...measures.map(
        (m) => `- #${m.id} ${formatDistance(m.distance)}`,
      ),
      ``,
    ].join("\n");

    downloadTextFile(jsonName, JSON.stringify(pack, null, 2), "application/json");
    downloadTextFile(mdName, md, "text/markdown");
    if (snapshot?.startsWith("data:image")) {
      downloadDataUrl(`nequ3d-evidence-${stamp}.jpg`, snapshot);
    }
    if (status) status.textContent = IntLayer.t.exportPackOk;
    renderPinList(getPinNotes());
  } catch (e) {
    if (status) {
      status.textContent = `${IntLayer.t.exportPackFail}: ${String(e)}`;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function downloadTextFile(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadDataUrl(filename: string, dataUrl: string): void {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  a.click();
}

function humanizeTwinEventType(raw: string, isPl: boolean): string {
  const key = raw.toLowerCase();
  const map: Record<string, [string, string]> = {
    "ai.evaluated": ["AI evaluated", "Ocena AI"],
    "advice.evaluated": ["Advice scored", "Ocena rady"],
    "scan.processed": ["Scan processed", "Skan przetworzony"],
    "pipeline.completed": ["Scan processed", "Skan przetworzony"],
    "provenance.attested": ["Provenance signed", "Podpis integralności"],
    "vision.detected": ["Vision detected", "Detekcja wizyjna"],
    "objects.located": ["Objects located", "Wykryto obiekty"],
    "locate.completed": ["Detection done", "Detekcja gotowa"],
    "annotations.saved": ["Notes saved", "Notatki zapisane"],
    "plan.generated": ["Plan generated", "Wygenerowano plan"],
    "plan.exported": ["Brief exported", "Wyeksportowano brief"],
    "boq.exported": ["BoQ exported", "Przedmiar wyeksportowany"],
    "agent.completed": ["Agent completed", "Agent zakończył"],
    "agent.finished": ["Agent finished", "Agent zakończył"],
  };
  for (const [k, labels] of Object.entries(map)) {
    if (key.includes(k) || key === k) return isPl ? labels[1] : labels[0];
  }
  const cleaned = raw.replace(/[._]/g, " ").trim();
  return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : raw;
}

function renderFaithfulnessCard(rep: any): void {
  const host = document.getElementById("ai-faithfulness");
  if (!host || !rep) return;
  const pct = Number(rep.score_pct ?? 0);
  const verdict = String(rep.verdict || "faithful");
  const badgeCls = verdict === "faithful" ? "ok" : "warn";
  const badgeText =
    verdict === "faithful"
      ? `${pct}%  ${IntLayer.t.faithFaithful}`
      : verdict === "warning"
        ? `${pct}%  ${IntLayer.t.faithWarning}`
        : `${pct}%  ${IntLayer.t.faithHallucinated}`;

  const checks: Array<{ passed?: boolean; label?: string; detail?: string }> =
    Array.isArray(rep.checks) ? rep.checks : [];
  const rowsHtml = checks
    .map((c) => {
      const ok = Boolean(c.passed);
      const cls = ok ? "ok" : "warn";
      const icon = ok ? "✓" : "!";
      return `<div class="simready-row ${cls}">
        <span class="sr-icon">${icon}</span>
        <span><strong>${escapeHtml(String(c.label || ""))}:</strong> ${escapeHtml(String(c.detail || ""))}</span>
      </div>`;
    })
    .join("");

  host.innerHTML = `
    <details class="simready-card" style="margin-top:4px;">
      <summary>
        <span>${IntLayer.t.faithTitle}</span>
        <span class="simready-badge ${badgeCls}">${escapeHtml(badgeText)}</span>
      </summary>
      <div class="simready-checks">${rowsHtml}</div>
    </details>
  `;
}

function renderProvenanceCardHTML(data: any): string {
  const ver = data?.provenance_verification;
  const prov = data?.provenance;
  const targetDir = String(data?.omniverse_export_dir || data?.twin_dir || "");
  if (!ver && !prov && !targetDir) return "";

  const isPl = IntLayer.currentLang === "pl";
  const verified = ver ? Boolean(ver.verified) : Boolean(prov?.intoto_sha256);
  const subjCount = Number(ver?.subject_count ?? prov?.subject_count ?? 0);
  const digest = String(ver?.intoto_sha256 || prov?.intoto_sha256 || "");
  const shortDigest = digest ? `${digest.slice(0, 14)}…` : "DSSE";
  const artifactType = String(
    ver?.artifact_type ||
      prov?.artifact_type ||
      "application/vnd.nequ3d.twin.v1+json",
  );

  return `
    <details class="simready-card">
      <summary>
        <span>${IntLayer.t.intotoTitle}</span>
        <span id="intoto-status-badge" class="simready-badge ${verified ? "ok" : "warn"}">${
          verified ? IntLayer.t.intotoVerified : IntLayer.t.intotoTampered
        }</span>
      </summary>
      <div class="simready-checks">
        <div class="simready-row ${verified ? "ok" : "warn"}">
          <span class="sr-icon">${verified ? "✓" : "!"}</span>
          <span id="intoto-subj-text">${
            isPl
              ? `Podpis DSSE + ${subjCount} artefaktów SHA-256 (${shortDigest})`
              : `DSSE signature + ${subjCount} SHA-256 subjects (${shortDigest})`
          }</span>
        </div>
        <div class="simready-row info">
          <span class="sr-icon">•</span>
          <span>${isPl ? "Typ artefaktu ORAS OCI" : "ORAS OCI artifact"}: <code>${escapeHtml(artifactType)}</code></span>
        </div>
        ${
          targetDir
            ? `<div style="margin-top:4px;display:flex;justify-content:flex-end;">
                <button type="button" class="nav-reset-btn" data-intoto-verify="${escapeHtml(targetDir)}">${IntLayer.t.intotoVerifyBtn}</button>
              </div>`
            : ""
        }
      </div>
    </details>
  `;
}

function formatMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "…";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms.toFixed(1)} ms`;
}

function renderOtelTraceCardHTML(data: any): string {
  const traceId = typeof data?.trace_id === "string" ? data.trace_id : "";
  const jaegerUrl = typeof data?.jaeger_url === "string" ? data.jaeger_url : "";
  const edge = (data?.edge_timings_ms || {}) as Record<string, number>;
  const core = (data?.stage_timings_ms || {}) as Record<string, number>;

  const hasAny =
    Boolean(traceId) ||
    Object.keys(edge).length > 0 ||
    Object.keys(core).length > 0;
  if (!hasAny) return "";

  const isPl = IntLayer.currentLang === "pl";
  const stages: Array<{ label: string; ms: number }> = [];
  if (typeof edge.sha256_ms === "number") {
    stages.push({
      label: isPl ? "Suma SHA-256 (edge)" : "Edge SHA-256",
      ms: edge.sha256_ms,
    });
  }
  if (typeof edge.minio_upload_ms === "number") {
    stages.push({
      label: isPl ? "MinIO S3 (wysyłka)" : "MinIO S3 upload",
      ms: edge.minio_upload_ms,
    });
  }
  if (typeof core.unpack_ms === "number" && core.unpack_ms > 0.5) {
    stages.push({
      label: isPl ? "Rozpakowanie USDZ" : "USDZ unpack",
      ms: core.unpack_ms,
    });
  }
  if (typeof core.usd_traverse_ms === "number") {
    stages.push({
      label: isPl ? "Graf sceny OpenUSD" : "OpenUSD traverse",
      ms: core.usd_traverse_ms,
    });
  }
  if (typeof core.ntc_ms === "number") {
    stages.push({
      label: isPl ? "Kompresja NVIDIA RTX NTC" : "NVIDIA RTX NTC",
      ms: core.ntc_ms,
    });
  }
  if (typeof core.proxy_glb_ms === "number") {
    stages.push({
      label: isPl ? "Eksport Proxy GLB" : "Proxy GLB export",
      ms: core.proxy_glb_ms,
    });
  }
  if (typeof core.splat_3dgs_ms === "number") {
    stages.push({
      label: isPl ? "Proxy surfeli 3DGS" : "3DGS surfel proxy",
      ms: core.splat_3dgs_ms,
    });
  }
  if (typeof core.twin_simready_ms === "number") {
    stages.push({
      label: isPl ? "Bliźniak + SimReady" : "Twin + SimReady",
      ms: core.twin_simready_ms,
    });
  }
  if (stages.length <= 2 && typeof edge.core_rpc_ms === "number") {
    stages.push({
      label: isPl ? "Potok Core gRPC" : "Core gRPC pipeline",
      ms: edge.core_rpc_ms,
    });
  }
  if (typeof edge.minio_download_ms === "number") {
    stages.push({
      label: isPl ? "MinIO S3 (odbiór GLB)" : "MinIO S3 proxy pull",
      ms: edge.minio_download_ms,
    });
  }

  const totalMs =
    typeof edge.total_ms === "number" && edge.total_ms > 0
      ? edge.total_ms
      : stages.reduce((acc, s) => acc + s.ms, 0) || 1;

  const stagesHtml = stages
    .map((s) => {
      const pct = Math.max(3, Math.min(100, (s.ms / totalMs) * 100));
      return `
        <div class="otel-stage-row">
          <div class="otel-stage-head">
            <span>${escapeHtml(s.label)}</span>
            <strong>${formatMs(s.ms)}</strong>
          </div>
          <div class="otel-bar-track"><div class="otel-bar-fill" style="width:${pct.toFixed(1)}%;"></div></div>
        </div>
      `;
    })
    .join("");

  const shortTrace = traceId ? `${traceId.slice(0, 12)}…` : "local";

  return `
    <details class="simready-card">
      <summary>
        <span>${IntLayer.t.otelTitle}</span>
        <span class="simready-badge ok">${shortTrace}</span>
      </summary>
      <div class="simready-checks">
        ${
          traceId
            ? `<div class="otel-actions">
                <span class="otel-trace-id" title="${escapeHtml(traceId)}">${escapeHtml(traceId)}</span>
                <div style="display:flex;gap:4px;flex-shrink:0;">
                  <button type="button" class="nav-reset-btn" data-otel-copy="${escapeHtml(traceId)}">${IntLayer.t.otelCopy}</button>
                  ${
                    jaegerUrl
                      ? `<a class="nav-reset-btn" style="text-decoration:none;" href="${escapeHtml(jaegerUrl)}" target="_blank" rel="noopener noreferrer">${IntLayer.t.otelOpenJaeger}</a>`
                      : ""
                  }
                </div>
              </div>`
            : ""
        }
        ${stagesHtml}
      </div>
    </details>
  `;
}

function localizeSimReadyCheck(
  check: { id: string; ok: boolean; detail: string },
  manifest:
    | {
        up_axis?: string;
        meters_per_unit?: number;
        prim_count?: number;
        zone_count?: number;
      }
    | undefined,
  isPl: boolean,
): string {
  const id = String(check.id || "");
  const up = String(manifest?.up_axis || "").toUpperCase() || (isPl ? "brak" : "missing");
  const mpu = manifest?.meters_per_unit ?? "?";
  const primCount = Number(manifest?.prim_count ?? 0);
  const zoneCount = Number(manifest?.zone_count ?? 0);

  // Prefer structured id → UI language. Fall back to backend detail only if unknown.
  switch (id) {
    case "up_axis":
      return isPl
        ? `Oś pionowa sceny: ${up} (oczekiwane Y lub Z)`
        : `Scene up-axis: ${up} (Y or Z expected)`;
    case "meters_per_unit":
      return isPl
        ? `Skala sceny: ${mpu} m na jednostkę`
        : `Scene scale: ${mpu} meters per unit`;
    case "mesh_prims":
      return isPl
        ? `Obiekty siatki w manifeście: ${primCount || extractLeadingInt(check.detail)}`
        : `Mesh objects in manifest: ${primCount || extractLeadingInt(check.detail)}`;
    case "zones":
      return isPl
        ? `Strefy budynku: ${zoneCount || extractLeadingInt(check.detail)}`
        : `Building zones: ${zoneCount || extractLeadingInt(check.detail)}`;
    case "bbox_coverage":
      return isPl
        ? `Obiekty bez bbox: ${extractLeadingInt(check.detail)}`
        : `Meshes missing bbox: ${extractLeadingInt(check.detail)}`;
    case "colliders":
      return isPl
        ? "Brak schematów kolizji UsdPhysics (typowe dla Reality Scan)"
        : "No UsdPhysics collision schemas (expected for Reality Scan meshes)";
    case "semantic_labels":
      return isPl
        ? "Status remontu stref głównie nieznany do zapisu adnotacji"
        : "Zone renovation status mostly unknown until annotations are saved";
    case "integrity_hash":
      return isPl
        ? "SHA-256 sceny USD zapisany w manifeście"
        : "Working USD SHA-256 recorded in twin manifest";
    default:
      return check.detail || id;
  }
}

function extractLeadingInt(text: string): number {
  const m = String(text || "").match(/-?\d+/);
  return m ? Number(m[0]) : 0;
}

function renderSimReadyCardHTML(data: any): string {
  const manifest = data?.twin_manifest as
    | {
        up_axis?: string;
        meters_per_unit?: number;
        prim_count?: number;
        zone_count?: number;
        integrity?: { working_usd_sha256?: string };
      }
    | undefined;
  const checklist = data?.simready_checklist as
    | {
        ready_for_kit_import?: boolean;
        checks?: Array<{ id: string; ok: boolean; detail: string; severity: string }>;
      }
    | undefined;

  if (!manifest && !checklist) return "";

  const isPl = IntLayer.currentLang === "pl";
  const ready =
    checklist?.ready_for_kit_import !== undefined
      ? Boolean(checklist.ready_for_kit_import)
      : Boolean(data?.simready_ready);

  const checks: Array<{ id: string; ok: boolean; detail: string; severity: string }> =
    Array.isArray(checklist?.checks) && checklist.checks.length > 0
      ? checklist.checks
      : [
          {
            id: "up_axis",
            ok: ["Y", "Z"].includes(String(manifest?.up_axis || "").toUpperCase()),
            detail: "",
            severity: "warn",
          },
          {
            id: "meters_per_unit",
            ok: Number(manifest?.meters_per_unit || 0) > 0,
            detail: "",
            severity: "warn",
          },
          {
            id: "mesh_prims",
            ok: Number(manifest?.prim_count || 0) > 0,
            detail: "",
            severity: "error",
          },
          {
            id: "zones",
            ok: Number(manifest?.zone_count || 0) > 0,
            detail: "",
            severity: "info",
          },
          {
            id: "integrity_hash",
            ok: Boolean(manifest?.integrity?.working_usd_sha256),
            detail: "",
            severity: "warn",
          },
        ];

  const rowsHtml = checks
    .map((c) => {
      const cls = c.ok ? "ok" : c.severity || "info";
      const icon = c.ok ? "✓" : cls === "error" ? "✕" : cls === "warn" ? "!" : "•";
      const detail = localizeSimReadyCheck(c, manifest, isPl);
      return `<div class="simready-row ${cls}"><span class="sr-icon">${icon}</span><span>${escapeHtml(detail)}</span></div>`;
    })
    .join("");

  return `
    <details class="simready-card">
      <summary>
        <span>${IntLayer.t.simreadyTitle}</span>
        <span class="simready-badge ${ready ? "ok" : "warn"}">${ready ? IntLayer.t.simreadyReady : IntLayer.t.simreadyWarn}</span>
      </summary>
      <div class="simready-checks">${rowsHtml}</div>
    </details>
  `;
}

async function hydrateClientNtcQuality(data: any): Promise<void> {
  if (typeof data?.avg_psnr_db === "number" && typeof data?.avg_ssim === "number") {
    return;
  }
  const asset = findQualityAsset(data);
  if (!asset?.original_path || !asset?.reconstructed_path) return;

  const loadImg = (url: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });

  try {
    const [origImg, reconImg] = await Promise.all([
      loadImg(localFileUrl(toHostPath(asset.original_path))),
      loadImg(localFileUrl(toHostPath(asset.reconstructed_path))),
    ]);
    const size = Math.min(512, Math.max(64, origImg.naturalWidth || 512));
    const w = Math.floor(size / 8) * 8;
    const h = Math.floor(
      (w * (origImg.naturalHeight || size)) / (origImg.naturalWidth || size) / 8,
    ) * 8;
    if (w < 8 || h < 8) return;

    const readPixels = (img: HTMLImageElement) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, w, h);
      return ctx.getImageData(0, 0, w, h).data;
    };

    const pa = readPixels(origImg);
    const pb = readPixels(reconImg);
    if (!pa || !pb) return;

    let sse = 0;
    const nPx = w * h;
    const ya = new Float32Array(nPx);
    const yb = new Float32Array(nPx);
    for (let i = 0; i < nPx; i++) {
      const o = i * 4;
      const dr = pa[o] - pb[o];
      const dg = pa[o + 1] - pb[o + 1];
      const db = pa[o + 2] - pb[o + 2];
      sse += dr * dr + dg * dg + db * db;
      ya[i] = 0.299 * pa[o] + 0.587 * pa[o + 1] + 0.114 * pa[o + 2];
      yb[i] = 0.299 * pb[o] + 0.587 * pb[o + 1] + 0.114 * pb[o + 2];
    }
    const mse = sse / (nPx * 3);
    const psnr = mse <= 1e-9 ? 99.9 : 10 * Math.log10((255 * 255) / mse);

    const c1 = (0.01 * 255) ** 2;
    const c2 = (0.03 * 255) ** 2;
    let ssimSum = 0;
    let blocks = 0;
    for (let by = 0; by < h; by += 8) {
      for (let bx = 0; bx < w; bx += 8) {
        let ma = 0;
        let mb = 0;
        for (let y = 0; y < 8; y++) {
          const row = (by + y) * w + bx;
          for (let x = 0; x < 8; x++) {
            ma += ya[row + x];
            mb += yb[row + x];
          }
        }
        ma /= 64;
        mb /= 64;
        let va = 0;
        let vb = 0;
        let cov = 0;
        for (let y = 0; y < 8; y++) {
          const row = (by + y) * w + bx;
          for (let x = 0; x < 8; x++) {
            const da = ya[row + x] - ma;
            const db = yb[row + x] - mb;
            va += da * da;
            vb += db * db;
            cov += da * db;
          }
        }
        va /= 64;
        vb /= 64;
        cov /= 64;
        ssimSum +=
          ((2 * ma * mb + c1) * (2 * cov + c2)) /
          ((ma * ma + mb * mb + c1) * (va + vb + c2));
        blocks += 1;
      }
    }
    const ssim = blocks > 0 ? clamp(ssimSum / blocks, 0, 1) : 0;
    data.avg_psnr_db = Number(psnr.toFixed(2));
    data.avg_ssim = Number(ssim.toFixed(4));

    const psnrEl = document.getElementById("ntc-psnr-val");
    const ssimEl = document.getElementById("ntc-ssim-val");
    if (psnrEl) {
      psnrEl.style.color =
        psnr >= 35 ? "var(--accent-teal)" : psnr >= 28 ? "var(--accent-warm)" : "#ef4444";
      animateBlurValue(psnrEl, `${psnr.toFixed(2)} dB`);
    }
    if (ssimEl) {
      ssimEl.style.color =
        ssim >= 0.94 ? "var(--accent-teal)" : ssim >= 0.88 ? "var(--accent-warm)" : "#ef4444";
      animateBlurValue(ssimEl, ssim.toFixed(4));
    }
  } catch (e) {
    console.warn("[Nequ3D] Client PSNR/SSIM fallback skipped", e);
  }
}

function initTelemetryCharts(data: any): void {
  void hydrateClientNtcQuality(data);
  document
    .querySelectorAll<HTMLButtonElement>("[data-otel-copy]")
    .forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.getAttribute("data-otel-copy") || "";
        if (!val) return;
        navigator.clipboard?.writeText(val).then(() => {
          const orig = btn.textContent || IntLayer.t.otelCopy;
          animateBlurValue(btn, IntLayer.t.otelCopied);
          window.setTimeout(() => animateBlurValue(btn, orig), 1400);
        });
      });
    });
  document
    .querySelectorAll<HTMLButtonElement>("[data-intoto-verify]")
    .forEach((btn) => {
      btn.addEventListener("click", async () => {
        const dir = btn.getAttribute("data-intoto-verify") || "";
        if (!dir) return;
        btn.disabled = true;
        try {
          const raw = await VerifyTwinProvenance(dir);
          const ver = safeJsonParse<any>(raw);
          if (ver) {
            if (currentTelemetryData) {
              currentTelemetryData.provenance_verification = ver;
            }
            const badge = document.getElementById("intoto-status-badge");
            const subjText = document.getElementById("intoto-subj-text");
            if (badge) {
              badge.className = `simready-badge ${ver.verified ? "ok" : "warn"}`;
              badge.textContent = ver.verified
                ? IntLayer.t.intotoVerified
                : IntLayer.t.intotoTampered;
            }
            if (subjText) {
              const short = String(ver.intoto_sha256 || "").slice(0, 14);
              subjText.textContent =
                IntLayer.currentLang === "pl"
                  ? `Zweryfikowano na żywo: ${ver.subject_count} plików (${short}…)`
                  : `Live verified: ${ver.subject_count} files (${short}…)`;
            }
          }
        } catch (e) {
          console.warn("[Nequ3D] Provenance check failed", e);
        } finally {
          btn.disabled = false;
        }
      });
    });
  const runCanvas = document.getElementById("vramTimelineChart") as HTMLCanvasElement | null;
  const vramProf = data?.vram_profile as
    | {
        total_mb?: number;
        samples?: Array<{ t_ms: number; used_mb: number; phase?: string }>;
      }
    | undefined;
  if (runCanvas && vramProf && Array.isArray(vramProf.samples) && vramProf.samples.length >= 2) {
    Chart.getChart(runCanvas)?.destroy();
    const samples = vramProf.samples;
    new Chart(runCanvas, {
      type: "line",
      data: {
        labels: samples.map((s) => `${(Number(s.t_ms) / 1000).toFixed(1)}s`),
        datasets: [
          {
            label: "VRAM (MB)",
            data: samples.map((s) => Math.round(Number(s.used_mb) || 0)),
            borderColor: "#008ca8",
            backgroundColor: "rgba(0, 140, 168, 0.11)",
            fill: true,
            tension: 0.3,
            borderWidth: 1.75,
            pointRadius: 0,
            pointHoverRadius: 3.5,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const ph = formatVramPhaseLabel(samples[ctx.dataIndex]?.phase);
                return ` ${ctx.raw} MB · ${ph}`;
              },
            },
          },
        },
        scales: {
          x: {
            ticks: {
              color: "#64748b",
              maxTicksLimit: 5,
              font: { family: "'JetBrains Mono', monospace", size: 9 },
            },
            grid: { display: false },
          },
          y: {
            min: 0,
            max: vramProf.total_mb ? Math.round(vramProf.total_mb) : undefined,
            ticks: {
              color: "#94a3b8",
              maxTicksLimit: 4,
              font: { family: "'JetBrains Mono', monospace", size: 9 },
            },
            grid: { color: "rgba(148, 163, 184, 0.14)" },
          },
        },
      },
    });
  }

  if (
    !data ||
    !data.ntc_compressed_files ||
    !Array.isArray(data.ntc_compressed_files) ||
    data.ntc_compressed_files.length === 0
  ) {
    return;
  }

  const canvas = document.getElementById("vramChart") as HTMLCanvasElement;
  if (!canvas) return;

  let rawVram = 0;
  let ntcVram = 0;

  data.ntc_compressed_files.forEach((file: any) => {
    rawVram += Number(file.raw_vram_mb) || 0;
    ntcVram += Number(file.ntc_vram_mb) || 0;
  });

  const lang = IntLayer.currentLang || "en";
  const t = (en: string, pl: string) => (lang === "pl" ? pl : en);

  const existingChart = Chart.getChart(canvas);
  if (existingChart) {
    existingChart.destroy();
  }

  new Chart(canvas, {
    type: "doughnut",
    data: {
      labels: [
        t("Before", "Przed"),
        t("After NTC", "Po NTC"),
      ],
      datasets: [
        {
          data: [Math.max(0, rawVram - ntcVram), ntcVram],
          backgroundColor: ["#2D3748", "#00A8C6"],
          borderWidth: 0,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: "bottom",
          labels: {
            color: "#A0AEC0",
            font: {
              family: "'JetBrains Mono', monospace",
              size: 10,
            },
          },
        },
        tooltip: {
          callbacks: {
            label: function (context) {
              return (
                " " +
                context.label +
                ": " +
                Number(context.raw).toFixed(2) +
                " MB"
              );
            },
          },
        },
      },
      cutout: "70%",
    },
  });
}
