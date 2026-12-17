# Sample provenance

### 1. GeoView 遥感基准样例 (`dist/assets/samples/geoview/`)
- **变化检测**：
  - `levircd_test50_t1.png` / `levircd_test50_t2.png`（LEVIR-CD，0.5 m/px 标称分辨率）
  - `airchange_Archieve_t1.png` / `airchange_Archieve_t2.png`（AirChange 航拍建筑变化）
- **地物分类 / 场景识别 / 目标检测**：
  - `harbor_harbor70.png`、`airplane_airplane23.png`、`storagetanks_storagetanks08.png`、`overpass_overpass56.png`、`playground_de.jpg`、`agricultural_agricultural38.png`、`river_river62.png`、`buildings_buildings37.png`
  - `rsseg_1_LC81180602014116LGN00_29_photo.png`、`rsseg_2_LC80470252014226LGN00_11_photo.png`（RSSEG Landsat 8 云雪水体场景）

### 2. LEVIR-CD+ 双时相样例 (`levir_00_*`, `levir_01_*`, `levir_02_*`)
- **来源**：LEVIR-CD+ (`blanchon/LEVIR_CDPlus`)，0.5 m/px 高分辨率航拍建筑变化切片。

### 3. LoveDA 官方验证集（`loveda/`）

- Wang 等，2021，[LoveDA](https://zenodo.org/records/5706578)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。使用作者发布的 `Val.zip`，影像与标注均为原始 PNG，仅重命名。空间分辨率 0.3 米/像素。
- `3534-image.png`、`3534-mask.png` 分别来自 `Val/Urban/images_png/3534.png` 和 `Val/Urban/masks_png/3534.png`。
- `2522-image.png`、`2522-mask.png` 分别来自 `Val/Rural/images_png/2522.png` 和 `Val/Rural/masks_png/2522.png`。
- [官方类别编码](https://github.com/Junjue-Wang/LoveDA)保留 0 为无数据，1–7 为有效类别。标注是单通道索引图，直接打开时接近黑色。
- 旧版 `farmland.jpg`、`urban.jpg` 是来源未核实的实景样图，不再作为 LoveDA 示例使用。

### 4. NASA Landsat 上海历史双时相影像 (`shanghai-2016.jpg`, `shanghai-2019.jpg`)
- **来源**：NASA Earth Observatory / USGS Landsat 8 OLI（2016-07-20 → 2019-07-29），上海南汇临港海岸。
- **链接**：<https://science.nasa.gov/earth/earth-observatory/the-expansion-of-shanghai-145968/>

### 5. NASA Landsat 鄱阳湖历史双时相影像 (`poyang_tm5_1995341.jpg`, `poyang_oli_2013358.jpg`)
- **来源**：NASA Earth Observatory / USGS（1995-12-07 Landsat 5 TM → 2013-12-24 Landsat 8 OLI），720 × 720 假彩色影像，用于水道边界演变演示。
- **链接**：<https://science.nasa.gov/earth/earth-observatory/sand-mining-at-poyang-lake-87663/>

科隆城区示例 `koeln_50_crop.png` 取自 [SegEarth-OV3 示例影像](https://github.com/earth-insights/SegEarth-OV-3/blob/main/resources/oem_koeln_50.tif) 左上角 512 × 512 像素，与本机试跑输入一致。

SECOND 双时相样例来自 [作者发布的预处理数据](https://zenodo.org/records/15479555)，编号为 test/00004。两期原图及变化、地类标注位于 `second_00004/`。

### MM-DINO Potsdam

[ISPRS Potsdam 官方基准](https://www.isprs.org/resources/datasets/benchmarks/UrbanSemLab/2d-sem-label-potsdam.aspx) 的地面分辨率为 5 cm。建筑与庭院样例 `4_10_3_4`、行道树与车辆样例 `5_11_4_4` 分别来自图幅 4_10、5_11，均列于 [MM-DINO 作者的 Potsdam 测试清单](https://github.com/KimotaQY/MM-DINO/blob/61fc624a9582b877068288cce883be7a542e345a/tasks/segmentation/datasets/__init__.py)。这两幅演示切片由本工作台选取。

文件来自[固定版本的公开切片镜像](https://huggingface.co/datasets/aamante/potsdam/tree/8fb691e1390c6df407b2e5e5db0351cfb6b808f6/Potsdam/all_train)。对每个编号，取 `RGBIR/potsdam_<编号>.tif` 的 RGB 三个波段，不缩放，保存为 `potsdam/<编号>.png`。配套 `potsdam/<编号>-gt.png` 保留镜像 `gt_no_boundary` 标注的原始编码。像素值 0 至 5 依次表示杂物、不透水面、建筑、低矮植被、树木、车辆；值 6 为忽略边界。与模型预测做像素对比时需先对齐类别编码并排除忽略像素。

### MM-DINO WHU-OPT-SAR

[武汉大学 WHU-OPT-SAR 原始数据集](https://github.com/AmberHen/WHU-OPT-SAR-dataset) · [512 × 512 切片镜像](https://huggingface.co/datasets/yedvvard/whu-opt-sar-partition512/tree/f0a89765482f0519696932a8a5a620deab216cd7)

取自 `whu-opt-sar-512.zip` 的同名 `opt/` 和 `sar/` 文件，编号为 `NH49E005024_04_10`（城区与跨河桥梁）和 `NH50E007004_06_07`（田块与道路）。提取时校验 ZIP 条目 CRC。按 MM-DINO 的 WHU 读取方式保留光学图前三个波段和 SAR 单波段，不缩放，分别存为 `whu/opt-<编号>.png` 和 `whu/sar-<编号>.png`。镜像未附像素标注，未核实训练与测试划分，仅作推理演示。
