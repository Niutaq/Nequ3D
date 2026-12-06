"""Pure-Python PBR texture role classification for USD material fallbacks."""

import os
import re

_NON_COLOR_TOKENS = {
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
}
_COLOR_TOKENS = {
    "diffuse",
    "diffusecolor",
    "basecolor",
    "albedo",
    "color",
    "col",
    "bc",
}
_NORMAL_TOKENS = {"normal", "normals", "nrm", "norm"}


def _tokenize_tex_hint(shader_name, tex_path):
    base = os.path.splitext(os.path.basename(tex_path or ""))[0]
    raw = f"{shader_name or ''} {base}".lower()
    return {t for t in re.split(r"[^a-z0-9]+", raw) if t}


def select_pbr_textures(candidates):
    """Classify (shader_name, tex_path) pairs into PBR roles.

    Used when explicit UsdPreviewSurface input connections are unavailable.
    Never maps a normal, roughness, metallic, or occlusion map to baseColor.
    """
    base_color = None
    fallback_unclassified = None
    normal_tex = None

    for shader_name, tex_path in candidates:
        if not tex_path:
            continue
        tokens = _tokenize_tex_hint(shader_name, tex_path)
        if normal_tex is None and (tokens & _NORMAL_TOKENS):
            normal_tex = tex_path
        if tokens & _NON_COLOR_TOKENS:
            continue
        if base_color is None and (tokens & _COLOR_TOKENS):
            base_color = tex_path
        elif fallback_unclassified is None:
            fallback_unclassified = tex_path

    return {
        "baseColor": base_color or fallback_unclassified,
        "normal": normal_tex,
    }
