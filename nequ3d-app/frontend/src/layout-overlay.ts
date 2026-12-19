// frontend/src/layout-overlay.ts
import {
  getPinNotes,
  projectLocalPointToViewport,
  readRoomFloorBounds,
  unprojectViewportToHorizontalPlane,
  type RoomFloorBounds,
} from "./viewer-tools";

export type FitoutModule = {
  id: string;
  label: string;
  width_m: number;
  depth_m: number;
  center_x: number;
  center_z: number;
  pin_ref?: number;
  clearance: "ok" | "tight";
  source: "ai" | "user";
};

const SVG_NS = "http://www.w3.org/2000/svg";

export function evaluateFitoutClearance(
  mod: Pick<FitoutModule, "id" | "width_m" | "depth_m" | "center_x" | "center_z">,
  bounds: RoomFloorBounds | null,
  others: FitoutModule[],
): "ok" | "tight" {
  if (!bounds) return "ok";
  const roomW = bounds.maxX - bounds.minX;
  const roomD = bounds.maxZ - bounds.minZ;
  if (roomW <= 0.2 || roomD <= 0.2) return "ok";

  const minX = mod.center_x - mod.width_m / 2;
  const maxX = mod.center_x + mod.width_m / 2;
  const minZ = mod.center_z - mod.depth_m / 2;
  const maxZ = mod.center_z + mod.depth_m / 2;

  // Outside room envelope by > 5 cm
  if (
    minX < bounds.minX - 0.05 ||
    maxX > bounds.maxX + 0.05 ||
    minZ < bounds.minZ - 0.05 ||
    maxZ > bounds.maxZ + 0.05
  ) {
    return "tight";
  }

  // Remaining passage on the wider side of this module along X and Z
  const leftGap = minX - bounds.minX;
  const rightGap = bounds.maxX - maxX;
  const topGap = minZ - bounds.minZ;
  const botGap = bounds.maxZ - maxZ;
  if (Math.max(leftGap, rightGap) < 0.8 && Math.max(topGap, botGap) < 0.8) {
    return "tight";
  }

  // Overlap or < 0.80 m corridor squeeze against another module (ignoring direct adjacency <= 0.05m)
  for (const other of others) {
    if (other.id === mod.id) continue;
    const oMinX = other.center_x - other.width_m / 2;
    const oMaxX = other.center_x + other.width_m / 2;
    const oMinZ = other.center_z - other.depth_m / 2;
    const oMaxZ = other.center_z + other.depth_m / 2;

    const overlapX = Math.min(maxX, oMaxX) - Math.max(minX, oMinX);
    const overlapZ = Math.min(maxZ, oMaxZ) - Math.max(minZ, oMinZ);
    if (overlapX > 0.04 && overlapZ > 0.04) {
      return "tight";
    }
    const gapX = Math.max(oMinX - maxX, minX - oMaxX);
    const gapZ = Math.max(oMinZ - maxZ, minZ - oMaxZ);
    if (overlapZ > 0.15 && gapX > 0.08 && gapX < 0.8) return "tight";
    if (overlapX > 0.15 && gapZ > 0.08 && gapZ < 0.8) return "tight";
  }
  return "ok";
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export function renderLayout2DOverlay(
  svg: SVGSVGElement,
  viewer: HTMLElement | null,
  modules: FitoutModule[],
  draftRect: { x1: number; z1: number; x2: number; z2: number } | null,
  labels: { ok: string; tight: string; draftLabel: string; deleteTitle?: string },
  onRemove?: (id: string) => void,
): void {
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  if (!viewer) return;

  const rect = viewer.getBoundingClientRect();
  if (rect.width <= 10 || rect.height <= 10) return;
  svg.setAttribute("viewBox", `0 0 ${Math.round(rect.width)} ${Math.round(rect.height)}`);

  const bounds = readRoomFloorBounds(viewer);
  if (!bounds) return;
  const planeY = bounds.midY;

  const pTL = projectLocalPointToViewport(viewer, bounds.minX, planeY, bounds.minZ);
  const pTR = projectLocalPointToViewport(viewer, bounds.maxX, planeY, bounds.minZ);
  const pBL = projectLocalPointToViewport(viewer, bounds.minX, planeY, bounds.maxZ);
  const pBR = projectLocalPointToViewport(viewer, bounds.maxX, planeY, bounds.maxZ);
  if (!pTL || !pTR || !pBL || !pBR) return;

  // 1. Metric 1.0 m architectural grid
  const gridGroup = svgEl("g", { opacity: "0.38" });
  const startX = Math.ceil(bounds.minX);
  const endX = Math.floor(bounds.maxX);
  for (let gx = startX; gx <= endX; gx += 1) {
    const a = projectLocalPointToViewport(viewer, gx, planeY, bounds.minZ);
    const b = projectLocalPointToViewport(viewer, gx, planeY, bounds.maxZ);
    if (a && b) {
      gridGroup.appendChild(
        svgEl("line", {
          x1: a.x.toFixed(1),
          y1: a.y.toFixed(1),
          x2: b.x.toFixed(1),
          y2: b.y.toFixed(1),
          stroke: "#38bdf8",
          "stroke-width": "1",
          "stroke-dasharray": "3,5",
        }),
      );
    }
  }
  const startZ = Math.ceil(bounds.minZ);
  const endZ = Math.floor(bounds.maxZ);
  for (let gz = startZ; gz <= endZ; gz += 1) {
    const a = projectLocalPointToViewport(viewer, bounds.minX, planeY, gz);
    const b = projectLocalPointToViewport(viewer, bounds.maxX, planeY, gz);
    if (a && b) {
      gridGroup.appendChild(
        svgEl("line", {
          x1: a.x.toFixed(1),
          y1: a.y.toFixed(1),
          x2: b.x.toFixed(1),
          y2: b.y.toFixed(1),
          stroke: "#38bdf8",
          "stroke-width": "1",
          "stroke-dasharray": "3,5",
        }),
      );
    }
  }
  svg.appendChild(gridGroup);

  // 2. Room envelope outline
  const envPts = `${pTL.x.toFixed(1)},${pTL.y.toFixed(1)} ${pTR.x.toFixed(1)},${pTR.y.toFixed(1)} ${pBR.x.toFixed(1)},${pBR.y.toFixed(1)} ${pBL.x.toFixed(1)},${pBL.y.toFixed(1)}`;
  svg.appendChild(
    svgEl("polygon", {
      points: envPts,
      fill: "none",
      stroke: "#2dd4bf",
      "stroke-width": "1.6",
      "stroke-dasharray": "6,4",
      opacity: "0.78",
    }),
  );

  // 3. Exterior dimension lines (width & depth in meters)
  const roomW = bounds.maxX - bounds.minX;
  const roomD = bounds.maxZ - bounds.minZ;
  const minScreenX = Math.min(pTL.x, pTR.x, pBL.x, pBR.x);
  const maxScreenX = Math.max(pTL.x, pTR.x, pBL.x, pBR.x);
  const minScreenY = Math.min(pTL.y, pTR.y, pBL.y, pBR.y);
  const maxScreenY = Math.max(pTL.y, pTR.y, pBL.y, pBR.y);

  const dimGroup = svgEl("g", {});
  const topY = Math.max(58, minScreenY - 18);
  dimGroup.appendChild(
    svgEl("line", {
      x1: minScreenX.toFixed(1),
      y1: topY.toFixed(1),
      x2: maxScreenX.toFixed(1),
      y2: topY.toFixed(1),
      stroke: "#5eead4",
      "stroke-width": "1.5",
    }),
  );
  const wLabel = svgEl("text", {
    x: ((minScreenX + maxScreenX) / 2).toFixed(1),
    y: (topY - 6).toFixed(1),
    fill: "#99f6e4",
    "font-size": "12",
    "font-family": "monospace",
    "font-weight": "700",
    "text-anchor": "middle",
  });
  wLabel.textContent = `${roomW.toFixed(2)} m`;
  dimGroup.appendChild(wLabel);

  const leftX = Math.max(24, minScreenX - 18);
  dimGroup.appendChild(
    svgEl("line", {
      x1: leftX.toFixed(1),
      y1: minScreenY.toFixed(1),
      x2: leftX.toFixed(1),
      y2: maxScreenY.toFixed(1),
      stroke: "#5eead4",
      "stroke-width": "1.5",
    }),
  );
  const midYScreen = (minScreenY + maxScreenY) / 2;
  const dLabel = svgEl("text", {
    x: (leftX - 8).toFixed(1),
    y: midYScreen.toFixed(1),
    fill: "#99f6e4",
    "font-size": "12",
    "font-family": "monospace",
    "font-weight": "700",
    "text-anchor": "middle",
    transform: `rotate(-90 ${(leftX - 8).toFixed(1)} ${midYScreen.toFixed(1)})`,
  });
  dLabel.textContent = `${roomD.toFixed(2)} m`;
  dimGroup.appendChild(dLabel);
  svg.appendChild(dimGroup);

  // 4. Existing 3D pin anchor markers on 2D floorplan
  const pins = getPinNotes();
  for (const pin of pins) {
    const sp = projectLocalPointToViewport(
      viewer,
      pin.position.x,
      pin.position.y,
      pin.position.z,
    );
    if (!sp) continue;
    svg.appendChild(
      svgEl("circle", {
        cx: sp.x.toFixed(1),
        cy: sp.y.toFixed(1),
        r: "5",
        fill: "#f59e0b",
        stroke: "#0f172a",
        "stroke-width": "1.5",
        opacity: "0.85",
      }),
    );
  }

  // 5. Proposed & user-drawn Fit-out modules
  const drawModuleRect = (
    cx: number,
    cz: number,
    wM: number,
    dM: number,
    labelText: string,
    clearance: "ok" | "tight",
    isDraft = false,
    modId?: string,
  ) => {
    const c1 = projectLocalPointToViewport(viewer, cx - wM / 2, planeY, cz - dM / 2);
    const c2 = projectLocalPointToViewport(viewer, cx + wM / 2, planeY, cz - dM / 2);
    const c3 = projectLocalPointToViewport(viewer, cx + wM / 2, planeY, cz + dM / 2);
    const c4 = projectLocalPointToViewport(viewer, cx - wM / 2, planeY, cz + dM / 2);
    if (!c1 || !c2 || !c3 || !c4) return;

    const stroke = isDraft
      ? "#38bdf8"
      : clearance === "tight"
        ? "#f59e0b"
        : "#14b8a6";
    const fill = isDraft
      ? "rgba(56, 189, 248, 0.22)"
      : clearance === "tight"
        ? "rgba(245, 158, 11, 0.22)"
        : "rgba(20, 184, 166, 0.22)";

    const pts = `${c1.x.toFixed(1)},${c1.y.toFixed(1)} ${c2.x.toFixed(1)},${c2.y.toFixed(1)} ${c3.x.toFixed(1)},${c3.y.toFixed(1)} ${c4.x.toFixed(1)},${c4.y.toFixed(1)}`;
    const poly = svgEl("polygon", {
      points: pts,
      fill,
      stroke,
      "stroke-width": isDraft ? "2" : "2.2",
      "stroke-dasharray": isDraft ? "5,3" : "none",
    });
    svg.appendChild(poly);

    const midX = (c1.x + c2.x + c3.x + c4.x) / 4;
    const midY = (c1.y + c2.y + c3.y + c4.y) / 4;

    const canDelete = !isDraft && Boolean(modId && onRemove);
    const tagW = canDelete ? 164 : 144;
    const tagLeft = midX - tagW / 2;
    const textCenterX = canDelete ? midX - 9 : midX;

    const tagGroup = svgEl("g", canDelete ? { class: "fitout-tag-group" } : {});
    if (canDelete && modId && onRemove) {
      tagGroup.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onRemove(modId);
      });
    }

    const tagBg = svgEl("rect", {
      x: tagLeft.toFixed(1),
      y: (midY - 17).toFixed(1),
      width: String(tagW),
      height: "34",
      rx: "6",
      fill: "rgba(11, 15, 23, 0.90)",
      stroke,
      "stroke-width": "1.2",
    });
    tagGroup.appendChild(tagBg);

    const t1 = svgEl("text", {
      x: textCenterX.toFixed(1),
      y: (midY - 3).toFixed(1),
      fill: "#f8fafc",
      "font-size": "11",
      "font-family": "system-ui, sans-serif",
      "font-weight": "700",
      "text-anchor": "middle",
    });
    t1.textContent = labelText.length > 20 ? `${labelText.slice(0, 19)}…` : labelText;
    tagGroup.appendChild(t1);

    const t2 = svgEl("text", {
      x: textCenterX.toFixed(1),
      y: (midY + 11).toFixed(1),
      fill: clearance === "tight" ? "#fbbf24" : "#5eead4",
      "font-size": "10",
      "font-family": "monospace",
      "font-weight": "700",
      "text-anchor": "middle",
    });
    const statusTxt = isDraft ? "" : ` · ${clearance === "tight" ? labels.tight : labels.ok}`;
    t2.textContent = `${wM.toFixed(2)}×${dM.toFixed(2)}m${statusTxt}`;
    tagGroup.appendChild(t2);

    if (canDelete && modId && onRemove) {
      const delCx = tagLeft + tagW - 13;
      const delCy = midY;
      const delGroup = svgEl("g", {
        class: "fitout-del-hit",
        role: "button",
      });
      if (labels.deleteTitle) {
        const titleEl = svgEl("title", {});
        titleEl.textContent = labels.deleteTitle;
        delGroup.appendChild(titleEl);
      }
      delGroup.appendChild(
        svgEl("circle", {
          cx: delCx.toFixed(1),
          cy: delCy.toFixed(1),
          r: "8.5",
          fill: "rgba(239, 68, 68, 0.2)",
          stroke: "rgba(248, 113, 113, 0.7)",
          "stroke-width": "1",
        }),
      );
      const xTxt = svgEl("text", {
        x: delCx.toFixed(1),
        y: (delCy + 3.8).toFixed(1),
        fill: "#fca5a5",
        "font-size": "12.5",
        "font-family": "system-ui, sans-serif",
        "font-weight": "700",
        "text-anchor": "middle",
      });
      xTxt.textContent = "×";
      delGroup.appendChild(xTxt);
      delGroup.addEventListener("pointerdown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      delGroup.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onRemove(modId);
      });
      tagGroup.appendChild(delGroup);
    }
    svg.appendChild(tagGroup);
  };

  for (const mod of modules) {
    const clr = evaluateFitoutClearance(mod, bounds, modules);
    mod.clearance = clr;
    drawModuleRect(mod.center_x, mod.center_z, mod.width_m, mod.depth_m, mod.label, clr, false, mod.id);
  }

  if (draftRect) {
    const wM = Math.abs(draftRect.x2 - draftRect.x1);
    const dM = Math.abs(draftRect.z2 - draftRect.z1);
    if (wM >= 0.05 || dM >= 0.05) {
      drawModuleRect(
        (draftRect.x1 + draftRect.x2) / 2,
        (draftRect.z1 + draftRect.z2) / 2,
        Math.max(wM, 0.1),
        Math.max(dM, 0.1),
        labels.draftLabel,
        "ok",
        true,
      );
    }
  }
}

