---
noteId: "973c0ce0e8d111f194197f1dc5c75b09"
tags: []

---

# Terra Scope 开发文档

本文档面向参与 **星图观测（Terra Scope）** 维护与二次开发的工程师，说明系统架构、模块划分、坐标换算链路、HTTP API 规范及本地测试方法。

---

## 1. 总体架构与进程解耦

系统在单机 CPU 环境下运行两个独立的 Python FastAPI 进程，彻底隔离 **PyTorch 2.2** 与 **PaddlePaddle 2.6.2** 的原生二进制依赖与内存环境：

```text
浏览器前端 (dist/)
   │ HTTP /api/* & 静态资源
   ▼
主服务 server.py (:8754, .venv)
   ├── 本地推理: PyTorch (ChangeFormer V6)、Transformers (SegFormer / DETR / CLIP)、CVA
   ├── 高级应用路由 advanced.py (/api/advanced/*): 分块语义分割、SAM 2.1 修边、语义变化联判
   └── HTTP 代理 (_call_paddlers, 直连 127.0.0.1 无视系统代理)
          │ POST /paddlers/infer
          ▼
PaddleRS 微服务 paddlers_svc.py (:8755, paddlers_env)
   ├── 动态图模型: BIT (LEVIR-CD), ChangeFormer V6 (LEVIR-CD), FactSeg (iSAID)
   └── 静态图 Predictor: DeepLabV3+ (RSSEG), PP-YOLO (RSOD), ResNet50-vd (UC Merced)
```

### 关键工程约定
1. **CPU 线程限制**：[start.sh](../start.sh)、[server.py](../server.py) 与 [paddlers_svc.py](../paddlers_svc.py) 默认将线程上限设为 `4`（`OMP_NUM_THREADS`、`MKL_NUM_THREADS`、`OPENBLAS_NUM_THREADS`、`VECLIB_MAXIMUM_THREADS`、`CPU_NUM`），并设置 `torch.set_num_threads(4)` 与 `paddle.set_flags` / Paddle Inference `set_cpu_math_library_num_threads(4)`，防止多核抢占导致本机卡顿。
2. **直连回环地址**：`_paddlers_opener()` 使用 `urllib.request.ProxyHandler({})` 绕过宿主机 `HTTP_PROXY` / `HTTPS_PROXY`，确保 `:8754` 与 `:8755` 之间的本地 IPC 调用不受代理影响。
3. **单机推理并发互斥**：主服务通过 `inference_lock`（`threading.Lock()`）保护 CPU 推理，高级应用复用同一锁实例，忙碌时返回 `429` 提示稍后重试，避免内存峰值溢出。

---

## 2. 模块与目录结构

