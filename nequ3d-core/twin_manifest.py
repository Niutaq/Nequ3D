"""Building Renovation Digital Twin manifest helpers (with normal-decomposed floor/wall/ceiling m² & m³ metrics)."""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
from typing import Any

try:
    from pxr import Usd, UsdGeom, UsdShade  # type: ignore
except ImportError:  # pragma: no cover - allows pure-Python unit tests outside Core container
    Usd = None  # type: ignore
    UsdGeom = None  # type: ignore
    UsdShade = None  # type: ignore


ZONE_HINTS = (
    ("kitchen", ("kitchen", "kuchnia", "cook")),
    ("bathroom", ("bath", "łazien", "toilet", "wc", "shower")),
    ("facade", ("facade", "façade", "elewac", "exterior", "wall_ext")),
    ("roof", ("roof", "dach", "ceiling_ext")),
    ("floor", ("floor", "podłog", "slab")),
    ("living", ("living", "salon", "lounge")),
    ("corridor", ("corridor", "hall", "korytarz")),
    ("structure", ("struct", "beam", "column", "pillar")),
)

RAW_SCAN_TOKENS = ("poly", "mdl_obj", "textured", "scan", "mesh_", "model", "geom")


def _file_sha256(path: str) -> str | None:
    if not path or not os.path.isfile(path):
        return None
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def compute_surface_breakdown_m2(
    world_pts_m: list[tuple[float, float, float]],
    counts: Any,
    indices: Any,
    up_axis: str = "Y",
) -> dict[str, float]:
    """
    Computes exact fan-triangulated mesh areas in m² split by unit normal along upAxis:
      - floor_area_m2:   n_up >=  0.65 (upward-facing horizontal surfaces)
      - ceiling_area_m2: n_up <= -0.65 (downward-facing horizontal surfaces)
      - wall_area_m2:   |n_up| <= 0.45 (vertical walls / partitions / facades)
      - surface_area_m2: sum of all triangles

    Uses a numpy vectorized path when available (critical for ~1e5–1e6 triangles);
    falls back to pure Python for host unit tests without numpy.
    """
    try:
        import numpy as np  # type: ignore

        return _compute_surface_breakdown_m2_numpy(world_pts_m, counts, indices, up_axis, np)
    except Exception:
        return _compute_surface_breakdown_m2_python(world_pts_m, counts, indices, up_axis)


def _compute_surface_breakdown_m2_python(
    world_pts_m: list[tuple[float, float, float]],
    counts: Any,
    indices: Any,
    up_axis: str = "Y",
) -> dict[str, float]:
    total_m2 = 0.0
    floor_m2 = 0.0
    wall_m2 = 0.0
    ceiling_m2 = 0.0
    z_up = (up_axis or "Y").upper() == "Z"
    n_pts = len(world_pts_m)
    cursor = 0

    for c in counts:
        fc = int(c)
        if fc >= 3 and cursor + fc <= len(indices):
            i0 = int(indices[cursor])
            if 0 <= i0 < n_pts:
                p0 = world_pts_m[i0]
                for k in range(1, fc - 1):
                    i1 = int(indices[cursor + k])
                    i2 = int(indices[cursor + k + 1])
                    if 0 <= i1 < n_pts and 0 <= i2 < n_pts:
                        p1 = world_pts_m[i1]
                        p2 = world_pts_m[i2]
                        ux, uy, uz = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
                        vx, vy, vz = p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]
                        cx = uy * vz - uz * vy
                        cy = uz * vx - ux * vz
                        cz = ux * vy - uy * vx
                        norm = math.sqrt(cx * cx + cy * cy + cz * cz)
                        if norm > 1e-11:
                            tri_area = 0.5 * norm
                            total_m2 += tri_area
                            n_up = (cz if z_up else cy) / norm
                            if n_up >= 0.65:
                                floor_m2 += tri_area
                            elif n_up <= -0.65:
                                ceiling_m2 += tri_area
                            elif abs(n_up) <= 0.45:
                                wall_m2 += tri_area
        cursor += max(0, fc)

    return {
        "surface_area_m2": total_m2,
        "floor_area_m2": floor_m2,
        "wall_area_m2": wall_m2,
        "ceiling_area_m2": ceiling_m2,
    }


