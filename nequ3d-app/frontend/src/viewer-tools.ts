import {
  $needsRender,
  $renderer,
  $scene,
} from "@google/model-viewer/lib/model-viewer-base.js";
import {
  Box3,
  BoxGeometry,
  Color,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Plane,
  PlaneGeometry,
  Raycaster,
  Vector2,
  Vector3,
  type BufferAttribute,
  type BufferGeometry,
  type Camera,
  type Material,
  type Object3D,
} from "three";

export type ToolMode = "orbit" | "measure" | "section" | "pin" | "fitout";
export type SectionAxis = "x" | "y" | "z";

export type MeasurePoint = {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
};

export type Measurement = {
  id: number;
  a: MeasurePoint;
  b: MeasurePoint;
  distance: number;
};

export type PinStatus = "todo" | "in_progress" | "done";
export type PinPriority = "P1" | "P2" | "P3";

export type PinNote = {
  id: number;
  text: string;
  kind: string;
  details?: string;
  status?: PinStatus;
  priority?: PinPriority;
  costPln?: number;
  position: MeasurePoint;
  /** ISO timestamp when the note was created (evidence trail). */
  createdAt?: string;
};

type ModelViewerEl = HTMLElement & {
  src?: string;
  cameraControls?: boolean;
  getDimensions?: () => { x: number; y: number; z: number };
  getBoundingBoxCenter?: () => { x: number; y: number; z: number };
  positionAndNormalFromPoint?: (
    x: number,
    y: number,
  ) => {
    position: { x: number; y: number; z: number };
    normal: { x: number; y: number; z: number };
  } | null;
};

const SECTION_HELPER_NAME = "__nequ3d_section_helper";

let toolMode: ToolMode = "orbit";
let sectionAxis: SectionAxis = "y";
let sectionT = 0.5;
let sectionEnabled = false;
let activeSectionPlane: Plane | null = null;
let pendingPoint: MeasurePoint | null = null;
let measurements: Measurement[] = [];
let measureSeq = 1;
let hotspotSeq = 0;
let unitScale = 1;

export function setUnitScale(scale: number): void {
  unitScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
}

export function getUnitScale(): number {
  return unitScale;
}
let boundViewer: ModelViewerEl | null = null;
let clickHandler: ((e: MouseEvent) => void) | null = null;
let pointerDownHandler: ((e: PointerEvent) => void) | null = null;
let downX = 0;
let downY = 0;
let hasPointerDown = false;
let onMeasurementsChange: ((items: Measurement[]) => void) | null = null;
let onPendingChange: ((pending: boolean) => void) | null = null;
let onMeasureComplete: (() => void) | null = null;
let pinNotes: PinNote[] = [];
let pinSeq = 1;
let onPinsChange: ((items: PinNote[]) => void) | null = null;
let onPinSurfaceClick: ((point: MeasurePoint) => void) | null = null;
let onPinInspect: ((note: PinNote) => void) | null = null;

export function getPinNotes(): PinNote[] {
  return pinNotes.slice();
}

export function setPinsListener(fn: ((items: PinNote[]) => void) | null): void {
  onPinsChange = fn;
}

export function setPinSurfaceClickListener(
  fn: ((point: MeasurePoint) => void) | null,
): void {
  onPinSurfaceClick = fn;
}

export function setPinInspectListener(
  fn: ((note: PinNote) => void) | null,
): void {
  onPinInspect = fn;
}

export function updatePinNote(
  id: number,
  patch: Partial<Omit<PinNote, "id" | "position">>,
): PinNote | null {
  let updated: PinNote | null = null;
  pinNotes = pinNotes.map((p) => {
    if (p.id !== id) return p;
    updated = {
      ...p,
      ...patch,
      text: (patch.text !== undefined ? patch.text.trim() : p.text) || p.text,
    };
    return updated;
  });
  if (!updated) return null;
  if (boundViewer) {
    boundViewer
      .querySelectorAll(`.pin-hotspot[data-pin-id="${id}"]`)
      .forEach((n) => n.remove());
    renderPinHotspot(boundViewer, updated);
    syncPinHotspotClipping();
  }
  onPinsChange?.(pinNotes);
  if (heatmapEnabled) refreshDamageHeatmap();
  return updated;
}

export function addPinNote(point: MeasurePoint, text: string, kind = "note"): PinNote {
  const note: PinNote = {
    id: pinSeq++,
    text: text.trim() || "Note",
    kind,
    position: point,
    createdAt: new Date().toISOString(),
  };
  pinNotes = [...pinNotes, note];
  if (boundViewer) renderPinHotspot(boundViewer, note);
  onPinsChange?.(pinNotes);
  if (heatmapEnabled) refreshDamageHeatmap();
  return note;
}

export function removePinNote(id: number): void {
  pinNotes = pinNotes.filter((p) => p.id !== id);
  if (boundViewer) {
    boundViewer
      .querySelectorAll(`.pin-hotspot[data-pin-id="${id}"]`)
      .forEach((n) => n.remove());
  }
  onPinsChange?.(pinNotes);
  if (heatmapEnabled) refreshDamageHeatmap();
}

export function clearPinNotes(): void {
  pinNotes = [];
  if (boundViewer) {
    boundViewer.querySelectorAll(".pin-hotspot").forEach((n) => n.remove());
  }
  onPinsChange?.(pinNotes);
  if (heatmapEnabled) refreshDamageHeatmap();
}

export function loadPinNotes(notes: PinNote[]): void {
  if (boundViewer) {
    boundViewer.querySelectorAll(".pin-hotspot").forEach((n) => n.remove());
  }
  pinNotes = [];
  let maxId = 0;
  for (const raw of notes) {
    if (!raw || !raw.position) continue;
    const id = Number(raw.id) || maxId + 1;
    if (id > maxId) maxId = id;
    const rawStatus = String(raw.status || "");
    const status: PinStatus | undefined =
      rawStatus === "in_progress" || rawStatus === "done" || rawStatus === "todo"
        ? rawStatus
        : undefined;
    const rawPrio = String(raw.priority || "").toUpperCase();
    const priority: PinPriority | undefined =
      rawPrio === "P1" || rawPrio === "P2" || rawPrio === "P3"
        ? (rawPrio as PinPriority)
        : undefined;
    const costNum = Number(raw.costPln);
    const note: PinNote = {
      id,
      text: String(raw.text || "Note"),
      kind: String(raw.kind || "note"),
      details: typeof raw.details === "string" && raw.details.trim() ? raw.details.trim() : undefined,
      status,
      priority,
      costPln: Number.isFinite(costNum) && costNum > 0 ? costNum : undefined,
      position: raw.position,
      createdAt:
        typeof raw.createdAt === "string" && raw.createdAt
          ? raw.createdAt
          : undefined,
    };
    pinNotes.push(note);
    if (boundViewer) renderPinHotspot(boundViewer, note);
  }
  pinSeq = Math.max(pinSeq, maxId + 1);
  onPinsChange?.(pinNotes);
  if (heatmapEnabled) refreshDamageHeatmap();
}

