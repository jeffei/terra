import {backendRun,canvasFor} from './engine.js?v=11';
import {originalRegions, colorMask, csvCell, formatPhysicalArea, buildGeoJsonFeatureCollection} from './change-utils.mjs?v=2';
import {renderMapStudio, destroyMapStudio} from './map-view.js?v=13';
const root=document.querySelector('#workbench');
const caseView=document.querySelector('#case-showcase');
function setActiveNav(selector){
  document.querySelectorAll('header nav > *').forEach(n=>n.classList.remove('on'));
  const target=document.querySelector(selector);
  if(target)target.classList.add('on');
}
function showHome(scrollTop=true){
  destroyMapStudio();
  root.hidden=true;
  if(caseView)caseView.hidden=true;
  document.querySelector('main').hidden=false;
  setActiveNav('header nav a[href="#top"]');
  if(scrollTop)window.scrollTo(0,0);
}
const names=['变化监测','地物分类','目标检测','场景识别','🛰 卫星地图'];
let models=[[],[],[],[]], modelCatalog=[];
let stagedCdImages=[null,null], stagedCdFiles=[null,null];
let mapSavedCenter={lat:30.8975,lng:121.9330,zoom:13};
let mapDefaultTarget='task-1';
const samples=[
[
  {name:'LEVIR-CD · 建筑新增变化 ① (前期→后期)',dates:['前期 T1','后期 T2'],gsdMeters:0.5,files:['assets/samples/levir_00_pre.jpg','assets/samples/levir_00_post.jpg']},
  {name:'LEVIR-CD · Test50 典型片区 (GeoView)',dates:['前期 T1','后期 T2'],gsdMeters:0.5,files:['assets/samples/geoview/levircd_test50_t1.png','assets/samples/geoview/levircd_test50_t2.png']},
  {name:'LEVIR-CD · 建筑变化 ② (前期→后期)',dates:['前期 T1','后期 T2'],gsdMeters:0.5,files:['assets/samples/levir_02_pre.jpg','assets/samples/levir_02_post.jpg']},
  {name:'LEVIR-CD · 纯林地无建筑对照 (零误报验证)',dates:['前期 T1','后期 T2'],gsdMeters:0.5,files:['assets/samples/levir_01_pre.jpg','assets/samples/levir_01_post.jpg']},
  {name:'AirChange · 航拍建筑变化 (GeoView)',dates:['前期 T1','后期 T2'],files:['assets/samples/geoview/airchange_Archieve_t1.png','assets/samples/geoview/airchange_Archieve_t2.png']},
  {name:'鄱阳湖北部出湖水道 · 1995 → 2013',dates:['1995-12-07','2013-12-24'],files:['assets/samples/poyang_tm5_1995341.jpg','assets/samples/poyang_oli_2013358.jpg']},
  {name:'上海南汇海岸 · 2016 → 2019',dates:['2016-07-20','2019-07-29'],files:['assets/shanghai-2016.jpg','assets/shanghai-2019.jpg']}
],
[
  {name:'iSAID · 港口码头与停泊船舶 (FactSeg 推荐)',files:['assets/samples/geoview/harbor_harbor70.png']},
  {name:'iSAID · 机场停机坪与飞机 (FactSeg 推荐)',files:['assets/samples/geoview/airplane_airplane23.png']},
  {name:'LoveDA · 城市建成区与水系 (SegFormer 推荐)',files:['assets/samples/urban.jpg']},
  {name:'LoveDA · 城乡农田水网 (SegFormer 推荐)',files:['assets/samples/farmland.jpg']},
  {name:'RSSEG · Landsat 8 云雪水体场景 ① (DeepLabV3+ 推荐)',files:['assets/samples/geoview/rsseg_1_LC81180602014116LGN00_29_photo.png']},
  {name:'RSSEG · Landsat 8 云雪水体场景 ② (DeepLabV3+ 推荐)',files:['assets/samples/geoview/rsseg_2_LC80470252014226LGN00_11_photo.png']}
],
[
  {name:'RSOD · 工业储油罐区 (PP-YOLO 推荐)',files:['assets/samples/geoview/storagetanks_storagetanks08.png']},
  {name:'RSOD · 城市立交枢纽 (PP-YOLO 推荐)',files:['assets/samples/geoview/overpass_overpass56.png']},
  {name:'RSOD · 校园操场航拍 (PP-YOLO 推荐)',files:['assets/samples/geoview/playground_de.jpg']},
  {name:'机场停机坪飞机群 · 高分航空影像',files:['assets/samples/geoview/airplane_airplane23.png']}
],
[
  {name:'UC Merced · 机场飞机 (GeoView)',files:['assets/samples/geoview/airplane_airplane23.png']},
  {name:'UC Merced · 港口泊位 (GeoView)',files:['assets/samples/geoview/harbor_harbor70.png']},
  {name:'UC Merced · 储油罐区 (GeoView)',files:['assets/samples/geoview/storagetanks_storagetanks08.png']},
  {name:'UC Merced · 立交桥 (GeoView)',files:['assets/samples/geoview/overpass_overpass56.png']},
  {name:'UC Merced · 农田耕地 (GeoView)',files:['assets/samples/geoview/agricultural_agricultural38.png']},
  {name:'UC Merced · 河流水系 (GeoView)',files:['assets/samples/geoview/river_river62.png']},
  {name:'UC Merced · 城市建筑群 (GeoView)',files:['assets/samples/geoview/buildings_buildings37.png']}
]];
let task=0,images=[],files=[],loading=false,revision=0,output=null,downloadUrls=[],inputRevisions=[];
const el=id=>document.getElementById(id);
function htmlText(value) {
  return String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
}
let lightboxDialog = null;

function openImageLightbox(items, startIndex = 0) {
  const validItems = items.filter(it => it && it.img);
  if (!validItems.length) return;

  if (!lightboxDialog) {
    lightboxDialog = document.createElement('dialog');
    lightboxDialog.id = 'img-lightbox';
    lightboxDialog.className = 'img-lightbox';
    document.body.append(lightboxDialog);
  }

  let tempUrls = [];
  const resolveUrl = (img) => {
    if (img.uploadFile) {
      const u = URL.createObjectURL(img.uploadFile);
      tempUrls.push(u);
      return u;
    }
    return img.src;
  };
  const resolved = validItems.map(it => ({
    label: it.label,
    filename: it.filename || '',
    w: it.img.naturalWidth || it.img.width || 0,
    h: it.img.naturalHeight || it.img.height || 0,
    src: resolveUrl(it.img),
  }));

  let mode = 'single'; // 'single' | 'side-by-side'
  let activeIdx = Math.max(0, Math.min(resolved.length - 1, startIndex));
  let zoom = 1;
  let tx = 0;
  let ty = 0;

  const canCompare = resolved.length >= 2;
  lightboxDialog.innerHTML = `
    <div class="lightbox-header">
      <div class="lightbox-title-wrap">
        <span class="ready-badge">🔍 输入影像放大查看</span>
        <div class="lightbox-meta" id="lb-meta"></div>
      </div>
      <div class="lightbox-header-right">
        ${canCompare ? `
          <div class="cd-mode-tabs" id="lb-mode-tabs">
            <button type="button" class="cd-mode-btn" data-lb-idx="0">前期 (T1)</button>
            <button type="button" class="cd-mode-btn" data-lb-idx="1">后期 (T2)</button>
            <button type="button" class="cd-mode-btn" data-lb-side="1">双图同步放大</button>
          </div>
        ` : ''}
        <button type="button" class="lightbox-close" id="lb-close" aria-label="关闭放大窗口">×</button>
      </div>
    </div>
    <div class="lightbox-toolbar">
      <div class="lightbox-zoom-group">
        <button type="button" class="cd-btn-pill" id="lb-zoom-out">－ 缩小</button>
        <span class="lightbox-zoom-val" id="lb-zoom-val">100%</span>
        <button type="button" class="cd-btn-pill" id="lb-zoom-in">＋ 放大</button>
        <button type="button" class="cd-btn-pill" id="lb-zoom-fit">适应窗口</button>
        <button type="button" class="cd-btn-pill" id="lb-zoom-1x">1:1 原始像素</button>
      </div>
      <span class="lightbox-hint">滚轮缩放（25%–500%）· 鼠标拖拽平移 · 双击切换 200% · Esc 关闭</span>
    </div>
    <div class="lightbox-stage" id="lb-stage"></div>
  `;

  const metaEl = lightboxDialog.querySelector('#lb-meta');
  const stageEl = lightboxDialog.querySelector('#lb-stage');
  const zoomValEl = lightboxDialog.querySelector('#lb-zoom-val');

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    tempUrls.forEach(u => { try { URL.revokeObjectURL(u); } catch {} });
    tempUrls = [];
  };

  const applyTransform = () => {
    const pct = Math.round(zoom * 100);
    zoomValEl.textContent = `${pct}%`;
    stageEl.querySelectorAll('.lightbox-img').forEach(img => {
      img.style.transform = `translate(${tx}px, ${ty}px) scale(${zoom})`;
    });
    stageEl.classList.toggle('is-zoomed', zoom > 1.01);
  };

  const resetView = () => {
    zoom = 1;
    tx = 0;
    ty = 0;
    applyTransform();
  };

  const setZoom = (nextZoom) => {
    zoom = Math.max(0.25, Math.min(5, nextZoom));
    if (zoom <= 1) { tx = 0; ty = 0; }
    applyTransform();
  };

  const setNativePixelZoom = () => {
    const cur = resolved[activeIdx];
    const imgEl = stageEl.querySelector('.lightbox-img');
    if (!cur || !imgEl || !cur.w) { setZoom(1); return; }
    // Calculate ratio between natural width and rendered base width at scale=1
    const baseW = imgEl.clientWidth || cur.w;
    const targetScale = baseW > 0 ? cur.w / baseW : 1;
    tx = 0;
    ty = 0;
    setZoom(Math.max(0.25, Math.min(5, targetScale)));
  };

  const renderStage = () => {
    stageEl.replaceChildren();
    stageEl.classList.toggle('is-side-by-side', mode === 'side-by-side');

    if (canCompare) {
      lightboxDialog.querySelectorAll('#lb-mode-tabs button').forEach(b => {
        const isSide = b.dataset.lbSide === '1';
        const active = mode === 'side-by-side' ? isSide : (!isSide && Number(b.dataset.lbIdx) === activeIdx);
        b.classList.toggle('active', active);
      });
    }

    if (mode === 'side-by-side' && canCompare) {
      metaEl.innerHTML = `<strong>双时相输入同步检视</strong><span>T1: ${htmlText(resolved[0].filename)} (${resolved[0].w}×${resolved[0].h}) · T2: ${htmlText(resolved[1].filename)} (${resolved[1].w}×${resolved[1].h})</span>`;
      [0, 1].forEach(idx => {
        const item = resolved[idx];
        const pane = document.createElement('div');
        pane.className = 'lightbox-pane';
        pane.innerHTML = `<div class="lightbox-pane-head"><span>${item.label}</span><small>${item.w} × ${item.h} px</small></div><div class="lightbox-pane-viewport"><img class="lightbox-img" src="${item.src}" alt="${item.label}" draggable="false"></div>`;
        stageEl.append(pane);
      });
    } else {
      const item = resolved[activeIdx];
      metaEl.innerHTML = `<strong>${item.label}</strong><span>${htmlText(item.filename)} · ${item.w} × ${item.h} px</span>`;
      const pane = document.createElement('div');
      pane.className = 'lightbox-pane single';
      pane.innerHTML = `<div class="lightbox-pane-viewport"><img class="lightbox-img" src="${item.src}" alt="${item.label}" draggable="false"></div>`;
      stageEl.append(pane);
    }
    applyTransform();
  };

  if (canCompare) {
    lightboxDialog.querySelectorAll('#lb-mode-tabs button').forEach(b => {
      b.onclick = () => {
        if (b.dataset.lbSide === '1') {
          mode = 'side-by-side';
        } else {
          mode = 'single';
          activeIdx = Number(b.dataset.lbIdx);
        }
        resetView();
        renderStage();
      };
    });
  }

  lightboxDialog.querySelector('#lb-zoom-in').onclick = () => setZoom(zoom * 1.25);
  lightboxDialog.querySelector('#lb-zoom-out').onclick = () => setZoom(zoom / 1.25);
  lightboxDialog.querySelector('#lb-zoom-fit').onclick = resetView;
  lightboxDialog.querySelector('#lb-zoom-1x').onclick = setNativePixelZoom;
  lightboxDialog.querySelector('#lb-close').onclick = () => lightboxDialog.close();

  // Wheel zoom
  stageEl.onwheel = (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoom(zoom * factor);
  };

  // Drag to pan (synchronized across both panes in side-by-side mode)
  let panning = false;
  let panStart = { x: 0, y: 0, tx: 0, ty: 0 };
  stageEl.onpointerdown = (e) => {
    if (e.button !== 0) return;
    panning = true;
    panStart = { x: e.clientX, y: e.clientY, tx, ty };
    stageEl.classList.add('is-panning');
    stageEl.setPointerCapture(e.pointerId);
  };
  stageEl.onpointermove = (e) => {
    if (!panning) return;
    tx = panStart.tx + (e.clientX - panStart.x);
    ty = panStart.ty + (e.clientY - panStart.y);
    applyTransform();
  };
  const stopPan = (e) => {
    if (!panning) return;
    panning = false;
    stageEl.classList.remove('is-panning');
    try { stageEl.releasePointerCapture(e.pointerId); } catch {}
  };
  stageEl.onpointerup = stopPan;
  stageEl.onpointercancel = stopPan;

  // Double-click toggle fit <-> 200%
  stageEl.ondblclick = () => {
    if (zoom > 1.2) resetView();
    else { tx = 0; ty = 0; setZoom(2); }
  };

  const onKey = (e) => {
    if (!lightboxDialog.open) return;
    if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom(zoom * 1.25); }
    else if (e.key === '-') { e.preventDefault(); setZoom(zoom / 1.25); }
    else if (e.key === '0') { e.preventDefault(); resetView(); }
    else if (canCompare && e.key === 'ArrowLeft') { mode = 'single'; activeIdx = 0; resetView(); renderStage(); }
    else if (canCompare && e.key === 'ArrowRight') { mode = 'single'; activeIdx = 1; resetView(); renderStage(); }
  };
  window.addEventListener('keydown', onKey);

  lightboxDialog.onclose = cleanup;
  lightboxDialog.onclick = (e) => {
    if (e.target === lightboxDialog) lightboxDialog.close();
  };

  renderStage();
  if (!lightboxDialog.open) lightboxDialog.showModal();
}

