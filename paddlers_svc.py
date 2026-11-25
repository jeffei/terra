"""
PaddleRS 推理微服务 (paddlers_svc.py)
运行在独立虚拟环境 (paddlers_env/) 中，监听 127.0.0.1:8755
主 server.py 通过 HTTP POST /paddlers/infer 调度此服务

特点：
  - 基于 PaddlePaddle 2.6.2 (CPU)，同时支持动态图权重 (.pdparams) 与 Paddle Inference 静态图模型 (.pdmodel/.pdiparams)
  - 彻底规避旧版 paddlers 与 paddle.fluid 的兼容性问题
  - 覆盖 4 大核心遥感解译任务：
      bit-levircd       : PaddleRS BIT · LEVIR-CD 建筑变化检测 ★
      factseg-isaid     : PaddleRS FactSeg · iSAID 16类遥感地物目标分割 ★
      deeplabv3p-rsseg  : PaddleRS DeepLabV3+ · RSSEG 地物云雪水体分割 ★ (GeoView 静态图)
      ppyolo-rsod       : PaddleRS PP-YOLO · RSOD 遥感目标检测 ★ (GeoView 静态图)
      resnet50-ucmerced : PaddleRS ResNet50-vd · UC Merced 21类场景分类 ★ (GeoView 静态图)
"""
import os

# 限制底层 OpenMP/BLAS/Paddle 动态图线程数，避免本机 CPU 演示占满全部核心
for _env_key in ("OMP_NUM_THREADS", "MKL_NUM_THREADS", "OPENBLAS_NUM_THREADS", "VECLIB_MAXIMUM_THREADS", "CPU_NUM"):
    os.environ.setdefault(_env_key, "4")
os.environ.setdefault("GLOG_minloglevel", "3")

import base64
import io
import logging
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

import numpy as np
from change_detection import building_change_result, tiled_probability
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from PIL import Image, ImageDraw
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("paddlers_svc")

# ---------------------------------------------------------------------------
# PaddlePaddle loading
# ---------------------------------------------------------------------------
os.environ["GLOG_minloglevel"] = "3"

try:
    import paddle
    import paddle.inference as paddle_infer
    paddle.set_device("cpu")
    HAS_PADDLE = True
    logger.info("PaddlePaddle %s initialized on CPU", paddle.__version__)
except ImportError:
    HAS_PADDLE = False
    paddle_infer = None
    logger.error("PaddlePaddle not installed in this environment")

# ---------------------------------------------------------------------------
# Model Registry & Constants
# ---------------------------------------------------------------------------
BASE_DIR = Path(__file__).parent
WEIGHTS_DIR = BASE_DIR / "weights" / "paddlers"
STATIC_DIR = BASE_DIR / "weights" / "paddlers_static"
WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
STATIC_DIR.mkdir(parents=True, exist_ok=True)

