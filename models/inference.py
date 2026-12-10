"""
Inference helpers for Terra Scope backend.

Provides:
  - ChangeFormer V6: LEVIR-CD task checkpoint, CPU inference
  - segment_lovedа: SegFormer-B2 fine-tuned on LoveDA (7 RS classes)
"""
from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Optional

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Global model cache  (one slot per model type, protected by lock)
# ---------------------------------------------------------------------------
_cd_model: Optional[object] = None
_cd_lock = threading.Lock()

_seg_model: Optional[object] = None
_seg_processor: Optional[object] = None
_seg_model_id: Optional[str] = None
_seg_lock = threading.Lock()

# ---------------------------------------------------------------------------
# LoveDA class definitions
# ---------------------------------------------------------------------------

LOVEDA_PALETTE_LABELS = {
    0: "background",
    1: "building",
    2: "road",
    3: "water",
    4: "barren",
    5: "forest",
    6: "agriculture",
}

LOVEDA_LABEL2ZH = {
    "ignore":       "未判定",
    "background":   "背景",
    "building":     "建筑",
    "road":         "道路",
    "water":        "水体",
    "barren":       "裸地",
    "forest":       "林地",
    "agriculture":  "农业用地",
}

# Visually distinct palette for LoveDA (matches PaddleRS / LoveDA paper convention)
LOVEDA_PALETTE = {
    0: (200, 200, 200),   # background  – light grey
    1: (255,  80,  80),   # building    – red
    2: (255, 200,  40),   # road        – yellow
    3: (  0, 160, 255),   # water       – blue
    4: (220, 170, 120),   # barren      – tan
    5: ( 60, 180,  80),   # forest      – green
    6: (160, 230, 100),   # agriculture – lime
}


# ---------------------------------------------------------------------------
# Change detection (official ChangeFormer V6, fixed 256 px tiles)
# ---------------------------------------------------------------------------

def changeformer_predictor(path):
    global _cd_model
    if _cd_model is None:
        _cd_model = torch.jit.load(str(path), map_location="cpu").eval()

    @torch.inference_mode()
    def predict(first, second):
        inputs = [torch.from_numpy(im.astype(np.float32).transpose(2, 0, 1)[None] / 127.5 - 1)
                  for im in (first, second)]
        return _cd_model(*inputs).softmax(1)[0, 1].numpy()
    return predict


# ---------------------------------------------------------------------------
# Segmentation  (SegFormer-B2 LoveDA)
# ---------------------------------------------------------------------------

def _load_seg_model(model_id: str):
    global _seg_model, _seg_processor, _seg_model_id
    if _seg_model_id == model_id:
        return _seg_model, _seg_processor
    from transformers import SegformerImageProcessor, SegformerForSemanticSegmentation
    logger.info("Loading segmentation model: %s", model_id)
    _seg_processor = SegformerImageProcessor.from_pretrained(model_id)
    _seg_model = SegformerForSemanticSegmentation.from_pretrained(model_id)
    _seg_model.eval()
    _seg_model_id = model_id
    return _seg_model, _seg_processor


def run_segmentation(img: Image.Image, model_id: str,
                     tile_size: int = 512
                     ) -> tuple[np.ndarray, list[dict]]:
    """
    Run semantic segmentation.

    Returns:
        label_map : (H, W) int32 — class id per pixel
        class_info: list of dicts with label/pixel/color/fraction
    """
    model, processor = _load_seg_model(model_id)
    W0, H0 = img.size
    rgb = img.convert("RGB")

    # Determine id2label from model config (supports LoveDA and generic models)
    cfg = model.config
    id2label: dict = getattr(cfg, "id2label", {})

    # Keep the ground sampling distance of LoveDA tiles. Shift the last window
    # inward at image edges and copy only pixels not covered by earlier windows.
    label_map = np.empty((H0, W0), dtype=np.int32)
    with torch.inference_mode():
        for y in range(0, H0, tile_size):
            for x in range(0, W0, tile_size):
                left = max(0, min(x, W0 - tile_size))
                top = max(0, min(y, H0 - tile_size))
                tile = rgb.crop((left, top, min(W0, left + tile_size), min(H0, top + tile_size)))
                inputs = processor(images=tile, return_tensors="pt")
                logits = model(**inputs).logits
                labels = F.interpolate(logits, size=tile.size[::-1], mode="bilinear",
                                       align_corners=False)[0].argmax(0).numpy()
                label_map[y:y+tile_size, x:x+tile_size] = labels[y-top:, x-left:]

    # Build class summary
    unique, counts = np.unique(label_map, return_counts=True)
    total_px = H0 * W0
    colors = {key: LOVEDA_PALETTE[i] for i, key in LOVEDA_PALETTE_LABELS.items()}
    colors["ignore"] = (48, 52, 58)
    class_info = []
    for cls_id, cnt in zip(unique.tolist(), counts.tolist()):
        label = id2label.get(cls_id, id2label.get(str(cls_id), f"class_{cls_id}"))
        # The checkpoint reserves 0 for Ignore; the shared colour palette starts at Background.
        key = label.lower()
        if key == "agricultural":
            key = "agriculture"
        color = colors.get(key, _default_color(cls_id))
        class_info.append({
            "id": cls_id,
            "label": label,
            "label_zh": LOVEDA_LABEL2ZH.get(key, label),
            "pixels": int(cnt),
            "fraction": float(cnt / total_px),
            "color": list(color),
        })
    class_info.sort(key=lambda x: -x["pixels"])
    return label_map, class_info


def render_seg_overlay(img: Image.Image, label_map: np.ndarray,
                       class_info: list[dict], alpha: float = 0.55) -> Image.Image:
    """Blend colour-coded segmentation mask onto the original image."""
    arr = np.asarray(img.convert("RGB"), dtype=np.float32)
    mask_rgb = np.zeros_like(arr)
    for ci in class_info:
        px = label_map == ci["id"]
        mask_rgb[px] = ci["color"]
    out = arr * (1 - alpha) + mask_rgb * alpha
    return Image.fromarray(out.clip(0, 255).astype(np.uint8))


def _default_color(idx: int) -> tuple[int, int, int]:
    """Generate a visually distinct colour for unknown class indices."""
    palette = [
        (95, 221, 151), (69, 174, 235), (237, 187, 103),
        (187, 154, 235), (231, 106, 145), (100, 200, 220),
        (255, 160, 80),  (140, 100, 200),
    ]
    return palette[idx % len(palette)]
