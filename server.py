"""Terra Scope · 遥感智能演示服务

模型层：
  变化检测（task=0）
    paddlers:bit-levircd         — PaddleRS BIT · LEVIR-CD 建筑变化 ★★
    paddlers:changeformer-levircd— PaddleRS ChangeFormer · LEVIR-CD 建筑变化 ★★
    changeformer                 — ChangeFormer V6（PyTorch，LEVIR-CD 任务权重）★
    cva-otsu                     — CVA + Otsu 基线
    cva-fixed                    — CVA 固定阈值基线

  语义分割（task=1）
    paddlers:farseg-isaid        — PaddleRS FarSeg · iSAID 16类 ★★
    paddlers:factseg-isaid       — PaddleRS FactSeg · iSAID 16类 ★★
    segformer-loveda             — SegFormer-B2 · LoveDA 7类 ★
    segformer-rs                 — SegFormer-B0 · Kathmandu
    segformer-ade / segformer-ade-b1 — ADE20K 通用（对比）

  目标检测（task=2）：detr-r50 / detr-r101
  场景识别（task=3）：clip-vit-b32 / clip-vit-b16

  paddlers:* 模型通过独立 PaddleRS 微服务调用（port 8755）
"""
import os

for _env_key in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "VECLIB_MAXIMUM_THREADS"):
    os.environ.setdefault(_env_key, "4")

import base64
import io
import sys
import threading
import time
import urllib.request
import urllib.error
from pathlib import Path

import numpy as np
import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageDraw, UnidentifiedImageError
from models import dino_rs, mambascd, segearth
from advanced import advanced_router
from change_detection import building_change_result, otsu_threshold, regions_from_mask, tiled_probability
from transformers import pipeline

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))

Image.MAX_IMAGE_PIXELS = 40_000_000
torch.set_num_threads(max(1, min(4, torch.get_num_threads())))
app = FastAPI(title="Terra Scope · 遥感智能演示")
inference_lock = threading.Lock()

# PaddleRS 微服务地址
PADDLERS_SVC = "http://127.0.0.1:8755"

# ------------------------------------------------------------------
# 推理状态
# ------------------------------------------------------------------
state = {"stage": "空闲", "model": None, "device": "CPU"}

# 加载的 HF pipeline 缓存（通用模型）
loaded_pipeline = None
loaded_model_id = None