MODELS = [
    {
        "id": "bit-levircd",
        "task": "cd",
        "engine": "dynamic",
        "name": "PaddleRS BIT · LEVIR-CD 建筑变化检测 ★",
        "model_name": "BIT",
        "dataset": "LEVIR-CD",
        "weights_file": "bit_levircd.pdparams",
        "url": "https://paddlers.bj.bcebos.com/pretrained/cd/levircd/weights/bit_levircd.pdparams",
        "num_classes": 2,
        "desc": "Bitemporal Image Transformer，LEVIR-CD mIoU ≈ 83.5%，高精度感知建筑新增与拆除",
    },
    {
        "id": "changeformer-levircd", "task": "cd", "engine": "dynamic",
        "name": "PaddleRS ChangeFormer V6 · LEVIR-CD", "model_name": "ChangeFormer",
        "dataset": "LEVIR-CD", "weights_file": "changeformer_v6_levir.pdparams", "num_classes": 2,
    },
    {
        "id": "factseg-isaid",
        "task": "seg",
        "engine": "dynamic",
        "name": "PaddleRS FactSeg · iSAID 16类遥感地物 ★",
        "model_name": "FactSeg",
        "dataset": "iSAID",
        "weights_file": "factseg_isaid.pdparams",
        "url": "https://paddlers.bj.bcebos.com/pretrained/seg/isaid/weights/factseg_isaid.pdparams",
        "num_classes": 16,
        "desc": "前背景解耦网络，iSAID 16类高分辨率遥感目标：飞机/船舶/桥梁/储罐/港口/车辆等",
    },
    {
        "id": "deeplabv3p-rsseg",
        "task": "seg",
        "engine": "static",
        "name": "PaddleRS DeepLabV3+ · RSSEG 5类遥感地物 ★",
        "model_name": "DeepLabV3P",
        "dataset": "RSSEG",
        "static_dir": "deeplabv3p_rsseg_rgb_static",
        "num_classes": 5,
        "desc": "PaddleRS DeepLabV3+ 静态推理模型，支持云层/阴影/冰雪/水体/陆地 5 类地物语义分割",
    },
    {
        "id": "ppyolo-rsod",
        "task": "det",
        "engine": "static",
        "name": "PaddleRS PP-YOLO · RSOD 遥感目标检测 ★",
        "model_name": "PPYOLO",
        "dataset": "RSOD",
        "static_dir": "ppyolo_rsod_static",
        "num_classes": 4,
        "desc": "PaddleRS PP-YOLO (ResNet50-vd-DCN)，面向高分遥感精准定位飞机、油罐、立交桥、操场 4 类目标",
    },
    {
        "id": "resnet50-ucmerced",
        "task": "cls",
        "engine": "static",
        "name": "PaddleRS ResNet50-vd · UC Merced 21类场景分类 ★",
        "model_name": "ResNet50_vd",
        "dataset": "UC Merced Land Use",
        "static_dir": "resnet50_vd_ucmerced_static",
        "num_classes": 21,
        "desc": "PaddleRS ResNet50-vd 静态推理模型，在经典 UC Merced 21 类遥感场景数据集上训练",
    },
]
MODEL_BY_ID = {m["id"]: m for m in MODELS}

# iSAID 16-class mapping
ISAID_LABELS = [
    ("background", "背景"),
    ("ship", "船舶"),
    ("storage_tank", "储罐"),
    ("baseball_diamond", "棒球场"),
    ("tennis_court", "网球场"),
    ("basketball_court", "篮球场"),
    ("ground_track_field", "田径场"),
    ("bridge", "桥梁"),
    ("large_vehicle", "大型车辆"),
    ("small_vehicle", "小型车辆"),
    ("helicopter", "直升机"),
    ("swimming_pool", "游泳池"),
    ("roundabout", "环形路"),
    ("soccer_ball_field", "足球场"),
    ("plane", "飞机"),
    ("harbor", "港口"),
]

ISAID_PALETTE = {
    0:  (0,   0,   0),
    1:  (30,  144, 255),
    2:  (255, 140, 0),
    3:  (46,  139, 87),
    4:  (50,  205, 50),
    5:  (255, 215, 0),
    6:  (178, 34,  34),
    7:  (147, 112, 219),
    8:  (220, 20,  60),
    9:  (255, 99,  71),
    10: (255, 0,   255),
    11: (0,   255, 255),
    12: (218, 112, 214),
    13: (0,   255, 127),
    14: (255, 69,  0),
    15: (70,  130, 180),
}

# RSSEG 5-class mapping (DeepLabV3+)
RSSEG_LABELS = [
    ("cloud", "云层"),
    ("shadow", "阴影"),
    ("snow", "冰雪"),
    ("water", "水体"),
    ("land", "陆地"),
]
RSSEG_PALETTE = {
    0: (238, 245, 255),  # 云层
    1: (92,  106, 124),  # 阴影
    2: (146, 232, 250),  # 冰雪
    3: (48,  148, 240),  # 水体
    4: (116, 198, 124),  # 陆地
}

# RSOD 4-class mapping (PP-YOLO)
RSOD_LABELS = [
    ("aircraft", "飞机"),
    ("oiltank", "油罐"),
    ("overpass", "立交桥"),
    ("playground", "操场"),
]
RSOD_PALETTE = {
    0: (255, 107, 74),   # 飞机 - 亮橙红
    1: (255, 198, 66),   # 油罐 - 琥珀金
    2: (91,  225, 233),  # 立交桥 - 青蓝
    3: (110, 231, 152),  # 操场 - 翡翠绿
}

