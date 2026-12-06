"""
Nequ3D locate microservice.

Default: OWLv2 on CPU (safe next to the 8 GB desktop viewer).
Optional GPU: LOCATE_DEVICE=cuda (needs free VRAM).
Heavy NVIDIA LocateAnything-3B: LOCATE_BACKEND=locateanything (16 GB+ class).
"""

from __future__ import annotations

import asyncio
import io
import logging
import os
import re
import threading
from typing import List, Optional, Tuple

import torch
from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import JSONResponse
from PIL import Image
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

BACKEND = os.environ.get("LOCATE_BACKEND", "owlv2").strip().lower()
OWL_MODEL_ID = os.environ.get("LOCATE_MODEL_ID", "google/owlv2-base-patch16")
LA_MODEL_ID = os.environ.get("LOCATE_ANYTHING_MODEL_ID", "nvidia/LocateAnything-3B")
LAZY_LOAD = os.environ.get("LOCATE_LAZY_LOAD", "1").strip().lower() not in (
    "0",
    "false",
    "no",
)
# cpu | cuda | auto
DEVICE_PREF = os.environ.get("LOCATE_DEVICE", "cpu").strip().lower()
OWL_THRESHOLD = float(os.environ.get("LOCATE_SCORE_THRESHOLD", "0.08"))
OWL_MAX_SIDE = int(os.environ.get("LOCATE_MAX_SIDE", "640"))
# Require this much free VRAM (MiB) before loading OWLv2 on CUDA.
MIN_FREE_VRAM_MIB = int(os.environ.get("LOCATE_MIN_FREE_VRAM_MIB", "2500"))
SERVICE_VERSION = "owlv2-cpu-default-v2"

app = FastAPI(title="Nequ3D Locate Microservice", version=SERVICE_VERSION)

worker = None
model_load_error: Optional[str] = None
model_loading = False
active_device = "cpu"
_load_lock = threading.Lock()


_PL_TO_EN = {
    "lampa": "lamp",
    "lampy": "lamp",
    "okno": "window",
    "okna": "window",
    "drzwi": "door",
    "krzesło": "chair",
    "krzeslo": "chair",
    "sofa": "sofa",
    "kanapa": "sofa",
    "stół": "table",
    "stol": "table",
    "łóżko": "bed",
    "lozko": "bed",
    "łazienka": "bathroom",
    "lazienka": "bathroom",
    "balkon": "balcony",
    "pęknięcie": "crack",
    "pekniecie": "crack",
    "wilgoć": "moisture stain",
    "wilgoc": "moisture stain",
}


def normalize_labels(raw: str) -> List[str]:
    text = (raw or "").strip()
    if not text:
        return ["object"]
    parts = re.split(r"[,;/|]+", text)
    out: List[str] = []
    for part in parts:
        token = part.strip()
        if not token:
            continue
        low = token.lower()
        out.append(_PL_TO_EN.get(low, token))
    return out or ["object"]


def cuda_free_mib() -> Tuple[bool, float, float]:
    if not torch.cuda.is_available():
        return False, 0.0, 0.0
    try:
        free_b, total_b = torch.cuda.mem_get_info()
        return True, free_b / (1024 * 1024), total_b / (1024 * 1024)
    except Exception:
        props = torch.cuda.get_device_properties(0)
        total = props.total_memory / (1024 * 1024)
        allocated = torch.cuda.memory_allocated() / (1024 * 1024)
        return True, max(0.0, total - allocated), total


def resolve_device() -> Tuple[str, torch.dtype]:
    pref = DEVICE_PREF
    if pref in ("cpu", "cuda", "auto"):
        pass
    else:
        pref = "cpu"

    if pref == "cpu" or not torch.cuda.is_available():
        return "cpu", torch.float32

    ok, free_mib, total_mib = cuda_free_mib()
    logger.info("CUDA free=%.0f MiB total=%.0f MiB (pref=%s)", free_mib, total_mib, pref)

    if pref == "cuda":
        return "cuda", torch.float16

    # auto: only use GPU when enough headroom remains for the desktop viewer.
    if free_mib >= MIN_FREE_VRAM_MIB:
        return "cuda", torch.float16
    logger.warning(
        "Not enough free VRAM (%.0f < %d MiB) — using CPU for locate.",
        free_mib,
        MIN_FREE_VRAM_MIB,
    )
    return "cpu", torch.float32


