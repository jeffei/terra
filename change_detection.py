"""Pixel-space change results shared by the CPU inference services."""
import numpy as np
from scipy import ndimage


def _point_line_dist_sq(pt, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    if dx == 0 and dy == 0:
        return (pt[0] - a[0]) ** 2 + (pt[1] - a[1]) ** 2
    t = ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / (dx * dx + dy * dy)
    t = max(0.0, min(1.0, t))
    proj_x, proj_y = a[0] + t * dx, a[1] + t * dy
    return (pt[0] - proj_x) ** 2 + (pt[1] - proj_y) ** 2


def _douglas_peucker(pts, epsilon):
    if len(pts) <= 3:
        return pts
    eps_sq = epsilon * epsilon
    stack = [(0, len(pts) - 1)]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    while stack:
        start, end = stack.pop()
        if end - start <= 1:
            continue
        max_d, idx = -1.0, start
        a, b = pts[start], pts[end]
        for i in range(start + 1, end):
            d = _point_line_dist_sq(pts[i], a, b)
            if d > max_d:
                max_d, idx = d, i
        if max_d > eps_sq:
            keep[idx] = True
            stack.append((start, idx))
            stack.append((idx, end))
    return [pt for pt, k in zip(pts, keep) if k]


def _extract_outer_polygon(submask, offset_x, offset_y, epsilon=1.2):
    """Trace outer boundary of a binary component on pixel corners and simplify."""
    h, w = submask.shape
    if not submask.any():
        return []
    # Topmost-leftmost True pixel guarantees its top edge is on the outer contour.
    rows, cols = np.nonzero(submask)
    r0, c0 = int(rows[0]), int(cols[0])
    adj = {}
    for r in range(h):
        for c in range(w):
            if not submask[r, c]:
                continue
            if r == 0 or not submask[r - 1, c]:
                adj.setdefault((c, r), []).append((c + 1, r))
            if c == w - 1 or not submask[r, c + 1]:
                adj.setdefault((c + 1, r), []).append((c + 1, r + 1))
            if r == h - 1 or not submask[r + 1, c]:
                adj.setdefault((c + 1, r + 1), []).append((c, r + 1))
            if c == 0 or not submask[r, c - 1]:
                adj.setdefault((c, r + 1), []).append((c, r))

    start = (c0, r0)
    curr = (c0 + 1, r0)
    prev = start
    ring = [start]
    max_steps = 4 * h * w + 8
    steps = 0
    while curr != start and steps < max_steps:
        ring.append(curr)
        dx, dy = curr[0] - prev[0], curr[1] - prev[1]
        cands = adj.get(curr)
        if not cands:
            break
        if len(cands) == 1:
            nxt = cands[0]
        else:
            # Keep foreground on the right: prefer right turn, straight, left turn.
            pref = [(-dy, dx), (dx, dy), (dy, -dx), (-dx, -dy)]
            nxt = min(cands, key=lambda p: pref.index((p[0] - curr[0], p[1] - curr[1])))
        prev, curr = curr, nxt
        steps += 1

    # Prune collinear intermediate points
    if len(ring) >= 3:
        pruned = []
        n = len(ring)
        for i in range(n):
            a, b, c = ring[i - 1], ring[i], ring[(i + 1) % n]
            if (b[0] - a[0]) * (c[1] - b[1]) != (b[1] - a[1]) * (c[0] - b[0]):
                pruned.append(b)
        if len(pruned) >= 3:
            ring = pruned

    if len(ring) > 4:
        # Run Douglas-Peucker on the closed loop then drop duplicate endpoint
        simplified = _douglas_peucker(ring + [ring[0]], epsilon)
        if len(simplified) >= 4:
            ring = simplified[:-1]

    if len(ring) < 3:
        return [[offset_x, offset_y], [offset_x + w, offset_y], [offset_x + w, offset_y + h], [offset_x, offset_y + h]]
    return [[int(x + offset_x), int(y + offset_y)] for x, y in ring]


def labeled_regions_from_mask(mask, min_pixels=20):
    """Extract connected regions, outer contour polygons, and original label IDs."""
    labels, _ = ndimage.label(mask)
    sizes = np.bincount(labels.ravel())
    items = []
    for label, bounds in enumerate(ndimage.find_objects(labels), 1):
        if bounds is None or sizes[label] < min_pixels:
            continue
        ys, xs = bounds
        submask = labels[ys, xs] == label
        polygon = _extract_outer_polygon(submask, int(xs.start), int(ys.start))
        items.append((
            int(label),
            dict(xmin=int(xs.start), ymin=int(ys.start), xmax=int(xs.stop),
                 ymax=int(ys.stop), width=int(xs.stop - xs.start),
                 height=int(ys.stop - ys.start),
                 center=[(xs.start + xs.stop) / 2, (ys.start + ys.stop) / 2],
                 pixels=int(sizes[label]),
                 polygon=polygon),
        ))
    items.sort(key=lambda pair: pair[1]['pixels'], reverse=True)
    regions, cc_ids = [], []
    for index, (cc_id, region) in enumerate(items, 1):
        region['id'] = index
        regions.append(region)
        cc_ids.append(cc_id)
    return regions, labels, cc_ids


def regions_from_mask(mask, min_pixels=20):
    return labeled_regions_from_mask(mask, min_pixels=min_pixels)[0]


def otsu_threshold(values: np.ndarray) -> int:
    hist, _ = np.histogram(values, bins=256, range=(0, 256))
    w = np.cumsum(hist).astype(float)
    s = np.cumsum(hist * np.arange(256))
    total = w[-1]
    valid = (w > 0) & (w < total)
    scores = np.zeros(256)
    scores[valid] = (s[-1] * w[valid] - s[valid] * total) ** 2 / (w[valid] * (total - w[valid]))
    return max(8, int(np.argmax(scores)))


def tiled_probability(first, second, predict, tile_size=256, overlap=32):
    """Average overlapping predictions, padding edges without stretching pixels."""
    if first.size != second.size:
        raise ValueError('两期影像尺寸必须一致，请先配准。')
    width, height = first.size
    total = np.zeros((height, width), dtype=np.float32)
    counts = np.zeros((height, width), dtype=np.float32)
    stride = tile_size - overlap
    def starts(length):
        last = max(0, length - tile_size)
        return sorted(set(range(0, last + 1, stride)) | {last})

    for y in starts(height):
        for x in starts(width):
            w, h = min(tile_size, width-x), min(tile_size, height-y)
            pair = []
            for source in (first, second):
                crop = np.asarray(source.crop((x, y, x+w, y+h)))
                pair.append(np.pad(crop, ((0, tile_size-h), (0, tile_size-w), (0, 0)), mode='edge'))
            probability = predict(*pair)
            total[y:y+h, x:x+w] += probability[:h, :w]
            counts[y:y+h, x:x+w] += 1
    return total / counts


def building_change_result(prob, img2, name, architecture):
    import base64
    import io
    from PIL import Image
    change_mask = prob > 0.5
    fraction = float(change_mask.mean())
    regions = regions_from_mask(change_mask, min_pixels=12)

    mask_pil = Image.fromarray((change_mask.astype(np.uint8) * 255)).resize(img2.size, Image.Resampling.NEAREST)
    buffer = io.BytesIO()
    mask_pil.save(buffer, format="PNG")
    mask_b64 = "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")

    post_np = np.array(img2, dtype=np.float32)
    overlay = post_np.copy()
    overlay[change_mask] = post_np[change_mask] * 0.25 + np.array([255, 60, 40], dtype=np.float32) * 0.75
    grey = post_np.mean(axis=2, keepdims=True)
    overlay[~change_mask] = post_np[~change_mask] * 0.8 + grey[~change_mask] * 0.2

    res_img = Image.fromarray(overlay.clip(0, 255).astype(np.uint8)).resize(img2.size, Image.Resampling.BILINEAR)

    summary = f"{name} 完成 · 检出 {len(regions)} 处变化集群"
    rows = [
        ["变化区域数量", f"{len(regions)} 处"],
        ["变化像素占比", f"{fraction:.2%}"],
        ["模型得分峰值（非准确率）", f"{float(prob.max()):.2%}"],
        ["基准数据集", "LEVIR-CD (高分辨率双时相遥感)"],
        ["网络架构", architecture],
    ]
    data = {
        "changedPixelFraction": fraction,
        "regionCount": len(regions),
        "regions": regions,
        "mask_image": mask_b64,
        "dataset": "LEVIR-CD",
        "caveat": "建筑变化候选区域需人工核查。阴影、季节与配准误差可能产生误报；像素面积不等于实际地表面积。",
        "analysisSize": list(img2.size),
        "areaUnit": "analysis pixels",
        "minRegionPixels": 12,
        "tiling": {"tileSize": 256, "overlap": 32},
    }
    return {"result_img": res_img, "summary": summary, "rows": rows, "data": data}