# UC Merced 21-class mapping (ResNet50_vd)
UCMERCED_LABELS = [
    ("agricultural", "农田"),
    ("airplane", "机场 / 飞机"),
    ("baseballdiamond", "棒球场"),
    ("beach", "海滩"),
    ("buildings", "建筑群"),
    ("chaparral", "灌木林地"),
    ("denseresidential", "密集住宅区"),
    ("forest", "森林"),
    ("freeway", "高速公路"),
    ("golfcourse", "高尔夫球场"),
    ("harbor", "港口码头"),
    ("intersection", "道路交叉口"),
    ("mediumresidential", "中密度住宅区"),
    ("mobilehomepark", "移动房屋区"),
    ("overpass", "立交桥"),
    ("parkinglot", "停车场"),
    ("river", "河流"),
    ("runway", "机场跑道"),
    ("sparseresidential", "稀疏住宅区"),
    ("storagetanks", "储油罐区"),
    ("tenniscourt", "网球场"),
]

# ---------------------------------------------------------------------------
# Model Cache & Loader
# ---------------------------------------------------------------------------
_model_cache: Dict[str, Any] = {}
_cache_lock = threading.Lock()


def _ensure_weights(cfg: dict) -> Path:
    local_path = WEIGHTS_DIR / cfg["weights_file"]
    if local_path.exists() and local_path.stat().st_size > 1000000:
        return local_path
    if not cfg.get("url"):
        raise HTTPException(503, "缺少转换后的 ChangeFormer 任务权重，请参见 CHANGE_MONITORING.md。")
    logger.info("Downloading weights for %s from %s ...", cfg["id"], cfg["url"])
    import urllib.request
    urllib.request.urlretrieve(cfg["url"], str(local_path))
    logger.info("Downloaded %s (%d bytes)", cfg["weights_file"], local_path.stat().st_size)
    return local_path


def _get_model(model_id: str):
    with _cache_lock:
        if model_id in _model_cache:
            return _model_cache[model_id]

        if not HAS_PADDLE:
            raise RuntimeError("PaddlePaddle 未安装")

        cfg = MODEL_BY_ID[model_id]
        if cfg.get("engine") == "static":
            model_dir = STATIC_DIR / cfg["static_dir"]
            pdmodel = model_dir / "model.pdmodel"
            pdiparams = model_dir / "model.pdiparams"
            if not pdmodel.exists() or not pdiparams.exists():
                raise RuntimeError(f"静态图模型文件缺失：{model_dir}")
            logger.info("Loading Paddle Inference static model %s from %s ...", model_id, model_dir)
            icfg = paddle_infer.Config(str(pdmodel), str(pdiparams))
            icfg.disable_gpu()
            icfg.set_cpu_math_library_num_threads(4)
            icfg.disable_glog_info()
            predictor = paddle_infer.create_predictor(icfg)
            _model_cache[model_id] = predictor
            logger.info("Successfully loaded static predictor %s", model_id)
            return predictor

        weights_path = _ensure_weights(cfg)
        logger.info("Instantiating dynamic model %s ...", model_id)
        if cfg["model_name"] == "BIT":
            from paddlers_models.cd.bit import BIT
            model = BIT(in_channels=3, num_classes=cfg["num_classes"])
        elif cfg["model_name"] == "ChangeFormer":
            from paddlers_models.cd.changeformer import ChangeFormer
            model = ChangeFormer(3, 2)
        elif cfg["model_name"] == "FactSeg":
            from paddlers_models.seg.factseg import FactSeg
            model = FactSeg(num_classes=cfg["num_classes"])
        else:
            raise ValueError(f"Unknown model_name {cfg['model_name']}")

        state = paddle.load(str(weights_path))
        if cfg["task"] == "cd":
            expected = model.state_dict()
            if set(state) != set(expected) or any(tuple(state[k].shape) != tuple(v.shape) for k, v in expected.items()):
                raise RuntimeError("变化检测权重与网络结构不匹配，停止推理。")
        model.set_state_dict(state)
        model.eval()
        _model_cache[model_id] = model
        logger.info("Successfully loaded %s into cache", model_id)
        return model


# ---------------------------------------------------------------------------
# Preprocessing & Overlays
# ---------------------------------------------------------------------------
BGR_MEAN = np.array([0.406, 0.456, 0.485], dtype=np.float32)
BGR_STD = np.array([0.225, 0.224, 0.229], dtype=np.float32)
RGB_IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
RGB_IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def _pil_to_bgr_tensor(img: Image.Image, target_size=(256, 256)):
    """Convert PIL RGB image to Paddle BGR normalized tensor."""
    resized = img.convert("RGB").resize(target_size, Image.Resampling.LANCZOS)
    arr = np.array(resized, dtype=np.float32)[:, :, ::-1] / 255.0  # RGB -> BGR
    arr = (arr - BGR_MEAN) / BGR_STD
    tensor = paddle.to_tensor(arr.transpose(2, 0, 1)[None, ...])
    return tensor, resized


