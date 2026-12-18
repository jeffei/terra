"""Run each upstream repository in its own process to isolate conflicting imports."""
from pathlib import Path
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1] / 'weights/dinov3'
CHANGE = 'changedino-sysu'
CHANGE_MODELS = {
    CHANGE: ('SYSU-CD 地物变化', 'sysu.pth'),
    'changedino-levir': ('LEVIR-CD 建筑变化', 'levir.pth'),
    'changedino-whu': ('WHU-CD 建筑变化', 'whu.pth'),
}
SEG = 'mm-dino-potsdam'
WHU = 'mm-dino-whu'
FILES = {WHU: ('MM-DINO', 'MMDINO_vitl16_lora_WHU_multi_e50_mIoU55.92.pth'),
         **{key: ('ChangeDINO', filename) for key, (_, filename) in CHANGE_MODELS.items()},
         SEG: ('MM-DINO', 'MMDINO_vitl16_lora_Potsdam_uni_e45_mIoU86.67.pth')}
CLASSES = [
    dict(id=i, key=key, name=name, color=color, assignable=True)
    for i, (key, name, color) in enumerate([
        ('impervious', '不透水面', [178, 177, 186]), ('building', '建筑', [64, 106, 235]),
        ('grass', '低矮植被', [74, 207, 194]), ('tree', '树木', [42, 140, 65]),
        ('car', '车辆', [255, 204, 65]), ('background', '其他杂物', [210, 76, 68]),
    ])
]


WHU_CLASSES = [
    dict(id=i, key=key, name=name, color=color, assignable=True)
    for i, (key, name, color) in enumerate([
        ('farmland', '农田', [204, 102, 0]), ('city', '城市', [255, 0, 0]),
        ('village', '村庄', [255, 255, 0]), ('water', '水体', [0, 0, 255]),
        ('forest', '森林', [85, 167, 0]), ('road', '道路', [0, 255, 255]),
        ('others', '其他', [153, 102, 153]),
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
    if len(images) != (2 if model in CHANGE_MODELS or model == WHU else 1) or images[0].size != images[-1].size:
        raise ValueError('请检查输入数量和影像尺寸')
    with tempfile.TemporaryDirectory() as tmp:
        for i, im in enumerate(images):
            im.convert('L' if model == WHU and i == 1 else 'RGB').save(Path(tmp) / f'{i}.png')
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
    if model in CHANGE_MODELS:
        from model.ChangeDINO import ChangeModel
        net = ChangeModel(device='cpu')
        state = checkpoint['network']
    else:
        sys.path.insert(0, str(Path.cwd() / 'tasks/segmentation'))
        from models.MMDINO.dino_segment import build_model
        state = checkpoint['model']
        rank = next((v.shape[0] for k, v in state.items() if k.endswith('.linear_a_q.weight')), 0)
        net = build_model('DINOv3', backbone_type='dinov3_vitl16', n_classes=7 if model == WHU else 6,
                          num_modalities=2 if model == WHU else 1,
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

    if model == WHU:
        images[1] = images[1][:, :, None]

    @torch.inference_mode()
    def classify(*tiles):
        xs = [to_tensor(t)[None] for t in tiles]
        for i in range(1 if model == WHU else len(xs)):
            xs[i] = normalize(xs[i], (.430, .411, .296), (.213, .156, .143))
        logits = net._forward(*xs) if model in CHANGE_MODELS else net(*xs)
        if not torch.isfinite(logits).all():
            raise ValueError('模型输出包含非有限值')
        return logits.argmax(1)[0].numpy()

    labels = tiled(images, 256 if model in CHANGE_MODELS else 512, classify)
    np.save(tmp / 'labels.npy', labels.astype(bool) if model in CHANGE_MODELS else labels)