window.openPreviewLightbox = (img, label, filename) => {
  openImageLightbox([{ img, label, filename }], 0);
};

function updateUploadBoxes() {
  const container = root.querySelector('.uploads');
  if (!container) return;
  const count = (task === 0 ? 2 : 1);
  const labels = task === 0 ? ['前期影像 (T1)', '后期影像 (T2)'] : ['待分析影像'];

  container.replaceChildren();

  for (let i = 0; i < count; i++) {
    const box = document.createElement('div');
    const hasImage = Boolean(images[i]);
    box.className = `upload-box ${hasImage ? 'has-file' : ''}`;

    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/jpeg,image/png,image/webp';
    fileInput.dataset.input = String(i);
    fileInput.onchange = async () => {
      if (loading) return;
      const file = fileInput.files[0];
      if (!file) return;
      const token = revision;
      const slotToken = (inputRevisions[i] || 0) + 1;
      inputRevisions[i] = slotToken;
      images[i] = null; files[i] = null;
      clearOutput();
      updateControls();
      if (file.size > 20 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        status('请选择不超过 20 MB 的 JPG、PNG 或 WebP 文件。', true);
        return;
      }
      const url = URL.createObjectURL(file);
      try {
        const im = await imageFrom(url);
        if (token !== revision || slotToken !== inputRevisions[i]) return;
        im.uploadFile = file;
        images[i] = im;
        files[i] = file.name;
        clearOutput();
        status('影像已就绪。');
        updateControls();
      } catch (e) {
        status(e.message, true);
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    if (hasImage) {
      const head = document.createElement('div');
      head.className = 'upload-box-head';
      head.innerHTML = `
        <span class="upload-box-label">${labels[i]}</span>
        <span class="upload-box-tag">已装载</span>
      `;

      const content = document.createElement('div');
      content.className = 'upload-box-content';

      const thumbWrap = document.createElement('button');
      thumbWrap.type = 'button';
      thumbWrap.className = 'upload-thumb-wrap';
      thumbWrap.title = '点击弹窗放大查看原图';
      thumbWrap.setAttribute('aria-label', `放大查看 ${labels[i]}`);
      const thumb = document.createElement('img');
      thumb.className = 'upload-thumb';
      if (images[i].uploadFile) {
        const tempThumbUrl = URL.createObjectURL(images[i].uploadFile);
        thumb.onload = () => URL.revokeObjectURL(tempThumbUrl);
        thumb.src = tempThumbUrl;
      } else {
        thumb.src = images[i].src;
      }
      thumb.alt = labels[i];
      const zoomBadge = document.createElement('span');
      zoomBadge.className = 'upload-thumb-zoom';
      zoomBadge.textContent = '🔍';
      thumbWrap.append(thumb, zoomBadge);

      const openZoom = (e) => {
        if (e) e.stopPropagation();
        const items = [];
        let startIdx = 0;
        for (let k = 0; k < count; k++) {
          if (images[k]) {
            if (k === i) startIdx = items.length;
            items.push({ img: images[k], label: labels[k], filename: files[k] });
          }
        }
        openImageLightbox(items, startIdx);
      };
      thumbWrap.onclick = openZoom;

      const geoInfo = images[i].sourceInfo?.geoMeta;
      const geoSummary = geoInfo?.center
        ? `WGS-84 · ${geoInfo.center.lat.toFixed(4)}°, ${geoInfo.center.lng.toFixed(4)}° (~${geoInfo.gsdMetersX.toFixed(2)} m/px)`
        : (geoInfo?.gsdMetersX ? `标称分辨率 · ${geoInfo.gsdMetersX} m/px` : '');
      const meta = document.createElement('div');
      meta.className = 'upload-meta-info';
      meta.innerHTML = `
        <span class="upload-filename" title="${htmlText(files[i])}">${htmlText(files[i])}</span>
        <span class="upload-dimensions">${images[i].naturalWidth} × ${images[i].naturalHeight} px</span>
        ${task === 0 ? '<span class="upload-dimensions">采集日期 · ' + (images[i].sourceInfo?.acquisitionDate || '待核实') + '</span>' : ''}
        ${geoSummary ? '<span class="upload-dimensions geo-tag">' + htmlText(geoSummary) + '</span>' : ''}
        <div class="upload-actions">
          <button type="button" class="upload-action-btn zoom-btn">放大查看</button>
          <button type="button" class="upload-action-btn change-btn">更换文件</button>
          <button type="button" class="upload-action-btn danger remove-btn">移除</button>
        </div>
      `;

      meta.querySelector('.zoom-btn').onclick = openZoom;
      meta.querySelector('.change-btn').onclick = (e) => {
        e.stopPropagation();
        fileInput.click();
      };
      meta.querySelector('.remove-btn').onclick = (e) => {
        e.stopPropagation();
        if (loading) return;
        images[i] = null;
        files[i] = null;
        clearOutput();
        updateControls();
      };

      content.append(thumbWrap, meta);
      box.append(head, content, fileInput);
    } else {
      const empty = document.createElement('div');
      empty.className = 'upload-box-empty';
      empty.innerHTML = `
        <div class="upload-box-label" style="margin-bottom:4px">${labels[i]}</div>
        <span>+ 点击上传影像文件</span>
        <small>支持 JPG / PNG / WebP（≤ 20 MB）</small>
      `;
      empty.onclick = () => fileInput.click();
      box.append(empty, fileInput);
    }

    container.append(box);
  }
}

function getEffectiveGeoMeta() {
  const base = images[1]?.sourceInfo?.geoMeta || images[0]?.sourceInfo?.geoMeta || null;
  const gsdVal = parseFloat(el('gsd-input')?.value || '');
  const hasManualGsd = Number.isFinite(gsdVal) && gsdVal > 0;
  if (!base && !hasManualGsd) return null;
  if (base && !hasManualGsd) return base;
  if (base) {
    const manualChanged = Math.abs(gsdVal - base.gsdMetersX) > 1e-3;
    return {
      ...base,
      gsdMetersX: manualChanged ? gsdVal : base.gsdMetersX,
      gsdMetersY: manualChanged ? gsdVal : base.gsdMetersY,
      calibrated: true,
    };
  }
  return {
    crs: null,
    bounds: null,
    gsdMetersX: gsdVal,
    gsdMetersY: gsdVal,
    calibrated: true,
    sourceLabel: `手动标定分辨率 (${gsdVal} m/px · 无地理坐标)`,
  };
}

function syncGsdInputFromImages() {
  const gsdInput = el('gsd-input');
  if (!gsdInput) return;
  const base = images[1]?.sourceInfo?.geoMeta || images[0]?.sourceInfo?.geoMeta || null;
  if (base?.gsdMetersX > 0) {
    gsdInput.value = String(Number(base.gsdMetersX.toFixed(2)));
  } else if (!images.some(Boolean)) {
    gsdInput.value = '';
  }
}

function clearOutput() {
  output = null;
  const area = el('analysis-result');
  if (!area) return;
  area.replaceChildren();

  updateUploadBoxes();

  const requiredCount = (task === 0 ? 2 : 1);
  const readyCount = images.filter(Boolean).length;

  if (readyCount === requiredCount) {
    const card = document.createElement('div');
    card.className = 'ready-standby-card';

    const selectEl = el('model-select');
    const modelName = selectEl?.selectedOptions?.[0]?.textContent || models[task]?.[0]?.[1] || '当前所选模型';

    let specsHtml = '';
    if (task === 0) {
      const matchSize = images[0].naturalWidth === images[1].naturalWidth && images[0].naturalHeight === images[1].naturalHeight;
      const geo = getEffectiveGeoMeta();
      const geoText = geo?.bounds
        ? `WGS-84 坐标已绑定 · ~${((geo.gsdMetersX + geo.gsdMetersY) / 2).toFixed(2)} m/px`
        : (geo?.gsdMetersX ? `${geo.gsdMetersX} m/px · 可计算真实面积 (㎡/亩)` : '未标定（仅输出像素面积）');
      specsHtml = `
        <div class="ready-specs-grid">
          <div class="ready-spec-item">
            <span class="ready-spec-k">前期基准 (T1)</span>
            <b class="ready-spec-v" title="${htmlText(files[0])}">${htmlText(files[0])} (${images[0].naturalWidth}×${images[0].naturalHeight})</b>
          </div>
          <div class="ready-spec-item">
            <span class="ready-spec-k">后期现势 (T2)</span>
            <b class="ready-spec-v" title="${htmlText(files[1])}">${htmlText(files[1])} (${images[1].naturalWidth}×${images[1].naturalHeight})</b>
          </div>
          <div class="ready-spec-item">
            <span class="ready-spec-k">执行模型</span>
            <b class="ready-spec-v">${modelName}</b>
          </div>
          <div class="ready-spec-item">
            <span class="ready-spec-k">几何配准校验</span>
            <b class="ready-spec-v ${matchSize ? 'success' : 'warn'}">${matchSize ? '尺寸一致 · 配准待人工确认' : '尺寸不同 · 请先配准后上传'}</b>
          </div>
          <div class="ready-spec-item" style="grid-column:1/-1">
            <span class="ready-spec-k">空间坐标与物理面积标定</span>
            <b class="ready-spec-v ${geo ? 'success' : ''}">${geoText}</b>
          </div>
        </div>
      `;
    } else {
      specsHtml = `
        <div class="ready-specs-grid">
          <div class="ready-spec-item">
            <span class="ready-spec-k">待解译影像</span>
            <b class="ready-spec-v" title="${htmlText(files[0])}">${htmlText(files[0])} (${images[0].naturalWidth}×${images[0].naturalHeight})</b>
          </div>
          <div class="ready-spec-item">
            <span class="ready-spec-k">执行模型</span>
            <b class="ready-spec-v">${modelName}</b>
          </div>
        </div>
      `;
    }

    card.innerHTML = `
      <div class="ready-badge">● 影像材料已就绪</div>
      <h3>${task === 0 ? '双时相影像已装载 · 等待开始分析' : '遥感影像已装载 · 等待开始分析'}</h3>
      <p class="ready-desc">${task === 0 ? '已在左侧选择框载入前期基准与后期现势影像。请在左侧面板核对模型并点击「开始分析」运行检测。' : '影像已在左侧装载完毕，请在左侧面板点击「开始分析」运行检测。'}</p>
      ${specsHtml}
      <div class="ready-guide-box">
        <span class="ready-guide-arrow">←</span>
        <span>请在左侧面板确认模型配置，并点击<strong>「开始分析」</strong>启动解译</span>
      </div>
    `;

    area.append(card);
  } else {
    area.innerHTML = '<div class="empty-result"><span>◎</span><h3>等待分析影像</h3><p>在左侧选择示例材料或上传本地遥感影像后开始分析。</p></div>';
  }

  el('exports').hidden = true;
  downloadUrls.forEach(URL.revokeObjectURL);
  downloadUrls = [];
}
function imageFrom(url){return new Promise((resolve,reject)=>{let im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(Error('无法读取图片，请选择有效的 JPG、PNG 或 WebP。'));im.src=url})}
function status(text,error=false){el('run-status').textContent=text;el('run-status').classList.toggle('error',error)}
function updateControls(){
  const isReady = images.filter(Boolean).length === (task === 0 ? 2 : 1) && (task !== 0 || (images[0].naturalWidth === images[1].naturalWidth && images[0].naturalHeight === images[1].naturalHeight));
  const btn = el('run-analysis');
  if (btn) {
    btn.disabled = loading || !isReady;
    btn.classList.toggle('is-ready', isReady && !loading);
  }
}
async function loadSample(index){
  const token=++revision,s=samples[task][index];images=[];files=[];clearOutput();updateControls();status('正在载入样例…');
  try{
    const loaded=await Promise.all(s.files.map(imageFrom));if(token!==revision)return;
    const sampleGeo = s.gsdMeters ? {
      crs: null, bounds: null,
      gsdMetersX: s.gsdMeters, gsdMetersY: s.gsdMeters,
      calibrated: true,
      sourceLabel: `数据集标称分辨率 (${s.gsdMeters} m/px · 无地理坐标)`,
    } : null;
    loaded.forEach((image,i)=>{ image.sourceInfo = {type:'sample', sample:s.name, acquisitionDate:s.dates?.[i] || null, geoMeta: sampleGeo}; });
    images=loaded;files=s.files.map(url=>url.split('/').pop());syncGsdInputFromImages();clearOutput();status('样例已就绪。');
  }catch(e){if(token===revision)status(e.message,true)}
  if(token===revision)updateControls();
}
async function receiveMapCapture(payload) {
  const { file, dataUrl, filename, targetTask, slot, autoRun } = payload;
  const im = await imageFrom(dataUrl);
  im.uploadFile = file;
  im.sourceInfo = {type:'map_capture', layer:payload.layer, zoom:payload.zoom,
    captureCenter:payload.center, acquisitionDate:null, mode:payload.mode, geoMeta:payload.geoMeta || null};

  if (targetTask === 0) {
    stagedCdImages[slot] = im;
    stagedCdFiles[slot] = filename;
    task = 0;
    render({ restoreStagedCd: true });
    syncGsdInputFromImages();
    clearOutput();
    updateControls();
    const otherSlot = slot === 0 ? '后期影像 (T2)' : '前期影像 (T1)';
    const bothReady = Boolean(images[0] && images[1]);
    if (bothReady) {
      const sameSize = images[0].naturalWidth === images[1].naturalWidth && images[0].naturalHeight === images[1].naturalHeight;
      if (!sameSize) {
        status('已载入卫星截图，但两期尺寸不一致（建议使用整屏截图或相同框选尺寸）。', true);
      } else {
        const g0 = images[0].sourceInfo?.geoMeta?.bounds;
        const g1 = images[1].sourceInfo?.geoMeta?.bounds;
        const drifted = g0 && g1 && (Math.abs(g0.west - g1.west) > 0.002 || Math.abs(g0.north - g1.north) > 0.002);
        status(drifted
          ? '已装载两期地图影像（注意：两期截取经纬度范围有偏差，物理坐标以 T2 为准）。'
          : '已装载两期地图影像，已自动绑定 WGS-84 经纬度与地面分辨率，可直接开始分析。');
      }
    } else {
      status(`已载入${slot === 0 ? '前期 (T1)' : '后期 (T2)'}卫星截图（已绑定 WGS-84 坐标）；可再次点击「从卫星地图截取」截取${otherSlot}。`);
    }
    return;
  }

  task = targetTask;
  render();
  images = [im];
  files = [filename];
  clearOutput();
  updateControls();
  if (autoRun) {
    status('卫星截图已装载，正在启动 AI 解译…');
    await run();
  } else {
    status('卫星截图已装载，请确认模型后点击「开始分析」。');
  }
}

function render(opts = {}){
  destroyMapStudio();
  revision++;
  images=[];files=[];inputRevisions=[];

  const topHtml = '<div class="lab-top"><div><div class="eyebrow">遥感解译</div><h2>'+names[task]+' · '+(task===4?'在线卫星截取与分发':'解译工作台')+'</h2></div><button id="back-home" class="secondary">返回总览</button></div><div class="lab-tabs">'+names.map((name,i)=>'<button data-task="'+i+'" class="'+(i===task?'active':'')+'">'+name+'</button>').join('')+'</div>';

  if (task === 4) {
    setActiveNav('#navmap');
    root.innerHTML = topHtml + '<div id="map-studio-root"></div>';
    el('back-home').onclick=()=>showHome(true);
    root.querySelectorAll('[data-task]').forEach(b=>b.onclick=()=>{if(loading)return;task=Number(b.dataset.task);render()});
    renderMapStudio(el('map-studio-root'), {
      defaultTarget: mapDefaultTarget,
      savedCenter: mapSavedCenter,
      onCenterChange: (c) => { mapSavedCenter = c; },
      onSendToTask: (payload) => { receiveMapCapture(payload); },
    });
    return;
  }
  setActiveNav('header nav a[href="#caps"]');

  root.innerHTML=topHtml+'<div class="lab-grid"><section class="lab-config"><label for="model-select">选择模型</label><select id="model-select">'+models[task].map(([value,name])=>'<option value="'+value+'">'+name+'</option>').join('')+'</select><p class="model-note"></p><details class="method-list"><summary>其他机构方法 · 待接入评估</summary>'+methodList(task)+'</details><h3>示例材料</h3><div class="sample-list">'+samples[task].map((s,i)=>'<div class="sample-item"><button data-sample="'+i+'"><img src="'+s.files[0]+'" alt=""><span>'+s.name+'</span></button><span class="downloads">'+s.files.map((url,j)=>'<a href="'+url+'" download>下载'+(s.files.length>1?['前期','后期'][j]:'样例')+'</a>').join('')+'</span></div>').join('')+'</div><div class="upload-section-head"><h3>上传你的影像</h3><button type="button" id="open-map-picker" class="secondary map-pick-btn">🛰 从卫星地图截取</button></div><p class="meta">支持本地上传（JPG / PNG / WebP，≤ 20 MB）或直接从在线卫星地图截取区域，本机 CPU 推理。</p><div class="uploads"></div><button class="primary run" id="run-analysis" disabled>开始分析</button><p id="run-status" role="status" aria-live="polite"></p><p class="meta">PaddleRS 模型均已内置本地权重，无需等待在线下载；切换通用 HF 对比模型首次使用将拉取缓存。</p></section><section class="lab-output"><div class="result-title"><h3>分析结果</h3><span>后端 CPU 推理</span></div><div id="analysis-result"></div><div id="exports" hidden><button id="export-png" class="secondary">下载结果图 PNG</button><button id="export-json" class="secondary">下载结果 JSON</button></div></section></div><p class="asset-source">内置基准数据集 · LEVIR-CD+ / AirChange（变化检测）· iSAID / RSSEG / LoveDA（地物分类）· RSOD（目标检测）· UC Merced 21类（场景识别）· 参考 PaddleCV-SIG GeoView 架构。<a target="_blank" rel="noopener" href="https://github.com/PaddleCV-SIG/GeoView">查看 GeoView 项目 ↗</a></p>';
  const select = el('model-select');
  for (const option of select.options) {
    const info = modelCatalog.find(item => item.id === option.value);
    option.disabled = info?.available === false;
    if (option.disabled) option.textContent += '（暂不可用）';
    else if (info?.localCached === false) option.textContent += '（首次需联网下载）';
  }
  const preferredOption = [...select.options].find(option => !option.disabled && modelCatalog.find(item => item.id === option.value)?.localCached !== false)
    || [...select.options].find(option => !option.disabled);
  if (preferredOption) select.value = preferredOption.value;

  if (task === 0) {
    const controls = document.createElement('div');
    controls.innerHTML = `<label for="analysis-mode">分析方式</label>
      <select id="analysis-mode"><option value="preview">快速预览 · 长边最多 768 像素</option><option value="detail">精细分析 · 保留原分辨率（长边 ≤ 2048）</option></select>
      <label for="gsd-input" style="margin-top:12px">地面分辨率标定（米/像素，选填）</label>
      <input id="gsd-input" type="number" min="0.01" max="1000" step="0.01" placeholder="地图截取/LEVIR 自动带入，本地影像可手动输入（如 0.5）">
      <p class="meta">BIT 与 ChangeFormer V6 使用 256 像素重叠切片；卫星截图或填写地面分辨率后，自动输出 WGS-84 经纬度与物理面积（㎡/亩）。</p>
      <div id="cva-options" hidden><label for="cva-threshold">像素差阈值</label><select id="cva-threshold"><option value="cva-otsu">自动（Otsu）</option><option value="cva-fixed">固定（35）</option></select></div>
      <details><summary>模型接入状态</summary><div id="cd-model-status"></div></details>`;
    root.querySelector('.model-note').after(controls);
    for (const info of modelCatalog.filter(item => item.task === 0)) {
      const note = document.createElement('p'); note.className = 'meta';
      note.textContent = info.name + '：' + (info.unavailableReason || info.desc);
      el('cd-model-status').append(note);
    }
    if (opts.restoreStagedCd) {
      images = [stagedCdImages[0], stagedCdImages[1]];
      files = [stagedCdFiles[0], stagedCdFiles[1]];
      syncGsdInputFromImages();
    }
  }
  const modelSelect = el('model-select');
  const updateModelNote = () => {
    const info = modelCatalog.find(item => item.id === modelSelect.value);
    root.querySelector('.model-note').textContent = info?.desc || '';
    if (task === 0) el('cva-options').hidden = modelSelect.value !== 'cva-otsu';
  };
  updateModelNote();
  clearOutput();
  updateControls();
  el('back-home').onclick=()=>showHome(true);
  root.querySelectorAll('[data-task]').forEach(b=>b.onclick=()=>{if(loading)return;task=Number(b.dataset.task);render()});
  root.querySelectorAll('[data-sample]').forEach(b=>b.onclick=()=>{if(!loading)loadSample(Number(b.dataset.sample))});
  el('open-map-picker').onclick=()=>{
    if (loading) return;
    if (task === 0) {
      stagedCdImages = [images[0] || null, images[1] || null];
      stagedCdFiles = [files[0] || null, files[1] || null];
      mapDefaultTarget = images[0] && !images[1] ? 'task-0-t2' : 'task-0-t1';
    } else {
      mapDefaultTarget = `task-${task}`;
    }
    task = 4;
    render();
  };
  el('model-select').onchange=()=>{clearOutput();updateModelNote();status('模型已切换，请重新分析。')};
  if(task===0){
    el('analysis-mode').onchange=()=>clearOutput();
    el('cva-threshold').onchange=()=>clearOutput();
    el('gsd-input').oninput=()=>{ if(!output) clearOutput(); };
  }
  el('run-analysis').onclick=run;
  el('export-png').onclick=()=>output.canvas.toBlob(blob=>download(blob,'analysis.png'));
  el('export-json').onclick=()=>download(new Blob([JSON.stringify(output.data,null,2)],{type:'application/json'}),'analysis.json');
}
function download(blob,name){if(!blob)return;const url=URL.createObjectURL(blob);downloadUrls.push(url);const a=document.createElement('a');a.href=url;a.download=name;a.click()}
async function renderChangeDetectionSuite(area, result, images, files) {
  const preImg = images[0];
  const postImg = images[1];
  const origW = postImg.naturalWidth;
  const origH = postImg.naturalHeight;
  const geoMeta = result.data.geoMeta || null;
  const regions = originalRegions(result.data, origW, origH, geoMeta);

  const preCanvas = canvasFor(preImg, 640);
  const postCanvas = canvasFor(postImg, 640);
  const resCanvas = result.canvas;
  const scale = preCanvas.width / origW;

  const auditState = {};
  const auditStorageKey = 'terra-change-audit-v2:' + result.data.auditKey;
  regions.forEach(r => {
    auditState[r.id] = { status: 'unverified', note: '' };
  });

  let restored = false;
  try {
    const saved = JSON.parse(localStorage.getItem(auditStorageKey) || localStorage.getItem('terra-change-audit-v1') || 'null');
    if (saved?.key === result.data.auditKey) {
      for (const region of regions) {
        const record = saved.records?.[region.id];
        if (record && ['unverified','confirmed','false_positive','uncertain'].includes(record.status)) {
          auditState[region.id] = {status: record.status, note: String(record.note || '').slice(0,2000)};
          restored = true;
        }
      }
    }
  } catch {}
  function saveAudit() {
    try {localStorage.setItem(auditStorageKey, JSON.stringify({key:result.data.auditKey,records:auditState})); return true;}
    catch {return false;}
  }

  let maskImg = null;
  if (result.data.mask_image) {
    try {
      const source = await imageFrom(result.data.mask_image);
      const mask = document.createElement('canvas');
      mask.width = source.naturalWidth; mask.height = source.naturalHeight;
      const context = mask.getContext('2d'); context.drawImage(source, 0, 0);
      const rgba = context.getImageData(0, 0, mask.width, mask.height);
      colorMask(rgba.data); context.putImageData(rgba, 0, 0);
      maskImg = document.createElement('canvas'); maskImg.width = origW; maskImg.height = origH;
      const originalContext = maskImg.getContext('2d'); originalContext.imageSmoothingEnabled = false;
      originalContext.drawImage(mask, 0, 0, origW, origH);
    } catch {}
  }

  let activeMode = 'sync'; // 'curtain' | 'sync' | 'blink' | 'overlay'
  let curtainPct = 50;
  let curtainInverted = false;
  let syncPin = null;
  let overlayOpacity = 65;
  let overlayStyle = 'fill'; // 'fill' | 'outline' | 'boxes' | 'clean'
  let blinkSpeed = 500;
  let blinkTimer = null;
  let blinkIsPost = false;
  let blinkPlaying = true;
  let currentFilter = 'all', currentPage = 0;
  const pageSize = 20;
  let focusedId = null;
  let focusTimer = null;

  const suite = document.createElement('div');
  suite.className = 'cd-suite';

  // 1. Top Bar
  const topBar = document.createElement('div');
  topBar.className = 'cd-topbar';

  const heading = document.createElement('h3');
  heading.textContent = result.summary;

  const modeTabs = document.createElement('div');
  modeTabs.className = 'cd-mode-tabs';
  const modes = [
    { id: 'curtain', label: '卷帘对比 (Swipe)' },
    { id: 'sync',    label: '三联联动 (3-View)' },
    { id: 'blink',   label: '频闪交替 (Blink)' },
    { id: 'overlay', label: '图层透明度 (Overlay)' },
  ];

  // 2. Subbar (Contextual controls)
  const subBar = document.createElement('div');
  subBar.className = 'cd-subbar';

  // 3. Stage Card
  const stageCard = document.createElement('div');
  stageCard.className = 'cd-stage-card';

  function renderFocusReticleIfAny(parentBox) {
    parentBox.querySelectorAll('.cd-focus-reticle').forEach(el => el.remove());
    if (!focusedId) return;
    const r = regions.find(x => x.id === focusedId);
    if (!r) return;

    const rx = (r.xmin / origW) * 100;
    const ry = (r.ymin / origH) * 100;
    const rw = (r.width / origW) * 100;
    const rh = (r.height / origH) * 100;

    const reticle = document.createElement('div');
    reticle.className = 'cd-focus-reticle';
    reticle.style.left = `${rx}%`;
    reticle.style.top = `${ry}%`;
    reticle.style.width = `${rw}%`;
    reticle.style.height = `${rh}%`;
    parentBox.append(reticle);
  }

  function focusRegion(regionId) {
    focusedId = regionId;
    const r = regions.find(x => x.id === regionId);
    if (r) {
      if (activeMode === 'curtain') {
        curtainPct = Math.round((r.center[0] / origW) * 100);
      } else if (activeMode === 'sync') {
        syncPin = {
          u: r.center[0] / origW,
          v: r.center[1] / origH,
          x: r.center[0],
          y: r.center[1]
        };
      }
    }
    renderActiveStage();
    stageCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    document.querySelectorAll('.cd-card').forEach(c => {
      c.classList.toggle('focused', Number(c.dataset.id) === regionId);
    });

    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      focusedId = null;
      document.querySelectorAll('.cd-focus-reticle').forEach(el => el.remove());
      document.querySelectorAll('.cd-card').forEach(c => c.classList.remove('focused'));
    }, 4000);
  }

  function renderCurtainStage() {
    stageCard.replaceChildren();
    const curtainBox = document.createElement('div');
    curtainBox.className = 'cd-curtain-view';
    curtainBox.style.aspectRatio = `${preCanvas.width} / ${preCanvas.height}`;

    const bottomCanvas = curtainInverted ? postCanvas : preCanvas;
    const topSource = curtainInverted ? preCanvas : resCanvas;

    const bottomEl = document.createElement('canvas');
    bottomEl.className = 'cd-curtain-bottom';
    bottomEl.width = preCanvas.width;
    bottomEl.height = preCanvas.height;
    bottomEl.getContext('2d').drawImage(bottomCanvas, 0, 0);

    const topWrap = document.createElement('div');
    topWrap.className = 'cd-curtain-top';
    topWrap.style.clipPath = `inset(0 0 0 ${curtainPct}%)`;

    const topEl = document.createElement('canvas');
    topEl.className = 'cd-curtain-top-canvas';
    topEl.width = preCanvas.width;
    topEl.height = preCanvas.height;
    topEl.getContext('2d').drawImage(topSource, 0, 0);
    topWrap.append(topEl);

    const divider = document.createElement('div');
    divider.className = 'cd-curtain-divider';
    divider.style.left = `${curtainPct}%`;

    const handle = document.createElement('div');
    handle.className = 'cd-curtain-handle';
    handle.textContent = '◀ 卷帘滑动 ▶';
    divider.append(handle);

    const badgeLeft = document.createElement('span');
    badgeLeft.className = 'cd-curtain-badge left';
    badgeLeft.textContent = curtainInverted ? '后期现势 (T2)' : '前期基准 (T1)';

    const badgeRight = document.createElement('span');
    badgeRight.className = 'cd-curtain-badge right';
    badgeRight.textContent = curtainInverted ? '前期基准 (T1)' : '后期现势 + 变化解译 (T2)';

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.value = String(curtainPct);
    slider.className = 'cd-curtain-slider';
    slider.setAttribute('aria-label', '卷帘对比滑动条');

    const updateSplit = (pct) => {
      curtainPct = Math.max(0, Math.min(100, Math.round(pct)));
      slider.value = String(curtainPct);
      divider.style.left = `${curtainPct}%`;
      topWrap.style.clipPath = `inset(0 0 0 ${curtainPct}%)`;
    };

    slider.oninput = () => updateSplit(Number(slider.value));

    let isDragging = false;
    const onPointerMove = (e) => {
      if (!isDragging) return;
      const rect = curtainBox.getBoundingClientRect();
      if (rect.width > 0) {
        const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        updateSplit((x / rect.width) * 100);
      }
    };
    const onPointerUp = () => {
      if (isDragging) {
        isDragging = false;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
      }
    };

    curtainBox.onpointerdown = (e) => {
      isDragging = true;
      const rect = curtainBox.getBoundingClientRect();
      if (rect.width > 0) {
        const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        updateSplit((x / rect.width) * 100);
      }
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
    };

    curtainBox.append(bottomEl, topWrap, divider, badgeLeft, badgeRight, slider);
    stageCard.append(curtainBox);
    renderFocusReticleIfAny(curtainBox);
  }

  function renderSyncStage() {
    stageCard.replaceChildren();
    const grid = document.createElement('div');
    grid.className = 'cd-sync-grid';

    const panels = [
      { title: '① 前期基准影像 (T1)', canvas: preCanvas },
      { title: '② 后期现势影像 (T2)', canvas: postCanvas },
      { title: '③ 变化图斑与解译 (T1+T2)', canvas: resCanvas },
    ];

    const crosshairCanvases = [];
    const hudList = [];

    function drawAllCrosshairs(u, v) {
      crosshairCanvases.forEach(c => {
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, c.width, c.height);

        // 1. Draw pinned target if active
        if (syncPin) {
          const px = syncPin.u * c.width;
          const py = syncPin.v * c.height;

          ctx.strokeStyle = '#5be1e9';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(0, py); ctx.lineTo(c.width, py);
          ctx.moveTo(px, 0); ctx.lineTo(px, c.height);
          ctx.stroke();

          ctx.setLineDash([]);
          ctx.strokeStyle = '#5be1e9';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(px, py, 11, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = '#0a1824ee';
          ctx.fillRect(px + 12, py - 12, 85, 20);
          ctx.strokeStyle = '#5be1e9';
          ctx.strokeRect(px + 12, py - 12, 85, 20);
          ctx.fillStyle = '#6de6e9';
          ctx.font = 'bold 10px monospace';
          ctx.fillText(`📍[${syncPin.x}, ${syncPin.y}]`, px + 16, py + 2);
        }

        // 2. Draw hover crosshair
        if (u !== null && v !== null) {
          const cx = u * c.width;
          const cy = v * c.height;

          ctx.strokeStyle = '#ffe082';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(0, cy); ctx.lineTo(c.width, cy);
          ctx.moveTo(cx, 0); ctx.lineTo(cx, c.height);
          ctx.stroke();

          ctx.setLineDash([]);
          ctx.strokeStyle = '#ffe082';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.arc(cx, cy, 7, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = '#ffe082';
          ctx.beginPath();
          ctx.arc(cx, cy, 2, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      const coordText = u !== null
        ? `光标坐标：X: ${Math.round(u * origW)}, Y: ${Math.round(v * origH)} (点击锁定)`
        : (syncPin ? `已锁定坐标：X: ${syncPin.x}, Y: ${syncPin.y}` : '光标坐标：X: --, Y: --');
      hudList.forEach(h => h.textContent = coordText);
      const subCoord = document.getElementById('cd-sync-coord');
      if (subCoord) subCoord.textContent = coordText;
    }

    stageCard.drawAllCrosshairs = drawAllCrosshairs;

    panels.forEach((p) => {
      const panel = document.createElement('div');
      panel.className = 'cd-sync-panel';

      const head = document.createElement('div');
      head.className = 'cd-sync-panel-head';
      head.innerHTML = `<span>${p.title}</span><small style="color:#718f9e">${origW}×${origH}</small>`;

      const box = document.createElement('div');
      box.className = 'cd-sync-canvas-box';

      const baseC = document.createElement('canvas');
      baseC.width = preCanvas.width;
      baseC.height = preCanvas.height;
      baseC.getContext('2d').drawImage(p.canvas, 0, 0, baseC.width, baseC.height);

      const chC = document.createElement('canvas');
      chC.className = 'cd-crosshair-canvas';
      chC.width = preCanvas.width;
      chC.height = preCanvas.height;
      crosshairCanvases.push(chC);

      const hud = document.createElement('div');
      hud.className = 'cd-sync-hud';
      hud.textContent = syncPin ? `已锁定坐标：X: ${syncPin.x}, Y: ${syncPin.y}` : '光标坐标：X: --, Y: --';
      hudList.push(hud);

      box.append(baseC, chC);
      panel.append(head, box, hud);
      grid.append(panel);

      const onMove = (e) => {
        const rect = box.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        drawAllCrosshairs(u, v);
      };

      box.onpointermove = onMove;
      box.onmousemove = onMove;

      box.onclick = (e) => {
        const rect = box.getBoundingClientRect();
        const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        const x = Math.round(u * origW);
        const y = Math.round(v * origH);
        syncPin = { u, v, x, y };
        drawAllCrosshairs(u, v);
        updateSubBar();
      };

      box.onpointerleave = () => drawAllCrosshairs(null, null);
      box.onmouseleave = () => drawAllCrosshairs(null, null);
    });

    stageCard.append(grid);
    if (syncPin) drawAllCrosshairs(null, null);
  }

  function renderBlinkStage() {
    stageCard.replaceChildren();
    const blinkView = document.createElement('div');
    blinkView.className = 'cd-blink-view';

    const badge = document.createElement('div');
    badge.className = `cd-blink-badge ${blinkIsPost ? 'post' : 'pre'}`;
    badge.innerHTML = `<span class="cd-blink-dot"></span><span>${blinkIsPost ? '后期现势影像 (T2)' : '前期基准影像 (T1)'}</span>`;

    const canvasBox = document.createElement('div');
    canvasBox.className = 'cd-blink-canvas-box';
    const displayCanvas = canvasFor(blinkIsPost ? postCanvas : preCanvas, 640);
    canvasBox.append(displayCanvas);

    blinkView.append(badge, canvasBox);
    stageCard.append(blinkView);

    const updateFrame = () => {
      badge.className = `cd-blink-badge ${blinkIsPost ? 'post' : 'pre'}`;
      badge.innerHTML = `<span class="cd-blink-dot"></span><span>${blinkIsPost ? '后期现势影像 (T2)' : '前期基准影像 (T1)'}</span>`;
      const src = blinkIsPost ? postCanvas : preCanvas;
      const ctx = displayCanvas.getContext('2d');
      ctx.clearRect(0, 0, displayCanvas.width, displayCanvas.height);
      ctx.drawImage(src, 0, 0, displayCanvas.width, displayCanvas.height);
      renderFocusReticleIfAny(canvasBox);
    };

    clearInterval(blinkTimer);
    if (blinkPlaying) {
      blinkTimer = setInterval(() => {
        blinkIsPost = !blinkIsPost;
        updateFrame();
      }, blinkSpeed);
    }
    displayCanvas.updateFrame = updateFrame;
  }

  function renderOverlayStage() {
    stageCard.replaceChildren();
    const overlayView = document.createElement('div');
    overlayView.className = 'cd-overlay-view';

    const canvasBox = document.createElement('div');
    canvasBox.className = 'cd-overlay-canvas-box';
    const compCanvas = document.createElement('canvas');
    compCanvas.width = postCanvas.width;
    compCanvas.height = postCanvas.height;
    canvasBox.append(compCanvas);

    overlayView.append(canvasBox);
    stageCard.append(overlayView);

    const drawComposite = () => {
      const ctx = compCanvas.getContext('2d');
      ctx.clearRect(0, 0, compCanvas.width, compCanvas.height);
      ctx.drawImage(postCanvas, 0, 0, compCanvas.width, compCanvas.height);

      if (overlayStyle === 'clean') return;

      ctx.save();
      ctx.globalAlpha = overlayOpacity / 100;

      if (overlayStyle === 'fill') {
        if (maskImg) {
          const off = document.createElement('canvas');
          off.width = compCanvas.width; off.height = compCanvas.height;
          const octx = off.getContext('2d');
          octx.drawImage(maskImg, 0, 0, off.width, off.height);
          octx.globalCompositeOperation = 'source-in';
          octx.fillStyle = 'rgb(255, 65, 45)';
          octx.fillRect(0, 0, off.width, off.height);
          ctx.drawImage(off, 0, 0);
        } else {
          ctx.drawImage(resCanvas, 0, 0, compCanvas.width, compCanvas.height);
        }
      } else if (overlayStyle === 'boxes') {
        regions.forEach(r => {
          const rx = r.xmin * scale;
          const ry = r.ymin * scale;
          const rw = r.width * scale;
          const rh = r.height * scale;
          ctx.strokeStyle = '#5be1e9';
          ctx.lineWidth = 2;
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.fillStyle = 'rgba(91, 225, 233, 0.15)';
          ctx.fillRect(rx, ry, rw, rh);

          ctx.fillStyle = '#0a1824';
          ctx.fillRect(rx, Math.max(0, ry - 18), 58, 18);
          ctx.fillStyle = '#6de6e9';
          ctx.font = 'bold 11px monospace';
          ctx.fillText(`图斑 #${r.id}`, rx + 4, Math.max(12, ry - 5));
        });
      } else if (overlayStyle === 'outline') {
        regions.forEach(r => {
          ctx.strokeStyle = '#ff715a';
          ctx.lineWidth = 2.2;
          if (Array.isArray(r.polygon) && r.polygon.length >= 3) {
            ctx.beginPath();
            ctx.moveTo(r.polygon[0][0] * scale, r.polygon[0][1] * scale);
            for (let i = 1; i < r.polygon.length; i++) {
              ctx.lineTo(r.polygon[i][0] * scale, r.polygon[i][1] * scale);
            }
            ctx.closePath();
            ctx.fillStyle = 'rgba(255, 113, 90, 0.14)';
            ctx.fill();
            ctx.stroke();
          } else {
            ctx.strokeRect(r.xmin * scale, r.ymin * scale, r.width * scale, r.height * scale);
          }
        });
      }
      ctx.restore();
      renderFocusReticleIfAny(canvasBox);
    };

    drawComposite();
    overlayView.drawComposite = drawComposite;
  }

  function updateSubBar() {
    subBar.replaceChildren();

    if (activeMode === 'curtain') {
      const g1 = document.createElement('div');
      g1.className = 'cd-subbar-group';
      const invertBtn = document.createElement('button');
      invertBtn.className = 'cd-btn-pill';
      invertBtn.textContent = '🔄 交换前后图层';
      invertBtn.onclick = () => {
        curtainInverted = !curtainInverted;
        renderCurtainStage();
      };
      const centerBtn = document.createElement('button');
      centerBtn.className = 'cd-btn-pill';
      centerBtn.textContent = '⤢ 居中 (50%)';
      centerBtn.onclick = () => {
        curtainPct = 50;
        renderCurtainStage();
      };
      g1.append(invertBtn, centerBtn);

      const hint = document.createElement('span');
      hint.className = 'cd-subbar-hint';
      hint.textContent = '💡 拖动中线左右滑动，核验同一地理位置建筑“无到有”或“拆除”的真实演变';
      subBar.append(g1, hint);

    } else if (activeMode === 'sync') {
      const g1 = document.createElement('div');
      g1.className = 'cd-subbar-group';
      const coordSpan = document.createElement('span');
      coordSpan.id = 'cd-sync-coord';
      coordSpan.style.font = '600 12px monospace';
      coordSpan.style.color = '#7de8ea';
      coordSpan.textContent = syncPin ? `已锁定坐标：X: ${syncPin.x}, Y: ${syncPin.y}` : '光标坐标：X: --, Y: --';
      g1.append(coordSpan);

      if (syncPin) {
        const clearBtn = document.createElement('button');
        clearBtn.className = 'cd-btn-pill';
        clearBtn.textContent = '✕ 清除锁定标记';
        clearBtn.onclick = () => {
          syncPin = null;
          if (stageCard.drawAllCrosshairs) stageCard.drawAllCrosshairs(null, null);
          updateSubBar();
        };
        g1.append(clearBtn);
      }

      const hint = document.createElement('span');
      hint.className = 'cd-subbar-hint';
      hint.textContent = '💡 移动鼠标三屏十字准星联动，点击任意视窗可锁定协同标记点';
      subBar.append(g1, hint);

    } else if (activeMode === 'blink') {
      const g1 = document.createElement('div');
      g1.className = 'cd-subbar-group';

      const playBtn = document.createElement('button');
      playBtn.className = `cd-btn-pill ${blinkPlaying ? 'active' : ''}`;
      playBtn.textContent = blinkPlaying ? '❚❚ 暂停频闪' : '▶ 继续频闪';
      playBtn.onclick = () => {
        blinkPlaying = !blinkPlaying;
        renderBlinkStage();
        updateSubBar();
      };

      const speeds = [
        { label: '慢速 1.0s', ms: 1000 },
        { label: '标准 0.5s', ms: 500 },
        { label: '快速 0.25s', ms: 250 },
      ];
      const speedBtns = speeds.map(s => {
        const b = document.createElement('button');
        b.className = `cd-btn-pill ${blinkSpeed === s.ms ? 'active' : ''}`;
        b.textContent = s.label;
        b.onclick = () => {
          blinkSpeed = s.ms;
          renderBlinkStage();
          updateSubBar();
        };
        return b;
      });

      const holdBtn = document.createElement('button');
      holdBtn.className = 'cd-btn-pill';
      holdBtn.textContent = '🔘 按住查看前期';
      holdBtn.onpointerdown = () => {
        clearInterval(blinkTimer);
        blinkIsPost = false;
        const box = stageCard.querySelector('.cd-blink-canvas-box canvas');
        if (box && box.updateFrame) box.updateFrame();
      };
      holdBtn.onpointerup = () => {
        blinkIsPost = true;
        const box = stageCard.querySelector('.cd-blink-canvas-box canvas');
        if (box && box.updateFrame) box.updateFrame();
        if (blinkPlaying) renderBlinkStage();
      };

      g1.append(playBtn, ...speedBtns, holdBtn);
      const hint = document.createElement('span');
      hint.className = 'cd-subbar-hint';
      hint.textContent = '💡 频闪利用人眼视觉暂留瞬间捕捉细微差异';
      subBar.append(g1, hint);

    } else if (activeMode === 'overlay') {
      const g1 = document.createElement('div');
      g1.className = 'cd-subbar-group';

      const sliderWrap = document.createElement('div');
      sliderWrap.className = 'cd-slider-wrap';
      sliderWrap.innerHTML = `<span>掩膜透明度:</span> <input type="range" min="0" max="100" value="${overlayOpacity}"> <b id="cd-opacity-val">${overlayOpacity}%</b>`;
      const slider = sliderWrap.querySelector('input');
      slider.oninput = () => {
        overlayOpacity = Number(slider.value);
        document.getElementById('cd-opacity-val').textContent = `${overlayOpacity}%`;
        const view = stageCard.querySelector('.cd-overlay-view');
        if (view && view.drawComposite) view.drawComposite();
      };

      const styles = [
        { id: 'fill', label: '半透明填充' },
        { id: 'outline', label: '边界轮廓' },
        { id: 'boxes', label: '图斑外接框' },
        { id: 'clean', label: '纯净底图' },
      ];
      const styleBtns = styles.map(s => {
        const b = document.createElement('button');
        b.className = `cd-btn-pill ${overlayStyle === s.id ? 'active' : ''}`;
        b.textContent = s.label;
        b.onclick = () => {
          overlayStyle = s.id;
          const view = stageCard.querySelector('.cd-overlay-view');
          if (view && view.drawComposite) view.drawComposite();
          updateSubBar();
        };
        return b;
      });

      g1.append(sliderWrap, ...styleBtns);
      subBar.append(g1);
    }
  }

  function renderActiveStage() {
    clearInterval(blinkTimer);
    if (activeMode === 'curtain') renderCurtainStage();
    else if (activeMode === 'sync') renderSyncStage();
    else if (activeMode === 'blink') renderBlinkStage();
    else if (activeMode === 'overlay') renderOverlayStage();
    updateSubBar();
  }

  modes.forEach(m => {
    const btn = document.createElement('button');
    btn.className = `cd-mode-btn ${activeMode === m.id ? 'active' : ''}`;
    btn.textContent = m.label;
    btn.onclick = () => {
      activeMode = m.id;
      modeTabs.querySelectorAll('.cd-mode-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderActiveStage();
    };
    modeTabs.append(btn);
  });

  topBar.append(heading, modeTabs);

  // 4. Change Patch Clusters Deep-Dive Inspector
  function renderInspector() {
    const inspector = document.createElement('div');
    inspector.className = 'cd-inspector';

    const titleRow = document.createElement('div');
    titleRow.className = 'cd-inspector-title-row';
    titleRow.innerHTML = `
      <div>
        <h3><span>◎</span> 变化图斑核查</h3>
        <p>算法保留 ${regions.length} 处候选区域（已过滤小像素区域），请逐项查看前后影像并记录核查意见</p>
      </div>
    `;

    const ribbon = document.createElement('div');
    ribbon.className = 'cd-summary-ribbon';

    const updateRibbon = () => {
      const total = regions.length;
      const confirmedRegions = regions.filter(r => auditState[r.id].status === 'confirmed');
      const confirmed = confirmedRegions.length;
      const falsePos = regions.filter(r => auditState[r.id].status === 'false_positive').length;
      const uncertain = regions.filter(r => auditState[r.id].status === 'uncertain').length;
      const audited = confirmed + falsePos + uncertain;
      const auditedPct = total > 0 ? Math.round((audited / total) * 100) : 100;
      const changePct = ((result.data.changedPixelFraction || 0) * 100).toFixed(2);
      const hasArea = regions.some(r => typeof r.areaSqm === 'number');
      const totalAreaSqm = hasArea ? regions.reduce((s, r) => s + (r.areaSqm || 0), 0) : null;
      const confirmedAreaSqm = hasArea ? confirmedRegions.reduce((s, r) => s + (r.areaSqm || 0), 0) : null;
      const spatialLabel = geoMeta?.bounds
        ? `WGS-84 · ~${((geoMeta.gsdMetersX + geoMeta.gsdMetersY) / 2).toFixed(2)} m/px`
        : (geoMeta?.gsdMetersX ? `标称 ${geoMeta.gsdMetersX} m/px` : '图像像素坐标');

      ribbon.innerHTML = `
        <div class="cd-ribbon-item">
          <span class="cd-ribbon-label">检出变化图斑</span>
          <span class="cd-ribbon-val accent">${total} 处 (${changePct}%)</span>
        </div>
        ${totalAreaSqm !== null ? `
        <div class="cd-ribbon-item">
          <span class="cd-ribbon-label">变化总面积</span>
          <span class="cd-ribbon-val accent">${formatPhysicalArea(totalAreaSqm)}</span>
        </div>` : ''}
        <div class="cd-ribbon-item">
          <span class="cd-ribbon-label">人工核查进度</span>
          <span class="cd-ribbon-val ${audited === total ? 'success' : ''}">${audited} / ${total} (${auditedPct}%)</span>
        </div>
        <div class="cd-ribbon-item">
          <span class="cd-ribbon-label">已确认真实变化</span>
          <span class="cd-ribbon-val success">${confirmed} 处${confirmedAreaSqm !== null ? ' · ' + formatPhysicalArea(confirmedAreaSqm) : ''}</span>
        </div>
        <div class="cd-ribbon-item">
          <span class="cd-ribbon-label">疑似误报 / 空间参考</span>
          <span class="cd-ribbon-val warn">${falsePos} 处 · <small style="color:#8cb4c4;font-weight:500">${spatialLabel}</small></span>
        </div>
      `;
    };
    updateRibbon();
    const saveNotice = document.createElement('p'); saveNotice.className = 'meta';
    saveNotice.textContent = restored ? '已恢复这组影像和分析参数对应的核验记录。' : '本机按影像、模型和分析结果分别保存核验记录。可导出报告交接给其他人员。';

    const filterBar = document.createElement('div');
    filterBar.className = 'cd-filter-bar';

    const filterTabs = document.createElement('div');
    filterTabs.className = 'cd-filter-tabs';

    const filterDef = [
      { id: 'all', label: '全部' },
      { id: 'unverified', label: '待核验' },
      { id: 'confirmed', label: '已确认真变化' },
      { id: 'false_positive', label: '疑似误报' },
      { id: 'uncertain', label: '待现场核查' },
    ];

    const updateFilterButtons = () => {
      filterTabs.replaceChildren();
      filterDef.forEach(f => {
        let count = 0;
        if (f.id === 'all') count = regions.length;
        else count = regions.filter(r => auditState[r.id].status === f.id).length;

        const btn = document.createElement('button');
        btn.className = `cd-filter-btn ${currentFilter === f.id ? 'active' : ''}`;
        btn.textContent = `${f.label} (${count})`;
        btn.onclick = () => {
          currentFilter = f.id; currentPage = 0;
          updateFilterButtons();
          renderCards();
        };
        filterTabs.append(btn);
      });
    };
    updateFilterButtons();

    const batchActions = document.createElement('div');
    batchActions.className = 'cd-batch-actions';

    const resetAuditBtn = document.createElement('button');
    resetAuditBtn.className = 'cd-btn-pill';
    resetAuditBtn.textContent = '↺ 重置核验状态';
    resetAuditBtn.onclick = () => {
      regions.forEach(r => { auditState[r.id] = {status: 'unverified', note: ''}; });
      updateRibbon();
      updateFilterButtons();
      renderCards();
    };

    const exportAuditBtn = document.createElement('button');
    exportAuditBtn.className = 'cd-btn-pill active';
    exportAuditBtn.textContent = '📥 导出业务核验报告 (JSON)';
    exportAuditBtn.onclick = () => {
      const hasArea = regions.some(r => typeof r.areaSqm === 'number');
      const totalAreaSqm = hasArea ? Number(regions.reduce((s, r) => s + (r.areaSqm || 0), 0).toFixed(2)) : null;
      const confirmedAreaSqm = hasArea
        ? Number(regions.filter(r => auditState[r.id].status === 'confirmed').reduce((s, r) => s + (r.areaSqm || 0), 0).toFixed(2))
        : null;
      const report = {
        reportName: "星图观测 · 遥感变化检测业务核验报告",
        task: "变化监测",
        model: result.data.model,
        backend: result.data.backend || "CPU",
        generatedAt: new Date().toISOString(),
        dataset: result.data.dataset || null,
        coordinateSystem: geoMeta?.bounds ? "WGS-84 + original image pixels" : "original image pixels",
        geoReference: geoMeta,
        analysisSize: [result.data.width, result.data.height],
        pixelAreaUnit: hasArea ? "square meters / mu + analysis pixels" : "analysis image pixels",
        originalSize: [origW, origH],
        inputFiles: files,
        inputSources: result.data.inputSources,
        auditKey: result.data.auditKey,
        metrics: {
          totalDetectedRegions: regions.length,
          changedPixelFraction: result.data.changedPixelFraction,
          totalChangedAreaSqm: totalAreaSqm,
          totalChangedAreaMu: totalAreaSqm !== null ? Number((totalAreaSqm / (2000 / 3)).toFixed(4)) : null,
          confirmedTrueChanges: regions.filter(r => auditState[r.id].status === 'confirmed').length,
          confirmedAreaSqm,
          markedFalsePositives: regions.filter(r => auditState[r.id].status === 'false_positive').length,
          unverifiedCount: regions.filter(r => auditState[r.id].status === 'unverified').length,
          pendingFieldCheck: regions.filter(r => auditState[r.id].status === 'uncertain').length,
        },
        regions: regions.map(r => ({
          id: r.id,
          bbox: [r.xmin, r.ymin, r.xmax, r.ymax],
          dimensions: { width: r.width, height: r.height },
          pixelArea: r.pixels,
          areaSqm: r.areaSqm,
          areaMu: r.areaMu,
          centerGeo: r.centerGeo,
          bboxGeo: r.bboxGeo,
          polygonGeo: r.polygonGeo,
          auditStatus: auditState[r.id].status,
          note: auditState[r.id].note,
          auditLabel: auditState[r.id].status === 'confirmed' ? '已确认变化（性质待判读）' :
                      auditState[r.id].status === 'false_positive' ? '标记为疑似误报/干扰' : auditState[r.id].status === 'uncertain' ? '待现场核查' : '待核验',
        }))
      };
      download(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }), `terra_audit_report_${Date.now()}.json`);
    };

    const exportGeoJsonBtn = document.createElement('button');
    exportGeoJsonBtn.className = 'cd-btn-pill';
    exportGeoJsonBtn.textContent = '🌍 导出矢量图斑 (GeoJSON)';
    const hasGeoBounds = Boolean(geoMeta?.bounds);
    exportGeoJsonBtn.disabled = !hasGeoBounds;
    exportGeoJsonBtn.title = hasGeoBounds
      ? '导出带 WGS-84 经纬度多边形与物理面积的 GIS 矢量文件'
      : '需要地理坐标（可通过「🛰 从卫星地图截取」加载影像获得）';
    exportGeoJsonBtn.onclick = () => {
      const fc = buildGeoJsonFeatureCollection(regions, auditState, {
        model: result.data.model,
        createdAt: result.data.createdAt,
        gsdMetersX: geoMeta?.gsdMetersX,
        gsdMetersY: geoMeta?.gsdMetersY,
      });
      download(new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' }), `terra_changes_wgs84_${Date.now()}.geojson`);
    };

    const exportCsv = document.createElement('button');
    exportCsv.className = 'cd-btn-pill'; exportCsv.textContent = '导出核查清单 CSV';
    exportCsv.onclick = () => {
      const labels = {unverified:'待核验', confirmed:'已确认变化', false_positive:'疑似误报', uncertain:'待现场核查'};
      const rows = [['图斑编号','中心经度(WGS84)','中心纬度(WGS84)','物理面积(平方米)','物理面积(亩)','原图左坐标','原图上坐标','原图右坐标','原图下坐标','分析像素数','核验状态','备注'],
        ...regions.map(r => [
          r.id,
          r.centerGeo?.[0] ?? '',
          r.centerGeo?.[1] ?? '',
          r.areaSqm ?? '',
          r.areaMu ?? '',
          Math.round(r.xmin), Math.round(r.ymin), Math.round(r.xmax), Math.round(r.ymax),
          r.pixels,
          labels[auditState[r.id].status],
          auditState[r.id].note
        ])];
      download(new Blob(['\uFEFF' + rows.map(row=>row.map(csvCell).join(',')).join('\r\n')], {type:'text/csv;charset=utf-8'}), 'terra_audit.csv');
    };
    batchActions.append(resetAuditBtn, exportAuditBtn, exportGeoJsonBtn, exportCsv);
    filterBar.append(filterTabs, batchActions);

    const cardsGrid = document.createElement('div');
    cardsGrid.className = 'cd-cards-grid';

    const renderCards = () => {
      if (!saveAudit()) saveNotice.textContent = '浏览器无法保存核验记录，请及时导出归档。';
      cardsGrid.replaceChildren();
      const visible = regions.filter(r => currentFilter === 'all' || auditState[r.id].status === currentFilter);
      if (visible.length === 0) {
        cardsGrid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:35px;color:#7e95a4;font-size:13px">此筛选条件下暂无图斑记录。</div>';
        return;
      }

      const pages = Math.max(1, Math.ceil(visible.length / pageSize));
      currentPage = Math.min(currentPage, pages - 1);
      const pager = document.createElement('div'); pager.style.gridColumn = '1/-1';
      const previous = document.createElement('button'), next = document.createElement('button');
      previous.textContent = '上一页'; next.textContent = '下一页';
      previous.className = next.className = 'cd-btn-pill';
      previous.disabled = currentPage === 0; next.disabled = currentPage >= pages - 1;
      previous.onclick = () => {currentPage--; renderCards();}; next.onclick = () => {currentPage++; renderCards();};
      pager.append(previous, document.createTextNode(` 第 ${currentPage+1}/${pages} 页 · 共 ${visible.length} 处 `), next); cardsGrid.append(pager);
      visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize).forEach(r => {
        const card = document.createElement('div');
        const st = auditState[r.id].status;
        card.className = `cd-card status-${st === 'confirmed' ? 'confirmed' : st === 'false_positive' ? 'false' : 'unverified'}`;
        card.dataset.id = r.id;

        const head = document.createElement('div');
        head.className = 'cd-card-head';
        const stBadge = st === 'confirmed'
          ? '<span class="cd-status-badge confirmed">✓ 确认真变化</span>'
          : st === 'false_positive'
          ? '<span class="cd-status-badge false">✕ 标记误报</span>'
          : st === 'uncertain' ? '<span class="cd-status-badge unverified">待现场核查</span>' : '<span class="cd-status-badge unverified">待核验</span>';
        head.innerHTML = `<span class="cd-card-id">图斑 #${r.id}</span>${stBadge}`;

        const cropsRow = document.createElement('div');
        cropsRow.className = 'cd-crops-row';

        const pad = 14;
        const sx = Math.max(0, r.xmin - pad);
        const sy = Math.max(0, r.ymin - pad);
        const sw = Math.min(origW - sx, r.width + pad * 2);
        const sh = Math.min(origH - sy, r.height + pad * 2);

        // Pre thumbnail
        const cropPre = document.createElement('div');
        cropPre.className = 'cd-crop-col';
        const preThumbC = document.createElement('canvas');
        preThumbC.width = 130; preThumbC.height = 95;
        preThumbC.getContext('2d').drawImage(preImg, sx, sy, sw, sh, 0, 0, 130, 95);
        cropPre.innerHTML = '<span class="cd-crop-caption">前期局部 (T1)</span>';
        cropPre.prepend(preThumbC);

        // Post thumbnail
        const cropPost = document.createElement('div');
        cropPost.className = 'cd-crop-col';
        const postThumbC = document.createElement('canvas');
        postThumbC.width = 130; postThumbC.height = 95;
        const pctx = postThumbC.getContext('2d');
        pctx.drawImage(postImg, sx, sy, sw, sh, 0, 0, 130, 95);
        if (maskImg) {
          const off = document.createElement('canvas');
          off.width = 130; off.height = 95;
          const offCtx = off.getContext('2d');
          offCtx.drawImage(maskImg, sx, sy, sw, sh, 0, 0, 130, 95);
          offCtx.globalCompositeOperation = 'source-in';
          offCtx.fillStyle = 'rgba(255, 60, 40, 0.7)';
          offCtx.fillRect(0, 0, 130, 95);
          pctx.drawImage(off, 0, 0);
        }
        const bx = ((r.xmin - sx) / sw) * 130;
        const by = ((r.ymin - sy) / sh) * 95;
        const bw = (r.width / sw) * 130;
        const bh = (r.height / sh) * 95;
        pctx.strokeStyle = '#5be1e9';
        pctx.lineWidth = 1.5;
        pctx.strokeRect(bx, by, bw, bh);

        cropPost.innerHTML = '<span class="cd-crop-caption">后期局部 (T2)</span>';
        cropPost.prepend(postThumbC);

        cropsRow.append(cropPre, cropPost);

        const specs = document.createElement('div');
        specs.className = 'cd-card-specs';
        specs.innerHTML = `
          ${r.areaSqm !== null ? `<div class="cd-spec-wide">物理面积: <b class="geo-highlight">${formatPhysicalArea(r.areaSqm)}</b></div>` : ''}
          ${r.centerGeo ? `<div class="cd-spec-wide">WGS-84 中心: <b class="geo-highlight">${r.centerGeo[1].toFixed(5)}°N, ${r.centerGeo[0].toFixed(5)}°E</b> <button type="button" class="cd-copy-coord" data-coord="${r.centerGeo[1].toFixed(6)},${r.centerGeo[0].toFixed(6)}">复制</button></div>` : ''}
          <div>原图坐标: <b>[${Math.round(r.xmin)}, ${Math.round(r.ymin)}]</b></div>
          <div>尺寸: <b>${Math.round(r.width)}×${Math.round(r.height)} px</b></div>
          <div>分析像素数: <b>${r.pixels.toLocaleString()}</b></div>
          <div>图斑编号: <b>#${r.id}</b></div>
        `;
        const copyBtn = specs.querySelector('.cd-copy-coord');
        if (copyBtn) {
          copyBtn.onclick = async () => {
            const coord = copyBtn.dataset.coord;
            try {
              await navigator.clipboard.writeText(coord);
              copyBtn.textContent = '已复制';
              setTimeout(() => { copyBtn.textContent = '复制'; }, 1500);
            } catch {
              copyBtn.textContent = coord;
            }
          };
        }

        const actions = document.createElement('div');
        actions.className = 'cd-card-actions';

        const focusBtn = document.createElement('button');
        focusBtn.className = 'cd-btn-mini focus-btn';
        focusBtn.innerHTML = '🔍 定位图斑';
        focusBtn.onclick = () => focusRegion(r.id);

        const confirmBtn = document.createElement('button');
        confirmBtn.className = 'cd-btn-mini confirm-btn';
        confirmBtn.innerHTML = '✓ 确认真变化';
        confirmBtn.onclick = () => {
          auditState[r.id].status = 'confirmed';
          updateRibbon();
          updateFilterButtons();
          renderCards();
        };

        const falseBtn = document.createElement('button');
        falseBtn.className = 'cd-btn-mini false-btn';
        falseBtn.innerHTML = '✕ 标记误报';
        falseBtn.onclick = () => {
          auditState[r.id].status = 'false_positive';
          updateRibbon();
          updateFilterButtons();
          renderCards();
        };

        const uncertainBtn = document.createElement('button'); uncertainBtn.className = 'cd-btn-mini'; uncertainBtn.textContent = '待现场核查';
        uncertainBtn.onclick = () => {auditState[r.id].status = 'uncertain'; updateRibbon(); updateFilterButtons(); renderCards();};
        const resetBtn = document.createElement('button'); resetBtn.className = 'cd-btn-mini'; resetBtn.textContent = '撤回核验';
        resetBtn.onclick = () => {auditState[r.id].status = 'unverified'; updateRibbon(); updateFilterButtons(); renderCards();};
        const note = document.createElement('textarea'); note.placeholder = '核查备注（可填写疑似变化性质、现场核查事项）'; note.setAttribute('aria-label', `图斑 ${r.id} 核查备注`);
        note.value = auditState[r.id].note; note.maxLength = 2000; note.style.width = '100%';
        note.oninput = () => {auditState[r.id].note = note.value; if (!saveAudit()) saveNotice.textContent = '浏览器无法保存核验记录，请及时导出归档。';};
        actions.append(focusBtn, confirmBtn, falseBtn, uncertainBtn, resetBtn);
        card.append(head, cropsRow, specs, actions, note);
        cardsGrid.append(card);
      });
    };
    renderCards();

    inspector.append(titleRow, ribbon, saveNotice, filterBar, cardsGrid);
    return inspector;
  }

  suite.append(topBar, subBar, stageCard, renderInspector());
  area.append(suite);
  renderActiveStage();
}

async function digestHex(bytes) {
  const buf = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (globalThis.crypto?.subtle?.digest) {
    const digest = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  }
  // Fallback for non-HTTPS LAN demos (e.g. http://192.168.x.x:8754) where crypto.subtle is unavailable
  const view = new Uint8Array(buf);
  let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  for (let i = 0; i < view.length; i++) {
    h1 = Math.imul(h1 ^ view[i], 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (view[i] + (i & 255)), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

async function run(){
  loading=true;clearOutput();updateControls();root.querySelectorAll('select,input,button[data-task],button[data-sample],#back-home').forEach(x=>x.disabled=true);
  const selected=el('model-select').value,model=task===0&&selected==='cva-otsu'?el('cva-threshold').value:selected,start=performance.now();status('正在分析…');
  try{
    await new Promise(resolve=>setTimeout(resolve,40));
    const result=await backendRun(model,images,files,status,task===0?el('analysis-mode').value:'preview');
    const elapsed=(performance.now()-start)/1000;
    result.data={task:names[task],model,inputFiles:files,originalSize:images.map(i=>[i.naturalWidth,i.naturalHeight]),createdAt:new Date().toISOString(),durationSeconds:elapsed,...result.data};
    result.data.inputSources = images.map(image => image.sourceInfo || {type:'upload', acquisitionDate:null});
    if (task === 0) {
      result.data.geoMeta = getEffectiveGeoMeta();
      const hashes = await Promise.all(images.map(async image => {
        const blob = image.uploadFile || await (await fetch(image.src)).blob();
        return digestHex(await blob.arrayBuffer());
      }));
      result.data.auditKey = await digestHex(new TextEncoder().encode(JSON.stringify([model, result.data.analysisMode, hashes, result.data.mask_image])));
    }
    output=result;
    const area=el('analysis-result');area.replaceChildren();

    if (task === 0) {
      await renderChangeDetectionSuite(area, result, images, files);
    } else {
      const toolbar = document.createElement('div');
      toolbar.className = 'image-toolbar';
      const heading = document.createElement('h3');
      heading.textContent = result.summary;
      toolbar.append(heading);
      const viewer = document.createElement('div');
      viewer.className = 'result-viewer';
      result.canvas.setAttribute('aria-label', '分析结果影像');
      viewer.append(result.canvas);
      if (task === 1) {
        const original = canvasFor(images[0]);
        original.hidden = true;
        original.setAttribute('aria-label', '原始影像对比');
        viewer.append(original);
        const compare = document.createElement('button');
        compare.className = 'secondary compare-original';
        compare.textContent = '对比 · 悬停查看原图';
        compare.setAttribute('aria-label', '对比原图，悬停或按住查看');
        const showOriginal = visible => {
          original.hidden = !visible;
          result.canvas.hidden = visible;
          compare.setAttribute('aria-pressed', String(visible));
          compare.textContent = visible ? '正在显示原图' : '对比 · 悬停查看原图';
        };
        showOriginal(false);
        compare.onpointerenter = event => { if (event.pointerType === 'mouse') showOriginal(true); };
        compare.onpointerleave = () => showOriginal(false);
        compare.onpointerdown = () => showOriginal(true);
        compare.onpointerup = event => { if (event.pointerType !== 'mouse') showOriginal(false); };
        compare.onpointercancel = () => showOriginal(false);
        compare.onfocus = () => showOriginal(true);
        compare.onblur = () => showOriginal(false);
        compare.onkeydown = event => {
          if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); showOriginal(true); }
        };
        compare.onkeyup = event => {
          if (event.key === ' ' || event.key === 'Enter') showOriginal(false);
        };
        toolbar.append(compare);
      }
      area.append(toolbar);

      // Task 1: Color Legend Strip
      if (task === 1 && Array.isArray(result.data.classes) && result.data.classes.length) {
        const legend = document.createElement('div');
        legend.className = 'seg-legend-bar';
        result.data.classes.filter(c => c.fraction > 0.001 || c.pixels > 0).slice(0, 12).forEach(c => {
          const pill = document.createElement('span');
          pill.className = 'seg-legend-pill';
          const sw = document.createElement('span');
          sw.className = 'seg-swatch';
          sw.style.backgroundColor = `rgb(${(c.color || [128,128,128]).join(',')})`;
          const lbl = document.createElement('span');
          const pct = typeof c.fraction === 'number' ? ` ${(c.fraction * 100).toFixed(1)}%` : '';
          lbl.textContent = `${c.label_zh || c.label}${pct}`;
          pill.append(sw, lbl);
          legend.append(pill);
        });
        area.append(legend);
      }

      // Task 2: Detection Category Counts Strip
      if (task === 2 && result.data.counts && Object.keys(result.data.counts).length) {
        const bar = document.createElement('div');
        bar.className = 'det-counts-bar';
        Object.entries(result.data.counts).forEach(([k, v]) => {
          const pill = document.createElement('span');
          pill.className = 'det-count-pill';
          pill.innerHTML = `<span>${k}</span><b>× ${v}</b>`;
          bar.append(pill);
        });
        area.append(bar);
      }

      area.append(viewer);

      // Task 3: Top-5 Horizontal Probability Bar Chart
      if (task === 3 && Array.isArray(result.data.ranking) && result.data.ranking.length) {
        const chart = document.createElement('div');
        chart.className = 'cls-bars';
        chart.innerHTML = '<div class="cls-bars-title">Top-5 场景置信度分布</div>';
        result.data.ranking.slice(0, 5).forEach((item, idx) => {
          const pct = Math.max(0, Math.min(100, (item.score || 0) * 100));
          const row = document.createElement('div');
          row.className = `cls-bar-row ${idx === 0 ? 'top1' : ''}`;
          const zh = item.label_zh || item.label;
          row.innerHTML = `
            <div class="cls-bar-label"><span>${zh}</span><small>${item.label}</small></div>
            <div class="cls-bar-track"><div class="cls-bar-fill" style="width:${pct.toFixed(1)}%"></div></div>
            <div class="cls-bar-val">${pct.toFixed(1)}%</div>
          `;
          chart.append(row);
        });
        area.append(chart);
      }
    }
    const table=document.createElement('table');const body=document.createElement('tbody');
    result.rows.forEach((row) => {
      const tr = document.createElement('tr');
      row.forEach((value, column) => {
        const td = document.createElement('td');
        td.textContent = value;
        if (column === 0 && Array.isArray(result.data.classes)) {
          const matched = result.data.classes.find(c =>
            value === c.label_zh || value === c.label || value.includes(`(${c.label})`)
          );
          if (matched?.color) {
            const swatch = document.createElement('span');
            swatch.className = 'class-color';
            swatch.style.backgroundColor = 'rgb(' + matched.color.join(',') + ')';
            const hex = '#' + matched.color.map(channel => channel.toString(16).padStart(2, '0')).join('').toUpperCase();
            swatch.title = hex;
            swatch.setAttribute('role', 'img');
            swatch.setAttribute('aria-label', '类别颜色 ' + hex);
            td.append(swatch);
          }
        }
        tr.append(td);
      });
      body.append(tr);
    });
    table.append(body);
    area.append(table);
    const note=document.createElement('p');note.className='model-note';note.textContent=result.data.caveat;area.append(note);
    el('exports').hidden=false;status('分析完成 · '+elapsed.toFixed(1)+' 秒');
  }catch(e){console.error(e);status('分析未完成。'+e.message+' 可检查网络后重试。',true)}
  finally{loading=false;root.querySelectorAll('select,input,button[data-task],button[data-sample],#back-home').forEach(x=>x.disabled=false);updateControls()}
}
const caseStudies = [
  {
    title:'典型城区 · 新增建筑变化精查', first:'assets/samples/levir_00_pre.jpg',
    model:'changeformer',
    area:'城郊新建住宅区（LEVIR-CD+ 高分样本）', sensor:'高分辨率航空影像（0.5 m/px）',
    focus:'建筑新增图斑与边界提取', hint:'左右滑动对比空地开发前后新增成片住宅的边界轮廓。',
    brief:'使用 ChangeFormer V6 深度学习变化检测模型，自动滤除光照与植被季节波动，精准定位新建建筑图斑并进入逐项人工核查台。',
    findings:['对比空地、林缘与新建屋顶轮廓，确认新增建筑图斑范围。','进入工作台后自动调用 ChangeFormer V6（LEVIR-CD 抽样真值 IoU ~84%）。','核查台支持三联十字联动定位、确认/误报标记与 CSV/JSON 清单导出。'],
    credit:'LEVIR-CD+ Benchmark', source:'https://github.com/wgcban/ChangeFormer', sourceLabel:'查看 ChangeFormer 基准与说明',
    center:null
  },
  {
    title:'上海南汇 · 海岸开发观察', first:'assets/shanghai-2016.jpg',
    model:'cva-otsu',
    area:'上海南汇 · 滴水湖东侧海岸', sensor:'Landsat 8 OLI',
    focus:'海岸边界与建设纹理', hint:'沿滴水湖东侧海岸线，对比陆域边界与建设纹理。',
    brief:'观察上海浦东临港滴水湖以东至南汇嘴沿岸的围垦与开发建设。两期影像均采集于夏季，适合采用 CVA 光谱变化基线快速筛查大尺度地表演化。',
    findings:['沿海塘对照浅色裸地与海水的交界，辨识岸线推移范围。','沿临港片区路网查看成片建设用地的纹理变化。','核查变化原因时，结合潮位、地籍和项目审批资料。'],
    credit:'Joshua Stevens / NASA Earth Observatory, USGS', source:'https://science.nasa.gov/earth/earth-observatory/the-expansion-of-shanghai-145968/',
    center:{lat:30.8975,lng:121.9330,zoom:15}
  },
  {
    title:'鄱阳湖 · 出湖水道形态变化', first:'assets/samples/poyang_tm5_1995341.jpg',
    model:'cva-otsu',
    area:'江西 · 鄱阳湖北部出湖水道', sensor:'Landsat 5 TM / Landsat 8 OLI',
    focus:'水道宽度与洲滩边缘', hint:'沿出湖水道对照两岸，观察洲滩轮廓和水道宽度的变化。',
    brief:'两幅冬季假彩色影像记录了鄱阳湖北部连接长江的水道。适合使用 CVA 光谱差异筛查跨传感器水面边界与相邻洲滩演变。',
    findings:['对照同一河湾两侧的水陆边界，辨识水道宽度差异。','沿洲滩边缘寻找持续可见的地标，检查两期位置是否对齐。','结合水位、传感器差异和现场资料，复核变化原因。'],
    credit:'Jesse Allen / NASA Earth Observatory, USGS', source:'https://science.nasa.gov/earth/earth-observatory/sand-mining-at-poyang-lake-87663/',
    center:{lat:29.67,lng:116.21,zoom:12}
  }
];

function openCaseShowcase(index = 0) {
  const study = caseStudies[index];
  const sample = samples[0].find(item => item.files[0] === study.first);
  const [before, after] = sample.dates || ['前期 T1', '后期 T2'];
  if (loading || !caseView) return;
  destroyMapStudio();
  document.querySelector('#modal').close();
  document.querySelector('main').hidden = true;
  root.hidden = true;
  caseView.hidden = false;
  setActiveNav('#navcase');

  caseView.innerHTML = `
    <div class="adv-topbar">
      <button type="button" id="case-drawer-toggle" class="adv-drawer-toggle" aria-expanded="false" aria-controls="case-sidebar">
        <span aria-hidden="true">☰</span>
        <span>案例切换：<strong id="case-current-label">${study.title}</strong></span>
        <small aria-hidden="true">▾</small>
      </button>
      <div class="crumb"><a href="/">工作空间</a>　›　案例演示　›　<span id="case-crumb-app">${study.title}</span></div>
      <button id="case-back-home" class="secondary" style="margin-left:auto">返回总览</button>
    </div>
    <div id="case-backdrop" class="adv-backdrop" hidden></div>
    <div class="adv-shell">
      <aside id="case-sidebar" class="adv-sidebar" aria-label="案例导航" hidden>
        <div class="adv-sidebar-head">
          <div class="adv-sidebar-title">案例目录</div>
          <button type="button" id="case-drawer-close" class="adv-drawer-close" aria-label="收起导航栏">×</button>
        </div>
        <nav class="adv-nav">
          ${caseStudies.map((entry,i) => `<button type="button" class="adv-nav-btn${i === index ? ' active' : ''}" data-case="${i}" aria-current="${i === index ? 'page' : 'false'}">
            <strong>${entry.title}</strong>
            <small>${entry.area}</small>
          </button>`).join('')}
        </nav>
        <p class="adv-sidebar-note">选择案例后进入双时相目视对比，可一键启动 AI 分析。</p>
      </aside>
      <div class="adv-main">
      <div class="case-study-grid" style="margin-top:20px">
      <div class="case-study-stage">
        <div class="case-stage-bar">
          <div class="case-stage-title">
            <span>双时相卷帘目视对比</span>
            <small>${study.sensor} · ${before} → ${after}</small>
          </div>
          <div class="case-split-pills">
            <button type="button" class="cd-btn-pill" data-split="25">25%</button>
            <button type="button" class="cd-btn-pill active" data-split="50">50%</button>
            <button type="button" class="cd-btn-pill" data-split="75">75%</button>
            <span id="case-split-readout" class="case-split-val">50%</span>
          </div>
        </div>
        <div class="compare case-compare" id="case-compare-box">
          <img src="${sample.files[1]}" alt="${study.area}后期影像">
          <img id="case-before" src="${sample.files[0]}" alt="${study.area}前期影像" style="clip-path:inset(0 50% 0 0)">
          <label class="left">前期 · ${before}</label>
          <label class="right">后期 · ${after}</label>
          <div class="divider" id="case-divider" style="left:50%"></div>
          <input id="case-range" type="range" min="0" max="100" value="50" aria-label="前后影像对比分界位置">
        </div>
        <p class="case-stage-hint">💡 拖动中线或使用键盘左右方向键，${study.hint}</p>
      </div>

      <aside class="case-study-brief">
        <div class="ready-badge">● 典型监管观测案例</div>
        <h3>${study.focus}</h3>
        <p class="case-brief-text">
          ${study.brief}
        </p>

        <div class="case-specs">
          <div class="ready-spec-item">
            <span class="ready-spec-k">观测区域</span>
            <b class="ready-spec-v">${study.area}</b>
          </div>
          <div class="ready-spec-item">
            <span class="ready-spec-k">时间跨度</span>
            <b class="ready-spec-v">${before} → ${after}</b>
          </div>
          <div class="ready-spec-item">
            <span class="ready-spec-k">卫星传感器</span>
            <b class="ready-spec-v">${study.sensor}</b>
          </div>
          <div class="ready-spec-item">
            <span class="ready-spec-k">核心监测关注点</span>
            <b class="ready-spec-v">${study.focus}</b>
          </div>
        </div>

        <ul class="case-findings">
          ${study.findings.map(note => `<li>${note}</li>`).join('')}
        </ul>

        <div class="case-actions">
          <button type="button" id="case-run-ai" class="primary">载入两期影像，筛查变化图斑 →</button>
          ${study.center ? '<button type="button" id="case-open-map" class="secondary">🛰 在卫星地图查看案例区域</button>' : ''}
        </div>

        <p class="case-source-link">
          影像来源：${study.credit} ·
          <a class="ref" target="_blank" rel="noopener" href="${study.source}">${study.sourceLabel || '查看 NASA 原始影像与说明'} ↗</a>
        </p>
      </aside>
      </div>
      </div>
    </div>
  `;

  caseView.querySelectorAll('[data-case]').forEach(button => {
    button.onclick = () => {
      openCaseShowcase(Number(button.dataset.case));
      closeCaseDrawer();
    };
  });

  // Drawer open/close logic (matching advanced.html pattern)
  const caseSidebar = el('case-sidebar');
  const caseBackdrop = el('case-backdrop');
  const caseDrawerToggle = el('case-drawer-toggle');
  function openCaseDrawer() {
    caseSidebar.hidden = false;
    caseBackdrop.hidden = false;
    caseDrawerToggle.setAttribute('aria-expanded', 'true');
  }
  function closeCaseDrawer() {
    caseSidebar.hidden = true;
    caseBackdrop.hidden = true;
    caseDrawerToggle.setAttribute('aria-expanded', 'false');
  }
  caseDrawerToggle.onclick = () => {
    if (caseSidebar.hidden) openCaseDrawer(); else closeCaseDrawer();
  };
  el('case-drawer-close').onclick = closeCaseDrawer;
  caseBackdrop.onclick = closeCaseDrawer;
  const beforeEl = el('case-before');
  const dividerEl = el('case-divider');
  const rangeEl = el('case-range');
  const readoutEl = el('case-split-readout');
  const splitBtns = caseView.querySelectorAll('[data-split]');

  const applySplit = (val) => {
    const pct = Math.max(0, Math.min(100, Number(val)));
    beforeEl.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
    dividerEl.style.left = `${pct}%`;
    rangeEl.value = String(pct);
    readoutEl.textContent = `${pct}%`;
    splitBtns.forEach(b => b.classList.toggle('active', Number(b.dataset.split) === pct));
  };

  rangeEl.oninput = (e) => applySplit(e.target.value);
  splitBtns.forEach(b => { b.onclick = () => applySplit(b.dataset.split); });
  el('case-back-home').onclick = () => showHome(true);

  el('case-run-ai').onclick = async () => {
    await window.openLab(0, study.first, study.model || null);
  };

  if (el('case-open-map') && study.center) {
    el('case-open-map').onclick = () => {
      mapSavedCenter = study.center;
      mapDefaultTarget = 'task-1';
      window.openLab(4);
    };
  }

  window.scrollTo(0, 0);
}

window.openLab=async (index, sampleFile=null, preferredModel=null)=>{if(loading)return;try{const response=await fetch('/api/models');if(!response.ok)throw Error('后端未连接，请通过本机服务地址打开页面。');const catalog=await response.json();modelCatalog=catalog.models;models=[0,1,2,3].map(task=>catalog.models.filter(m=>m.task===task && m.id!=='cva-fixed').map(m=>[m.id,m.name]));}catch(e){document.querySelector('#modal').showModal();document.querySelector('#detail').textContent='CPU 推理服务尚未连接。请启动项目中的 start.sh，再打开 http://127.0.0.1:8754。';return}task=index;document.querySelector('#modal').close();document.querySelector('main').hidden=true;if(caseView)caseView.hidden=true;root.hidden=false;render();window.scrollTo(0,0);
  if(sampleFile){
    if(preferredModel){
      const opt = [...el('model-select').options].find(o=>o.value===preferredModel && !o.disabled);
      if(opt){ el('model-select').value=preferredModel; el('model-select').onchange(); }
    }
    const idx = samples[index].findIndex(s=>s.files[0]===sampleFile);
    if(idx >= 0) await loadSample(idx);
  }
};
document.querySelector('#cards').onclick=e=>{const card=e.target.closest('[data-card]');if(card)window.openLab(Number(card.dataset.card))};
document.querySelector('#demo').onclick=()=>window.openLab(0);
document.querySelector('#navcase').onclick=()=>openCaseShowcase();
document.querySelector('#navmap')?.addEventListener('click',()=>window.openLab(4));
document.querySelector('#heromap')?.addEventListener('click',()=>window.openLab(4));

document.querySelectorAll('header a[href^="#"]').forEach(a=>a.addEventListener('click',e=>{if(loading){e.preventDefault();return}destroyMapStudio();root.hidden=true;if(caseView)caseView.hidden=true;document.querySelector('main').hidden=false;const href=a.getAttribute('href');if(href==='#caps')setActiveNav('header nav a[href="#caps"]');else setActiveNav('header nav a[href="#top"]')}));

if (location.hash === '#cases') openCaseShowcase();
if (location.hash === '#map') window.openLab(4);
if (location.hash === '#caps') setActiveNav('header nav a[href="#caps"]');
