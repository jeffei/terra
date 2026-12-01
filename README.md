# 星图观测 · Terra Scope

Terra Scope 是面向遥感影像解译与变化核查的本地 CPU 工作台。上传影像、从卫星地图框选区域，或打开内置案例，即可在浏览器中运行分析、核查图斑并导出结果。

## 核心能力

- **变化监测**：对两期已配准、同尺寸的影像运行 CVA、ChangeFormer、BIT 或 MambaSCD-Tiny，提取变化图斑。可逐斑对照原图，标记确认或误报，导出 CSV、JSON；带地理边界的结果还可导出 GeoJSON。
- **单期影像分析**：按任务选择模型，进行地物分类、目标检测或场景识别，查看分类覆盖比例、目标框或场景排名。
- **地物精修**：在模型分类图上用画笔纠错、擦除为待判区域，也可配置 SAM 2 通过正负提示点修边，导出逐像素类别 PNG 和统计结果。
- **语义变化联判**：结合变化掩膜与前后两期的地类，提示疑似新增建设、水陆边界变动等变化，并标记可能受季节或云影干扰的图斑，供人工复核。

### 各项能力使用的模型

| 工作台能力 | 已接入的模型与用途 | 官方项目与权重来源 |
| --- | --- | --- |
| 变化监测 | ChangeFormer V6（PyTorch、PaddleRS）和 BIT（PaddleRS）用于建筑变化检测。MambaSCD-Tiny（SECOND）输出地物变化掩膜。另有 CVA + Otsu 和 CVA 固定阈值两种无权重基线。 | [ChangeFormer]、[BIT]、[ChangeMamba]、[PaddleRS] |
| 地物分类 | SegFormer-B2（LoveDA）、SegFormer-B0（Kathmandu、ADE20K）做逐像素分类。SegEarth-OV3 使用 SAM 3。PaddleRS 提供 FactSeg（iSAID）和 DeepLabV3+（RSSEG）。 | [SegFormer]、[SegEarth-OV3]、[SAM 3]、[FactSeg]、[DeepLab]、[PaddleRS] |
| 目标检测 | PP-YOLO（RSOD）检测遥感目标。DETR 的 ResNet-50 和 ResNet-101 两种 COCO 权重用于通用目标检测对照。 | [PP-YOLO]、[PaddleRS]、[DETR] |
| 场景识别 | ResNet50-vd（UC Merced）识别 21 类遥感场景。CLIP ViT-B/32 和 ViT-B/16 按候选文本进行零样本分类。 | [ResNet50-vd 的 PaddleRS 实现][PaddleRS]、[CLIP] |
| 地物解译精修 | 初判可选 SegFormer-B2（LoveDA）、SegFormer-B0（Kathmandu）或 SegEarth-OV3。点选目标修边使用 SAM 2.1 Hiera Tiny。 | [SegFormer]、[SegEarth-OV3]、[SAM 3]、[SAM 2] |
| 语义变化联判 | MambaSCD-Tiny 一次输出变化范围和前后地类。选择 ChangeFormer V6、BIT 或 CVA + Otsu 时，另选 SegFormer（LoveDA、Kathmandu 或 ADE20K）、FactSeg 或 DeepLabV3+ 分别解译两期影像。 | [ChangeMamba]、[ChangeFormer]、[BIT]、[SegFormer]、[FactSeg]、[DeepLab]、[PaddleRS] |