def _compute_surface_breakdown_m2_numpy(
    world_pts_m: list[tuple[float, float, float]],
    counts: Any,
    indices: Any,
    up_axis: str,
    np: Any,
) -> dict[str, float]:
    pts = np.asarray(world_pts_m, dtype=np.float64)
    if pts.ndim != 2 or pts.shape[0] == 0 or pts.shape[1] != 3:
        return _compute_surface_breakdown_m2_python(world_pts_m, counts, indices, up_axis)

    counts_arr = np.asarray(counts, dtype=np.int64).reshape(-1)
    indices_arr = np.asarray(indices, dtype=np.int64).reshape(-1)
    n_pts = int(pts.shape[0])
    z_up = (up_axis or "Y").upper() == "Z"

    # Fast path: pure triangle meshes (common for Reality Scan / GLB proxies).
    if counts_arr.size and bool(np.all(counts_arr == 3)) and indices_arr.size == counts_arr.size * 3:
        tris = indices_arr.reshape(-1, 3)
        valid = (
            (tris[:, 0] >= 0)
            & (tris[:, 1] >= 0)
            & (tris[:, 2] >= 0)
            & (tris[:, 0] < n_pts)
            & (tris[:, 1] < n_pts)
            & (tris[:, 2] < n_pts)
        )
        tris = tris[valid]
        if tris.size == 0:
            return {
                "surface_area_m2": 0.0,
                "floor_area_m2": 0.0,
                "wall_area_m2": 0.0,
                "ceiling_area_m2": 0.0,
            }
        p0 = pts[tris[:, 0]]
        p1 = pts[tris[:, 1]]
        p2 = pts[tris[:, 2]]
    else:
        # Fan triangulation for mixed n-gons; still vectorized after index expansion.
        i0_list: list[int] = []
        i1_list: list[int] = []
        i2_list: list[int] = []
        cursor = 0
        for fc_raw in counts_arr:
            fc = int(fc_raw)
            if fc >= 3 and cursor + fc <= indices_arr.size:
                i0 = int(indices_arr[cursor])
                if 0 <= i0 < n_pts:
                    for k in range(1, fc - 1):
                        i1 = int(indices_arr[cursor + k])
                        i2 = int(indices_arr[cursor + k + 1])
                        if 0 <= i1 < n_pts and 0 <= i2 < n_pts:
                            i0_list.append(i0)
                            i1_list.append(i1)
                            i2_list.append(i2)
            cursor += max(0, fc)
        if not i0_list:
            return {
                "surface_area_m2": 0.0,
                "floor_area_m2": 0.0,
                "wall_area_m2": 0.0,
                "ceiling_area_m2": 0.0,
            }
        p0 = pts[np.asarray(i0_list, dtype=np.int64)]
        p1 = pts[np.asarray(i1_list, dtype=np.int64)]
        p2 = pts[np.asarray(i2_list, dtype=np.int64)]

    u = p1 - p0
    v = p2 - p0
    cross = np.cross(u, v)
    norms = np.linalg.norm(cross, axis=1)
    alive = norms > 1e-11
    if not bool(np.any(alive)):
        return {
            "surface_area_m2": 0.0,
            "floor_area_m2": 0.0,
            "wall_area_m2": 0.0,
            "ceiling_area_m2": 0.0,
        }

    norms_alive = norms[alive]
    areas = 0.5 * norms_alive
    n_up = (cross[alive, 2] if z_up else cross[alive, 1]) / norms_alive
    floor_m2 = float(areas[n_up >= 0.65].sum())
    ceiling_m2 = float(areas[n_up <= -0.65].sum())
    wall_m2 = float(areas[np.abs(n_up) <= 0.45].sum())
    total_m2 = float(areas.sum())
    return {
        "surface_area_m2": total_m2,
        "floor_area_m2": floor_m2,
        "wall_area_m2": wall_m2,
        "ceiling_area_m2": ceiling_m2,
    }


