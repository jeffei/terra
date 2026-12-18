import {changeDinoSamples} from './changedino-samples.js?v=4';
import {
  originalRegions,
  formatPhysicalArea,
  buildGeoJsonFeatureCollection,
  csvCell,
} from './change-utils.mjs?v=2';

const $ = (id) => document.getElementById(id);

const SECOND_SAMPLE = {
  id: 'second00004', name: 'SECOND 00004 · 植被转为非植被地表',
  model: 'mambascd-tiny', segModel: 'SECOND', recommendation: 'MambaSCD-Tiny',
  files: ['assets/samples/second_00004/T1.png', 'assets/samples/second_00004/T2.png'],
};

const SAMPLES = [
  SECOND_SAMPLE,
  ...changeDinoSamples.map(s => ({...s, segModel: 'segformer-loveda'})),
  {
    id: 'levir00', model: 'changeformer', segModel: 'segformer-loveda', recommendation: 'ChangeFormer V6',
    name: 'LEVIR-CD+ 00 · 成片住宅新建（0.5 m/px）',
    gsdMeters: 0.5,
    files: ['assets/samples/levir_00_pre.jpg', 'assets/samples/levir_00_post.jpg'],
    dates: ['前期 T1', '后期 T2'],
  },
];

const RISK_LABEL = {
  high: '高关注',
  medium: '中关注',
  low: '疑似干扰',
};