export function reattachPinHotspots(): void {
  if (!boundViewer) return;
  boundViewer.querySelectorAll(".pin-hotspot").forEach((n) => n.remove());
  for (const note of pinNotes) {
    renderPinHotspot(boundViewer, note);
  }
  syncPinHotspotClipping();
}

export function focusPinNote(id: number): boolean {
  if (!boundViewer) return false;
  const note = pinNotes.find((n) => n.id === id);
  if (!note) return false;
  (boundViewer as any).cameraTarget = `${note.position.x}m ${note.position.y}m ${note.position.z}m`;
  return true;
}

export type ViewerRotAxis = "x" | "y" | "z";

/**
 * Bake a +90° viewer rotation into pin/measure coordinates.
 * model-viewer `orientation` moves the mesh, but hotspot slots do not stay glued —
 * so diagnostics must be rotated by the same delta.
 */
export function rotateDiagnostics90(axis: ViewerRotAxis): void {
  pinNotes = pinNotes.map((n) => ({
    ...n,
    position: rotateMeasurePoint90(n.position, axis),
  }));
  measurements = measurements.map((m) => {
    const a = rotateMeasurePoint90(m.a, axis);
    const b = rotateMeasurePoint90(m.b, axis);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    return {
      ...m,
      a,
      b,
      distance: Math.sqrt(dx * dx + dy * dy + dz * dz) * unitScale,
    };
  });
  if (pendingPoint) pendingPoint = rotateMeasurePoint90(pendingPoint, axis);

  reattachPinHotspots();
  if (boundViewer) {
    removeHotspots();
    if (pendingPoint) {
      addHotspot(boundViewer, pendingPoint, "A");
    } else if (measurements.length) {
      const last = measurements[measurements.length - 1];
      addHotspot(boundViewer, last.a, "A");
      addHotspot(boundViewer, last.b, "B");
    }
  }
  if (heatmapEnabled) refreshDamageHeatmap();
  if (sectionEnabled) applySectionPlane();
  onPinsChange?.(pinNotes);
  onMeasurementsChange?.(measurements);
}

function rotateMeasurePoint90(p: MeasurePoint, axis: ViewerRotAxis): MeasurePoint {
  const { x, y, z, nx, ny, nz } = p;
  // Right-hand rule, +90° — matches model-viewer orientation increments.
  if (axis === "x") {
    return { x, y: -z, z: y, nx, ny: -nz, nz: ny };
  }
  if (axis === "y") {
    return { x: z, y, z: -x, nx: nz, ny, nz: -nx };
  }
  return { x: -y, y: x, z, nx: -ny, ny: nx, nz };
}

function renderPinHotspot(viewer: ModelViewerEl, note: PinNote): void {
  const el = document.createElement("button");
  el.type = "button";
  const kindCls = `kind-${String(note.kind || "note").toLowerCase()}`;
  const statusCls = note.status ? `status-${note.status}` : "";
  el.className = ["pin-hotspot", kindCls, statusCls].filter(Boolean).join(" ");
  el.dataset.pinId = String(note.id);
  el.slot = `hotspot-p${note.id}`;
  el.dataset.position = `${note.position.x}m ${note.position.y}m ${note.position.z}m`;
  el.dataset.normal = `${note.position.nx}m ${note.position.ny}m ${note.position.nz}m`;
  el.title = note.details ? `${note.text} — ${note.details}` : note.text;
  const check = note.status === "done" ? "✓ " : "";
  el.innerHTML = `<span class="pin-badge">P${note.id}</span><span class="pin-label"></span>`;
  const lbl = el.querySelector<HTMLSpanElement>(".pin-label");
  if (lbl) lbl.textContent = `${check}${note.text}`;
  el.addEventListener("click", (ev) => {
    if (toolMode !== "orbit") return;
    ev.stopPropagation();
    const latest = pinNotes.find((p) => p.id === note.id) || note;
    focusPinNote(latest.id);
    onPinInspect?.(latest);
  });
  viewer.appendChild(el);
}

export function getToolMode(): ToolMode {
  return toolMode;
}

export function getMeasurements(): Measurement[] {
  return measurements.slice();
}

export function setMeasurementsListener(
  fn: ((items: Measurement[]) => void) | null,
): void {
  onMeasurementsChange = fn;
}

export function setPendingListener(fn: ((pending: boolean) => void) | null): void {
  onPendingChange = fn;
}

export function setMeasureCompleteListener(fn: (() => void) | null): void {
  onMeasureComplete = fn;
}

export function bindViewerTools(viewer: ModelViewerEl | null): void {
  if (boundViewer && clickHandler) {
    boundViewer.removeEventListener("click", clickHandler as EventListener);
  }
  if (boundViewer && pointerDownHandler) {
    boundViewer.removeEventListener(
      "pointerdown",
      pointerDownHandler as EventListener,
    );
  }
  // Drop mesh backups from the previous scene; they'll be rebuilt on refresh.
  heatBackups = [];
  boundViewer = viewer;
  pointerDownHandler = (e: PointerEvent) => {
    if (e.button !== 0) {
      hasPointerDown = false;
      return;
    }
    hasPointerDown = true;
    downX = e.clientX;
    downY = e.clientY;
  };
  clickHandler = (e: MouseEvent) => {
    if ((toolMode !== "measure" && toolMode !== "pin") || !boundViewer) return;
    if (
      hasPointerDown &&
      Math.hypot(e.clientX - downX, e.clientY - downY) > 5
    ) {
      hasPointerDown = false;
      return;
    }
    hasPointerDown = false;
    if (toolMode === "pin") {
      handlePinClick(boundViewer, e);
      return;
    }
    handleMeasureClick(boundViewer, e);
  };
  if (boundViewer && pointerDownHandler && clickHandler) {
    boundViewer.addEventListener(
      "pointerdown",
      pointerDownHandler as EventListener,
    );
    boundViewer.addEventListener("click", clickHandler as EventListener);
  }
  if (boundViewer) {
    boundViewer.dataset.toolActive = toolMode === "orbit" ? "false" : "true";
  }
  applyCameraControls();
  if (sectionEnabled) applySectionPlane();
}