def compute_fan_triangulated_area_m2(
    world_pts_m: list[tuple[float, float, float]],
    counts: Any,
    indices: Any,
) -> float:
    return compute_surface_breakdown_m2(world_pts_m, counts, indices, "Y")["surface_area_m2"]


def _compute_mesh_spatial_metrics(
    prim: Any,
    xform_cache: Any,
    meters_per_unit: float,
    up_axis: str,
) -> dict[str, Any]:
    """Computes raw bbox, meter-scaled world bbox, normal-split floor/wall/ceiling m², footprint (m²), and volume (m³)."""
    mesh = UsdGeom.Mesh(prim)
    points = mesh.GetPointsAttr().Get()
    if not points or len(points) == 0:
        return {
            "bbox": None,
            "bbox_m": None,
            "surface_area_m2": 0.0,
            "floor_area_m2": 0.0,
            "wall_area_m2": 0.0,
            "ceiling_area_m2": 0.0,
            "footprint_m2": 0.0,
            "volume_m3": 0.0,
            "vertex_count": 0,
            "face_count": 0,
        }

    mpu = float(meters_per_unit) if meters_per_unit and meters_per_unit > 0 else 1.0
    world_xform = xform_cache.GetLocalToWorldTransform(prim)

    raw_xs: list[float] = []
    raw_ys: list[float] = []
    raw_zs: list[float] = []
    world_pts_m: list[tuple[float, float, float]] = []

    for p in points:
        rx, ry, rz = float(p[0]), float(p[1]), float(p[2])
        raw_xs.append(rx)
        raw_ys.append(ry)
        raw_zs.append(rz)
        wp = world_xform.Transform(p)
        world_pts_m.append((float(wp[0]) * mpu, float(wp[1]) * mpu, float(wp[2]) * mpu))

    raw_bbox = {
        "min": [min(raw_xs), min(raw_ys), min(raw_zs)],
        "max": [max(raw_xs), max(raw_ys), max(raw_zs)],
    }

    wxs = [pt[0] for pt in world_pts_m]
    wys = [pt[1] for pt in world_pts_m]
    wzs = [pt[2] for pt in world_pts_m]
    bbox_m = {
        "min": [round(min(wxs), 4), round(min(wys), 4), round(min(wzs), 4)],
        "max": [round(max(wxs), 4), round(max(wys), 4), round(max(wzs), 4)],
    }

    dx = max(0.0, max(wxs) - min(wxs))
    dy = max(0.0, max(wys) - min(wys))
    dz = max(0.0, max(wzs) - min(wzs))
    z_up = (up_axis or "Y").upper() == "Z"
    footprint_m2 = dx * dy if z_up else dx * dz
    volume_m3 = dx * dy * dz

    counts = mesh.GetFaceVertexCountsAttr().Get() or []
    indices = mesh.GetFaceVertexIndicesAttr().Get() or []
    split = compute_surface_breakdown_m2(world_pts_m, counts, indices, up_axis)
    area_m2 = split["surface_area_m2"]
    floor_m2 = split["floor_area_m2"]
    wall_m2 = split["wall_area_m2"]
    ceiling_m2 = split["ceiling_area_m2"]

    if area_m2 <= 1e-9 and (dx > 0 or dy > 0 or dz > 0):
        area_m2 = 2.0 * (dx * dy + dy * dz + dz * dx)
        floor_m2 = footprint_m2
        ceiling_m2 = footprint_m2
        wall_m2 = 2.0 * ((dx + dy) * dz if z_up else (dx + dz) * dy)

    return {
        "bbox": raw_bbox,
        "bbox_m": bbox_m,
        "surface_area_m2": round(area_m2, 3),
        "floor_area_m2": round(floor_m2, 3),
        "wall_area_m2": round(wall_m2, 3),
        "ceiling_area_m2": round(ceiling_m2, 3),
        "footprint_m2": round(footprint_m2, 3),
        "volume_m3": round(volume_m3, 3),
        "vertex_count": len(world_pts_m),
        "face_count": len(counts),
    }


