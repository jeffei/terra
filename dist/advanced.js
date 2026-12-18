import {renderMapStudio, destroyMapStudio} from './map-view.js?v=13';
import {initSemanticChangeApp} from './semantic-change.js?v=15';
const $ = id => document.getElementById(id);
const canvas = $('view'), ctx = canvas.getContext('2d');
const layer = document.createElement('canvas'), paint = layer.getContext('2d', {willReadFrequently:true});
let file, image, labels, classes = [], points = [], masks = [], counts = [], previous, busy = false;

let resultModel, source, stroke, initialLabels;
let original = false;
let highlightTimer, candidateTimer;
const candidateEdges = new WeakMap();
let vertices = [];
let polygonClosed = false;
let polygonDrag = null;
let brushMask = null;
const brushPreviewColor = [255,210,86];
const pending = {id:255, name:'待判读', color:[105,105,105], assignable:false};
function classColor(id) {
  return id === pending.id ? pending.color : classes[id].color;
}

let samAvailable = true;
function controls() {
  for (const id of ['file','sample-choice','map-input','model']) $(id).disabled = busy;
  const locked = busy || original || !labels;
  $('ref-original').disabled = busy || !labels || !!stroke || !!polygonDrag;
  for (const row of $('stats').children) row.disabled = locked;
  for (const id of ['export','preview-export','report']) $(id).disabled = busy || !labels;
  $('classify').disabled = busy || !image;
  $('refine').disabled = locked || !samAvailable || !points.some(p=>p[2]);
  $('clear').disabled = locked || !points.length;
  $('candidate').disabled = locked || !masks.length;
  $('apply').disabled = locked || !masks.length;
  $('brush-apply').disabled = $('brush-clear').disabled = locked || !!stroke || !brushMask;
  $('polygon-apply').disabled = locked || !!polygonDrag || !polygonClosed;
  $('polygon-clear').disabled = locked || !!polygonDrag || !vertices.length;
  $('undo').disabled = locked || !previous;
  for (const id of ['point','edit-mode','assign','radius','opacity']) $(id).disabled = locked;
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
  brushMask = null;
  polygonDrag = null; polygonClosed = false;
  points = []; masks = []; vertices = [];
  $('candidate').replaceChildren();
}

// Trace exposed pixel edges, including holes and disconnected parts of the mask.
function candidateEdge(mask) {
  if (candidateEdges.has(mask)) return candidateEdges.get(mask);
  const width = canvas.width;
  const edge = new Path2D();
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    if (!mask[i-width]) { edge.moveTo(x,y); edge.lineTo(x+1,y); }
    if (!mask[i+width]) { edge.moveTo(x,y+1); edge.lineTo(x+1,y+1); }
    if (!x || !mask[i-1]) { edge.moveTo(x,y); edge.lineTo(x,y+1); }
    if (x === width-1 || !mask[i+1]) { edge.moveTo(x+1,y); edge.lineTo(x+1,y+1); }
  }
  candidateEdges.set(mask, edge);
  return edge;
}