export function setToolMode(mode: ToolMode): void {
  toolMode = mode;
  if (boundViewer) {
    boundViewer.dataset.toolActive = mode === "orbit" ? "false" : "true";
  }
  if (mode !== "measure") {
    pendingPoint = null;
    onPendingChange?.(false);
  }
  if (mode === "section") {
    sectionEnabled = true;
    applySectionPlane();
  }
  applyCameraControls();
}

export function setSectionAxis(axis: SectionAxis): void {
  sectionAxis = axis;
  if (sectionEnabled) applySectionPlane();
}

export function setSectionT(t: number): void {
  sectionT = clamp01(t);
  if (sectionEnabled) applySectionPlane();
}

export function setSectionEnabled(on: boolean): void {
  sectionEnabled = on;
  if (!on) clearSectionPlane();
  else applySectionPlane();
}

export function isSectionEnabled(): boolean {
  return sectionEnabled;
}

export function getSectionAxis(): SectionAxis {
  return sectionAxis;
}

export function getSectionT(): number {
  return sectionT;
}

export function clearMeasurements(): void {
  measurements = [];
  pendingPoint = null;
  onPendingChange?.(false);
  removeHotspots();
  onMeasurementsChange?.(measurements);
}

export function removeMeasurement(id: number): void {
  measurements = measurements.filter((m) => m.id !== id);
  if (measurements.length === 0) {
    removeHotspots();
  }
  onMeasurementsChange?.(measurements);
}

export function focusMeasurement(id: number): void {
  if (!boundViewer) return;
  const item = measurements.find((m) => m.id === id);
  if (!item) return;
  removeHotspots();
  addHotspot(boundViewer, item.a, "A");
  addHotspot(boundViewer, item.b, "B");
}

export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters)) return "—";
  if (Math.abs(meters) >= 1) return `${meters.toFixed(3)} m`;
  return `${(meters * 1000).toFixed(1)} mm`;
}

export function readModelExtents(viewer: ModelViewerEl | null): {
  size: { x: number; y: number; z: number };
  center: { x: number; y: number; z: number };
} | null {
  if (!viewer?.getDimensions || !viewer.getBoundingBoxCenter) return null;
  try {
    const size = viewer.getDimensions();
    const center = viewer.getBoundingBoxCenter();
    if (!size || !center) return null;
    return {
      size: {
        x: size.x * unitScale,
        y: size.y * unitScale,
        z: size.z * unitScale,
      },
      center,
    };
  } catch {
    return null;
  }
}

function applyCameraControls(): void {
  if (!boundViewer) return;
  boundViewer.cameraControls = toolMode !== "fitout";
}

export type RoomFloorBounds = {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floorY: number;
  midY: number;
};

export function readRoomFloorBounds(viewerEl?: HTMLElement | null): RoomFloorBounds | null {
  const viewer = (viewerEl as ModelViewerEl | null) ?? boundViewer;
  const ext = readModelExtents(viewer);
  if (!ext) return null;
  const scale = unitScale || 1;
  const halfX = ext.size.x / 2;
  const halfY = ext.size.y / 2;
  const halfZ = ext.size.z / 2;
  const cx = ext.center.x * scale;
  const cy = ext.center.y * scale;
  const cz = ext.center.z * scale;
  return {
    minX: cx - halfX,
    maxX: cx + halfX,
    minZ: cz - halfZ,
    maxZ: cz + halfZ,
    floorY: cy - halfY,
    midY: cy,
  };
}

export function projectLocalPointToViewport(
  viewerEl: HTMLElement | null,
  xMeters: number,
  yMeters: number,
  zMeters: number,
): { x: number; y: number } | null {
  const viewer = (viewerEl as ModelViewerEl | null) ?? boundViewer;
  if (!viewer) return null;
  const scene = getMvScene(viewer) as any;
  const camera = scene?.camera as Camera | undefined;
  if (!scene || !camera) return null;
  const rect = viewer.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  const scale = unitScale || 1;
  const local = new Vector3(xMeters / scale, yMeters / scale, zMeters / scale);
  const targetObj = (scene.target as Object3D | undefined) ?? (scene as Object3D);
  targetObj.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);

  const world = targetObj.localToWorld(local);
  world.project(camera);
  if (!Number.isFinite(world.x) || !Number.isFinite(world.y)) return null;

  return {
    x: (world.x * 0.5 + 0.5) * rect.width,
    y: (-world.y * 0.5 + 0.5) * rect.height,
  };
}

const layoutRaycaster = new Raycaster();

export function unprojectViewportToHorizontalPlane(
  viewerEl: HTMLElement | null,
  clientX: number,
  clientY: number,
  planeYMeters: number,
): { x: number; z: number } | null {
  const viewer = (viewerEl as ModelViewerEl | null) ?? boundViewer;
  if (!viewer) return null;
  const scene = getMvScene(viewer) as any;
  const camera = scene?.camera as Camera | undefined;
  if (!scene || !camera) return null;
  const rect = viewer.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;

  const scale = unitScale || 1;
  const ndc = new Vector2(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -((clientY - rect.top) / rect.height) * 2 + 1,
  );
  const targetObj = (scene.target as Object3D | undefined) ?? (scene as Object3D);
  targetObj.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);

  const planeOriginWorld = targetObj.localToWorld(
    new Vector3(0, planeYMeters / scale, 0),
  );
  const upWorld = new Vector3(0, 1, 0)
    .transformDirection(targetObj.matrixWorld)
    .normalize();
  const worldPlane = new Plane().setFromNormalAndCoplanarPoint(
    upWorld,
    planeOriginWorld,
  );

  layoutRaycaster.setFromCamera(ndc, camera);
  const hitWorld = new Vector3();
  if (!layoutRaycaster.ray.intersectPlane(worldPlane, hitWorld)) return null;

  const hitLocal = targetObj.worldToLocal(hitWorld);
  return {
    x: hitLocal.x * scale,
    z: hitLocal.z * scale,
  };
}

function handlePinClick(viewer: ModelViewerEl, e: MouseEvent): void {
  if (!viewer.positionAndNormalFromPoint) return;
  const hit = viewer.positionAndNormalFromPoint(e.clientX, e.clientY);
  if (!hit) return;
  if (
    sectionEnabled &&
    activeSectionPlane &&
    activeSectionPlane.distanceToPoint(
      new Vector3(hit.position.x, hit.position.y, hit.position.z),
    ) < -1e-4
  ) {
    return;
  }
  onPinSurfaceClick?.({
    x: hit.position.x,
    y: hit.position.y,
    z: hit.position.z,
    nx: hit.normal.x,
    ny: hit.normal.y,
    nz: hit.normal.z,
  });
}

