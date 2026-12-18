"""Native-resolution LoveDA tiles and interactive SAM 2 image masks."""
import base64
import io
import json
import os
import sys
from pathlib import Path

import numpy as np
import torch
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from change_detection import labeled_regions_from_mask, otsu_threshold, tiled_probability
from models import dino_rs, mambascd, segearth
from models.inference import LOVEDA_PALETTE, _load_seg_model, changeformer_predictor

ROOT = Path(__file__).resolve().parent
DEFAULT_SAM = ROOT.parent.parent / 'vision-workbench'


def _resolve_sam_home():
    """Find SAM 2 directory safely without failing on inaccessible sibling paths."""
    candidates = []
    if os.environ.get('TERRA_SAM_HOME'):
        candidates.append(Path(os.environ['TERRA_SAM_HOME']))
    candidates.extend([ROOT, DEFAULT_SAM])
    for home in candidates:
        try:
            ckpt_candidates = [home / 'models/sam2.1_hiera_tiny.pt', home / 'weights/sam2.1_hiera_tiny.pt']
            sam_pkg = home / 'vendor/sam2'
            if sam_pkg.is_dir() and any(p.is_file() for p in ckpt_candidates):
                ckpt = next(p for p in ckpt_candidates if p.is_file())
                return home, ckpt
        except OSError:
            continue
    return None, None


def sam_status():
    home, ckpt = _resolve_sam_home()
    if home and ckpt:
        return {'samAvailable': True, 'samReason': ''}
    return {
        'samAvailable': False,
        'samReason': '当前环境未配置 SAM 2.1 Tiny 权重或运行包，可使用人工画笔与橡皮擦进行修边校正。',
    }


_predictor = None
# Translate the checkpoint's own id2label, retaining its native pixel IDs.
GENERIC_PALETTE = [
    (95, 221, 151), (69, 174, 235), (237, 187, 103),
    (187, 154, 235), (231, 106, 145), (100, 200, 220),
    (255, 160, 80), (140, 100, 200),
]

CLASS_STYLE = {
    'ignore': ('未判定', (48, 52, 58)), 'background': ('背景', LOVEDA_PALETTE[0]),
    'building': ('建筑', LOVEDA_PALETTE[1]), 'residential_area': ('居民地', LOVEDA_PALETTE[1]),
    'house': ('建筑', LOVEDA_PALETTE[1]),
    'road': ('道路', LOVEDA_PALETTE[2]), 'water': ('水体', LOVEDA_PALETTE[3]),
    'river': ('河流', LOVEDA_PALETTE[3]), 'sea': ('海域', (0, 130, 220)),
    'barren': ('裸地', LOVEDA_PALETTE[4]), 'unused_land': ('未利用地', LOVEDA_PALETTE[4]),
    'earth': ('地表', (200, 165, 120)), 'sand': ('沙地', (220, 190, 130)),
    'rock': ('岩石', (150, 145, 140)),
    'forest': ('林地', LOVEDA_PALETTE[5]), 'tree': ('树木', LOVEDA_PALETTE[5]),
    'grass': ('草地', (124, 198, 132)), 'plant': ('植被', (80, 190, 100)),
    'mountain': ('山体', (140, 125, 105)),
    'agricultural': ('农业用地', LOVEDA_PALETTE[6]), 'agricultural_area': ('农业用地', LOVEDA_PALETTE[6]),
    'agriculture': ('农业用地', LOVEDA_PALETTE[6]), 'field': ('田地', LOVEDA_PALETTE[6]),
    'sky': ('天空', (146, 210, 250)),
    'car': ('汽车', (255, 99, 71)), 'boat': ('船舶', (30, 144, 255)),
    'airplane': ('飞机', (255, 69, 0)),
    # iSAID 16 classes
    'ship': ('船舶', (30, 144, 255)), 'storage_tank': ('储罐', (255, 140, 0)),
    'baseball_diamond': ('棒球场', (46, 139, 87)), 'tennis_court': ('网球场', (50, 205, 50)),
    'basketball_court': ('篮球场', (255, 215, 0)), 'ground_track_field': ('田径场', (178, 34, 34)),
    'bridge': ('桥梁', (147, 112, 219)), 'large_vehicle': ('大型车辆', (220, 20, 60)),
    'small_vehicle': ('小型车辆', (255, 99, 71)), 'helicopter': ('直升机', (255, 0, 255)),
    'swimming_pool': ('游泳池', (0, 255, 255)), 'roundabout': ('环形路', (218, 112, 214)),
    'soccer_ball_field': ('足球场', (0, 255, 127)), 'plane': ('飞机', (255, 69, 0)),
    'harbor': ('港口', (70, 130, 180)),
    # RSSEG 5 classes
    'cloud': ('云层', (238, 245, 255)), 'shadow': ('阴影', (92, 106, 124)),
    'snow': ('冰雪', (146, 232, 250)), 'land': ('陆地', (116, 198, 124)),
}

