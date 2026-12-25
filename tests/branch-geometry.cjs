// Verify cached rendering against independent de Casteljau geometry, including
// resize, Telegram, growth, traffic width, the disconnected droop state, branches moved by hand and labels bent along them.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let normalCalls=0;
const math=Object.create(Math);math.hypot=(...v)=>{normalCalls++;return Math.hypot(...v);};
const context={window:{},Math:math,document:{documentElement:{dataset:{}}}};vm.createContext(context);
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../web/plasma.js'),'utf8'),context);const Plasma=context.Plasma=context.window.Plasma;
const source=fs.readFileSync(require('node:path').join(__dirname,'../web/branches.js'),'utf8');
const api='return { update, unmount, hoverAt, endHover, moveLeaf, clearLeaf, reset: () => reset() };';
vm.runInContext(source.replace(api,`globalThis.probe={
 setup(w,h,tg,k,state,moved){W=w;H=h;br.tg={active:tg,target:tg?1:0};br[k]={...state};shapes=moved||{};shapeRev++;},
 all(w,h,s,half,keys,moved,hold){W=w;H=h;sun=s;for(const k in br)delete br[k];halves.clear();for(const k of keys){br[k]={grow:1,speed:0,droop:0,active:true,target:1};if(half)halves.set(k,half[k]);}shapes=moved;held=hold?{k:hold}:null;shapeRev++;},
 pull(k,part,from,to){const c=geom(k),q=[...c.slice(part==='in'?0:4,part==='in'?4:8)];held={k,part,moved:true,from,at0:from,line:q,bend:(shapes[k]?.[part]||[0,0,0,0]).map(v=>v*c.kept[part==='in'?0:1])};pull(null,to);const h=held;held=null;return {at:h.at,kept:geom(k).kept[part==='in'?0:1],over:h.over};},
 jerk(k,shape){poise(k);shapes={[k]:shape};shapeRev++;trail(k);},sway(k,n,dt=1/60){const o=[];frameDt=dt;for(let i=0;i<n;i++){spring(k,br[k]);o.push(br[k].sag?[...br[k].sag]:null);}return o;},
 shape,geom,weave,plasma,rootPoint,netPoint,spine,where,middle,ribbon,footprint,tick(){clock+=1/60;}
};${api}`),context);
const probe=context.probe;assert(probe,'test hook missing');
function point(points,t){let row=points.map(p=>[...p]);while(row.length>1)row=row.slice(1).map((p,i)=>p.map((v,j)=>row[i][j]*(1-t)+v*t));return row[0];}
function reference(curve,t){const half=curve.terminal||t<=.5?curve.slice(0,4):curve.slice(4),u=curve.terminal?t:t<=.5?t*2:(t-.5)*2;
 const p=point(half,u),d=point(half.slice(1).map((p,i)=>p.map((v,j)=>3*(v-half[i][j]))),u),length=Math.hypot(...d)||1;
 return {p,n:[-d[1]/length,d[0]/length]};}
