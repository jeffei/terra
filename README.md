# 星图观测 · Terra Scope

Terra Scope 是面向遥感影像解译与变化核查的本地 CPU 工作台。上传影像、从卫星地图框选区域，或选择内置样例，即可在浏览器中运行分析、核查图斑并导出结果。

## 核心能力

- **变化监测**：对两期已配准、同尺寸的影像运行 CVA、ChangeFormer、BIT、ChangeDINO 或 MambaSCD-Tiny，提取变化图斑。可逐斑对照原图，标记确认或误报，导出 CSV、JSON；带地理边界的结果还可导出 GeoJSON。
- **单期影像分析**：按任务选择模型，进行地物分类、目标检测或场景识别，查看分类覆盖比例、目标框或场景排名。
- **地物精修**：对照原图，用多边形、手动涂鸦或 SAM 2 候选轮廓修正模型初判，也可用橡皮擦将误判区域标为待判读。
- **语义变化联判**：结合变化掩膜与前后两期的地类，提示疑似新增建设、水陆边界变动等变化，并标记可能受季节或云影干扰的图斑，供人工复核。

### 各项能力使用的模型

| 工作台能力 | 已接入的模型与用途 | 官方项目与权重来源 |
| --- | --- | --- |
| 变化监测 | ChangeFormer V6（PyTorch、PaddleRS）、BIT（PaddleRS）和 ChangeDINO（LEVIR-CD、WHU-CD）用于建筑变化检测。ChangeDINO（SYSU-CD）和 MambaSCD-Tiny（SECOND）输出地物变化掩膜。另有 CVA + Otsu 和 CVA 固定阈值两种无权重基线。 | [ChangeFormer]、[BIT]、[ChangeMamba]、[PaddleRS] |
| 地物分类 | SegFormer-B2（LoveDA）、SegFormer-B0（Kathmandu、ADE20K）做逐像素分类。MM-DINO 支持 Potsdam 六类城市地物和 WHU-OPT-SAR 七类土地利用。SegEarth-OV3 使用 SAM 3。PaddleRS 提供 FactSeg（iSAID）和 DeepLabV3+（RSSEG）。 | [SegFormer]、[SegEarth-OV3]、[SAM 3]、[FactSeg]、[DeepLab]、[PaddleRS] |
| 目标检测 | PP-YOLO（RSOD）检测遥感目标。DETR 的 ResNet-50 和 ResNet-101 两种 COCO 权重用于通用目标检测对照。 | [PP-YOLO]、[PaddleRS]、[DETR] |
| 场景识别 | ResNet50-vd（UC Merced）识别 21 类遥感场景。CLIP ViT-B/32 和 ViT-B/16 按候选文本进行零样本分类。 | [ResNet50-vd 的 PaddleRS 实现][PaddleRS]、[CLIP] |
| 地物解译精修 | 初判可选 SegFormer-B2（LoveDA）、SegFormer-B0（Kathmandu）、MM-DINO 或 SegEarth-OV3。点选目标修边使用 SAM 2.1 Hiera Tiny。 | [SegFormer]、[SegEarth-OV3]、[SAM 3]、[SAM 2] |
| 语义变化联判 | 变化检出模型与地物分割模型可独立选择。默认演示使用 MambaSCD-Tiny 与自带的 SECOND 双时相语义头，也可换用 MM-DINO、SegFormer、SegEarth-OV3 或 PaddleRS 分割模型。 | [ChangeMamba]、[ChangeFormer]、[BIT]、[SegFormer]、[FactSeg]、[DeepLab]、[PaddleRS] |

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