ROLE_MAP = {
    'ignore': 'ignore',
    'background': 'background',
    'building': 'building',
    'residential_area': 'building',
    'house': 'building',
    'storage_tank': 'building',
    'harbor': 'building',
    'road': 'road',
    'impervious': 'land',
    'bridge': 'road',
    'roundabout': 'road',
    'water': 'water',
    'river': 'water',
    'sea': 'water',
    'swimming_pool': 'water',
    'bareland': 'barren',
    'cropland': 'agricultural',
    'barren': 'barren',
    'unused_land': 'barren',
    'earth': 'barren',
    'sand': 'barren',
    'rock': 'barren',
    'forest': 'forest',
    'tree': 'forest',
    'grass': 'forest',
    'plant': 'forest',
    'mountain': 'forest',
    'agricultural': 'agricultural',
    'agricultural_area': 'agricultural',
    'agriculture': 'agricultural',
    'field': 'agricultural',
    'baseball_diamond': 'facility',
    'tennis_court': 'facility',
    'basketball_court': 'facility',
    'ground_track_field': 'facility',
    'soccer_ball_field': 'facility',
    'ship': 'mobile',
    'large_vehicle': 'mobile',
    'small_vehicle': 'mobile',
    'helicopter': 'mobile',
    'plane': 'mobile',
    'car': 'mobile',
    'boat': 'mobile',
    'airplane': 'mobile',
    'cloud': 'cloud',
    'shadow': 'shadow',
    'sky': 'cloud',
    'snow': 'snow',
    'land': 'land',
}

PADDLERS_CLASS_DEFS = {
    'paddlers:factseg-isaid': [
        ('background', '背景', LOVEDA_PALETTE[0]),
        ('ship', '船舶', (30, 144, 255)),
        ('storage_tank', '储罐', (255, 140, 0)),
        ('baseball_diamond', '棒球场', (46, 139, 87)),
        ('tennis_court', '网球场', (50, 205, 50)),
        ('basketball_court', '篮球场', (255, 215, 0)),
        ('ground_track_field', '田径场', (178, 34, 34)),
        ('bridge', '桥梁', (147, 112, 219)),
        ('large_vehicle', '大型车辆', (220, 20, 60)),
        ('small_vehicle', '小型车辆', (255, 99, 71)),
        ('helicopter', '直升机', (255, 0, 255)),
        ('swimming_pool', '游泳池', (0, 255, 255)),
        ('roundabout', '环形路', (218, 112, 214)),
        ('soccer_ball_field', '足球场', (0, 255, 127)),
        ('plane', '飞机', (255, 69, 0)),
        ('harbor', '港口', (70, 130, 180)),
    ],
    'paddlers:deeplabv3p-rsseg': [
        ('cloud', '云层', (238, 245, 255)),
        ('shadow', '阴影', (92, 106, 124)),
        ('snow', '冰雪', (146, 232, 250)),
        ('water', '水体', (48, 148, 240)),
        ('land', '陆地', (116, 198, 124)),
    ],
}

TRANSITION_STYLE = {
    'unclassified': {'label': '地类待判定', 'risk': 'medium', 'color': [160, 160, 160]},
    'construction': {'label': '疑似新增建设', 'risk': 'high', 'color': [255, 76, 65]},
    'demolition': {'label': '疑似拆除/场地清表', 'risk': 'high', 'color': [255, 168, 52]},
    'building_update': {'label': '建筑扩改建', 'risk': 'medium', 'color': [255, 132, 92]},
    'water': {'label': '水陆边界变动', 'risk': 'medium', 'color': [64, 178, 255]},
    'mobile_activity': {'label': '车船/航空器移动', 'risk': 'medium', 'color': [91, 225, 233]},
    'vegetation_noise': {'label': '植被/季节波动（疑似伪变化）', 'risk': 'low', 'color': [124, 198, 132]},
    'cloud_noise': {'label': '云层/阴影遮挡（疑似干扰）', 'risk': 'low', 'color': [156, 174, 194]},
    'land_cover_shift': {'label': '地表覆被演替', 'risk': 'medium', 'color': [189, 160, 234]},
}