let maxError=0,cases=0;
for(const [width,height] of [[320,260],[800,480],[1200,700]])for(const tg of [false,true])for(const key of ['proxy','direct','zapret','tg'])for(const grow of [.01,.5,1])for(const [speed,droop,thin,active] of [[0,0,false,true],[2e6,.4,false,true],[10000,1,true,true],[0,1,false,false]]){
 const state={grow,speed,droop,thin,active,target:1};probe.setup(width,height,tg,key,state);
 const output=probe.shape(key,0),curve=probe.geom(key),steps=Math.max(2,Math.floor(80*grow));assert.equal(output.L.length,steps+1);
 const w0=thin||!active?1.8:2.4+1.4*Math.min(1,Math.log2(speed/1024+1)/10),w1=Math.max(1.2,w0*.7);
 // Точка 41 — правый торец таблички: ветвь не срезает угол под ней.
 for(let i=0;i<=steps;i++){const t=key==='tg'||i<=40?i/80:i===41?.500001:.5+(i-41)/78,{p,n}=reference(curve,t),w=(w0+(w1-w0)*t)/2,dy=droop*Math.sin(Math.PI*t*2)**2*14;
  for(const [actual,sign] of [[output.L[i],1],[output.R[i],-1]])for(let j=0;j<2;j++)maxError=Math.max(maxError,Math.abs(actual[j]-(p[j]+sign*n[j]*w+(j?dy:0))));
 }
 if(key==='tg'&&grow===1){assert.equal(curve.terminal,true);assert(Math.abs((output.L[80][0]+output.R[80][0])/2-curve[3][0])<1e-9,'Telegram must terminate at its node');}
 cases++;
}
assert(maxError<1e-9,`outline changed: ${maxError}`);
probe.setup(1000,480,true,'proxy',{grow:1,speed:2e6,droop:0,active:true,target:1});const first=probe.shape('proxy',0),left=first.L,vertex=left[40];normalCalls=0;
const rope=probe.weave('proxy')[0].L,bead=rope[20];
for(let i=0;i<120;i++){const current=probe.shape('proxy',i);assert.equal(current.L,left);assert.equal(current.L[40],vertex);probe.tick();assert.equal(probe.weave('proxy')[0].L,rope);assert.equal(rope[20],bead);}
assert.equal(normalCalls,0,'unchanged frames recompute normals');
probe.setup(1100,480,true,'proxy',{grow:1,speed:2e6,droop:0,active:true,target:1});probe.shape('proxy',0);assert(normalCalls>=81+80,'resize must rebuild geometry: 81 normals and 80 lengths between them');
// Жгуты сходятся в одну точку у кнопки, таблички и «Интернета», а между ними расходятся.
const wide=i=>Math.max(...probe.weave('proxy').map(r=>Math.max(Math.hypot(r.L[i][0]-r.R[i][0],r.L[i][1]-r.R[i][1]),Math.abs(r.off[i]))));
probe.setup(1100,480,false,'proxy',{grow:1,speed:9e5,droop:0,active:true,target:1,bloom:1,run:.3,shake:0});for(const i of [0,40,41,80])assert.equal(wide(i),0,`ветвь собрана в точке ${i}`);assert(Math.max(...Array.from({length:81},(_,i)=>wide(i)))>8,'в пути ветвь распушена');
// Подвинутая ветвь: табличка там, куда её поставили, концы — на кнопке и «Интернете», изгиб тянет линию за собой, но не за край.
const close=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])<1e-6,state={grow:1,speed:0,droop:0,active:true,target:1},root=()=>[...probe.rootPoint()],net=()=>[...probe.netPoint()];
// Изгибы логичные, как бы сильно ни тянули: одна плавная дуга, вперёд, не круто, без петель и узких поворотов.
function smooth(c,flat,what){for(const n of [0,4]){const q=c.slice(n,n+4),b=flat.slice(n,n+4),span=Math.hypot(q[3][0]-q[0][0],q[3][1]-q[0][1]);let turns=0,was=0;
 for(let i=0;i<=40;i++){const t=i/40,p=point(q,t),o=point(b,t),d1=q.slice(1).map((v,j)=>[3*(v[0]-q[j][0]),3*(v[1]-q[j][1])]),d=point(d1,t),d2=point(d1.slice(1).map((v,j)=>[2*(v[0]-d1[j][0]),2*(v[1]-d1[j][1])]),t);
  assert(Math.hypot(p[0]-o[0],p[1]-o[1])<=span*.285,`${what}: ветвь ушла слишком далеко`);assert(d[0]>0,`${what}: ветвь пошла назад`);assert(Math.atan2(Math.abs(d[1]),d[0])<1.15,`${what}: слишком круто`);
  const cross=d[0]*d2[1]-d[1]*d2[0],r=Math.hypot(...d)**3/(Math.abs(cross)||1e-9);assert(r>span*.2,`${what}: узкий поворот ${r}`);
  if(r<span*4){if(was*cross<0)turns++;was=cross;}}
 assert(turns<2,`${what}: ветвь виляет`);}}
let blocked=0;
for(const [w,h] of [[800,480],[1200,700]])for(const node of [[.4,.1],[.62,-.2],[.5,.3]])for(const bend of [undefined,[.1,.2,.05,.1],[0,3,0,3],[0,-9,0,-9],[4,0,4,0],[-4,2,-4,2],[0,5,0,-5],[0,-5,0,5],[2,-3,-2,3]]){
 probe.setup(w,h,false,'proxy',state,{proxy:{node}});const flat=probe.geom('proxy');
 probe.setup(w,h,false,'proxy',state,{proxy:{node,...(bend&&{in:bend,out:bend})}});const c=probe.geom('proxy'),a=root(),b=net();
 assert(close(c[0],a)&&close(c[7],b),'концы ветви на месте');assert(close(c.node,[a[0]+node[0]*(b[0]-a[0]),a[1]+node[1]*h]),'табличка там, куда её поставили');assert(close(c[3],c.node)&&close(c[4],c.node));
 for(let i=0;i<=40;i++){const {p}=reference(c,i/40);assert(p[0]>=0&&p[0]<=w&&p[1]>=0&&p[1]<=h,`ветвь в рамке: ${p}`);}
 if(bend===undefined)assert.deepEqual([...c.kept],[1,1]);else{smooth(c,flat,`${w}×${h}, ${node}, ${bend}`);if(Math.max(...bend.map(Math.abs))>1){assert(c.kept.every(k=>k<.3),'сильный рывок остановлен');blocked++;}}cases++;
}
for(const node of [[-9,-9],[9,9],[0,0],[1,0]]){probe.setup(800,480,false,'proxy',state,{proxy:{node}});const [x,y]=probe.geom('proxy').node;assert(x-80>root()[0]&&x+80<net()[0]&&y>28&&y<450,`табличка в рамке: ${x}, ${y}`);cases++;}

