// Keep the imagery in the same column while the independent review table spans both.
export function changeLayout(models, samples) {
  return `<div class="lc-grid cd-workspace">
    <section class="lc-view">
      <div class="lc-head">
        <strong id="cd-view-title">双时相影像</strong>
        <button class="secondary" id="cd-switch" hidden>查看输入影像</button>
        <button class="secondary" id="open-map-picker">从卫星地图截取</button>
      </div>
      <div class="uploads"></div>
      <section class="lab-output" hidden><div id="analysis-result"></div></section>
      <div class="lc-samples">
        <div><strong>示例影像 · ${samples.length} 组</strong>
          <span id="cd-downloads" hidden><a download>下载前期</a> <a download>下载后期</a></span>
          <div class="lc-pages"><button aria-label="上一页示例">&lt;</button><span aria-live="polite"></span><button aria-label="下一页示例">&gt;</button></div>
        </div>
        <div class="lc-strip">${samples.map((sample,i)=>`<button data-sample="${i}" title="${sample.name}">
          <img src="${sample.files[0]}" alt=""><span>${sample.name}<small>${sample.recommendation}</small></span>
        </button>`).join('')}</div>
      </div>
    </section>
    <aside class="lab-config lc-side">
      <div class="lc-settings">
        <label for="model-select">变化监测模型</label>
        <select id="model-select">${models.map(([id,name])=>`<option value="${id}">${name}</option>`).join('')}</select>
        <p class="model-note"></p>
        <button class="primary run" id="run-analysis" disabled>开始分析</button>
        <p id="run-status" role="status" aria-live="polite"></p>
        <div id="cd-pending" hidden></div>
        <div id="cd-stats" hidden></div>
        <div id="exports" hidden><button class="secondary" id="export-png">导出 PNG</button><button class="secondary" id="export-json">导出 JSON</button></div>
      </div>
    </aside>
    <div id="cd-review" hidden></div>
  </div>`;
}

export function showChangeView(result) {
  const grid = document.querySelector('.cd-workspace');
  grid.querySelector('.uploads').hidden = result;
  grid.querySelector('.lab-output').hidden = !result;
  grid.querySelector('#cd-view-title').textContent = result ? '变化分析结果' : '双时相影像';
  grid.querySelector('#cd-switch').textContent = result ? '查看输入影像' : '返回分析结果';
}

export function resetChangeView(images, samples) {
  showChangeView(false);
  document.getElementById('cd-switch').hidden = true;
  for (const id of ['cd-stats','cd-review','cd-pending']) {
    const section = document.getElementById(id);
    section.hidden = true;
    section.replaceChildren();
  }
  const name = images[0]?.sourceInfo?.sample;
  const selected = name && name === images[1]?.sourceInfo?.sample && samples.find(s => s.name === name);
  const links = document.getElementById('cd-downloads');
  links.hidden = !selected;
  if (selected) selected.files.forEach((file,i) => links.children[i].href = file);
  document.querySelectorAll('.lc-strip button').forEach(button => {
    const active = button.title === selected?.name;
    if (active && button.getAttribute('aria-pressed') !== 'true') {
      button.dispatchEvent(new Event('sample-selected', {bubbles:true}));
    }
    button.setAttribute('aria-pressed', String(active));
  });
}