def png(array):
    buf = io.BytesIO()
    Image.fromarray(array).save(buf, 'PNG')
    return 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')


def read_rgb(upload):
    raw = upload.file.read(20 * 1024 * 1024 + 1)
    if len(raw) > 20 * 1024 * 1024:
        raise HTTPException(413, '影像超过 20 MB，请裁剪后重试。')
    try:
        with Image.open(io.BytesIO(raw)) as src:
            if src.format not in {'JPEG', 'PNG', 'WEBP'} or max(src.size) > 4096:
                raise HTTPException(422, '请上传长边不超过 4096 像素的 JPG、PNG 或 WebP。')
            return ImageOps.exif_transpose(src).convert('RGB')
    except (OSError, UnidentifiedImageError, Image.DecompressionBombError):
        raise HTTPException(422, '无法读取影像。')


def _segment_pixels(image, model_id, tiled=True):
    model, processor = _load_seg_model(model_id)
    classes = []
    for i in range(model.config.num_labels):
        raw_label = model.config.id2label[i]
        key = raw_label.lower().replace('-', '_').replace(' ', '_')
        fallback_color = GENERIC_PALETTE[i % len(GENERIC_PALETTE)]
        name, color = CLASS_STYLE.get(key, (raw_label, fallback_color))
        classes.append({
            'id': i,
            'key': key,
            'role': ROLE_MAP.get(key, 'background'),
            'name': name,
            'color': list(color),
            'assignable': key != 'ignore',
        })
    w, h = image.size
    if not tiled:
        with torch.inference_mode():
            inputs = processor(images=image, return_tensors='pt')
            logits = model(**inputs).logits
            output = torch.nn.functional.interpolate(logits, size=(h, w), mode='bilinear', align_corners=False)[0].argmax(0).numpy().astype(np.uint8)
        return output, classes

    output = np.empty((h, w), dtype=np.uint8)
    # Retain the central 448 pixels of each tile, with 32 pixels of context on each side.
    pixels = np.pad(np.asarray(image), ((32, 32 + (-h) % 448), (32, 32 + (-w) % 448), (0, 0)), mode='edge')
    with torch.inference_mode():
        for y in range(0, h, 448):
            for x in range(0, w, 448):
                tile = pixels[y:y+512, x:x+512]
                inputs = processor(images=tile, return_tensors='pt', do_resize=False)
                logits = model(**inputs).logits
                labels = torch.nn.functional.interpolate(logits, size=(512, 512), mode='bilinear', align_corners=False)[0].argmax(0)
                oh, ow = min(448, h-y), min(448, w-x)
                output[y:y+oh, x:x+ow] = labels[32:32+oh, 32:32+ow].numpy()
    return output, classes


def classify(image, model_id):
    output, classes = _segment_pixels(image, model_id, tiled=True)
    return {'labels': png(output), 'classes': classes, 'model': model_id}


def _render_seg_overlay(image, label_map, class_by_id, alpha=0.52):
    arr = np.asarray(image, dtype=np.float32).copy()
    mask_rgb = np.zeros_like(arr)
    valid = np.zeros(label_map.shape, dtype=bool)
    for cls_id, info in class_by_id.items():
        if not info['assignable']:
            continue
        hit = label_map == cls_id
        if hit.any():
            mask_rgb[hit] = info['color']
            valid |= hit
    arr[valid] = arr[valid] * (1.0 - alpha) + mask_rgb[valid] * alpha
    return Image.fromarray(arr.clip(0, 255).astype(np.uint8))


def _dominant_semantic(values, class_by_id):
    if values.size == 0:
        return next(iter(class_by_id.values())), 0.0
    ignore_ids = {cid for cid, info in class_by_id.items() if info['role'] == 'ignore'}
    filtered = values[~np.isin(values, list(ignore_ids))] if ignore_ids else values
    target = filtered if filtered.size > 0 else values
    uniq, cnts = np.unique(target, return_counts=True)
    best_idx = int(np.argmax(cnts))
    cls_id = int(uniq[best_idx])
    frac = float(cnts[best_idx] / target.size)
    return class_by_id.get(cls_id, {'id': cls_id, 'key': 'unknown', 'role': 'background', 'name': f'类别{cls_id}', 'color': [160, 160, 160]}), frac


