import {canvasFor} from './engine.js?v=12';

export function landcoverLayout(models, samples) {
  return `<div class="lc-grid">
    <section class="lc-view">
      <div class="lc-head"><strong id="lc-name">影像预览</strong><span id="lc-size"></span>
        <div id="lc-modes" hidden><button aria-pressed="true">原图</button><button aria-pressed="false">分割结果</button></div>
        <button id="lc-zoom" title="放大查看" aria-label="放大查看" hidden><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6"/></svg></button>
      </div>
      <div id="lc-stage"></div>
      <div class="lc-samples"><div><strong>示例影像 · ${samples.length} 张</strong><a id="lc-download" hidden download>下载原图</a>
          <div class="lc-pages"><button aria-label="上一页示例">&lt;</button><span aria-live="polite"></span><button aria-label="下一页示例">&gt;</button></div></div>
        <div class="lc-strip">${samples.map((s,i)=>`<button data-sample="${i}" title="${s.name}"><img alt="" src="${s.files[0]}"><span>${s.name}</span></button>`).join('')}</div>
      </div>
    </section>
    <aside class="lab-config lc-side">
      <div class="lc-settings">
        <label for="model-select">分类模型</label>
        <select id="model-select">${models.map(([id,name])=>`<option value="${id}">${name}</option>`).join('')}</select>
        <p class="model-note"></p>
        <div class="lc-tools"><div class="uploads"></div><button class="secondary" id="open-map-picker">卫星地图截取</button></div>
        <button class="primary run" id="run-analysis" disabled>开始分析</button>
        <p id="run-status" role="status" aria-live="polite"></p>
        <div id="lc-pending" hidden></div>
      </div>
      <section class="lab-output" hidden><div id="analysis-result"></div>
        <div id="exports" hidden><button class="secondary" id="export-png">导出 PNG</button><button class="secondary" id="export-json">导出 JSON</button></div>
      </section>
    </aside>
  </div>`;
}

const get = id => document.getElementById(id);

export function setupSamplePages() {
  const strip = document.querySelector('.lc-strip');
  const pager = document.querySelector('.lc-pages');
  const [prev, count, next] = pager.children;
  const items = [...strip.children];
  let page = 0, size = 1;
  function display(index) {
    page = Math.floor(index / size);
    const total = Math.ceil(items.length / size);
    items.forEach((item, i) => item.hidden = Math.floor(i / size) !== page);
    strip.style.gridTemplateColumns = `repeat(${size},minmax(0,1fr))`;
    pager.hidden = total <= 1;
    count.textContent = `${page + 1} / ${total}`;
    prev.disabled = page === 0;
    next.disabled = page === total - 1;
  }
  prev.onclick = () => display((page - 1) * size);
  next.onclick = () => display((page + 1) * size);
  strip.addEventListener('sample-selected', event => display(items.indexOf(event.target)));
  function resize() {
    const first = page * size;
    const selected = items.findIndex(item => !item.hidden && item.getAttribute('aria-pressed') === 'true');
    size = Math.max(1, Math.min(items.length, Math.floor((strip.clientWidth + 10) / 236)));
    display(selected < 0 ? first : selected);
  }
  resize();
  new ResizeObserver(resize).observe(strip);
}

