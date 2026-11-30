import {
  $needsRender,
  $renderer,
  $scene,
} from "@google/model-viewer/lib/model-viewer-base.js";
import {
  Box3,
  BoxGeometry,
  DoubleSide,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Plane,
  PlaneGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from "three";

export type ToolMode = "orbit" | "measure" | "section" | "pin";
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

export type PinNote = {
  id: number;
  text: string;
  kind: string;
  position: MeasurePoint;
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

export function addPinNote(point: MeasurePoint, text: string, kind = "note"): PinNote {
  const note: PinNote = {
    id: pinSeq++,
    text: text.trim() || "Note",
    kind,
    position: point,
  };
  pinNotes = [...pinNotes, note];
  if (boundViewer) renderPinHotspot(boundViewer, note);
  onPinsChange?.(pinNotes);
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
}

export function clearPinNotes(): void {
  pinNotes = [];
  if (boundViewer) {
    boundViewer.querySelectorAll(".pin-hotspot").forEach((n) => n.remove());
  }
  onPinsChange?.(pinNotes);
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
    const note: PinNote = {
      id,
      text: String(raw.text || "Note"),
      kind: String(raw.kind || "note"),
      position: raw.position,
    };
    pinNotes.push(note);
    if (boundViewer) renderPinHotspot(boundViewer, note);
  }
  pinSeq = Math.max(pinSeq, maxId + 1);
  onPinsChange?.(pinNotes);
}

export function reattachPinHotspots(): void {
  if (!boundViewer) return;
  boundViewer.querySelectorAll(".pin-hotspot").forEach((n) => n.remove());
  for (const note of pinNotes) {
    renderPinHotspot(boundViewer, note);
  }
}

function renderPinHotspot(viewer: ModelViewerEl, note: PinNote): void {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "pin-hotspot";
  el.dataset.pinId = String(note.id);
  el.slot = `hotspot-p${note.id}`;
  el.dataset.position = `${note.position.x}m ${note.position.y}m ${note.position.z}m`;
  el.dataset.normal = `${note.position.nx}m ${note.position.ny}m ${note.position.nz}m`;
  el.title = note.text;
  el.innerHTML = `<span class="pin-badge">P${note.id}</span><span class="pin-label"></span>`;
  const lbl = el.querySelector<HTMLSpanElement>(".pin-label");
  if (lbl) lbl.textContent = note.text;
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
  applyCameraControls();
  if (sectionEnabled) applySectionPlane();
}

export function setToolMode(mode: ToolMode): void {
  toolMode = mode;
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
  boundViewer.cameraControls = true;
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
  requestRender(viewer);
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
