"""Unit tests for semantic PBR texture binding (diffuseColor vs normal)."""

import unittest

from pbr_textures import select_pbr_textures

try:
    from pxr import Sdf, Usd, UsdGeom, UsdShade  # type: ignore
    from process_usd_file import get_texture_for_prim, get_textures_for_prim

    HAS_USD_CORE = True
except ImportError:
    HAS_USD_CORE = False


class TestPbrTextureSelection(unittest.TestCase):
    def test_realityscan_normal_before_diffuse(self) -> None:
        picked = select_pbr_textures(
            [
                ("normal_texture", "0/tex_u1_v1_normal.jpg"),
                ("diffuseColor_texture", "0/tex_u1_v1_diffuse.jpg"),
            ]
        )
        self.assertEqual(picked["baseColor"], "0/tex_u1_v1_diffuse.jpg")
        self.assertEqual(picked["normal"], "0/tex_u1_v1_normal.jpg")

    def test_unclassified_texture_falls_back_to_base_color(self) -> None:
        picked = select_pbr_textures([("uvTex", "0/texgen_0.png")])
        self.assertEqual(picked["baseColor"], "0/texgen_0.png")
        self.assertIsNone(picked["normal"])

    def test_normal_only_never_assigned_to_base_color(self) -> None:
        picked = select_pbr_textures(
            [
                ("normal_texture", "0/mat_normal.jpg"),
                ("rough_texture", "0/mat_roughness.jpg"),
                ("metal_texture", "0/mat_metal.jpg"),
            ]
        )
        self.assertIsNone(picked["baseColor"])
        self.assertEqual(picked["normal"], "0/mat_normal.jpg")

    @unittest.skipUnless(HAS_USD_CORE, "pxr/trimesh available inside nequ3d-core container")
    def test_usd_preview_surface_connection_resolution(self) -> None:
        stage = Usd.Stage.CreateInMemory()
        mesh = UsdGeom.Mesh.Define(stage, "/Root/Room")
        mat = UsdShade.Material.Define(stage, "/Root/Mat")

        # Define normal shader BEFORE diffuse shader (mirrors RealityScan USDC order)
        nrm = UsdShade.Shader.Define(stage, "/Root/Mat/normal_texture")
        nrm.CreateIdAttr("UsdUVTexture")
        nrm.CreateInput("file", Sdf.ValueTypeNames.Asset).Set("0/tex_u1_v1_normal.jpg")
        nrm_out = nrm.CreateOutput("rgb", Sdf.ValueTypeNames.Float3)

        diff = UsdShade.Shader.Define(stage, "/Root/Mat/diffuseColor_texture")
        diff.CreateIdAttr("UsdUVTexture")
        diff.CreateInput("file", Sdf.ValueTypeNames.Asset).Set("0/tex_u1_v1_diffuse.jpg")
        diff_out = diff.CreateOutput("rgb", Sdf.ValueTypeNames.Float3)

        surf = UsdShade.Shader.Define(stage, "/Root/Mat/surfaceShader")
        surf.CreateIdAttr("UsdPreviewSurface")
        surf.CreateInput("normal", Sdf.ValueTypeNames.Normal3f).ConnectToSource(nrm_out)
        surf.CreateInput("diffuseColor", Sdf.ValueTypeNames.Color3f).ConnectToSource(diff_out)
        mat.CreateSurfaceOutput().ConnectToSource(surf.ConnectableAPI(), "surface")

        UsdShade.MaterialBindingAPI.Apply(mesh.GetPrim()).Bind(mat)

        textures = get_textures_for_prim(mesh.GetPrim())
        self.assertEqual(textures["baseColor"], "0/tex_u1_v1_diffuse.jpg")
        self.assertEqual(textures["normal"], "0/tex_u1_v1_normal.jpg")
        self.assertEqual(get_texture_for_prim(mesh.GetPrim()), "0/tex_u1_v1_diffuse.jpg")


if __name__ == "__main__":
    unittest.main()