class Owlv2Worker:
    def __init__(self, model_id: str, device: str, dtype: torch.dtype):
        from transformers import Owlv2ForObjectDetection, Owlv2Processor

        self.device = device
        self.dtype = dtype
        self.processor = Owlv2Processor.from_pretrained(model_id)
        dtype_kw = {}
        if device == "cuda":
            dtype_kw["torch_dtype"] = dtype
        self.model = Owlv2ForObjectDetection.from_pretrained(model_id, **dtype_kw)
        self.model.to(device)
        self.model.eval()

    @torch.no_grad()
    def predict(self, image: Image.Image, labels: List[str]) -> List["BoundingBox"]:
        texts = [labels]
        inputs = self.processor(text=texts, images=image, return_tensors="pt")
        inputs = {
            k: (v.to(self.device) if hasattr(v, "to") else v) for k, v in inputs.items()
        }
        outputs = self.model(**inputs)
        target_sizes = torch.tensor([image.size[::-1]], device=self.device)
        results = self.processor.post_process_object_detection(
            outputs=outputs, target_sizes=target_sizes, threshold=OWL_THRESHOLD
        )[0]

        w, h = image.size
        boxes: List[BoundingBox] = []
        for score, label_id, box in zip(
            results["scores"], results["labels"], results["boxes"]
        ):
            xmin, ymin, xmax, ymax = [float(v) for v in box.tolist()]
            idx = int(label_id)
            label = labels[idx] if 0 <= idx < len(labels) else labels[0]
            boxes.append(
                BoundingBox(
                    xmin=xmin / max(w, 1),
                    ymin=ymin / max(h, 1),
                    xmax=xmax / max(w, 1),
                    ymax=ymax / max(h, 1),
                    label=label,
                    confidence=float(score),
                )
            )
        boxes.sort(key=lambda b: b.confidence, reverse=True)
        return boxes[:32]


class LocateAnythingWorker:
    def __init__(self, model_path: str, device: str, dtype: torch.dtype):
        from transformers import AutoModel, AutoProcessor, AutoTokenizer

        self.device = device
        self.dtype = dtype
        self.tokenizer = AutoTokenizer.from_pretrained(model_path, trust_remote_code=True)
        self.processor = AutoProcessor.from_pretrained(model_path, trust_remote_code=True)
        self.model = (
            AutoModel.from_pretrained(
                model_path,
                torch_dtype=dtype,
                trust_remote_code=True,
                attn_implementation="sdpa",
            )
            .to(device)
            .eval()
        )

    @torch.no_grad()
    def predict_raw(self, image: Image.Image, question: str) -> str:
        messages = [
            {
                "role": "user",
                "content": [
                    {"type": "image", "image": image},
                    {"type": "text", "text": question},
                ],
            }
        ]
        text = self.processor.py_apply_chat_template(
            messages, tokenize=False, add_generation_prompt=True
        )
        images, videos = self.processor.process_vision_info(messages)
        inputs = self.processor(
            text=[text], images=images, videos=videos, return_tensors="pt"
        ).to(self.device)
        pixel_values = inputs["pixel_values"].to(self.dtype)
        response = self.model.generate(
            pixel_values=pixel_values,
            input_ids=inputs["input_ids"],
            attention_mask=inputs["attention_mask"],
            image_grid_hws=inputs.get("image_grid_hws", None),
            tokenizer=self.tokenizer,
            max_new_tokens=1024,
            use_cache=True,
            generation_mode=os.environ.get("LOCATE_GENERATION_MODE", "fast"),
            temperature=0.2,
            do_sample=False,
            verbose=False,
        )
        if isinstance(response, tuple):
            return str(response[0])
        return str(response)


def _load_model() -> None:
    global worker, model_load_error, model_loading, active_device
    with _load_lock:
        if worker is not None or model_loading:
            return
        model_loading = True
        model_load_error = None
    try:
        device, dtype = resolve_device()
        active_device = device
        if BACKEND in ("locateanything", "locate-anything", "la"):
            if device != "cuda":
                raise RuntimeError(
                    "LocateAnything-3B requires CUDA and ample VRAM. "
                    "Use LOCATE_BACKEND=owlv2 (default) on 8 GB cards."
                )
            logger.info("Loading LocateAnything %s on %s", LA_MODEL_ID, device)
            loaded = LocateAnythingWorker(LA_MODEL_ID, device=device, dtype=dtype)
        else:
            logger.info("Loading OWLv2 %s on %s (%s)", OWL_MODEL_ID, device, dtype)
            loaded = Owlv2Worker(OWL_MODEL_ID, device=device, dtype=dtype)
        with _load_lock:
            worker = loaded
            model_load_error = None
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        logger.info("Locate ready backend=%s device=%s version=%s", BACKEND, device, SERVICE_VERSION)
    except Exception as e:
        with _load_lock:
            worker = None
            model_load_error = str(e)
        logger.exception("Failed to load locate model: %s", e)
    finally:
        with _load_lock:
            model_loading = False


def ensure_model_loaded() -> Optional[str]:
    if worker is not None:
        return None
    if not model_loading and worker is None:
        _load_model()
    if worker is not None:
        return None
    if model_load_error:
        return model_load_error
    return "Model is still loading."


def downscale(image: Image.Image, max_side: int) -> Image.Image:
    w, h = image.size
    m = max(w, h)
    if m <= max_side:
        return image
    scale = max_side / float(m)
    return image.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.BICUBIC)


