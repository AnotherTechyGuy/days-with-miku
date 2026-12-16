// 葱葱蛇 by @Zwdmw001. Both hosts use the same simulation and pixel artwork.
'use strict';
globalThis.mikuArcade.define('leek-loop', '葱葱蛇', '方向键 / WASD 转向', 'leek', 50, ({
  root,screen,stage,$,all,random,reduced,fields,set,announce,records,record,best,rival,pad,
  wake,chirp,chime,sound,simulate,pixels,art,item
}) => {
  const W=328,H=212, ink='#100e30', aqua='#75ffe1', butter='#fff4cb', pink='#ff76a7',sun='#ffdc66';
  const round=Math.round, sin=Math.sin, cos=Math.cos, pi=Math.PI;
  let scene='home',modal='',game=null,frozen='',last=0,redraw=true;
  const melody=[523,659,784,988,880,784,659,587,523,659,880,784,659,587,392,494];
  function beat(){
    const n=game.beat++;
    chirp(melody[n%16],.105,0,'square',.06);
    if(n%2===0)chirp([131,110,147,98][(n>>2)%4],.21,0,'triangle',.18);
  }
  const cols=20,rows=10,cell=16,x0=4,y0=28;
  const dirs=[[1,0],[0,1],[-1,0],[0,-1]];
  const pos=(x,y)=>({x,y});
  const same=(a,b)=>a&&b&&a.x===b.x&&a.y===b.y;
  const cx=p=>x0+p.x*cell+8,cy=p=>y0+p.y*cell+8;
  const active=()=>['ready','running','crash','paused'].includes(scene);
  const roundSeconds=180;
  const clockText=seconds=>pad(Math.floor(seconds/60),2)+':'+pad(seconds%60,2);
  set('limit',clockText(roundSeconds));
  // Each five leeks shorten the step by roughly 10%, down to the original 90 ms limit.
  const stepMs=[260,235,210,190,170,155,140,125,112,100,90];
  const level=()=>Math.min(stepMs.length,1+Math.floor(game.leeks/5));
  const speed=()=>stepMs[level()-1]/1000;
  function free(extras=[]){
    const used=new Set([...game.body,...extras].filter(Boolean).map(v=>v.x+v.y*cols));
    const cells=[];
    for(let i=0;i<cols*rows;i++)if(!used.has(i))cells.push(i);
    if(!cells.length)return null;
    const k=cells[Math.floor(random()*cells.length)];return pos(k%cols,Math.floor(k/cols));
  }
  function notice(msg,d=1.6){game.notice=msg;game.noteTime=d;announce(msg)}
  function sync(){
    if(!root)return;
    for(const el of all('[data-screen]')){
      const id=el.dataset.screen;
      el.hidden=!(id===scene||id==='game'&&active()||id===modal);
      el.inert=!!modal&&id!==modal;
    }
    stage.toggleAttribute('data-active',active());
    $('.ll-pad').hidden=!active()||scene==='crash';
    $('.ll-bar').hidden=!!modal||scene==='paused'||scene==='crash';
    for(const el of all('.ll-bar button')){
      const a=el.dataset.act;
      el.hidden=a==='pause'?!active():a!=='sound'&&active();
    }
    redraw=true;last=performance.now();
  }
  function begin(){
    game={body:[pos(7,5),pos(6,5),pos(5,5)],dir:0,queue:[],leek:pos(11,5),cherry:null,phones:null,
      score:0,leeks:0,cherries:0,headsets:0,clock:0,elapsed:0,remaining:roundSeconds,ready:1.18,crash:0,why:'',won:false,
      cherryLeft:0,power:0,beat:0,beatTime:0,particles:[],ate:0,happy:0,star:0,
      noteTime:0,notice:'',best:best(),target:rival(),passed:false};
    scene='ready';modal='';sync();announce('准备开始');chirp(440,.13);
  }
  function queue(dir){
    if(scene!=='running'&&scene!=='ready')return;
    const q=game.queue,prev=q.length?q[q.length-1]:game.dir;
    if(q.length<2&&dir%2!==prev%2)q.push(dir);
  }
  function burst(head,color,amount){
    if(reduced)return;
    for(let i=0;i<10;i++){
      const a=i*pi/5+.17*game.leeks;
      game.particles.push({x:cx(head),y:cy(head),vx:cos(a)*28,vy:sin(a)*27-8,life:.43,color:i%2?color:butter});
    }
    if(amount){
      game.particles.push({x:Math.min(W-14,Math.max(14,cx(head))),y:cy(head)+(head.y? -9:13),vx:0,vy:head.y?-22:7,life:.55,amount,color});
      if(game.power>0)game.particles.push({x:cx(head)+6,y:cy(head),vx:7,vy:-36,life:.5,note:true,color:aqua});
    }
  }
  function gain(value,head,col){
    const amount=game.power>0?2*value:value;
    game.score+=amount;game.ate=.21;burst(head,col,amount);
    if(!game.passed&&game.score>game.target){
      game.passed=true;notice('超过 Miku 啦！',2.2);
      chime([659,784,1047,1319],.075);
    }
  }
  function stop(why,won=false){
    const timedOut=game.remaining===0;
    game.won=won;game.why=why;game.crash=1.14;
    scene=timedOut?'finish':'crash';game.queue=[];game.power=0;
    if(!won&&!timedOut)burst(game.body[0],pink);
    record(game.score);
    set('cause',why+(game.score>game.best?' · 新纪录！':''));set('total',pad(game.score));
    set('nLeek','×'+game.leeks);set('nCherry','×'+game.cherries);set('nPhones','×'+game.headsets);
    chime(won?[523,659,784,1047,1319]:timedOut?[659,784,1047]:[392,330,262,196,131],.095);
    announce(why+'，得分 '+game.score);sync();
  }
  function advance(){
    const s=game,head=s.body[0];s.dir=s.queue.shift()??s.dir;
    const [dx,dy]=dirs[s.dir],v=pos(head.x+dx,head.y+dy);
    if(v.x<0||v.y<0||v.x>=cols||v.y>=rows){stop('撞到墙啦');return}
    const grow=same(v,s.leek);
    // A departing tail is free on the same tick.
    if(s.body.some((p,i)=>(grow||i<s.body.length-1)&&same(p,v))){stop('撞到自己啦');return}
    s.body.unshift(v);if(!grow)s.body.pop();
    if(grow){
      s.leeks++;gain(10,v,aqua);chime([587,880],.05);
      s.leek=free([s.cherry,s.phones]);
      if(!s.leek){s.phones=null;s.cherry=null;s.leek=free()}
      if(!s.leek){stop('填满棋盘啦',true);return}
      if(s.leeks%5===0){
        s.cherry=free([s.leek,s.phones]);s.cherryLeft=6;
        if(s.leeks%10===0&&!s.phones)s.phones=free([s.leek,s.cherry]);
        if(!s.noteTime)notice(s.leeks%10===0?'耳机出现 · 得分翻倍':'樱桃出现 · 限时 6 秒');
      }
    }else if(same(v,s.cherry)){
      s.cherries++;s.cherry=null;s.cherryLeft=0;s.happy=.46;gain(30,v,pink);
      chime([784,988,1175],.07);
    }else if(same(v,s.phones)){
      s.headsets++;s.phones=null;s.power=8;s.beat=0;s.beatTime=0;s.star=.62;
      burst(v,aqua);s.noteTime=0;announce('音乐模式，八秒双倍得分');
    }
  }
  function pause(){
    if(scene==='running'||scene==='ready'){
      frozen=scene;scene='paused';game.queue=[];sync();announce('已暂停');
    }
  }
  function resume(){
    if(scene!=='paused')return;
    scene=frozen;game.elapsed=0;sync();chirp(660);announce('继续游戏');
  }
  function update(dt,realDt=dt){
    const s=game;
    if(scene==='ready'){
      const old=s.ready;s.ready-=dt;
      if(old>.74&&s.ready<=.74)chirp(587,.11);
      if(old>.38&&s.ready<=.38)chirp(880,.16);
      if(s.ready<=0){scene='running';announce('开始！')}
      return;
    }
    if(scene!=='running'&&scene!=='crash')return;
    s.clock+=dt;
    for(const bit of s.particles){bit.life-=dt;bit.x+=bit.vx*dt;bit.y+=bit.vy*dt}
    s.particles=s.particles.filter(b=>b.life>0);
    if(scene==='crash'){
      s.crash-=dt;
      if(s.crash<=0){scene='finish';sync()}
      return;
    }
    // Only running frames count. Animation steps can be capped on slow screens.
    s.remaining-=realDt;
    if(s.remaining<=1e-7){
      s.remaining=0;stop('时间到');return;
    }
    for(const k of ['ate','happy','star','noteTime','power','cherryLeft'])s[k]=Math.max(0,s[k]-dt);
    if(s.cherryLeft===0)s.cherry=null;
    if(s.power>0){
      s.beatTime-=dt;
      if(s.beatTime<=0){beat();s.beatTime+=.125}
    }
    s.elapsed+=dt;
    if(s.elapsed>=speed()){s.elapsed-=speed();advance()}
  }
  const keys={ArrowRight:0,KeyD:0,ArrowDown:1,KeyS:1,ArrowLeft:2,KeyA:2,ArrowUp:3,KeyW:3};

  function createArt() {
    const {g,rect,span,box,oval,dotStar,sprite,pigments,txt,banner,makeLayer,seed,line,poly,spiral,
      hairDeep,hairBlue,hairMid,hairLight,glint,charcoal,slate,steel,white,warm,rose,red,shape,locks,plushFace}=pixels(screen,reduced);
    const big={
    L:['1100000','1100000','1100000','1100000','1100000','1100000','1111111','1111111'],
    E:['1111111','1111111','1100000','1111110','1111110','1100000','1111111','1111111'],
    K:['1100011','1100111','1101110','1111100','1111100','1101110','1100111','1100011'],
    O:['0111110','1111111','1100011','1100011','1100011','1100011','1111111','0111110'],
    P:['1111110','1111111','1100011','1100011','1111111','1111110','1100000','1100000']};
    function logo(word,y,pal){
      const parts=[];
      for(let a=0;a<word.length;a++)for(let j=0;j<32;j++){
        const row=big[word[a]][j>>2];
        for(let i=0;i<row.length;i++)if(row[i]==='1')parts.push([19+a*32+i*4+(7-(j>>2)),y+j,j]);
      }
      for(const [x,h] of parts)rect(x-3,h-3,10,12,ink);
      for(const [x,h] of parts)rect(x-1,h,6,6,'#694294');
      for(const [x,h] of parts)rect(x-1,h,6,4,pal[3]);
      for(const [x,h,j] of parts)span(x,h,4,pal[j<2?0:j<17?1:j<28?2:3]);
      for(let n=0;n<4;n++)span(27+n*32,y+2,4,pal[0]);
    }
    const night=makeLayer(c=>{
      const rng=seed(7751),R=n=>Math.floor(n*rng());
      const sky=c.createLinearGradient(0,0,0,170);
      ['#121335','#241c55','#473180','#884996','#f5819e'].forEach((v,i)=>sky.addColorStop(i/4,v));
      rect(0,0,W,H,sky,c);
      for(let i=0;i<230;i++)rect(R(W),R(118),1,1,['#7771bd','#645399','#be84c9','#a5a1e4'][R(4)],c);
      for(let j=0;j<2;j++)for(let i=0;i<18;i++){
        const x=R(W),y=81+R(54),l=7+R(31);
        rect(x,y,l,1,j?'#e98abc66':'#c16fbd55',c);
        rect(x+6,y-2,l*.4,2,'#d17dcd33',c);
      }
      for(let row=0;row<3;row++){
        let x=-3;
        while(x<W){
          const w=8+R(20),h=16+R(52-row*5),y=178-h+row*9;
          const col=['#633a7f','#38275f','#1a1841'][row],edge=['#ae5f9b','#7a4490','#3d3067'][row];
          if(R(4)===2){
            rect(x+3,y-4,w-6,6,col,c);rect(x+5,y-13,1,13,col,c);rect(x+5,y-14,1,1,pink,c);
          }
          rect(x,y,w,h,col,c);rect(x,y,w,1,edge,c);rect(x,y,1,h,edge,c);
          for(let j=y+4;j<178;j+=5)for(let i=x+3;i<x+w-2;i+=4)if(R(3)>0)rect(i,j,2,2,R(5)?edge:['#e07caf','#fdad93','#6bbaca'][R(3)],c);
          x+=w+R(3);
        }
      }
      rect(0,172,W,40,'#13132e',c);rect(0,172,W,1,'#d973a2',c);
      rect(0,174,W,16,'#3c336c',c);
      for(let i=0;i<3;i++){
        rect(0,[174,177,183][i],W,1,'#7358a5',c);
        for(let j=-3;j<18;j++)rect(20*j-i*(8-j)*2,[174,177,183][i],1,8,'#6b5195',c);
      }
      rect(0,190,W,22,'#171535',c);rect(0,190,W,1,'#6a558c',c);
    });
    const letterLayer=makeLayer(c=>{
      g.clearRect(0,0,W,H);
      logo('LEEK',39,['#ffffff','#fff9e5','#ffe6bb','#f2a373']);
      logo('LOOP',78,['#ebfff2','#92ffe0','#43eed4','#25b9c0']);
      c.drawImage(screen,0,0);
      const im=c.getImageData(0,0,W,H);
      for(let i=0;i<im.data.length;i+=4)if(!(im.data[i]+im.data[i+1]+im.data[i+2]))im.data[i+3]=0;
      c.putImageData(im,0,0);
    });
    function twinkle(t){
      const stars=[[12,32,3],[114,22,2],[160,28,3],[177,15,1],[206,33,3],[318,92,2],[295,111,3],[150,98,2],[105,121,2],[24,125,1],[155,167,4],[305,48,2],[185,112,3],[134,64,2]];
      stars.forEach(([x,y,r],i)=>{
        const f=sin(i*5+2.9*t);
        dotStar(x,y,Math.max(0,r+round(f)),i%3?butter:aqua);
      });
    }
    function musicNote(x,y,scale,color){
      sprite(g,['...xxxx','...x..x','...xxxx','...x..x','.xxx.xx','xxxxxxx','.xx..x.'],{x:color},x,y,scale);
    }
    // Rounded bands are rasterized in small integer steps to keep the pixel silhouette.
    function curve(p,offsetX,offsetY,loss,col,c=g){
      const [a,b,d,e,r0,r1]=p;
      for(let i=0;i<=48;i++){
        const t=i/48,l=1-t;
        const at=k=>round(l*l*l*a[k]+3*l*l*t*b[k]+3*l*t*t*d[k]+t*t*t*e[k]);
        const r=round(r0*(1-t)+r1*t)-loss;
        if(r>=0)oval(at(0)+offsetX,at(1)+offsetY,r,r,col,c);
      }
    }
    const deepTeal='#126488',teal='#1eb6b0',mint='#57e6c2',foam='#a6ffd9',peach='#f9b36d';
    const coil=makeLayer(c=>{
      const tail=[[260,163],[312,182],[309,139],[300,131],14,3];
      const back=[[220,156],[182,133],[149,167],[192,173],14,7];
      const neck=[[231,104],[278,129],[249,178],[214,162],21,13];
      for(const path of [tail,back]){
        curve(path,0,0,0,ink,c);curve(path,0,0,2,deepTeal,c);curve(path,0,-2,4,teal,c);curve(path,-1,-3,6,mint,c);
      }
      oval(302,138,1,3,foam,c);oval(301,144,1,1,foam,c);
      oval(184,155,7,2,foam,c);
      for(let i=0;i<4;i++)oval(242,165-i,[47,47,45,40][i],[17,16,14,12][i],[ink,ink,deepTeal,teal][i],c);
      curve(neck,0,0,0,ink,c);curve(neck,0,0,2,deepTeal,c);
      curve(neck,0,-2,4,teal,c);curve(neck,0,-3,6,mint,c);
      curve([[222,114],[244,134],[231,158],[216,159],10,7],0,0,0,'#187f8c',c);
      curve([[222,114],[244,134],[231,158],[216,159],9,6],0,0,0,peach,c);
      curve([[221,114],[240,131],[231,151],[216,158],8,5],0,0,0,butter,c);
      for(let j=0;j<4;j++)for(let i=0;i<11;i++)rect(221+i-(j===3?5:0),130+j*7+(i>>2),2,1,'#e4926c',c);
      for(const [x,y,r] of [[250,126,3],[253,133,2],[247,133,1],[250,142,3],[246,147,2],[174,161,2]])oval(x,y,r,r,'#1995a3',c);
      curve([[269,156],[300,168],[241,182],[199,173],9,6],0,0,0,ink,c);
      curve([[269,156],[300,168],[241,182],[199,173],9,6],0,0,2,deepTeal,c);
      curve([[269,156],[300,168],[241,182],[199,173],9,6],0,-1,3,teal,c);
      curve([[269,156],[300,168],[241,182],[199,173],9,6],-1,-2,4,mint,c);
      oval(257,168,8,1,foam,c);rect(267,166,4,2,foam,c);
    });
    const bean=makeLayer(c=>{
      const o=(x,y,a,b,k)=>oval(x,y,a,b,k,c);
      o(202,87,11,18,ink);o(202,87,9,15,'#6d477c');o(199,88,7,12,'#e4528a');
      o(240,84,44,39,ink);o(227,96,36,29,ink);
      o(240,84,42,37,deepTeal);o(227,96,34,27,deepTeal);
      o(236,81,38,34,teal);o(224,94,31,26,teal);
      o(232,78,34,29,mint);o(223,94,30,24,mint);
      o(228,79,29,26,'#65f3ca');
      o(221,104,25,18,peach);o(231,106,26,16,peach);
      o(220,102,25,17,'#fff7d8');o(235,102,23,16,'#fff7d8');
      o(231,75,23,20,'#65f3ca');
      o(248,93,12,9,mint);
      o(246,96,8,3,'#ff85a3');o(244,95,5,1,'#ffc0bf');
      o(198,96,4,3,'#ff85a3');rect(196,95,4,1,'#ffd3c0',c);
      o(221,67,4,2,foam);o(215,70,2,1,foam);
      o(249,74,3,3,teal);o(255,78,2,2,teal);o(246,79,1,1,teal);
      // Headphone arch and cable.
      const band=[[199,73],[203,32],[269,27],[274,79],4,6];
      curve(band,0,0,0,ink,c);curve(band,0,-1,2,'#6761b6',c);curve(band,0,-2,3,'#aaaaf9',c);
      curve([[270,101],[263,119],[290,121],[276,143],1,1],0,0,0,ink,c);
      curve([[277,142],[273,150],[278,155],[279,156],1,1],0,0,0,ink,c);
      o(268,89,17,20,ink);o(268,89,15,18,'#373469');o(267,87,13,16,'#8066bd');
      o(271,90,13,17,ink);o(271,90,11,15,'#c13877');o(271,88,11,13,'#ff74a6');
      o(272,89,9,12,ink);o(272,89,8,11,'#433372');o(272,90,7,9,'#262048');
      rect(267,86,2,6,pink,c);rect(271,83,2,12,aqua,c);rect(275,87,2,4,pink,c);
      o(269,74,4,1,'#ffbbd6');rect(273,75,2,1,butter,c);
      // Two folded leaves with a sunlit edge.
      const leaf=(pts,col)=>poly(c,pts,col);
      leaf([[230,55],[228,47],[216,43],[210,33],[223,33],[233,38],[236,42],[245,31],[261,29],[257,41],[246,48],[240,48],[239,56]],ink);
      leaf([[232,54],[230,45],[218,42],[213,35],[223,35],[231,39],[236,46],[246,33],[258,31],[255,40],[245,46],[238,46],[237,54]],'#42c672');
      leaf([[235,51],[244,37],[257,32],[246,41],[240,43]],'#c9fc60');
      leaf([[214,35],[225,36],[233,43],[224,39],[221,40]],'#bdf568');
      rect(248,34,5,1,'#faffc0',c);rect(236,45,1,6,'#d8fd98',c);
    });
    function puff(x,y,t){
      const r=round(2+t*4);g.globalAlpha=1-t*t;
      oval(x,y-r,r-1,r,'#cffaf4');oval(x-r,y,r,r-1,'#e0ebfa');oval(x+r,y,r,r-1,'#bbd6ef');
      rect(x-r,y,2*r,r,'#bbd6ef');g.globalAlpha=1;
    }
    function hero(t,dazed,won){
      const b=round(1.5*sin(t*3));
      oval(236,180,68,4,'#22143e');g.drawImage(coil,0,0);
      g.save();g.translate(0,b);g.drawImage(bean,0,0);
      // The eyes track the floating leek on the title screen.
      for(const x of [207,234]){
        if(dazed)spiral(x,85,t);
        else if(won)dotStar(x,85,6,'#472565');
        else if(t%3.72>3.55){rect(x-5,86,11,2,ink);rect(x-3,85,6,1,ink)}
        else{
          const y=86+round(sin(t*2.4));
          oval(x,86,6,8,ink);oval(x+1,87,5,6,'#304672');
          oval(x-1,y-1,4,5,'#251939');oval(x,90,4,2,'#24969e');
          span(x-2,91,5,aqua);rect(x-4,y-5,4,4,white);rect(x+2,y,2,2,white);
          span(x-4,78,8,ink);span(x-5,79,10,ink);
        }
      }
      for(const x of [198,244])for(let j=-1;j<=1;j++)line(g,x+3*j,95,x+3*j-1,97,1,'#ffcede');
      if(dazed){
        for(let i=0;i<15;i++)rect(213+i,102+round(1.4*sin(i*1.2)),2,2,ink);
        for(let i=0;i<3;i++){const f=(t*.88+i/3)%1;puff(280+round(11*f+sin(f*7)*4),69-round(f*32),f)}
        for(let i=0;i<3;i++){const a=t*3+i*2*pi/3;dotStar(234+30*cos(a),32+6*sin(a),3,sun)}
      }else{
        line(g,212,99,215,101,1,ink);rect(215,101,7,2,ink);line(g,222,101,226,98,1,ink);
        if(t%3<.85){
          const length=round(5*sin(t%3*pi/.85));
          rect(217,102,3,1+length,'#ef5381');rect(216,103+length,2,2,'#ef5381');rect(219,103+length,2,2,'#ef5381');
        }
      }
      g.restore();
    }
    function titleWorld(t,finish,won){
      const timedOut=finish&&game.remaining===0;
      g.drawImage(night,0,0);twinkle(t);
      for(let j=0;j<5;j++){
        const n=round(6+4*sin(5*t+j*2));rect(11+j*3,16-(n>>1),2,n,j===4?pink:aqua);
      }
      txt('MIKU ARCADE',31,13,1,'#e1dcff',1);
      if(!finish){
        g.drawImage(letterLayer,0,0);
        for(const x of [43,126]){
          dotStar(x,135,3,sun);span(x<70?28:132,135,9,'#ffc26f');
        }
        const lift=round(3*sin(t*2.4));
        item(g,'leek',157,55+lift,2);dotStar(155,59+lift,3,butter);dotStar(187,78+lift,2,sun);
        musicNote(286,53-lift,2,pink);musicNote(191,35+lift,1,aqua);
        dotStar(30,43,4,butter);dotStar(138,89,3,butter);
      }else{
        banner(won?'CLEAR!':timedOut?'TIME':'GAME',84,36,3,butter);
        if(!won)banner(timedOut?'UP!':'OVER',84,60,3,timedOut?sun:pink);
        if(won)banner('YOU WIN',84,63,2,aqua);
        box(24,87,121,59,2,'#1c143fe3');
        span(28,87,113,'#7a549b');span(28,145,113,'#654488');
      }
      hero(t,finish&&!won&&!timedOut,won);
      box(26,154,117,32,3,ink);
    }
    const bar=$('.ll-power'),track=$('.ll-track'),fill=$('.ll-power i');
    function hud(){
      const s=game;
      const seconds=Math.ceil(s.remaining-1e-7);
      set('remaining',clockText(seconds));fields.remaining[0].toggleAttribute('data-low',seconds<=10);
      set('score',pad(s.score));set('best',pad(Math.max(best(),s.score)));
      const powered=s.power>0;
      bar.hidden=!powered;track.hidden=powered;
      if(powered){
        fill.style.transform='scaleX('+(s.power/8)+')';
        set('time',(Math.ceil(s.power*10)/10).toFixed(1)+'s');
      }else{
        set('level','LV.'+pad(level(),2));set('count','大葱 × '+s.leeks);
        const msg=s.noteTime?s.notice:s.cherry?'樱桃还剩 '+Math.ceil(s.cherryLeft)+' 秒':s.score>s.target?'领先 Miku '+(s.score-s.target)+' 分':'再得 '+(s.target-s.score+10)+' 分超过 Miku';
        set('news',msg);fields.news[0].toggleAttribute('data-hot',s.noteTime>0);
      }
    }
    const board=makeLayer(c=>{
      rect(0,0,W,H,'#171538',c);rect(1,25,326,166,'#544989',c);rect(2,26,324,164,'#2691a2',c);
      rect(3,27,322,162,'#10122b',c);
      for(let i=0;i<cols;i++)for(let j=0;j<rows;j++){
        const x=x0+i*16,y=y0+j*16;
        rect(x,y,16,16,'#242449',c);
        rect(x+1,y+1,15,15,(i+j)%2?'#171933':'#181b37',c);
        rect(x,y,1,1,'#383662',c);
      }
      for(const x of [2,314])for(const y of [26,189]){
        rect(x,y,12,1,aqua,c);rect(x===2?x:x+11,y===26?y:y-10,1,11,aqua,c);
      }
    });
    function joint(x,y,dx,dy,col,width){
      const r=width/2;
      if(dx)rect(x+Math.min(dx*8,0),y-r,8,width,col);
      if(dy)rect(x-r,y+Math.min(dy*8,0),width,8,col);
    }
    function body(t){
      const {body:snake,power}=game;
      for(let i=snake.length-1;i>=0;i--){
        const p=snake[i],x=cx(p),y=cy(p),tail=i===snake.length-1;
        const glow=power>0&&((i+Math.floor(t*13))%6<2);
        const checks=[snake[i-1],snake[i+1]].filter(Boolean);
        for(const [w,c] of [[14,ink],[12,glow?'#60c7f1':'#177a94'],[10,glow?'#cbffec':'#36ceba']]){
          if(tail)oval(x,y,(w-4)/2,(w-4)/2,c);
          else box(x-w/2,y-w/2,w,w,2,c);
          for(const v of checks)joint(x,y,v.x-p.x,v.y-p.y,c,tail?w-2:w);
        }
        if(i){
          if(tail){oval(x,y,3,3,aqua);dotStar(x,y,2,butter)}
          else{
            rect(x-4,y-4,7,2,glow?'#fff9be':'#78f6cf');rect(x-4,y-2,2,3,'#67eac8');
            rect(x+1,y+1,2,2,glow?'#ffc7ed':'#1da8aa');
            if(power&&i%3===0)dotStar(x,y,2,butter);
          }
        }
      }
    }
    function head(t){
      const s=game,hd=s.body[0],x=cx(hd),y=cy(hd),[dx,dy]=dirs[s.dir];
      const crash=scene==='crash'&&!s.won;
      box(x-8,y-8,16,16,3,ink);box(x-7,y-7,14,14,3,'#249396');
      box(x-6,y-6,12,12,2,s.power?'#95f8fd':'#61f1c2');
      span(x-3,y-6,5,foam);box(x-5,y+1,10,5,2,butter);
      rect(x-1,y-8,2,3,ink);span(x-3,y-8,6,ink);
      span(x-2,y-8,2,'#bdf568');span(x+1,y-8,2,'#bdf568');rect(x,y-7,1,2,'#85d85d');
      for(const j of [-1,1]){
        const ear=x+(j===-1?-8:5);
        rect(ear,y-3,3,6,ink);rect(ear+1,y-2,1,4,pink);
        rect(x+(j===-1?-5:3),y+1,2,1,'#fb7797');
        const ex=x+(j===-1?-3:2)+dx,ey=y-1+dy;
        if(crash){
          const a=x+j*3;
          oval(a,y-1,3,3,butter);
          for(let f=0;f<30;f++){
            const angle=f*.36+t*9;
            rect(a+cos(angle)*f*.087,y-1+sin(angle)*f*.087,1,1,ink);
          }
        }else if(s.star>0)dotStar(ex,ey,2,'#7f3979');
        else if(s.happy>0){
          rect(ex-1,ey,3,1,ink);rect(ex,ey-1,1,1,ink);
        }else{
          rect(ex-1,ey-2,2,4,ink);span(ex-1,ey-2,3,ink);rect(ex-1,ey-1,1,1,'#fff');
        }
      }
      if(s.ate>0&&!crash){rect(x-2,y+2,4,3,ink);rect(x-1,y+4,2,1,pink)}
      else if(crash)span(x-1,y+3,3,ink);
      else{rect(x-2,y+2,4,1,ink);span(x-1,y+3,2,ink)}
      if(crash){
        const d=hd.y<2?1:-1;
        for(let i=0;i<3;i++){
          const f=(t*1.6+i*.34)%1;
          if(!reduced)puff(x+round(sin(5*f)*5),y+d*(11+round(15*f)),f);
          dotStar(x+11*cos(6*t+i*2.1),y+10*sin(6*t+i*2.1),2,sun);
        }
      }
    }
    function food(id,v,t,blink=false){
      if(!v)return;
      const x=cx(v),y=cy(v);
      if(blink&&Math.floor(t*7)%2)g.globalAlpha=.55;
      if(id!=='leek')oval(x,y,8,7,id==='cherry'?'#63254a':'#20496c');
      const f=sin(t*5);
      item(g,id,x-8,y-8+(id==='leek'?0:round(f)));
      if(f>.18)dotStar(x-5,y-5,1,id==='cherry'?pink:butter);
      g.globalAlpha=1;
    }
    function gameFrame(){
      const s=game,t=s.clock;g.drawImage(board,0,0);g.save();
      if(s.crash>.91&&!reduced&&!s.won)g.translate(round(sin(t*90)*1.7),0);
      if(s.power){
        const color=sin(t*14)>0?pink:aqua;
        for(let i=0;i<81;i++){
          const h=1+round(3*(.5+.5*sin(i*.83+12*t)));
          rect(i*4+2,25,3,h,color);rect(i*4+2,191-h,3,h,color);
        }
      }
      food('leek',s.leek,t);food('cherry',s.cherry,t,s.cherryLeft<=2);food('phones',s.phones,t);
      body(t);head(t);
      g.beginPath();g.rect(x0,y0,cols*cell,rows*cell);g.clip();
      for(const v of s.particles){
        g.globalAlpha=Math.min(1,v.life*6);
        if(v.amount)txt('+'+v.amount,v.x-9,v.y,1,v.color,1);
        else if(v.note)musicNote(Math.min(W-13,v.x),Math.max(y0,v.y),1,aqua);
        else rect(v.x,v.y,v.life>.24?2:1,2,v.color);
      }
      g.restore();
      if(scene==='ready')banner(s.ready>.38?'READY':'GO!',164,67,2,s.ready>.38?butter:aqua);
      if(root)hud();
    }
    return {gameFrame,titleWorld};
  }
  const artwork = screen && createArt();

  // Only the standalone page owns DOM controls and an animation loop.
  function mount() {
    function switchTo(next){
      if(next==='home'){game=null;records()}
      scene=next;modal='';sync();
    }
    function action(name){
      if(name==='sound')return sound();
      wake();
      switch(name){
        case 'help':case 'rank':
          if(name==='rank')records();
          modal=name;sync();chirp(600);break;
        case 'draw':simulate();break;
        case 'close':modal='';sync();chirp(440);break;
        case 'again':case 'start':begin();break;
        case 'pause':pause();break;
        case 'resume':resume();break;
        case 'home':case 'exit':switchTo('home');chirp(393);break;
      }
    }
    for(const btn of all('[data-act]'))btn.addEventListener('click',()=>action(btn.dataset.act));
    for(const btn of all('[data-dir]')){
      btn.addEventListener('pointerdown',ev=>{ev.preventDefault();queue(Number(btn.dataset.dir))});
      btn.addEventListener('click',ev=>{if(ev.detail===0)queue(Number(btn.dataset.dir))});
    }
    window.addEventListener('keydown',ev=>{
      if(ev.ctrlKey||ev.altKey||ev.metaKey||ev.isComposing)return;
      const k=ev.code;
      if(modal){if(k==='Escape'){ev.preventDefault();action('close')}return}
      if(k in keys&&active()){
        ev.preventDefault();if(!ev.repeat)queue(keys[k]);return;
      }
      if(k==='Escape'&&scene!=='home'){
        ev.preventDefault();if(ev.repeat)return;
        if(scene==='finish')action('home');else if(scene==='paused')action('resume');else pause();
      }
      if(!['Enter','NumpadEnter','Space'].includes(k))return;
      if(ev.target.closest?.('button')&&(!active()||k!=='Space'))return;
      ev.preventDefault();if(ev.repeat)return;
      if(scene==='home'||scene==='finish')action('start');
      else if(scene==='paused')action('resume');
      else if(k==='Space')pause();
    });
    let pointer=null;
    function drag(e){
      if(!pointer||pointer.id!==e.pointerId)return;
      const dx=e.clientX-pointer.x,dy=e.clientY-pointer.y;
      if(Math.max(Math.abs(dx),Math.abs(dy))<Math.max(10,screen.clientWidth*.026))return;
      const dir=Math.abs(dx)>Math.abs(dy)?(dx>0?0:2):(dy>0?1:3);
      queue(dir);pointer={id:e.pointerId,x:e.clientX,y:e.clientY,moved:true};
    }
    screen.addEventListener('pointerdown',e=>{
      if(!e.isPrimary||e.button!==0||!['running','ready'].includes(scene))return;
      screen.setPointerCapture(e.pointerId);pointer={id:e.pointerId,x:e.clientX,y:e.clientY,moved:false};
    });
    screen.addEventListener('pointermove',drag);
    screen.addEventListener('pointerup',e=>{
      if(!pointer||pointer.id!==e.pointerId)return;
      drag(e);
      if(!pointer.moved&&game){
        const b=screen.getBoundingClientRect(),p=game.body[0];
        const x=(e.clientX-b.left)*W/b.width-cx(p),y=(e.clientY-b.top)*H/b.height-cy(p);
        if(game.dir%2===0&&Math.abs(y)>3)queue(y>0?1:3);
        else if(game.dir%2===1&&Math.abs(x)>3)queue(x>0?0:2);
      }
      pointer=null;
    });
    screen.addEventListener('pointercancel',()=>{pointer=null});
    function suspend(){pointer=null;pause()}
    window.addEventListener('blur',suspend);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)suspend()});
    let onscreen=true;
    if(typeof IntersectionObserver==='function'){
      new IntersectionObserver(entries=>{
        onscreen=entries[0].isIntersecting;
        if(!onscreen)suspend();
        else{redraw=true;last=performance.now()}
      }).observe(stage);
    }
    function frame(now){
      if(!root.isConnected)return;
      requestAnimationFrame(frame);
      if(!onscreen)return;
      const dt=now-last;
      if(!redraw&&(modal||scene==='paused'||(reduced&&!active())||dt<(active()?15:40)))return;
      redraw=false;last=now;
      if(active()){
        if(dt>550&&scene==='running'){pause();return}
        const realDt=Math.max(0,dt*.001);
        update(Math.min(.08,realDt),realDt);
      }
      if(active())artwork.gameFrame();
      else artwork.titleWorld(reduced?1:now*.001,scene==='finish',game?.won);
    }
    sync();artwork.titleWorld(1,false,false);requestAnimationFrame(frame);
  }

  function render(time) {
    if (!artwork) return;
    if (active()) artwork.gameFrame();
    else artwork.titleWorld(reduced?1:time,scene==='finish',game?.won);
  }
  function input(code) {
    if(code in keys)queue(keys[code]);
  }
  function snapshot(detail = true) {
    const state={id:'leek-loop',mode:modal||scene,origin:'top left, right +x, down +y',score:game?.score??0,best:best(),rival:rival()};
    if(!game)return state;
    const s=game;
    return {...state,level:level(),remaining:clockText(Math.ceil(s.remaining)),leeks:s.leeks,power:s.power,notice:s.noteTime?s.notice:'',
      player:s.body[0],body:s.body,dir:s.dir,leek:s.leek,cherry:s.cherry,phones:s.phones,grid:'20x10 cells'};
  }
  return {mount,render,snapshot,active,begin,pause,resume,update,input,
    mode:()=>scene,score:()=>game?.score??0,resetClock:()=>{last=performance.now()}};
});
