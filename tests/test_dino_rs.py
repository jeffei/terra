import unittest
from unittest.mock import patch

import numpy as np
from fastapi import HTTPException
from PIL import Image

import advanced
import server
from models import dino_rs as dino


class DinoTests(unittest.TestCase):
    def test_tiling_preserves_coordinates_and_pairing(self):
        for h, w in ((3, 5), (17, 8), (13, 21), (16, 16)):
            a = np.arange(h*w*3, dtype=np.uint8).reshape(h, w, 3)
            b = np.flip(a, axis=0)
            def classify(x, y):
                self.assertEqual(x.shape, (8, 8, 3))
                return x[:, :, 0] ^ y[:, :, 2]
            labels = dino.tiled([a, b], 8, classify)
            np.testing.assert_array_equal(labels, a[:, :, 0] ^ b[:, :, 2])

    def test_missing_weights_block_inference(self):
        with patch.object(dino, 'unavailable_reason', return_value='缺少权重'):
            for model in dino.FILES:
                entry = server._model_availability(server.MODEL_BY_ID[model], True)
                self.assertFalse(entry['available'])
                self.assertFalse(entry['localCached'])
                with self.assertRaises(HTTPException):
                    server.infer(model, [], [])

    def test_semantic_change_uses_both_models(self):
        image = Image.new('RGB', (19, 13))
        mask = np.ones((13, 19), bool)
        labels = mask.astype(np.uint8)
        for model in ('changedino-sysu', 'changedino-levir', 'changedino-whu'):
            with self.subTest(model=model), patch.object(dino, 'unavailable_reason', return_value=''), \
                    patch.object(dino, 'predict', side_effect=[mask, mask, labels, labels*3]) as predict:
                self.assertEqual(server.MODEL_BY_ID[model]['task'], 0)
                detection = server.infer(model, [image, image], ['t1.png', 't2.png'])
                self.assertEqual(detection['data']['changedPixelFraction'], 1)
                result = advanced.semantic_change(image, image, model, dino.SEG, 'detail', None)
                self.assertEqual([c.args[0] for c in predict.call_args_list], [model, model, dino.SEG, dino.SEG])
                self.assertEqual(result['regionCount'], 1)
                self.assertEqual(len(result['classes']), 6)

    def test_mamba_detector_respects_selected_segmentation(self):
        image = Image.new('RGB', (19, 13))
        mask = np.ones((13, 19), bool)
        labels = mask.astype(np.uint8)
        with patch.object(advanced.mambascd, 'predict', return_value=(mask, labels, labels)) as joint:
            with patch.object(dino, 'predict', side_effect=[labels, labels * 3]) as segment:
                result = advanced.semantic_change(image, image, advanced.mambascd.MODEL_ID, dino.SEG, 'preview', None)
            joint.assert_called_once()
            self.assertEqual(segment.call_count, 2)
            self.assertEqual(result['segModel'], dino.SEG)
            self.assertEqual(result['regions'][0]['t2Class'], '树木')

    def test_segmentation_catalog_and_output(self):
        image = Image.new('RGB', (19, 13))
        with patch.object(dino, 'unavailable_reason', return_value=''), \
                patch.object(dino, 'predict', return_value=np.ones((13, 19), np.uint8)):
            result = server.infer(dino.SEG, [image], ['im.png'])
        self.assertEqual(result['data']['classes'][1]['pixels'], 247)
        self.assertEqual(result['data']['model'], dino.SEG)

    def test_whu_requires_matching_optical_and_sar(self):
        image = Image.new('RGB', (19, 13))
        with patch.object(dino, 'unavailable_reason', return_value=''):
            for inputs in ([image], [image, Image.new('L', (13, 19))]):
                with self.assertRaises(HTTPException) as exc:
                    server.infer(dino.WHU, inputs, [])
                self.assertEqual(exc.exception.status_code, 422)

    def test_whu_seven_classes_and_sar_input(self):
        image = Image.new('RGB', (19, 13))
        sar = Image.new('L', image.size, 128)
        with patch.object(dino, 'unavailable_reason', return_value=''), \
                patch.object(dino, 'predict', return_value=np.full((13, 19), 3, np.uint8)) as predict:
            result = server.infer(dino.WHU, [image, sar], ['opt.png', 'sar.png'])
        predict.assert_called_once_with(dino.WHU, image, sar)
        classes = result['data']['classes']
        self.assertEqual(len(classes), 7)
        self.assertEqual(classes[3]['label_zh'], '水体')
        self.assertEqual(classes[3]['pixels'], 247)

    def test_refinement_whu_pair_validation_and_labels(self):
        endpoint = next(route.endpoint for route in server.app.routes
                        if route.path == '/api/advanced/{action}')
        optical = Image.new('RGB', (19, 13))
        radar = Image.new('RGB', optical.size, (128, 128, 128))
        with patch.object(advanced, 'read_rgb', side_effect=lambda im: im), \
                patch.object(dino, 'predict', return_value=np.zeros((13, 19), np.uint8)) as predict:
            for invalid in (None, radar.resize((13, 19))):
                with self.assertRaises(HTTPException) as exc:
                    endpoint('classify', optical, model=dino.WHU, sar=invalid)
                self.assertEqual(exc.exception.status_code, 422)
            predict.assert_not_called()
            result = endpoint('classify', optical, model=dino.WHU, sar=radar)
            predict.assert_called_once_with(dino.WHU, optical, radar.convert('L'))
            self.assertEqual(result['classes'], dino.WHU_CLASSES)
            self.assertEqual(result['model'], dino.WHU)
