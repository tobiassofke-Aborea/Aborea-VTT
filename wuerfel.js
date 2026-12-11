// Würfel mit echter Physik – übernommen aus dem Würfeltisch der Aborea-Charakterbogen-App.
// Das Ergebnis steht vorher fest (es kommt vom Werfenden): Der Wurf wird erst unsichtbar
// durchgerechnet, dann werden die Zahlen so getauscht, dass oben der feste Wert liegt, und
// anschließend abgespielt. Jedes Fenster rechnet selbst – alle sehen dasselbe Ergebnis.

// Platzhalter für Dinge, die es nur in der App gibt (Klang, Vibration)
const clack = () => {}, buzz = () => {}, toneOf = () => 1, tHit = () => {};
const tb = { W: 400, H: 260, R: 24, grab: null };
const T_COL={4:["#c8705c","#e39a86","#5e2418"],6:["#efe8da","#ffffff","#4a3720"],8:["#7da36a","#a6c893","#2c4423"],10:["#d6a057","#f0c584","#5c3a0c"],12:["#9a85c2","#bcaee0","#3a2c5c"],20:["#6d9ac6","#9cc0e6","#1f3d5e"]};
const Q3={
  mul:(a,b)=>[a[0]*b[0]-a[1]*b[1]-a[2]*b[2]-a[3]*b[3],a[0]*b[1]+a[1]*b[0]+a[2]*b[3]-a[3]*b[2],a[0]*b[2]-a[1]*b[3]+a[2]*b[0]+a[3]*b[1],a[0]*b[3]+a[1]*b[2]-a[2]*b[1]+a[3]*b[0]],
  norm:q=>{const l=Math.hypot(q[0],q[1],q[2],q[3])||1;return [q[0]/l,q[1]/l,q[2]/l,q[3]/l];},
  rot:(q,v)=>{const w=q[0],x=q[1],y=q[2],z=q[3],tx=2*(y*v[2]-z*v[1]),ty=2*(z*v[0]-x*v[2]),tz=2*(x*v[1]-y*v[0]);
    return [v[0]+w*tx+(y*tz-z*ty),v[1]+w*ty+(z*tx-x*tz),v[2]+w*tz+(x*ty-y*tx)];},
  axis:(ax,ang)=>{const l=Math.hypot(ax[0],ax[1],ax[2]);if(l<1e-9)return [1,0,0,0];const s=Math.sin(ang/2)/l;return [Math.cos(ang/2),ax[0]*s,ax[1]*s,ax[2]*s];},
  rand:()=>{const u1=Math.random(),u2=Math.random()*2*Math.PI,u3=Math.random()*2*Math.PI,a=Math.sqrt(1-u1),b=Math.sqrt(u1);return [a*Math.sin(u2),a*Math.cos(u2),b*Math.sin(u3),b*Math.cos(u3)];}
};
const V3={sub:(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],dot:(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
  cross:(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
  nrm:a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return [a[0]/l,a[1]/l,a[2]/l];},sc:(a,k)=>[a[0]*k,a[1]*k,a[2]*k]};
function solidMake(s){
  const PHI=(1+Math.sqrt(5))/2,dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
  let V=[],F=[];
  const ico=[];for(const a of[-1,1])for(const b of[-PHI,PHI]){ico.push([0,a,b],[a,b,0],[b,0,a]);}
  if(s===4){V=[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]];F=[[0,1,2],[0,3,1],[0,2,3],[1,3,2]];}
  else if(s===6){for(const x of[-1,1])for(const y of[-1,1])for(const z of[-1,1])V.push([x,y,z]);
    for(let ax=0;ax<3;ax++)for(const sg of[-1,1])F.push(V.map((v,i)=>i).filter(i=>V[i][ax]===sg));}
  else if(s===8){V=[[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];for(const a of[0,1])for(const b of[2,3])for(const c of[4,5])F.push([a,b,c]);}
  else if(s===20){V=ico.slice();const n=V.length;
    for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)for(let k=j+1;k<n;k++)
      if(Math.abs(dist(V[i],V[j])-2)<1e-6&&Math.abs(dist(V[j],V[k])-2)<1e-6&&Math.abs(dist(V[i],V[k])-2)<1e-6)F.push([i,j,k]);}
  else if(s===12){const ip=1/PHI;for(const x of[-1,1])for(const y of[-1,1])for(const z of[-1,1])V.push([x,y,z]);
    for(const a of[-ip,ip])for(const b of[-PHI,PHI]){V.push([0,a,b],[a,b,0],[b,0,a]);}
    for(const p of[[0,1,2],[1,2,0],[2,0,1],[1,0,2],[0,2,1],[2,1,0]]){const N=ico.map(v=>[v[p[0]],v[p[1]],v[p[2]]]);
      const ff=N.map(n=>{const d=V.map(v=>V3.dot(v,n)),mx=Math.max(...d);return V.map((v,i)=>i).filter(i=>d[i]>mx-1e-6);});
      if(ff.every(f=>f.length===5)){F=ff;break;}}}
  else{const c=Math.cos(Math.PI/5),z0=.105,h=z0*(1+c)/(1-c);
    V.push([0,0,h],[0,0,-h]);for(let k=0;k<5;k++){const a=k*2*Math.PI/5;V.push([Math.cos(a),Math.sin(a),z0]);}
    for(let k=0;k<5;k++){const a=k*2*Math.PI/5+Math.PI/5;V.push([Math.cos(a),Math.sin(a),-z0]);}
    const U=i=>2+((i%5)+5)%5,L=i=>7+((i%5)+5)%5;
    for(let k=0;k<5;k++){F.push([0,U(k),L(k),U(k+1)]);F.push([1,L(k),U(k+1),L(k+1)]);}}
  const cr=Math.max(...V.map(v=>Math.hypot(v[0],v[1],v[2])));V=V.map(v=>V3.sc(v,1/cr));
  const N=[],C=[],UP=[];
  F=F.map(f=>{
    const c=V3.sc(f.reduce((a,i)=>[a[0]+V[i][0],a[1]+V[i][1],a[2]+V[i][2]],[0,0,0]),1/f.length);
    const n0=V3.nrm(c),e1=V3.nrm(V3.sub(V[f[0]],c)),e2=V3.cross(n0,e1);
    const o=f.slice().sort((a,b)=>{const pa=V3.sub(V[a],c),pb=V3.sub(V[b],c);return Math.atan2(V3.dot(pa,e2),V3.dot(pa,e1))-Math.atan2(V3.dot(pb,e2),V3.dot(pb,e1));});
    let n=V3.nrm(V3.cross(V3.sub(V[o[1]],V[o[0]]),V3.sub(V[o[2]],V[o[0]])));if(V3.dot(n,c)<0)n=V3.sc(n,-1);
    N.push(n);C.push(c);
    const apex=s===10?f[0]:o[0];UP.push(V3.nrm(V3.sub(V[apex],c)));
    return o;});
  const val=new Array(F.length).fill(0);let k=1;
  if(s===6){[3,4,2,5,6,1].forEach((x,i)=>val[i]=x);}
  else for(let i=0;i<F.length;i++){if(val[i])continue;const j=N.findIndex((m,jj)=>jj!==i&&V3.dot(m,N[i])<-.999);val[i]=k;if(j>=0)val[j]=F.length+1-k;k++;}
  const size={4:1.38,6:1.36,8:1.3,10:1.25,12:1.22,20:1.22}[s];
  const fr={4:3.6,6:2.6,8:2.2,10:2.0,12:1.7,20:1.4}[s];
  const minZ=Math.min(...F.map((f,i)=>-V3.dot(N[i],V[f[0]])));
  return {s,V,F,N,C,UP,val,vval:[1,2,3,4],size,fr,inr:minZ};
}
const T_TYPES=[4,6,8,10,12,20];
const SOL={};T_TYPES.forEach(s=>SOL[s]=solidMake(s));
function dieRV(d){const P=SOL[d.s],k=d.sz;return P.V.map(v=>{const r=Q3.rot(d.q,v);return [r[0]*k,r[1]*k,r[2]*k];});}
function dieBottom(d){const P=SOL[d.s];let best=2,bi=0,bn=null;P.N.forEach((n,i)=>{const r=Q3.rot(d.q,n);if(r[2]<best){best=r[2];bi=i;bn=r;}});return {i:bi,n:bn};}
function dieFace(d){const P=SOL[d.s];
  if(d.s===4){let best=-9,bi=0;P.V.forEach((v,i)=>{const z=Q3.rot(d.q,v)[2];if(z>best){best=z;bi=i;}});return P.vval[bi];}
  let best=-9,bi=0;P.N.forEach((n,i)=>{const z=Q3.rot(d.q,n)[2];if(z>best){best=z;bi=i;}});return P.val[bi];}
