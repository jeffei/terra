"""CPU inference with the MambaSCD-Tiny SECOND task checkpoint."""
import argparse
import ctypes
import sys
from functools import lru_cache
from pathlib import Path

import numpy as np
import torch

MODEL_ID = 'mambascd-tiny'
ROOT = Path(__file__).resolve().parents[1] / 'weights' / MODEL_ID
CLASSES = [
    ('未分类', 'ignore', [0, 0, 0]), ('低矮植被', 'forest', [0, 128, 0]),
    ('非植被地表', 'barren', [128, 128, 128]), ('树木', 'forest', [0, 255, 0]),
    ('水体', 'water', [0, 0, 255]), ('建筑', 'building', [128, 0, 0]),
    ('运动场', 'facility', [255, 0, 0]),
]


def unavailable_reason():
    required = ('verified.pth', 'scan.so', 'changedetection/models/ChangeMambaSCD.py')
    return '' if all((ROOT / f).is_file() for f in required) else '缺少 MambaSCD-Tiny 本地权重或 CPU 运行包。'


@lru_cache(maxsize=1)
def _model():
    if unavailable_reason():
        raise FileNotFoundError(unavailable_reason())
    sys.path.insert(0, str(ROOT))
    from changedetection.models import vmamba
    from changedetection.models.ChangeMambaSCD import ChangeMambaSCD
    from changedetection.configs.config import get_config
    from changedetection.script.script_utils import get_vssm_kwargs
    from changedetection.checkpoints import _match_state_dict

    scan = ctypes.CDLL(str(ROOT / 'scan.so')).scan
    scan.argtypes = [ctypes.c_int] * 5 + [ctypes.c_void_p] * 7
    scan.restype = None

    class CPUScan:
        @staticmethod
        def apply(u, delta, a, b, c, d, bias, softplus, *args):
            dt = delta + bias[None, :, None]
            if softplus:
                dt = torch.nn.functional.softplus(dt)
            inputs = [v.float().contiguous() for v in (u, dt, a, b, c, d)]
            out = torch.empty_like(inputs[0])
            scan(*u.shape, b.shape[1], a.shape[1], *[v.data_ptr() for v in inputs + [out]])
            return out

    vmamba.SelectiveScanOflex = CPUScan
    cfg = ROOT / 'changedetection/configs/vssm1/vssm_tiny_224_0229flex.yaml'
    model = ChangeMambaSCD(2, 7, None, **get_vssm_kwargs(get_config(argparse.Namespace(cfg=str(cfg), opts=None))))
    report = _match_state_dict(model, torch.load(ROOT / 'verified.pth', map_location='cpu', weights_only=True))
    if any(report[k] for k in ('missing_keys', 'unexpected_keys', 'mismatched_keys')):
        raise ValueError('MambaSCD-Tiny 权重与网络结构不匹配。')
    return model.eval()


@torch.inference_mode()
def predict(first, second):
    model = _model()
    w, h = first.size
    cd, t1, t2 = np.empty((3, h, w), dtype=np.uint8)
    mean = np.array([123.675, 116.28, 103.53], dtype=np.float32)
    std = np.array([58.395, 57.12, 57.375], dtype=np.float32)
    for y in range(0, h, 512):
        for x in range(0, w, 512):
            right, bottom = min(w, x+512), min(h, y+512)
            inputs = []
            for image in (first, second):
                patch = np.asarray(image.crop((x, y, right, bottom)), dtype=np.float32)
                patch = np.pad((patch-mean)/std, ((0, -(bottom-y)%32), (0, -(right-x)%32), (0, 0)), mode='edge')
                inputs.append(torch.from_numpy(patch.transpose(2, 0, 1)).unsqueeze(0))
            for dest, logits in zip((cd, t1, t2), model(*inputs)):
                dest[y:bottom, x:right] = logits.argmax(1)[0, :bottom-y, :right-x].numpy()
    return cd.astype(bool), t1 * cd, t2 * cd