/**
 * Raycast a single normalized viewport coordinate (nx, ny in [0, 1]) against
 * the bound <model-viewer> mesh surface, honoring any active section plane.
 */
export function raycastNormalizedPoint(
  nx: number,
  ny: number,
): MeasurePoint | null {
  if (!boundViewer || !boundViewer.positionAndNormalFromPoint) return null;
  const rect = boundViewer.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const clientX = rect.left + Math.min(Math.max(nx, 0), 1) * rect.width;
  const clientY = rect.top + Math.min(Math.max(ny, 0), 1) * rect.height;
  const hit = boundViewer.positionAndNormalFromPoint(clientX, clientY);
  if (!hit) return null;
  if (
    sectionEnabled &&
    activeSectionPlane &&
    activeSectionPlane.distanceToPoint(
      new Vector3(hit.position.x, hit.position.y, hit.position.z),
    ) < -1e-4
  ) {
    return null;
  }
  return {
    x: hit.position.x,
    y: hit.position.y,
    z: hit.position.z,
    nx: hit.normal.x,
    ny: hit.normal.y,
    nz: hit.normal.z,
  };
}

/**
 * Project a normalized 2D detection bounding box [x1, y1, x2, y2] onto the 3D
 * mesh by probing its center first and falling back to an inner 3x3 grid when
 * the exact center hits a mesh hole (common on windows or sparse scans).
 */
export function raycastNormalizedBox(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): MeasurePoint | null {
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const dx = Math.max((x2 - x1) * 0.22, 0.012);
  const dy = Math.max((y2 - y1) * 0.22, 0.012);
  const probes: Array<[number, number]> = [
    [cx, cy],
    [cx, cy - dy],
    [cx, cy + dy],
    [cx - dx, cy],
    [cx + dx, cy],
    [cx - dx, cy - dy],
    [cx + dx, cy - dy],
    [cx - dx, cy + dy],
    [cx + dx, cy + dy],
  ];
  for (const [px, py] of probes) {
    const hit = raycastNormalizedPoint(px, py);
    if (hit) return hit;
  }
  return null;
}

function handleMeasureClick(viewer: ModelViewerEl, e: MouseEvent): void {
  if (!viewer.positionAndNormalFromPoint) return;
  const hit = viewer.positionAndNormalFromPoint(e.clientX, e.clientY);
  if (!hit) return;

  if (
    sectionEnabled &&
    activeSectionPlane &&
    activeSectionPlane.distanceToPoint(
      new Vector3(hit.position.x, hit.position.y, hit.position.z),
    ) < -1e-4
  ) {
    return;
  }

  const point: MeasurePoint = {
    x: hit.position.x,
    y: hit.position.y,
    z: hit.position.z,
    nx: hit.normal.x,
    ny: hit.normal.y,
    nz: hit.normal.z,
  };

  if (!pendingPoint) {
    removeHotspots();
    addHotspot(viewer, point, "A");
    pendingPoint = point;
    onPendingChange?.(true);
    return;
  }

  addHotspot(viewer, point, "B");
  const a = pendingPoint;
  const b = point;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) * unitScale;
  measurements = [
    ...measurements,
    { id: measureSeq++, a, b, distance },
  ];
  pendingPoint = null;
  onPendingChange?.(false);
  onMeasurementsChange?.(measurements);
  onMeasureComplete?.();
}

function addHotspot(viewer: ModelViewerEl, p: MeasurePoint, label: string): void {
  hotspotSeq += 1;
  const el = document.createElement("button");
  el.type = "button";
  el.className = "measure-hotspot";
  el.slot = `hotspot-m${hotspotSeq}`;
  el.dataset.position = `${p.x}m ${p.y}m ${p.z}m`;
  el.dataset.normal = `${p.nx}m ${p.ny}m ${p.nz}m`;
  el.textContent = label;
  el.setAttribute("aria-label", `Measure point ${label}`);
  viewer.appendChild(el);
}

function removeHotspots(): void {
  if (!boundViewer) return;
  boundViewer
    .querySelectorAll(".measure-hotspot")
    .forEach((node) => node.remove());
  hotspotSeq = 0;
}

function getMvScene(viewer: ModelViewerEl): Object3D | null {
  try {
    return (viewer as any)[$scene] ?? null;
  } catch {
    return null;
  }
}

function getThreeRenderer(viewer: ModelViewerEl): {
  localClippingEnabled: boolean;
} | null {
  try {
    const rendererHost = (viewer as any)[$renderer];
    return rendererHost?.threeRenderer ?? null;
  } catch {
    return null;
  }
}

function requestRender(viewer: ModelViewerEl): void {
  try {
    (viewer as any)[$needsRender]?.();
  } catch {
    // ignore
  }
}

export function applySectionPlane(): void {
  const viewer = boundViewer;
  if (!viewer || !sectionEnabled) return;

  const extents = readModelExtents(viewer);
  const scene = getMvScene(viewer);
  const threeRenderer = getThreeRenderer(viewer);
  if (!extents || !scene || !threeRenderer) return;

  const { size, center } = extents;
  const axisSize = size[sectionAxis] || 1;
  const half = axisSize / 2;
  const pos = center[sectionAxis] - half + sectionT * axisSize;

  const normal = new Vector3(
    sectionAxis === "x" ? 1 : 0,
    sectionAxis === "y" ? 1 : 0,
    sectionAxis === "z" ? 1 : 0,
  );
  const point = new Vector3(
    sectionAxis === "x" ? pos : center.x,
    sectionAxis === "y" ? pos : center.y,
    sectionAxis === "z" ? pos : center.z,
  );
  const plane = new Plane().setFromNormalAndCoplanarPoint(normal, point);
  activeSectionPlane = plane;

  threeRenderer.localClippingEnabled = true;

  scene.traverse((obj) => {
    const mesh = obj as Mesh;
    if (
      !mesh.isMesh ||
      mesh.name === SECTION_HELPER_NAME ||
      mesh.name.startsWith("__nequ3d_") ||
      Boolean(mesh.parent?.name?.startsWith("__nequ3d_"))
    ) {
      return;
    }
    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    mats.forEach((mat) => {
      if (!mat) return;
      const m = mat as Material & { clippingPlanes?: Plane[] };
      m.clippingPlanes = [plane];
      m.clipShadows = true;
      m.needsUpdate = true;
    });
  });

  updateSectionHelper(scene, point, normal, size);
  syncPinHotspotClipping();
  requestRender(viewer);
}