/* Würfel exakt auf die unterste Fläche legen */
function dieSnap(d){const b=dieBottom(d),ax=V3.cross(b.n,[0,0,-1]),ang=Math.acos(Math.max(-1,Math.min(1,-b.n[2])));
  if(ang>1e-6)d.q=Q3.norm(Q3.mul(Q3.axis(ax,ang),d.q));
  d.mz=Math.min(...dieRV(d).map(v=>v[2]));d.z=-d.mz;d.vz=0;}
function tPairs(ds,inBub){const R=tb.R;
  for(let i=0;i<ds.length;i++)for(let j=i+1;j<ds.length;j++){
    const a=ds[i],b=ds[j],dx=b.x-a.x,dy=b.y-a.y,dist=Math.hypot(dx,dy),min=(a.sz+b.sz)*.72;
    if(dist>=min||dist===0||Math.abs(a.z-b.z)>R*1.2)continue;
    const nx=dx/dist,ny=dy/dist,ov=(min-dist)/2;
    a.x-=nx*ov;a.y-=ny*ov;b.x+=nx*ov;b.y+=ny*ov;
    const rv=(b.vx-a.vx)*nx+(b.vy-a.vy)*ny;
    if(rv<0){const j2=-(inBub?1.8:1.7)*rv/2;a.vx-=j2*nx;a.vy-=j2*ny;b.vx+=j2*nx;b.vy+=j2*ny;
      const m=Math.abs(rv)*.02;a.w[0]+=(Math.random()-.5)*m;a.w[1]+=(Math.random()-.5)*m;b.w[0]+=(Math.random()-.5)*m;b.w[1]+=(Math.random()-.5)*m;
      if(Math.abs(rv)>50){if(inBub)tHit(Math.abs(rv)*.8,a.s);else clack(Math.min(.55,Math.abs(rv)/1500),toneOf(a.s));if(!inBub){a.done=b.done=false;a.rest=b.rest=0;}}}
  }
}
function tStep(dt){
  const W=tb.W,H=tb.H,g=2600,ds=tb.dice,R=tb.R;
  for(const d of ds){
    if(d.done)continue;
    const P=SOL[d.s];
    /* Notbremse: ein Würfel, der nach 6 s noch balanciert, fällt auf die nächste Fläche */
    d.age=(d.age||0)+dt;if(d.age>6&&d.z+d.mz<2){dieSnap(d);d.vx=d.vy=0;d.w=[0,0,0];d.done=true;d.face=dieFace(d);d.pop=1;continue;}
    d.vz-=g*dt;d.z+=d.vz*dt;
    const RV=dieRV(d);let mz=Infinity;for(const v of RV)if(v[2]<mz)mz=v[2];d.mz=mz;
    const low=d.z+mz;let ground=false;
    if(low<=0){d.z-=low;ground=true;
      if(d.vz<-70){const imp=-d.vz,rr=-mz;d.vz=imp*.3;clack(Math.min(.7,imp/1100),toneOf(d.s));if(imp>700)buzz(8);
        /* Aufschlag: eine Ecke oder Kante trifft zuerst, der Schwung geht in Drehung über */
        d.w[0]+=(-d.vy/rr-d.w[0])*.4+(Math.random()-.5)*imp*.022;d.w[1]+=(d.vx/rr-d.w[1])*.4+(Math.random()-.5)*imp*.022;d.w[2]+=(Math.random()-.5)*imp*.008;
        d.vx*=.86;d.vy*=.86;}
      else if(d.vz<0)d.vz=0;}
    if(ground&&d.vz<=1){
      const rr=Math.max(4,-mz),tx=-d.vy/rr,ty=d.vx/rr,k=1-Math.exp(-16*dt);
      /* Haftung am Boden: Drehung und Bewegung gleichen sich an (Rollen statt Rutschen) */
      const dwx=(tx-d.w[0])*k,dwy=(ty-d.w[1])*k;d.w[0]+=dwx*.6;d.w[1]+=dwy*.6;d.vx-=dwy*.4*rr;d.vy+=dwx*.4*rr;
      /* Schwerkraft kippt den Würfel auf die nächste Fläche */
      const b=dieBottom(d),Kt=95;d.w[0]+=-b.n[1]*Kt*dt+(Math.random()-.5)*.6*dt;d.w[1]+=b.n[0]*Kt*dt+(Math.random()-.5)*.6*dt;
      const sp0=Math.hypot(d.vx,d.vy),ns=Math.max(0,sp0-(sp0*P.fr+120)*dt),kk=sp0>0?ns/sp0:0;d.vx*=kk;d.vy*=kk;
      const wd=Math.exp(-3.2*dt);d.w[0]*=wd;d.w[1]*=wd;d.w[2]*=Math.exp(-6*dt);
      const sp=Math.hypot(d.vx,d.vy),wm=Math.hypot(d.w[0],d.w[1],d.w[2]);
      if(sp<9&&wm<1.4&&-b.n[2]>.995){d.rest+=dt;if(d.rest>.12){dieSnap(d);d.vx=d.vy=0;d.w=[0,0,0];d.done=true;d.face=dieFace(d);d.pop=1;clack(.12,toneOf(d.s));}}
      else d.rest=0;
    }else{const f=Math.exp(-.15*dt);d.w[0]*=f;d.w[1]*=f;d.w[2]*=f;d.vx*=Math.exp(-.25*dt);d.vy*=Math.exp(-.25*dt);d.rest=0;}
    if(d.done)continue;
    d.q=Q3.norm(Q3.mul([1,.5*dt*d.w[0],.5*dt*d.w[1],.5*dt*d.w[2]],d.q));
    d.x+=d.vx*dt;d.y+=d.vy*dt;
    const wall=(v)=>{const m=Math.abs(v);if(m>70){clack(Math.min(.6,m/1600),toneOf(d.s));d.w[0]+=(Math.random()-.5)*m*.02;d.w[1]+=(Math.random()-.5)*m*.02;d.w[2]+=(Math.random()-.5)*m*.015;}return m*.55;};
    const rr=d.sz*.85;
    if(d.x<rr){d.x=rr;d.vx=wall(d.vx);}else if(d.x>W-rr){d.x=W-rr;d.vx=-wall(d.vx);}
    if(d.y<rr){d.y=rr;d.vy=wall(d.vy);}else if(d.y>H-rr){d.y=H-rr;d.vy=-wall(d.vy);}
  }
  tPairs(ds,false);
}
const PIPS={1:[[0,0]],2:[[-1,-1],[1,1]],3:[[-1,-1],[0,0],[1,1]],4:[[-1,-1],[1,-1],[-1,1],[1,1]],5:[[-1,-1],[1,-1],[0,0],[-1,1],[1,1]],6:[[-1,-1],[1,-1],[-1,0],[1,0],[-1,1],[1,1]]};
const T_RGB={};
function tRgb(h){if(T_RGB[h])return T_RGB[h];const n=parseInt(h.slice(1),16);return T_RGB[h]=[n>>16&255,n>>8&255,n&255];}
function tMix(a,b,t){return `rgb(${Math.round(a[0]+(b[0]-a[0])*t)},${Math.round(a[1]+(b[1]-a[1])*t)},${Math.round(a[2]+(b[2]-a[2])*t)})`;}
function tHull(p){p=p.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const cr=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
  const lo=[],up=[];for(const q of p){while(lo.length>=2&&cr(lo[lo.length-2],lo[lo.length-1],q)<=0)lo.pop();lo.push(q);}
  for(let i=p.length-1;i>=0;i--){const q=p[i];while(up.length>=2&&cr(up[up.length-2],up[up.length-1],q)<=0)up.pop();up.push(q);}
  up.pop();lo.pop();return lo.concat(up);}