打开 [本地工作台](http://127.0.0.1:8754)，选择双时相样例和 **CVA + Otsu** 即可体验无需模型权重的变化检测。深度学习模型需另行下载权重，PaddleRS 模型还需配置独立的 `paddlers_env` 环境。架构、接口与测试命令见[开发文档](docs/DEVELOPMENT.md)。

运行目录为本仓库 `terra/`。SegEarth-OV3 和 MambaSCD-Tiny 分别从 `weights/segearth-ov3/`、`weights/mambascd-tiny/` 加载本地模型。部署时按下文复制权重包，无需准备同级的 `trials/` 试验目录。

## 高级应用演示

**[地物解译精修](http://127.0.0.1:8754/advanced.html#seg-refine)**　选择示例后会自动载入影像。点击「开始初判」，再对照底图校正。

- 多边形支持单击加点、双击闭合，也支持拖动圈选。闭合后可拖动顶点微调，再点「应用类别」。
- 手动涂鸦支持连续多笔。黄色区域为草稿，点击「应用类别」才写入分类图并更新统计，整次赋类可撤销。橡皮擦将像素标为待判读，并沿用当前分类透明度。
- SAM 2 根据目标点和排除点生成候选轮廓。切换候选可查看高亮边界和像素数，确认后应用到分类图。
- 点击成果区的类别可在图上定位，支持导出类别编码 PNG、彩色分类 PNG 和像素统计 JSON。

**[语义变化联判](http://127.0.0.1:8754/advanced.html#semantic-cd)**　可用 SECOND 00004 查看植被向非植被地表的变化，或用 LEVIR-CD+ 00 查看成片住宅新建。运行联判后，摘要按面积降序列出最多 10 处图斑。点击条目即可在叠加、四联或卷帘视图中闪烁定位。

## LoveDA 地物分类示例

打开[地物分类工作台](http://127.0.0.1:8754/#landcover)，在示例栏翻页选择「城市建成区与水系」或「城乡农田水网」。页面会自动选中 SegFormer-B2 · LoveDA。点击「开始分析」，再点击右侧类别可闪烁定位。原图和人工标注来自 [LoveDA 官方验证集](https://zenodo.org/records/5706578)，模型使用 [wu-pr-gw 微调权重](https://huggingface.co/wu-pr-gw/segformer-b2-finetuned-with-LoveDA)。旧版 urban.jpg 和 farmland.jpg 缺少可核实的 LoveDA 编号与标注，已从示例栏替换。

地物分类页对该模型保留最长边 1024 像素，按 512 × 512 分块预测并拼回原位。两张示例均为 1024 × 1024，每张分成四块。编号 0 表示未判定，1 至 7 依次为背景、建筑、道路、水体、裸地、林地和农业用地。掩膜保留原始编号，图例按类别名称匹配颜色。

| 官方验证图 | 原流程像素准确率 | 分块像素准确率 | 分块单图 mIoU | 水体 IoU |
|---|---:|---:|---:|---:|
| [Urban 3534](dist/assets/samples/loveda/3534-image.png) · [标注](dist/assets/samples/loveda/3534-mask.png) | 78.45% | 87.07% | 78.74% | 97.06% |
| [Rural 2522](dist/assets/samples/loveda/2522-image.png) · [标注](dist/assets/samples/loveda/2522-mask.png) | 79.32% | 84.27% | 56.55% | 90.36% |

两列准确率使用相同的官方验证图和权重。原流程先缩至 768，再由处理器缩至 512，预测掩膜用最近邻还原到标注尺寸。分块结果来自本机 `/api/infer`。统计排除标注为 0 的像素，单图 mIoU 只平均预测或标注中出现的有效类别。乡村图仍有裸地漏检和少量林地误报。两张样例不能代表完整验证集精度。详见[样例来源和许可](dist/assets/samples/SOURCES.md)。

## DINOv3 遥感模型

在 Terra 目录运行 `.venv/bin/python prepare_dinov3.py`，安装固定版本的 [ChangeDINO](https://github.com/chingheng0808/ChangeDINO) 和 [MM-DINO](https://github.com/KimotaQY/MM-DINO) 源码，适配 Python 3.9 与 torchvision CPU 变形卷积。源码和权重均存放在 Git 忽略的 `weights/dinov3/`。准备脚本只获取代码。请遵守各项目及 DINOv3 的许可条款。

- [ChangeDINO SYSU-CD 完整权重](https://drive.google.com/file/d/12rD8gHNvkIfE8Wr6LdYoaWDNGT7zfSG7/view) 保存为 `weights/dinov3/sysu.pth`。本次下载的 SHA-256 为 `9e79dfbef554eb4fae9e4c64e5eafae54583406e673da869ecb64dd354d93bd4`。「SYSU-CD · 村落中央建筑变化」取自测试集 `00761.png`，保留原始 256 × 256 影像和[人工变化标注](dist/assets/samples/changedino/sysu-00761-label.png)，地面分辨率为 0.5 米/像素。
- [ChangeDINO LEVIR-CD 完整权重](https://drive.google.com/file/d/1slYOZBmChzP7N7776ODGL4PB807xPr9d/view) 保存为 `weights/dinov3/levir.pth`。本次下载的 SHA-256 为 `5b1ef17cc0d9692031ae9c3ccdb0cae7ae585bc57388df7b5a726e2107e79cd2`。
- [ChangeDINO WHU-CD 完整权重](https://drive.google.com/file/d/1vVaALwCoYrnDyoCXhH989sKkSRD_rRT2/view) 保存为 `weights/dinov3/whu.pth`。本次下载的 SHA-256 为 `f9d888b977f6e1032d19da5459a082ade81245d9e94ee1a726d2b054298ffbc8`。

「变化监测」和「高级应用 → 语义变化联判」共用三款 ChangeDINO 检测模型。点击 ChangeDINO 的 SYSU-CD、LEVIR-CD 或 WHU-CD 示例时，自动选中对应的检测权重。联判页为这三组和 LEVIR-CD+ 00 默认搭配 SegFormer-B2 · LoveDA，检测和分割模型均可手动切换。载入后仍可手动换用其他模型，例如用 SYSU-CD 检测 WHU-CD 影像。LEVIR-CD 和 WHU-CD 两组影像取自[官方图版](dist/assets/samples/SOURCES.md#changedino)，仅供流程演示，未标定地面分辨率。

- [MM-DINO Potsdam 权重](https://pan.baidu.com/s/16OsA4nQ-ndVoD3e7gt5wHw?pwd=2x9e) 选择单模态 ViT-L/16 LoRA 权重 `MMDINO_vitl16_lora_Potsdam_uni_e45_mIoU86.67.pth`，保留原文件名，放入 `weights/dinov3/`。刷新页面可在「地物分类」和「地物解译精修」选择。模型按 512 × 512 分块，区分不透水面、建筑、低矮植被、树木、车辆和其他杂物，没有水体类。

本机已验证的 Potsdam 权重文件 SHA-256 为 `922c49c980ea3477e65567b72ddcd4ddbe772b285a4583d44d7c5ad2996e9d83`。文件名中的 mIoU 86.67% 来自发布方，本机仅验证了以下两幅样例。

「地物分类」示例翻页后，选择「ISPRS Potsdam · 建筑与庭院」或「ISPRS Potsdam · 行道树与车辆」会自动选中 MM-DINO。「地物解译精修」也可以载入这两幅影像做初判。两幅影像均为 [ISPRS Potsdam 官方基准](https://www.isprs.org/resources/datasets/benchmarks/UrbanSemLab/2d-sem-label-potsdam.aspx) 的 512 × 512 RGB 切片，所在图幅属于 MM-DINO 作者的测试划分。切片取自公开镜像，详情见[示例与标注来源](dist/assets/samples/SOURCES.md#mm-dino-potsdam)。

[地物分类](http://127.0.0.1:8754/#landcover) 另提供 **MM-DINO · WHU-OPT-SAR**。将 `MMDINO_vitl16_lora_WHU_multi_e50_mIoU55.92.pth` 放在 `weights/dinov3/`。选择「城区与跨河桥梁」或「田块与道路」可自动载入[配对样例](dist/assets/samples/SOURCES.md#mm-dino-whu-opt-sar)。自行上传时，请分别提供同一区域、同尺寸、已配准的 RGB 光学图和 8 位灰度 SAR 图，建议使用 PNG。系统只检查尺寸，不执行配准。模型按 512 × 512 分块，输出农田、城市、村庄、水体、森林、道路、其他七类。[地物解译精修](http://127.0.0.1:8754/advanced.html#seg-refine) 的初判模型仅接收单幅影像。语义变化联判暂不支持该双模态模型。

「语义变化联判」支持分别选择检测模型和分类模型。两期影像需预先配准。分块在边缘回移，不足一块时复制边缘补齐并裁回原尺寸。推理时按官方 network 或 model 字段严格加载全量参数，不会用随机权重替代缺失参数。

## SegEarth-OV3 本地分类

在「高级应用 → 地物解译精修 → 模型初判」中选择 **SegEarth-OV3 · SAM 3 地物分类（CPU 适配）**。支持背景、裸地、草地、道路、车辆、树木 / 林地、水体、耕地和建筑。精修页按原尺寸分块，每块最大 512 × 512 像素，进度栏显示分块序号和当前类别。可在结果上画笔纠错，导出类别编码 PNG 和统计 JSON。「单期影像分析 → 地物分类」也可选择该模型，预览长边上限为 768 像素。

本机权重包位于 `weights/segearth-ov3/`。迁移工作台时请一并复制整个目录，包括 `vision_encoder/` 和 `detector/` 各自的 `float.onnx`、`model.onnx.data`，以及预先编码的 14 个英文提示词 `prompts.npz` 和 `LICENSE`。这些本地权重不随 Git 分发。推理使用 ONNX Runtime CPU、浮点激活和反量化权重，融合语义分数与二值实例掩膜。实现依据 [SegEarth-OV3](https://github.com/earth-insights/SegEarth-OV-3) 和 [SAM 3 社区 ONNX 导出](https://huggingface.co/Autognosi/sam3-onnx-vulkan)。

## MambaSCD-Tiny 双时相变化

「变化监测」和「高级应用 → 语义变化联判」均可载入 SECOND 测试样例 00004。点击该示例会自动选中 MambaSCD-Tiny，联判页同时选中 SECOND 双时相语义头。联判页可打开人工变化掩膜及两期地类标注，按图斑核对结果。选择 SECOND 语义头时，语义覆盖统计只计入其变化区内的地类像素，分母为整图像素数。

本机模型包位于 `weights/mambascd-tiny/`，迁移时复制整个目录。包内包含 [ChangeMamba](https://github.com/ChenHongruixuan/ChangeMamba) 的 `changedetection/`（版本 `9ce9cec`，CPU 推理跳过可选 Triton 导入）、许可证和 [SECOND Tiny 任务权重](https://zenodo.org/records/15479555)。权重本地文件名为 `verified.pth`，MD5 为 `d1c1d50267da8063b9caa56b63ff1396`。更换 CPU 架构后，在项目目录用 `cc -O3 -shared -fPIC models/mambascd_scan.c -o weights/mambascd-tiny/scan.so` 重建扫描算子。超过 512 像素的影像分块推理，分块边界需对照原图复核。

## TODO

- [ ] 增加双时相影像自动配准和对齐预览，减少位置偏移造成的误报。
- [ ] 整理可复现的模型安装流程，列出权重来源、校验值和最小推理样例。
- [ ] 建立带人工标注的评测集，按建筑变化、水陆变化等场景报告漏检率、误报率和 CPU 耗时。
