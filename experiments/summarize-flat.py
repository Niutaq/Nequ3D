"""Verify the three Flat sweeps against their artifacts before aggregating them."""

import argparse
import hashlib
import json
import math
import statistics
import zipfile
from pathlib import Path


HERE = Path(__file__).resolve().parent
PROFILES = (2, 4, 5, 6)


def summarize(files):
    fixture, = json.loads((HERE / "fixtures.flat.json").read_text())["assets"]
    asset = HERE.parent / fixture["path"]
    digest = fixture["sha256"]
    if hashlib.sha256(asset.read_bytes()).hexdigest() != digest:
        raise ValueError(f"{asset.name}: source differs from the reference scan")
    with zipfile.ZipFile(asset) as archive:
        maps = sorted(n for n in archive.namelist() if n.lower().endswith(".png"))
    if len(maps) != 7:
        raise ValueError(f"Expected seven input maps, got {len(maps)}")
    records = []
    seen = set()
    gpu = None
    for path in files:
        doc = json.loads(path.read_text(encoding="utf-8-sig"))
        rows = doc["runs"]
        if sorted(r["bpp"] for r in rows) != list(PROFILES):
            raise ValueError(f"{path.name}: incomplete or mixed sweep")
        current_gpu = doc["environment"]["gpu"]
        if gpu is not None and current_gpu != gpu:
            raise ValueError("GPU or driver changed between sweeps")
        gpu = current_gpu
        for r in rows:
            t = r["telemetry_summary"] or {}
            if not (r["id"] == fixture["id"] and r["steps"] == 500 and r["ok"]
                    and not r["error"] and t.get("has_ntc_quality")
                    and t.get("ntc_bypassed") is False and t["texture_count"] == 7
                    and all(isinstance(r[k], (int, float)) and math.isfinite(r[k])
                            for k in ("avg_psnr_db", "avg_ssim"))):
                raise ValueError(f"{path.name}: incomplete Flat measurement")
            # The harness copies each input into the mounted workspace before encoding it.
            unpacked = asset.parent / Path(t["twin_dir"]).parent.name
            if not unpacked.name.endswith(".usdz_unpacked") or unpacked in seen:
                raise ValueError(f"Invalid or duplicate measurement directory: {unpacked}")
            seen.add(unpacked)
            input_copy = unpacked.with_name(unpacked.name.removesuffix("_unpacked"))
            if hashlib.sha256(input_copy.read_bytes()).hexdigest() != digest:
                raise ValueError(f"{path.name}: input copy differs from the reference scan")
            sizes = {n: (unpacked / (n + ".ntc")).stat().st_size for n in maps}
            if min(sizes.values()) <= 0 or not all(
                (unpacked / (n + "_reconstructed.png")).stat().st_size > 0 for n in maps
            ):
                raise ValueError(f"{path.name}: missing encoded or reconstructed map")
            records.append(dict(source=path.name, bpp=int(r["bpp"]), psnr_db=r["avg_psnr_db"],
                                ssim=r["avg_ssim"], ntc_bytes=sizes,
                                size_mib=sum(sizes.values()) / 2**20))
    summary = []
    for bpp in PROFILES:
        group = [r for r in records if r["bpp"] == bpp]
        stats = {"bpp": bpp, "n": len(group)}
        for k in ("size_mib", "psnr_db", "ssim"):
            values = [r[k] for r in group]
            stats[k] = {"mean": statistics.mean(values), "sample_sd": statistics.stdev(values)}
        summary.append(stats)
    return dict(asset=asset.name, sha256=digest, gpu=gpu, steps=500, runs=records, profiles=summary)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("runs", type=Path, nargs=3, help="three distinct run-*.json files")
    cli.add_argument("--out", type=Path, help="save the validated report in JSON")
    args = cli.parse_args()
    report = summarize(args.runs)
    if args.out:
        if args.out.resolve() in {p.resolve() for p in args.runs}:
            cli.error("Output must not overwrite an input run")
        args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["profiles"], indent=2))
