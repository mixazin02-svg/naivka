// Verify cached rendering against independent de Casteljau geometry, including
// resize, Telegram, growth, traffic width, the disconnected droop state and branches moved by hand.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
let normalCalls=0;
const math=Object.create(Math);math.hypot=(...v)=>{normalCalls++;return Math.hypot(...v);};
const context={window:{},Math:math};vm.createContext(context);
const source=fs.readFileSync(require('node:path').join(__dirname,'../web/branches.js'),'utf8');
const api='return { update, unmount, hoverAt, endHover, moveLeaf, clearLeaf, reset: () => reset() };';
vm.runInContext(source.replace(api,`globalThis.probe={
 setup(w,h,tg,k,state,moved){W=w;H=h;br.tg={active:tg,target:tg?1:0};br[k]={...state};shapes=moved||{};shapeRev++;},
 shape,geom,weave,rootPoint,netPoint,tick(){clock+=1/60;}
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
for(const [w,h] of [[800,480],[1200,700]])for(const node of [[.4,.1],[.62,-.2],[.5,.3]])for(const bend of [undefined,[.1,.2,.05,.1],[0,3,0,3],[0,-9,0,-9]]){
 probe.setup(w,h,false,'proxy',state,{proxy:{node,...(bend&&{in:bend,out:bend})}});const c=probe.geom('proxy'),a=root(),b=net();
 assert(close(c[0],a)&&close(c[7],b),'концы ветви на месте');assert(close(c.node,[a[0]+node[0]*(b[0]-a[0]),a[1]+node[1]*h]),'табличка там, куда её поставили');assert(close(c[3],c.node)&&close(c[4],c.node));
 for(let i=0;i<=40;i++){const {p}=reference(c,i/40);assert(p[0]>=0&&p[0]<=w&&p[1]>=0&&p[1]<=h,`ветвь в рамке: ${p}`);}
 if(bend===undefined)assert.deepEqual([...c.kept],[1,1]);cases++;
}
for(const node of [[-9,-9],[9,9],[0,0],[1,0]]){probe.setup(800,480,false,'proxy',state,{proxy:{node}});const [x,y]=probe.geom('proxy').node;assert(x-80>root()[0]&&x+80<net()[0]&&y>28&&y<450,`табличка в рамке: ${x}, ${y}`);cases++;}

console.log(`${cases} branch geometry cases: max error ${maxError}; 120 warm frames: 0 normal recalculations, outline buffers reused`);
