export function canvasFor(image, max=512) {
  const canvas=document.createElement('canvas');
  const w = image.naturalWidth || image.width || 512;
  const h = image.naturalHeight || image.height || 512;
  const scale=Math.min(1,max/Math.max(w,h));
  canvas.width=Math.round(w*scale);
  canvas.height=Math.round(h*scale);
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  return canvas;
}
export async function backendRun(model,images,filenames,status,analysisMode="preview"){
  const form=new FormData();
  form.append('model',model);
  form.append('analysis_mode',analysisMode);
  for(let i=0;i<images.length;i++){
    const blob=images[i].uploadFile||await (await fetch(images[i].src)).blob();
    form.append('files',blob,filenames[i]);
  }
  status('已提交后端，正在使用 CPU 处理…');
  const timer=setInterval(async()=>{
    try{const response=await fetch('/api/status');if(response.ok){const state=await response.json();if(state.stage!=='空闲')status(state.stage)}}catch{}
  },2000);
  try{
    const response=await fetch('/api/infer',{method:'POST',body:form});
    if(!response.ok){
      let message='后端请求失败（'+response.status+'）';
      try{const error=await response.json();if(typeof error.detail==='string')message=error.detail}catch{}
      throw Error(message);
    }
    const result=await response.json();
    const image=await new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(Error('结果图无法读取'));image.src=result.image});
    return {canvas:canvasFor(image,images.length===2||result.data.classes?Math.max(image.width,image.height):512),summary:result.summary,rows:result.rows,data:result.data};
  }finally{clearInterval(timer)}
}