function draw(highlight = null, pulse = false, reuseOverlay = false) {
  if (!image) return;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0);
  if (original || !labels) return;
  const mask = masks[Number($('candidate').value)];
  const scale = canvas.width/(canvas.getBoundingClientRect().width || canvas.width);
  if (!reuseOverlay) {
    const overlay = paint.createImageData(canvas.width,canvas.height);
    const alpha = Math.round(Number($('opacity').value)*2.55);
    for (let i=0;i<labels.length;i++) {
      const candidate = mask && mask[i];
      const selected = labels[i] === highlight;
      const color = brushMask?.[i] ? brushPreviewColor : selected ? [255,222,109] : candidate ? [255,207,53] : classColor(labels[i]);
      const j=i*4;
      overlay.data[j]=color[0]; overlay.data[j+1]=color[1]; overlay.data[j+2]=color[2];
      overlay.data[j+3]=brushMask?.[i] ? 160 : selected ? 222 : candidate ? (pulse ? 198 : 65) : alpha;
    }
    paint.putImageData(overlay,0,0);
  }
  ctx.drawImage(layer,0,0);
  if (mask) {
    const edge = candidateEdge(mask);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#201809'; ctx.lineWidth = 5 * scale; ctx.stroke(edge);
    ctx.strokeStyle = pulse ? '#fff' : '#ffda53'; ctx.lineWidth = 2 * scale; ctx.stroke(edge);
    ctx.restore();
  }
  if (vertices.length) {
    const path = polygonPath();
    ctx.save();
    ctx.lineWidth = 2 * scale;
    ctx.strokeStyle = '#ffe082';
    ctx.fillStyle = 'rgba(255,224,130,.16)';
    if (polygonClosed) ctx.fill(path, 'evenodd');
    ctx.stroke(path);
    ctx.fillStyle = '#ffe082';
    if (!polygonDrag || polygonDrag.vertex >= 0) {
      for (const [x,y] of vertices) {
        ctx.beginPath(); ctx.arc(x,y,3 * scale,0,2*Math.PI); ctx.fill();
      }
    }
    ctx.restore();
  }
  for (const [x,y,positive] of points) {
    ctx.beginPath(); ctx.arc(x,y,7*scale,0,2*Math.PI);
    ctx.fillStyle=positive?'#087f59':'#c63838';ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=scale;ctx.stroke();
    ctx.fillStyle='white';ctx.font='bold '+12*scale+'px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(positive?'+':'−',x,y);
  }
}

function statistics() {
  counts=new Uint32Array(256);
  let changed = 0;
  for (let i = 0; i < labels.length; i++) {
    counts[labels[i]]++;
    if (labels[i] !== initialLabels[i]) changed++;
  }
  $('ref-progress').textContent = `相较模型初判，已修正 ${changed.toLocaleString()} 个像素`;
  $('ref-stats-note').textContent = '当前分类的像素数与占比 · 点击类别在影像上定位';
  $('stats').replaceChildren();
  for (const c of classes) {
    const row=document.createElement('button');row.type='button';row.className='stat';
    row.onclick = () => {
      clearTimeout(highlightTimer);
      if (!counts[c.id]) { draw(); $('status').textContent = c.name+'在当前分类图中为 0 像素。'; return; }
      canvas.scrollIntoView({block:'nearest', behavior:'instant'});
      draw(c.id);
      $('status').textContent = c.name+' · '+counts[c.id].toLocaleString()+' 像素';
      const current = labels;
      let remaining = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 3;
      function next() {
        if (current !== labels || stroke) return;
        remaining--;
        draw(remaining % 2 ? c.id : null);
        if (remaining) highlightTimer = setTimeout(next, 400);
      }
      highlightTimer = setTimeout(next, 700);
    };
    const name=document.createElement('span'), dot=document.createElement('i'), n=document.createElement('span');
    dot.style.background='rgb('+c.color.join(',')+')';name.append(dot,c.name);
    n.textContent=counts[c.id].toLocaleString()+' px · '+(100*counts[c.id]/labels.length).toFixed(2)+'%';
    row.append(name,n);$('stats').append(row);
  }
}

function clearResult() {
  clearTimeout(highlightTimer);
  clearTimeout(candidateTimer);
  original = false;
  $('ref-original').textContent = '查看原图';
  initialLabels = labels = previous = stroke = resultModel = null;
  classes = [];
  counts = [];
  clearPrompts();
  $('assign').replaceChildren();
  $('result-model').textContent = '';
  $('stats').replaceChildren();
  $('ref-progress').textContent='模型初判完成后，可在图上修正类别和边界。';
  $('ref-stats-note').textContent='完成初判后可查看各类面积占比。';
  $('ref-download').textContent='';draw();
}