const T_LIGHT=V3.nrm([-.35,-.55,.76]);
function tDrawDie(ctx,d){
  const P=SOL[d.s],[fill,hi,ink]=T_COL[d.s],cF=tRgb(fill),cH=tRgb(hi),cI=tRgb(ink);
  const hg=Math.max(0,d.z+d.mz),sc=(1+hg/240)*(1+.14*Math.sin(d.pop*Math.PI)),cx=d.x,cy=d.y-hg*.55,k=d.sz*sc;
  const RV=P.V.map(v=>Q3.rot(d.q,v)),pts=RV.map(v=>[cx+v[0]*k,cy+v[1]*k]);
  const hull=tHull(pts);
  const ring=(f,col,lw)=>{ctx.beginPath();hull.forEach((p,i)=>{const x=cx+(p[0]-cx)*f,y=cy+(p[1]-cy)*f;i?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.closePath();ctx.lineWidth=lw;ctx.strokeStyle=col;ctx.stroke();};
  ctx.lineJoin="round";
  P.F.forEach((f,i)=>{
    const n=Q3.rot(d.q,P.N[i]);if(n[2]<=.002)return;
    const l=V3.dot(n,T_LIGHT),edge=.72+.28*n[2];
    let col;if(l>=0)col=tMix(cF.map(c=>c*edge),cH,Math.min(1,l*l*.9));else col=tMix(cF.map(c=>c*edge),cI,Math.min(.6,-l*.6));
    ctx.beginPath();f.forEach((vi,j)=>j?ctx.lineTo(pts[vi][0],pts[vi][1]):ctx.moveTo(pts[vi][0],pts[vi][1]));ctx.closePath();
    ctx.fillStyle=col;ctx.fill();ctx.lineWidth=1;ctx.strokeStyle=`rgba(${cI[0]},${cI[1]},${cI[2]},.32)`;ctx.stroke();
    if(n[2]<.18)return;
    ctx.save();ctx.globalAlpha=Math.min(1,(n[2]-.18)/.32);ctx.fillStyle=ink;
    const lab=(pos,up,txt,fs)=>{const u=Q3.rot(d.q,up),r=V3.cross(n,u);
      ctx.save();ctx.translate(cx+pos[0]*k,cy+pos[1]*k);ctx.transform(r[0],r[1],-u[0],-u[1],0,0);
      ctx.font=`700 ${fs.toFixed(1)}px "Alegreya Sans",system-ui,sans-serif`;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(txt,0,0);
      if((txt==="6"||txt==="9")&&d.s>6){const w=ctx.measureText(txt).width;ctx.fillRect(-w/2,fs*.42,w,fs*.08);}
      ctx.restore();};
    if(d.s===6){const u=Q3.rot(d.q,P.UP[i]),r=V3.cross(n,u),c=Q3.rot(d.q,P.C[i]),a=k/Math.sqrt(3);
      ctx.translate(cx+c[0]*k,cy+c[1]*k);ctx.transform(r[0],r[1],-u[0],-u[1],0,0);
      PIPS[(d.val||P.val)[i]].forEach(([px,py])=>{ctx.beginPath();ctx.arc(px*a*.5,py*a*.5,a*.17,0,Math.PI*2);ctx.fill();});}
    else if(d.s===4){f.forEach(vi=>{const c=P.C[i],v=P.V[vi],pos=Q3.rot(d.q,[c[0]+(v[0]-c[0])*.55,c[1]+(v[1]-c[1])*.55,c[2]+(v[2]-c[2])*.55]);
      lab(pos,V3.nrm(V3.sub(v,c)),String((d.vval||P.vval)[vi]),k*.36);});}
    else{const c=Q3.rot(d.q,P.C[i]);lab(c,P.UP[i],String((d.val||P.val)[i]),k*({8:.5,10:.42,12:.46,20:.38}[d.s]));}
    ctx.restore();
  });
  ring(1,`rgba(${cI[0]},${cI[1]},${cI[2]},.85)`,1.4);
  if(d.neg)ring(1.12,"#c23b2b",3);
  else if(d.done&&d.face===d.s)ring(1.1,"#e8b93c",3);
}
function dieNeu(s, x, y, vx, vy) {
  const sz = tb.R * SOL[s].size, sp = 6 + Math.random() * 16, ax = V3.nrm([Math.random() - .5, Math.random() - .5, Math.random() - .5]);
  return { s, sz, x, y, vx, vy, z: sz + 30 + Math.random() * 40, vz: 250 + Math.random() * 350, q: Q3.rand(), w: V3.sc(ax, sp), done: false, rest: 0, pop: 0, face: 1, mz: -sz };
}

// Wurf vorab durchrechnen; liefert Bilder (je Würfel: x, y, z, mz, q, pop) und legt die Beschriftung fest
// Mehrere Würfe durchrechnen und den nehmen, der am nächsten an der Mitte liegen bleibt
function durchrechnen(liste, W, H, start) {
  let best = null;
  for (let k = 0; k < 8; k++) {
    const w = einWurf(liste, W, H, start, 0.55 + k * 0.08);
    const b = w.bilder[w.bilder.length - 1];
    const mx = b.reduce((a, d) => a + d[0], 0) / b.length, my = b.reduce((a, d) => a + d[1], 0) / b.length;
    const rand = Math.min(...b.map((d) => Math.min(d[0], W - d[0], d[1], H - d[1])));
    w.guete = Math.hypot(mx - W / 2, my - H / 2) / Math.max(W, H) + (rand < tb.R * 2 ? 0.5 : 0);
    if (!best || w.guete < best.guete) best = w;
    if (best.guete < 0.12) break;
  }
  mitteZiehen(best, W, H);
  return best;
}
// Die Würfel enden genau in der Mitte: jeder Würfel wird bis zu seinem Stillstand sanft zur Mitte hin verschoben
// (alle um denselben Betrag, das Bild der liegenden Würfel bleibt also gleich)
function mitteZiehen(w, W, H) {
  const B = w.bilder, n = B.length, ende = B[n - 1];
  const mx = ende.reduce((a, d) => a + d[0], 0) / ende.length, my = ende.reduce((a, d) => a + d[1], 0) / ende.length;
  const dx = W / 2 - mx, dy = H / 2 - my;
  if (Math.hypot(dx, dy) < 1) return;
  for (let k = 0; k < ende.length; k++) {
    let still = n - 1;   // letztes Bild, in dem sich dieser Würfel noch bewegt
    while (still > 0 && Math.hypot(B[still - 1][k][0] - ende[k][0], B[still - 1][k][1] - ende[k][1]) < 0.05) still--;
    still = Math.max(1, still);
    for (let f = 0; f < n; f++) {
      const t = Math.min(1, f / still), e = t * t * (3 - 2 * t);
      B[f][k][0] += dx * e; B[f][k][1] += dy * e;
    }
  }
}
function einWurf(liste, W, H, start, staerke) {
  tb.W = W; tb.H = H;
  // Start: an der Figur des Werfenden (oder links), geworfen Richtung Brettmitte
  const sx = start ? Math.min(W - tb.R * 2, Math.max(tb.R * 2, start.x)) : tb.R * 2;
  const sy = start ? Math.min(H - tb.R * 2, Math.max(tb.R * 2, start.y)) : H / 2;
  const zx = W * (0.4 + Math.random() * 0.2), zy = H * (0.4 + Math.random() * 0.2);
  const weit = Math.hypot(zx - sx, zy - sy) || 1;
  const tempo = Math.min(1500, 250 + weit * 1.6) * staerke;
  const dice = liste.map((w) => {
    const s = SOL[w.s] ? w.s : 6;
    const a = Math.atan2(zy - sy, zx - sx) + (Math.random() - .5) * 0.5;
    const v = tempo * (0.85 + Math.random() * 0.3);
    return Object.assign(dieNeu(s, sx + (Math.random() - .5) * 30, sy + (Math.random() - .5) * 30, Math.cos(a) * v, Math.sin(a) * v), { neg: !!w.neg, soll: w.v });
  });
  tb.dice = dice;
  const bilder = [];
  const schritt = 1 / 180;
  for (let f = 0; f < 60 * 8; f++) {
    for (let k = 0; k < 3; k++) tStep(schritt);
    dice.forEach((d) => { if (d.pop > 0) d.pop = Math.max(0, d.pop - schritt * 3 * 2.5); });
    bilder.push(dice.map((d) => [d.x, d.y, d.z, d.mz, d.q.slice(), d.pop]));
    if (dice.every((d) => d.done) && dice.every((d) => d.pop <= 0)) break;
  }
  // Zahlen tauschen, damit oben der feste Wert liegt
  for (const d of dice) {
    if (!d.done) { dieSnap(d); d.face = dieFace(d); }
    const P = SOL[d.s];
    const soll = Number.isFinite(+d.soll) && d.soll >= 1 && d.soll <= d.s ? +d.soll : d.face;
    if (d.s === 4) {
      d.vval = P.vval.slice();
      let top = 0, best = -9; P.V.forEach((v, i) => { const z = Q3.rot(d.q, v)[2]; if (z > best) { best = z; top = i; } });
      const j = d.vval.indexOf(soll); [d.vval[top], d.vval[j]] = [d.vval[j], d.vval[top]];
    } else {
      d.val = P.val.slice();
      let top = 0, best = -9; P.N.forEach((nn, i) => { const z = Q3.rot(d.q, nn)[2]; if (z > best) { best = z; top = i; } });
      const j = d.val.indexOf(soll); if (j >= 0) [d.val[top], d.val[j]] = [d.val[j], d.val[top]];
    }
    d.face = soll;
  }
  return { dice, bilder };
}

// Ein Bild zeichnen (Schatten, dann Würfel)
export function zeichneBild(ctx, wurf, i, ox = 0, oy = 0) {
  const b = wurf.bilder[Math.min(i, wurf.bilder.length - 1)];
  const ds = wurf.dice.map((d, k) => {
    const [x, y, z, mz, q, pop] = b[k];
    return Object.assign(Object.create(d), { x: x + ox, y: y + oy, z, mz, q, pop, done: i >= wurf.bilder.length - 1 || d.done && false });
  });
  const fertig = i >= wurf.bilder.length - 1;
  ds.forEach((d) => { d.done = fertig; });
  ds.sort((a, c) => (a.z + a.mz) - (c.z + c.mz));
  for (const d of ds) {
    const hg = Math.max(0, d.z + d.mz), r = d.sz * (1.02 + hg / 260), x = d.x + hg * .12, y = d.y + 3 + hg * .42, al = .42 * (1 - Math.min(.65, hg / 280));
    const gr = ctx.createRadialGradient(x, y, r * .2, x, y, r * 1.15);
    gr.addColorStop(0, `rgba(0,0,0,${al.toFixed(2)})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, r * 1.15, 0, Math.PI * 2); ctx.fill();
  }
  for (const d of ds) tDrawDie(ctx, d);
}

export { durchrechnen };
export const WUERFEL_ARTEN = T_TYPES;
export const WUERFEL_FARBEN = T_COL;