export function bindFitoutDrawGesture(
  svg: SVGSVGElement,
  getViewer: () => HTMLElement | null,
  isEnabled: () => boolean,
  onDraftChange: (draft: { x1: number; z1: number; x2: number; z2: number } | null) => void,
  onCommit: (rect: { centerX: number; centerZ: number; widthM: number; depthM: number }) => void,
): void {
  let startPt: { x: number; z: number } | null = null;
  let currentPt: { x: number; z: number } | null = null;

  const clampToBounds = (pt: { x: number; z: number }, bounds: RoomFloorBounds) => ({
    x: Math.min(bounds.maxX, Math.max(bounds.minX, pt.x)),
    z: Math.min(bounds.maxZ, Math.max(bounds.minZ, pt.z)),
  });

  svg.addEventListener("pointerdown", (e: PointerEvent) => {
    if (!isEnabled() || e.button !== 0) return;
    const viewer = getViewer();
    const bounds = readRoomFloorBounds(viewer);
    if (!viewer || !bounds) return;
    const rawHit = unprojectViewportToHorizontalPlane(viewer, e.clientX, e.clientY, bounds.midY);
    if (!rawHit) return;
    const hit = clampToBounds(rawHit, bounds);
    e.preventDefault();
    svg.setPointerCapture(e.pointerId);
    startPt = hit;
    currentPt = hit;
    onDraftChange({ x1: hit.x, z1: hit.z, x2: hit.x, z2: hit.z });
  });

  svg.addEventListener("pointermove", (e: PointerEvent) => {
    if (!startPt) return;
    const viewer = getViewer();
    const bounds = readRoomFloorBounds(viewer);
    if (!viewer || !bounds) return;
    const rawHit = unprojectViewportToHorizontalPlane(viewer, e.clientX, e.clientY, bounds.midY);
    if (!rawHit) return;
    const hit = clampToBounds(rawHit, bounds);
    currentPt = hit;
    onDraftChange({ x1: startPt.x, z1: startPt.z, x2: hit.x, z2: hit.z });
  });

  const finish = (e: PointerEvent, commit: boolean) => {
    if (!startPt) return;
    try {
      if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const a = startPt;
    const b = currentPt ?? startPt;
    startPt = null;
    currentPt = null;
    onDraftChange(null);

    if (!commit) return;
    const widthM = Math.round(Math.abs(b.x - a.x) * 100) / 100;
    const depthM = Math.round(Math.abs(b.z - a.z) * 100) / 100;
    if (widthM < 0.2 || depthM < 0.2) return;
    onCommit({
      centerX: Math.round(((a.x + b.x) / 2) * 100) / 100,
      centerZ: Math.round(((a.z + b.z) / 2) * 100) / 100,
      widthM,
      depthM,
    });
  };

  svg.addEventListener("pointerup", (e) => finish(e, true));
  svg.addEventListener("pointercancel", (e) => finish(e, false));
}

export async function compositeImageWithLayoutSVG(
  baseDataUrl: string,
  svg: SVGSVGElement | null,
): Promise<string> {
  if (!baseDataUrl || !svg || svg.hasAttribute("hidden") || svg.childElementCount === 0) {
    return baseDataUrl;
  }
  return new Promise<string>((resolve) => {
    const baseImg = new Image();
    baseImg.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = baseImg.naturalWidth || 1200;
      canvas.height = baseImg.naturalHeight || 800;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(baseDataUrl);
        return;
      }
      ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);

      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.querySelectorAll(".fitout-del-hit").forEach((n) => n.remove());
      clone.setAttribute("xmlns", SVG_NS);
      clone.setAttribute("width", String(canvas.width));
      clone.setAttribute("height", String(canvas.height));
      const xml = new XMLSerializer().serializeToString(clone);
      const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;

      const overlayImg = new Image();
      overlayImg.onload = () => {
        ctx.drawImage(overlayImg, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.9));
      };
      overlayImg.onerror = () => resolve(baseDataUrl);
      overlayImg.src = svgUrl;
    };
    baseImg.onerror = () => resolve(baseDataUrl);
    baseImg.src = baseDataUrl;
  });
}
