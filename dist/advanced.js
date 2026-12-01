import {renderMapStudio, destroyMapStudio} from './map-view.js?v=13';
import {initSemanticChangeApp} from './semantic-change.js?v=5';
const $ = id => document.getElementById(id);
const canvas = $('view'), ctx = canvas.getContext('2d');
const layer = document.createElement('canvas'), paint = layer.getContext('2d', {willReadFrequently:true});
let file, image, labels, classes = [], points = [], masks = [], counts = [], previous, busy = false;

let resultModel, source, stroke;
const pending = {id:255, name:'待判读', color:[105,105,105], assignable:false};
function classColor(id) {
  return id === pending.id ? pending.color : classes[id].color;
}

let samAvailable = true;
function controls() {
  for (const id of ['file','sample','sample-choice','empty-file','empty-sample','map-input','model']) $(id).disabled = busy;
  $('classify').disabled = busy || !image;
  $('refine').disabled = busy || !labels || !samAvailable || !points.some(p=>p[2]);
  $('clear').disabled = busy || !points.length;
  $('candidate').disabled = busy || !masks.length;
  $('apply').disabled = busy || !masks.length;
  $('undo').disabled = busy || !previous;
  for (const id of ['point','edit-mode','assign','export','preview-export','report','opacity']) $(id).disabled = busy || !labels;
}

async function work(message, fn) {
  if (busy) return;
  busy = true;
  controls();
  $('status').textContent = message;
  try { $('status').textContent = await fn(); }
  catch (e) { $('status').textContent = e.message; }
  finally { busy = false; controls(); }
}

function clearPrompts() {
  points = []; masks = [];
  $('candidate').replaceChildren();
}

function draw() {
  if (!image) return;
  ctx.drawImage(image,0,0);
  if (labels) {
    const overlay = paint.createImageData(canvas.width,canvas.height);
    const mask = masks[Number($('candidate').value)];
    const alpha = Math.round(Number($('opacity').value)*2.55);
    for (let i=0;i<labels.length;i++) {
      const candidate = mask && mask[i];
      const color = candidate ? [255,255,255] : classColor(labels[i]);
      const j=i*4;
      overlay.data[j]=color[0]; overlay.data[j+1]=color[1]; overlay.data[j+2]=color[2];
      overlay.data[j+3]=candidate ? 150 : (labels[i] === pending.id ? 0 : alpha);
    }
    paint.putImageData(overlay,0,0); ctx.drawImage(layer,0,0);
  }
  const scale = canvas.width/(canvas.getBoundingClientRect().width || canvas.width);
  for (const [x,y,positive] of points) {
    ctx.beginPath(); ctx.arc(x,y,7*scale,0,2*Math.PI);
    ctx.fillStyle=positive?'#087f59':'#c63838';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=scale;ctx.stroke();
    ctx.fillStyle='white';ctx.font='bold '+12*scale+'px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(positive?'+':'−',x,y);
  }
}

function statistics() {
  counts=new Uint32Array(256);
  for (const id of labels) counts[id]++;
  $('stats').replaceChildren();
  for (const c of classes) {
    const row=document.createElement('div');row.className='stat';
    const name=document.createElement('span'), dot=document.createElement('i'), n=document.createElement('span');
    dot.style.background='rgb('+c.color.join(',')+')';name.append(dot,c.name);
    n.textContent=counts[c.id].toLocaleString()+' px · '+(100*counts[c.id]/labels.length).toFixed(2)+'%';
    row.append(name,n);$('stats').append(row);
  }
}