assert.equal(blocked,42);
// Все ветви сразу: куда ни поставь табличку, ветви не перекрещиваются и не проходят под чужими табличками,
// а когда её отпустили, ни она, ни соседние таблички не прыгают.
let seed=7,places=0;const rnd=()=>(seed=(seed*48271)%2147483647)/2147483647;
const views=[[1100,560,{x:150,y:290,r:70,node:480,lift:200},{proxy:88,direct:52,zapret:45,tg:52}],[700,400,{x:110,y:210,r:58,node:330,lift:120},{proxy:80,direct:50,zapret:42,tg:50}],[1000,480,null,null]];
const dots=k=>{const c=probe.geom(k),o=[];for(let h=0;h<(k==='tg'?4:8);h+=4)for(let i=0;i<=20;i++)o.push(point(c.slice(h,h+4),i/20));return o;};
const at=(o,x)=>{for(let i=1;i<o.length;i++)if(x>=o[i-1][0]&&x<=o[i][0])return o[i-1][1]+(o[i][1]-o[i-1][1])*(x-o[i-1][0])/((o[i][0]-o[i-1][0])||1);return null;};
const started=Date.now();
for(const [w,h,sun,half] of views)for(const keys of [['proxy','direct'],['proxy','direct','zapret'],['tg','proxy','direct','zapret']])for(const k of keys)for(let n=0;n<60;n++){
 const moved={[k]:{node:[rnd()*1.4-.2,rnd()*1.4-.7]}};probe.all(w,h,sun,half,keys,moved,k);const free=Object.fromEntries(keys.map(q=>[q,[...probe.geom(q).node]])),a=root(),b=net();
 const lines=Object.fromEntries(keys.map(q=>[q,dots(q)])),r=sun?sun.r+6:34;places++;
 for(const q of keys)for(const o of keys)if(q!==o){let side=0;for(const p of lines[q]){if(Math.hypot(p[0]-a[0],p[1]-a[1])<r||Math.hypot(p[0]-b[0],p[1]-b[1])<34)continue;const y=at(lines[o],p[0]);if(y===null)continue;const g=p[1]-y;if(Math.abs(g)<4)continue;assert(side*g>=0,`${w}×${h}: ${q} и ${o} перекрестились, ${k} в ${free[k]}`);side=g;}
  const [x,y]=free[o],hw=(half?half[o]:70);assert(!lines[q].some(p=>Math.abs(p[0]-x)<hw&&Math.abs(p[1]-y)<14),`${w}×${h}: ${q} проходит под табличкой ${o}`);}
 // Отпустили: сохранилось то, что видно.
 probe.all(w,h,sun,half,keys,{[k]:{node:[(free[k][0]-a[0])/(b[0]-a[0]),(free[k][1]-a[1])/h]}},null);
 for(const q of keys)assert(Math.hypot(probe.geom(q).node[0]-free[q][0],probe.geom(q).node[1]-free[q][1])<1.5,`${w}×${h}: отпустили ${k} — ${q} прыгнула: ${free[q]} → ${probe.geom(q).node}`);
}
// Ветвь гнётся как упругая нить: изгиб распределён по всей длине, без колен и резких дуг, где бы ни стояла табличка.
// Меряем поворот на каждой десятой части пути: он не больше, чем вдвое сильнее среднего.
function bends(c){const L=[];let len=0;for(const s of [c.slice(0,4),...(c.across?[c.across]:[]),...(c.terminal?[]:[c.slice(4)])]){let p=s[0];for(let i=1;i<=60;i++){const q=point(s,i/60),d=Math.hypot(q[0]-p[0],q[1]-p[1]);if(d<1e-6)continue;L.push([len+d/2,Math.atan2(q[1]-p[1],q[0]-p[0])]);len+=d;p=q;}}
 const at=x=>{const n=L.findIndex(v=>v[0]>=x),i=n<0?L.length-1:Math.max(1,n),[a,b]=[L[i-1],L[i]];return a[1]+(b[1]-a[1])*(x-a[0])/((b[0]-a[0])||1);},o=[];for(let i=5;i<=95;i++)o.push(Math.abs(at(len*(i+5)/100)-at(len*(i-5)/100))*180/Math.PI);
 return {max:Math.max(...o),ratio:Math.max(...o)/(o.reduce((a,b)=>a+b)/o.length)};}