function clearSectionPlane(): void {
  activeSectionPlane = null;
  const viewer = boundViewer;
  if (!viewer) return;
  const scene = getMvScene(viewer);
  const threeRenderer = getThreeRenderer(viewer);
  if (scene) {
    scene.traverse((obj) => {
      const mesh = obj as Mesh;
      if (!mesh.isMesh) return;
      if (mesh.name === SECTION_HELPER_NAME) {
        mesh.visible = false;
        return;
      }
      if (
        mesh.name.startsWith("__nequ3d_") ||
        Boolean(mesh.parent?.name?.startsWith("__nequ3d_"))
      ) {
        return;
      }
      const mats = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      mats.forEach((mat) => {
        if (!mat) return;
        const m = mat as Material & { clippingPlanes?: Plane[] };
        m.clippingPlanes = [];
        m.needsUpdate = true;
      });
    });
  }
  if (threeRenderer) threeRenderer.localClippingEnabled = false;
  syncPinHotspotClipping();
  requestRender(viewer);
}

/** Dim / mute pin overlays that sit on the clipped side of the section plane. */
function syncPinHotspotClipping(): void {
  if (!boundViewer) return;
  boundViewer.querySelectorAll<HTMLElement>(".pin-hotspot").forEach((el) => {
    if (!sectionEnabled || !activeSectionPlane) {
      el.classList.remove("pin-clipped");
      el.hidden = false;
      return;
    }
    const id = Number(el.dataset.pinId);
    const note = pinNotes.find((p) => p.id === id);
    if (!note) {
      el.classList.remove("pin-clipped");
      return;
    }
    const pt = new Vector3(
      note.position.x,
      note.position.y,
      note.position.z,
    );
    // Negative distance = opposite the plane normal = clipped away.
    const clipped = activeSectionPlane.distanceToPoint(pt) < -0.02;
    el.classList.toggle("pin-clipped", clipped);
    el.hidden = clipped;
  });
}

function updateSectionHelper(
  scene: Object3D,
  point: Vector3,
  normal: Vector3,
  size: { x: number; y: number; z: number },
): void {
  let helper = scene.getObjectByName(SECTION_HELPER_NAME) as Mesh | undefined;
  const span = Math.max(size.x, size.y, size.z) * 1.2;

  if (!helper) {
    const geo = new PlaneGeometry(1, 1);
    const mat = new MeshBasicMaterial({
      color: 0x00d2e6,
      transparent: true,
      opacity: 0.18,
      side: DoubleSide,
      depthWrite: false,
    });
    helper = new Mesh(geo, mat);
    helper.name = SECTION_HELPER_NAME;
    helper.renderOrder = 999;
    helper.raycast = () => {};
    scene.add(helper);
  }

  helper.visible = true;
  helper.position.copy(point);
  helper.scale.set(span, span, 1);
  helper.lookAt(point.clone().add(normal));
}

const ZONE_HIGHLIGHT_NAME = "__nequ3d_zone_highlight";

export type ZoneHighlightInput = {
  id?: string;
  label?: string;
  status?: string;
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

function getModelRoot(modelScene: any): Object3D | null {
  const gltfScene = modelScene?.currentGLTF?.scene as Object3D | undefined;
  if (gltfScene) return gltfScene;
  const gltfs = modelScene?.currentGLTFs as
    | Array<{ scene?: Object3D }>
    | undefined;
  if (Array.isArray(gltfs) && gltfs[0]?.scene) return gltfs[0].scene;
  return (modelScene as Object3D) ?? null;
}

function isHelperObject(obj: Object3D): boolean {
  if (obj.name.startsWith("__nequ3d_")) return true;
  if (obj.parent?.name?.startsWith("__nequ3d_")) return true;
  const low = (obj.name || "").toLowerCase();
  return low.includes("shadow") || low.includes("skybox");
}

function computeRootLocalBounds(root: Object3D): Box3 | null {
  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const box = new Box3();
  const tmp = new Vector3();
  const mat = new Matrix4();
  let found = false;

  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh || !mesh.visible || isHelperObject(mesh)) return;
    const geom = mesh.geometry as BufferGeometry | undefined;
    const pos = geom?.attributes?.position;
    if (!pos || pos.count === 0) return;
    mat.multiplyMatrices(invRoot, mesh.matrixWorld);
    const step = Math.max(1, Math.floor(pos.count / 8000));
    for (let i = 0; i < pos.count; i += step) {
      tmp.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(mat);
      box.expandByPoint(tmp);
      found = true;
    }
  });
  return found ? box : null;
}

function zoneStatusColorHex(status?: string): number {
  switch ((status || "").toLowerCase()) {
    case "replace":
      return 0xef4444;
    case "repair":
      return 0xf59e0b;
    case "ok":
      return 0x10b981;
    default:
      return 0x00d2e6;
  }
}

export function clearZoneHighlight(): void {
  const viewer = boundViewer;
  if (!viewer) return;
  const scene = getMvScene(viewer);
  if (!scene) return;
  const root = getModelRoot(scene) || scene;
  const existing =
    root.getObjectByName(ZONE_HIGHLIGHT_NAME) ||
    scene.getObjectByName(ZONE_HIGHLIGHT_NAME);
  if (existing) {
    existing.visible = false;
    requestRender(viewer);
  }
}

