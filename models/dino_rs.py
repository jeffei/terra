"""Run each upstream repository in its own process to isolate conflicting imports."""
from pathlib import Path
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / 'weights/dinov3'
CHANGE = 'changedino-sysu'
SEG = 'mm-dino-potsdam'
FILES = {CHANGE: ('ChangeDINO', 'sysu.pth'), SEG: ('MM-DINO', 'potsdam.pth')}
CLASSES = [
    dict(id=i, key=key, name=name, color=color, assignable=True)
    for i, (key, name, color) in enumerate([
        ('impervious', '不透水面', [178, 177, 186]), ('building', '建筑', [64, 106, 235]),
        ('grass', '低矮植被', [74, 207, 194]), ('tree', '树木', [42, 140, 65]),
        ('car', '车辆', [255, 204, 65]), ('background', '其他杂物', [210, 76, 68]),
    ])
]


def unavailable_reason(model):
    repo, filename = FILES[model]
    if not (ROOT / '.prepared').is_file() or not (ROOT / repo).is_dir():
        return '请先运行 prepare_dinov3.py 准备模型代码'
    if not (ROOT / filename).is_file():
        return f'缺少 {repo} 任务权重 weights/dinov3/{filename}'
    return ''


def predict(model, *images):
    reason = unavailable_reason(model)
    if reason:
        raise FileNotFoundError(reason)
    if len(images) != (2 if model == CHANGE else 1) or images[0].size != images[-1].size:
        raise ValueError('请检查输入数量和双时相影像尺寸')
    with tempfile.TemporaryDirectory() as tmp:
        for i, im in enumerate(images):
            im.convert('RGB').save(Path(tmp) / f'{i}.png')
        subprocess.run([sys.executable, str(Path(__file__).resolve()), model, tmp],
                       cwd=ROOT / FILES[model][0], check=True)
        return np.load(Path(tmp) / 'labels.npy')


def segment(image, progress):
    progress('MM-DINO · Potsdam 六类地物分块推理中')
    return predict(SEG, image), CLASSES


def load_model(model):
    import torch
    sys.path.insert(0, str(Path.cwd()))
    checkpoint = torch.load(str(ROOT / FILES[model][1]), map_location='cpu', weights_only=True, mmap=True)
    if model == CHANGE:
        from model.ChangeDINO import ChangeModel
        net = ChangeModel(device='cpu')
        state = checkpoint['network']
    else:
        sys.path.insert(0, str(Path.cwd() / 'tasks/segmentation'))
        from models.MMDINO.dino_segment import build_model
        state = checkpoint['model']
        rank = next((v.shape[0] for k, v in state.items() if k.endswith('.linear_a_q.weight')), 0)
        net = build_model('DINOv3', backbone_type='dinov3_vitl16', n_classes=6,
                          use_lora=bool(rank), r=rank)
    net.load_state_dict(state, strict=True, assign=True)
    return net.eval()


def tiled(images, size, classify):
    h, w = images[0].shape[:2]
    labels = np.empty((h, w), np.uint8)
    for y in range(0, h, size):
        for x in range(0, w, size):
            top, left = min(y, max(h-size, 0)), min(x, max(w-size, 0))
            tiles = [im[top:top+size, left:left+size] for im in images]
            th, tw = tiles[0].shape[:2]
            if th < size or tw < size:
                tiles = [np.pad(t, ((0, size-th), (0, size-tw), (0, 0)), mode='edge') for t in tiles]
            labels[y:y+size, x:x+size] = classify(*tiles)[y-top:th, x-left:tw]
    return labels


if __name__ == '__main__':
    import torch
    from torchvision.transforms.functional import normalize, to_tensor

    model, tmp = sys.argv[1], Path(sys.argv[2])
    torch.set_num_threads(min(4, torch.get_num_threads()))
    net = load_model(model)
    images = [np.array(Image.open(p)) for p in sorted(tmp.glob('*.png'))]

    @torch.inference_mode()
    def classify(*tiles):
        xs = [normalize(to_tensor(t), (.430, .411, .296), (.213, .156, .143))[None] for t in tiles]
        logits = net._forward(*xs) if model == CHANGE else net(*xs)
        if not torch.isfinite(logits).all():
            raise ValueError('模型输出包含非有限值')
        return logits.argmax(1)[0].numpy()

    labels = tiled(images, 256 if model == CHANGE else 512, classify)
    np.save(tmp / 'labels.npy', labels.astype(bool) if model == CHANGE else labels)