def _decode_b64_mask(b64_str, target_size):
    raw_b64 = b64_str.split(',', 1)[1] if ',' in b64_str else b64_str
    with Image.open(io.BytesIO(base64.b64decode(raw_b64))) as im:
        if im.size != target_size:
            im = im.resize(target_size, Image.Resampling.NEAREST)
        return np.asarray(im.convert('L'))


def _paddlers_classes(seg_model_id):
    defs = PADDLERS_CLASS_DEFS[seg_model_id]
    return [
        {
            'id': idx,
            'key': key,
            'role': ROLE_MAP.get(key, 'background'),
            'name': name,
            'color': list(color),
            'assignable': key != 'ignore',
        }
        for idx, (key, name, color) in enumerate(defs)
    ]


def _classify_transition(t1_info, t2_info, detector):
    r1, r2 = t1_info['role'], t2_info['role']
    learned_cd = detector in {*dino_rs.CHANGE_MODELS, mambascd.MODEL_ID, 'changeformer', 'paddlers:changeformer-levircd', 'paddlers:bit-levircd'}
    if 'ignore' in (r1, r2):
        cat = 'unclassified'
    elif 'cloud' in (r1, r2) or 'shadow' in (r1, r2):
        cat = 'cloud_noise'
    elif 'mobile' in (r1, r2):
        cat = 'mobile_activity'
    elif r2 == 'building' and r1 != 'building':
        cat = 'construction'
    elif r1 == 'building' and r2 in {'barren', 'background', 'land'}:
        cat = 'demolition'
    elif r1 == 'building' and r2 == 'building':
        cat = 'building_update'
    elif (r1 == 'water') != (r2 == 'water'):
        cat = 'water'
    elif {r1, r2}.issubset({'forest', 'agricultural', 'barren', 'background'}) and (
        r1 == r2 or {r1, r2}.issubset({'forest', 'agricultural'}) or not learned_cd
    ):
        cat = 'vegetation_noise'
    else:
        cat = 'land_cover_shift'
    style = TRANSITION_STYLE[cat]
    if cat in {'land_cover_shift', 'mobile_activity'}:
        label = f"{t1_info['name']} → {t2_info['name']}"
    else:
        label = style['label']
    return {
        'category': cat,
        'label': label,
        'risk': style['risk'],
        'color': style['color'],
    }