export function highlightZone3D(zone: ZoneHighlightInput | null): boolean {
  const viewer = boundViewer;
  if (!viewer || !zone) {
    clearZoneHighlight();
    return false;
  }
  const scene = getMvScene(viewer);
  if (!scene) return false;
  const root = getModelRoot(scene) || scene;
  const rootBox = computeRootLocalBounds(root);

  let minArr: number[] | undefined;
  let maxArr: number[] | undefined;
  let boxScale = 1;

  if (unitScale === 1) {
    if (zone.bbox_m?.min?.length === 3 && zone.bbox_m?.max?.length === 3) {
      minArr = zone.bbox_m.min;
      maxArr = zone.bbox_m.max;
    } else if (zone.bbox?.min?.length === 3 && zone.bbox?.max?.length === 3) {
      minArr = zone.bbox.min;
      maxArr = zone.bbox.max;
    }
  } else {
    if (zone.bbox?.min?.length === 3 && zone.bbox?.max?.length === 3) {
      minArr = zone.bbox.min;
      maxArr = zone.bbox.max;
    } else if (zone.bbox_m?.min?.length === 3 && zone.bbox_m?.max?.length === 3) {
      minArr = zone.bbox_m.min;
      maxArr = zone.bbox_m.max;
      boxScale = 1 / unitScale;
    }
  }

  if ((!minArr || !maxArr) && rootBox) {
    minArr = [rootBox.min.x, rootBox.min.y, rootBox.min.z];
    maxArr = [rootBox.max.x, rootBox.max.y, rootBox.max.z];
    boxScale = 1;
  }
  if (!minArr || !maxArr) return false;

  const minX = minArr[0] * boxScale;
  const minY = minArr[1] * boxScale;
  const minZ = minArr[2] * boxScale;
  const maxX = maxArr[0] * boxScale;
  const maxY = maxArr[1] * boxScale;
  const maxZ = maxArr[2] * boxScale;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const sx = Math.max(0.04, (maxX - minX) * 1.015);
  const sy = Math.max(0.04, (maxY - minY) * 1.015);
  const sz = Math.max(0.04, (maxZ - minZ) * 1.015);

  const colorHex = zoneStatusColorHex(zone.status);
  let group = root.getObjectByName(ZONE_HIGHLIGHT_NAME) as Group | undefined;
  if (!group) {
    group = new Group();
    group.name = ZONE_HIGHLIGHT_NAME;

    const unitCube = new BoxGeometry(1, 1, 1);
    const fillMat = new MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.14,
      side: DoubleSide,
      depthWrite: false,
    });
    const fillMesh = new Mesh(unitCube, fillMat);
    fillMesh.name = "__nequ3d_zone_box";
    fillMesh.renderOrder = 997;
    fillMesh.raycast = () => {};

    const edgeGeo = new EdgesGeometry(unitCube);
    const edgeMat = new LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    const edgeLines = new LineSegments(edgeGeo, edgeMat);
    edgeLines.name = "__nequ3d_zone_edges";
    edgeLines.renderOrder = 998;
    edgeLines.raycast = () => {};

    group.add(fillMesh, edgeLines);
    root.add(group);
  } else {
    const fill = group.getObjectByName("__nequ3d_zone_box") as Mesh | undefined;
    if (fill) {
      (fill.material as MeshBasicMaterial).color.setHex(colorHex);
    }
    const edges = group.getObjectByName("__nequ3d_zone_edges") as
      | LineSegments
      | undefined;
    if (edges) {
      (edges.material as LineBasicMaterial).color.setHex(colorHex);
    }
  }

  group.visible = true;
  group.position.set(cx, cy, cz);
  group.scale.set(sx, sy, sz);

  // Smoothly focus <model-viewer> cameraTarget on the highlighted 3D zone
  try {
    const mvCenter = viewer.getBoundingBoxCenter?.();
    if (mvCenter && rootBox) {
      const rootCenter = new Vector3();
      rootBox.getCenter(rootCenter);
      const delta = new Vector3(
        cx - rootCenter.x,
        cy - rootCenter.y,
        cz - rootCenter.z,
      ).applyQuaternion(root.quaternion);
      const tx = mvCenter.x + delta.x;
      const ty = mvCenter.y + delta.y;
      const tz = mvCenter.z + delta.z;
      (viewer as any).cameraTarget = `${tx}m ${ty}m ${tz}m`;
    }
  } catch {
    /* ignore if camera target API not yet ready */
  }

  requestRender(viewer);
  return true;
}

const CLIENT_ZONE_HINTS: Array<[string, string[]]> = [
  ["kitchen", ["kitchen", "kuchni", "cook"]],
  ["bathroom", ["bath", "lazien", "łazien", "toilet", "wc", "shower"]],
  ["facade", ["facade", "elewac", "exterior", "wall_ext"]],
  ["roof", ["roof", "dach", "ceiling_ext"]],
  ["floor", ["floor", "podlog", "podłog", "slab"]],
  ["living", ["living", "salon", "lounge"]],
  ["corridor", ["corridor", "hall", "korytarz"]],
  ["structure", ["struct", "beam", "column", "pillar"]],
];

function guessClientZoneId(name: string): string {
  const low = name.toLowerCase();
  for (const [zid, hints] of CLIENT_ZONE_HINTS) {
    if (hints.some((h) => low.includes(h))) return zid;
  }
  return "scan_envelope";
}

/** Normalize stage up-axis; Reality Scan / OpenUSD may be Y or Z. */
export function resolveViewerUpAxis(upAxis?: string | null): "Y" | "Z" {
  return String(upAxis || "Y").trim().toUpperCase() === "Z" ? "Z" : "Y";
}

/**
 * Computes exact world-space m² / m³ metrics from loaded Three.js meshes
 * when previewing a direct .glb or loading an older manifest without m² fields.
 * Normal split matches Core twin_manifest.py (n_up along Y or Z).
 */
