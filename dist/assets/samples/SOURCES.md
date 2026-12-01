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

### 3. 城乡地物实景样例 (`farmland.jpg`, `urban.jpg`)
- **场景**：高分辨率农田与城市建筑区实景影像，用于地物分类快速体验。

### 4. NASA Landsat 上海历史双时相影像 (`shanghai-2016.jpg`, `shanghai-2019.jpg`)
- **来源**：NASA Earth Observatory / USGS Landsat 8 OLI（2016-07-20 → 2019-07-29），上海南汇临港海岸。
- **链接**：<https://science.nasa.gov/earth/earth-observatory/the-expansion-of-shanghai-145968/>

### 5. NASA Landsat 鄱阳湖历史双时相影像 (`poyang_tm5_1995341.jpg`, `poyang_oli_2013358.jpg`)
- **来源**：NASA Earth Observatory / USGS（1995-12-07 Landsat 5 TM → 2013-12-24 Landsat 8 OLI），720 × 720 假彩色影像，用于水道边界演变演示。
- **链接**：<https://science.nasa.gov/earth/earth-observatory/sand-mining-at-poyang-lake-87663/>

科隆城区示例 `koeln_50_crop.png` 取自 [SegEarth-OV3 示例影像](https://github.com/earth-insights/SegEarth-OV-3/blob/main/resources/oem_koeln_50.tif) 左上角 512 × 512 像素，与本机试跑输入一致。

SECOND 双时相样例来自 [作者发布的预处理数据](https://zenodo.org/records/15479555)，编号为 test/00004。两期原图及变化、地类标注位于 `second_00004/`。
