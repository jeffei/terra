"""Prepare pinned upstream inference code in the ignored model directory."""
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent / 'weights/dinov3'
REPOS = {
    'chingheng0808/ChangeDINO': '1870b2641b0eb83d367a484e53e023b578b26c1f',
    'KimotaQY/MM-DINO': '61fc624a9582b877068288cce883be7a542e345a',
}


def replace(path, old, new):
    src = path.read_text()
    if new in src:
        return
    if old not in src:
        raise ValueError(f'Unexpected upstream source: {path}')
    path.write_text(src.replace(old, new))


def prepare():
    ROOT.mkdir(parents=True, exist_ok=True)
    for repo, rev in REPOS.items():
        folder = ROOT / repo.split('/')[-1]
        if not folder.exists():
            subprocess.run(['git', 'init', '-q', str(folder)], check=True)
            subprocess.run(['git', 'fetch', '--depth=1', f'https://github.com/{repo}.git', rev],
                           cwd=folder, check=True)
            subprocess.run(['git', 'checkout', '--detach', rev], cwd=folder, check=True)
        if subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=folder, text=True).strip() != rev:
            raise ValueError(f'Expected {rev} in {folder}')
        for file in (folder / 'dinov3').rglob('*.py'):
            src = file.read_text()
            if ' | ' in src and 'from __future__ import annotations' not in src:
                file.write_text('from __future__ import annotations\n' + src)
    model = ROOT / 'ChangeDINO/model'
    # Both checkpoints include the backbone. Avoid network access during construction.
    replace(model / 'ChangeDINO.py', 'mobilenet_v2(pretrained=True', 'mobilenet_v2(pretrained=False')
    replace(model / 'blocks/adapter.py', 'weights=weights_path,', 'weights=weights_path, pretrained=False,')
    replace(ROOT / 'MM-DINO/tasks/segmentation/models/MMDINO/dino_segment.py',
            'dinov3_vit(pretrained=False)', 'dinov3_vit(pretrained=False, weights="sat-eadcf0ff.pth")')
    replace(model / 'blocks/fpn.py', 'from mmcv.ops import ModulatedDeformConv2dPack, modulated_deform_conv2d',
            'from dino_cpu import ModulatedDeformConv2dPack, modulated_deform_conv2d')
    (ROOT / '.prepared').touch()


if __name__ == '__main__':
    prepare()
