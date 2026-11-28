// Loaded synchronously in both page shells before their navigation handlers.
const headerScript = document.currentScript;
const advancedPage = headerScript.hasAttribute('data-advanced');
headerScript.insertAdjacentHTML('beforebegin', `<header><a class="brand" href="#top"><svg width="38" height="38" viewBox="0 0 40 40" fill="none"><path d="m20 3 16 9-16 10L4 12Z" fill="#5be1e9"/><path d="m4 18 16 10 16-10M4 25l16 10 16-10" stroke="#36abc4" stroke-width="4"/></svg><span>星图观测<small>TERRA SCOPE</small></span></a><button type="button" class="nav-toggle" aria-expanded="false" aria-controls="main-nav">菜单</button><nav id="main-nav" aria-label="主导航"><a href="#top" class="on">平台总览</a><a href="#caps">能力中心</a><a id="nav-advanced" href="advanced.html">高级应用</a><button id="navcase">案例演示</button><button id="navmap">卫星地图</button></nav><button class="source" id="sources"><i><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1v14"/></svg></i> 技术资料</button></header><dialog id="modal"><div class="modalhead"><span class="eyebrow">TERRA SCOPE</span><button aria-label="关闭" id="close">×</button></div><div id="detail"></div></dialog>`);
const menuToggle = document.querySelector('.nav-toggle');
const mainNav = document.querySelector('#main-nav');
function closeMainNav() {
  menuToggle.setAttribute('aria-expanded', 'false');
}
menuToggle.onclick = () => menuToggle.setAttribute('aria-expanded', String(menuToggle.getAttribute('aria-expanded') !== 'true'));
document.addEventListener('click', event => {
  if (!menuToggle.contains(event.target)) closeMainNav();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
    closeMainNav();
    menuToggle.focus();
  }
});
mainNav.addEventListener('focusout', event => {
  if (!mainNav.contains(event.relatedTarget) && event.relatedTarget !== menuToggle) closeMainNav();
});
if (advancedPage) {
  const header = document.querySelector('header');
  header.querySelectorAll('a[href^="#"]').forEach(a => a.href = '/' + a.getAttribute('href'));
  header.querySelector('.on').classList.remove('on');
  const active = header.querySelector('#nav-advanced');
  active.classList.add('on');
  active.setAttribute('aria-current','page');
  active.onclick = event => event.preventDefault();
  header.querySelector('#navcase').onclick = () => location.assign('/#cases');
  header.querySelector('#navmap').onclick = () => location.assign('/#map');
}
const q=s=>document.querySelector(s);
const zoo='https://github.com/PaddlePaddle/PaddleRS/blob/develop/docs/intro/model_zoo_cn.md';
const md=q('#modal'),d=q('#detail');function show(title,html){d.innerHTML='<h2 id="dialogtitle">'+title+'</h2>'+html;md.setAttribute('aria-labelledby','dialogtitle');if(!md.open)md.showModal();md.scrollTop=0}
function link(url,name){return '<a class="ref" target="_blank" rel="noopener" href="'+url+'">'+name+' ↗</a>'}
q('#sources').onclick=()=>show('解译方法与影像资料',
  '<h3>当前推理模型</h3><p>变化监测使用 ChangeFormer V6、BIT 或像素差基线，地物分类使用 FactSeg、DeepLabV3+ 等模型，目标检测使用 PP-YOLO 等模型，场景识别使用 ResNet50-vd 或 CLIP。各工作台可查看所选模型的适用类别。</p>'+link(zoo,'PaddleRS 模型库')+
  '<h3>其他机构方法 · 待接入评估</h3>'+['变化监测','地物分类','目标检测','场景识别'].map((title,i)=>'<h4>'+title+'</h4>'+methodList(i)).join('')+
  '<h3>长江口历史影像</h3><p>上海南汇海岸，Landsat 8 OLI，2016 年 7 月与 2019 年 7 月。</p>'+link('https://science.nasa.gov/earth/earth-observatory/the-expansion-of-shanghai-145968/','NASA 原始影像说明'));
q('#close').onclick=()=>md.close();md.addEventListener('click',e=>{if(e.target===md){let r=md.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)md.close()}});
