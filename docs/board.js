function inspectionCanvas(canvas,stage,onMark,onZoom) {
  const ctx = canvas.getContext('2d');
  let image, zoom = 1, base = 1;
  const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
  function geometry() {
    if (!image) return;
    base = Math.min(stage.clientWidth/image.width,stage.clientHeight/image.height);
    canvas.style.width = Math.max(1,Math.round(image.width*base*zoom))+'px';
    canvas.style.height = Math.max(1,Math.round(image.height*base*zoom))+'px';
    onZoom(zoom);
  }
  function setZoom(value,point) {
    if (!image) return;
    const box = canvas.getBoundingClientRect();
    const view = stage.getBoundingClientRect();
    const x = point?.x ?? (view.left+stage.clientWidth/2);
    const y = point?.y ?? (view.top+stage.clientHeight/2);
    const rx = (x-box.left)/box.width, ry = (y-box.top)/box.height;
    zoom = clamp(value,1,8);
    geometry();
    const next = canvas.getBoundingClientRect();
    stage.scrollLeft += next.left + rx*next.width - x;
    stage.scrollTop += next.top + ry*next.height - y;
  }
  function load(source) {
    image = source;
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    zoom = 1; stage.scrollTop = stage.scrollLeft = 0; geometry();
  }
  function rect(x,y,w,h,r,fill) {
    ctx.beginPath(); ctx.roundRect(x,y,w,h,Math.min(w/2,h/2,r)); ctx.fillStyle = fill; ctx.fill();
  }
  function draw(state,marks) {
    if (!image) return;
    const W = canvas.width, H = canvas.height;
    const u = Math.min(W/960,H/720);
    ctx.clearRect(0,0,W,H); ctx.fillStyle = 'white'; ctx.fillRect(0,0,W,H);
    ctx.drawImage(image,0,0,W,H);
    ctx.save();ctx.scale(u,u);
    const width = W/u, height = H/u;
    const m = state.meta;
    const lines = ['품번: '+m.part,'생산수량: '+m.qty.toLocaleString('ko-KR'),'라인: '+m.line,'생산일자: '+m.date];
    ctx.font = '600 12px "Malgun Gothic",sans-serif';
    const boxWidth = Math.min(width-16,Math.max(...lines.map(s=>ctx.measureText(s).width))+22);
    rect(8,8,boxWidth,80,5,'rgba(255,255,255,.79)');
    ctx.strokeStyle = '#267860';ctx.lineWidth=1.25;ctx.stroke();
    ctx.fillStyle='#102e27';ctx.textBaseline='middle';
    lines.forEach((s,i)=>ctx.fillText(s,18,20+i*17,boxWidth-20));
    const workers = new Map(state.workers.map(w=>[w.id,w]));
    ctx.font='bold 12px "Malgun Gothic",sans-serif';
    for (const mark of marks) {
      const worker=workers.get(mark.worker);
      if (!worker) continue;
      const w=Math.min(width,ctx.measureText(worker.name).width+12), h=17;
      const x=clamp(mark.x*width-w/2,0,width-w), y=clamp(mark.y*height-h/2,0,height-h);
      rect(x,y,w,h,5,worker.color);ctx.strokeStyle='white';ctx.lineWidth=.8;ctx.stroke();
      ctx.fillStyle='white';ctx.fillText(worker.name,x+6,y+h/2,w-10);
    }
    ctx.restore();
  }
  const fingers = new Map();
  let tap, previousDistance = 0;
  const pair = () => {
    const [a,b] = [...fingers.values()];
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.hypot(a.x-b.x,a.y-b.y)};
  };
  stage.addEventListener('pointerdown',e => {
    if (!image || e.button !== 0 || e.target !== canvas) return;
    stage.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    tap = fingers.size === 1 ? {x:e.clientX,y:e.clientY} : null;
    if (fingers.size === 2) previousDistance=pair().d;
  });
  stage.addEventListener('pointermove',e => {
    const old=fingers.get(e.pointerId);
    if (!old) return;
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if (fingers.size === 2) {
      const p=pair();
      if (previousDistance>0) setZoom(zoom*p.d/previousDistance,p);
      previousDistance=p.d;
    } else {
      if (tap && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>6) tap=null;
      if (!tap) { stage.scrollLeft+=old.x-e.clientX;stage.scrollTop+=old.y-e.clientY; }
    }
  });
  function release(e) {
    if (!fingers.has(e.pointerId)) return;
    fingers.delete(e.pointerId);
    if (e.type==='pointerup' && tap && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)<=6) {
      const r=canvas.getBoundingClientRect();
      const x=(e.clientX-r.left)/r.width, y=(e.clientY-r.top)/r.height;
      if (x>=0 && x<=1 && y>=0 && y<=1) onMark(x,y);
    }
    tap=null;
  }
  ['pointerup','pointercancel','lostpointercapture'].forEach(event=>stage.addEventListener(event,release));
  new ResizeObserver(geometry).observe(stage);
  return {load,draw,fit:()=>setZoom(1),scale:k=>setZoom(zoom*k)};
}