async function loadFile(next, origin = {type:'upload'}) {
  if(next.size>20*1024*1024) throw Error('文件超过 20 MB。');
  const bitmap=await createImageBitmap(next);
  if(Math.max(bitmap.width,bitmap.height)>4096){bitmap.close();throw Error('请裁剪到长边 4096 像素以内。');}
  image?.close();image=bitmap;file=next;source=origin;resultModel=null;$('result-model').textContent='';
  canvas.width=layer.width=image.width;canvas.height=layer.height=image.height;
  labels=null;previous=null;classes=[];clearPrompts();$('assign').replaceChildren();
  $('stage-empty').hidden = true;
  canvas.hidden = false;
  const originLabel = {upload:'本地影像', sample:origin.name, map_capture:'地图截取'}[origin.type];
  const dateLabel = origin.acquisitionDate || '采集日期未知';
  $('caption').textContent = [originLabel, file.name, dateLabel, image.width+' × '+image.height+' px'].join('  ·  ');
  $('stats').textContent='分类后显示像素数与占比。';draw();
  return '影像已就绪，选择分类模型后点击“开始初判”。';
}
async function sample() {
  const choice = $('sample-choice').selectedOptions[0];
  const res = await fetch(choice.value);
  if (!res.ok) throw Error('示例加载失败。');
  const blob = await res.blob();
  return loadFile(new File([blob], choice.value.split('/').pop(), {type:blob.type}), {
    type:'sample', name:choice.textContent, acquisitionDate:choice.value.endsWith('shanghai-2019.jpg')?'2019-07-29':null
  });
}
$('empty-file').onclick = () => $('file').click();
$('empty-sample').onclick = () => $('sample').click();
$('sample').onclick=()=>work('正在载入示例…',sample);
$('file').onchange=e=>{const next=e.target.files[0];e.target.value='';if(next)work('正在读取影像…',()=>loadFile(next));};

const picker=$('map-picker');
$('map-close').onclick=()=>picker.close();
picker.onclose=()=>{destroyMapStudio();$('capture-studio').replaceChildren();};

function openMapPicker(savedCenter, onCapture) {
  picker.showModal();
  renderMapStudio($('capture-studio'), {
    captureOnly:true,
    savedCenter: savedCenter || {lat:30.8975,lng:121.933,zoom:14},
    onSendToTask:capture=>{
      picker.close();
      onCapture(capture);
    }
  });
}

$('map-input').onclick=()=>{
  openMapPicker({lat:30.8975,lng:121.933,zoom:14}, capture => {
    work('正在装载地图截图…',()=>loadFile(capture.file,{type:'map_capture',layer:capture.layer,
      center:capture.center,zoom:capture.zoom,mode:capture.mode,acquisitionDate:null,geoMeta:capture.geoMeta||null}));
  });
};
$('model').onchange=()=>{if(labels)$('status').textContent='已切换待运行模型。点击“开始初判”后更新当前分类图。';};
$('zoom').onclick=()=>{
  const native=canvas.parentNode.classList.toggle('native');
  $('zoom').setAttribute('aria-pressed',String(native));
  $('zoom').textContent=native?'适应窗口':'原始大小';draw();
};

async function request(action) {
  const form=new FormData();form.append('file',file);form.append('model',$('model').value);form.append('points',JSON.stringify(points));
  const res=await fetch('/api/advanced/'+action,{method:'POST',body:form});
  if(!res.ok){const data=await res.json().catch(()=>({}));throw Error(data.detail || '推理服务暂不可用，请重试。');}
  return res.json();
}
async function pixels(url) {
  const img=new Image();img.src=url;await img.decode();
  if(img.width!==canvas.width || img.height!==canvas.height) throw Error('模型输出尺寸与原图不一致。');
  paint.drawImage(img,0,0);
  const data=paint.getImageData(0,0,img.width,img.height).data;
  const ids=new Uint8Array(img.width*img.height);
  for(let i=0;i<ids.length;i++) ids[i]=data[4*i];
  return ids;
}
$('classify').onclick=()=>work('正在本机按 512 × 512 像素分块分类…',async()=>{
  const slow = $('model').value === 'segearth-ov3';
  let running = true;
  if (slow) $('status').textContent = 'SegEarth-OV3 正在按原尺寸分块分类，每块约需数分钟…';
  const timer = slow && setInterval(async () => {
    try {
      const state = await (await fetch('/api/status')).json();
      if (running && state.model === 'segearth-ov3' && state.stage !== '空闲') $('status').textContent = state.stage;
    } catch {}
  }, 2000);
  let result;
  try { result = await request('classify'); }
  finally { running = false; clearInterval(timer); }
  labels=await pixels(result.labels);classes=[...result.classes,pending];resultModel=result.model;$('result-model').textContent='当前结果 · '+$('model').selectedOptions[0].textContent;
  previous=null;clearPrompts();$('assign').replaceChildren();
  classes.filter(c=>c.assignable).forEach(c=>$('assign').add(new Option(c.name,c.id)));
  statistics();draw();return '分类完成。可用 SAM 2 修边，或选择人工画笔直接校正。';
});
canvas.onclick=e=>{
  if($('edit-mode').value!=='sam' || busy || !labels || points.length>=64)return;
  const r=canvas.getBoundingClientRect();
  points.push([Math.min(canvas.width-1,Math.floor((e.clientX-r.left)*canvas.width/r.width)),Math.min(canvas.height-1,Math.floor((e.clientY-r.top)*canvas.height/r.height)),Number($('point').value)]);
  masks=[];$('candidate').replaceChildren();draw();controls();$('status').textContent='已添加 '+points.length+' 个提示点。';
};
$('edit-mode').onchange=()=>{
  const brush=$('edit-mode').value!=='sam';
  const erasing=$('edit-mode').value==='erase';
  $('assign').closest('label').hidden=erasing;
  $('brush-hint').textContent=erasing?'在误判处点击或拖动，清除分类覆盖并标为待判读。':'在图上点击或拖动，松开即更新统计。';
  $('sam-tools').hidden=brush;$('brush-tools').hidden=!brush;canvas.classList.toggle('brushing',brush);
  clearPrompts();draw();controls();
};