def semantic_change(
    img1,
    img2,
    detector,
    seg_model_id,
    analysis_mode,
    changeformer_weight,
    paddlers_caller=None,
    seg_model_key=None,
):
    if img1.size != img2.size:
        raise HTTPException(422, '两期影像尺寸必须一致，请先配准。')
    if analysis_mode not in {'preview', 'detail'}:
        raise HTTPException(422, '不支持的分析方式。')
    if analysis_mode == 'detail' and max(img1.size) > 1536:
        raise HTTPException(422, '语义变化联判精细模式支持长边不超过 1536 像素，请先裁剪或选择快速预览。')

    w1, w2 = img1.copy(), img2.copy()
    if analysis_mode == 'preview' and max(w1.size) > 768:
        w1.thumbnail((768, 768), Image.Resampling.LANCZOS)
        w2.thumbnail((768, 768), Image.Resampling.LANCZOS)

    if detector == mambascd.MODEL_ID:
        change_mask, t1_map, t2_map = mambascd.predict(w1, w2)
    elif detector in dino_rs.CHANGE_MODELS:
        change_mask = dino_rs.predict(detector, w1, w2)
    elif detector == 'changeformer':
        if not changeformer_weight or not Path(changeformer_weight).is_file():
            raise HTTPException(422, '缺少 ChangeFormer V6 任务权重，请改用 CVA 或补充权重文件。')
        prob = tiled_probability(w1, w2, changeformer_predictor(changeformer_weight))
        change_mask = prob > 0.5
    elif detector in {'paddlers:changeformer-levircd', 'paddlers:bit-levircd'}:
        if not paddlers_caller:
            raise HTTPException(503, 'PaddleRS 微服务未配置，请使用 ChangeFormer V6 或 CVA。')
        cd_resp = paddlers_caller(detector[len('paddlers:'):], [w1, w2])
        mask_b64 = cd_resp.get('data', {}).get('mask_image')
        if not mask_b64:
            raise HTTPException(503, 'PaddleRS 变化检测未返回有效二值掩膜。')
        change_mask = _decode_b64_mask(mask_b64, w1.size) > 127
    elif detector in {'cva-otsu', 'cva-fixed'}:
        a = np.asarray(w1, dtype=np.float32)
        b = np.asarray(w2, dtype=np.float32)
        diff = np.sqrt(np.mean((a - b) ** 2, axis=2))
        change_mask = diff > (otsu_threshold(diff) if detector == 'cva-otsu' else 35)
    else:
        raise HTTPException(422, '不支持的变化检测模型。')

    regions, labels_cc, cc_ids = labeled_regions_from_mask(change_mask, min_pixels=12)
    resolved_seg_key = seg_model_key or seg_model_id
    if resolved_seg_key == 'SECOND':
        if detector != mambascd.MODEL_ID:
            _, t1_map, t2_map = mambascd.predict(w1, w2)
        classes = [dict(id=i, name=n, role=r, color=c, assignable=i != 0)
                   for i, (n,r,c) in enumerate(mambascd.CLASSES)]
    elif resolved_seg_key == segearth.MODEL_ID:
        t1_map, classes = segearth.segment(w1, lambda _: None)
        t2_map, _ = segearth.segment(w2, lambda _: None)
        classes = [dict(c, role=ROLE_MAP.get(c['key'], 'background')) for c in classes]
    elif resolved_seg_key == dino_rs.SEG:
        classes = [dict(c, role=ROLE_MAP.get(c['key'], 'background')) for c in dino_rs.CLASSES]
        t1_map = dino_rs.predict(dino_rs.SEG, w1)
        t2_map = dino_rs.predict(dino_rs.SEG, w2)
    elif resolved_seg_key in PADDLERS_CLASS_DEFS:
        if not paddlers_caller:
            raise HTTPException(503, 'PaddleRS 微服务未配置，请改用 SegFormer 系列语义模型。')
        paddlers_seg_id = resolved_seg_key[len('paddlers:'):]
        classes = _paddlers_classes(resolved_seg_key)
        seg1_resp = paddlers_caller(paddlers_seg_id, [w1])
        seg2_resp = paddlers_caller(paddlers_seg_id, [w2])
        map1_b64 = seg1_resp.get('data', {}).get('label_map_b64')
        map2_b64 = seg2_resp.get('data', {}).get('label_map_b64')
        if not map1_b64 or not map2_b64:
            raise HTTPException(503, 'PaddleRS 语义分割服务未返回像素类别图，请重启 PaddleRS 服务后重试。')
        t1_map = _decode_b64_mask(map1_b64, w1.size)
        t2_map = _decode_b64_mask(map2_b64, w2.size)
    else:
        use_tiled = (analysis_mode == 'detail' and max(w1.size) > 640)
        t1_map, classes = _segment_pixels(w1, seg_model_id, tiled=use_tiled)
        t2_map, _ = _segment_pixels(w2, seg_model_id, tiled=use_tiled)
    class_by_id = {c['id']: c for c in classes}

    # Global land-cover shift summary between T1 and T2
    total_px = w1.width * w1.height
    class_shifts = []
    for c in classes:
        if not c['assignable']:
            continue
        f1 = float((t1_map == c['id']).sum() / total_px)
        f2 = float((t2_map == c['id']).sum() / total_px)
        class_shifts.append({
            'id': c['id'],
            'name': c['name'],
            'color': c['color'],
            't1Fraction': f1,
            't2Fraction': f2,
            'deltaFraction': f2 - f1,
        })

    # Per-region semantic transition attribution
    post_arr = np.asarray(w2, dtype=np.float32).copy()
    grey = post_arr.mean(axis=2, keepdims=True)
    post_arr[~change_mask] = post_arr[~change_mask] * 0.82 + grey[~change_mask] * 0.18

    transition_counts = {k: {'label': v['label'], 'risk': v['risk'], 'color': v['color'], 'count': 0, 'pixels': 0} for k, v in TRANSITION_STYLE.items()}
    for region, cc_id in zip(regions, cc_ids):
        ys = slice(region['ymin'], region['ymax'])
        xs = slice(region['xmin'], region['xmax'])
        sub_mask = labels_cc[ys, xs] == cc_id
        t1_info, t1_pct = _dominant_semantic(t1_map[ys, xs][sub_mask], class_by_id)
        t2_info, t2_pct = _dominant_semantic(t2_map[ys, xs][sub_mask], class_by_id)
        trans = _classify_transition(t1_info, t2_info, detector)

        region.update({
            't1Class': t1_info['name'],
            't1Color': t1_info['color'],
            't1Fraction': round(t1_pct, 3),
            't2Class': t2_info['name'],
            't2Color': t2_info['color'],
            't2Fraction': round(t2_pct, 3),
            'transitionCategory': trans['category'],
            'transitionLabel': trans['label'],
            'transitionSummary': f"{t1_info['name']} ({t1_pct:.0%}) → {t2_info['name']} ({t2_pct:.0%})",
            'risk': trans['risk'],
            'riskColor': trans['color'],
        })

        tc = transition_counts[trans['category']]
        tc['count'] += 1
        tc['pixels'] += region['pixels']

        color = np.array(trans['color'], dtype=np.float32)
        patch = post_arr[ys, xs]
        patch[sub_mask] = patch[sub_mask] * 0.30 + color * 0.70

    t1_seg_img = _render_seg_overlay(w1, t1_map, class_by_id)
    t2_seg_img = _render_seg_overlay(w2, t2_map, class_by_id)
    overlay_img = Image.fromarray(post_arr.clip(0, 255).astype(np.uint8))
    mask_pil = Image.fromarray((change_mask.astype(np.uint8) * 255))

    high_count = sum(1 for r in regions if r['risk'] == 'high')
    noise_count = transition_counts['vegetation_noise']['count'] + transition_counts['cloud_noise']['count']
    summary = f"语义变化联判完成 · 检出 {len(regions)} 处图斑（高关注 {high_count} 处 · 疑似季节/云影干扰 {noise_count} 处）"

    return {
        'summary': summary,
        'width': w2.width,
        'height': w2.height,
        'originalSize': [list(img1.size), list(img2.size)],
        'analysisMode': analysis_mode,
        'detector': detector,
        'segModel': resolved_seg_key,
        'changedPixelFraction': float(change_mask.mean()),
        'regionCount': len(regions),
        'regions': regions,
        'classes': [c for c in classes if c['assignable']],
        'classShifts': class_shifts,
        'transitionCounts': transition_counts,
        'mask_image': png(np.asarray(mask_pil)),
        'overlay_image': png(np.asarray(overlay_img)),
        't1_seg_image': png(np.asarray(t1_seg_img)),
        't2_seg_image': png(np.asarray(t2_seg_img)),
    }


