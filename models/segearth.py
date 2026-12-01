"""SegEarth-OV3 CPU adaptation with fixed text embeddings and packed SAM 3 masks."""
from importlib.util import find_spec
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.special import expit

MODEL_ID = 'segearth-ov3'
ROOT = Path(__file__).resolve().parents[1] / 'weights' / MODEL_ID
GROUPS = [
    ('background', '背景', [75, 75, 75]),
    ('bareland,barren', '裸地', [194, 151, 100]),
    ('grass', '草地', [154, 210, 98]),
    ('road', '道路', [255, 202, 72]),
    ('car', '车辆', [240, 88, 157]),
    ('tree,forest', '树木 / 林地', [42, 130, 68]),
    ('water,river', '水体', [69, 146, 229]),
    ('cropland', '耕地', [208, 211, 91]),
    ('building,roof,house', '建筑', [213, 85, 70]),
]


def unavailable_reason():
    if find_spec('onnxruntime') is None:
        return '缺少 ONNX Runtime，请安装项目依赖。'
    files = [ROOT / 'prompts.npz']
    for graph in ('vision_encoder', 'detector'):
        files.extend(ROOT / graph / name for name in ('float.onnx', 'model.onnx.data'))
    if not all(p.is_file() for p in files):
        return '缺少 SegEarth-OV3 CPU 模型文件，请检查 weights/segearth-ov3。'
    return ''


def _tile_labels(tile, encoder, detector, prompts, progress):
    resized = tile.resize((1008, 1008), Image.Resampling.BILINEAR)
    pixels = np.asarray(resized, dtype=np.float32) / 255.0
    inputs = ((pixels - 0.5) / 0.5).transpose(2, 0, 1)[None]
    features = dict(zip((o.name for o in encoder.get_outputs()), encoder.run(None, {'pixel_values': inputs})))
    labels = np.zeros((tile.height, tile.width), dtype=np.uint8)
    best = np.zeros(labels.shape, dtype=np.float64)
    for index, (words, name, _) in enumerate(GROUPS):
        progress(name)
        for word in words.split(','):
            feeds = {**features, 'text_features': prompts[word], 'attention_mask': prompts[word + '_mask']}
            presence, semantic, logits, masks = detector.run(
                ['presence_logits', 'semantic_seg', 'pred_logits', 'pred_masks_bits'], feeds)
            confidence = expit(presence.item())
            semantic_image = Image.fromarray(semantic.squeeze()).resize(tile.size, Image.Resampling.BILINEAR)
            score = expit(np.asarray(semantic_image, dtype=np.float64))
            object_scores = expit(logits.ravel().astype(np.float64)) * confidence
            for obj in np.flatnonzero(object_scores > 0.1):
                mask = np.unpackbits(masks[0, obj], axis=-1).astype(np.float32)
                mask_image = Image.fromarray(mask).resize(tile.size, Image.Resampling.BILINEAR)
                score = np.maximum(score, np.asarray(mask_image) * object_scores[obj])
            score *= confidence
            if not np.isfinite(score).all():
                raise ValueError('SegEarth-OV3 输出包含无效分数。')
            selected = score > best
            labels[selected] = index
            best[selected] = score[selected]
    labels[best < 0.1] = 0
    return labels


def segment(image, progress):
    reason = unavailable_reason()
    if reason:
        raise FileNotFoundError(reason)
    import onnxruntime as ort

    progress('载入 SegEarth-OV3 CPU 模型')
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.enable_cpu_mem_arena = False
    encoder, detector = [
        ort.InferenceSession(str(ROOT / graph / 'float.onnx'), options, providers=['CPUExecutionProvider'])
        for graph in ('vision_encoder', 'detector')
    ]
    with np.load(ROOT / 'prompts.npz', allow_pickle=False) as archive:
        prompts = dict(archive)

    w, h = image.size
    output = np.empty((h, w), dtype=np.uint8)
    cols, rows = (w + 511) // 512, (h + 511) // 512
    # Divide the remainder evenly so a one-pixel edge is never stretched to 1008 pixels.
    for row in range(rows):
        y, bottom = row * h // rows, (row + 1) * h // rows
        for col in range(cols):
            x, right = col * w // cols, (col + 1) * w // cols
            prefix = f'SegEarth-OV3 · 分块 {row * cols + col + 1}/{rows * cols} · '
            progress(prefix + '影像编码')
            tile = image.crop((x, y, right, bottom))
            output[y:bottom, x:right] = _tile_labels(
                tile, encoder, detector, prompts, lambda name: progress(prefix + name))
    classes = [dict(id=i, key=words.split(',')[0], name=name, color=color, assignable=True)
               for i, (words, name, color) in enumerate(GROUPS)]
    return output, classes