function htmlEsc(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error('无法读取影像文件，请确认格式为 JPG / PNG / WebP。'));
    im.src = url;
  });
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function initSemanticChangeApp({ openMapPicker, onCatalog }) {
  const root = $('app-semantic-cd');
  if (!root) return;

  const sampleSelect = $('scd-sample');
  SAMPLES.forEach((s, i) => sampleSelect.add(new Option(s.name + ' · ' + s.recommendation, String(i))));

  const custom = new Option('自选影像', '');
  custom.disabled = custom.hidden = true;
  sampleSelect.add(custom);
  let activeSample = null;
  let modelCatalog = [];
  let slots = [null, null]; // { file, img, name, geoMeta, date }
  let busy = false;
  let result = null;
  let regions = [];
  let auditState = {};
  let viewMode = 'overlay'; // 'quad' | 'overlay' | 'swipe'
  let hideNoise = false;
  let filterCat = 'all';
  let page = 0;
  let swipePct = 50;
  let swipeTarget = 'raw'; // 'raw' | 'seg'
  let focusedId = null;
  const pageSize = 20;
  const isNoiseCategory = (cat) => cat === 'vegetation_noise' || cat === 'cloud_noise';

  function updateModelNotes() {
    const detInfo = modelCatalog.find((m) => m.id === $('scd-detector').value);
    const segInfo = modelCatalog.find((m) => m.id === $('scd-seg-model').value);
    const detNote = $('scd-detector-note');
    const segNote = $('scd-seg-note');
    if (detNote) detNote.textContent = detInfo?.unavailableReason || detInfo?.desc || '';
    if (segNote) segNote.textContent = segInfo?.unavailableReason || segInfo?.desc || '';
  }

  function populateModelSelect(select, items) {
    if (!select || !items.length) return;
    const prevValue = select.value;
    select.replaceChildren();
    items.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name;
      opt.disabled = m.available === false;
      if (opt.disabled) opt.textContent += '（暂不可用）';
      else if (m.localCached === false) opt.textContent += '（首次需联网下载）';
      select.append(opt);
    });
    const prevOpt = [...select.options].find((o) => o.value === prevValue && !o.disabled);
    const preferred = prevOpt
      || [...select.options].find((o) => !o.disabled && modelCatalog.find((item) => item.id === o.value)?.localCached !== false)
      || [...select.options].find((o) => !o.disabled);
    if (preferred) select.value = preferred.value;
  }

  async function loadModelCatalog() {
    try {
      const resp = await fetch('/api/models');
      if (!resp.ok) return;
      const data = await resp.json();
      modelCatalog = Array.isArray(data.models) ? data.models : [];
      onCatalog(modelCatalog);
      const mamba = modelCatalog.find(m => m.id === 'mambascd-tiny');
      if (mamba) modelCatalog.push({...mamba, id: 'SECOND', task: 1, name: 'MambaSCD-Tiny · SECOND 双时相地类', desc: '使用双时相语义头，只在 MambaSCD 检出的变化范围内提供地类。'});
      populateModelSelect($('scd-detector'), modelCatalog.filter((m) => m.task === 0));
      populateModelSelect($('scd-seg-model'), modelCatalog.filter((m) => m.task === 1 && m.semanticChange !== false));
      updateModelNotes();
    } catch {}
  }

  function setStatus(msg, isError = false) {
    const el = $('scd-status');
    el.textContent = msg;
    el.classList.toggle('error', isError);
  }

  function effectiveGeoMeta() {
    const base = slots[1]?.geoMeta || slots[0]?.geoMeta || null;
    const manual = parseFloat($('scd-gsd').value || '');
    const hasManual = Number.isFinite(manual) && manual > 0;
    if (!base && !hasManual) return null;
    if (base && !hasManual) return base;
    if (base) {
      const changed = Math.abs(manual - (base.gsdMetersX || 0)) > 1e-3;
      return {
        ...base,
        gsdMetersX: changed ? manual : base.gsdMetersX,
        gsdMetersY: changed ? manual : base.gsdMetersY,
        calibrated: true,
      };
    }
    return {
      crs: null,
      bounds: null,
      gsdMetersX: manual,
      gsdMetersY: manual,
      calibrated: true,
      sourceLabel: `手动标定分辨率 (${manual} m/px)`,
    };
  }

  function syncGsdInput() {
    const base = slots[1]?.geoMeta || slots[0]?.geoMeta || null;
    if (base?.gsdMetersX > 0) {
      $('scd-gsd').value = String(Number(base.gsdMetersX.toFixed(2)));
    } else if (!slots[0] && !slots[1]) {
      $('scd-gsd').value = '';
    }
  }

  function updateSlotMeta() {
    [0, 1].forEach((i) => {
      const el = $(i === 0 ? 'scd-meta-t1' : 'scd-meta-t2');
      const s = slots[i];
      if (!s) {
        el.textContent = '未载入影像';
        el.classList.remove('ready');
        return;
      }
      const geo = s.geoMeta?.center
        ? ` · WGS-84 (${s.geoMeta.center.lat.toFixed(4)}°, ${s.geoMeta.center.lng.toFixed(4)}°)`
        : (s.geoMeta?.gsdMetersX ? ` · ${s.geoMeta.gsdMetersX} m/px` : '');
      el.textContent = `${s.name} · ${s.img.naturalWidth}×${s.img.naturalHeight}${geo}`;
      el.classList.add('ready');
    });
  }

  function matchingPair() {
    return slots[0] && slots[1] &&
      slots[0].img.naturalWidth === slots[1].img.naturalWidth &&
      slots[0].img.naturalHeight === slots[1].img.naturalHeight;
  }

  function updateControls() {
    $('scd-run').disabled = busy || !matchingPair();
    ['scd-sample', 'scd-upload-t1', 'scd-upload-t2', 'scd-file-t1', 'scd-file-t2', 'scd-map-t1', 'scd-map-t2', 'scd-detector', 'scd-seg-model', 'scd-mode', 'scd-gsd'].forEach((id) => {
      $(id).disabled = busy;
    });
    const hasResult = Boolean(result);
    $('scd-results').hidden = !hasResult;
    $('scd-exports').hidden = !hasResult;
    $('scd-view-tabs').hidden = !hasResult;
    $('scd-hide-noise').parentElement.hidden = !hasResult;
    $('scd-export-json').disabled = busy || !hasResult;
    $('scd-export-csv').disabled = busy || !hasResult;
    $('scd-export-geojson').disabled = busy || !hasResult || !Boolean(effectiveGeoMeta()?.bounds);
  }

  function clearResult() {
    result = null;
    regions = [];
    auditState = {};
    focusedId = null;
    $('scd-shifts').replaceChildren();
    $('scd-summary-box').textContent = '联判完成后展示风险分类统计与物理面积。';
    $('scd-inspector').hidden = true;
    renderStandbyStage();
    updateControls();
  }

  function renderStandbyStage() {
    const stage = $('scd-stage');
    stage.replaceChildren();
    if (slots[0] || slots[1]) {
      const geo = effectiveGeoMeta();
      const box = document.createElement('div');
      box.className = 'scd-preview-pair';
      [0, 1].forEach((i) => {
        const card = document.createElement('div');
        card.className = 'scd-preview-card';
        const head = document.createElement('div');
        head.className = 'scd-pane-head';
        head.textContent = i === 0 ? '前期基准 (T1)' : '后期现势 (T2)';
        if (!slots[i]) {
          card.append(head, '等待载入影像');
          box.append(card);
          return;
        }
        const im = document.createElement('img');
        im.src = slots[i].img.src;
        im.alt = head.textContent;
        card.append(head, im);
        box.append(card);
      });
      stage.append(box);
      if (!slots[0] || !slots[1]) {
        setStatus('请继续载入' + (slots[0] ? '后期 T2' : '前期 T1') + ' 影像。');
      } else if (!matchingPair()) {
        setStatus('两期影像尺寸不一致，请更换尺寸匹配的影像或在同一地图视野重新截取。', true);
      } else {
        const geoHint = geo?.bounds
          ? `已绑定 WGS-84 坐标（~${((geo.gsdMetersX + geo.gsdMetersY) / 2).toFixed(2)} m/px）`
          : (geo?.gsdMetersX ? `已标定 ${geo.gsdMetersX} m/px` : '未标定物理分辨率');
        setStatus(`双时相影像已就绪（${slots[0].img.naturalWidth}×${slots[0].img.naturalHeight} · ${geoHint}），点击「开始语义变化联判」。`);
      }
      return;
    }
    const empty = document.createElement('div');
    empty.className = 'scd-empty';
    empty.innerHTML = '<strong>双时相语义变化联判台</strong><p>在上方选择样例或载入 T1 / T2 两期影像（支持直接从卫星地图截取），系统将联动变化检测与双时相地物分割，识别变化前后的预测地物类别并标记高关注建筑变化与植被季节干扰。</p>';
    stage.append(empty);
  }

  async function readSlot(file, geoMeta = null, date = null) {
    if (file.size > 20 * 1024 * 1024) {
      throw new Error('影像超过 20 MB，请裁剪后重试。');
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await loadImage(url);
      if (Math.max(img.naturalWidth, img.naturalHeight) > 4096) {
        throw new Error('请上传长边不超过 4096 像素的影像。');
      }
      return { file, img, name: file.name, geoMeta, date, url };
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  }

  function replaceSlots(next, sample = null) {
    slots.forEach((slot, i) => {
      if (slot && slot !== next[i]) URL.revokeObjectURL(slot.url);
    });
    slots = next;
    activeSample = sample;
    sampleSelect.value = sample ? String(SAMPLES.indexOf(sample)) : '';
    $('second-truth').hidden = sample?.id !== 'second00004';
    syncGsdInput();
    updateSlotMeta();
    clearResult();
  }

  async function loadCustom(idx, file, geoMeta) {
    if (busy) return;
    busy = true;
    updateControls();
    try {
      const slot = await readSlot(file, geoMeta);
      const next = activeSample ? [null, null] : [...slots];
      if (activeSample || slots[idx]?.geoMeta) $('scd-gsd').value = '';
      next[idx] = slot;
      replaceSlots(next);
      if (matchingPair()) $('scd-source').open = false;
    } catch (err) {
      setStatus(err.message, true);
    } finally {
      busy = false;
      updateControls();
    }
  }

  async function loadSample(idx) {
    const s = SAMPLES[idx];
    if (!s || busy) return;
    busy = true;
    updateControls();
    setStatus('正在载入双时相样例…');
    try {
      await catalogReady;
      const loaded = await Promise.all(s.files.map(async (u) => {
        const resp = await fetch(u);
        if (!resp.ok) throw new Error('样例影像加载失败。');
        const blob = await resp.blob();
        return new File([blob], u.split('/').pop(), { type: blob.type || 'image/jpeg' });
      }));
      const sampleGeo = s.gsdMeters ? {
        crs: null, bounds: null, gsdMetersX: s.gsdMeters, gsdMetersY: s.gsdMeters, calibrated: true,
        sourceLabel: `数据集标称分辨率 (${s.gsdMeters} m/px)`,
      } : null;
      const next = [];
      try {
        for (const file of loaded) next.push(await readSlot(file, sampleGeo, s.dates?.[next.length]));
      } catch (err) {
        next.forEach(slot => URL.revokeObjectURL(slot.url));
        throw err;
      }
      $('scd-gsd').value = s.gsdMeters ?? '';
      replaceSlots(next, s);
      $('scd-source').open = false;
      const missing = [];
      for (const [select, id, name] of [
        [$('scd-detector'), s.model, '变化检出'],
        [$('scd-seg-model'), s.segModel, '地物分割'],
      ]) {
        if ([...select.options].some(o => o.value === id && !o.disabled)) select.value = id;
        else missing.push(name);
      }
      updateModelNotes();
      if (missing.length) setStatus('推荐的' + missing.join('、') + '模型暂不可用，请手动选择其他模型。', true);
    } catch (err) {
      sampleSelect.value = activeSample ? String(SAMPLES.indexOf(activeSample)) : '';
      setStatus(err.message, true);
    } finally {
      busy = false;
      updateControls();
    }
  }

  function focusRegion(r) {
    focusedId = r.id;
    renderStage(true);
    for (const button of $('scd-leading').children) {
      button.setAttribute('aria-pressed', String(button.dataset.region === String(r.id)));
    }
    for (const card of $('scd-cards').querySelectorAll('.cd-card')) {
      card.classList.toggle('focused', card.dataset.region === String(r.id));
    }
    $('scd-stage').scrollIntoView({ behavior: 'instant', block: 'nearest' });
  }

  function renderStage(pulse = false) {
    if (!result) {
      renderStandbyStage();
      return;
    }
    const stage = $('scd-stage');
    stage.replaceChildren();

    const visibleRegions = hideNoise
      ? regions.filter((r) => !isNoiseCategory(r.transitionCategory))
      : regions;

    const selected = visibleRegions.find(r => r.id === focusedId);
    function markSelection(box) {
      if (!selected) return;
      const { polygon, xmin, ymin, xmax, ymax } = selected;
      const points = polygon?.length >= 3 ? polygon : [[xmin, ymin], [xmax, ymin], [xmax, ymax], [xmin, ymax]];
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.classList.add('scd-svg-overlay');
      svg.setAttribute('aria-hidden', 'true');
      svg.setAttribute('viewBox', `0 0 ${slots[1].img.naturalWidth} ${slots[1].img.naturalHeight}`);
      const shape = document.createElementNS(svg.namespaceURI, 'polygon');
      shape.setAttribute('points', points.map(p => p.join(',')).join(' '));
      shape.classList.add('scd-selected-region');
      if (pulse) shape.classList.add('scd-pulse');
      svg.append(shape);
      box.append(svg);
    }

    if (viewMode === 'quad') {
      const grid = document.createElement('div');
      grid.className = 'scd-quad-grid';
      const panes = [
        { title: `① 前期影像 (T1${slots[0]?.date ? ' · ' + slots[0].date : ''})`, src: slots[0].img.src, showBoxes: false },
        { title: `② 后期影像 (T2${slots[1]?.date ? ' · ' + slots[1].date : ''})`, src: slots[1].img.src, showBoxes: true },
        { title: '③ T1 地物语义图', src: result.t1_seg_image, showBoxes: false },
        { title: '④ T2 地物语义图', src: result.t2_seg_image, showBoxes: true },
      ];
      panes.forEach((p) => {
        const card = document.createElement('div');
        card.className = 'scd-quad-pane';
        const head = document.createElement('div');
        head.className = 'scd-pane-head';
        head.textContent = p.title;
        const box = document.createElement('div');
        box.className = 'scd-pane-canvas-wrap';
        const img = document.createElement('img');
        img.src = p.src;
        img.alt = p.title;
        box.append(img);
        if (p.showBoxes) {
          const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
          svg.setAttribute('viewBox', `0 0 ${slots[1].img.naturalWidth} ${slots[1].img.naturalHeight}`);
          svg.setAttribute('preserveAspectRatio', 'none');
          svg.classList.add('scd-svg-overlay');
          visibleRegions.slice(0, 60).forEach((r) => {
            const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
            const pts = (r.polygon || [[r.xmin, r.ymin], [r.xmax, r.ymin], [r.xmax, r.ymax], [r.xmin, r.ymax]])
              .map(([x, y]) => `${x},${y}`).join(' ');
            poly.setAttribute('points', pts);
            const c = `rgb(${(r.riskColor || [91, 225, 233]).join(',')})`;
            poly.setAttribute('fill', focusedId === r.id ? c : 'transparent');
            poly.setAttribute('fill-opacity', focusedId === r.id ? '0.32' : '0');
            poly.setAttribute('stroke', focusedId === r.id ? '#ffe082' : c);
            poly.setAttribute('stroke-width', focusedId === r.id ? '3.5' : '1.8');
            svg.append(poly);
          });
          box.append(svg);
        }
        markSelection(box);
        card.append(head, box);
        grid.append(card);
      });
      stage.append(grid);
      return;
    }

    if (viewMode === 'overlay') {
      const wrap = document.createElement('div');
      wrap.className = 'scd-overlay-wrap';
      const canvas = document.createElement('canvas');
      const w = slots[1].img.naturalWidth;
      const h = slots[1].img.naturalHeight;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(slots[1].img, 0, 0, w, h);

      const largest = [...visibleRegions].sort((a, b) => b.pixels - a.pixels).slice(0, 3);
      visibleRegions.forEach((r) => {
        const c = r.riskColor || [255, 76, 65];
        ctx.save();
        ctx.beginPath();
        const poly = r.polygon && r.polygon.length >= 3
          ? r.polygon
          : [[r.xmin, r.ymin], [r.xmax, r.ymin], [r.xmax, r.ymax], [r.xmin, r.ymax]];
        ctx.moveTo(poly[0][0], poly[0][1]);
        for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
        ctx.closePath();
        ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${focusedId === r.id ? 0.55 : 0.36})`;
        ctx.fill();
        ctx.lineWidth = focusedId === r.id ? Math.max(3, w / 220) : Math.max(1.5, w / 380);
        ctx.strokeStyle = focusedId === r.id ? '#ffe082' : `rgb(${c[0]},${c[1]},${c[2]})`;
        ctx.stroke();

        if (largest.includes(r) || focusedId === r.id) {
          const label = `#${r.id} ${r.t1Class}→${r.t2Class}`;
          ctx.font = `bold ${Math.max(11, Math.round(w / 52))}px sans-serif`;
          const tw = ctx.measureText(label).width + 10;
          const th = Math.max(16, Math.round(w / 36));
          const tx = Math.min(w - tw, Math.max(0, r.xmin));
          const ty = Math.max(0, r.ymin - th - 2);
          ctx.fillStyle = 'rgba(8,18,28,0.86)';
          ctx.fillRect(tx, ty, tw, th);
          ctx.fillStyle = '#eef8fb';
          ctx.fillText(label, tx + 5, ty + th - 4);
        }
        ctx.restore();
      });

      const legend = document.createElement('div');
      legend.className = 'scd-risk-legend';
      Object.values(result.transitionCounts || {}).filter((x) => x.count > 0).forEach((tc) => {
        const pill = document.createElement('span');
        pill.className = 'seg-legend-pill';
        pill.innerHTML = `<span class="seg-swatch" style="background:rgb(${tc.color.join(',')})"></span><span>${htmlEsc(tc.label)} (${tc.count})</span>`;
        legend.append(pill);
      });
      const frame = document.createElement('div');
      frame.className = 'scd-overlay-frame';
      frame.append(canvas);
      markSelection(frame);
      wrap.append(legend, frame);
      stage.append(wrap);
      return;
    }

    // swipe mode
    const swipeWrap = document.createElement('div');
    swipeWrap.className = 'scd-swipe-wrap';
    const bar = document.createElement('div');
    bar.className = 'scd-swipe-bar';
    const btnRaw = document.createElement('button');
    btnRaw.type = 'button';
    btnRaw.className = `cd-btn-pill ${swipeTarget === 'raw' ? 'active' : ''}`;
    btnRaw.textContent = '原图卷帘 (T1 ↔ T2)';
    btnRaw.onclick = () => { swipeTarget = 'raw'; renderStage(); };
    const btnSeg = document.createElement('button');
    btnSeg.type = 'button';
    btnSeg.className = `cd-btn-pill ${swipeTarget === 'seg' ? 'active' : ''}`;
    btnSeg.textContent = '语义图卷帘 (T1 语义 ↔ T2 语义)';
    btnSeg.onclick = () => { swipeTarget = 'seg'; renderStage(); };
    bar.append(btnRaw, btnSeg);

    const cmp = document.createElement('div');
    cmp.className = 'compare scd-compare';
    const leftSrc = swipeTarget === 'seg' ? result.t1_seg_image : slots[0].img.src;
    const rightSrc = swipeTarget === 'seg' ? result.t2_seg_image : slots[1].img.src;
    cmp.innerHTML = `
      <img src="${rightSrc}" alt="后期">
      <img id="scd-before-img" src="${leftSrc}" alt="前期" style="clip-path:inset(0 ${100 - swipePct}% 0 0)">
      <label class="left">前期 T1${swipeTarget === 'seg' ? ' · 语义' : ''}</label>
      <label class="right">后期 T2${swipeTarget === 'seg' ? ' · 语义' : ''}</label>
      <div class="divider" id="scd-swipe-div" style="left:${swipePct}%"></div>
      <input id="scd-swipe-range" type="range" min="0" max="100" value="${swipePct}" aria-label="双时相卷帘位置">
    `;
    cmp.querySelector('#scd-swipe-range').oninput = (e) => {
      swipePct = Number(e.target.value);
      cmp.querySelector('#scd-before-img').style.clipPath = `inset(0 ${100 - swipePct}% 0 0)`;
      cmp.querySelector('#scd-swipe-div').style.left = `${swipePct}%`;
    };
    cmp.style.aspectRatio = `${slots[1].img.naturalWidth} / ${slots[1].img.naturalHeight}`;
    markSelection(cmp);
    swipeWrap.append(bar, cmp);
    stage.append(swipeWrap);
  }

  function renderShifts() {
    const el = $('scd-shifts');
    el.replaceChildren();
    if (!result?.classShifts?.length) return;
    const title = document.createElement('div');
    title.className = 'scd-shifts-title';
    title.textContent = result.segModel === 'SECOND' ? '变化区域各地类占全图比例（T1 → T2）' : '全图地物覆盖消长对照（T1 → T2）';
    const list = document.createElement('div');
    list.className = 'scd-shifts-grid';
    result.classShifts
      .filter((c) => c.t1Fraction > 0.005 || c.t2Fraction > 0.005)
      .sort((a, b) => Math.abs(b.deltaFraction) - Math.abs(a.deltaFraction))
      .forEach((c) => {
        const deltaPct = (c.deltaFraction * 100).toFixed(1);
        const sign = c.deltaFraction >= 0 ? '+' : '';
        const item = document.createElement('div');
        item.className = 'scd-shift-item';
        item.innerHTML = `
          <span class="scd-shift-name"><i style="background:rgb(${c.color.join(',')})"></i>${htmlEsc(c.name)}</span>
          <span class="scd-shift-val">${(c.t1Fraction * 100).toFixed(1)}% → ${(c.t2Fraction * 100).toFixed(1)}% <b class="${c.deltaFraction >= 0.01 ? 'up' : (c.deltaFraction <= -0.01 ? 'down' : '')}">(${sign}${deltaPct}%)</b></span>
        `;
        list.append(item);
      });
    el.append(title, list);
  }

  function renderInspector() {
    const panel = $('scd-inspector');
    if (!result) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;

    const geoMeta = effectiveGeoMeta();
    const hasArea = regions.some((r) => typeof r.areaSqm === 'number');
    const highRegions = regions.filter((r) => r.risk === 'high');
    const noiseRegions = regions.filter((r) => isNoiseCategory(r.transitionCategory));
    const totalArea = hasArea ? regions.reduce((s, r) => s + (r.areaSqm || 0), 0) : null;
    const highArea = hasArea ? highRegions.reduce((s, r) => s + (r.areaSqm || 0), 0) : null;

    const ribbon = $('scd-ribbon');
    ribbon.innerHTML = `
      <div class="cd-ribbon-item">
        <span class="cd-ribbon-label">检出变化图斑</span>
        <span class="cd-ribbon-val accent">${regions.length} 处${totalArea !== null ? ' · ' + formatPhysicalArea(totalArea) : ''}</span>
      </div>
      <div class="cd-ribbon-item">
        <span class="cd-ribbon-label">高关注（新增/拆除）</span>
        <span class="cd-ribbon-val warn">${highRegions.length} 处${highArea !== null ? ' · ' + formatPhysicalArea(highArea) : ''}</span>
      </div>
      <div class="cd-ribbon-item">
        <span class="cd-ribbon-label">季节/云影疑似干扰</span>
        <span class="cd-ribbon-val success">${noiseRegions.length} 处 (${regions.length ? Math.round((noiseRegions.length / regions.length) * 100) : 0}%)</span>
      </div>
      <div class="cd-ribbon-item">
        <span class="cd-ribbon-label">空间参考</span>
        <span class="cd-ribbon-val">${geoMeta?.bounds ? `WGS-84 (~${geoMeta.gsdMetersX.toFixed(2)} m/px)` : (geoMeta?.gsdMetersX ? `标称 ${geoMeta.gsdMetersX} m/px` : '图像像素坐标')}</span>
      </div>
    `;

    const leading = regions.filter(r => !hideNoise || !isNoiseCategory(r.transitionCategory))
      .sort((a, b) => b.pixels - a.pixels).slice(0, 10);
    const list = $('scd-leading');
    list.replaceChildren();
    for (const r of leading) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.region = r.id;
      button.setAttribute('aria-pressed', String(focusedId === r.id));
      button.innerHTML = `<b>#${r.id}　${htmlEsc(r.t1Class)} → ${htmlEsc(r.t2Class)}</b><small>${r.areaSqm != null ? formatPhysicalArea(r.areaSqm) : r.pixels.toLocaleString() + ' 像素'} · ${htmlEsc(RISK_LABEL[r.risk] || r.risk)}</small>`;
      button.onclick = () => focusRegion(r);
      list.append(button);
    }
    $('scd-leading-note').textContent = leading.length
      ? `按面积列出前 ${leading.length} 处，点击定位图斑` : '当前没有可定位的变化图斑';
    $('scd-summary-box').innerHTML = `
      <div>高关注变化：<b>${highRegions.length} 处</b></div>
      <div>疑似季节/云影干扰：<b>${noiseRegions.length} 处</b></div>
      <div>${totalArea !== null ? `总面积：<b>${formatPhysicalArea(totalArea)}</b>` : `变化占比：<b>${((result.changedPixelFraction || 0) * 100).toFixed(2)}%</b>`}</div>
    `;

    const filters = $('scd-filters');
    filters.replaceChildren();
    const defs = [
      { id: 'all', label: '全部' },
      { id: 'unclassified', label: '地类待判定', optional: true },
      { id: 'construction', label: '疑似新增建设' },
      { id: 'demolition', label: '疑似拆除/清表' },
      { id: 'building_update', label: '建筑扩改建', optional: true },
      { id: 'water', label: '水陆变动' },
      { id: 'mobile_activity', label: '车船/航空器移动', optional: true },
      { id: 'land_cover_shift', label: '地表演替' },
      { id: 'vegetation_noise', label: '植被/季节干扰' },
      { id: 'cloud_noise', label: '云影遮挡干扰', optional: true },
    ];
    defs.forEach((d) => {
      const cnt = d.id === 'all' ? regions.length : regions.filter((r) => r.transitionCategory === d.id).length;
      if (d.optional && cnt === 0) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `cd-filter-btn ${filterCat === d.id ? 'active' : ''}`;
      b.textContent = `${d.label} (${cnt})`;
      b.onclick = () => { filterCat = d.id; page = 0; renderInspector(); };
      filters.append(b);
    });

    const toggleNoise = $('scd-hide-noise');
    toggleNoise.checked = hideNoise;

    const visible = regions.filter((r) => {
      if (hideNoise && isNoiseCategory(r.transitionCategory)) return false;
      return filterCat === 'all' || r.transitionCategory === filterCat;
    });

    const grid = $('scd-cards');
    grid.replaceChildren();
    if (!visible.length) {
      grid.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:28px;color:#829bab">当前筛选条件下暂无变化图斑。</div>';
      return;
    }

    const pages = Math.max(1, Math.ceil(visible.length / pageSize));
    page = Math.min(page, pages - 1);
    const pager = document.createElement('div');
    pager.style.gridColumn = '1/-1';
    const prevBtn = document.createElement('button');
    const nextBtn = document.createElement('button');
    prevBtn.type = nextBtn.type = 'button';
    prevBtn.className = nextBtn.className = 'cd-btn-pill';
    prevBtn.textContent = '上一页';
    nextBtn.textContent = '下一页';
    prevBtn.disabled = page === 0;
    nextBtn.disabled = page >= pages - 1;
    prevBtn.onclick = () => { page--; renderInspector(); };
    nextBtn.onclick = () => { page++; renderInspector(); };
    pager.append(prevBtn, document.createTextNode(` 第 ${page + 1}/${pages} 页 · 共 ${visible.length} 处 `), nextBtn);
    grid.append(pager);

    const origW = slots[1].img.naturalWidth;
    const origH = slots[1].img.naturalHeight;
    visible.slice(page * pageSize, (page + 1) * pageSize).forEach((r) => {
      const st = auditState[r.id]?.status || 'unverified';
      const card = document.createElement('div');
      card.className = `cd-card scd-risk-${r.risk} ${focusedId === r.id ? 'focused' : ''}`;

      card.dataset.region = r.id;
      const badgeClass = r.risk === 'high' ? 'false' : (r.risk === 'low' ? 'confirmed' : 'unverified');
      const head = document.createElement('div');
      head.className = 'cd-card-head';
      head.innerHTML = `<span class="cd-card-id">图斑 #${r.id} · ${htmlEsc(r.transitionLabel)}</span><span class="cd-status-badge ${badgeClass}">${RISK_LABEL[r.risk] || '待研判'}</span>`;

      const flow = document.createElement('div');
      flow.className = 'scd-flow-pill';
      flow.innerHTML = `
        <span class="scd-cls-chip"><i style="background:rgb(${(r.t1Color || [128,128,128]).join(',')})"></i>${htmlEsc(r.t1Class)} (${Math.round((r.t1Fraction || 0) * 100)}%)</span>
        <span class="scd-flow-arrow">→</span>
        <span class="scd-cls-chip"><i style="background:rgb(${(r.t2Color || [128,128,128]).join(',')})"></i>${htmlEsc(r.t2Class)} (${Math.round((r.t2Fraction || 0) * 100)}%)</span>
      `;

      const pad = 16;
      const sx = Math.max(0, r.xmin - pad);
      const sy = Math.max(0, r.ymin - pad);
      const sw = Math.min(origW - sx, r.width + pad * 2);
      const sh = Math.min(origH - sy, r.height + pad * 2);
      const cropsRow = document.createElement('div');
      cropsRow.className = 'cd-crops-row';
      [0, 1].forEach((idx) => {
        const col = document.createElement('div');
        col.className = 'cd-crop-col';
        const c = document.createElement('canvas');
        c.width = 130;
        c.height = 95;
        const ctx = c.getContext('2d');
        ctx.drawImage(slots[idx].img, sx, sy, sw, sh, 0, 0, 130, 95);
        if (idx === 1) {
          ctx.strokeStyle = `rgb(${(r.riskColor || [91, 225, 233]).join(',')})`;
          ctx.lineWidth = 2;
          ctx.strokeRect(((r.xmin - sx) / sw) * 130, ((r.ymin - sy) / sh) * 95, (r.width / sw) * 130, (r.height / sh) * 95);
        }
        col.append(c);
        const cap = document.createElement('span');
        cap.className = 'cd-crop-caption';
        cap.textContent = idx === 0 ? `前期 T1 (${r.t1Class})` : `后期 T2 (${r.t2Class})`;
        col.append(cap);
        cropsRow.append(col);
      });

      const specs = document.createElement('div');
      specs.className = 'cd-card-specs';
      specs.innerHTML = `
        ${r.areaSqm !== null ? `<div class="cd-spec-wide">物理面积: <b class="geo-highlight">${formatPhysicalArea(r.areaSqm)}</b></div>` : ''}
        ${r.centerGeo ? `<div class="cd-spec-wide">WGS-84: <b class="geo-highlight">${r.centerGeo[1].toFixed(5)}°N, ${r.centerGeo[0].toFixed(5)}°E</b></div>` : ''}
        <div>像素坐标: <b>[${Math.round(r.xmin)}, ${Math.round(r.ymin)}]</b></div>
        <div>分析像素: <b>${r.pixels.toLocaleString()}</b></div>
      `;

      const actions = document.createElement('div');
      actions.className = 'cd-card-actions';
      const locBtn = document.createElement('button');
      locBtn.type = 'button';
      locBtn.className = 'cd-btn-mini focus-btn';
      locBtn.textContent = '定位高亮';
      locBtn.onclick = () => focusRegion(r);
      const confBtn = document.createElement('button');
      confBtn.type = 'button';
      confBtn.className = `cd-btn-mini confirm-btn ${st === 'confirmed' ? 'active' : ''}`;
      confBtn.textContent = st === 'confirmed' ? '✓ 已确认变化' : '确认变化';
      confBtn.onclick = () => { auditState[r.id].status = st === 'confirmed' ? 'unverified' : 'confirmed'; renderInspector(); };
      const noiseBtn = document.createElement('button');
      noiseBtn.type = 'button';
      noiseBtn.className = `cd-btn-mini false-btn ${st === 'false_positive' ? 'active' : ''}`;
      noiseBtn.textContent = st === 'false_positive' ? '✕ 已标干扰' : '标为干扰';
      noiseBtn.onclick = () => { auditState[r.id].status = st === 'false_positive' ? 'unverified' : 'false_positive'; renderInspector(); };
      actions.append(locBtn, confBtn, noiseBtn);

      const note = document.createElement('textarea');
      note.placeholder = '核查备注（可填写地类流转复核意见）';
      note.value = auditState[r.id]?.note || '';
      note.maxLength = 1000;
      note.oninput = () => { auditState[r.id].note = note.value; };

      card.append(head, flow, cropsRow, specs, actions, note);
      grid.append(card);
    });
  }

  async function runSemanticChange() {
    if (busy || !matchingPair()) return;
    busy = true;
    clearResult();
    $('scd-source').open = false;
    const bar = $('scd-running');
    const models = ['scd-detector', 'scd-seg-model'].map(id => $(id).selectedOptions[0].textContent);
    bar.querySelector('strong').textContent = models.join(' + ') + ' · 正在联判…';
    bar.hidden = false;
    $('scd-run').textContent = '联判中…';
    setStatus('正在执行变化检出与双时相地物分割，请稍候。');
    try {
      const form = new FormData();
      form.append('files', slots[0].file, slots[0].name);
      form.append('files', slots[1].file, slots[1].name);
      form.append('detector', $('scd-detector').value);
      form.append('seg_model', $('scd-seg-model').value);
      form.append('analysis_mode', $('scd-mode').value);

      const resp = await fetch('/api/advanced/semantic-change', { method: 'POST', body: form });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        const detail = typeof err.detail === 'string'
          ? err.detail
          : (resp.status === 404 || Array.isArray(err.detail)
            ? '后端尚未加载最新联判接口，请重启服务（./start.sh）后刷新页面重试。'
            : '语义变化联判服务暂不可用，请检查服务是否已重启。');
        throw new Error(detail);
      }
      result = await resp.json();
      const geoMeta = effectiveGeoMeta();
      regions = originalRegions(result, slots[1].img.naturalWidth, slots[1].img.naturalHeight, geoMeta);
      auditState = {};
      regions.forEach((r) => {
        auditState[r.id] = {
          status: r.transitionCategory === 'vegetation_noise' ? 'false_positive' : 'unverified',
          note: '',
        };
      });
      filterCat = 'all';
      page = 0;
      focusedId = null;
      renderShifts();
      renderStage();
      renderInspector();
      setStatus(result.summary);
    } catch (err) {
      clearResult();
      setStatus(err.message, true);
    } finally {
      bar.hidden = true;
      $('scd-run').textContent = '开始语义变化联判';
      busy = false;
      updateControls();
    }
  }

  // Event bindings
  sampleSelect.onchange = () => loadSample(Number(sampleSelect.value));
  ['t1', 't2'].forEach((key, idx) => {
    const input = $('scd-file-' + key);
    $('scd-upload-' + key).onclick = () => input.click();
    input.onchange = () => {
      const file = input.files[0];
      input.value = '';
      if (file) loadCustom(idx, file);
    };
    $('scd-map-' + key).onclick = () => openMapPicker(null, cap => loadCustom(idx, cap.file, cap.geoMeta));
  });
  $('scd-gsd').oninput = () => {
    if (result) {
      regions = originalRegions(result, slots[1].img.naturalWidth, slots[1].img.naturalHeight, effectiveGeoMeta());
      renderInspector();
    } else {
      renderStandbyStage();
    }
    updateControls();
  };
  for (const id of ['scd-detector', 'scd-seg-model', 'scd-mode']) {
    $(id).onchange = () => {
      updateModelNotes();
      clearResult();
    };
  }
  $('scd-run').onclick = runSemanticChange;
  $('scd-view-tabs').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      viewMode = b.dataset.scdView;
      $('scd-view-tabs').querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
      renderStage();
    };
  });
  $('scd-hide-noise').onchange = (e) => {
    hideNoise = e.target.checked;
    if (hideNoise && regions.some(r => r.id === focusedId && isNoiseCategory(r.transitionCategory))) focusedId = null;
    renderStage();
    renderInspector();
  };
  $('scd-export-json').onclick = () => {
    if (!result) return;
    const payload = {
      reportName: '星图观测 · 语义变化联判报告',
      generatedAt: new Date().toISOString(),
      detector: result.detector,
      segModel: result.segModel,
      geoReference: effectiveGeoMeta(),
      classShifts: result.classShifts,
      transitionCounts: result.transitionCounts,
      regions: regions.map((r) => ({ ...r, auditStatus: auditState[r.id]?.status, note: auditState[r.id]?.note || '' })),
    };
    downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), `terra_semantic_change_${Date.now()}.json`);
  };
  $('scd-export-csv').onclick = () => {
    if (!result) return;
    const rows = [
      ['图斑编号', '语义流转判定', '前期主导地物', '后期主导地物', '关注级别', '中心经度(WGS84)', '中心纬度(WGS84)', '物理面积(㎡)', '物理面积(亩)', '分析像素', '核验状态', '备注'],
      ...regions.map((r) => [
        r.id, r.transitionLabel, r.t1Class, r.t2Class, RISK_LABEL[r.risk] || r.risk,
        r.centerGeo?.[0] ?? '', r.centerGeo?.[1] ?? '', r.areaSqm ?? '', r.areaMu ?? '',
        r.pixels, auditState[r.id]?.status || 'unverified', auditState[r.id]?.note || '',
      ]),
    ];
    downloadBlob(new Blob(['\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }), 'terra_semantic_change.csv');
  };
  $('scd-export-geojson').onclick = () => {
    if (!result) return;
    const geo = effectiveGeoMeta();
    const enrichedAudit = {};
    regions.forEach((r) => {
      const base = auditState[r.id] || { status: 'unverified', note: '' };
      enrichedAudit[r.id] = {
        ...base,
        note: `[${r.transitionLabel}: ${r.transitionSummary}] ${base.note}`.trim(),
      };
    });
    const fc = buildGeoJsonFeatureCollection(regions, enrichedAudit, {
      model: `${result.detector}+${result.segModel}`,
      createdAt: new Date().toISOString(),
      gsdMetersX: geo?.gsdMetersX,
      gsdMetersY: geo?.gsdMetersY,
    });
    fc.features.forEach((f, idx) => {
      const r = regions[idx];
      if (r) {
        f.properties.t1_class = r.t1Class;
        f.properties.t2_class = r.t2Class;
        f.properties.transition_label = r.transitionLabel;
        f.properties.risk = r.risk;
      }
    });
    downloadBlob(new Blob([JSON.stringify(fc, null, 2)], { type: 'application/geo+json;charset=utf-8' }), `terra_semantic_change_${Date.now()}.geojson`);
  };

  renderStandbyStage();
  updateControls();
  const catalogReady = loadModelCatalog();

  return {
    async ensureDefaultSample() {
      await catalogReady;
      if (!slots[0] && !slots[1] && !busy) {
        loadSample(0);
      }
    },
  };
}
