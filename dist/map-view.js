// Online Satellite Map & Region Capture Studio for Terra Scope
// Powered by local Leaflet + Amap/Esri Satellite Tiles + WGS-84->GCJ-02 correction

function outOfChina(lat, lng) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320.0 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;
  return ret;
}

export function wgs84ToGcj02(lat, lng) {
  if (outOfChina(lat, lng)) return { lat, lng };
  const a = 6378245.0;
  const ee = 0.00669342162296594323;
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((a * (1 - ee)) / (magic * sqrtMagic)) * Math.PI);
  dLng = (dLng * 180.0) / ((a / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return { lat: lat + dLat, lng: lng + dLng };
}

export function gcj02ToWgs84(lat, lng) {
  if (outOfChina(lat, lng)) return { lat, lng };
  let wLat = lat;
  let wLng = lng;
  for (let i = 0; i < 3; i++) {
    const g = wgs84ToGcj02(wLat, wLng);
    wLat += lat - g.lat;
    wLng += lng - g.lng;
  }
  return { lat: wLat, lng: wLng };
}

const PRESETS = [
  { name: '武汉两江交汇', lat: 30.564, lng: 114.295, zoom: 14, hint: '水陆分布' },
  { name: '南京长江岸线', lat: 32.115, lng: 118.742, zoom: 14, hint: '河段归档' },
  { name: '首都机场（飞机）', lat: 40.0725, lng: 116.5975, zoom: 16, hint: '目标检测' },
  { name: '天津港油罐区', lat: 38.9835, lng: 117.7520, zoom: 16, hint: '目标检测' },
  { name: '清华操场', lat: 40.0040, lng: 116.3270, zoom: 17, hint: '目标检测' },
  { name: '西直门立交', lat: 39.9403, lng: 116.3555, zoom: 17, hint: '目标检测' },
  { name: '洋山深水港', lat: 30.6265, lng: 122.0650, zoom: 15, hint: '地物/场景' },
  { name: '上海滴水湖', lat: 30.8975, lng: 121.9330, zoom: 15, hint: '变化/地物' },
];

function dataUrlToFile(dataUrl, filename) {
  const arr = dataUrl.split(',');
  const mime = arr[0].match(/:(.*?);/)[1];
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8 = new Uint8Array(n);
  while (n--) u8[n] = bstr.charCodeAt(n);
  return new File([u8], filename, { type: mime });
}

async function queryArcgis(q) {
  const url = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(q)}&f=json&maxLocations=6&outFields=PlaceName,Place_addr`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('ArcGIS geocoder failed');
  const data = await resp.json();
  return (data.candidates || [])
    .filter(c => c.location && typeof c.location.y === 'number')
    .map(c => ({
      name: c.attributes?.PlaceName || c.address || q,
      subtitle: c.attributes?.Place_addr || c.address || '',
      lat: c.location.y,
      lng: c.location.x,
    }));
}

async function queryNominatim(q) {
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&accept-language=zh-CN&q=${encodeURIComponent(q)}`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('Nominatim geocoder failed');
  const data = await resp.json();
  return (data || []).map(item => ({
    name: item.name || (item.display_name || '').split(',')[0] || q,
    subtitle: item.display_name || '',
    lat: parseFloat(item.lat),
    lng: parseFloat(item.lon),
  }));
}

let activeMapInstance = null;

export function destroyMapStudio() {
  if (activeMapInstance) {
    try { activeMapInstance.remove(); } catch {}
    activeMapInstance = null;
  }
}