export function previewLandcover(image, file, fileInput, remove, zoom) {
  const stage = get('lc-stage');
  stage.replaceChildren();
  get('lc-modes').hidden = true;
  for (const button of get('lc-modes').children) button.onclick = null;
  get('lc-zoom').onclick = null;
  get('lc-zoom').hidden = !image;
  get('lc-name').textContent = file || '影像预览';
  get('lc-size').textContent = image ? image.naturalWidth+' × '+image.naturalHeight+' px' : '';
  const link = get('lc-download');
  link.hidden = image?.sourceInfo?.type !== 'sample';
  if (!link.hidden) link.href = image.src;
  document.querySelectorAll('.lc-strip button').forEach(button => {
    const selected = button.title === image?.sourceInfo?.sample;
    if (selected && button.getAttribute('aria-pressed') !== 'true') {
      button.dispatchEvent(new Event('sample-selected', {bubbles:true}));
    }
    button.setAttribute('aria-pressed', String(selected));
  });
  const tools = get('workbench').querySelector('.uploads');
  fileInput.hidden = true;
  const upload = document.createElement('button');
  upload.className = 'secondary';
  upload.textContent = image ? '更换影像' : '上传影像';
  upload.onclick = () => fileInput.click();
  tools.append(fileInput, upload);
  if (!image) {
    const empty = document.createElement('button');
    empty.className = 'lc-empty';
    empty.innerHTML = '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3 17l6-6 4 4 2-2 6 5M15 4H4a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V10M20 2v6m-3-3h6"/></svg><strong>上传影像或选择下方示例</strong><span>JPG / PNG / WebP · 最大 20 MB</span>';
    empty.onclick = upload.onclick;
    stage.append(empty);
    return;
  }
  const clear = document.createElement('button');
  clear.textContent = '移除';
  clear.onclick = remove;
  tools.append(clear);
  image.hidden = false;
  stage.style.setProperty('--ratio', image.naturalWidth/image.naturalHeight);
  image.alt = '原始影像';
  stage.append(image);
  get('lc-zoom').onclick = () => zoom(stage.querySelector('canvas.lc-result:not([hidden])') || image);
}

export async function showLandcover(result, area) {
  const {classes, mask_image, label_map_b64, caveat} = result.data;
  const stage = get('lc-stage');
  const original = stage.querySelector('img');
  const mask = new Image();
  mask.src = mask_image || 'data:image/png;base64,' + label_map_b64;
  await mask.decode();
  const pixels = canvasFor(mask, Math.max(mask.naturalWidth,mask.naturalHeight));
  const ctx = pixels.getContext('2d');
  const ids = ctx.getImageData(0,0,pixels.width,pixels.height).data;
  const overlay = result.canvas;
  overlay.className = 'lc-result';
  overlay.setAttribute('aria-label','地物分类结果');
  const highlight = document.createElement('canvas');
  highlight.width = pixels.width;
  highlight.height = pixels.height;
  highlight.className = 'lc-highlight';
  stage.append(overlay,highlight);
  const modes = get('lc-modes');
  modes.hidden = false;
  const rows = classes.filter(c=>c.pixels>0).sort((a,b)=>b.pixels-a.pixels);
  area.innerHTML = `<div class="lc-caption"><strong>地物类别</strong><span>${rows.length} 类</span></div>
    <p>点击类别，在图中闪烁定位</p><div class="lc-list"></div><details><summary>模型说明</summary><p></p></details>`;
  area.querySelector('details p').textContent = caveat || result.summary;
  const list = area.querySelector('.lc-list');
  let animation;
  function reset() {
    animation?.cancel();
    highlight.hidden = true;
    list.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed','false');
  }
  function view(showResult) {
    reset();
    original.hidden = showResult;
    overlay.hidden = !showResult;
    modes.children[0].setAttribute('aria-pressed', String(!showResult));
    modes.children[1].setAttribute('aria-pressed', String(showResult));
  }
  modes.children[0].onclick = () => view(false);
  modes.children[1].onclick = () => view(true);
  view(true);
  for (const c of rows) {
    const row = document.createElement('button');
    row.setAttribute('aria-pressed','false');
    row.style.setProperty('--swatch','rgb('+c.color.join(',')+')');
    row.innerHTML = '<i></i><span></span><b></b>';
    row.querySelector('span').textContent = c.label_zh || c.label;
    row.querySelector('b').textContent = c.fraction < .001 ? '<0.1%' : (c.fraction*100).toFixed(1)+'%';
    row.title = c.pixels.toLocaleString()+' 像素';
    row.onclick = () => {
      view(true);
      if (stage.getBoundingClientRect().top < 0) stage.scrollIntoView({block:'center',behavior:'instant'});
      row.setAttribute('aria-pressed','true');
      const context = highlight.getContext('2d');
      const layer = context.createImageData(highlight.width,highlight.height);
      layer.data.fill(255);
      for (let i=0; i<ids.length; i+=4) layer.data[i+3] = ids[i] === c.id ? 230 : 0;
      context.putImageData(layer,0,0);
      highlight.hidden = false;
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      animation = highlight.animate({opacity:reduced ? [.65,.65] : [.1,1,.1]}, {duration:1200, iterations:reduced ? 1 : 3, easing:'ease-in-out'});
      animation.onfinish = reset;
    };
    list.append(row);
  }
}