@app.on_event("startup")
def startup_event():
    if LAZY_LOAD:
        logger.info(
            "Lazy load on (backend=%s device_pref=%s version=%s).",
            BACKEND,
            DEVICE_PREF,
            SERVICE_VERSION,
        )
        return
    threading.Thread(target=_load_model, name="locate-model-loader", daemon=True).start()


@app.get("/health")
def health():
    model_name = (
        LA_MODEL_ID
        if BACKEND in ("locateanything", "locate-anything", "la")
        else OWL_MODEL_ID
    )
    payload = {
        "status": "ok" if worker is not None else ("idle" if LAZY_LOAD else "starting"),
        "ready": worker is not None,
        "lazy": LAZY_LOAD,
        "backend": BACKEND,
        "device": active_device if worker is not None else DEVICE_PREF,
        "device_pref": DEVICE_PREF,
        "model": model_name,
        "version": SERVICE_VERSION,
    }
    if worker is not None:
        return payload
    if model_load_error:
        return JSONResponse(
            status_code=500,
            content={**payload, "status": "error", "detail": model_load_error},
        )
    code = 200 if LAZY_LOAD and not model_loading else 503
    payload["detail"] = (
        "idle (lazy; loads on first locate)"
        if LAZY_LOAD and not model_loading
        else ("model still loading" if model_loading else "model not started")
    )
    return JSONResponse(status_code=code, content=payload)


class BoundingBox(BaseModel):
    xmin: float
    ymin: float
    xmax: float
    ymax: float
    label: str
    confidence: float


class LocateResponse(BaseModel):
    detections: List[BoundingBox]
    message: str


def parse_locateanything_boxes(output_text: str, label: str) -> List[BoundingBox]:
    boxes: List[BoundingBox] = []
    pattern = (
        r"\[\[?\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*"
        r"(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*\]\]?"
    )
    for match in re.findall(pattern, output_text or ""):
        a, b, c, d = map(float, match)
        scale = 1.0 if max(a, b, c, d) <= 1.5 else 1000.0
        y1, x1, y2, x2 = a / scale, b / scale, c / scale, d / scale
        ymin, ymax = sorted((y1, y2))
        xmin, xmax = sorted((x1, x2))
        if xmax - xmin < 1e-4 or ymax - ymin < 1e-4:
            continue
        boxes.append(
            BoundingBox(
                ymin=ymin,
                xmin=xmin,
                ymax=ymax,
                xmax=xmax,
                label=label,
                confidence=0.95,
            )
        )
    return boxes


@app.post("/api/v1/locate", response_model=LocateResponse)
async def locate_objects(prompt: str = Form(...), image: UploadFile = File(...)):
    err = await asyncio.to_thread(ensure_model_loaded)
    if worker is None:
        return LocateResponse(
            detections=[],
            message=err or "Model is still loading. Retry in a few seconds.",
        )

    try:
        image_bytes = await image.read()
        if not image_bytes:
            return LocateResponse(detections=[], message="Empty image payload.")
        pil_image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
        if min(pil_image.size) < 8:
            return LocateResponse(detections=[], message="Image too small for detection.")
        pil_image = downscale(pil_image, OWL_MAX_SIDE)

        labels = normalize_labels(prompt)
        display = ", ".join(labels)

        if isinstance(worker, Owlv2Worker):
            logger.info(
                "OWLv2 infer labels=%s size=%s device=%s",
                labels,
                pil_image.size,
                worker.device,
            )
            detections = await asyncio.to_thread(worker.predict, pil_image, labels)
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
            if not detections:
                return LocateResponse(
                    detections=[],
                    message=(
                        f"No OWLv2 matches for [{display}] (thr={OWL_THRESHOLD}, "
                        f"device={worker.device}). Try a clearer Mesh view."
                    ),
                )
            return LocateResponse(
                detections=detections,
                message=f"OWLv2/{worker.device}: {len(detections)} hit(s).",
            )

        question = (
            f"Locate every {display} in the image. "
            "Return tight bounding boxes for each instance."
        )
        raw_output = await asyncio.to_thread(worker.predict_raw, pil_image, question)
        detections = parse_locateanything_boxes(raw_output, labels[0])
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        if not detections:
            return LocateResponse(
                detections=[],
                message="No boxes from LocateAnything. Prefer LOCATE_BACKEND=owlv2 on 8 GB.",
            )
        return LocateResponse(
            detections=detections,
            message=f"LocateAnything: {len(detections)} hit(s).",
        )
    except torch.cuda.OutOfMemoryError as e:
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
        logger.exception("CUDA OOM during locate")
        return LocateResponse(
            detections=[],
            message=(
                "CUDA OOM. Rebuild/restart locate on CPU: "
                "task build-locate then task run-all-locate "
                f"(LOCATE_DEVICE=cpu). Detail: {e}"
            ),
        )
    except Exception as e:
        logger.exception("Error during inference")
        return LocateResponse(detections=[], message=f"Error: {e}")