| 路径 | 职责说明 |
| :--- | :--- |
| [server.py](../server.py) | 主应用入口。定义 `MODELS`、`CF_WEIGHTS`、`HF_IDS`，提供模型可用性/本地缓存探测（`_hf_cached`）、统一推理分发（`infer`）、PaddleRS 微服务探测与代理（`_check_paddlers_svc`、`_call_paddlers`），挂载 `advanced_router` 与 `dist/` 静态文件。 |
| [paddlers_svc.py](../paddlers_svc.py) | PaddleRS 独立服务。动态加载动态图权重与 Paddle Inference 静态图模型，返回可视化叠加图（`result_image_b64`）、结构化 `data`（含变化检测 `mask_image` 与分割模型逐像素 `label_map_b64`）。 |
| [advanced.py](../advanced.py) | 高级应用后端：`classify`（512×512 含 32px 上下文重叠分块推理）、`refine`（SAM 2.1 Tiny 交互分割与安全路径回退 `_resolve_sam_home`）、`semantic_change`（联动变化检出与双时相语义流转归类）。 |
| [change_detection.py](../change_detection.py) | 变化检测基础算法：`tiled_probability`（256×256 overlap=32 边界边缘填充滑窗融合）、`otsu_threshold`、`labeled_regions_from_mask`（基于 `scipy.ndimage` 连通域 + Moore 轮廓追踪 + Douglas-Peucker 多边形化简）与 `building_change_result`。 |
| [models/inference.py](../models/inference.py) | PyTorch `ChangeFormer V6` TorchScript 预测器封装及 HF `SegFormer` 懒加载与色彩映射。 |
| [paddlers_models/](../paddlers_models/) | PaddleRS 动态图网络结构（`cd/bit.py`、`cd/changeformer.py`、`seg/factseg.py` 等）。 |
| [prepare_changeformer.py](../prepare_changeformer.py) | 从上游 `ChangeFormerV6` checkpoint 校验 SHA-256 摘要，导出 TorchScript（`changeformer_v6_levir.pt`）并等价转换线性层转置权重为 `changeformer_v6_levir.pdparams`。 |
| [dist/index.html](../dist/index.html) / [app.js](../dist/app.js) / [workbench.js](../dist/workbench.js) / [engine.js](../dist/engine.js) | 首页总览、能力中心工作台、三联图斑核查台、案例演示与模型结果渲染。 |
| [dist/map-view.js](../dist/map-view.js) | 基于 Leaflet 的卫星地图取图模块，含 `wgs84ToGcj02` / `gcj02ToWgs84` 坐标转换、Web Mercator 逐像素地面分辨率 `gsdMetersX` / `gsdMetersY` 计算。 |
| [dist/change-utils.mjs](../dist/change-utils.mjs) | 前后端/测试共用的纯函数库：`pixelToLonLat`、`formatPhysicalArea`（`㎡` 与 `亩`，`SQM_PER_MU = 2000/3`）、`originalRegions`、`buildGeoJsonFeatureCollection`、`colorMask`、`csvCell`（CSV 公式注入转义）。 |
| [dist/advanced.html](../dist/advanced.html) / [advanced.js](../dist/advanced.js) / [semantic-change.js](../dist/semantic-change.js) | 高级应用页面、可折叠左侧抽屉导航、App 1（地物解译精修）与 App 2（语义变化联判：动态拉取 `/api/models` 同步能力中心模型列表、四联对照/风险叠加/卷帘对比/逐图斑审核导出）。 |
| [start.sh](../start.sh) / [restart.sh](../restart.sh) | 启动、停服与守护进程重启脚本。 |

---

## 3. 核心数据流与空间坐标规范

### 3.1 地图截取 → WGS-84 坐标与物理面积计算
1. 在 [dist/map-view.js](../dist/map-view.js) 截取在线卫星图（高德等 GCJ-02 图层或 WGS-84 图层）时，模块自动将屏幕 bbox 转换为 **WGS-84 经纬度边界（`bounds`）** 并计算中心点纬度下的像素地面分辨率（`gsdMetersX`、`gsdMetersY`）。
2. 当后端（[change_detection.py](../change_detection.py) 或 [advanced.py](../advanced.py)）返回图斑像素边界框与外轮廓 `polygon` 后，前端通过 [dist/change-utils.mjs](../dist/change-utils.mjs) 中的 `originalRegions` 按比例还原原图坐标，计算：
   - 物理面积：`areaSqm = pixels * scaleX * scaleY * gsdMetersX * gsdMetersY`，`areaMu = areaSqm / (2000 / 3)`。
   - 经纬度轮廓：`pixelToLonLat` 将多边形顶点映射至 `[lon, lat]` 闭合环，并由 `buildGeoJsonFeatureCollection` 生成标准 GeoJSON（含核查状态 `auditStatus` 与备注 `note`）。

### 3.2 语义变化联判流程（App 2）
1. 前端 [semantic-change.js](../dist/semantic-change.js) 在初始化时请求 `GET /api/models`，按与 [workbench.js](../dist/workbench.js) 完全一致的过滤与状态规则填充两个模型选择框：
   - `#scd-detector`：`task === 0 && id !== 'cva-fixed'`
   - `#scd-seg-model`：`task === 1`
2. 后端 `semantic_change()` 支持全量 Task 0 与 Task 1 模型：
   - 变化检出：`changeformer`（PyTorch 滑窗）、`cva-otsu`（光谱欧氏差 + Otsu）、`paddlers:changeformer-levircd` / `paddlers:bit-levircd`（通过 `paddlers_caller` 取得 `mask_image`）。
   - 双时相分割：`segformer-loveda` / `segformer-rs` / `segformer-ade`（HuggingFace 本地/缓存 SegFormer），以及 `paddlers:factseg-isaid` / `paddlers:deeplabv3p-rsseg`（通过 `paddlers_caller` 取得原始 `label_map_b64` 并以 `NEAREST` 对齐分析尺寸）。
3. 针对每个连通变化图斑统计掩膜内 T1 与 T2 主导地类（过滤 `ignore`），由 `_classify_transition` 判定流转类别与风险等级（`high` / `medium` / `low`）。

