import contextlib
import json
import logging
import os
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
from concurrent import futures

import boto3
import grpc
import requests
from prometheus_client import Counter, Gauge, Histogram, start_http_server
from pythonjsonlogger import jsonlogger
from otel_setup import extract_parent_context, flush_otel, format_current_traceparent, init_core_tracer, start_span

minio_endpoint = os.environ.get('MINIO_ENDPOINT', 'http://127.0.0.1:9000')

s3_client = boto3.client(
    's3',
    endpoint_url=minio_endpoint,
    aws_access_key_id=os.environ['MINIO_ACCESS_KEY'],
    aws_secret_access_key=os.environ['MINIO_SECRET_KEY'],
    region_name='us-east-1'
)

# Initialize structured JSON logging
logger = logging.getLogger("nequ3d_core")
logger.setLevel(logging.INFO)
logHandler = logging.StreamHandler(sys.stdout)
formatter = jsonlogger.JsonFormatter("%(asctime)s %(levelname)s %(name)s %(message)s")
logHandler.setFormatter(formatter)
logger.addHandler(logHandler)

# Initialize Prometheus Metrics (OpenMetrics SLIs + KEDA Scaler Gauge)
ACTIVE_GRPC_REQUESTS = Gauge(
    "nequ3d_active_requests_total", "Legacy alias for active gRPC requests"
)
ACTIVE_GRPC_REQUESTS_GAUGE = Gauge(
    "nequ3d_active_grpc_requests", "Number of active gRPC requests being processed (KEDA trigger)"
)
PROCESSED_MODELS = Gauge(
    "nequ3d_processed_models_total", "Total number of models processed"
)
GRPC_REQUESTS_TOTAL = Counter(
    "nequ3d_grpc_requests_total",
    "Total gRPC ProcessModel executions partitioned by status",
    ["status"],
)
GRPC_REQUEST_DURATION_SECONDS = Histogram(
    "nequ3d_grpc_request_duration_seconds",
    "End-to-end gRPC 3D processing latency in seconds",
    buckets=(1.0, 2.5, 5.0, 10.0, 20.0, 30.0, 45.0, 60.0, 90.0, 120.0, 300.0),
)
LAST_NTC_PSNR_DB = Gauge(
    "nequ3d_last_ntc_psnr_db", "Average PSNR (dB) of the latest NTC compression run"
)
LAST_NTC_SSIM = Gauge(
    "nequ3d_last_ntc_ssim", "Average SSIM (0..1) of the latest NTC compression run"
)
LAST_NTC_VRAM_REDUCTION = Gauge(
    "nequ3d_last_ntc_vram_reduction_percent", "Average VRAM reduction (%) of the latest NTC run"
)

sys.path.append(os.path.join(os.path.dirname(__file__), "pipeline_rpc"))
import re

from pipeline import pipeline_pb2, pipeline_pb2_grpc

ansi_escape = re.compile(r"(?:\x1B[@-_]|[\x80-\x9F])[0-?]*[ -/]*[@-~]|[\x00-\x1F\x7F]")


def _prune_old_jobs(workspace: str, keep: int = 2) -> None:
    """Keep only the most recent `keep` job-* directories in workspace."""
    try:
        keep_n = max(0, int(os.environ.get("NEQU3D_KEEP_JOBS", keep)))
        jobs = []
        for entry in os.scandir(workspace):
            if entry.is_dir() and entry.name.startswith("job-"):
                jobs.append((entry.stat().st_mtime, entry.path))
        jobs.sort(key=lambda item: item[0], reverse=True)
        for _, stale_path in jobs[keep_n:]:
            shutil.rmtree(stale_path, ignore_errors=True)
    except Exception as exc:
        logger.warning("Failed to prune old job directories", extra={"error": str(exc)})


def _grpc_parent_ctx(context):
    try:
        md = context.invocation_metadata() if context and hasattr(context, "invocation_metadata") else None
        if not md:
            return None
        return extract_parent_context({str(k).lower(): str(v) for k, v in md})
    except Exception:
        return None