def _b64_to_pil(b64_str: str) -> Image.Image:
    data = base64.b64decode(b64_str)
    return Image.open(io.BytesIO(data)).convert("RGB")


def _pil_to_b64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


# ---------------------------------------------------------------------------
# Task Inference Implementations
# ---------------------------------------------------------------------------
def _infer_cd(model, img1: Image.Image, img2: Image.Image, model_id: str) -> dict:
    if img1.size != img2.size:
        raise HTTPException(422, "两期影像尺寸必须一致，请先配准。")

    def predict(first, second):
        tensors = []
        for image in (first, second):
            if model_id == "changeformer-levircd":
                values = image.astype(np.float32) / 127.5 - 1
            else:
                values = image.astype(np.float32)[:, :, ::-1] / 255.0
                values = (values - BGR_MEAN) / BGR_STD
            tensors.append(paddle.to_tensor(values.transpose(2, 0, 1)[None, ...]))
        with paddle.no_grad():
            out = model(*tensors)[0]
            return paddle.nn.functional.softmax(out, axis=1)[0, 1].numpy()

    prob = tiled_probability(img1, img2, predict)
    architecture = "ChangeFormer V6" if model_id == "changeformer-levircd" else "Bitemporal Image Transformer (Siamese ResNet18 + Cross Attention)"
    return building_change_result(prob, img2, MODEL_BY_ID[model_id]["name"], architecture)