export function renderMapStudio(container, options = {}) {
  destroyMapStudio();

  const {
    defaultTarget = 'task-2', // 'task-2' | 'task-1' | 'task-3' | 'task-0-t1' | 'task-0-t2'
    savedCenter = { lat: 40.0725, lng: 116.5975, zoom: 16 },
    captureOnly = false,
    onCenterChange = () => {},
    onSendToTask = () => {},
  } = options;

  container.innerHTML = `
    <div class="map-studio">
      <div class="map-toolbar">
        <div class="map-search-wrap">
          <input id="map-search-input" type="text" placeholder="搜索地名（如：武汉、上海外滩）或经纬度（纬度,经度）" autocomplete="off">
          <button id="map-search-btn" class="secondary">定位</button>
          <ul id="map-search-results" class="map-search-dropdown" hidden></ul>
        </div>
        <div class="map-capture-actions">
          <button id="map-box-crop-btn" class="secondary map-tool-btn">✂ 框选区域截取</button>
          <button id="map-full-capture-btn" class="primary map-tool-btn">整屏卫星截图</button>
        </div>
      </div>

      <div class="map-presets-bar">
        <span class="map-presets-label">快速定位热点：</span>
        <div class="map-presets-list" id="map-presets-list"></div>
      </div>

      <div class="map-stage-wrap" id="map-stage-wrap">
        <div id="terra-leaflet-map" class="map-canvas"></div>
        <div id="map-crop-layer" class="map-crop-layer" hidden>
          <div class="map-crop-banner">✂ 框选模式：在卫星图上按住左键拖拽选择解译区域（按 Esc 退出）</div>
          <div id="map-crop-rect" class="map-crop-rect" hidden>
            <span id="map-crop-dim" class="map-crop-dim"></span>
          </div>
        </div>
        <div class="map-hud-badge" id="map-hud-badge">正在加载卫星底图…</div>
      </div>

      <div class="map-status-line" id="map-status-line" role="status" aria-live="polite">
        提示：支持切换高德 / Esri 卫星底图；可整屏截图或拖拽框选局部区域，一键送入变化监测、地物分类、目标检测或场景识别。
      </div>

      <div class="map-dispatch-panel" id="map-dispatch-panel" hidden>
        <div class="map-dispatch-head">
          <div>
            <span class="ready-badge">● 卫星影像已截取</span>
            <h3 id="map-capture-title">卫星截图预览与任务分发</h3>
          </div>
          <button id="map-capture-close" class="secondary">✕ 关闭预览</button>
        </div>
        <div class="map-dispatch-body">
          <div class="map-preview-col">
            <img id="map-preview-img" alt="卫星截图预览">
            <div class="map-preview-meta" id="map-preview-meta"></div>
          </div>
          <div class="map-dispatch-controls">
            <label for="map-target-select">选择送入的遥感解译任务</label>
            <select id="map-target-select">
              <option value="task-2">目标检测 · PaddleRS PP-YOLO (飞机/油罐/立交桥/操场)</option>
              <option value="task-1">地物分类 · PaddleRS FactSeg / DeepLabV3+</option>
              <option value="task-3">场景识别 · PaddleRS ResNet50-vd (21类遥感场景)</option>
              <option value="task-0-t1">变化监测 · 设为前期基准影像 (T1)</option>
              <option value="task-0-t2">变化监测 · 设为后期现势影像 (T2)</option>
            </select>
            <p class="map-dispatch-tip" id="map-dispatch-tip">
              在线底图未提供逐景采集日期。截图可用于差异预览；正式时相核查请使用日期已知、覆盖一致且已配准的影像。
            </p>
            <div class="map-dispatch-btns">
              <button id="map-send-run-btn" class="primary">送入工作台并立即分析</button>
              <button id="map-send-only-btn" class="secondary">仅装载至工作台</button>
              <button id="map-download-btn" class="secondary">下载 PNG</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  if (typeof window.L === 'undefined') {
    container.querySelector('#map-hud-badge').textContent = 'Leaflet 地图库加载失败，请强制刷新页面。';
    return;
  }

  const L = window.L;
  const mapEl = container.querySelector('#terra-leaflet-map');
  const stageWrap = container.querySelector('#map-stage-wrap');
  const hudEl = container.querySelector('#map-hud-badge');
  const statusEl = container.querySelector('#map-status-line');
  const searchInput = container.querySelector('#map-search-input');
  const searchBtn = container.querySelector('#map-search-btn');
  const searchDropdown = container.querySelector('#map-search-results');
  const boxCropBtn = container.querySelector('#map-box-crop-btn');
  const fullCaptureBtn = container.querySelector('#map-full-capture-btn');
  const cropLayer = container.querySelector('#map-crop-layer');
  const cropRectEl = container.querySelector('#map-crop-rect');
  const cropDimEl = container.querySelector('#map-crop-dim');
  const dispatchPanel = container.querySelector('#map-dispatch-panel');
  const previewImg = container.querySelector('#map-preview-img');
  const previewMeta = container.querySelector('#map-preview-meta');
  const targetSelect = container.querySelector('#map-target-select');
  const sendRunBtn = container.querySelector('#map-send-run-btn');
  const sendOnlyBtn = container.querySelector('#map-send-only-btn');
  const downloadBtn = container.querySelector('#map-download-btn');
  const closeDispatchBtn = container.querySelector('#map-capture-close');

  if (targetSelect.querySelector(`option[value="${defaultTarget}"]`)) {
    targetSelect.value = defaultTarget;
  }

  const setStatus = (msg, isError = false) => {
    statusEl.textContent = msg;
    statusEl.classList.toggle('error', isError);
  };

  // Init Leaflet tile layers with crossOrigin anonymous for clean canvas capture
  const tileOpts = { maxZoom: 18, crossOrigin: 'anonymous' };
  const amapSat = L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', {
    ...tileOpts, subdomains: ['1', '2', '3', '4'], attribution: '高德卫星影像',
  });
  const amapHybrid = L.layerGroup([
    L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}', { ...tileOpts, subdomains: ['1', '2', '3', '4'] }),
    L.tileLayer('https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}', { ...tileOpts, subdomains: ['1', '2', '3', '4'], attribution: '高德混合影像' }),
  ]);
  const esriSat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    ...tileOpts, attribution: 'Esri World Imagery',
  });
  const esriHybrid = L.layerGroup([
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { ...tileOpts }),
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { ...tileOpts, attribution: 'Esri Hybrid' }),
  ]);

  let activeLayerName = '高德卫星图（纯图·推荐解译）';
  let currentMarker = null;

  const startCoord = wgs84ToGcj02(savedCenter.lat, savedCenter.lng);
  const map = L.map(mapEl, {
    center: [startCoord.lat, startCoord.lng],
    zoom: savedCenter.zoom || 16,
    layers: [amapSat],
    preferCanvas: true,
  });
  activeMapInstance = map;

  const baseMaps = {
    '高德卫星图（纯图·推荐解译）': amapSat,
    '高德混合图（含路网地名）': amapHybrid,
    'Esri 全球卫星图（纯图）': esriSat,
    'Esri 混合图（含地名）': esriHybrid,
  };
  L.control.layers(baseMaps, null, { collapsed: false }).addTo(map);

  const updateHud = () => {
    const c = map.getCenter();
    const z = map.getZoom();
    hudEl.textContent = `中心坐标: ${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}  |  缩放: Z${z}  |  ${activeLayerName}`;
    onCenterChange({ lat: c.lat, lng: c.lng, zoom: z });
  };

  map.on('baselayerchange', (e) => {
    const prevIsAmap = activeLayerName.includes('高德');
    activeLayerName = e.name || '';
    const nextIsAmap = activeLayerName.includes('高德');
    if (prevIsAmap !== nextIsAmap) {
      const c = map.getCenter();
      const converted = nextIsAmap ? wgs84ToGcj02(c.lat, c.lng) : gcj02ToWgs84(c.lat, c.lng);
      map.setView([converted.lat, converted.lng], map.getZoom(), { animate: false });
    }
    updateHud();
  });
  map.on('moveend zoomend', updateHud);
  map.on('click', () => { searchDropdown.hidden = true; });
  updateHud();
  setTimeout(() => {
    if (activeMapInstance === map) map.invalidateSize();
  }, 120);

  const isAmapLayer = () => activeLayerName.includes('高德');

  const moveToWgs84 = (lat, lng, zoom = 16, label = '') => {
    const target = isAmapLayer() ? wgs84ToGcj02(lat, lng) : { lat, lng };
    map.setView([target.lat, target.lng], zoom);
    if (currentMarker) map.removeLayer(currentMarker);
    currentMarker = L.circleMarker([target.lat, target.lng], {
      radius: 7, color: '#5be1e9', weight: 2.5, fillColor: '#0c1720', fillOpacity: 0.75,
    }).addTo(map);
    if (label) {
      currentMarker.bindPopup(label).openPopup();
    }
    updateHud();
  };

  // Render quick presets
  const presetsList = container.querySelector('#map-presets-list');
  PRESETS.forEach(p => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cd-btn-pill';
    btn.textContent = p.name;
    btn.title = `推荐任务：${p.hint}`;
    btn.onclick = () => {
      searchDropdown.hidden = true;
      searchInput.value = p.name;
      moveToWgs84(p.lat, p.lng, p.zoom, p.name);
      setStatus(`已定位至 ${p.name}（推荐任务：${p.hint}），等待卫星瓦片加载完毕后即可截图。`);
    };
    presetsList.append(btn);
  });

  // Search logic (ArcGIS + Nominatim fallback + direct lat,lng)
  let searchTimer = null;
  let searchSeq = 0;

  const renderSearchDropdown = (items) => {
    searchDropdown.replaceChildren();
    if (!items.length) {
      searchDropdown.hidden = true;
      return;
    }
    items.forEach(item => {
      const li = document.createElement('li');
      li.innerHTML = `<div class="map-res-title">${item.name}</div>${item.subtitle ? `<div class="map-res-sub">${item.subtitle}</div>` : ''}`;
      li.onmousedown = (e) => {
        e.preventDefault();
        searchInput.value = item.name;
        searchDropdown.hidden = true;
        moveToWgs84(item.lat, item.lng, 16, item.name);
        setStatus(`已定位到：${item.name}`);
      };
      searchDropdown.append(li);
    });
    searchDropdown.hidden = false;
  };

  const performSearch = async (jumpDirectly = true) => {
    const q = searchInput.value.trim();
    if (!q) { searchDropdown.hidden = true; return; }

    const coordMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const a = parseFloat(coordMatch[1]);
      const b = parseFloat(coordMatch[2]);
      const lat = Math.abs(a) > 90 ? b : a;
      const lng = Math.abs(a) > 90 ? a : b;
      searchDropdown.hidden = true;
      moveToWgs84(lat, lng, 16, `坐标(${lat.toFixed(4)},${lng.toFixed(4)})`);
      setStatus(`已定位至经纬度 (${lat.toFixed(5)}, ${lng.toFixed(5)})`);
      return;
    }

    const seq = ++searchSeq;
    searchBtn.disabled = true;
    searchBtn.textContent = '搜索中…';
    let items = [];
    try { items = await queryArcgis(q); } catch { items = []; }
    if (!items.length) {
      try { items = await queryNominatim(q); } catch { items = []; }
    }
    if (seq !== searchSeq) return;
    searchBtn.disabled = false;
    searchBtn.textContent = '定位';

    if (!items.length) {
      searchDropdown.hidden = true;
      if (jumpDirectly) setStatus('未找到匹配地点，可尝试加上城市名（如：上海浦东机场）或输入经纬度。', true);
      return;
    }
    if (jumpDirectly) {
      const first = items[0];
      moveToWgs84(first.lat, first.lng, 16, first.name);
      setStatus(`已定位到：${first.name}`);
      renderSearchDropdown(items.length > 1 ? items : []);
    } else {
      renderSearchDropdown(items);
    }
  };

  searchInput.oninput = () => {
    clearTimeout(searchTimer);
    const q = searchInput.value.trim();
    if (q.length < 2 || /^-?\d+(?:\.\d+)?\s*[,，\s]\s*-?\d+(?:\.\d+)?$/.test(q)) {
      searchDropdown.hidden = true;
      return;
    }
    searchTimer = setTimeout(() => performSearch(false), 450);
  };
  searchInput.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) performSearch(true);
  };
  searchBtn.onclick = () => performSearch(true);

  // Tile stitching capture (supports optional cropRect {x, y, w, h} relative to mapEl)
  let latestCapture = null;

  const updateSendButtonLabels = () => {
    const val = targetSelect.value;
    const temporal = val.startsWith('task-0-');
    if (captureOnly) {
      targetSelect.hidden = true;
      container.querySelector('label[for="map-target-select"]').hidden = true;
      sendRunBtn.hidden = true;
      sendOnlyBtn.textContent = '使用此截图进行地物分类';
      return;
    }
    sendRunBtn.hidden = temporal;
    sendOnlyBtn.textContent = temporal ? '装载截图，核对时相与范围' : '仅装载至工作台';
  };
  targetSelect.onchange = updateSendButtonLabels;
  updateSendButtonLabels();

  const captureTiles = (cropRect = null) => {
    const mapRect = mapEl.getBoundingClientRect();
    const fullW = Math.round(mapRect.width);
    const fullH = Math.round(mapRect.height);
    if (fullW <= 0 || fullH <= 0) {
      setStatus('地图尚未加载完成，请稍候。', true);
      return;
    }

    const sx = cropRect ? Math.max(0, Math.round(cropRect.x)) : 0;
    const sy = cropRect ? Math.max(0, Math.round(cropRect.y)) : 0;
    const sw = cropRect ? Math.min(fullW - sx, Math.round(cropRect.w)) : fullW;
    const sh = cropRect ? Math.min(fullH - sy, Math.round(cropRect.h)) : fullH;
    if (sw < 32 || sh < 32) {
      setStatus('框选区域太小（需 ≥ 32×32 px），请重新拖拽框选。', true);
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (!captureOnly) {
      ctx.fillStyle = '#09121a';
      ctx.fillRect(0, 0, sw, sh);
    }

    const tileImgs = mapEl.querySelectorAll('.leaflet-tile-pane img.leaflet-tile-loaded');
    let drawn = 0;
    tileImgs.forEach((img) => {
      if (!img.complete || img.naturalWidth === 0) return;
      const layerEl = img.closest('.leaflet-layer');
      if (layerEl && parseFloat(window.getComputedStyle(layerEl).opacity) === 0) return;
      const rect = img.getBoundingClientRect();
      if (rect.right < mapRect.left + sx || rect.left > mapRect.left + sx + sw ||
          rect.bottom < mapRect.top + sy || rect.top > mapRect.top + sy + sh) {
        return;
      }
      const dx = rect.left - mapRect.left - sx;
      const dy = rect.top - mapRect.top - sy;
      ctx.drawImage(img, dx, dy, rect.width, rect.height);
      drawn += 1;
    });

    if (drawn === 0) {
      setStatus('卫星影像瓦片尚未加载完成，请稍等片刻再试。', true);
      return;
    }

    try {
      if (captureOnly) {
        const rgba = ctx.getImageData(0, 0, sw, sh).data;
        for (let alpha = 3; alpha < rgba.length; alpha += 4) {
          if (!rgba[alpha]) {
            setStatus('所选区域的地图影像尚未全部加载，请等待或缩小选区后重试。', true);
            return;
          }
        }
      }
      const dataUrl = canvas.toDataURL('image/png');
      const nwRaw = map.containerPointToLatLng([sx, sy]);
      const neRaw = map.containerPointToLatLng([sx + sw, sy]);
      const swRaw = map.containerPointToLatLng([sx, sy + sh]);
      const seRaw = map.containerPointToLatLng([sx + sw, sy + sh]);
      const centerRaw = map.containerPointToLatLng([sx + sw / 2, sy + sh / 2]);

      const amapMode = isAmapLayer();
      const toWgs = (pt) => (amapMode ? gcj02ToWgs84(pt.lat, pt.lng) : { lat: pt.lat, lng: pt.lng });
      const nwWgs = toWgs(nwRaw);
      const seWgs = toWgs(seRaw);
      const centerWgs = toWgs(centerRaw);

      const gsdMetersX = map.distance(nwRaw, neRaw) / sw;
      const gsdMetersY = map.distance(nwRaw, swRaw) / sh;
      const coverageAreaSqm = sw * gsdMetersX * sh * gsdMetersY;
      const coverageMu = coverageAreaSqm / (2000 / 3);

      const zoom = map.getZoom();
      const srcTag = amapMode ? 'amap' : 'esri';
      const filename = `map_${srcTag}_z${zoom}_${centerWgs.lat.toFixed(4)}_${centerWgs.lng.toFixed(4)}.png`;
      const file = dataUrlToFile(dataUrl, filename);

      const geoMeta = {
        crs: 'WGS-84',
        sourceCrs: amapMode ? 'GCJ-02' : 'WGS-84',
        bounds: {
          west: Number(nwWgs.lng.toFixed(6)),
          south: Number(seWgs.lat.toFixed(6)),
          east: Number(seWgs.lng.toFixed(6)),
          north: Number(nwWgs.lat.toFixed(6)),
        },
        center: {
          lat: Number(centerWgs.lat.toFixed(6)),
          lng: Number(centerWgs.lng.toFixed(6)),
        },
        gsdMetersX: Number(gsdMetersX.toFixed(4)),
        gsdMetersY: Number(gsdMetersY.toFixed(4)),
        imageWidth: sw,
        imageHeight: sh,
        zoom,
        layer: activeLayerName,
        calibrated: true,
        sourceLabel: `卫星底图 (${amapMode ? '高德→WGS-84' : 'Esri WGS-84'}, Z${zoom})`,
      };

      latestCapture = {
        file,
        dataUrl,
        filename,
        width: sw,
        height: sh,
        center: { lat: centerWgs.lat, lng: centerWgs.lng, crs: 'WGS-84' },
        zoom,
        layer: activeLayerName,
        mode: cropRect ? '框选局部裁剪' : '全视窗合成',
        geoMeta,
      };

      previewImg.src = dataUrl;
      previewImg.style.cursor = 'zoom-in';
      previewImg.title = '点击弹窗放大查看截图原图';
      previewImg.onclick = () => {
        if (window.openPreviewLightbox) {
          window.openPreviewLightbox(previewImg, `卫星地图截图 (${latestCapture.mode})`, filename);
        }
      };
      const covText = coverageAreaSqm >= 10000
        ? `${Math.round(coverageAreaSqm).toLocaleString()} ㎡（${coverageMu.toFixed(1)} 亩 · ${(coverageAreaSqm / 10000).toFixed(2)} 公顷）`
        : `${Math.round(coverageAreaSqm).toLocaleString()} ㎡（${coverageMu.toFixed(2)} 亩）`;
      previewMeta.innerHTML = `
        <span>尺寸：<b>${sw} × ${sh} px</b></span>
        <span>方式：<b>${latestCapture.mode}</b></span>
        <span>中心（WGS-84）：<b>${centerWgs.lat.toFixed(5)}°, ${centerWgs.lng.toFixed(5)}° (Z${zoom})</b></span>
        <span>地面分辨率：<b>~${((gsdMetersX + gsdMetersY) / 2).toFixed(2)} m/px</b></span>
        <span>覆盖面积：<b>${covText}</b></span>
        <span>底图：<b>${activeLayerName}</b></span>
      `;
      dispatchPanel.hidden = false;
      updateSendButtonLabels();
      dispatchPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      setStatus(`✓ 已成功截取 ${sw} × ${sh} px 纯净卫星影像（合成 ${drawn} 块瓦片），请选择目标解译任务。`);
    } catch (err) {
      console.error(err);
      setStatus('当前底图瓦片存在跨域限制，请切换至「高德卫星图（纯图）」或「Esri 全球卫星图（纯图）」后重试。', true);
    }
  };

  fullCaptureBtn.onclick = () => {
    exitCropMode();
    captureTiles(null);
  };

  // Interactive Box-Crop Mode
  let cropMode = false;
  let dragging = false;
  let startPt = null;
  let currentRect = null;

  const exitCropMode = () => {
    cropMode = false;
    dragging = false;
    startPt = null;
    currentRect = null;
    cropLayer.hidden = true;
    cropRectEl.hidden = true;
    boxCropBtn.classList.remove('active');
    boxCropBtn.textContent = '✂ 框选区域截取';
    map.dragging.enable();
    map.scrollWheelZoom.enable();
  };

  const enterCropMode = () => {
    cropMode = true;
    cropLayer.hidden = false;
    cropRectEl.hidden = true;
    boxCropBtn.classList.add('active');
    boxCropBtn.textContent = '✕ 取消框选';
    map.dragging.disable();
    map.scrollWheelZoom.disable();
    setStatus('✂ 已进入框选模式：在卫星地图上拖拽矩形区域以精确截取解译切片。');
  };

  boxCropBtn.onclick = () => {
    if (cropMode) exitCropMode();
    else enterCropMode();
  };

  cropLayer.onpointerdown = (e) => {
    if (!cropMode) return;
    const r = stageWrap.getBoundingClientRect();
    dragging = true;
    startPt = { x: e.clientX - r.left, y: e.clientY - r.top };
    currentRect = { x: startPt.x, y: startPt.y, w: 0, h: 0 };
    cropRectEl.style.left = `${startPt.x}px`;
    cropRectEl.style.top = `${startPt.y}px`;
    cropRectEl.style.width = '0px';
    cropRectEl.style.height = '0px';
    cropRectEl.hidden = false;
    cropLayer.setPointerCapture(e.pointerId);
  };

  cropLayer.onpointermove = (e) => {
    if (!dragging || !startPt) return;
    const r = stageWrap.getBoundingClientRect();
    const curX = Math.max(0, Math.min(r.width, e.clientX - r.left));
    const curY = Math.max(0, Math.min(r.height, e.clientY - r.top));
    const x = Math.min(startPt.x, curX);
    const y = Math.min(startPt.y, curY);
    const w = Math.abs(curX - startPt.x);
    const h = Math.abs(curY - startPt.y);
    currentRect = { x, y, w, h };
    cropRectEl.style.left = `${x}px`;
    cropRectEl.style.top = `${y}px`;
    cropRectEl.style.width = `${w}px`;
    cropRectEl.style.height = `${h}px`;
    cropDimEl.textContent = `${Math.round(w)} × ${Math.round(h)} px`;
  };

  cropLayer.onpointerup = (e) => {
    if (!dragging) return;
    dragging = false;
    try { cropLayer.releasePointerCapture(e.pointerId); } catch {}
    const rect = currentRect;
    exitCropMode();
    if (rect && rect.w >= 32 && rect.h >= 32) {
      captureTiles(rect);
    } else {
      setStatus('框选区域过小，已取消本次截取。');
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && cropMode) exitCropMode();
  };
  window.addEventListener('keydown', onKeyDown);
  map.once('unload', () => window.removeEventListener('keydown', onKeyDown));

  closeDispatchBtn.onclick = () => {
    dispatchPanel.hidden = true;
  };

  downloadBtn.onclick = () => {
    if (!latestCapture) return;
    const a = document.createElement('a');
    a.href = latestCapture.dataUrl;
    a.download = latestCapture.filename;
    a.click();
  };

  const dispatch = (autoRun) => {
    if (!latestCapture) return;
    const val = targetSelect.value;
    let targetTask = 2;
    let slot = 0;
    if (val === 'task-0-t1') { targetTask = 0; slot = 0; }
    else if (val === 'task-0-t2') { targetTask = 0; slot = 1; }
    else if (val === 'task-1') { targetTask = 1; slot = 0; }
    else if (val === 'task-2') { targetTask = 2; slot = 0; }
    else if (val === 'task-3') { targetTask = 3; slot = 0; }

    window.removeEventListener('keydown', onKeyDown);
    onSendToTask({
      ...latestCapture,
      targetTask,
      slot,
      autoRun,
    });
  };

  sendRunBtn.onclick = () => dispatch(true);
  sendOnlyBtn.onclick = () => dispatch(false);
}