class NtcPipelineService(pipeline_pb2_grpc.NtcPipelineServiceServicer):
    def ProcessModel(self, request, context):
        ACTIVE_GRPC_REQUESTS.inc()
        ACTIVE_GRPC_REQUESTS_GAUGE.inc()
        t_rpc_start = time.perf_counter()
        outcome = "error"
        span_stack = contextlib.ExitStack()
        try:
            span_stack.enter_context(
                start_span(
                    "nequ3d.core.rpc_process_model",
                    {"nequ3d.file_name": request.file_name, "nequ3d.s3_key": request.s3_object_key},
                    parent_context=_grpc_parent_ctx(context),
                )
            )
            logger.info("Starting processing model", extra={"file_name": request.file_name})
            yield pipeline_pb2.ProcessModelResponse(
                update_type="info", message=f"Starting model processing: {request.file_name}"
            )
            # Each request owns a directory; keep artifacts for local preview.
            name = request.file_name
            if not name or name in (".", "..") or any(c in name for c in ("/", "\\", ":", "\x00")):
                raise ValueError("file_name must be a plain file name")
            workspace = os.environ.get("NEQU3D_WORKSPACE", "/tmp/workspace")
            os.makedirs(workspace, exist_ok=True)
            _prune_old_jobs(workspace)
            model_dir = tempfile.mkdtemp(prefix="job-", dir=workspace)
            file_path = os.path.join(model_dir, name)
            logger.info("Downloading model from MinIO", extra={"object_key": request.s3_object_key})
            with start_span("nequ3d.core.s3_download", {"s3.bucket": "raw-scans", "s3.key": request.s3_object_key}):
                s3_client.download_file("raw-scans", request.s3_object_key, file_path)
            sub_env = os.environ.copy()
            tp_hdr = format_current_traceparent()
            if tp_hdr:
                sub_env["TRACEPARENT"] = tp_hdr
            cmd = [sys.executable, "-u", "process_usd_file.py", file_path,
                   str(request.target_bitrate), str(request.training_steps)]
            process = subprocess.Popen(
                cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=sub_env
            )

            telemetry_json = None

            for line in process.stdout:
                # Strip ANSI escape codes
                clean_line = ansi_escape.sub("", line.strip())
                if not clean_line:
                    continue

                if not clean_line.startswith("Telemetry: "):
                    logger.info(
                        "Docker process output", extra={"docker_output": clean_line}
                    )

                if clean_line.startswith("Telemetry: "):
                    telemetry_json = clean_line[len("Telemetry: ") :].strip()
                else:
                    yield pipeline_pb2.ProcessModelResponse(
                        update_type="info", message=clean_line
                    )

            process.wait()

            if process.returncode != 0:
                logger.error(
                    "Docker process exited with error",
                    extra={"returncode": process.returncode},
                )
                yield pipeline_pb2.ProcessModelResponse(
                    update_type="error",
                    message=f"Docker process exited with code {process.returncode}",
                )
                return

            if telemetry_json:
                logger.info("Processing finished successfully")
                proxy_glb_s3_key = ""
                try:
                    telemetry_dict = json.loads(telemetry_json)
                    if isinstance(telemetry_dict.get("avg_psnr_db"), (int, float)):
                        LAST_NTC_PSNR_DB.set(float(telemetry_dict["avg_psnr_db"]))
                    if isinstance(telemetry_dict.get("avg_ssim"), (int, float)):
                        LAST_NTC_SSIM.set(float(telemetry_dict["avg_ssim"]))
                    ntc_files = telemetry_dict.get("ntc_compressed_files") or []
                    reds = []
                    for item in ntc_files:
                        raw_red = str(item.get("vram_reduction", "")).replace("%", "").strip()
                        try:
                            reds.append(float(raw_red))
                        except ValueError:
                            pass
                    if reds:
                        LAST_NTC_VRAM_REDUCTION.set(sum(reds) / len(reds))
                    proxy_path = telemetry_dict.get("proxy_glb_path")
                    if proxy_path and os.path.exists(proxy_path):
                        upload_key = f"proxy_{uuid.uuid4().hex}_{os.path.basename(proxy_path)}"
                        logger.info(f"Uploading {proxy_path} to MinIO as {upload_key}")
                        s3_client.upload_file(proxy_path, "processed-models", upload_key)
                        proxy_glb_s3_key = upload_key
                except Exception as e:
                    logger.error(f"Failed to upload proxy GLB to MinIO: {e}")

                yield pipeline_pb2.ProcessModelResponse(
                    update_type="result",
                    message="Finished successfully.",
                    telemetry_json=telemetry_json,
                    proxy_glb_s3_key=proxy_glb_s3_key,
                )
                PROCESSED_MODELS.inc()
                outcome = "success"
            else:
                logger.warning("No telemetry JSON in output")
                yield pipeline_pb2.ProcessModelResponse(
                    update_type="error",
                    message="No telemetry JSON in output.",
                )

        except Exception as e:
            logger.error("Server error", extra={"error": str(e)})
            yield pipeline_pb2.ProcessModelResponse(update_type="error", message=str(e))
        finally:
            GRPC_REQUESTS_TOTAL.labels(status=outcome).inc()
            GRPC_REQUEST_DURATION_SECONDS.observe(max(0.0, time.perf_counter() - t_rpc_start))
            span_stack.close()
            flush_otel()
            ACTIVE_GRPC_REQUESTS.dec()
            ACTIVE_GRPC_REQUESTS_GAUGE.dec()

    def LocateObjects(self, request, context):
        ACTIVE_GRPC_REQUESTS.inc()
        span_stack = contextlib.ExitStack()
        logger.info(
            "Received LocateObjects request",
            extra={
                "prompt": request.prompt,
                "image_size_bytes": len(request.image_data),
            },
        )

        try:
            span_stack.enter_context(
                start_span(
                    "nequ3d.core.rpc_locate_objects",
                    {"nequ3d.prompt": request.prompt, "nequ3d.image_bytes": len(request.image_data)},
                    parent_context=_grpc_parent_ctx(context),
                )
            )
            locate_service_url = os.environ.get(
                "LOCATE_SERVICE_URL", "http://localhost:8000"
            )
            api_endpoint = f"{locate_service_url}/api/v1/locate"

            files = {"image": ("image.jpg", request.image_data, "image/jpeg")}
            data = {"prompt": request.prompt}

            logger.info(f"Sending request to: {api_endpoint}")
            response = requests.post(api_endpoint, files=files, data=data, timeout=300)

            if response.status_code != 200:
                raise Exception(
                    f"LocateAnything microservice error: {response.status_code} - {response.text}"
                )

            result_json = response.json()

            detections = []
            for d in result_json.get("detections", []):
                box = pipeline_pb2.LocateResponse.BoundingBox(
                    xmin=d["xmin"],
                    ymin=d["ymin"],
                    xmax=d["xmax"],
                    ymax=d["ymax"],
                    label=d["label"],
                    confidence=d["confidence"],
                )
                detections.append(box)

            return pipeline_pb2.LocateResponse(
                detections=detections,
                message=result_json.get("message", "Obiekty poprawnie zlokalizowane."),
            )
        except Exception as e:
            logger.error("LocateObjects error", extra={"error": str(e)})
            context.set_code(grpc.StatusCode.INTERNAL)
            context.set_details(str(e))
            return pipeline_pb2.LocateResponse(message=str(e))
        finally:
            GRPC_REQUESTS_TOTAL.labels(status=outcome).inc()
            GRPC_REQUEST_DURATION_SECONDS.observe(max(0.0, time.perf_counter() - t_rpc_start))
            span_stack.close()
            flush_otel()
            ACTIVE_GRPC_REQUESTS.dec()
            ACTIVE_GRPC_REQUESTS_GAUGE.dec()


def serve():
    # Start Prometheus metrics server
    init_core_tracer("nequ3d-core")
    start_http_server(8001)
    logger.info("Started Prometheus metrics server on port 8001")

    server = grpc.server(
        futures.ThreadPoolExecutor(max_workers=10),
        options=[
            ('grpc.max_send_message_length', 100 * 1024 * 1024),
            ('grpc.max_receive_message_length', 100 * 1024 * 1024)
        ]
    )
    pipeline_pb2_grpc.add_NtcPipelineServiceServicer_to_server(
        NtcPipelineService(), server
    )
    server.add_insecure_port("[::]:50051")
    logger.info("NTC Pipeline gRPC server is listening on port 50051...")
    server.start()
    server.wait_for_termination()


if __name__ == "__main__":
    serve()
