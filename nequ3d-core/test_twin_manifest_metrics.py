"""Unit tests for OpenUSD Digital Twin spatial m² / m³ & normal-vector breakdown metrics."""

import os
import tempfile
import unittest

from twin_manifest import (
    _bbox_dimensions_m,
    _guess_zone,
    _merge_bbox,
    compute_surface_breakdown_m2,
    merge_annotations_into_manifest,
)

try:
    from pxr import Gf, Usd, UsdGeom  # type: ignore

    HAS_PXR = True
except ImportError:
    HAS_PXR = False


class TestTwinManifestSpatialMetrics(unittest.TestCase):
    def test_normal_split_floor_wall_ceiling_and_zone_naming(self) -> None:
        # 1) Upward-facing 4m x 3m floor quad (CCW in XZ plane: (0,0,0)->(0,0,3)->(4,0,3)->(4,0,0) has +Y normal)
        floor_pts = [(0.0, 0.0, 0.0), (0.0, 0.0, 3.0), (4.0, 0.0, 3.0), (4.0, 0.0, 0.0)]
        split_f = compute_surface_breakdown_m2(floor_pts, [4], [0, 1, 2, 3], "Y")
        self.assertAlmostEqual(split_f["floor_area_m2"], 12.0, places=4)
        self.assertAlmostEqual(split_f["wall_area_m2"], 0.0, places=4)

        # 2) Vertical 4m x 2.5m wall quad (= 10.0 m² with |n_y| == 0)
        wall_pts = [(0.0, 0.0, 0.0), (4.0, 0.0, 0.0), (4.0, 2.5, 0.0), (0.0, 2.5, 0.0)]
        split_w = compute_surface_breakdown_m2(wall_pts, [4], [0, 1, 2, 3], "Y")
        self.assertAlmostEqual(split_w["wall_area_m2"], 10.0, places=4)
        self.assertAlmostEqual(split_w["floor_area_m2"], 0.0, places=4)

        b1 = _merge_bbox(None, {"min": [0.0, 0.0, 0.0], "max": [4.0, 2.5, 3.0]})
        fp_y, vol_y = _bbox_dimensions_m(b1, "Y")
        self.assertAlmostEqual(fp_y, 12.0, places=3)
        self.assertAlmostEqual(vol_y, 30.0, places=3)

        # Z-up: floor in XY, wall with |n_z| ~ 0, footprint = dx*dy
        floor_z = [(0.0, 0.0, 0.0), (4.0, 0.0, 0.0), (4.0, 3.0, 0.0), (0.0, 3.0, 0.0)]
        split_fz = compute_surface_breakdown_m2(floor_z, [4], [0, 1, 2, 3], "Z")
        self.assertAlmostEqual(split_fz["floor_area_m2"], 12.0, places=4)
        wall_z = [(0.0, 0.0, 0.0), (4.0, 0.0, 0.0), (4.0, 0.0, 2.5), (0.0, 0.0, 2.5)]
        split_wz = compute_surface_breakdown_m2(wall_z, [4], [0, 1, 2, 3], "Z")
        self.assertAlmostEqual(split_wz["wall_area_m2"], 10.0, places=4)
        fp_z, vol_z = _bbox_dimensions_m(b1, "Z")
        self.assertAlmostEqual(fp_z, 10.0, places=3)  # 4 * 2.5
        self.assertAlmostEqual(vol_z, 30.0, places=3)

        self.assertEqual(_guess_zone("Wall_Bathroom_01", "/World/Wall_Bathroom_01"), "bathroom")
        self.assertEqual(_guess_zone("MDL_OBJ_textured_0", "/Jan11_1_34PM_poly/Geom/MDL_OBJ_textured_0"), "main_zone")

        merged = merge_annotations_into_manifest(
            {"zones": [{"id": "bathroom", "status": "unknown", "floor_area_m2": 6.5}]},
            zone_updates=[{"id": "bathroom", "status": "repair", "priority": "P2"}],
        )
        self.assertEqual(merged["zones"][0]["status"], "repair")
        self.assertAlmostEqual(merged["zones"][0]["floor_area_m2"], 6.5)

    @unittest.skipUnless(HAS_PXR, "usd-core (pxr) only installed in Core runtime")
    def test_surface_area_footprint_and_volume_with_cm_scale(self) -> None:
        from twin_manifest import build_twin_manifest
        from usd_layers import persist_twin_layers

        with tempfile.TemporaryDirectory() as tmp:
            usd_path = os.path.join(tmp, "room_scan.usda")
            stage = Usd.Stage.CreateNew(usd_path)
            UsdGeom.SetStageUpAxis(stage, UsdGeom.Tokens.y)
            UsdGeom.SetStageMetersPerUnit(stage, 0.01)

            floor = UsdGeom.Mesh.Define(stage, "/World/KitchenFloor")
            floor.CreatePointsAttr(
                [
                    Gf.Vec3f(0, 0, 0),
                    Gf.Vec3f(0, 0, 300),
                    Gf.Vec3f(400, 0, 300),
                    Gf.Vec3f(400, 0, 0),
                ]
            )
            floor.CreateFaceVertexCountsAttr([4])
            floor.CreateFaceVertexIndicesAttr([0, 1, 2, 3])
            stage.GetRootLayer().Save()

            manifest = build_twin_manifest(usd_path)
            zone = manifest["zones"][0]
            self.assertEqual(zone["id"], "kitchen")
            self.assertAlmostEqual(zone["floor_area_m2"], 12.0, places=2)
            self.assertAlmostEqual(zone["footprint_m2"], 12.0, places=2)

            layers = persist_twin_layers(tmp, manifest)
            with open(layers["annotations_usda"], "r", encoding="utf-8") as f:
                usda_text = f.read()
            self.assertIn("nequ3d:floorAreaM2", usda_text)


if __name__ == "__main__":
    unittest.main()