let even=0,sharp=0;
for(const [w,h,sun,half] of views)for(const keys of [['proxy','direct'],['proxy','direct','zapret']])for(const k of keys)for(let n=0;n<40;n++){
 probe.all(w,h,sun,half,keys,n?{[k]:{node:[.2+rnd()*.6,rnd()-.5]}}:{},null);for(const q of keys){const b=bends(probe.geom(q));even++;sharp=Math.max(sharp,b.max);assert(b.max<24,`${w}×${h}: у «${q}» резкая дуга ${b.max}°, ${k} в ${probe.geom(k).node}`);if(b.max>6)assert(b.ratio<2.1,`${w}×${h}: изгиб «${q}» собран в одном месте: ${b.ratio}`);}}
// Тянут саму ветвь: точка, за которую взялись, идёт за мышью, соседняя половина подаётся следом, а в остальном ветвь не ломается.
let pulls=0,echoed=0;
for(const [w,h,sun,half] of views)for(const k of ['proxy','direct'])for(const part of ['in','out'])for(const u of [.3,.5,.7])for(const dy of [-60,-30,30,60,400]){
 probe.all(w,h,sun,half,['proxy','direct'],{},null);const c=probe.geom(k),i=part==='in'?0:4,from=point(c.slice(i,i+4),u),far=[...probe.geom(k)].slice(4-i,8-i).map(p=>[...p]),r=probe.pull(k,part,from,[from[0],from[1]+dy]),now=probe.geom(k);
 if(r.kept===1){pulls++;assert(Math.abs(r.at[1]-from[1]-dy)<1.5&&Math.abs(r.at[0]-from[0])<1,`${w}×${h}, ${k}, ${part}, ${u}: ветвь отстала от мыши: ${r.at} вместо ${from[1]+dy}`);}else assert(Math.sign(r.over)===Math.sign(dy)||r.over===0,'за пределом ветвь подаётся за рукой');
 const moved=Math.max(...now.slice(4-i,8-i).map((p,j)=>Math.hypot(p[0]-far[j][0],p[1]-far[j][1])));if(moved>2)echoed++;const b=bends(now);assert(b.max<48,`${w}×${h}, ${k}, ${part}, ${u}, ${dy}: излом ${b.max}°`);
}
assert(pulls>40&&echoed>90,`натяжение: ${pulls}, соседняя половина: ${echoed}`);
// Нить отстаёт от руки, догоняет её с лёгким перелётом и успокаивается меньше чем за секунду с небольшим.
probe.all(...views[0],['proxy','direct'],{},null);probe.jerk('proxy',{node:[.4,-.05]});
{const s=probe.sway('proxy',90),side=s.map(v=>v?v[0]:0),peak=Math.max(...side.map(Math.abs));assert(Math.abs(side[0])>4&&peak<=13,`нить отстаёт от руки: ${side[0]}`);
 assert(side.some(v=>v*side[0]<-.4),'лёгкий перелёт');assert(side.slice(70).every(v=>Math.abs(v)<.6),`успокоилась: ${side[70]}`);assert.equal(probe.sway('proxy',60).at(-1),null,'больше не считается');}
