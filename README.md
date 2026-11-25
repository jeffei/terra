# 星图观测 · Terra Scope

**星图观测（Terra Scope）** 是一套面向遥感影像解译与时空变化核查的本机 CPU 演示与工程工作台，采用 **PyTorch + PaddleRS 双微服务解耦架构** 与原生 Web ES Module 前端，支持变化监测、地物分类、目标检测、场景识别、在线卫星地图取图、SAM 2 交互修边与双时相语义变化联判。

> 系统架构、API 规范与二次开发说明详见开发文档：[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

---

## 核心功能

### 1. 能力中心（[index.html](dist/index.html)）
- **变化监测（Task 0）**：
  - 支持 `ChangeFormer V6 · PyTorch`、`ChangeFormer V6 · PaddleRS`、`CVA + Otsu`、`CVA 固定阈值`、`PaddleRS BIT`。
  - 支持 **快速预览（≤ 768 px）** 与 **精细分块（≤ 2048 px，256×256 重叠滑窗）**。
  - 自动提取变化图斑外轮廓多边形，支持地图 GSD 或手动输入地面分辨率（`m/px`）后换算真实物理面积（`㎡` / `亩`）与 **WGS-84 经纬度**，并支持逐图斑三联核查、确认/误报标记，以及 **JSON / CSV / GeoJSON** 导出。
- **地物分类（Task 1）**：
  - `PaddleRS FactSeg · iSAID 16类`（船舶/飞机/车辆/储罐/桥梁/港口等细粒度目标）
  - `PaddleRS DeepLabV3+ · RSSEG 5类`（云层/阴影/冰雪/水体/陆地）
  - `SegFormer-B2 · LoveDA`（建筑/道路/水体/裸地/林地/农业用地/背景）、`SegFormer-B0 (Kathmandu)`、`SegFormer-B0 (ADE20K)`。
- **目标检测（Task 2）**：`PaddleRS PP-YOLO · RSOD`（飞机/油罐/立交桥/操场 4 类）与 `DETR ResNet50 / ResNet101`。
- **场景识别（Task 3）**：`PaddleRS ResNet50-vd · UC Merced 21类` 与 `CLIP ViT-B/32 / ViT-B/16`。

### 2. 高级应用（[advanced.html](dist/advanced.html)）
顶部可展开左侧抽屉导航，包含两个协同应用：
1. **地物解译精修**：基于 `SegFormer` 分块初判后，支持用 **SAM 2.1 Tiny** 正负样本提示点修边（未配置 SAM 2 权重时自动降级为人工画笔与橡皮擦），并支持撤销与逐像素编码 PNG / 彩色分类图 / 统计 JSON 导出。
2. **语义变化联判**：联动 Task 0 变化检出模型与 Task 1 双时相语义分割模型（下拉列表与能力中心实时一致），自动识别“从什么地物变成了什么地物”：
   - 自动归类：`疑似新增建设`、`疑似拆除/场地清表`、`建筑扩改建`、`水陆边界变动`、`车船/航空器移动`、`地表覆被演替`、`植被/季节波动（疑似伪变化）`、`云层/阴影遮挡（疑似干扰）`。
   - 提供 **四联语义对照**、**流转风险叠加**、**T1 ↔ T2 卷帘对比（原图/语义）**、**一键隐藏季节/云影干扰** 及物理面积统计与 **JSON / CSV / GeoJSON** 导出。

### 3. 在线卫星地图截取 & 历史案例
- **卫星地图工作台**：支持定位/切换在线卫星影像图层并整屏或框选截图，自动将 GCJ-02 偏移坐标纠偏为 **WGS-84 经纬度包围盒**与逐像素 GSD，无缝传入变化监测与高级应用。
- **内置案例演示**：包含 `LEVIR-CD+` 新增建筑对比、上海南汇临港海岸开发（2016 → 2019 Landsat 8）、鄱阳湖北部出湖水道演变（1995 → 2013 Landsat 5/8）。

---

## 快速启动

### 1. 准备运行环境
1. 安装主服务虚拟环境（PyTorch / FastAPI / Transformers）：
   ```sh
   python3 -m venv .venv
   .venv/bin/pip install -r requirements.txt
   ```
2. （可选，启用 PaddleRS 模型）准备独立的 `paddlers_env` Python 3.9 环境并安装 `paddlepaddle==2.6.2`、`fastapi`、`uvicorn`、`Pillow`、`numpy`、`scipy`。
3. 准备模型权重至 `weights/` 目录（由于单个权重超过 GitHub 100 MB 限制，仓库默认忽略 `weights/`、`paddlers_env/` 与 `.venv/`）：
   - `weights/changeformer_v6_levir.pt` 与 `weights/paddlers/changeformer_v6_levir.pdparams`：可用 [prepare_changeformer.py](prepare_changeformer.py) 从上游 LEVIR-CD checkpoint 转换验证。
   - `weights/paddlers/bit_levircd.pdparams`、`weights/paddlers/factseg_isaid.pdparams`。
   - `weights/paddlers_static/{deeplabv3p_rsseg_rgb_static,ppyolo_rsod_static,resnet50_vd_ucmerced_static}`。
   - （可选）若启用 SAM 2.1 Tiny 修边，可将环境变量 `TERRA_SAM_HOME` 指向包含 `vendor/sam2`、`vendor/sam2-deps` 与 `models/sam2.1_hiera_tiny.pt`（或 `weights/sam2.1_hiera_tiny.pt`）的目录。

### 2. 启动与重启服务
```sh
# 前台一键启动主服务 (:8754) + PaddleRS 微服务 (:8755)
./start.sh

# 重启脚本（自动优雅清理旧端口进程后再启动）
./restart.sh           # 前台重启
./restart.sh -d        # 后台重启，日志写至 /tmp/terra_restart.log 并等待端口就绪
./restart.sh --stop    # 仅停止主服务与 PaddleRS 微服务
```

启动后访问：
- 主工作台：<http://127.0.0.1:8754>
- 高级应用：<http://127.0.0.1:8754/advanced.html>
- PaddleRS 健康检查：<http://127.0.0.1:8755/paddlers/status>

> 启动脚本默认将 `OMP_NUM_THREADS`、`MKL_NUM_THREADS`、`OPENBLAS_NUM_THREADS`、`VECLIB_MAXIMUM_THREADS`、`CPU_NUM` 限制为 `4`，控制本机 CPU 占用。

---

## 目录概览

```text
terra/
├── server.py                  # 主 FastAPI 服务 (:8754)，模型目录、推理调度与 PaddleRS 代理
├── paddlers_svc.py            # PaddleRS 独立推理微服务 (:8755)
├── advanced.py                # 高级应用路由：SegFormer 分块、SAM 2 修边与语义变化联判
├── change_detection.py        # 变化检测核心：滑窗拼接、轮廓多边形提取与 Otsu 阈值
├── prepare_changeformer.py    # ChangeFormer V6 权重转换与 PyTorch/Paddle 数值一致性校验脚本
├── start.sh / restart.sh      # 双服务启动、停服与重启脚本
├── requirements.txt           # 主服务 Python 依赖
├── models/                    # PyTorch / HF 推理封装
├── paddlers_models/           # PaddleRS 动态图网络定义 (BIT / ChangeFormer / FactSeg)
├── dist/                      # 原生 Web 前端静态资源、页面与样例影像
├── tests/                     # Python 单元测试与 Node 前端核心工具测试
└── docs/DEVELOPMENT.md        # 开发者与架构文档
```

---

## 测试

```sh
# Python 单元测试（14 项）
.venv/bin/python -m unittest discover -s tests -v

# 前端核心数学/坐标/GeoJSON/CSV 工具测试（5 项）
node --test tests/change-utils.test.mjs
```
