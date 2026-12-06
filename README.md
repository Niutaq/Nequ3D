# Nequ3D | Building Renovation Digital Twin

It processes reality-capture assets with OpenUSD and NVIDIA RTX NTC. Users can inspect different 3D representations, take measurements, mark renovation areas and attach notes directly to the model.

Projects can be exported to NVIDIA Omniverse Kit. An optional local AI agent, powered by Ollama, can assist with renovation actions.

<img alt="Nequ3D dashboard" src="docs/nequ3d_dashboard.png" />

## Architecture & Tech Stack

The application consists of a Windows desktop interface, a GPU-enabled processing core and supporting services for communication, storage, observability and deployment.

| Component | Technology | Purpose |
| --- | --- | --- |
| **Frontend & 3D** | ![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?logo=typescript&logoColor=white) ![Vite](https://img.shields.io/badge/Vite-v8.3-646CFF?logo=vite&logoColor=white) ![Three.js](https://img.shields.io/badge/Three.js-WebGL2-000000?logo=threedotjs&logoColor=white) ![gsplat](https://img.shields.io/badge/gsplat-3DGS-008CA8) | WebView2 interface with Mesh, NTC, 3DGS and Hybrid views, measurements, XYZ sections, 2D Top View and persistent 3D notes. |
| **Desktop Edge** | ![Wails](https://img.shields.io/badge/Wails-v3.1.0-DF0000) ![Go](https://img.shields.io/badge/Go-1.26+-00ADD8?logo=go&logoColor=white) | Native Windows application, preview server, GPU telemetry and AI workflow orchestration. |
| **3D Processing Core** | ![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white) ![OpenUSD](https://img.shields.io/badge/OpenUSD-SimReady-00B4D8) ![NVIDIA RTX NTC](https://img.shields.io/badge/NVIDIA_RTX_NTC-v0.10.1-76B900?logo=nvidia&logoColor=white) ![CUDA](https://img.shields.io/badge/CUDA-12.6-76B900?logo=nvidia&logoColor=white) | OpenUSD stage processing, neural texture compression, PSNR/SSIM measurements and USDA annotation layers. |
| **RPC & Events** | ![gRPC](https://img.shields.io/badge/gRPC-Protobuf-244C5A) ![CloudEvents](https://img.shields.io/badge/CloudEvents-v1.0-1D4ED8?logo=cloudevents&logoColor=white) ![NATS JetStream](https://img.shields.io/badge/NATS_JetStream-durable-27AAE1?logo=natsdotio&logoColor=white) | gRPC communication between Edge and Core, with NATS JetStream for persistent pipeline events. |
| **Storage & Provenance** | ![in-toto](https://img.shields.io/badge/in--toto-SLSA_v1-0F766E) ![ORAS](https://img.shields.io/badge/ORAS-OCI_Artifacts-4F46E5) ![MinIO](https://img.shields.io/badge/MinIO-S3_API-C72E49?logo=minio&logoColor=white) | Signed SLSA v1 attestations, OCI twin manifests and MinIO storage for raw scans and processed models. |
| **Local AI & Vision** | ![Ollama](https://img.shields.io/badge/Ollama-local-111827?logo=ollama&logoColor=white) ![Faithfulness Eval](https://img.shields.io/badge/Faithfulness-Telemetry_Judge-059669) ![LocateAnything](https://img.shields.io/badge/LocateAnything-optional-6366F1) | Optional local LLM planner and renovation advisor, numerical faithfulness checks and LocateAnything vision detection. |
| **Containers & Deployment** | ![Docker](https://img.shields.io/badge/Docker-GPU-2496ED?logo=docker&logoColor=white) ![Podman](https://img.shields.io/badge/Podman-5+-892CA0?logo=podman&logoColor=white) ![Kubernetes](https://img.shields.io/badge/Kubernetes-local-326CE5?logo=kubernetes&logoColor=white) ![Helm](https://img.shields.io/badge/Helm-v3-0F1689?logo=helm&logoColor=white) ![KEDA](https://img.shields.io/badge/KEDA-GPU_Autoscaler-326CE5) | CUDA-enabled Core container, Helm deployment and KEDA scale-to-zero configuration. |
| **Security & GitOps** | ![Argo CD](https://img.shields.io/badge/Argo_CD-GitOps-EF7B4D?logo=argo&logoColor=white) ![Sealed Secrets](https://img.shields.io/badge/Sealed_Secrets-CNCF-1F2937) ![Kyverno](https://img.shields.io/badge/Kyverno-Policy_as_Code-F36B21) ![Tetragon](https://img.shields.io/badge/Tetragon-eBPF_Shield-F8C517?logo=cilium&logoColor=black) ![Trivy](https://img.shields.io/badge/Trivy-SBOM_%26_Audit-1904DA?logo=trivy&logoColor=white) | GitOps deployment, secret management, admission policies, runtime monitoring and CycloneDX SBOM generation. See the [security threat model](docs/security-threat-model.md). |
| **Observability** | ![OpenTelemetry](https://img.shields.io/badge/OpenTelemetry-OTLP-425CC7?logo=opentelemetry&logoColor=white) ![Jaeger](https://img.shields.io/badge/Jaeger-tracing-60D0E4?logo=jaeger&logoColor=black) ![Prometheus](https://img.shields.io/badge/Prometheus-metrics-E6522C?logo=prometheus&logoColor=white) ![Grafana](https://img.shields.io/badge/Grafana-dashboards-F46800?logo=grafana&logoColor=white) | Distributed traces, application metrics and Grafana dashboards. |
| **Research & CI** | ![marimo](https://img.shields.io/badge/marimo-notebook-10B981) ![Task](https://img.shields.io/badge/Task-runner-29BEB0?logo=task&logoColor=white) ![GitHub Actions](https://img.shields.io/badge/GitHub_Actions-CI-2088FF?logo=githubactions&logoColor=white) | RTX NTC rate-distortion experiments, a LaTeX-ready research notebook and automated CI. |

## Quick Start

### Requirements

**Required:**
- Windows with PowerShell 7.
- Go 1.26+.
- Node.js 22+.
- Microsoft Edge WebView2.
- Docker Desktop or Podman 5+ with NVIDIA GPU support.

**For the full infrastructure stack:**
- `kubectl` and a local Kubernetes cluster, such as Docker Desktop, k3s or k3d.
- NVIDIA GPU drivers compatible with the configured CUDA environment.

**Optional:**
- [Task](https://taskfile.dev/) for simplified commands.
- [Ollama](https://ollama.com/) for local AI features.
- `gemma:2b`, `llama3` or `llava` models, depending on the selected workflow.

### Run the application

Install the Wails v3 CLI:

```powershell
go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0
```

Start the full environment:

```powershell
task run-all
```

On the first run, or after changing the Python environment or Core Dockerfile, rebuild the processing container:

```powershell
task run-all-build
```

The full profile starts the application alongside the configured supporting services, including MinIO, the GPU Core, NATS JetStream and observability interfaces.

### First-time setup

<details>
<summary><strong>MinIO bootstrap, Podman and Windows notes</strong></summary>

**Initialize MinIO on a fresh local Kubernetes cluster**

Create a namespace and a Kubernetes secret using locally generated credentials:

```powershell
kubectl create namespace minio --dry-run=client -o yaml | kubectl apply -f -

$env:MINIO_ROOT_USER = "nequ3d-local"
$env:MINIO_ROOT_PASSWORD = [Convert]::ToBase64String(
    [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
)

kubectl -n minio create secret generic minio-credentials `
    --from-literal="rootUser=$env:MINIO_ROOT_USER" `
    --from-literal="rootPassword=$env:MINIO_ROOT_PASSWORD" `
    --dry-run=client -o yaml | kubectl apply -f -

kubectl apply -f gitops/apps/minio-standalone.yaml

Remove-Item Env:MINIO_ROOT_USER, Env:MINIO_ROOT_PASSWORD
```

Keep these credentials local. Do not commit them to the repository or store them in plain-text manifests.

**Without Task**

Run the launcher directly:

```powershell
pwsh -NoProfile -File ./scripts/run-all.ps1 -WithStack
```

Additional flags:

- `-BuildCore` rebuilds the processing container.
- `-NoStack` skips the supporting infrastructure.
- `-WithLocate` enables LocateAnything.

**Podman**

When Docker and Podman are both installed, select Podman explicitly:

```powershell
$env:NEQU3D_CONTAINER_CLI = 'podman'
```

The Core container uses `host.containers.internal` to access host-side forwarded services.

**Windows Smart App Control**

If Windows blocks an unsigned local `wails3.exe`, the launcher can fall back to `go run`. If Windows also blocks `go.exe`, use a trusted or properly signed build rather than disabling Smart App Control.

</details>

## Workflow

1. **Import a scan**

   Load a `.usdz`, `.usd`, `.glb`, `.ply` or `.splat` asset and select **Analyze**. The processing pipeline handles OpenUSD parsing, RTX NTC compression, 3DGS generation, SimReady validation and provenance attestation.

2. **Inspect the model**

   Switch between **Mesh**, **NTC**, **3DGS** and **Hybrid** views. Use measurements, XYZ section cuts, the 2D Top View and persistent 3D notes to examine the building.

3. **Record renovation data**

   Assign renovation statuses to building zones and select **Save zones**. Nequ3D updates `twin_manifest.json` and `annotations.usda`, then refreshes the DSSE signature and CloudEvent.

4. **Generate recommendations or export**

   Select **Run agent** to use the local Ollama workflow with numerical faithfulness evaluation. Alternatively, open the exported USD stage in NVIDIA Omniverse Kit:

   ```text
   exports/omniverse/<asset>/building_twin.usda
   ```

## Key Commands

| Command | Description |
| --- | --- |
| `task run-all` | Start the full application and supporting services. |
| `task run-all-lite` | Start a Lite session without the full infrastructure stack. |
| `task run-all-build` | Rebuild `nequ3d-core:v4` and start the full session. |
| `task run-all-locate` | Full session with LocateAnything. Requires at least 12 GB VRAM. |
| `task run-all-lite-locate` | Lite session with LocateAnything. |
| `task run-all-build-locate` | Rebuild Core and start the full session with LocateAnything. |
| `task benchmark-sweep` | Run multi-BPP and multi-step RTX NTC benchmarks. Results are saved in `experiments/results/`. |
| `task notebook` | Open the marimo rate-distortion and LaTeX table notebook. |
| `task security-audit` | Check Kyverno policies, Tetragon, KEDA and generate a CycloneDX SBOM. |
| `task oras-dryrun TWIN_DIR=...` | Validate OCI twin layers and the in-toto provenance bundle. |

## Service Endpoints

| Service | Local Endpoint |
| --- | --- |
| Nequ3D Vite / Dev UI | `127.0.0.1:9245` |
| Core gRPC | `127.0.0.1:50051` |
| Core metrics | `127.0.0.1:8001/metrics` |
| MinIO S3 API / Console | `127.0.0.1:9000` / `127.0.0.1:9001` |
| Jaeger UI / OTLP HTTP | `127.0.0.1:16686` / `127.0.0.1:4318` |
| Grafana | `127.0.0.1:3000` |
| Prometheus | `127.0.0.1:9090` |
| Argo CD | `127.0.0.1:8080` |
| Ollama | `127.0.0.1:11434` |
| LocateAnything | `127.0.0.1:8000` |

## Repository Layout

```text
nequ3d-app/       Wails desktop application, Go Edge services and TypeScript UI
nequ3d-core/      Python/CUDA processing server, OpenUSD, RTX NTC and 3D processing
proto/            Protobuf definitions for Edge/Core communication
gitops/, helm/    Argo CD applications, Helm charts and Kubernetes policies
experiments/      RTX NTC benchmarks and marimo research notebook
scripts/          Windows launcher, ORAS packaging and security audit scripts
docs/             Dashboard preview and security threat model
ml-services/      Optional LocateAnything vision service
```

## License

Apache License 2.0. See [LICENSE](LICENSE).

Third-party components retain their respective licenses.