def refine(image, prompts):
    global _predictor
    try:
        points = json.loads(prompts)
        if not isinstance(points, list) or not 1 <= len(points) <= 64 or not all(
            isinstance(p, list) and len(p) == 3 and all(type(v) is int for v in p)
            and 0 <= p[0] < image.width and 0 <= p[1] < image.height and p[2] in (0, 1) for p in points
        ) or not any(p[2] for p in points):
            raise ValueError
    except (ValueError, TypeError):
        raise HTTPException(422, '需要至少一个目标点，最多支持 64 个图内提示点。')
    if _predictor is None:
        sam_home, checkpoint = _resolve_sam_home()
        if not sam_home or not checkpoint:
            raise FileNotFoundError('未找到 SAM 2 模型目录或权重文件 (sam2.1_hiera_tiny.pt)')
        for sub in ('sam2', 'sam2-deps'):
            location = str(sam_home / 'vendor' / sub)
            try:
                if Path(location).is_dir() and location not in sys.path:
                    sys.path.insert(0, location)
            except OSError:
                pass
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor
        _predictor = SAM2ImagePredictor(build_sam2('configs/sam2.1/sam2.1_hiera_t.yaml', str(checkpoint), device='cpu'))
    with torch.inference_mode():
        _predictor.set_image(np.asarray(image))
        prompts = np.asarray(points)
        masks, scores, _ = _predictor.predict(point_coords=prompts[:, :2], point_labels=prompts[:, 2], multimask_output=True)
    return {'masks': [png(masks[i].astype('uint8') * 255) for i in np.argsort(-scores) if masks[i].any()]}