async function loadFile(next, origin = {type:'upload'}) {
  if(next.size>20*1024*1024) throw Error('文件超过 20 MB。');
  const bitmap=await createImageBitmap(next);
  if(Math.max(bitmap.width,bitmap.height)>4096){bitmap.close();throw Error('请裁剪到长边 4096 像素以内。');}
  image?.close();image=bitmap;file=next;source=origin;
  if (origin.type !== 'sample') $('sample-choice').selectedIndex = -1;
  canvas.width=layer.width=image.width;canvas.height=layer.height=image.height;
  canvas.style.setProperty('--ref-fit-width', (52 * image.width / image.height) + 'vh');
  $('stage-empty').hidden = true;
  canvas.hidden = false;
  const originLabel = {upload:'本地影像', sample:origin.name, map_capture:'地图截取'}[origin.type];
  const dateLabel = origin.acquisitionDate || '采集日期未知';
  $('caption').textContent = [originLabel, file.name, dateLabel, image.width+' × '+image.height+' px'].join('  ·  ');
  clearResult();
  return '影像已就绪，选择分类模型后点击“开始初判”。';
}
async function sampleFile(url) {
  const res = await fetch(url);
  if (!res.ok) throw Error('示例加载失败。');
  const blob = await res.blob();
  return new File([blob], url.split('/').pop(), {type:blob.type});
}
async function sample() {
  const choice = $('sample-choice').selectedOptions[0];
  await modelStatus;
  const recommended = [...$('model').options].find(o => o.value === choice.dataset.model);
  const input = await sampleFile(choice.value);
  const message = await loadFile(input, {
    type:'sample', name:choice.textContent, acquisitionDate:choice.value.endsWith('shanghai-2019.jpg')?'2019-07-29':null
  });
  if (!recommended || recommended.disabled) return '推荐的初判模型暂不可用，请手动选择其他模型。';
  $('model').value = recommended.value;
  return message;
}
$('sample-choice').onchange=()=>work('正在载入示例…',sample);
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
$('model').onchange=()=>{
  clearResult();
  controls();
  $('status').textContent = '已切换模型，点击“开始初判”生成分类图。';
};
$('ref-original').onclick=()=>{
  original = !original;
  $('ref-original').textContent = original ? '返回分类图' : '查看原图';
  $('status').textContent = original ? '正在查看原图，返回分类图后可继续校正。' : '已返回分类图。';
  draw();
  controls();
};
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
  clearResult();
  const runningBar = $('ref-running');
  runningBar.querySelector('strong').textContent = $('model').selectedOptions[0].textContent + ' · 正在初判…';
  runningBar.hidden = false;
  $('classify').textContent = '初判中…';
  const slow = $('model').value === 'segearth-ov3';
  let running = true;
  if (slow) $('status').textContent = 'SegEarth-OV3 正在按原尺寸分块分类，每块约需数分钟…';
  const timer = slow && setInterval(async () => {
    try {
      const state = await (await fetch('/api/status')).json();
      if (running && state.model === $('model').value && state.stage !== '空闲') $('status').textContent = state.stage;
    } catch {}
  }, 2000);
  let result;
  try {
    result = await request('classify');
    labels = await pixels(result.labels);
  } finally {
    running = false;
    clearInterval(timer);
    runningBar.hidden = true;
    $('classify').textContent = '开始初判';
  }
  initialLabels=labels.slice();classes=[...result.classes,pending];resultModel=result.model;$('result-model').textContent='当前结果 · '+$('model').selectedOptions[0].textContent;
  classes.filter(c=>c.assignable).forEach(c=>$('assign').add(new Option(c.name,c.id)));
  statistics();draw();return '分类完成。可用 SAM 2 修边，或绘制多边形校正类别。';
});
canvas.onclick=e=>{
  if (busy || original || !labels) return;
  const [x,y] = imagePosition(e);
  if ($('edit-mode').value !== 'sam' || points.length >= 64) return;
  points.push([x,y,Number($('point').value)]);
  masks=[];$('candidate').replaceChildren();draw();controls();$('status').textContent='已添加 '+points.length+' 个提示点。';
};
$('edit-mode').onchange=()=>{
  const mode = $('edit-mode').value;
  $('assign').closest('label').hidden = mode === 'erase';
  $('sam-tools').hidden = mode !== 'sam';
  $('brush-tools').hidden = mode !== 'erase' && mode !== 'brush';
  $('brush-actions').hidden = mode !== 'brush';
  $('brush-hint').textContent = mode === 'erase' ? '拖动擦除，将区域标为待判读。' : '可连续涂画多笔。黄色区域为草稿，选择目标类别后点击“应用类别”。';
  $('polygon-tools').hidden = mode !== 'polygon';
  canvas.classList.toggle('brushing', mode !== 'sam');
  clearPrompts();draw();controls();
};

