import unittest
from unittest.mock import patch
import numpy as np
from PIL import Image
from fastapi import HTTPException
import advanced
import server
from change_detection import regions_from_mask, tiled_probability


class ChangeTests(unittest.TestCase):
    def test_more_than_25_regions_are_preserved(self):
        mask = np.zeros((100, 100), dtype=bool)
        for y in range(0, 100, 10):
            for x in range(0, 100, 10):
                mask[y:y+5, x:x+5] = True
        regions = regions_from_mask(mask)
        self.assertEqual(len(regions), 100)
        self.assertEqual(sum(r['pixels'] for r in regions), 2500)
        self.assertEqual(regions[-1]['id'], 100)

    def test_tiling_preserves_non_square_image_and_edges(self):
        pixels = np.zeros((309, 513, 3), dtype=np.uint8)
        pixels[300:, 500:, 0] = 255
        image = Image.fromarray(pixels)
        actual = tiled_probability(image, image, lambda a, b: a[:, :, 0] / 255.)
        np.testing.assert_array_equal(actual, pixels[:, :, 0] / 255.)

    def test_mismatched_paddle_images_rejected_before_service(self):
        with patch.object(server, '_call_paddlers') as service:
            with self.assertRaises(HTTPException) as error:
                server.infer('paddlers:bit-levircd', [Image.new('RGB',(20,20)), Image.new('RGB',(30,20))], ['a','b'])
            self.assertEqual(error.exception.status_code, 422)
            service.assert_not_called()

    def test_untrained_changeformer_cannot_run(self):
        with patch.dict(server.CF_WEIGHTS, {"changeformer": server.ROOT / "missing-weight.pt"}), self.assertRaises(HTTPException):
            server.infer('changeformer', [Image.new('RGB',(20,20))]*2, ['a','b'])

    def test_cva_identity_and_known_change(self):
        image = Image.new('RGB', (400, 200))
        identity = server.infer('cva-fixed', [image, image], ['a','a'])
        self.assertEqual(identity['data']['regionCount'], 0)
        pixels = np.zeros((200,400,3), dtype=np.uint8)
        pixels[50:100, 300:350] = 255
        change = server.infer('cva-fixed', [image, Image.fromarray(pixels)], ['a','b'])
        region = change['data']['regions'][0]
        self.assertEqual([region[k] for k in ['xmin','ymin','xmax','ymax']], [300,50,350,100])
        self.assertEqual(region['pixels'],2500)

    def test_detail_does_not_silently_resize(self):
        with self.assertRaises(HTTPException):
            server.infer('cva-fixed', [Image.new('RGB',(2049,10))]*2, ['a','b'], 'detail')

    def test_paddle_detail_preserves_dimensions(self):
        image = Image.new('RGB',(1000,800))
        def fake(model, images):
            self.assertEqual(images[0].size, (1000,800))
            return {'result_img':images[0], 'summary':'', 'rows':[], 'data':{}}
        with patch.object(server, '_check_paddlers_svc', return_value=True), patch.object(server, '_call_paddlers', side_effect=fake):
            result = server.infer('paddlers:bit-levircd', [image,image], ['a','b'], 'detail')
        self.assertEqual(result['data']['width'],1000)

    def test_changeformer_is_primary_default_and_models_report_availability(self):
        with patch.object(server, '_check_paddlers_svc', return_value=False):
            catalog = server.api_models()
        cd_models = [m for m in catalog['models'] if m['task'] == 0]
        self.assertEqual(cd_models[0]['id'], 'changeformer')
        self.assertTrue(all('available' in m and 'localCached' in m for m in catalog['models']))
        paddlers_items = [m for m in catalog['models'] if m['backend'] == 'paddlers']
        self.assertTrue(all(not m['available'] for m in paddlers_items))

    def test_advanced_sam_status_handles_missing_or_restricted_paths(self):
        info = advanced.sam_status()
        self.assertIn('samAvailable', info)
        self.assertIsInstance(info['samAvailable'], bool)

    def test_regions_from_mask_extracts_l_shape_polygon(self):
        mask = np.zeros((40, 40), dtype=bool)
        mask[5:25, 5:15] = True
        mask[15:25, 5:30] = True
        regions = regions_from_mask(mask, min_pixels=20)
        self.assertEqual(len(regions), 1)
        poly = regions[0]['polygon']
        self.assertGreaterEqual(len(poly), 5)
        self.assertTrue(all(5 <= x <= 30 and 5 <= y <= 25 for x, y in poly))

    def test_semantic_change_attributes_transitions_and_noise(self):
        img1 = Image.new('RGB', (64, 64), (30, 80, 30))
        arr2 = np.asarray(img1).copy()
        arr2[4:24, 4:24] = 220      # Region 1 (400 px): agricultural -> building
        arr2[36:52, 36:52] = 180    # Region 2 (256 px): forest -> forest (seasonal noise)
        img2 = Image.fromarray(arr2)

        classes = [
            {'id': 0, 'key': 'ignore', 'role': 'ignore', 'name': '未判定', 'color': [48, 52, 58], 'assignable': False},
            {'id': 1, 'key': 'building', 'role': 'building', 'name': '建筑', 'color': [255, 80, 80], 'assignable': True},
            {'id': 2, 'key': 'forest', 'role': 'forest', 'name': '林地', 'color': [60, 180, 80], 'assignable': True},
            {'id': 3, 'key': 'agricultural', 'role': 'agricultural', 'name': '农业用地', 'color': [160, 230, 100], 'assignable': True},
        ]
        t1_map = np.full((64, 64), 2, dtype=np.uint8)
        t1_map[4:24, 4:24] = 3
        t2_map = t1_map.copy()
        t2_map[4:24, 4:24] = 1

        with patch.object(advanced, '_segment_pixels', side_effect=[(t1_map, classes), (t2_map, classes)]):
            res = advanced.semantic_change(img1, img2, 'cva-otsu', 'mock-seg', 'preview', None)

        self.assertEqual(res['regionCount'], 2)
        by_cat = {r['transitionCategory']: r for r in res['regions']}
        self.assertIn('construction', by_cat)
        self.assertEqual(by_cat['construction']['risk'], 'high')
        self.assertEqual(by_cat['construction']['t1Class'], '农业用地')
        self.assertEqual(by_cat['construction']['t2Class'], '建筑')
        self.assertIn('vegetation_noise', by_cat)
        self.assertEqual(by_cat['vegetation_noise']['risk'], 'low')
        self.assertTrue(res['t1_seg_image'].startswith('data:image/png;base64,'))
        self.assertTrue(res['t2_seg_image'].startswith('data:image/png;base64,'))

    def test_semantic_change_paddlers_cd_and_rsseg(self):
        import base64
        import io
        from types import SimpleNamespace

        def b64_png(arr):
            buf = io.BytesIO()
            Image.fromarray(arr.astype(np.uint8)).save(buf, format='PNG')
            return base64.b64encode(buf.getvalue()).decode('ascii')

        img1 = Image.new('RGB', (64, 64), (40, 80, 40))
        img2 = Image.new('RGB', (64, 64), (40, 80, 40))

        cd_mask = np.zeros((64, 64), dtype=np.uint8)
        cd_mask[2:18, 2:18] = 255    # land -> cloud => cloud_noise
        cd_mask[2:18, 34:50] = 255   # land -> water => water
        cd_mask[34:50, 2:18] = 255   # land -> land  => land_cover_shift

        t1_seg = np.full((64, 64), 4, dtype=np.uint8)  # land
        t2_seg = np.full((64, 64), 4, dtype=np.uint8)
        t2_seg[2:18, 2:18] = 0       # cloud
        t2_seg[2:18, 34:50] = 3      # water

        calls = []

        def fake_paddlers(model_id, imgs):
            calls.append((model_id, len(imgs)))
            if model_id == 'changeformer-levircd':
                return {'data': {'mask_image': 'data:image/png;base64,' + b64_png(cd_mask)}}
            if model_id == 'deeplabv3p-rsseg':
                seg = t1_seg if imgs[0] is not None and len(calls) == 2 else t2_seg
                return {'data': {'label_map_b64': b64_png(seg)}}
            raise AssertionError(f'Unexpected model_id: {model_id}')

        res = advanced.semantic_change(
            img1,
            img2,
            'paddlers:changeformer-levircd',
            'paddlers:deeplabv3p-rsseg',
            'preview',
            None,
            paddlers_caller=fake_paddlers,
            seg_model_key='paddlers:deeplabv3p-rsseg',
        )
        self.assertEqual(res['segModel'], 'paddlers:deeplabv3p-rsseg')
        self.assertEqual(res['regionCount'], 3)
        cats = {r['transitionCategory']: r for r in res['regions']}
        self.assertIn('cloud_noise', cats)
        self.assertEqual(cats['cloud_noise']['risk'], 'low')
        self.assertIn('water', cats)
        self.assertIn('land_cover_shift', cats)
        self.assertNotIn('vegetation_noise', cats)

    def test_semantic_change_paddlers_bit_and_factseg_isaid(self):
        import base64
        import io

        def b64_png(arr):
            buf = io.BytesIO()
            Image.fromarray(arr.astype(np.uint8)).save(buf, format='PNG')
            return base64.b64encode(buf.getvalue()).decode('ascii')

        img1 = Image.new('RGB', (48, 48), (20, 40, 80))
        img2 = Image.new('RGB', (48, 48), (20, 40, 80))
        cd_mask = np.zeros((48, 48), dtype=np.uint8)
        cd_mask[10:26, 10:26] = 255
        t1_seg = np.zeros((48, 48), dtype=np.uint8)  # background
        t2_seg = np.zeros((48, 48), dtype=np.uint8)
        t2_seg[10:26, 10:26] = 1  # ship

        step = {'n': 0}

        def fake_paddlers(model_id, imgs):
            step['n'] += 1
            if model_id == 'bit-levircd':
                return {'data': {'mask_image': b64_png(cd_mask)}}
            if model_id == 'factseg-isaid':
                arr = t1_seg if step['n'] == 2 else t2_seg
                return {'data': {'label_map_b64': b64_png(arr)}}
            raise AssertionError(model_id)

        res = advanced.semantic_change(
            img1,
            img2,
            'paddlers:bit-levircd',
            'paddlers:factseg-isaid',
            'preview',
            None,
            paddlers_caller=fake_paddlers,
            seg_model_key='paddlers:factseg-isaid',
        )
        self.assertEqual(res['regionCount'], 1)
        r = res['regions'][0]
        self.assertEqual(r['transitionCategory'], 'mobile_activity')
        self.assertEqual(r['t2Class'], '船舶')

    def test_segment_pixels_generic_ade_labels_and_roles(self):
        from types import SimpleNamespace
        import torch

        class DummyModel:
            config = SimpleNamespace(num_labels=3, id2label={0: 'wall', 1: 'building', 2: 'car'})

            def __call__(self, **kwargs):
                logits = torch.zeros((1, 3, 4, 4), dtype=torch.float32)
                logits[:, 2, :, :] = 5.0
                return SimpleNamespace(logits=logits)

        def dummy_processor(images=None, return_tensors='pt', **kwargs):
            return {'pixel_values': torch.zeros((1, 3, 16, 16))}

        img = Image.new('RGB', (16, 16), (10, 10, 10))
        with patch.object(advanced, '_load_seg_model', return_value=(DummyModel(), dummy_processor)):
            _, classes = advanced._segment_pixels(img, 'nvidia/segformer-b0-finetuned-ade-512-512', tiled=False)

        self.assertEqual(classes[0]['name'], 'wall')
        self.assertNotEqual(classes[0]['color'], [128, 128, 128])
        self.assertEqual(classes[1]['name'], '建筑')
        self.assertEqual(classes[1]['role'], 'building')
        self.assertEqual(classes[2]['name'], '汽车')
        self.assertEqual(classes[2]['role'], 'mobile')


if __name__ == '__main__':
    unittest.main()