// Надписи изгибаются вместе с ветвью: табличка — часть той же дуги (без излома у торцов, середина на месте),
// а у метки каждая точка стоит на одном расстоянии от ветви и буквы не сжимаются и не расползаются.
let bent=0,turned=0;const [vw,vh,vs,vf]=views[0],LEN=[-44,-22,0,22,44];
for(const moved of [{},{proxy:{node:[.45,-.3]}},{proxy:{in:[0,-.12,0,-.12],out:[0,.1,0,.1]}},{zapret:{in:[0,.15,0,.15],out:[0,-3,0,-3]}},{tg:{node:[.5,-.42],in:[0,-2,0,-2]}}]){
 const keys=['tg','proxy','direct','zapret'];probe.all(vw,vh,vs,vf,keys,moved,null);
 for(const k of keys){
  const c=probe.geom(k),a=c.across,flat=(p,q)=>Math.atan2(q[1]-p[1],q[0]-p[0]),pts=probe.spine(k).pts,far=(x,y)=>Math.min(...pts.slice(1).map((b,i)=>{const a=pts[i],l=(b[0]-a[0])**2+(b[1]-a[1])**2||1,u=Math.max(0,Math.min(1,((x-a[0])*(b[0]-a[0])+(y-a[1])*(b[1]-a[1]))/l));return Math.hypot(a[0]+(b[0]-a[0])*u-x,a[1]+(b[1]-a[1])*u-y);}));
  assert(close(a[0],c[3])&&close(a[3],c[4]),`${k}: ветвь входит в торцы таблички`);assert(Math.hypot(point(a,.5)[0]-c.node[0],point(a,.5)[1]-c.node[1])<.6,`${k}: середина таблички на месте`);
  assert(Math.abs(flat(c[2],c[3])-flat(a[0],a[1]))<.02&&(k==='tg'||Math.abs(flat(c[4],c[5])-flat(a[2],a[3]))<.02),`${k}: у торца таблички нет излома`);
  const plate=probe.ribbon(k,probe.middle(k),0,vf[k]*2+18);for(const l of [-vf[k],-20,0,20,vf[k]]){const [x,y]=plate.at(l);assert(far(plate.mid[0]+x,plate.mid[1]+y)<1.2||k==='tg'&&l>0,`${k}: табличка лежит на ветви`);}
  for(const t of [.2,.32,.68,.8])for(const d of [-36,36])if(probe.footprint(k,probe.where(k,t),d,110,30)){
   const r=probe.ribbon(k,probe.where(k,t),d,110),at=LEN.map(l=>r.at(l)),real=at.map(([x,y])=>[r.mid[0]+x,r.mid[1]+y]);bent++;
   if(k!=='tg')for(const [x,y] of real)assert(Math.abs(far(x,y)-36)<3.5,`${k}, ${t}, ${d}: надпись отошла от ветви на ${far(x,y)}`);
   for(let i=1;i<5;i++){const step=Math.hypot(real[i][0]-real[i-1][0],real[i][1]-real[i-1][1]);assert(step>20&&step<22.6,`${k}, ${JSON.stringify(moved)}, ${t}, ${d}: буквы стоят ровно, а не ${step}`);}
   turned=Math.max(turned,Math.abs(at[4][2]-at[0][2]));
  }
 }
}
assert(bent>100&&turned>.25,`надписи изогнуты: ${bent}, ${turned}`);
// Плазма: рваная и живая, но не дотягивается до надписей (они начинаются в 21 px от оси) и собрана на концах отрезков.
let frames=0,contours=0;const spread={};
for(const speed of [0,2e4,1.2e6]){const seen=[];
 for(let n=0;n<40;n++){for(let i=0;i<9;i++)probe.tick();
  probe.setup(1100,480,false,'proxy',{grow:1,speed,droop:0,active:true,target:1,bloom:1,run:n*.06,lean:n%2?1:-1,shake:0});const {beds}=probe.plasma('proxy');assert.equal(beds.length,2);
  for(const bed of beds){let up=0,down=0,rows=0;
   for(let f=0;f<=bed.n-1.001;f+=.5){let a=0,b=0;for(let o=-20.8;o<=20.8;o+=.8)if(Plasma.at(bed,f,o)>0){a=Math.min(a,o);b=Math.max(b,o);}
    assert(Math.max(-a,b)<19.5,`плазма дотянулась до надписи: ${a}, ${b}`);seen.push(b-a);up+=Math.abs(a);down+=b;if(Math.abs(a+b)>1)rows++;}
   assert(Math.abs(bed.mid[0])+Math.abs(bed.mid[bed.n-1])<1e-6,'плазма начинается и кончается в элементе');
   for(const f of [0,bed.n-1.001])for(let o=-18;o<=18;o+=3)assert(Plasma.at(bed,f,o)<=0,'у торца плазма собрана');
   if(speed>1e6)assert(rows>bed.n*.4,'края не зеркальные');frames++;
   // Контур и поле говорят об одном: внутри контура — плазма, снаружи её нет.
   for(const level of [0,4]){const loops=[];let loop;Plasma.trace(bed,level,{beginPath(){},moveTo(){loop=[];loops.push(loop);},quadraticCurveTo(x,y){assert(Number.isFinite(x)&&Number.isFinite(y));loop.push([x,y]);},closePath(){}});contours+=loops.length;
    const inside=(x,y)=>{let odd=false;for(const l of loops)for(let i=0,j=l.length-1;i<l.length;j=i++){const [ax,ay]=l[i],[bx,by]=l[j];if(ay>y!==by>y&&x<(bx-ax)*(y-ay)/(by-ay)+ax)odd=!odd;}return odd;};
    if(n%8===0)for(let i=1;i<bed.n-1;i++)for(let r=1;r<Plasma.SIDE*2;r++){const o=(r-Plasma.SIDE)*Plasma.ROW,v=Plasma.at(bed,i,o);if(Math.abs(v-level)<.05)continue;const [x,y]=Plasma.spot(bed,i,o);assert.equal(inside(x,y),v>level,`контур разошёлся с полем: ${i}, ${o}, ${v}`);}}
  }}
 spread[speed]=seen.reduce((a,b)=>a+b,0)/seen.length;const mean=spread[speed];if(speed>1e6)assert(Math.sqrt(seen.reduce((a,b)=>a+(b-mean)**2,0)/seen.length)>mean*.25,'толщина плазмы неровная');
}
assert(spread[0]<spread[2e4]&&spread[2e4]<spread[1.2e6],`чем больше трафика, тем больше плазмы: ${JSON.stringify(spread)}`);
// «Никогда не проси об этом»: направляющие взлома выходят из элемента, идут рядом с плазмой и не задевают надписи; скобки смыкаются у самой таблички.
let rails=0;
{class Path{constructor(){this.lines=[];}moveTo(x,y){this.lines.push([[x,y]]);}lineTo(x,y){this.lines.at(-1).push([x,y]);}}
 context.Path2D=Path;vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../web/hack-net.js'),'utf8'),context);const Net=context.window.HackNet,drawn=[];
 const ctx={globalAlpha:1,save(){},restore(){},beginPath(){this.path=new Path();},moveTo(x,y){this.path.moveTo(x,y);},lineTo(x,y){this.path.lineTo(x,y);},stroke(path){drawn.push(path||this.path);}};
 for(const key of ['proxy','direct'])for(const moved of [{},{proxy:{node:[.6,-.2]},direct:{node:[.35,.25]}}]){
  probe.all(vw,vh,vs,vf,['tg','proxy','direct','zapret'],moved,null);const {beds}=probe.plasma(key);drawn.length=0;Net.rail(ctx,beds,'#fff',1);assert.equal(drawn.length,beds.length*2);
  beds.forEach((bed,b)=>{const axis=[];for(let f=0;f<=bed.n-1.001;f+=.1)axis.push(Plasma.spot(bed,f,0));const off=([x,y])=>Math.min(...axis.map(a=>Math.hypot(a[0]-x,a[1]-y)));
   const [line,notch]=[drawn[b*2].lines,drawn[b*2+1].lines];assert.equal(line.length,2);assert(notch.length>4,'засечек '+notch.length);
   for(const l of line){assert(off(l[0])<.5&&off(l.at(-1))<2.5,`направляющая висит отдельно: ${off(l[0])}, ${off(l.at(-1))}`);assert(Math.max(...l.map(off))>14,'направляющая идёт сбоку от плазмы');}
   for(const p of [...line,...notch].flat()){assert(p.every(Number.isFinite));assert(off(p)<21.2,`линия взлома дотянулась до надписи: ${off(p)}`);rails++;}
  });
  const q=probe.ribbon(key,.5,0,140);
  for(const taken of [.3,1]){drawn.length=0;Net.brackets(ctx,q,140,32,'#fff',taken);const [{lines}]=drawn;assert.equal(lines.length,4);
   const gap=Math.max(...lines.flat().map(([x,y])=>Math.hypot(x-q.mid[0],y-q.mid[1])))-Math.hypot(70,16);assert(taken<1?gap>8:gap<9,`скобки: ${taken}, ${gap}`);}
 }}
const each=(Date.now()-started)/places;
console.log(`${cases} branch geometry cases: max error ${maxError}; 120 warm frames: 0 normal recalculations, outline buffers reused; ${places} plate positions, ${each.toFixed(1)} ms each; ${bent} bent labels; ${frames} plasma frames, ${contours} contours; ${rails} rail points`);