export function enrichZonesFromViewer<T extends ZoneHighlightInput>(
  viewerEl: HTMLElement | null,
  existingZones: T[],
  upAxis?: string | null,
): T[] {
  const viewer = (viewerEl as ModelViewerEl | null) ?? boundViewer;
  if (!viewer) return existingZones;
  const scene = getMvScene(viewer);
  if (!scene) return existingZones;
  const root = getModelRoot(scene);
  if (!root) return existingZones;

  const axis = resolveViewerUpAxis(upAxis);
  const zUp = axis === "Z";

  root.updateMatrixWorld(true);
  const invRoot = root.matrixWorld.clone().invert();
  const mat = new Matrix4();
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const ab = new Vector3();
  const ac = new Vector3();
  const cross = new Vector3();

  type Acc = {
    label: string;
    prims: number;
    floorM2: number;
    wallM2: number;
    ceilingM2: number;
    areaM2: number;
    box: Box3;
  };
  const byZone = new Map<string, Acc>();
  let totalAreaM2 = 0;
  let totalFloorM2 = 0;
  let totalWallM2 = 0;
  let totalCeilingM2 = 0;
  const totalBox = new Box3();
  let totalPrims = 0;

  root.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh || !mesh.visible || isHelperObject(mesh)) return;
    const geom = mesh.geometry as BufferGeometry | undefined;
    const pos = geom?.attributes?.position;
    if (!pos || pos.count < 3) return;

    mat.multiplyMatrices(invRoot, mesh.matrixWorld);
    const meshBox = new Box3();
    let meshArea = 0;
    let meshFloor = 0;
    let meshWall = 0;
    let meshCeiling = 0;
    const idx = geom.index;
    const triCount = idx
      ? Math.floor(idx.count / 3)
      : Math.floor(pos.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      a.set(pos.getX(i0), pos.getY(i0), pos.getZ(i0)).applyMatrix4(mat);
      b.set(pos.getX(i1), pos.getY(i1), pos.getZ(i1)).applyMatrix4(mat);
      c.set(pos.getX(i2), pos.getY(i2), pos.getZ(i2)).applyMatrix4(mat);
      meshBox.expandByPoint(a).expandByPoint(b).expandByPoint(c);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      cross.crossVectors(ab, ac);
      const len = cross.length();
      if (len > 1e-11) {
        const triArea = 0.5 * len * unitScale * unitScale;
        // Same thresholds as nequ3d-core/twin_manifest.compute_surface_breakdown_m2
        const nUp = (zUp ? cross.z : cross.y) / len;
        meshArea += triArea;
        if (nUp >= 0.65) meshFloor += triArea;
        else if (nUp <= -0.65) meshCeiling += triArea;
        else if (Math.abs(nUp) <= 0.45) meshWall += triArea;
      }
    }

    if (meshBox.isEmpty()) return;
    totalPrims += 1;
    totalAreaM2 += meshArea;
    totalFloorM2 += meshFloor;
    totalWallM2 += meshWall;
    totalCeilingM2 += meshCeiling;
    totalBox.union(meshBox);

    const hintBlob = `${mesh.name || ""} ${mesh.parent?.name || ""}`;
    const zid = guessClientZoneId(hintBlob);
    const cur = byZone.get(zid);
    if (cur) {
      cur.prims += 1;
      cur.floorM2 += meshFloor;
      cur.wallM2 += meshWall;
      cur.ceilingM2 += meshCeiling;
      cur.areaM2 += meshArea;
      cur.box.union(meshBox);
    } else {
      byZone.set(zid, {
        label:
          zid === "scan_envelope"
            ? "Main Scan Zone"
            : zid.charAt(0).toUpperCase() + zid.slice(1),
        prims: 1,
        floorM2: meshFloor,
        wallM2: meshWall,
        ceilingM2: meshCeiling,
        areaM2: meshArea,
        box: meshBox.clone(),
      });
    }
  });

  if (totalPrims === 0 || totalBox.isEmpty()) return existingZones;

  const boxToMetrics = (box: Box3) => {
    const minM = [
      Number((box.min.x * unitScale).toFixed(4)),
      Number((box.min.y * unitScale).toFixed(4)),
      Number((box.min.z * unitScale).toFixed(4)),
    ];
    const maxM = [
      Number((box.max.x * unitScale).toFixed(4)),
      Number((box.max.y * unitScale).toFixed(4)),
      Number((box.max.z * unitScale).toFixed(4)),
    ];
    const dx = Math.max(0, maxM[0] - minM[0]);
    const dy = Math.max(0, maxM[1] - minM[1]);
    const dz = Math.max(0, maxM[2] - minM[2]);
    // Y-up footprint = XZ; Z-up footprint = XY (matches twin_manifest._bbox_dimensions_m)
    const footprint = zUp ? dx * dy : dx * dz;
    return {
      bbox_m: { min: minM, max: maxM },
      footprint_m2: Number(footprint.toFixed(2)),
      volume_m3: Number((dx * dy * dz).toFixed(2)),
    };
  };

  if (!existingZones.length) {
    const out: T[] = [];
    byZone.forEach((acc, zid) => {
      const m = boxToMetrics(acc.box);
      out.push({
        id: zid,
        label: acc.label,
        status: "unknown",
        prim_count: acc.prims,
        floor_area_m2: Number(acc.floorM2.toFixed(2)),
        wall_area_m2: Number(acc.wallM2.toFixed(2)),
        ceiling_area_m2: Number(acc.ceilingM2.toFixed(2)),
        surface_area_m2: Number(acc.areaM2.toFixed(2)),
        footprint_m2: m.footprint_m2,
        volume_m3: m.volume_m3,
        bbox_m: m.bbox_m,
      } as T);
    });
    return out;
  }

  // Backfill missing normal-decomposed floor/wall/ceiling m² on single-zone scans or legacy manifests
  if (
    existingZones.length === 1 &&
    !(existingZones[0].floor_area_m2 && existingZones[0].floor_area_m2 > 0)
  ) {
    const m = boxToMetrics(totalBox);
    const rawLabel = String(existingZones[0].label || "");
    const cleanLabel =
      !rawLabel ||
      rawLabel.toLowerCase().startsWith("zone jan") ||
      rawLabel.toLowerCase().includes("poly") ||
      rawLabel === "Scan Envelope"
        ? "Main Scan Zone"
        : rawLabel;
    return [
      {
        ...existingZones[0],
        label: cleanLabel,
        floor_area_m2: Number(totalFloorM2.toFixed(2)),
        wall_area_m2: Number(totalWallM2.toFixed(2)),
        ceiling_area_m2: Number(totalCeilingM2.toFixed(2)),
        surface_area_m2:
          existingZones[0].surface_area_m2 && existingZones[0].surface_area_m2 > 0
            ? existingZones[0].surface_area_m2
            : Number(totalAreaM2.toFixed(2)),
        footprint_m2: existingZones[0].footprint_m2 || m.footprint_m2,
        volume_m3: existingZones[0].volume_m3 || m.volume_m3,
        bbox_m: existingZones[0].bbox_m || m.bbox_m,
      },
    ];
  }

  return existingZones;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

/* ── Damage heatmap (Gaussian RBF from pin notes) ─────────────────── */

type HeatMatBackup = {
  mat: Material & { vertexColors?: boolean; needsUpdate?: boolean };
  vertexColors: boolean;
};

type HeatMeshBackup = {
  mesh: Mesh;
  hadColorAttr: boolean;
  colorAttr: BufferAttribute | null;
  materials: HeatMatBackup[];
};

let heatmapEnabled = false;
let heatmapRadiusM = 0.8;
let heatBackups: HeatMeshBackup[] = [];

const heatMid = new Color(0xf6ad55);
const heatHot = new Color(0xe53e3e);
const heatTmpA = new Color();
const heatWorldPos = new Vector3();
const heatWorldNrm = new Vector3();
const heatPinNrm = new Vector3();
const heatMat4 = new Matrix4();

export function isHeatmapEnabled(): boolean {
  return heatmapEnabled;
}

export function getHeatmapRadiusM(): number {
  return heatmapRadiusM;
}

export function setHeatmapRadiusM(meters: number): void {
  const next = Number(meters);
  heatmapRadiusM =
    Number.isFinite(next) && next > 0.05 ? Math.min(5, next) : 0.8;
  if (heatmapEnabled) refreshDamageHeatmap();
}

export function setHeatmapEnabled(on: boolean): void {
  heatmapEnabled = Boolean(on);
  if (heatmapEnabled) {
    refreshDamageHeatmap();
  } else {
    clearDamageHeatmap();
  }
}

function pinSeverityWeight(kind: string): number {
  const k = String(kind || "note").toLowerCase();
  if (k === "replace" || k === "damage" || k === "critical") return 1;
  if (k === "repair" || k === "issue" || k === "warn") return 0.72;
  return 0.45;
}

