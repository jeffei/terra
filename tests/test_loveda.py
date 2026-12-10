import unittest
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import torch
from PIL import Image

from models import inference


class LoveDATests(unittest.TestCase):
    def test_native_ids_and_colours_across_tile_edges(self):
        names = 'Ignore Background Building Road Water Barren Forest Agricultural'.split()
        ids = np.arange(11 * 7, dtype=np.uint8).reshape(7, 11) % 8

        def processor(images, return_tensors):
            return {'pixels': torch.tensor(np.array(images)[:, :, 0]).long()}

        def model(pixels):
            logits = torch.nn.functional.one_hot(pixels, 8).permute(2, 0, 1).float()
            return SimpleNamespace(logits=logits[None])

        model.config = SimpleNamespace(id2label=dict(enumerate(names)))
        with patch.object(inference, '_load_seg_model', return_value=(model, processor)):
            labels, classes = inference.run_segmentation(Image.fromarray(ids), 'test', tile_size=4)
        np.testing.assert_array_equal(labels, ids)
        by_id = {c['id']: c for c in classes}
        self.assertEqual(by_id[0]['label_zh'], '未判定')
        self.assertEqual(by_id[7]['label_zh'], '农业用地')
        self.assertEqual(by_id[4]['label_zh'], '水体')
        for i in range(1, 8):
            self.assertEqual(by_id[i]['color'], list(inference.LOVEDA_PALETTE[i-1]))
