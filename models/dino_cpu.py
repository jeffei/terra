"""Torchvision CPU equivalent of the MMCV DCNv2 interface used by ChangeDINO."""
from torch import nn
from torchvision.ops import deform_conv2d


class ModulatedDeformConv2dPack(nn.Conv2d):
    def __init__(self, in_channels, out_channels, kernel_size, padding, deform_groups):
        super().__init__(in_channels, out_channels, kernel_size, padding=padding)
        self.deform_groups = deform_groups
        # Present in the checkpoint even though the upstream subclass predicts its own offsets.
        self.conv_offset = nn.Conv2d(in_channels, deform_groups * 3 * kernel_size**2,
                                     kernel_size, padding=padding)

    def init_weights(self):
        pass  # Replaced by strict checkpoint loading.


def modulated_deform_conv2d(x, offset, mask, weight, bias, stride, padding, dilation, groups, deform_groups):
    return deform_conv2d(x, offset, weight, bias, stride, padding, dilation, mask)