---

## 4. HTTP API 规范

### 主服务（`:8754`）

| 方法与路径 | 请求参数 | 返回说明 |
| :--- | :--- | :--- |
| `GET /api/models` | 无 | 返回 `device`、`paddlersOnline` 与所有模型元数据（含 `available`、`localCached`、`unavailableReason`）。 |
| `GET /api/status` | 无 | 返回当前推理阶段 `stage` 与正在运行的 `model`。 |
| `POST /api/infer` | `multipart/form-data`: `model`, `files`（变化检测 2 张，其余 1 张）, `analysis_mode`（`preview` / `detail`） | 返回 `image`（叠加图 Data URL）、`summary`、`rows`、`data`（图斑列表/分类占比/检测框/场景排序等）。 |
| `GET /api/advanced/status` | 无 | 返回 `samAvailable`、`samReason`、`changeformerAvailable`、`semanticChangeAvailable`。 |
| `POST /api/advanced/classify` | `multipart/form-data`: `file`, `model`（`segformer-loveda` / `segformer-rs`） | 返回编码类别图 `labels`（Data URL PNG）与 `classes` 列表。 |
| `POST /api/advanced/refine` | `multipart/form-data`: `file`, `points`（JSON 数组 `[[x, y, 0|1], ...]`，1–64 个点） | 返回 SAM 2 生成的最多 3 个候选掩膜 `masks`。 |
| `POST /api/advanced/semantic-change` | `multipart/form-data`: `files`（T1 与 T2 共 2 张同尺寸图）, `detector`, `seg_model`, `analysis_mode` | 返回联判 `regions`、`classes`、`classShifts`、`transitionCounts` 及四张视图（`mask_image`、`overlay_image`、`t1_seg_image`、`t2_seg_image`）。 |

### PaddleRS 微服务（`:8755`）

| 方法与路径 | 说明 |
| :--- | :--- |
| `GET /paddlers/status` | 返回 `ready`、`paddle_version`、`cached_models`、`supported_models`。 |
| `GET /paddlers/models` | 返回内置的 6 个 PaddleRS 模型描述列表。 |
| `POST /paddlers/infer` | JSON 请求 `{model_id, image1_b64, image2_b64?}`，返回 `{result_image_b64, summary, rows, data}`。 |

---

## 5. 如何扩展新模型

### 新增 PyTorch / HuggingFace 模型
1. 在 [server.py](../server.py) 的 `MODELS` 列表添加模型元数据条目（分配 `task` `0–3`），若来自 HuggingFace 同步添加 `HF_IDS`。
2. 在 `infer()` 中补充推理分支；若新增 Task 1 语义分割模型，高级应用「语义变化联判」的前端列表会自动读取 `/api/models`，仅需在 [server.py](../server.py) 传入 `advanced_router(..., seg_change_ids=...)` 并在 [advanced.py](../advanced.py) `CLASS_STYLE` / `ROLE_MAP` 补充新类别映射即可。

### 新增 PaddleRS 模型
1. 将网络定义置于 [paddlers_models/](../paddlers_models/)（动态图）或导出静态图文件到 `weights/paddlers_static/`。
2. 在 [paddlers_svc.py](../paddlers_svc.py) 的 `MODELS` 注册并实现加载与推理函数（变化检测需返回 `data["mask_image"]`，语义分割需返回 `data["label_map_b64"]` 以便语义变化联判使用）。
3. 在 [server.py](../server.py) 注册对应的 `paddlers:<model_id>`；若为语义分割，在 [advanced.py](../advanced.py) 的 `PADDLERS_CLASS_DEFS` 补充对应类别顺序。

---

## 6. 测试与检查清单

提交或发布前请执行完整检查：

```sh
# 1. Python 语法检查（主环境 + PaddleRS 环境）
.venv/bin/python -m py_compile server.py advanced.py change_detection.py prepare_changeformer.py models/inference.py
paddlers_env/bin/python -m py_compile paddlers_svc.py

# 2. Shell 与前端 JS 语法检查
sh -n start.sh restart.sh
node --check dist/app.js dist/workbench.js dist/map-view.js dist/advanced.js dist/semantic-change.js dist/change-utils.mjs

# 3. 运行单元测试
.venv/bin/python -m unittest discover -s tests -v
node --test tests/change-utils.test.mjs
```