// Simplify both halves of a closed stroke, preserving its major corners.
function simplifyContour(points, tolerance){
  function distance(p,a,b){
    const dx=b[0]-a[0],dy=b[1]-a[1];
    const t=dx||dy?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy))):0;
    return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy);
  }
  function simplify(line){
    let farthest=0,index=0;
    for(let i=1;i<line.length-1;i++){
      const d=distance(line[i],line[0],line[line.length-1]);
      if(d>farthest){farthest=d;index=i;}
    }
    if(farthest<=tolerance)return [line[0],line[line.length-1]];
    return [...simplify(line.slice(0,index+1)).slice(0,-1),...simplify(line.slice(index))];
  }
  const ring=points.slice();
  if(ring.length>3&&distance(ring[ring.length-1],ring[0],ring[0])<tolerance)ring.pop();
  let split=1;
  for(let i=2;i<ring.length;i++){
    if(distance(ring[i],ring[0],ring[0])>distance(ring[split],ring[0],ring[0]))split=i;
  }
  const result=[...simplify(ring.slice(0,split+1)).slice(0,-1),...simplify([...ring.slice(split),ring[0]]).slice(0,-1)];
  // Keep at least three points even for very small strokes.
  if(result.length<3){
    let third=ring.findIndex((_,i)=>i!==0&&i!==split);
    for(let i=1;i<ring.length;i++){
      if(i!==split&&distance(ring[i],ring[0],ring[split])>distance(ring[third],ring[0],ring[split]))third=i;
    }
    return [0,split,third].sort((a,b)=>a-b).map(i=>ring[i]);
  }
  return result;
}

function polygonPath() {
  const path = new Path2D();
  path.moveTo(...vertices[0]);
  for (const point of vertices.slice(1)) path.lineTo(...point);
  if (polygonClosed) path.closePath();
  return path;
}
$('polygon-clear').onclick = () => { vertices = []; polygonClosed = false; draw(); controls(); $('status').textContent = '已取消绘制。'; };
$('polygon-apply').onclick = () => {
  paint.clearRect(0,0,layer.width,layer.height);
  paint.fillStyle = '#fff';
  paint.fill(polygonPath(),'evenodd');
  const mask = paint.getImageData(0,0,layer.width,layer.height).data;
  const id = Number($('assign').value);
  const before = labels.slice();
  let filled = 0;
  for (let i=0; i<labels.length; i++) {
    if (mask[4*i+3] < 128) continue;
    labels[i] = id;
    filled++;
  }
  if (!filled) { $('status').textContent = '多边形未覆盖像素，请调整顶点。'; return; }
  previous = before;
  vertices = []; polygonClosed = false;
  statistics(); draw(); controls();
  $('status').textContent = '多边形已赋类为'+$('assign').selectedOptions[0].textContent+'，像素统计已更新。';
};
$('brush-apply').onclick = () => {
  const id = Number($('assign').value);
  previous = labels.slice();
  for (let i = 0; i < labels.length; i++) {
    if (brushMask[i]) labels[i] = id;
  }
  brushMask = null;
  statistics(); draw(); controls();
  $('status').textContent = '涂鸦已赋类为'+$('assign').selectedOptions[0].textContent+'，像素统计已更新。';
};
$('brush-clear').onclick = () => {
  brushMask = null; draw(); controls();
  $('status').textContent = '已取消本次涂鸦。';
};
function imagePosition(e) {
  const r=canvas.getBoundingClientRect();
  return [Math.floor((e.clientX-r.left)*canvas.width/r.width),Math.floor((e.clientY-r.top)*canvas.height/r.height)];
}