def advanced_router(lock, model_ids, changeformer_weight=None, seg_change_ids=None, paddlers_caller=None, inference_state=None):
    router = APIRouter(prefix='/api/advanced')
    cf_ckpt = Path(changeformer_weight) if changeformer_weight else (ROOT / 'weights/changeformer_v6_levir.pt')
    semantic_seg_ids = {**model_ids, **(seg_change_ids or {})}

    @router.get('/status')
    def status():
        info = sam_status()
        info['changeformerAvailable'] = cf_ckpt.is_file()
        info['semanticChangeAvailable'] = True
        info['mmDinoReason'] = dino_rs.unavailable_reason(dino_rs.SEG)
        info['whuReason'] = dino_rs.unavailable_reason(dino_rs.WHU)
        info['segEarthReason'] = segearth.unavailable_reason()
        return info

    @router.post('/semantic-change')
    def run_semantic_change(
        files: list[UploadFile] = File(...),
        detector: str = Form('changeformer'),
        seg_model: str = Form(None),
        analysis_mode: str = Form('preview'),
    ):
        if len(files) != 2:
            raise HTTPException(422, '语义变化联判需要提供前期 (T1) 与后期 (T2) 两张影像。')
        if seg_model is None:
            seg_model = 'SECOND' if detector == mambascd.MODEL_ID else 'segformer-loveda'
        if seg_model not in semantic_seg_ids and seg_model not in PADDLERS_CLASS_DEFS and seg_model not in {'SECOND', dino_rs.SEG, segearth.MODEL_ID}:
            raise HTTPException(422, '不支持的语义参考模型。')
        if not lock.acquire(blocking=False):
            raise HTTPException(429, '本机正在推理，请稍后再试。')
        try:
            img1 = read_rgb(files[0])
            img2 = read_rgb(files[1])
            seg_target = semantic_seg_ids.get(seg_model, seg_model)
            return semantic_change(
                img1, img2, detector, seg_target, analysis_mode, cf_ckpt,
                paddlers_caller=paddlers_caller, seg_model_key=seg_model,
            )
        except HTTPException:
            raise
        except (ImportError, FileNotFoundError, OSError) as exc:
            raise HTTPException(503, f'缺少模型或运行依赖，请检查本机模型安装。{exc}')
        finally:
            lock.release()

    @router.post('/{action}')
    def run(action: str, file: UploadFile = File(...), points: str = Form('[]'),
            model: str = Form('segformer-loveda'), sar: UploadFile = File(None)):
        local_segmenter = action == 'classify' and model in (segearth.MODEL_ID, dino_rs.SEG, dino_rs.WHU)
        if action not in {'classify', 'refine'}:
            raise HTTPException(404)
        if action == 'classify' and model not in model_ids and not local_segmenter:
            raise HTTPException(422, '不支持的分类模型。')
        if not lock.acquire(blocking=False):
            raise HTTPException(429, '本机正在推理，请稍后再试。')
        try:
            image = read_rgb(file)
            if local_segmenter:
                def progress(stage):
                    if inference_state is not None:
                        inference_state.update(stage=stage, model=model)
                if model == dino_rs.WHU:
                    if sar is None:
                        raise HTTPException(422, 'WHU 初判需要配套的 SAR 影像。')
                    radar = read_rgb(sar).convert('L')
                    if radar.size != image.size:
                        raise HTTPException(422, '光学与 SAR 影像尺寸必须一致，请先配准。')
                    progress('MM-DINO · WHU 光学与 SAR 联合分割中')
                    labels, classes = dino_rs.predict(model, image, radar), dino_rs.WHU_CLASSES
                else:
                    segmenter = dino_rs if model == dino_rs.SEG else segearth
                    labels, classes = segmenter.segment(image, progress)
                return {'labels': png(labels), 'classes': classes, 'model': model}
            return classify(image, model_ids[model]) if action == 'classify' else refine(image, points)
        except (ImportError, FileNotFoundError) as exc:
            raise HTTPException(503, f'缺少模型或运行依赖，请检查本机模型安装。{exc}')
        finally:
            if local_segmenter and inference_state is not None:
                inference_state['stage'] = '空闲'
            lock.release()
    return router