# ------------------------------------------------------------------
# 模型目录
# ------------------------------------------------------------------
# task: 0=变化检测 1=语义分割 2=目标检测 3=场景识别
MODELS = [
    # ── 变化检测 ─────────────────────────── ChangeFormer ★★ ──
    {"id": "changeformer",   "task": 0, "backend": "torch",
     "name": "ChangeFormer V6 · PyTorch · LEVIR-CD ★★",
     "desc": "推荐默认建筑变化检测模型（LEVIR-CD 抽样真值实测 IoU ~84%，256px 重叠滑窗精确匹配）。"},
    {"id": "paddlers:changeformer-levircd", "task": 0, "backend": "paddlers",
     "name": "ChangeFormer V6 · PaddleRS · LEVIR-CD ★★",
     "desc": "PaddleRS 原生网络，与 PyTorch 入口共享 LEVIR-CD 任务参数并对齐输出。"},
    {"id": mambascd.MODEL_ID, "task": 0, "backend": "torch",
     "name": "MambaSCD-Tiny · SECOND 地物变化",
     "desc": "联合识别变化区域与前后地类，适用于高分辨率已配准影像。"},
    *[{"id": model_id, "task": 0, "backend": "torch",
       "name": f"ChangeDINO · {label}",
       "desc": "DINOv3 双时相二值检测，需预先配准。CPU 按 256 像素分块，耗时较长。"}
      for model_id, (label, _) in dino_rs.CHANGE_MODELS.items()],
    {"id": "cva-otsu",       "task": 0, "backend": "torch",
     "name": "CVA + Otsu · 光谱差异变化检测（基线）",
     "desc": "无深度学习权重的传统光谱统计基线，适合跨传感器/水域/海岸变化初筛。"},
    {"id": "cva-fixed",      "task": 0, "backend": "torch",
     "name": "CVA · 固定阈值变化检测（基线）",
     "desc": "固定阈值 CVA 基线。"},
    {"id": "paddlers:bit-levircd",          "task": 0, "backend": "paddlers",
     "name": "PaddleRS BIT · 建筑变化检测（实验对照）",
     "desc": "实验对照模型：受限于原权重归一化口径，部分跨季节场景存在较高误报，建筑变化建议首选 ChangeFormer V6。"},

    # ── 语义分割 ─────────────────────────── PaddleRS ★★ ──
    {"id": "paddlers:factseg-isaid",    "task": 1, "backend": "paddlers",
     "name": "PaddleRS FactSeg · iSAID 16类遥感目标 ★★",
     "desc": "PaddleRS FactSeg，分解式前景分割，iSAID 16类：飞机/船舶/大小型车辆/储罐/港口/桥梁等。"},
    {"id": "paddlers:deeplabv3p-rsseg", "task": 1, "backend": "paddlers",
     "name": "PaddleRS DeepLabV3+ · RSSEG 5类遥感地物 ★★",
     "desc": "PaddleRS DeepLabV3+ 静态推理模型，支持云层/阴影/冰雪/水体/陆地 5 类地物语义分割。"},
    # ── 语义分割 ─────────────────────────── HF ★ ──
    {"id": "segformer-loveda",    "task": 1, "backend": "hf", "maxAnalysisSide": 1024,
     "name": "SegFormer-B2 · LoveDA 城乡地物分类 ★",
     "desc": "在 LoveDA 数据集（建筑/道路/水体/裸地/林地/农业/背景 7 类）上微调；适用中国城乡场景。"},
    {"id": dino_rs.SEG, "task": 1, "backend": "torch",
     "name": "MM-DINO · Potsdam 城市地物",
     "desc": "单模态 RGB 六类分割，包含不透水面、建筑、低矮植被、树木、车辆和其他杂物，无水体类。"},
    {"id": dino_rs.WHU, "task": 1, "backend": "torch", "semanticChange": False,
     "name": "MM-DINO · WHU-OPT-SAR（光学 + SAR）",
     "desc": "请上传已配准、同尺寸的 RGB 光学图和 8 位灰度 SAR 图。识别农田、城市、村庄、水体、森林、道路和其他。"},
    {"id": segearth.MODEL_ID, "task": 1, "backend": "onnx",
     "name": "SegEarth-OV3 · SAM 3 地物分类（CPU 适配）",
     "desc": "9 类地物，语义与实例掩膜融合。单块约需数分钟。"},
    {"id": "segformer-rs",         "task": 1, "backend": "hf",
     "name": "SegFormer-B0 · 遥感地物（Kathmandu）",
     "desc": "在 Kathmandu 区域遥感影像上微调，跨地区需验证。"},
    {"id": "segformer-ade",        "task": 1, "backend": "hf",
     "name": "SegFormer-B0 · ADE20K 通用（对比）",
     "desc": "通用场景分割，非遥感专用，仅供对比参考。"},

    # ── 目标检测 ─────────────────────────── PaddleRS ★★ ──
    {"id": "paddlers:ppyolo-rsod", "task": 2, "backend": "paddlers",
     "name": "PaddleRS PP-YOLO · RSOD 遥感目标检测 ★★",
     "desc": "PaddleRS PP-YOLO (ResNet50-vd-DCN)，面向高分遥感精准定位飞机、油罐、立交桥、操场 4 类目标。"},
    {"id": "detr-r50",   "task": 2, "backend": "hf", "name": "DETR ResNet50 · 通用目标检测（对比）",
     "desc": "COCO 通用目标检测，对遥感小目标可能漏检。"},
    {"id": "detr-r101",  "task": 2, "backend": "hf", "name": "DETR ResNet101 · 通用目标检测（对比）",
     "desc": "COCO 通用目标检测。"},

    # ── 场景识别 ─────────────────────────── PaddleRS ★★ ──
    {"id": "paddlers:resnet50-ucmerced", "task": 3, "backend": "paddlers",
     "name": "PaddleRS ResNet50-vd · UC Merced 21类场景分类 ★★",
     "desc": "PaddleRS ResNet50-vd 静态推理模型，在经典 UC Merced 21 类遥感场景数据集上训练。"},
    {"id": "clip-vit-b32", "task": 3, "backend": "hf", "name": "CLIP ViT-B/32 · 零样本场景识别（对比）",
     "desc": "零样本场景识别，8 类候选，结果为相对得分。"},
    {"id": "clip-vit-b16", "task": 3, "backend": "hf", "name": "CLIP ViT-B/16 · 零样本场景识别（对比）",
     "desc": "零样本场景识别，分辨率更高的 patch。"},
]
# Keep incomplete models visible as unavailable, never run an untrained decoder.
CF_WEIGHTS = {
    "changeformer": ROOT / "weights/changeformer_v6_levir.pt",
    "paddlers:changeformer-levircd": ROOT / "weights/paddlers/changeformer_v6_levir.pdparams",
}