function paintTo(e) {
  const [x,y]=imagePosition(e), {radius,last,id}=stroke;
  const [x0,y0]=last, steps=Math.max(1,Math.ceil(Math.hypot(x-x0,y-y0)/radius));
  const target = stroke.draft ? brushMask : labels;
  ctx.fillStyle = stroke.draft ? 'rgba('+brushPreviewColor.join(',')+',0.63)' : 'rgba('+classColor(id).join(',')+','+Number($('opacity').value)/100+')';
  for(let step=1;step<=steps;step++) {
    const cx=Math.round(x0+(x-x0)*step/steps), cy=Math.round(y0+(y-y0)*step/steps);
    for(let row=Math.max(0,cy-radius);row<=Math.min(canvas.height-1,cy+radius);row++){
      const reach=Math.floor(Math.sqrt(radius*radius-(row-cy)**2));
      const left=Math.max(0,cx-reach), right=Math.min(canvas.width-1,cx+reach);
      if(right>=left)target.fill(id,row*canvas.width+left,row*canvas.width+right+1);
    }
    ctx.beginPath();ctx.arc(cx,cy,radius,0,2*Math.PI);
    ctx.save();ctx.clip();ctx.drawImage(image,0,0);ctx.fillRect(cx-radius,cy-radius,2*radius+1,2*radius+1);ctx.restore();
  }
  stroke.last=[x,y];
}
function polygonPosition(e) {
  const [x,y] = imagePosition(e);
  return [Math.max(0, Math.min(canvas.width,x)), Math.max(0, Math.min(canvas.height,y))];
}

function updatePolygonDrag(e, finishing = false) {
  const point = polygonPosition(e);
  if (polygonDrag.vertex >= 0) {
    vertices[polygonDrag.vertex] = point;
  } else {
    const last = vertices[vertices.length-1];
    const distance = Math.hypot(point[0]-last[0],point[1]-last[1]);
    const tracing = vertices.length > polygonDrag.startLength;
    if (distance < polygonDrag.scale * (finishing && tracing ? 2 : 6)) return;
    vertices.push(point);
  }
  draw(null,false,true);
}

function hasPolygonArea(outline) {
  if (outline.length < 3) return false;
  const [a,b] = outline;
  return outline.some(c => (b[0]-a[0])*(c[1]-a[1]) !== (b[1]-a[1])*(c[0]-a[0]));
}

canvas.ondblclick = e => {
  if (busy || original || !labels || $('edit-mode').value !== 'polygon' || polygonClosed) return;
  e.preventDefault();
  if (!hasPolygonArea(vertices)) {
    $('status').textContent = '请设置至少三个不在同一直线上的顶点。';
    return;
  }
  polygonClosed = true;
  draw(); controls();
  $('status').textContent = '已连接起点，可拖动顶点微调后应用类别。';
};