def _guess_zone(name: str, path: str) -> str:
    blob = f"{name} {path}".lower()
    for zone_id, hints in ZONE_HINTS:
        if any(h in blob for h in hints):
            return zone_id
    parts = [
        p
        for p in path.strip("/").split("/")
        if p and p.lower() not in ("root", "world", "scene", "geometry", "meshes", "geom")
    ]
    if parts:
        token = re.sub(r"[^a-zA-Z0-9_]+", "_", parts[0]).strip("_").lower()
        if token:
            if any(rt in token for rt in RAW_SCAN_TOKENS) or re.search(r"\d+_\d+", token):
                return "main_zone"
            return f"zone_{token}"
    return "main_zone"


def _zone_label(zone_id: str) -> str:
    if zone_id in ("main_zone", "scan_envelope", "zone_unassigned"):
        return "Main Scan Zone"
    return zone_id.replace("zone_", "").replace("_", " ").title()


def _merge_bbox(existing: dict[str, list[float]] | None, incoming: dict[str, list[float]] | None) -> dict[str, list[float]] | None:
    if not incoming:
        return existing
    if existing is None:
        return {"min": list(incoming["min"]), "max": list(incoming["max"])}
    return {
        "min": [min(existing["min"][i], incoming["min"][i]) for i in range(3)],
        "max": [max(existing["max"][i], incoming["max"][i]) for i in range(3)],
    }


def _bbox_dimensions_m(bbox_m: dict[str, list[float]] | None, up_axis: str) -> tuple[float, float]:
    if not bbox_m or not bbox_m.get("min") or not bbox_m.get("max"):
        return 0.0, 0.0
    dx = max(0.0, float(bbox_m["max"][0]) - float(bbox_m["min"][0]))
    dy = max(0.0, float(bbox_m["max"][1]) - float(bbox_m["min"][1]))
    dz = max(0.0, float(bbox_m["max"][2]) - float(bbox_m["min"][2]))
    footprint = dx * dy if (up_axis or "Y").upper() == "Z" else dx * dz
    return round(footprint, 3), round(dx * dy * dz, 3)