def change_status(model_id):
    if model_id in dino_rs.FILES:
        return dino_rs.unavailable_reason(model_id)
    if model_id == mambascd.MODEL_ID:
        return mambascd.unavailable_reason()
    if model_id == segearth.MODEL_ID:
        return segearth.unavailable_reason()
    path = CF_WEIGHTS.get(model_id)
    return "缺少完整 ChangeFormer V6 任务权重，请参见 README.md / docs/DEVELOPMENT.md 准备权重。" if path and not path.is_file() else ""


MODEL_BY_ID = {m["id"]: m for m in MODELS}

# HuggingFace model ids for HF pipeline-based models
HF_IDS = {
    "segformer-loveda":  "wu-pr-gw/segformer-b2-finetuned-with-LoveDA",
    "segformer-rs":      "Pranilllllll/segformer-satellite-segementation",
    "segformer-ade":     "nvidia/segformer-b0-finetuned-ade-512-512",
    "segformer-ade-b1":  "nvidia/segformer-b1-finetuned-ade-512-512",
    "detr-r50":          "facebook/detr-resnet-50",
    "detr-r101":         "facebook/detr-resnet-101",
    "clip-vit-b32":      "openai/clip-vit-base-patch32",
    "clip-vit-b16":      "openai/clip-vit-base-patch16",
}


# ------------------------------------------------------------------
# PaddleRS 微服务代理
# ------------------------------------------------------------------
PADDLERS_SVC = "http://127.0.0.1:8755"
_paddlers_available: bool = False
_paddlers_checked_at: float = 0.0
_PADDLERS_TTL = 3.0


def _paddlers_opener():
    return urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _check_paddlers_svc() -> bool:
    """检查 PaddleRS 微服务是否在线（带短 TTL 缓存，服务晚启动也可自动恢复）。"""
    global _paddlers_available, _paddlers_checked_at
    now = time.monotonic()
    if now - _paddlers_checked_at < _PADDLERS_TTL:
        return _paddlers_available
    try:
        opener = _paddlers_opener()
        with opener.open(f"{PADDLERS_SVC}/paddlers/status", timeout=1.5) as r:
            _paddlers_available = r.status == 200
    except Exception:
        _paddlers_available = False
    _paddlers_checked_at = now
    return _paddlers_available


def _reset_paddlers_check():
    """重置探测状态（服务重启后调用）。"""
    global _paddlers_checked_at
    _paddlers_checked_at = 0.0