canvas.onpointerdown=e=>{
  if (busy || original || !labels || e.button !== 0) return;
  if ($('edit-mode').value === 'polygon') {
    if (polygonDrag) return;
    const point = polygonPosition(e);
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const vertex = !polygonClosed ? -1 : vertices.findIndex(([x,y]) => Math.hypot(x-point[0],y-point[1]) <= 10*scale);
    polygonDrag = {pointer:e.pointerId, vertex, scale, before:vertices, wasClosed:polygonClosed};
    if (vertex >= 0) {
      vertices = vertices.slice();
    } else {
      vertices = polygonClosed ? [] : vertices.slice();
      const last = vertices.at(-1);
      if (!last || Math.hypot(point[0]-last[0],point[1]-last[1]) > 2*scale) vertices.push(point);
      polygonClosed = false;
    }
    polygonDrag.startLength = vertices.length;
    clearTimeout(highlightTimer);
    e.preventDefault(); canvas.setPointerCapture(e.pointerId);
    draw(); controls();
    return;
  }
  const mode = $('edit-mode').value;
  if(stroke || !['erase','brush'].includes(mode))return;
  e.preventDefault();canvas.setPointerCapture(e.pointerId);
  const draft = mode === 'brush';
  stroke={draft, id:draft ? 1 : pending.id, pointer:e.pointerId, before:draft ? brushMask : labels.slice(), last:imagePosition(e), radius:Number($('radius').value)};
  if (draft) brushMask = brushMask?.slice() ?? new Uint8Array(labels.length);
  controls();
  paintTo(e);
};
canvas.onpointermove=e=>{
  if (polygonDrag?.pointer === e.pointerId) updatePolygonDrag(e);
  else if (stroke?.pointer === e.pointerId) paintTo(e);
};
canvas.onpointerup=e=>{
  if (polygonDrag?.pointer === e.pointerId) {
    updatePolygonDrag(e,true);
    if (polygonDrag.vertex < 0 && vertices.length > polygonDrag.startLength && vertices.length >= 3) {
      const outline = simplifyContour(vertices,8*polygonDrag.scale);
      if (hasPolygonArea(outline)) { vertices = outline; polygonClosed = true; }
    }
    polygonDrag = null; draw(); controls();
    $('status').textContent = polygonClosed ? '轮廓已闭合，可拖动圆点微调后应用类别。' : '已设置 '+vertices.length+' 个顶点，双击结束绘制。';
    return;
  }
  if(stroke?.pointer!==e.pointerId)return;
  paintTo(e);
  if (stroke.draft) {
    $('status').textContent='涂鸦待应用，可继续绘制或点击“应用类别”。';
  } else {
    previous=stroke.before; statistics();
    $('status').textContent='已清除所选区域的类别，计入待判读。';
  }
  stroke=null;draw();controls();
};
canvas.onlostpointercapture=e=>{
  if (polygonDrag?.pointer === e.pointerId) {
    vertices = polygonDrag.before; polygonClosed = polygonDrag.wasClosed; polygonDrag = null; draw(); controls();
  }
  if (stroke?.pointer === e.pointerId) {
    if (stroke.draft) brushMask = stroke.before;
    else labels = stroke.before;
    stroke=null; draw(); controls();
  }
};
$('clear').onclick=()=>{clearPrompts();draw();controls();$('status').textContent='提示点与候选轮廓已清除。';};
function previewCandidate() {
  clearTimeout(candidateTimer);
  clearTimeout(highlightTimer);
  const mask = masks[Number($('candidate').value)];
  if (!mask) { draw(); return; }
  const bounds = canvas.getBoundingClientRect();
  if (bounds.bottom <= 0 || bounds.top >= innerHeight) canvas.scrollIntoView({block:'center',behavior:'instant'});
  let steps = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 6;
  function frame() {
    if (mask !== masks[Number($('candidate').value)]) return;
    draw(null, steps > 0 && steps % 2 === 0);
    if (steps-- > 0) candidateTimer = setTimeout(frame, 340);
  }
  frame();
}
$('refine').onclick=()=>work('SAM 2.1 Tiny 正在生成候选轮廓…',async()=>{
  const result=await request('refine');
  const next=[];for(const url of result.masks) next.push(await pixels(url));
  masks=next;$('candidate').replaceChildren();
  masks.forEach((mask,i) => {
    const count = mask.reduce((sum,pixel) => sum + Number(pixel !== 0), 0);
    $('candidate').add(new Option(`候选 ${i+1} · ${count.toLocaleString()} 像素`,i));
  });
  previewCandidate();
  return masks.length?'金色轮廓标出当前候选范围，确认边界后可应用到分类图。':'未找到候选，请调整提示点。';
});
$('candidate').onchange=previewCandidate;
$('opacity').oninput=draw;
$('apply').onclick=()=>{
  const mask=masks[Number($('candidate').value)], id=Number($('assign').value);
  previous=labels.slice();for(let i=0;i<labels.length;i++)if(mask[i])labels[i]=id;
  clearPrompts();statistics();draw();controls();$('status').textContent='已更新分类图和像素统计。';
};
$('undo').onclick=()=>{labels=previous;previous=null;clearPrompts();statistics();draw();controls();$('status').textContent='已撤销上次校正。';};
function download(blob,suffix,button,filename = file.name) {
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=filename.replace(/\.[^.]+$/,'')+suffix;a.click();
  $('ref-download').textContent = '已发起下载 · ' + a.download;
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    button.animate([{backgroundColor:'var(--raised)'},{backgroundColor:'#387063'},{backgroundColor:'var(--raised)'}], {duration:650,iterations:2});
  }
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
function exportRaster(colored) {
  const raster=paint.createImageData(canvas.width,canvas.height);
  for(let i=0;i<labels.length;i++){const j=i*4;const id=labels[i];const rgb=classColor(id);
    raster.data[j]=colored?rgb[0]:id;raster.data[j+1]=colored?rgb[1]:id;raster.data[j+2]=colored?rgb[2]:id;raster.data[j+3]=255;}
  const filename = file.name;
  paint.putImageData(raster,0,0);
  layer.toBlob(blob => {
    if (!blob) { $('ref-download').textContent = 'PNG 生成失败，请重试。'; return; }
    download(blob,colored?'_color.png':'_labels.png',$(colored?'preview-export':'export'),filename);
  });
}
$('export').onclick=()=>exportRaster(false);
$('preview-export').onclick=()=>exportRaster(true);
$('report').onclick=()=>download(new Blob([JSON.stringify({file:file.name,width:canvas.width,height:canvas.height,model:resultModel,source,tileSize:512,overlap:resultModel.startsWith('mm-dino-')?'边缘回移':resultModel==='segearth-ov3'?0:64,classes:classes.map(c=>({...c,pixels:counts[c.id],fraction:counts[c.id]/labels.length}))},null,2)],{type:'application/json'}),'_classes.json',$('report'));
async function checkAdvancedStatus() {
  try {
    const res = await fetch('/api/advanced/status');
    if (!res.ok) return;
    const info = await res.json();
    const mmDino = $('model').querySelector('option[value="mm-dino-potsdam"]');
    mmDino.disabled = Boolean(info.mmDinoReason);
    if (info.mmDinoReason) mmDino.title = info.mmDinoReason;
    const segEarth = $('model').querySelector('option[value="segearth-ov3"]');
    if (info.segEarthReason) {
      segEarth.disabled = true;
      segEarth.title = info.segEarthReason;
    }
    samAvailable = Boolean(info.samAvailable);
    const samOption = $('edit-mode').querySelector('option[value="sam"]');
    if (!samAvailable && samOption) {
      samOption.disabled = true;
      samOption.textContent = 'SAM 2 · 提示点修边（当前环境未配置权重）';
      $('edit-mode').value = 'polygon';
      $('edit-mode').onchange();
    }
    if (!info.semanticChangeAvailable) {
      const warnEl = $('scd-backend-warn');
      if (warnEl) warnEl.hidden = false;
    }
  } catch {}
}
const modelStatus = checkAdvancedStatus();
const semanticApp = initSemanticChangeApp({
  openMapPicker,
  onCatalog(models) {
    for (const option of $('model').options) {
      const entry = models.find(m => m.id === option.value);
      if (entry) {
        option.textContent = entry.name;
        option.title = entry.unavailableReason || entry.desc;
      }
    }
  },
});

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