def _infer_seg_factseg(model, img: Image.Image, model_id: str) -> dict:
    # 保持高分原图细节：仅在超过 768px 时等比缩略，按 32 像素对齐边缘填充后推理并裁回原尺寸
    rgb = img.convert("RGB")
    orig_w, orig_h = rgb.size
    arr = np.array(rgb, dtype=np.float32)[:, :, ::-1] / 255.0  # RGB -> BGR
    arr = (arr - BGR_MEAN) / BGR_STD

    min_side = 256
    pad_h = max(min_side, ((orig_h + 31) // 32) * 32) - orig_h
    pad_w = max(min_side, ((orig_w + 31) // 32) * 32) - orig_w
    padded = np.pad(arr, ((0, pad_h), (0, pad_w), (0, 0)), mode="edge")
    t = paddle.to_tensor(padded.transpose(2, 0, 1)[None, ...])

    with paddle.no_grad():
        out = model(t)[0]
        preds = paddle.argmax(out, axis=1)[0].numpy()[:orig_h, :orig_w]

    H, W = preds.shape
    total_px = H * W
    unique, counts = np.unique(preds, return_counts=True)

    class_info = []
    for cls_id, cnt in zip(unique.tolist(), counts.tolist()):
        en_label, zh_label = ISAID_LABELS[cls_id]
        color = list(ISAID_PALETTE.get(cls_id, (128, 128, 128)))
        class_info.append({
            "id": cls_id,
            "label": en_label,
            "label_zh": zh_label,
            "pixels": int(cnt),
            "fraction": float(cnt / total_px),
            "color": color,
        })
    class_info.sort(key=lambda x: -x["pixels"])

    base_np = np.array(rgb, dtype=np.float32)
    overlay = base_np.copy()
    for ci in class_info:
        if ci["id"] == 0:
            continue
        mask = preds == ci["id"]
        c_rgb = np.array(ci["color"], dtype=np.float32)
        overlay[mask] = base_np[mask] * 0.35 + c_rgb * 0.65

    res_img = Image.fromarray(overlay.clip(0, 255).astype(np.uint8))

    fg_classes = [c for c in class_info if c["id"] != 0]
    fg_fraction = sum(c["fraction"] for c in fg_classes)

    summary = f"PaddleRS FactSeg · iSAID 16类地物分割 · 检出 {len(fg_classes)} 类显著目标 ({fg_fraction:.1%})"
    rows = [
        ["显著目标总占比", f"{fg_fraction:.2%}"],
        ["检出地物类数", f"{len(fg_classes)} / 15 类"],
        ["主导地物类别", fg_classes[0]["label_zh"] if fg_classes else "无显著前景目标"],
        ["基准数据集", "iSAID (DOTA高分辨率遥感细粒度实例语义)"],
        ["网络架构", "FactSeg (Foreground Activation & Contextual Refinement)"],
    ]
    for c in fg_classes[:5]:
        rows.append([f"地物: {c['label_zh']} ({c['label']})", f"{c['fraction']:.2%} ({c['pixels']} px)"])

    data = {
        "classes": class_info,
        "foregroundFraction": fg_fraction,
        "label_map_b64": _pil_to_b64(Image.fromarray(preds.astype(np.uint8))),
        "dataset": "iSAID",
        "caveat": "FactSeg 针对 iSAID 细粒度遥感地物目标优化，对弱小目标（船舶/车辆/飞机/储罐等）具备突出敏感性。",
    }
    return {"result_img": res_img, "summary": summary, "rows": rows, "data": data}


def _infer_seg_rsseg(predictor, img: Image.Image) -> dict:
    target = (512, 512)
    resized = img.convert("RGB").resize(target, Image.Resampling.BILINEAR)
    arr = ((np.array(resized, dtype=np.float32) / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)[None, ...]
    predictor.get_input_handle("image").copy_from_cpu(np.ascontiguousarray(arr))
    predictor.run()
    out_names = predictor.get_output_names()
    preds = predictor.get_output_handle(out_names[0]).copy_to_cpu()[0]  # (512, 512)

    H, W = preds.shape
    total_px = H * W
    unique, counts = np.unique(preds, return_counts=True)

    class_info = []
    for cls_id, cnt in zip(unique.tolist(), counts.tolist()):
        if cls_id < 0 or cls_id >= len(RSSEG_LABELS):
            continue
        en_label, zh_label = RSSEG_LABELS[cls_id]
        color = list(RSSEG_PALETTE.get(cls_id, (128, 128, 128)))
        class_info.append({
            "id": cls_id,
            "label": en_label,
            "label_zh": zh_label,
            "pixels": int(cnt),
            "fraction": float(cnt / total_px),
            "color": color,
        })
    class_info.sort(key=lambda x: -x["pixels"])

    base_np = np.array(resized, dtype=np.float32)
    overlay = base_np.copy()
    for ci in class_info:
        mask = preds == ci["id"]
        c_rgb = np.array(ci["color"], dtype=np.float32)
        overlay[mask] = base_np[mask] * 0.42 + c_rgb * 0.58

    res_img = Image.fromarray(overlay.clip(0, 255).astype(np.uint8)).resize(img.size, Image.Resampling.BILINEAR)
    top_cls = class_info[0]["label_zh"] if class_info else "无"
    summary = f"PaddleRS DeepLabV3+ · RSSEG 地物分割完成 · 识别 {len(class_info)} 类（主导：{top_cls}）"
    rows = [
        [f"{c['label_zh']} ({c['label']})", f"{c['fraction']:.2%}"] for c in class_info
    ]
    rows.extend([
        ["基准数据集", "RSSEG (Landsat 8 云/阴影/冰雪/水体/陆地)"],
        ["推理引擎", "Paddle Inference 静态图 (DeepLabV3+)"],
    ])
    data = {
        "classes": class_info,
        "label_map_b64": _pil_to_b64(Image.fromarray(preds.astype(np.uint8))),
        "dataset": "RSSEG (5类遥感地物)",
        "caveat": "DeepLabV3+ 在 Landsat 8 RSSEG 数据集上训练，适合中大尺度云雪检测与水陆划分；城建细粒度目标请切换 FactSeg 或 LoveDA。",
    }
    return {"result_img": res_img, "summary": summary, "rows": rows, "data": data}


def _infer_det_ppyolo(predictor, img: Image.Image, score_threshold: float = 0.2) -> dict:
    orig_w, orig_h = img.size
    resized = img.convert("RGB").resize((608, 608), Image.Resampling.BICUBIC)
    arr = ((np.array(resized, dtype=np.float32) / 255.0 - RGB_IMAGENET_MEAN) / RGB_IMAGENET_STD)
    arr = arr.transpose(2, 0, 1)[None, ...]

    im_shape = np.array([[608.0, 608.0]], dtype=np.float32)
    scale_factor = np.array([[608.0 / orig_h, 608.0 / orig_w]], dtype=np.float32)

    predictor.get_input_handle("im_shape").copy_from_cpu(im_shape)
    predictor.get_input_handle("image").copy_from_cpu(np.ascontiguousarray(arr))
    predictor.get_input_handle("scale_factor").copy_from_cpu(scale_factor)
    predictor.run()

    out_names = predictor.get_output_names()
    bboxes = predictor.get_output_handle(out_names[0]).copy_to_cpu()  # (N, 6): [cls_id, score, xmin, ymin, xmax, ymax]

    detections = []
    counts_by_label: Dict[str, int] = {}
    for row in bboxes:
        cls_id = int(row[0])
        score = float(row[1])
        if score < score_threshold or cls_id < 0 or cls_id >= len(RSOD_LABELS):
            continue
        xmin = max(0.0, min(float(orig_w), float(row[2])))
        ymin = max(0.0, min(float(orig_h), float(row[3])))
        xmax = max(0.0, min(float(orig_w), float(row[4])))
        ymax = max(0.0, min(float(orig_h), float(row[5])))
        if xmax - xmin < 2 or ymax - ymin < 2:
            continue
        en_label, zh_label = RSOD_LABELS[cls_id]
        color = list(RSOD_PALETTE.get(cls_id, (255, 222, 125)))
        detections.append({
            "id": len(detections) + 1,
            "class_id": cls_id,
            "label": en_label,
            "label_zh": zh_label,
            "score": score,
            "color": color,
            "box": {
                "xmin": round(xmin, 1),
                "ymin": round(ymin, 1),
                "xmax": round(xmax, 1),
                "ymax": round(ymax, 1),
            },
        })
        counts_by_label[zh_label] = counts_by_label.get(zh_label, 0) + 1

    detections.sort(key=lambda x: -x["score"])
    for idx, d in enumerate(detections, 1):
        d["id"] = idx

    vis = img.convert("RGB").copy()
    draw = ImageDraw.Draw(vis)
    line_w = max(2, min(4, int(max(orig_w, orig_h) / 260)))
    for d in detections:
        b = d["box"]
        c = tuple(d["color"])
        draw.rectangle([b["xmin"], b["ymin"], b["xmax"], b["ymax"]], outline=c, width=line_w)
        tag = f"#{d['id']} {d['label']} {d['score']:.0%}"
        tw = len(tag) * 6 + 8
        th = 14
        ty0 = max(0, b["ymin"] - th)
        draw.rectangle([b["xmin"], ty0, min(orig_w, b["xmin"] + tw), ty0 + th], fill=(10, 20, 30))
        draw.rectangle([b["xmin"], ty0, min(orig_w, b["xmin"] + tw), ty0 + th], outline=c, width=1)
        draw.text((b["xmin"] + 4, ty0 + 2), tag, fill=c)

    if detections:
        cat_desc = " · ".join(f"{k} × {v}" for k, v in counts_by_label.items())
        summary = f"PaddleRS PP-YOLO · 检出 {len(detections)} 个遥感目标（{cat_desc}）"
    else:
        summary = f"PaddleRS PP-YOLO · 未检出置信度 ≥ {int(score_threshold * 100)}% 的 RSOD 目标"

    rows = [
        [f"#{d['id']} {d['label_zh']} ({d['label']})", f"{d['score']:.1%}  [{int(d['box']['xmin'])}, {int(d['box']['ymin'])}, {int(d['box']['xmax'])}, {int(d['box']['ymax'])}]"]
        for d in detections[:15]
    ]
    if not rows:
        rows = [["检测结果", "无符合阈值目标（RSOD 仅覆盖飞机/油罐/立交桥/操场 4 类）"]]
    rows.append(["基准数据集", "RSOD (遥感 4 类目标检测：飞机/油罐/立交桥/操场)"])
    rows.append(["推理引擎", "Paddle Inference 静态图 (PP-YOLO ResNet50-vd-DCN)"])

    data = {
        "detections": detections,
        "counts": counts_by_label,
        "threshold": score_threshold,
        "dataset": "RSOD",
        "caveat": "PP-YOLO 在 RSOD 4 类遥感目标（飞机、油罐、立交桥、操场）上训练，阈值 20%；其他地物目标不在该权重检测范围内。",
    }
    return {"result_img": vis, "summary": summary, "rows": rows, "data": data}


def _infer_cls_ucmerced(predictor, img: Image.Image) -> dict:
    resized = img.convert("RGB").resize((256, 256), Image.Resampling.BILINEAR)
    arr = ((np.array(resized, dtype=np.float32) / 255.0 - 0.5) / 0.5).transpose(2, 0, 1)[None, ...]
    predictor.get_input_handle("image").copy_from_cpu(np.ascontiguousarray(arr))
    predictor.run()
    out_names = predictor.get_output_names()
    logits = predictor.get_output_handle(out_names[0]).copy_to_cpu()[0]  # (21,)

    # Softmax (safe numerically)
    shifted = logits - np.max(logits)
    exp_v = np.exp(shifted)
    probs = exp_v / np.sum(exp_v)

    ranking = []
    for idx, prob in enumerate(probs.tolist()):
        en_label, zh_label = UCMERCED_LABELS[idx]
        ranking.append({
            "class_id": idx,
            "label": en_label,
            "label_zh": zh_label,
            "score": float(prob),
        })
    ranking.sort(key=lambda x: -x["score"])
    top1 = ranking[0]

    summary = f"PaddleRS ResNet50-vd · 判定场景：{top1['label_zh']}（{top1['score']:.1%}）"
    rows = [[f"{r['label_zh']} ({r['label']})", f"{r['score']:.2%}"] for r in ranking[:8]]
    rows.append(["基准数据集", "UC Merced Land Use (21类经典遥感场景)"])
    rows.append(["推理引擎", "Paddle Inference 静态图 (ResNet50-vd)"])

    data = {
        "top1": top1,
        "ranking": ranking[:10],
        "dataset": "UC Merced (21类)",
        "caveat": "ResNet50-vd 在 UC Merced 21 类航拍/高分卫星场景切片上训练，适合 256×256 左右的典型单场景切片归档。",
    }
    return {"result_img": img.convert("RGB"), "summary": summary, "rows": rows, "data": data}


# ---------------------------------------------------------------------------
# FastAPI Application Endpoints
# ---------------------------------------------------------------------------
app = FastAPI(title="PaddleRS Remote Sensing Inference Service", version="3.0.0")
infer_lock = threading.Lock()


class InferRequest(BaseModel):
    model_id: str
    image1_b64: str
    image2_b64: Optional[str] = None


class InferResponse(BaseModel):
    result_image_b64: str
    summary: str
    rows: List[Any]
    data: Dict[str, Any]


@app.get("/paddlers/status")
def api_status():
    return {
        "ready": HAS_PADDLE,
        "paddle_version": getattr(paddle, "__version__", "N/A"),
        "cached_models": list(_model_cache.keys()),
        "supported_models": [m["id"] for m in MODELS],
    }


@app.get("/paddlers/models")
def api_models():
    return {"models": MODELS}


@app.post("/paddlers/infer", response_model=InferResponse)
async def api_infer(req: InferRequest):
    if not HAS_PADDLE:
        raise HTTPException(503, "PaddlePaddle runtime is not available.")
    if req.model_id not in MODEL_BY_ID:
        raise HTTPException(400, f"Unsupported model_id: {req.model_id}")

    if not infer_lock.acquire(blocking=False):
        raise HTTPException(429, "PaddleRS CPU worker is busy. Please try again.")

    try:
        return await run_in_threadpool(_sync_infer, req)
    finally:
        infer_lock.release()


def _sync_infer(req: InferRequest) -> InferResponse:
    cfg = MODEL_BY_ID[req.model_id]
    img1 = _b64_to_pil(req.image1_b64)
    model = _get_model(req.model_id)

    if cfg["task"] == "cd":
        if not req.image2_b64:
            raise HTTPException(422, "变化检测任务需要提供第二时相影像 (image2_b64)")
        img2 = _b64_to_pil(req.image2_b64)
        res = _infer_cd(model, img1, img2, req.model_id)
    elif req.model_id == "factseg-isaid":
        res = _infer_seg_factseg(model, img1, req.model_id)
    elif req.model_id == "deeplabv3p-rsseg":
        res = _infer_seg_rsseg(model, img1)
    elif req.model_id == "ppyolo-rsod":
        res = _infer_det_ppyolo(model, img1)
    elif req.model_id == "resnet50-ucmerced":
        res = _infer_cls_ucmerced(model, img1)
    else:
        raise HTTPException(400, f"No handler for model_id: {req.model_id}")

    return InferResponse(
        result_image_b64=_pil_to_b64(res["result_img"]),
        summary=res["summary"],
        rows=res["rows"],
        data=res["data"],
    )


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PADDLERS_PORT", "8755"))
    logger.info("Starting PaddleRS microservice on port %d ...", port)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="info")