function brushPosition(e) {
  const r=canvas.getBoundingClientRect();
  return [Math.floor((e.clientX-r.left)*canvas.width/r.width),Math.floor((e.clientY-r.top)*canvas.height/r.height)];
}

function paintTo(e) {
  const [x,y]=brushPosition(e), {radius,id,last}=stroke;
  const [x0,y0]=last, steps=Math.max(1,Math.ceil(Math.hypot(x-x0,y-y0)/radius));
  ctx.fillStyle='rgb('+classColor(id).join(',')+')';
  for(let step=1;step<=steps;step++) {
    const cx=Math.round(x0+(x-x0)*step/steps), cy=Math.round(y0+(y-y0)*step/steps);
    for(let row=Math.max(0,cy-radius);row<=Math.min(canvas.height-1,cy+radius);row++){
      const reach=Math.floor(Math.sqrt(radius*radius-(row-cy)**2));
      const left=Math.max(0,cx-reach), right=Math.min(canvas.width-1,cx+reach);
      if(right>=left)labels.fill(id,row*canvas.width+left,row*canvas.width+right+1);
    }
    ctx.beginPath();ctx.arc(cx,cy,radius,0,2*Math.PI);
    if(id===pending.id){ctx.save();ctx.clip();ctx.drawImage(image,0,0);ctx.restore();}
    else ctx.fill();
  }
  stroke.last=[x,y];
}
canvas.onpointerdown=e=>{
  if(busy || !labels || stroke || $('edit-mode').value==='sam' || e.button!==0)return;
  e.preventDefault();canvas.setPointerCapture(e.pointerId);
  stroke={pointer:e.pointerId,before:labels.slice(),last:brushPosition(e),radius:Number($('radius').value),id:$('edit-mode').value==='erase'?pending.id:Number($('assign').value)};
  paintTo(e);
};
canvas.onpointermove=e=>{if(stroke?.pointer===e.pointerId)paintTo(e);};
canvas.onpointerup=e=>{
  if(stroke?.pointer!==e.pointerId)return;
  paintTo(e);previous=stroke.before;stroke=null;statistics();draw();controls();
  $('status').textContent=$('edit-mode').value==='erase'?'已清除所选区域的类别，计入待判读。':'画笔校正已应用，像素统计已更新。';
};
canvas.onlostpointercapture=e=>{
  if(stroke?.pointer===e.pointerId){labels=stroke.before;stroke=null;draw();}
};
$('clear').onclick=()=>{clearPrompts();draw();controls();$('status').textContent='提示点与候选轮廓已清除。';};
$('refine').onclick=()=>work('SAM 2.1 Tiny 正在生成候选轮廓…',async()=>{
  const result=await request('refine');
  const next=[];for(const url of result.masks) next.push(await pixels(url));
  masks=next;$('candidate').replaceChildren();
  masks.forEach((_,i)=>$('candidate').add(new Option('候选 '+(i+1),i)));
  draw();return masks.length?'白色覆盖区为当前候选。检查轮廓后选择类别并确认。':'未找到候选，请调整提示点。';
});
$('candidate').onchange=draw;$('opacity').oninput=draw;
$('apply').onclick=()=>{
  const mask=masks[Number($('candidate').value)], id=Number($('assign').value);
  previous=labels.slice();for(let i=0;i<labels.length;i++)if(mask[i])labels[i]=id;
  clearPrompts();statistics();draw();controls();$('status').textContent='已更新分类图和像素统计。';
};
$('undo').onclick=()=>{labels=previous;previous=null;clearPrompts();statistics();draw();controls();$('status').textContent='已撤销上次校正。';};
function download(blob,suffix) {
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=file.name.replace(/\.[^.]+$/,'')+suffix;a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function exportRaster(colored) {
  const raster=paint.createImageData(canvas.width,canvas.height);
  for(let i=0;i<labels.length;i++){const j=i*4;const id=labels[i];const rgb=classColor(id);
    raster.data[j]=colored?rgb[0]:id;raster.data[j+1]=colored?rgb[1]:id;raster.data[j+2]=colored?rgb[2]:id;raster.data[j+3]=255;}
  paint.putImageData(raster,0,0);layer.toBlob(blob=>download(blob,colored?'_color.png':'_labels.png'));
  $('status').textContent=colored?'已导出原尺寸彩色分类图。':'已导出原尺寸类别编码图，各像素编码的含义见统计 JSON。';
}
$('export').onclick=()=>exportRaster(false);
$('preview-export').onclick=()=>exportRaster(true);
$('report').onclick=()=>download(new Blob([JSON.stringify({file:file.name,width:canvas.width,height:canvas.height,model:resultModel,source,tileSize:512,overlap:resultModel==='segearth-ov3'?0:64,classes:classes.map(c=>({...c,pixels:counts[c.id],fraction:counts[c.id]/labels.length}))},null,2)],{type:'application/json'}),'_classes.json');
async function checkAdvancedStatus() {
  try {
    const res = await fetch('/api/advanced/status');
    if (!res.ok) return;
    const info = await res.json();
    const segEarth = $('model').querySelector('option[value="segearth-ov3"]');
    if (info.segEarthReason) {
      segEarth.disabled = true;
      segEarth.textContent += '（' + info.segEarthReason + '）';
    }
    samAvailable = Boolean(info.samAvailable);
    const samOption = $('edit-mode').querySelector('option[value="sam"]');
    if (!samAvailable && samOption) {
      samOption.disabled = true;
      samOption.textContent = 'SAM 2 · 提示点修边（当前环境未配置权重）';
      $('edit-mode').value = 'brush';
      $('edit-mode').onchange();
    }
    if (!info.semanticChangeAvailable) {
      const warnEl = $('scd-backend-warn');
      if (warnEl) warnEl.hidden = false;
    }
  } catch {}
}
checkAdvancedStatus();
const semanticApp = initSemanticChangeApp({ openMapPicker });

const drawer = $('adv-sidebar');
const backdrop = $('adv-backdrop');
const drawerToggle = $('adv-drawer-toggle');

function setDrawerOpen(open) {
  drawer.hidden = !open;
  backdrop.hidden = !open;
  drawerToggle.setAttribute('aria-expanded', String(open));
}

drawerToggle.onclick = () => setDrawerOpen(drawer.hidden);
$('adv-drawer-close').onclick = () => setDrawerOpen(false);
backdrop.onclick = () => setDrawerOpen(false);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !drawer.hidden) setDrawerOpen(false);
});

function switchAdvApp(appId, updateHash = true) {
  const isSemantic = appId === 'semantic-cd';
  $('app-seg-refine').hidden = isSemantic;
  $('app-semantic-cd').hidden = !isSemantic;
  $('adv-current-label').textContent = isSemantic ? '语义变化联判' : '地物解译精修';
  $('adv-crumb-app').textContent = isSemantic ? '语义变化联判' : '地物解译精修';
  document.querySelectorAll('.adv-nav-btn').forEach(btn => {
    const active = btn.dataset.advApp === (isSemantic ? 'semantic-cd' : 'seg-refine');
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });
  setDrawerOpen(false);
  if (updateHash) history.replaceState(null, '', '#' + (isSemantic ? 'semantic-cd' : 'seg-refine'));
  if (isSemantic) semanticApp?.ensureDefaultSample();
}

document.querySelectorAll('.adv-nav-btn').forEach(btn => {
  btn.onclick = () => switchAdvApp(btn.dataset.advApp);
});
if (location.hash === '#semantic-cd') switchAdvApp('semantic-cd', false);

work('正在载入示例…',sample);