export function refreshDamageHeatmap(): void {
  if (!heatmapEnabled || !boundViewer) {
    clearDamageHeatmap();
    return;
  }
  const scene = getMvScene(boundViewer);
  if (!scene) {
    clearDamageHeatmap();
    return;
  }

  // Restore previous paint before recomputing (keeps backups accurate).
  restoreHeatBackups();

  const pins = pinNotes;
  if (!pins.length) {
    requestRender(boundViewer);
    return;
  }

  const sigma = Math.max(0.05, heatmapRadiusM / Math.max(unitScale, 1e-6));
  const twoSigma2 = 2 * sigma * sigma;
  const cutoff = 3 * sigma;
  const cutoff2 = cutoff * cutoff;

  const pinData = pins.map((pin) => {
    const p = pin.position;
    return {
      x: p.x,
      y: p.y,
      z: p.z,
      nx: p.nx,
      ny: p.ny,
      nz: p.nz,
      w: pinSeverityWeight(pin.kind),
    };
  });

  scene.updateMatrixWorld(true);
  const backups: HeatMeshBackup[] = [];
  const meshBox = new Box3();
  const MAX_EVAL = 120_000;

  scene.traverse((obj) => {
    const mesh = obj as Mesh;
    if (!mesh.isMesh || !mesh.visible || isHelperObject(mesh)) return;
    const geom = mesh.geometry as BufferGeometry | undefined;
    if (!geom?.attributes?.position) return;

    const posAttr = geom.attributes.position as BufferAttribute;
    const nrmAttr = geom.attributes.normal as BufferAttribute | undefined;
    const count = posAttr.count;
    if (count < 3) return;

    heatMat4.copy(mesh.matrixWorld);
    if (!geom.boundingBox) geom.computeBoundingBox();
    if (geom.boundingBox) {
      meshBox.copy(geom.boundingBox).applyMatrix4(heatMat4);
      let near = false;
      for (const pin of pinData) {
        const cx = clamp(pin.x, meshBox.min.x, meshBox.max.x);
        const cy = clamp(pin.y, meshBox.min.y, meshBox.max.y);
        const cz = clamp(pin.z, meshBox.min.z, meshBox.max.z);
        const dx = pin.x - cx;
        const dy = pin.y - cy;
        const dz = pin.z - cz;
        if (dx * dx + dy * dy + dz * dz <= cutoff2) {
          near = true;
          break;
        }
      }
      if (!near) return;
    }

    const stride = Math.max(1, Math.ceil(count / MAX_EVAL));
    const intensities = new Float32Array(count);
    let maxI = 0;

    for (let i = 0; i < count; i += stride) {
      heatWorldPos.fromBufferAttribute(posAttr, i).applyMatrix4(heatMat4);

      if (nrmAttr) {
        heatWorldNrm
          .fromBufferAttribute(nrmAttr, i)
          .transformDirection(heatMat4)
          .normalize();
      } else {
        heatWorldNrm.set(0, 1, 0);
      }

      let sum = 0;
      for (const pin of pinData) {
        const dx = heatWorldPos.x - pin.x;
        const dy = heatWorldPos.y - pin.y;
        const dz = heatWorldPos.z - pin.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > cutoff2) continue;

        let facing = 1;
        const pnLen = Math.hypot(pin.nx, pin.ny, pin.nz);
        if (pnLen > 1e-6 && nrmAttr) {
          heatPinNrm.set(pin.nx / pnLen, pin.ny / pnLen, pin.nz / pnLen);
          facing = heatWorldNrm.dot(heatPinNrm);
          if (facing <= 0) continue;
        }

        sum += pin.w * facing * Math.exp(-d2 / twoSigma2);
      }
      intensities[i] = sum;
      if (sum > maxI) maxI = sum;

      // Fill stride gap with same sample so color buffer stays dense & cheap.
      if (stride > 1) {
        const end = Math.min(count, i + stride);
        for (let j = i + 1; j < end; j++) intensities[j] = sum;
      }
    }

    if (maxI < 1e-8) return;

    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const t = intensities[i] / maxI;
      // t≈0 stays white so textured mesh keeps looking normal (no full-blue wash).
      if (t < 0.04) {
        colors[i * 3] = 1;
        colors[i * 3 + 1] = 1;
        colors[i * 3 + 2] = 1;
      } else {
        heatColorRamp(t, heatTmpA);
        colors[i * 3] = heatTmpA.r;
        colors[i * 3 + 1] = heatTmpA.g;
        colors[i * 3 + 2] = heatTmpA.b;
      }
    }

    const prevColor = geom.getAttribute("color") as BufferAttribute | null;
    const hadColorAttr = Boolean(prevColor);
    const colorClone =
      hadColorAttr && prevColor
        ? (prevColor.clone() as BufferAttribute)
        : null;

    geom.setAttribute("color", new Float32BufferAttribute(colors, 3));
    geom.attributes.color.needsUpdate = true;

    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];
    const matBackups: HeatMatBackup[] = [];
    for (const raw of mats) {
      if (!raw) continue;
      const mat = raw as Material & {
        vertexColors?: boolean;
        needsUpdate?: boolean;
      };
      matBackups.push({ mat, vertexColors: Boolean(mat.vertexColors) });
      mat.vertexColors = true;
      mat.needsUpdate = true;
    }

    backups.push({
      mesh,
      hadColorAttr,
      colorAttr: colorClone,
      materials: matBackups,
    });
  });

  heatBackups = backups;
  requestRender(boundViewer);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function clearDamageHeatmap(): void {
  restoreHeatBackups();
  if (boundViewer) requestRender(boundViewer);
}

function restoreHeatBackups(): void {
  for (const bak of heatBackups) {
    const geom = bak.mesh.geometry as BufferGeometry | undefined;
    if (geom) {
      if (bak.hadColorAttr && bak.colorAttr) {
        geom.setAttribute("color", bak.colorAttr);
        geom.attributes.color.needsUpdate = true;
      } else {
        geom.deleteAttribute("color");
      }
    }
    for (const mb of bak.materials) {
      mb.mat.vertexColors = mb.vertexColors;
      mb.mat.needsUpdate = true;
    }
  }
  heatBackups = [];
}

function heatColorRamp(t: number, out: Color): Color {
  const x = clamp01(t);
  // Soft amber → red (annotation weight). Avoid painting the whole twin navy.
  if (x < 0.55) {
    return out.setRGB(1, 1, 1).lerp(heatMid, x / 0.55);
  }
  return out.copy(heatMid).lerp(heatHot, (x - 0.55) / 0.45);
}