SegFormer 的三个配置分别加载对应的模型权重。LoveDA 和 Kathmandu 使用社区微调权重，ADE20K 使用 NVIDIA 发布的权重。[LoveDA B2](https://huggingface.co/wu-pr-gw/segformer-b2-finetuned-with-LoveDA) · [Kathmandu B0](https://huggingface.co/Pranilllllll/segformer-satellite-segementation) · [ADE20K B0](https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512)

[ChangeFormer]: https://github.com/wgcban/ChangeFormer
[BIT]: https://github.com/justchenhao/BIT_CD
[ChangeMamba]: https://github.com/ChenHongruixuan/ChangeMamba
[PaddleRS]: https://github.com/PaddlePaddle/PaddleRS
[SegFormer]: https://github.com/NVlabs/SegFormer
[SegEarth-OV3]: https://github.com/earth-insights/SegEarth-OV-3
[SAM 3]: https://github.com/facebookresearch/sam3
[FactSeg]: https://github.com/Junjue-Wang/FactSeg
[DeepLab]: https://github.com/tensorflow/models/tree/master/research/deeplab
[PP-YOLO]: https://github.com/PaddlePaddle/PaddleDetection/tree/release/2.8/configs/ppyolo
[DETR]: https://github.com/facebookresearch/detr
[CLIP]: https://github.com/openai/CLIP
[SAM 2]: https://github.com/facebookresearch/sam2

## 快速开始

在项目根目录执行：

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
./start.sh
```

打开 [本地工作台](http://127.0.0.1:8754)，选择双时相案例和 **CVA + Otsu** 即可体验无需模型权重的变化检测。深度学习模型需另行下载权重，PaddleRS 模型还需配置独立的 `paddlers_env` 环境。架构、接口与测试命令见[开发文档](docs/DEVELOPMENT.md)。

## SegEarth-OV3 本地分类

在「高级应用 → 地物解译精修 → 模型初判」中选择 **SegEarth-OV3 · SAM 3 地物分类（CPU 适配）**。支持背景、裸地、草地、道路、车辆、树木 / 林地、水体、耕地和建筑。精修页按原尺寸分块，每块最大 512 × 512 像素，进度栏显示分块序号和当前类别。可在结果上画笔纠错，导出类别编码 PNG 和统计 JSON。「单期影像分析 → 地物分类」也可选择该模型，预览长边上限为 768 像素。

本机权重包位于 `weights/segearth-ov3/`。迁移工作台时请一并复制整个目录，包括 `vision_encoder/` 和 `detector/` 各自的 `float.onnx`、`model.onnx.data`，以及预先编码的 14 个英文提示词 `prompts.npz` 和 `LICENSE`。这些本地权重不随 Git 分发。推理使用 ONNX Runtime CPU、浮点激活和反量化权重，融合语义分数与二值实例掩膜。实现依据 [SegEarth-OV3](https://github.com/earth-insights/SegEarth-OV-3) 和 [SAM 3 社区 ONNX 导出](https://huggingface.co/Autognosi/sam3-onnx-vulkan)。

## MambaSCD-Tiny 双时相变化

「变化监测」和「高级应用 → 语义变化联判」均可载入 SECOND 测试样例 00004。选择该样例会同时选中 MambaSCD-Tiny。联判页可打开人工变化掩膜及两期地类标注，按图斑核对结果。语义覆盖统计只计入变化区内的地类像素，分母为整图像素数。

本机模型包位于 `weights/mambascd-tiny/`，迁移时复制整个目录。包内包含 [ChangeMamba](https://github.com/ChenHongruixuan/ChangeMamba) 的 `changedetection/`（版本 `9ce9cec`，CPU 推理跳过可选 Triton 导入）、许可证和 [SECOND Tiny 任务权重](https://zenodo.org/records/15479555)。权重本地文件名为 `verified.pth`，MD5 为 `d1c1d50267da8063b9caa56b63ff1396`。更换 CPU 架构后，在项目目录用 `cc -O3 -shared -fPIC models/mambascd_scan.c -o weights/mambascd-tiny/scan.so` 重建扫描算子。超过 512 像素的影像分块推理，分块边界需对照原图复核。

## TODO

- [ ] 增加双时相影像自动配准和对齐预览，减少位置偏移造成的误报。
- [ ] 整理可复现的模型安装流程，列出权重来源、校验值和最小推理样例。
- [ ] 建立带人工标注的评测集，按建筑变化、水陆变化等场景报告漏检率、误报率和 CPU 耗时。