def _call_paddlers(paddlers_model_id: str, images: list) -> dict:
    """
    调用 PaddleRS 微服务进行推理。
    paddlers_model_id: 去掉 'paddlers:' 前缀后的模型 ID
    images: list[PIL.Image]  (CD: 2张, seg: 1张)
    """
    import json

    def _img_to_b64(img) -> str:
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        return base64.b64encode(buf.getvalue()).decode()

    payload = {"model_id": paddlers_model_id, "image1_b64": _img_to_b64(images[0])}
    if len(images) > 1:
        payload["image2_b64"] = _img_to_b64(images[1])

    body = json.dumps(payload).encode()
    req = urllib.request.Request(
        f"{PADDLERS_SVC}/paddlers/infer",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    # PaddleRS CPU 推理较慢，允许长超时
    opener = _paddlers_opener()
    with opener.open(req, timeout=600) as r:
        resp = json.loads(r.read())

    img_data = base64.b64decode(resp["result_image_b64"])
    result_img = Image.open(io.BytesIO(img_data)).convert("RGB")
    return {
        "result_img": result_img,
        "summary":    resp["summary"],
        "rows":       resp["rows"],
        "data":       resp["data"],
    }


# ------------------------------------------------------------------
# Scene-classification labels
# ------------------------------------------------------------------
SCENE_LABELS = [
    "farmland", "dense urban area", "forest", "river and water",
    "industrial area", "harbor", "airport", "barren land",
]
SCENE_ZH = {
    "farmland": "农田", "dense urban area": "密集城区", "forest": "林地",
    "river and water": "河流水域", "industrial area": "工业区",
    "harbor": "港区", "airport": "机场", "barren land": "裸地",
}

# Generic label translations (for ADE / detection)
LABEL_ZH = {
    "background": "背景", "residential_area": "居住用地", "forest": "林地",
    "unused_land": "未利用地", "agricultural_area": "农业用地",
    "building": "建筑", "water": "水体", "sea": "海域", "river": "河流",
    "road": "道路", "tree": "树木", "grass": "草地", "earth": "地表",
    "field": "田地", "sand": "沙地", "sky": "天空", "car": "汽车",
    "boat": "船舶", "airplane": "飞机",
    # LoveDA
    "barren": "裸地", "agriculture": "农业用地",
}

# Colour palette for generic segmentation overlays
GENERIC_PALETTE = [
    (95, 221, 151), (69, 174, 235), (237, 187, 103),
    (187, 154, 235), (231, 106, 145), (100, 200, 220),
    (255, 160, 80),  (140, 100, 200),
]


# ------------------------------------------------------------------
# Utilities
# ------------------------------------------------------------------

def image_payload(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


# ------------------------------------------------------------------
# Core inference router
# ------------------------------------------------------------------

def infer(model_id: str, images: list[Image.Image], filenames: list[str], analysis_mode="preview") -> dict:
    global loaded_pipeline, loaded_model_id

    reason = change_status(model_id)
    if reason:
        raise HTTPException(422, reason)
    if model_id == dino_rs.WHU and (len(images) != 2 or images[0].size != images[1].size):
        raise HTTPException(422, "WHU 需要已配准、尺寸一致的光学影像和 SAR 影像。")
    if MODEL_BY_ID[model_id]["task"] == 0:
        if analysis_mode not in {"preview", "detail"}:
            raise HTTPException(422, "不支持的分析方式。")
        if images[0].size != images[1].size:
            raise HTTPException(422, "两期影像尺寸必须一致，请先配准；系统不会自动配准。")
        if analysis_mode == "detail" and max(images[0].size) > 2048:
            raise HTTPException(422, "本机精细分析支持长边不超过 2048 像素，请先裁剪关注区域。")

    if not inference_lock.acquire(blocking=False):
        raise HTTPException(429, "CPU 正在处理另一项任务，请完成后重试。")
    t0 = time.perf_counter()
    task = MODEL_BY_ID[model_id]["task"]
    state.update(stage="准备影像", model=model_id)

    try:
        original_sizes = [list(img.size) for img in images]

        # ── PaddleRS 模型代理 ──────────────────────────────────
        if model_id.startswith("paddlers:"):
            paddlers_id = model_id[len("paddlers:"):]
            state["stage"] = f"连接 PaddleRS 微服务 → {paddlers_id}"
            if not _check_paddlers_svc():
                # 重置缓存，给用户机会重试
                _reset_paddlers_check()
                raise HTTPException(503, "PaddleRS 微服务未启动，请通过 start.sh 启动完整服务后重试。")
            state["stage"] = f"PaddleRS 推理中（{paddlers_id}）"
            # Resize images before sending (preserve higher detail for FactSeg up to 768px)
            resized = []
            for img in images:
                img = img.copy()
                if task != 0 or analysis_mode == "preview":
                    if paddlers_id == "factseg-isaid":
                        limit = 768
                    else:
                        limit = 768 if task in (0, 2) else 512
                    img.thumbnail((limit, limit), Image.Resampling.LANCZOS)
                resized.append(img)
            res = _call_paddlers(paddlers_id, resized)
            result_img = res["result_img"]
            duration = time.perf_counter() - t0
            return {
                "image":   image_payload(result_img),
                "summary": res["summary"],
                "rows":    res["rows"],
                "data": {
                    **res["data"],
                    "model": model_id,
                    "device": "CPU (PaddleRS)",
                    "inputFiles": filenames,
                    "originalSize": original_sizes,
                    "width": result_img.width,
                    "height": result_img.height,
                    "durationSeconds": duration,
                    "coordinateSystem": "analysis image pixels",
                    "backend": "PaddleRS (paddlers 1.0)",
                    "analysisMode": analysis_mode,
                    "registration": "user-supplied, not verified",
                },
            }

        # ── 变化检测 ──────────────────────────────────────────
        if task == 0:
            if images[0].size != images[1].size:
                raise HTTPException(422, "两期影像尺寸必须一致，请先配准。")
            img1, img2 = images[0], images[1]
            # Resize both to max 768px for memory
            max_side = 768
            w, h = img1.size
            if analysis_mode == "preview" and max(w, h) > max_side:
                scale = max_side / max(w, h)
                img1 = img1.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
                img2 = img2.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)

            if model_id == "changeformer":
                from models.inference import changeformer_predictor
                state["stage"] = "ChangeFormer V6 建筑变化推理中"
                probability = tiled_probability(img1, img2, changeformer_predictor(CF_WEIGHTS[model_id]))
                res = building_change_result(probability, img2, MODEL_BY_ID[model_id]["name"], "ChangeFormer V6")
                result_img, summary, rows, data = res["result_img"], res["summary"], res["rows"], res["data"]
            elif model_id == mambascd.MODEL_ID or model_id in dino_rs.CHANGE_MODELS:
                name = MODEL_BY_ID[model_id]["name"]
                state["stage"] = name + " 双时相推理中"
                if model_id in dino_rs.CHANGE_MODELS:
                    mask = dino_rs.predict(model_id, img1, img2)
                else:
                    mask, _, _ = mambascd.predict(img1, img2)
                regions = regions_from_mask(mask)
                fraction = float(mask.mean())
                overlay = np.asarray(img2).copy()
                overlay[mask] = overlay[mask] * 0.4 + np.array([255, 111, 99]) * 0.6
                result_img = Image.fromarray(overlay)
                summary = name + "监测完成"
                rows = [["变化图斑", str(len(regions))], ["变化像素占比", f"{fraction:.2%}"]]
                data = dict(changedPixelFraction=fraction, regions=regions, regionCount=len(regions),
                            mask_image=image_payload(Image.fromarray(mask.astype(np.uint8)*255)))
            else:
                # CVA baseline
                state["stage"] = "CVA 光谱差异计算"
                a = np.asarray(img1, dtype=np.float32)
                b = np.asarray(img2, dtype=np.float32)
                diff = np.sqrt(np.mean((a - b) ** 2, axis=2))
                thr = otsu_threshold(diff) if model_id == "cva-otsu" else 35
                mask = diff > thr
                regions = regions_from_mask(mask)

                mask_pil = Image.fromarray((mask.astype(np.uint8) * 255)).resize(img2.size, Image.Resampling.NEAREST)
                overlay = a.copy()
                overlay[mask] = overlay[mask] * 0.4 + np.array([255, 111, 99]) * 0.6
                result_img = Image.fromarray(overlay.astype(np.uint8))
                fraction = float(mask.mean())
                rows = [
                    ["变化区域数量", f"{len(regions)} 个"],
                    ["差异像素占比", f"{fraction:.2%}"],
                    ["差异阈值",     str(thr)],
                ]
                summary = "CVA 光谱差异分析完成"
                data = {
                    "changedPixelFraction": fraction,
                    "threshold": thr,
                    "regions": regions,
                    "regionCount": len(regions),
                    "mask_image": image_payload(mask_pil),
                    "caveat": "CVA 是光谱统计基线，光照、潮位、季节和配准误差也会产生差异，结果需人工复核。",
                }

        # ── 语义分割 ──────────────────────────────────────────
        elif model_id in (segearth.MODEL_ID, dino_rs.SEG, dino_rs.WHU):
            from models.inference import render_seg_overlay
            img = images[0].copy()
            img.thumbnail((768, 768), Image.Resampling.LANCZOS)
            if model_id == dino_rs.WHU:
                state["stage"] = "MM-DINO · WHU 光学与 SAR 联合分割中"
                sar = images[1].convert("L").resize(img.size, Image.Resampling.LANCZOS)
                labels, classes = dino_rs.predict(model_id, img, sar), dino_rs.WHU_CLASSES
            else:
                segmenter = dino_rs if model_id == dino_rs.SEG else segearth
                labels, classes = segmenter.segment(img, lambda stage: state.update(stage=stage))
            counts = np.bincount(labels.ravel(), minlength=len(classes))
            info = [dict(id=c["id"], label=c["key"], label_zh=c["name"], color=c["color"],
                         pixels=int(n), fraction=int(n) / labels.size) for c, n in zip(classes, counts)]
            result_img = render_seg_overlay(img, labels, info)
            rows = [[c["label_zh"], f"{c['fraction']:.1%}"] for c in info if c["pixels"]]
            summary = MODEL_BY_ID[model_id]["name"] + "分类完成"
            data = {"classes": info, "mask_image": image_payload(Image.fromarray(labels)),
                    "caveat": "CPU 适配版，岸线阴影和分块边界请对照原图复核。"}

        elif task == 1:
            img = images[0].copy()
            limit = MODEL_BY_ID[model_id].get("maxAnalysisSide", 768)
            img.thumbnail((limit, limit), Image.Resampling.LANCZOS)
            hf_id = HF_IDS[model_id]

            if model_id == "segformer-loveda":
                # Use our custom inference path for LoveDA (better colour rendering)
                state["stage"] = f"载入分割模型：{hf_id}"
                from models.inference import run_segmentation, render_seg_overlay
                state["stage"] = "SegFormer-B2 LoveDA 分块推理中"
                label_map, class_info = run_segmentation(img, hf_id)
                result_img = render_seg_overlay(img, label_map, class_info)
                rows = [[ci["label_zh"], f"{ci['fraction']:.1%}"] for ci in class_info]
                summary = f"LoveDA 地物分类完成 · {len(class_info)} 类"
                data = {
                    "classes": class_info,
                    "mask_image": image_payload(Image.fromarray(label_map.astype(np.uint8))),
                    "dataset": "LoveDA（城乡遥感地物，7类）",
                    "caveat": "SegFormer-B2 在 LoveDA 数据集上微调，适用城乡混合场景；港区、机场等特殊地物可能归入背景或建筑类。",
                }

            else:
                # Generic HF pipeline path
                if loaded_model_id != hf_id:
                    loaded_pipeline = None
                    loaded_model_id = None
                    state["stage"] = f"下载并加载模型：{hf_id}"
                    loaded_pipeline = pipeline("image-segmentation", model=hf_id, device=-1)
                    loaded_model_id = hf_id
                state["stage"] = "CPU 推理中"
                with torch.inference_mode():
                    preds = loaded_pipeline(img)
                overlay = np.asarray(img, dtype=np.float32).copy()
                rows, classes = [], []
                labels = np.full((img.height, img.width), 255, dtype=np.uint8)
                for i, pred in enumerate(preds):
                    msk = np.asarray(pred["mask"].resize(img.size, Image.Resampling.NEAREST)) > 0
                    color = GENERIC_PALETTE[i % len(GENERIC_PALETTE)]
                    overlay[msk] = overlay[msk] * 0.4 + np.array(color) * 0.6
                    lbl = pred["label"]
                    rows.append([LABEL_ZH.get(lbl, lbl), f"{msk.mean():.1%}"])
                    labels[msk] = i
                    classes.append({"id": i, "label": lbl, "label_zh": LABEL_ZH.get(lbl, lbl),
                                    "pixels": int(msk.sum()), "fraction": float(msk.mean()), "color": color})
                result_img = Image.fromarray(overlay.astype(np.uint8))
                summary = f"语义分割完成 · {len(classes)} 类"
                data = {
                    "classes": classes,
                    "mask_image": image_payload(Image.fromarray(labels)),
                    "caveat": "通用 ADE20K 模型使用非遥感场景类别，分类精度仅供参考。",
                }

        # ── 目标检测 ──────────────────────────────────────────
        elif task == 2:
            img = images[0]
            img.thumbnail((512, 512), Image.Resampling.LANCZOS)
            hf_id = HF_IDS[model_id]
            if loaded_model_id != hf_id:
                loaded_pipeline = None
                loaded_model_id = None
                state["stage"] = f"下载并加载模型：{hf_id}"
                loaded_pipeline = pipeline("object-detection", model=hf_id, device=-1,
                                           model_kwargs={"use_pretrained_backbone": False})
                loaded_model_id = hf_id
            state["stage"] = "DETR 推理中"
            with torch.inference_mode():
                preds = loaded_pipeline(img, threshold=0.5)
            draw = ImageDraw.Draw(img)
            for p in preds:
                b = p["box"]
                draw.rectangle([b["xmin"], b["ymin"], b["xmax"], b["ymax"]],
                               outline=(255, 222, 125), width=2)
                draw.text((b["xmin"], max(0, b["ymin"] - 12)),
                          f'{p["label"]} {p["score"]:.0%}', fill=(255, 222, 125))
            rows = [[LABEL_ZH.get(p["label"], p["label"]), f'{p["score"]:.1%}'] for p in preds]
            result_img = img
            summary = f"检测到 {len(preds)} 个目标（阈值 50%）"
            data = {
                "detections": preds,
                "caveat": "DETR 使用 COCO 通用目标类别，遥感小目标可能漏检；坐标对应分析图像像素。",
            }

        # ── 场景识别 ──────────────────────────────────────────
        else:
            img = images[0]
            img.thumbnail((512, 512), Image.Resampling.LANCZOS)
            hf_id = HF_IDS[model_id]
            if loaded_model_id != hf_id:
                loaded_pipeline = None
                loaded_model_id = None
                state["stage"] = f"下载并加载模型：{hf_id}"
                loaded_pipeline = pipeline("zero-shot-image-classification", model=hf_id, device=-1)
                loaded_model_id = hf_id
            state["stage"] = "CLIP 推理中"
            with torch.inference_mode():
                preds = loaded_pipeline(img, candidate_labels=SCENE_LABELS,
                                        hypothesis_template="a satellite image of {}")
            rows = [[SCENE_ZH.get(p["label"], p["label"]), f'{p["score"]:.1%}'] for p in preds]
            result_img = img
            summary = "最匹配的场景 · " + rows[0][0]
            data = {
                "ranking": preds,
                "caveat": "得分是候选标签内的相对匹配度，尚未在本地遥感数据上校准。",
            }

        duration = time.perf_counter() - t0
        return {
            "image":   image_payload(result_img),
            "summary": summary,
            "rows":    rows,
            "data": {
                **data,
                "model": model_id,
                "device": "CPU",
                "inputFiles": filenames,
                "originalSize": original_sizes,
                "width": result_img.width,
                "height": result_img.height,
                "durationSeconds": duration,
                "coordinateSystem": "analysis image pixels",
                "analysisMode": analysis_mode,
                "registration": "user-supplied, not verified",
            },
        }

    finally:
        state["stage"] = "空闲"
        inference_lock.release()


# ------------------------------------------------------------------
# API endpoints
# ------------------------------------------------------------------

def _hf_cached(repo_id: str) -> bool:
    hub_dir = Path(os.environ.get("HF_HUB_CACHE", Path.home() / ".cache/huggingface/hub"))
    repo_dir = hub_dir / ("models--" + repo_id.replace("/", "--"))
    snapshots = repo_dir / "snapshots"
    try:
        return snapshots.is_dir() and any(snapshots.iterdir())
    except OSError:
        return False


def _model_availability(model: dict, paddlers_online: bool) -> dict:
    model_id = model["id"]
    reason = change_status(model_id)
    local_cached = not reason if model_id in (*dino_rs.FILES, segearth.MODEL_ID) else True
    if not reason and model["backend"] == "paddlers" and not paddlers_online:
        reason = "PaddleRS 微服务未连接（请通过 ./start.sh 启动完整服务）。"
    elif model["backend"] == "hf" and model_id in HF_IDS:
        local_cached = _hf_cached(HF_IDS[model_id])
    item = dict(model)
    item["available"] = not reason
    item["localCached"] = local_cached
    if reason:
        item["unavailableReason"] = reason
    return item


@app.get("/api/models")
def api_models():
    paddlers_online = _check_paddlers_svc()
    catalog = [_model_availability(model, paddlers_online) for model in MODELS]
    return {"device": "CPU", "models": catalog, "maxFileMB": 20, "maxAnalysisSide": 768, "paddlersOnline": paddlers_online}


@app.get("/api/status")
def api_status():
    return state.copy()


@app.post("/api/infer")
async def api_infer(model: str = Form(...), files: list[UploadFile] = File(...), analysis_mode: str = Form("preview")):
    if model not in MODEL_BY_ID:
        raise HTTPException(400, "不支持的模型，请从模型列表选择。")
    expected = 2 if MODEL_BY_ID[model]["task"] == 0 or model == dino_rs.WHU else 1
    if len(files) != expected:
        raise HTTPException(422, f"此模型需要 {expected} 张影像。")

    images, filenames = [], []
    for f in files:
        content = await f.read(20 * 1024 * 1024 + 1)
        await f.close()
        if len(content) > 20 * 1024 * 1024:
            raise HTTPException(413, "每张影像不得超过 20 MB。")
        try:
            with Image.open(io.BytesIO(content)) as src:
                if src.format not in {"JPEG", "PNG", "WEBP"}:
                    raise HTTPException(422, "仅支持 JPG、PNG、WebP。")
                images.append(src.convert("RGB"))
        except (UnidentifiedImageError, OSError, Image.DecompressionBombError):
            raise HTTPException(422, "图片无效或尺寸过大，请裁剪后上传。")
        filenames.append(f.filename or "image")

    try:
        return await run_in_threadpool(infer, model, images, filenames, analysis_mode)
    except HTTPException:
        raise
    except Exception as exc:
        import logging
        logging.exception("Inference failed")
        raise HTTPException(503, f"模型推理失败：{exc}") from exc


# ------------------------------------------------------------------
# Static files
# ------------------------------------------------------------------
def _call_paddlers_checked(paddlers_model_id: str, images: list) -> dict:
    if not _check_paddlers_svc():
        _reset_paddlers_check()
        raise HTTPException(503, "PaddleRS 微服务未启动，请通过 start.sh 启动完整服务后重试。")
    return _call_paddlers(paddlers_model_id, images)


app.include_router(advanced_router(
    inference_lock,
    {key: HF_IDS[key] for key in ("segformer-loveda", "segformer-rs")},
    inference_state=state,
    changeformer_weight=CF_WEIGHTS["changeformer"],
    seg_change_ids={"segformer-ade": HF_IDS["segformer-ade"]},
    paddlers_caller=_call_paddlers_checked,
))
app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="frontend")
