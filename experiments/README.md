# Experiments

Reproducible NTC / twin pipeline runs against Reality Scan assets.

## Layout

```text
experiments/
  README.md
  run-ntc-benchmark.ps1    # Single or multi-BPP / multi-step sweep harness
  ntc_thesis_notebook.py   # Reactive marimo notebook (Rate-Distortion + LaTeX booktabs)
  results/                 # gitignored numeric runs (CSV/JSON)
  fixtures.example.json    # example asset list
```

## Run

1. Start Core + MinIO (`task run-all` or Core already healthy on `:50051`).
2. Place USDZ/USD assets under `data/objects/` (or set paths in a fixtures file).
3. From repo root (PowerShell 7):

```powershell
pwsh -NoProfile -File ./experiments/run-ntc-benchmark.ps1
# Fast multi-BPP check (2, 4, 5, 6 BPP × 150, 450 steps):
task benchmark-sweep
# Thesis-aligned profile (2, 4, 5, 6 BPP × 500 steps). Published tables used n=3 —
# invoke three times and keep each experiments/results/run-*.json:
task benchmark-thesis
```

4. Inspect interactive Rate–Distortion curves & copy ready-made LaTeX `booktabs` tables in **marimo**:

```powershell
pip install marimo
task notebook
# or: python -m marimo edit ./experiments/ntc_thesis_notebook.py
```

The historical thesis series is attributed to the outbuilding scan. For the current experiment
use `Flat.usdz` **as a separate series**: seven source PNGs, not the 16 JPGs in the historical
table. `task benchmark-flat` selects only the SHA-256-pinned fixture. Run it three times:

```powershell
foreach ($i in 1..3) { task benchmark-flat; if ($LASTEXITCODE) { break } }
```

Use the three JSON paths printed by those invocations with `python experiments/summarize-flat.py`
(three positional arguments and optional `--out report.json`). Keep the workspace artifacts until
the summary is generated: the script hashes the input copies, checks the seven reconstructions,
sums the actual `.ntc` file lengths and reports mean and sample SD by nominal BPP. The report
includes the per-repeat metrics, individual compressed map sizes and source run filenames.
Do not use the historical `scikit-image` RGB SSIM as a reference for Core's 8×8 luma SSIM.

The [validated Flat series from 2026-12-04](flat-20261204.json) used Core image ID
`sha256:65d88e7177c78a6b2dfa43466101ae34d6257004dfdcb14652fdac908faf35e6`.
The summary is stored outside the ignored raw-results directory so it can accompany the thesis.

Outbuilding fixture:

```powershell
pwsh -NoProfile -File ./experiments/run-ntc-benchmark.ps1 `
  -Fixtures ./experiments/fixtures.thesis.json `
  -BppList "2,4,5,6" -StepsList "500"
```

Optional smoke:

```powershell
pwsh -NoProfile -File ./experiments/run-ntc-benchmark.ps1 -Fixtures ./experiments/fixtures.example.json -Bpp 5 -Steps 50
```

Warning: without `experiments/results/run-*.json`, the marimo notebook shows a synthetic preview with different numbers than chapter 5 — do not paste that preview into the thesis.

Results land in `experiments/results/run-<timestamp>.json` and `.csv`.

## Notes

- Prefer a fixed BPP/steps pair when comparing runs after Wails/Core upgrades.
- Record GPU name and driver in the JSON `environment` block (script auto-fills `nvidia-smi` when available).
- Do not invent README tables — link the newest `results/run-*.json` after a real run.