def build_twin_manifest(
    usd_path: str,
    telemetry: dict[str, Any] | None = None,
    source_asset: str | None = None,
) -> dict[str, Any]:
    """Extract prim identity, bounds, materials, normal-split m²/m³ geometry, and building zones from a USD stage."""
    stage = Usd.Stage.Open(usd_path)
    if not stage:
        return {"error": f"Failed to open USD stage: {usd_path}"}

    up_axis = str(UsdGeom.GetStageUpAxis(stage) or "Y")
    meters = float(UsdGeom.GetStageMetersPerUnit(stage) or 1.0)
    xform_cache = UsdGeom.XformCache(Usd.TimeCode.Default())

    prims: list[dict[str, Any]] = []
    zones: dict[str, dict[str, Any]] = {}
    total_surface_m2 = 0.0
    total_floor_m2 = 0.0
    total_wall_m2 = 0.0
    total_ceiling_m2 = 0.0

    for prim in stage.Traverse():
        if not prim.IsA(UsdGeom.Mesh):
            continue
        path = str(prim.GetPath())
        name = prim.GetName()
        zone_id = _guess_zone(name, path)
        spatial = _compute_mesh_spatial_metrics(prim, xform_cache, meters, up_axis)

        materials: list[str] = []
        if prim.HasAPI(UsdShade.MaterialBindingAPI):
            mat, _ = UsdShade.MaterialBindingAPI(prim).ComputeBoundMaterial()
            if mat:
                materials.append(str(mat.GetPath()))

        entry = {
            "path": path,
            "name": name,
            "type": "Mesh",
            "zone_id": zone_id,
            "bbox": spatial["bbox"],
            "bbox_m": spatial["bbox_m"],
            "surface_area_m2": spatial["surface_area_m2"],
            "floor_area_m2": spatial["floor_area_m2"],
            "wall_area_m2": spatial["wall_area_m2"],
            "ceiling_area_m2": spatial["ceiling_area_m2"],
            "footprint_m2": spatial["footprint_m2"],
            "volume_m3": spatial["volume_m3"],
            "materials": materials,
            "vertex_count": spatial["vertex_count"],
            "face_count": spatial["face_count"],
        }
        prims.append(entry)
        total_surface_m2 += spatial["surface_area_m2"]
        total_floor_m2 += spatial["floor_area_m2"]
        total_wall_m2 += spatial["wall_area_m2"]
        total_ceiling_m2 += spatial["ceiling_area_m2"]

        zone = zones.setdefault(
            zone_id,
            {
                "id": zone_id,
                "label": _zone_label(zone_id),
                "prim_paths": [],
                "status": "unknown",
                "bbox": None,
                "bbox_m": None,
                "surface_area_m2": 0.0,
                "floor_area_m2": 0.0,
                "wall_area_m2": 0.0,
                "ceiling_area_m2": 0.0,
                "footprint_m2": 0.0,
                "volume_m3": 0.0,
            },
        )
        zone["prim_paths"].append(path)
        zone["surface_area_m2"] = round(float(zone["surface_area_m2"]) + spatial["surface_area_m2"], 3)
        zone["floor_area_m2"] = round(float(zone["floor_area_m2"]) + spatial["floor_area_m2"], 3)
        zone["wall_area_m2"] = round(float(zone["wall_area_m2"]) + spatial["wall_area_m2"], 3)
        zone["ceiling_area_m2"] = round(float(zone["ceiling_area_m2"]) + spatial["ceiling_area_m2"], 3)
        zone["bbox"] = _merge_bbox(zone["bbox"], spatial["bbox"])
        zone["bbox_m"] = _merge_bbox(zone["bbox_m"], spatial["bbox_m"])

    total_volume_m3 = 0.0
    for z in zones.values():
        fp_m2, vol_m3 = _bbox_dimensions_m(z.get("bbox_m"), up_axis)
        z["footprint_m2"] = fp_m2
        z["volume_m3"] = vol_m3
        total_volume_m3 += vol_m3

    source = source_asset or usd_path
    manifest: dict[str, Any] = {
        "schema_version": 2,
        "kind": "building_renovation_twin",
        "source_asset": source,
        "working_usd": usd_path,
        "up_axis": up_axis,
        "meters_per_unit": meters,
        "total_surface_area_m2": round(total_surface_m2, 3),
        "total_floor_area_m2": round(total_floor_m2, 3),
        "total_wall_area_m2": round(total_wall_m2, 3),
        "total_ceiling_area_m2": round(total_ceiling_m2, 3),
        "total_volume_m3": round(total_volume_m3, 3),
        "integrity": {
            "source_sha256": _file_sha256(source) if source else None,
            "working_usd_sha256": _file_sha256(usd_path),
        },
        "prims": prims,
        "zones": list(zones.values()),
        "measurements": [],
        "annotations": [],
        "detections": [],
    }
    if telemetry:
        manifest["pipeline_status"] = telemetry.get("status")
        manifest["ntc_bypassed"] = telemetry.get("ntc_bypassed")
        for key in ("proxy_glb_path", "proxy_ntc_glb_path", "has_ntc_quality"):
            if key in telemetry:
                manifest[key] = telemetry[key]
    return manifest


def write_twin_manifest(manifest: dict[str, Any], out_dir: str) -> str:
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, "twin_manifest.json")
    with open(path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    return path


def merge_annotations_into_manifest(
    manifest: dict[str, Any],
    *,
    measurements: list[dict[str, Any]] | None = None,
    annotations: list[dict[str, Any]] | None = None,
    zone_updates: list[dict[str, Any]] | None = None,
    detections: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    if measurements is not None:
        manifest["measurements"] = measurements
    if annotations is not None:
        manifest["annotations"] = annotations
    if detections is not None:
        manifest["detections"] = detections
    if zone_updates:
        by_id = {z["id"]: z for z in manifest.get("zones", [])}
        for upd in zone_updates:
            zid = upd.get("id")
            if not zid:
                continue
            if zid in by_id:
                by_id[zid].update(upd)
            else:
                by_id[zid] = upd
        manifest["zones"] = list(by_id.values())
    return manifest
