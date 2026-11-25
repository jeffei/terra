# FactSeg architecture implementation matching PaddleRS checkpoint exactly
import math
import paddle
import paddle.nn as nn
import paddle.nn.functional as F

from .farseg import ResNet50Encoder, AssymetricDecoder


class FactSegFPN(nn.Layer):
    """FPN using nn.LayerList with inner_blocks and layer_blocks Conv2D."""
    def __init__(self, in_channels_list=(256, 512, 1024, 2048), out_channels=256):
        super(FactSegFPN, self).__init__()
        self.inner_blocks = nn.LayerList([
            nn.Conv2D(in_ch, out_channels, 1) for in_ch in in_channels_list
        ])
        self.layer_blocks = nn.LayerList([
            nn.Conv2D(out_channels, out_channels, 3, padding=1) for _ in in_channels_list
        ])

    def forward(self, x):
        # x is [c2, c3, c4, c5]
        last_inner = self.inner_blocks[-1](x[-1])
        results = [self.layer_blocks[-1](last_inner)]
        for feature, inner_block, layer_block in zip(
                x[:-1][::-1], self.inner_blocks[:-1][::-1],
                self.layer_blocks[:-1][::-1]):
            inner_top_down = F.interpolate(last_inner, scale_factor=2, mode="nearest")
            inner_lateral = inner_block(feature)
            last_inner = inner_lateral + inner_top_down
            results.insert(0, layer_block(last_inner))
        return tuple(results)


class FactSeg(nn.Layer):
    """
    Foreground Activation and Contextual Refinement Network (FactSeg).
    Dual-branch: Binary foreground branch + Multi-class foreground branch.
    Pretrained on iSAID 16-class geospatial objects.
    """
    def __init__(self,
                 num_classes=16,
                 fpn_ch_list=(256, 512, 1024, 2048),
                 mid_ch=256,
                 out_ch=128):
        super(FactSeg, self).__init__()
        self.resencoder = ResNet50Encoder(pretrained=False)
        # Remove fc if present in resnet to avoid warnings
        if hasattr(self.resencoder.resnet, 'fc'):
            del self.resencoder.resnet.fc

        self.bifpn = FactSegFPN(in_channels_list=fpn_ch_list, out_channels=mid_ch)
        self.fgfpn = FactSegFPN(in_channels_list=fpn_ch_list, out_channels=mid_ch)
        self.bi_decoder = AssymetricDecoder(in_channels=mid_ch, out_channels=out_ch)
        self.fg_decoder = AssymetricDecoder(in_channels=mid_ch, out_channels=out_ch)
        self.bi_cls = nn.Conv2D(out_ch, 1, 1)
        self.fg_cls = nn.Conv2D(out_ch, num_classes, 1)
        self.upsample4x = nn.UpsamplingBilinear2D(scale_factor=4)

    def forward(self, x):
        feat_list = self.resencoder(x)
        fg_fpn_feats = self.fgfpn(feat_list)
        fg_feat = self.fg_decoder(fg_fpn_feats)
        fg_logits = self.fg_cls(fg_feat)
        fg_prob = F.softmax(self.upsample4x(fg_logits), axis=1)
        return [fg_prob]
