"""Build CPU inference artifacts from the upstream LEVIR release; see docs/DEVELOPMENT.md."""
import argparse
import hashlib
from pathlib import Path
import sys

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
WORK = ROOT / '.model-cache/cf'


def prepare_torch(upstream, checkpoint):
    import torch
    sys.path.insert(0, str(upstream.resolve()))
    from models.ChangeFormer import ChangeFormerV6

    torch.set_num_threads(4)
    model = ChangeFormerV6().eval()
    # Older torch cannot load the release's NumPy training metrics with weights_only.
    # Accept only the exact upstream LEVIR v0.1.0 best checkpoint.
    digest = hashlib.sha256()
    with checkpoint.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    if digest.hexdigest() != 'db0dd783c3c3f27d02f55f24fa8199d2b2b47c422c7f7bd2e4d96e2fa65d69f2':
        raise ValueError('Unexpected ChangeFormer LEVIR checkpoint digest')
    state = torch.load(str(checkpoint), map_location='cpu')['model_G_state_dict']
    model.load_state_dict(state, strict=True)

    class FinalLogits(torch.nn.Module):
        def __init__(self, network):
            super().__init__()
            self.network = network

        def forward(self, first, second):
            return self.network(first, second)[-1]

    pair = []
    for phase in ('A', 'B'):
        image = Image.open(upstream / 'samples_LEVIR' / phase / 'test_2_0000_0000.png').convert('RGB')
        pair.append(np.asarray(image, dtype=np.float32).transpose(2, 0, 1)[None] / 127.5 - 1)
    inputs = tuple(torch.from_numpy(x) for x in pair)
    with torch.no_grad():
        net = FinalLogits(model).eval()
        logits = net(*inputs)
        trace = torch.jit.trace(net, inputs)
        torch.testing.assert_close(trace(*inputs), logits)
    np.savez(WORK / 'parity.npz', a=pair[0], b=pair[1], logits=logits.numpy())
    np.savez(WORK / 'parameters.npz', **{k: v.numpy() for k, v in state.items() if not k.endswith('num_batches_tracked')})
    dest = ROOT / 'weights/changeformer_v6_levir.pt'
    trace.save(str(dest.with_suffix('.part')))
    dest.with_suffix('.part').replace(dest)


def prepare_paddle():
    import paddle
    from paddlers_models.cd.changeformer import ChangeFormer
    model = ChangeFormer(3, 2)
    model.eval()
    target = model.state_dict()
    linear_weights = {name+'.weight' for name, layer in model.named_sublayers() if isinstance(layer, paddle.nn.Linear)}
    converted = {}
    with np.load(WORK / 'parameters.npz') as source:
        used = set()
        for key, param in target.items():
            src = key.replace('._mean', '.running_mean').replace('._variance', '.running_var')
            array = source[src]
            if key in linear_weights:
                array = array.T
            if tuple(param.shape) != array.shape:
                raise ValueError(f'Shape mismatch: {key}: {array.shape} vs {param.shape}')
            converted[key] = paddle.to_tensor(np.ascontiguousarray(array))
            used.add(src)
        if used != set(source.files):
            raise ValueError(f'Unused weights: {set(source.files)-used}')
    model.set_state_dict(converted)
    with np.load(WORK / 'parity.npz') as data, paddle.no_grad():
        logits = model(paddle.to_tensor(data['a']), paddle.to_tensor(data['b']))[0].numpy()
        np.testing.assert_allclose(logits, data['logits'], rtol=1e-3, atol=5e-4)
    dest = ROOT / 'weights/paddlers/changeformer_v6_levir.pdparams'
    paddle.save(converted, str(dest.with_suffix('.part')))
    dest.with_suffix('.part').replace(dest)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('engine', choices=['torch', 'paddle'])
    parser.add_argument('--upstream', type=Path, default=WORK/'upstream')
    parser.add_argument('--checkpoint', type=Path, default=WORK/'best_ckpt.pt')
    args = parser.parse_args()
    WORK.mkdir(parents=True, exist_ok=True)
    if args.engine == 'torch':
        prepare_torch(args.upstream, args.checkpoint)
    else:
        prepare_paddle()
