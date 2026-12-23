FROM nvidia/cuda:12.2.2-cudnn8-runtime-ubuntu22.04

ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1
ENV HF_HOME=/root/.cache/huggingface
# OWLv2 on CPU by default — safe beside the 8 GB desktop viewer.
# GPU: -e LOCATE_DEVICE=cuda (or auto). Heavy LA-3B: -e LOCATE_BACKEND=locateanything
ENV LOCATE_BACKEND=owlv2
ENV LOCATE_DEVICE=cpu
ENV LOCATE_LAZY_LOAD=1
ENV PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    python3-pip \
    git \
    libgl1-mesa-glx \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Torch must match CUDA 12.1; do not let pip pull a newer cu13x wheel.
RUN pip3 install --no-cache-dir --upgrade pip \
 && pip3 install --no-cache-dir \
    torch==2.5.1 torchvision==0.20.1 \
    --index-url https://download.pytorch.org/whl/cu121

COPY requirements.txt .
RUN pip3 install --no-cache-dir -r requirements.txt

COPY main.py .

EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
