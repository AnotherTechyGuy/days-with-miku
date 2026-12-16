// 音浪飞行 by @Zwdmw001. Both hosts use the same simulation and pixel artwork.
'use strict';
globalThis.mikuArcade.define('beat-wing', '音浪飞行', '空格、↑ 或 W 喷气', 'coin', 50, ({
  root,screen,stage,$,all,random,reduced,fields,set,announce,records,record,best,rival,pad,
  wake,chirp,chime,sound,simulate,pixels,art,item
}) => {
  const W=328,H=212, ink='#100e30', aqua='#75ffe1', butter='#fff4cb', pink='#ff76a7',sun='#ffdc66';
  const round=Math.round, sin=Math.sin, cos=Math.cos, pi=Math.PI;
  let scene='home',modal='',game=null,frozen='',last=0,redraw=true;
  const active=()=>['ready','running','crash','paused'].includes(scene);
  function sync(){
    if(!root)return;
    for(const el of all('[data-screen]')){
      const id=el.dataset.screen;
      el.hidden=!(id===scene||id==='game'&&active()||id===modal);
      el.inert=!!modal&&id!==modal;
    }
    stage.toggleAttribute('data-active',active());
    $('.ll-bar').hidden=!!modal||scene==='paused'||scene==='crash';
    for(const el of all('.ll-bar button')){
      const a=el.dataset.act;
      el.hidden=a==='pause'?!active():a!=='sound'&&active();
    }
    redraw=true;last=performance.now();
  }
  // Times and distances are in seconds and logical pixels, regardless of the display scale.
  const topEdge=26,bottomEdge=190,birdX=72,hitRadius=6,impulse=-88,gravity=218;
  const step=1/120,flyKeys=['Space','ArrowUp','KeyW'];
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const speeds=[56,61,68,76,86,97,109,121,132];
  const levelFor=n=>Math.min(speeds.length-1,Math.floor(n/5));
  const spacing=115,boostSeconds=4,boostFactor=1.30;
  const randInt=(lo,hi)=>lo+Math.floor(random()*(hi-lo+1));
  // Sample an integer outside the previous opening's immediate neighbourhood.
  function varied(lo,hi,previous,change){
    const left=Math.max(0,Math.min(hi,previous-change)-lo+1);
    const right=Math.max(lo,previous+change);
    const n=randInt(0,left+Math.max(0,hi-right+1)-1);
    return n<left?lo+n:right+n-left;
  }
  const tune=[523,659,784,880,988,1047,1175,1319];
  const go=$('[data-act="go"]');
  function placePower(prev,gate,peak){
    const s=game;
    // Leave the next gate's approach clear. In open air the further we are
    // from both gates, the more height we can safely ask the player to change.
    let offset,y;
    if(random()<.5){
      offset=randInt(-5,5);
      const spread=Math.min(gate.half-16,Math.floor(2080/peak));
      y=gate.center+randInt(-spread,spread);
    }else{
      offset=-randInt(37,spacing-37);
      const from=5+Math.floor((spacing+offset)*58/peak),to=5+Math.floor(-offset*58/peak);
      const lo=Math.max(topEdge+16,prev.center-from,gate.center-to);
      const hi=Math.min(bottomEdge-16,prev.center+from,gate.center+to);
      y=randInt(lo,hi);
    }
    const type=(s.shield||random()<.5)?'boost':'shield';
    gate.power={type,offset,y};
    s.nextPower+=randInt(3,5);
  }
  function addGate(){
    const s=game,prev=s.gates.at(-1),i=s.generated++;
    const level=levelFor(i),peak=speeds[level]*boostFactor;
    const half=prev?varied(40-2*level,56-2*level,prev.half,5):51;
    const margin=12+half;
    // The 40 px reserved here cover both end caps and the bird's collision radius.
    const reach=Math.min(i<3?32:52,Math.floor((spacing-40)*60/peak)+10);
    const center=prev?varied(Math.max(topEdge+margin,prev.center-reach),
      Math.min(bottomEdge-margin,prev.center+reach),prev.center,11):108;
    const gate={x:prev?prev.x+spacing:170,center,half,power:null,note:false,taken:false,cleared:false,broken:false};
    if(i===s.nextPower)placePower(prev,gate,peak);
    const freeLane=!gate.power||gate.power.offset<-14;
    gate.note=freeLane&&(i===0||i>=2&&(s.emptyNotes>=3||s.noteRun<2&&random()<.48));
    s.noteRun=gate.note?s.noteRun+1:0;
    s.emptyNotes=gate.note?0:s.emptyNotes+1;
    s.gates.push(gate);
  }
  function begin(){
    game={y:113,vy:0,clock:0,distance:0,elapsed:0,beat:0,jetTime:0,trail:[],spark:[],gates:[],generated:0,
      speed:speeds[0],baseSpeed:speeds[0],passed:0,notes:0,score:0,best:best(),target:rival(),combo:0,
      noteRun:0,emptyNotes:0,nextPower:randInt(1,2),shield:false,shatter:0,boost:0,thrust:0,
      news:'',notice:0,crash:0,delay:0};
    addGate();addGate();scene='ready';modal='';if(go)go.hidden=false;
    announce('轻点或按空格起飞');sync();chime([523,784],.075);
  }
  function flap(){
    if(scene!=='running'&&scene!=='ready')return;
    wake();
    if(scene==='ready'){if(go)go.hidden=true;scene='running';last=performance.now();game.elapsed=0}
    const s=game;
    s.vy=impulse;s.jetTime=.32;s.delay=0;
    chirp(520,.08,0,'triangle',.14);chirp(780,.08,.028,'triangle',.12);
    if(!reduced)for(let i=0;i<3;i++)s.spark.push({x:birdX-14,y:s.y+5,vx:-31-9*i,vy:11+i*14,life:.24,color:i===1?butter:sun,r:1});
  }
  function pause(){
    if(scene==='running'||scene==='ready'){
      frozen=scene;scene='paused';sync();announce('飞行已暂停');
    }
  }
  function resume(){
    if(scene!=='paused')return;
    scene=frozen;game.delay=scene==='running' ? .65 : 0;sync();announce('继续飞行');chirp(784);
  }
  function suspend(){if(scene==='running')pause()}
  function scatter(x,y,amount){
    if(reduced)return;
    for(let j=0;j<amount;j++){
      const a=j*2*pi/amount,r=20+random()*32;
      game.spark.push({x,y,vx:cos(a)*r,vy:sin(a)*r-6,life:.44,color:[sun,aqua,pink,butter][j%4],r:j%3===0?2:1});
    }
  }
  function crash(why){
    const s=game;scene='crash';s.crash=.8;if(go)go.hidden=true;
    scatter(birdX,s.y,18);chime([392,330,247,165],.085);
    record(s.score);
    set('total',pad(s.score));set('cause',why+(s.score>s.best?' · 新纪录！':''));
    set('gates',s.passed);set('notes',s.notes);
    announce(why+'，本局 '+s.score+' 分');sync();
  }
  function score(gate){
    const s=game,prev=s.score,points=gate.taken?20:10;
    gate.cleared=true;s.passed++;s.score+=points;
    if(gate.note)s.combo=gate.taken?s.combo+1:0;
    s.notes+=Number(gate.taken);
    s.spark.push({text:'+'+points,x:birdX-26,y:clamp(s.y-17,44,173),vx:-21,vy:-14,life:.7,color:gate.taken?sun:'#fff'});
    if(prev<=s.target&&s.score>s.target){
      s.news='超过 Miku 啦！';s.notice=2.3;announce(s.news);chime([659,784,988,1319],.075);
    }else if(gate.taken&&s.combo>=3){s.news='连续收集 × '+s.combo;s.notice=1.1}
    else if(s.passed%5===0&&s.passed<=40){s.news='飞行加速';s.notice=1.25}
    if(!gate.taken)chirp(588,.13,0,'triangle',.24);
  }
  // Circle vs. the cabinet and the slightly wider end cap. Decorative feathers are safe.
  function touches(cx,half,y1,y2){
    const x=Math.max(0,Math.abs(cx-birdX)-half),dy=game.y-clamp(game.y,y1,y2);
    return x*x+dy*dy<hitRadius*hitRadius;
  }
  function hits(gate){
    if(gate.broken||Math.abs(gate.x-birdX)>21)return false;
    const upper=gate.center-gate.half,lower=gate.center+gate.half;
    return touches(gate.x,14,upper-9,upper)||touches(gate.x,12,topEdge,upper-9)
        ||touches(gate.x,14,lower,lower+9)||touches(gate.x,12,lower+9,bottomEdge);
  }
  function collectPower(gate){
    const s=game,p=gate.power;
    gate.power=null;
    scatter(gate.x+p.offset,p.y,12);
    if(p.type==='shield'){
      s.shield=true;
      s.news='护盾就绪 · 可抵挡一次';s.notice=1.5;
      announce('拿到护盾，可抵挡一次撞击或坠落');chime([660,990,1320],.075);
    }else{
      s.boost=boostSeconds;
      announce('助力器启动，加速四秒');chime([392,523,784,1047],.054);
    }
  }
  function protect(gate){
    const s=game;
    s.shield=false;s.shatter=.48;
    // Retract the pair that took the hit, so crossing it cannot cost a second life.
    if(gate)gate.broken=true;
    if(!gate||s.y>=gate.center){
      s.vy=impulse;s.jetTime=.32;
    }else s.vy=Math.max(12,Math.min(42,s.vy));
    s.news=gate?'护盾挡住了撞击':'护盾救回了小初音';s.notice=1.35;
    announce(s.news);scatter(birdX,s.y,16);chime([990,659,880],.055);
  }
  function tick(dt){
    const s=game;
    if(s.delay>0){s.delay=Math.max(0,s.delay-dt);return}
    s.clock+=dt;
    for(const p of s.spark){p.life-=dt;p.x+=p.vx*dt;p.y+=p.vy*dt}
    s.spark=s.spark.filter(p=>p.life>0);
    if(scene==='crash'){
      s.crash-=dt;
      if(s.crash<=0){scene='finish';sync()}
      return;
    }
    s.jetTime=Math.max(0,s.jetTime-dt);s.notice=Math.max(0,s.notice-dt);
    s.shatter=Math.max(0,s.shatter-dt);
    s.boost=Math.max(0,s.boost-dt);
    s.baseSpeed=Math.min(speeds[levelFor(s.passed)],s.baseSpeed+dt*7);
    // Refreshing the timer keeps the current thrust, even during the ease-out.
    s.thrust=Math.min(1,s.thrust+dt/.25,s.boost/.4);
    s.speed=s.baseSpeed*(1+(boostFactor-1)*s.thrust);
    const dx=s.speed*dt;s.distance+=dx;
    s.y+=s.vy*dt+gravity*dt*dt/2;s.vy=Math.min(129,s.vy+gravity*dt);
    if(s.y<topEdge+8){s.y=topEdge+8;s.vy=0}
    if(s.y>=bottomEdge-hitRadius){
      s.y=bottomEdge-hitRadius;
      if(s.shield)protect(null);
      else{crash('掉进云海啦');return}
    }
    if(!reduced){
      s.beat-=dt;
      if(s.beat<=0){
        s.trail.unshift({x:s.distance,y:s.y});
        if(s.trail.length>14)s.trail.pop();
        s.beat+=.03;
      }
    }
    for(const gate of s.gates){
      gate.x-=dx;
      if(hits(gate)){
        if(s.shield)protect(gate);
        else{crash('碰到音箱啦');return}
      }
      const p=gate.power;
      if(p&&(gate.x+p.offset-birdX)**2+(p.y-s.y)**2<=14**2)collectPower(gate);
      if(gate.note&&!gate.taken&&!gate.cleared&&(gate.x-birdX)**2+(gate.center-s.y)**2<=13**2){
        gate.taken=true;scatter(gate.x,gate.center,10);
        const note=tune[s.combo%tune.length];chirp(note,.15,0,'square',.075);chirp(note*1.5,.18,.06,'triangle',.13);
      }
      if(!gate.cleared&&gate.x+14<birdX-hitRadius)score(gate);
    }
    if(s.gates[0].x < -16)s.gates.shift();
    if(s.gates.at(-1).x<W-18)addGate();
  }
  function update(dt){
    if(scene==='paused')return;
    if(scene==='ready'){game.clock+=dt;return}
    game.elapsed+=dt;
    while(game.elapsed>=step&&(scene==='running'||scene==='crash')){game.elapsed-=step;tick(step)}
  }

  function createArt() {
    const {g,rect,span,box,oval,dotStar,sprite,pigments,txt,banner,makeLayer,seed,line,poly,spiral,
      hairDeep,hairBlue,hairMid,hairLight,glint,charcoal,slate,steel,white,warm,rose,red,shape,locks,plushFace}=pixels(screen,reduced);
    const big={
    B:['1111110','1111111','1100011','1111110','1111110','1100011','1111111','1111110'],
    A:['0111110','1111111','1100011','1100011','1111111','1111111','1100011','1100011'],
    T:['1111111','1111111','0011100','0011100','0011100','0011100','0011100','0011100'],
    W:['1100011','1100011','1100011','1100011','1101011','1111111','1111111','0110110'],
    I:['1111111','1111111','0011100','0011100','0011100','0011100','1111111','1111111'],
    N:['1100011','1110011','1111011','1111011','1101111','1101111','1100111','1100011'],
    G:['0111110','1111111','1100000','1101111','1101111','1100011','1111111','0111110'],
    E:['1111111','1111111','1100000','1111110','1111110','1100000','1111111','1111111'],
    };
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
      for(let n=0;n<4;n++)span(31+n*32,y+2,4,pal[0]);
    }
    function cloud(c,x,y,n,kind){
      const rand=seed(x*89+y*131+31),w=n*2;
      const lobes=[[-.13,.34,.31],[.27,.29,.19],[-.49,.25,.15],[.56,.24,.09],[.81,.14,.04],[-.77,.16,.07],[-.94,.06,0],[0,.88,-.6]]
        .map(([px,r,h])=>[n*px,n*r,n*(h+rand()*.08)]);
      const bands=kind===0?['#fffdea','#fff0e4','#f8cddc','#cfaee6']:kind===1?['#eef8ff','#ccecf9','#add6f5','#8fc1ed']:['#ffedd6','#ffd2d1','#e2b6e6','#b79ee5'];
      for(let d=-w/2;d<=w/2;d++){
        let h=0;
        for(const [cx,r,off] of lobes)if(Math.abs(d-cx)<r)h=Math.max(h,Math.sqrt(r*r-(d-cx)**2)+off);
        h=round(h*.91);
        if(!h)continue;
        const tint=round(n*(.12+.06*sin(d*.38))+.3*rand());
        rect(x+d,y-h,1,h,bands[0],c);
        rect(x+d,y-h+tint,1,Math.max(0,h-tint),bands[1],c);
        rect(x+d,y-round(h*.48),1,round(h*.48),bands[2],c);
        rect(x+d,y-round(h*.2),1,round(h*.2),bands[3],c);
      }
      rect(x-n+4,y,2*n-8,1,bands[3],c);
      rect(x-n+14,y+3,n*.69,1,bands[2],c);
    }
    const azure=makeLayer(c=>{
      const grad=c.createLinearGradient(0,0,0,179);
      ['#363ca3','#4767e5','#4ca9f6','#71d9f7','#ffebc6'].forEach((v,i)=>grad.addColorStop(i*.25,v));
      rect(0,0,W,H,grad,c);
      const rand=seed(733);
      for(let i=0;i<62;i++)rect(rand()*W,rand()*96,1,1,'#bdeefe9e',c);
      for(let i=0;i<34;i++)rect(rand()*W,39+rand()*110,5+rand()*35,1,'#c3fff240',c);
      for(const [r,clr] of [[32,'#fff9e02b'],[25,'#ffefd846'],[20,'#fff1c7'],[17,'#fffedf']])oval(185,54,r,r,clr,c);
      rect(155,65,42,1,'#ffeedd',c);rect(167,68,51,2,'#fff3d8',c);
    });
    const cirrus=makeLayer(c=>{
      for(const [x,y,r] of [[19,69,17],[78,86,29],[153,81,18],[215,68,21],[238,73,17],[291,96,33]])cloud(c,x,y,r,1);
      for(const [x,y,r] of [[45,131,42],[86,138,26],[141,142,40],[184,150,45],[246,127,36],[284,137,42],[317,138,10]])cloud(c,x,y,r,0);
    });
    const coast=makeLayer(c=>{
      const rand=seed(2517);
      rect(0,166,328,35,'#a3c7f9',c);
      for(let j=0;j<23;j++){
        const x=j*15-4,r=round(8+rand()*25);
        poly(c,[[x-r,171],[x-3,174-r],[x+2,171-r],[x+4,172-r],[x+r,171]],'#a4bceb');
        poly(c,[[x+2,171-r],[x+4,172-r],[x+r,171],[x+1,160],[x-4,162]],'#8da7e4');
      }
      for(let j=0;j<38;j++){
        const x=j*9,w=round(rand()*7)+5,h=round(8+rand()*19);
        rect(x,181-h,w,h,'#736fc5',c);rect(x,181-h,w-3,h,'#8796e3',c);
        rect(x,180-h,w,1,'#ffddc6',c);
        for(let z=0;z<h-6;z+=5)rect(x+1,184-h+z,w-5,2,'#a4dff2',c);
        if(j%4===3){rect(x+2,173-h,1,7,'#846fc2',c);rect(x+2,172-h,1,1,'#ff7f8c',c)}
      }
    });
    const lowCloud=makeLayer(c=>{
      for(const [x,y,r] of [[32,184,31],[84,188,38],[121,183,28],[166,189,35],[220,191,28],[275,189,47],[306,184,22]])cloud(c,x,y,r,2);
      rect(0,181,W,16,'#9c80cf',c);
      for(let j=-1;j<15;j++){
        const x=j*24,r=13+((j+3)*7)%11;
        oval(x,192,r,round(r*.68),'#e8dafa',c);oval(x,195,r,round(r*.68),'#92a6ec',c);
      }
    });
    function repeatLayer(image,dx){
      const offset=round(dx)%W;
      g.drawImage(image,-offset,0);
      if(offset)g.drawImage(image,W-offset,0);
    }
    function turbine(x,y,n,t){
      const mast='#737bc6';
      poly(g,[[x-2,y+32],[x,y],[x+1,y],[x+3,y+32]],mast);
      for(let i=0;i<3;i++){
        const a=t*.83+pi*2*i/3;
        const p=(r,d)=>[x+cos(a)*r-sin(a)*d,y+sin(a)*r+cos(a)*d];
        poly(g,[p(0,0),p(4,-2),p(n,0),p(5,1)],'#fff9e6');
        line(g,...p(n-4,-.8),...p(n-4,.4),1,'#f5799b');
      }
      oval(x,y,2,2,mast);rect(x,y,1,1,butter);
    }
    function backdrop(distance,time,menu=false){
      g.drawImage(azure,0,0);
      repeatLayer(cirrus,distance*.065);
      repeatLayer(coast,distance*.17);
      for(const [px,n] of [[12,12],[107,16],[240,11],[305,18]]){
        const x=(px+22-distance*.17%W+W)%W-22;
        turbine(x,157-n*.6,n,time);
        if(x<0)turbine(x+W,157-n*.6,n,time);
      }
      repeatLayer(lowCloud,distance*.34);
      if(!menu){
        rect(0,26,W,164,'#6845b318');
        const dusk=Math.min(1,Math.max(0,(distance-1280)/450));
        const night=Math.min(1,Math.max(0,(distance-2930)/580));
        if(dusk){
          g.globalAlpha=dusk;g.fillStyle=twilight;g.fillRect(0,26,W,164);
          g.globalAlpha=1;
        }
        if(night){
          g.globalAlpha=night;g.fillStyle=evening;g.fillRect(0,26,W,164);
          for(let k=0;k<46;k++)dotStar((k*127+11)%328,30+(k*89)%93,k%7===0?1:0,butter);
          for(let j=-10;j<=10;j++){
            const half=Math.floor(Math.sqrt(104-j*j)),cut=Math.max(0,90-(j+3)**2);
            const n=cut?Math.min(half,5-Math.floor(Math.sqrt(cut))):half;
            if(n>=-half)span(185-half,54+j,n+half+1,'#fff2b7');
          }
          for(let i=0;i<32;i++){
            const x=(W+i*83-round(distance*.17)%W)%W;
            rect(x,163+(i*7)%8,2,1,i%3===0?'#8dcbe5':'#ffdb92');
          }
          g.globalAlpha=1;
        }
      }
    }
    const twilight=g.createLinearGradient(0,26,0,190);
    twilight.addColorStop(0,'#96286478');twilight.addColorStop(.55,'#ff7956c0');twilight.addColorStop(1,'#e443664a');
    const evening=g.createLinearGradient(0,26,0,190);
    evening.addColorStop(0,'#101846ec');evening.addColorStop(.65,'#2a2788ca');evening.addColorStop(1,'#2a247490');
    const logoPlate=makeLayer(c=>{
      g.clearRect(0,0,W,H);
      logo('BEAT',39,['#ffffff','#fff9e7','#ffe9b1','#f5ae60']);
      logo('WING',78,['#fff4d4','#ffb2be','#ff73a4','#db427e']);
      c.drawImage(screen,0,0);
      const bmp=c.getImageData(0,0,W,H);
      for(let i=0;i<bmp.data.length;i+=4)if(!(bmp.data[i]+bmp.data[i+1]+bmp.data[i+2]))bmp.data[i+3]=0;
      c.putImageData(bmp,0,0);
    });
    function largeJet(t,stunned){
      const pulse=reduced?0:round(sin(t*23)*3);
      // Exhaust points aft and down. Both nozzles have their own hot core.
      if(!stunned){
        for(const [x,y,len] of [[187,125,19+pulse],[197,136,26-pulse]]){
          const part=(pts,col,outline=null)=>shape(pts.map(([u,v])=>[x+u,y+v]),col,outline);
          part([[0,-7],[-10,-3],[-len,6],[-len+6,6],[-len-4,14],[-11,11],[-14,15],[-4,9],[5,0]],'#f45665','#8f315c');
          part([[2,-6],[-9,-1],[-len+6,5],[-11,5],[-len+1,11],[-8,8],[4,0]],'#ffad38');
          part([[1,-4],[-12,3],[-7,3],[-15,7],[-3,4],[4,-1]],'#fff6a3');
          rect(x-len-5,y+6,3,2,butter);
        }
        dotStar(159,154+pulse,2,sun);
        rect(167,140-pulse,3,2,'#ff793b');
      }else{
        for(let j=0;j<3;j++){
          const f=(t*.7+j/3)%1,r=2+Math.floor(f*4);
          g.globalAlpha=1-f;
          oval(round(179-12*f),round(127-24*f),r+2,r,'#d8e6ff');
        }
        g.globalAlpha=1;
      }
      // Two compact thrusters bolted to a light grey pack.
      shape([[181,122],[185,115],[197,117],[198,124],[188,130]],slate);
      shape([[182,121],[185,119],[190,126],[187,128]],aqua,null);
      shape([[190,108],[203,97],[219,100],[229,118],[217,134],[202,138],[191,128]],slate);
      shape([[191,108],[201,100],[215,101],[219,118],[203,129],[194,125]],steel,null);
      shape([[193,109],[201,102],[211,102],[208,107],[198,113]],white,null);
      shape([[190,111],[199,120],[198,128],[186,120],[186,115]],charcoal);
      shape([[202,123],[211,135],[198,144],[190,141],[186,133]],charcoal);
      shape([[190,132],[202,126],[207,133],[197,139]],slate,null);
      shape([[189,134],[192,133],[198,140],[195,142]],aqua,null);
      shape([[201,115],[209,109],[213,115],[205,122]],charcoal);
      line(g,204,116,209,112,2,aqua);
      rect(197,115,2,2,red);
    }
    function suit(t){
      const d=reduced?0:round(2*sin(3.15*t-.6));
      // One knee is bent, the other foot trails the pack.
      shape([[228,146],[211,147+d],[204,145+d],[194,155+d],[195,162+d],[203,164+d],[209,159+d],[225,161]],charcoal);
      shape([[198,154+d],[204,148+d],[212,150+d],[207,156+d],[201,155+d]],slate,null);
      line(g,195,157+d,202,161+d,2,aqua);
      shape([[223,149],[241,151],[234,167-d],[237,173-d],[232,178-d],[222,177-d],[218,173-d]],charcoal);
      shape([[225,151],[234,154],[230,166-d],[224,169-d]],slate,null);
      line(g,221,172-d,233,170-d,2,hairMid);
      shape([[221,144],[227,152],[218,157],[214,147]],warm);
      shape([[230,144],[241,146],[238,157],[225,153]],warm);
      // Leading sleeve and raised fist.
      shape([[254,113],[263,117],[277,111],[282,123],[267,135],[251,129]],charcoal);
      shape([[260,118],[273,115],[264,123],[256,124]],slate,null);
      shape([[271,113],[276,110],[282,122],[278,125]],hairLight);
      oval(283,113,8,8,ink);oval(283,113,6,6,rose);oval(284,111,5,4,warm);
      // Pleated hem, light blouse, mint tie.
      shape([[224,126],[245,137],[246,151],[241,155],[227,154],[211,147],[210,142]],charcoal);
      shape([[211,142],[229,149],[245,150],[242,153],[226,152],[212,146]],hairLight,null);
      shape([[224,132],[225,138],[219,145],[215,142]],slate,null);
      shape([[234,137],[239,139],[235,148],[229,148]],slate,null);
      shape([[230,108],[251,108],[260,118],[246,141],[229,139],[219,132]],steel);
      shape([[238,113],[251,115],[256,119],[244,137],[232,135]],white,null);
      shape([[242,115],[249,114],[247,121],[236,136],[230,134],[241,119]],hairMid,hairDeep);
      line(g,242,119,246,121,1,glint);
      // Forward strap and the near hand, in front of the pack.
      shape([[223,108],[231,108],[232,115],[225,129],[219,126]],slate);
      shape([[222,115],[232,119],[229,128],[227,140],[214,134]],charcoal);
      shape([[218,124],[222,119],[226,121],[222,133],[217,130]],slate,null);
      shape([[215,130],[228,135],[226,139],[213,134]],hairLight);
      oval(219,140,8,7,ink);oval(219,140,6,5,rose);oval(218,139,5,4,warm);
    }
    function hero(t,dizzy){
      const bob=reduced?0:round(sin(3.15*t)*2);
      g.save();g.translate(0,bob);
      locks(t);
      largeJet(t,dizzy);
      suit(t);
      plushFace(t,dizzy);
      g.restore();
    }
    function titleWorld(t,finish){
      backdrop(t*18,t,true);
      for(let i=0;i<13;i++){
        const x=[9,115,150,141,168,308,296,167,224,18,160,142,316][i],y=[68,21,28,124,160,146,49,42,20,115,70,25,68][i];
        dotStar(x,y,Math.max(1,round(2+sin(t*3+i))),i%2?butter:'#fff');
      }
      for(let j=0;j<5;j++){
        const n=round(6+4*sin(5*t+j*2));rect(11+j*3,16-(n>>1),2,n,j===4?pink:aqua);
      }
      txt('MIKU ARCADE',31,13,1,'#f4f5ff',1);
      if(!finish){
        g.drawImage(logoPlate,0,0);
        box(33,126,103,19,3,ink);box(35,128,99,15,2,'#4a3a8a');
        for(const x of [43,126])dotStar(x,135,3,sun);
        dotStar(33,42,3,'#fff');dotStar(135,89,3,butter);
        item(g,'coin',154,39+round(2*sin(t*2)),2);
        item(g,'coin',277,148+round(2*cos(t*3)));
      }else{
        banner('GAME',84,36,3,butter);banner('OVER',84,60,3,pink);
        box(24,87,121,59,2,'#211b50');span(28,87,113,'#7a549b');span(28,145,113,'#654488');
      }
      box(26,154,117,32,3,ink);
      hero(t,finish);
      if(finish){
        for(let j=0;j<3;j++){
          const a=t*3+j*2*pi/3;dotStar(213+26*cos(a),27+6*sin(a),4,ink);dotStar(213+26*cos(a),27+6*sin(a),3,sun);
        }
      }
      rect(0,190,W,22,'#171535');span(0,190,W,'#8d80c0');
    }
    const shieldBadge=$('.bw-level canvas'),boostBadge=$('.bw-boost');
    function hud(){
      const s=game;
      set('score',pad(s.score));set('best',pad(Math.max(best(),s.score)));
      set('level','LV.'+pad(1+levelFor(s.passed),2));
      set('count','通过 '+s.passed+' 组');
      shieldBadge.hidden=!s.shield;
      boostBadge.hidden=s.boost<=0;
      fields.news[0].hidden=s.boost>0&&s.notice<=0;
      if(s.boost>0)set('timer',(s.notice>0?'':'助力 +30%  ')+(Math.ceil(s.boost*10)/10).toFixed(1)+'s');
      const msg=scene==='ready'?'穿过音箱 +10　收集音符再 +10':s.notice>0?s.news:s.score>s.target?'领先 Miku '+(s.score-s.target)+' 分':'再得 '+(s.target-s.score+10)+' 分超过 Miku';
      set('news',msg);fields.news[0].toggleAttribute('data-hot',s.notice>0);
    }
    function speaker(x,y){
      for(const [r,c] of [[10,'#655c99'],[9,ink],[7,'#49476e'],[6,'#292951'],[4,'#121639'],[3,'#556198']])oval(x,y,r,r,c);
      span(x-3,y-7,7,'#9994cf');span(x-1,y-2,3,'#9cacdf');
      rect(x-5,y+5,2,1,'#8a74b4');span(x-3,y+7,6,'#2d2f55');
    }
    function cabinet(x,cap,bottom,t,on){
      const h=bottom?bottomEdge-cap:cap-topEdge;
      g.save();g.translate(x,cap);g.scale(1,bottom?1:-1);
      rect(-12,3,24,h,ink);rect(-10,6,20,h,'#514875');rect(-9,6,17,h,'#342d5a');
      rect(-11,6,1,h,'#a287cb');rect(9,5,1,h,'#65509c');
      for(let z=20;z<h+10;z+=24)speaker(0,z);
      for(let z=11;z<h;z+=23){
        rect(-10,z,1,2,'#ffb6c8');rect(9,z,1,2,'#d2a4ce');
      }
      // The lit grille is also the edge of the hitbox.
      box(-14,0,28,9,2,ink);
      const center=on?'#a3ffb6':bottom?'#58f4dc':'#ff7896';
      const dark=on?'#1d9c85':bottom?'#177b97':'#ae3566';
      rect(-12,1,24,6,dark);rect(-12,1,24,2,center);
      rect(-11,1,22,1,on?'#f1ffd4':bottom?'#c9fff5':'#ffe2de');
      rect(-10,3,20,4,ink);
      for(let j=0;j<5;j++){
        const b=1+round(1+sin(t*6+j*1.9));
        rect(-9+j*4,4,2,b,center);
      }
      rect(-13,3,2,3,center);rect(11,3,2,3,center);
      g.restore();
    }
    function ring(x,y,r,color){
      for(let i=0;i<=Math.ceil(r*.72);i++){
        const j=round(Math.sqrt(r*r-i*i));
        for(const sign of [-1,1]){
          rect(x+i,y+j*sign,1,1,color);rect(x-i,y+j*sign,1,1,color);
          rect(x+j*sign,y+i,1,1,color);rect(x+j*sign,y-i,1,1,color);
        }
      }
    }
    function pickupArt(p,x,t){
      const shield=p.type==='shield',color=shield?aqua:'#ff9862';
      const y=p.y;
      x=round(x+p.offset);
      if(x<-15||x>W+15)return;
      oval(x,y,11,11,shield?'#47f2ef55':'#ff738955');
      oval(x,y,9,9,ink);ring(x,y,9,color);
      oval(x,y,8,8,shield?'#194472':'#9f3748');
      item(g,p.type,x-8,y-8);
      dotStar(x-7,y-7,1+round(sin(5*t)),butter);
      dotStar(x+7,y+7,1-round(sin(5*t)),color);
    }
    function gateArt(gate,t){
      const x=round(gate.x),y=gate.center;
      if(gate.broken){
        if(game.shatter>.26&&!reduced){
          const k=(game.shatter-.26)/.22;
          g.globalAlpha=k;
          cabinet(x,topEdge+round((y-gate.half-topEdge)*k),false,t,true);
          cabinet(x,bottomEdge-round((bottomEdge-y-gate.half)*k),true,t,true);
          g.globalAlpha=1;
        }
      }else{
        cabinet(x,y-gate.half,false,t,gate.cleared);
        cabinet(x,y+gate.half,true,t,gate.cleared);
      }
      if(gate.power)pickupArt(gate.power,gate.x,t);
      if(gate.note&&!gate.taken&&!gate.cleared){
        oval(x,y,10,10,'#fff2a738');oval(x,y,8,8,'#fff5bf76');
        item(g,'coin',x-8,y-8);
        dotStar(x+7,y-6,round(1+sin(5*t)),'#fff');
        dotStar(x-7,y+5,round(1-sin(5*t)),butter);
      }
    }
    // Small, separately drawn flight pose. The pack, hair and boots are decorative.
    const suitPixels={k:ink,b:charcoal,g:slate,s:steel,w:white,m:hairMid,a:aqua,p:warm,c:hairBlue,r:red};
    const boots=[
      ['..kkk...kkk.','.kbabkk.kabk','kggbk..kgbk.','.kkk..kbgk..','......kak...','......kkk...'],
      ['...kkk..kkk.','..kabkk.kabk','.kgbk..kgbk.','kbgk...kgbk.','.kk....kak..','.......kkk..'],
      ['..kkkk..kkk.','.kgabkk.kabk','kbbkk..kgbk.','.kk...kbbk..','......kakk..','.......kk...']
    ];
    const vest=[
      '.....kkwwkkk..',
      '...kkbgwaawkbk',
      '..kggbkswmwkbk',
      '..kgbbksmcskk.',
      '..kmakwwggbk..',
      '..kppkbbbgk...',
      '...kkkaammk...',
      '......kkkkk...'
    ];
    const packPixels=[
      '.....kkkk.',
      '...kkwwsgk',
      '..ksswsgbk',
      '.kbgsbggk.',
      'kaabgaabk.',
      '.kkakbgk..',
      '..kaabk...',
      '...kkk....'
    ];
    function jetSprite(y,t){
      const s=game,hurt=scene==='crash',ready=scene==='ready'||(scene==='paused'&&frozen==='ready');
      const tilt=ready||reduced?0:clamp(round(s.vy/70),-1,1);
      const bob=reduced?0:round(sin(7*t)),wave=reduced?0:round(sin(t*8-2));
      const pulse=ready ? .5 : s.jetTime/.32;
      const hot=s.boost>0;
      g.save();g.translate(birdX,round(y));
      // The two locks follow different arcs and lag behind a tap.
      const left=(v,col,border=null)=>shape(v.map(([x,h])=>[x,h+round(clamp((-x-6)/11,0,1)*(bob-tilt+pulse))]),col,border);
      const right=(v,col,border=null)=>shape(v.map(([x,h])=>[x+round(clamp((h+5)/12,0,1)*(wave-tilt)),h]),col,border);
      right([[7,-7],[11,-6],[13,-3],[13,4],[10,7],[8,7],[9,1]],hairDeep,ink);
      right([[8,-6],[11,-5],[12,-3],[12,4],[10,5],[10,0]],hairMid);
      left([[-5,-8],[-10,-8],[-13,-6],[-17,-3],[-20,-3],[-17,0],[-12,0],[-8,-3],[-6,-2]],hairDeep,ink);
      left([[-6,-8],[-10,-8],[-14,-5],[-17,-3],[-19,-3],[-16,-1],[-13,-1],[-8,-5]],hairMid);
      left([[-7,-8],[-11,-8],[-15,-4],[-12,-5]],hairLight);
      sprite(g,boots[tilt+1],suitPixels,-11,6);
      sprite(g,vest,suitPixels,-9,2);
      if(!hurt){
        const extra=reduced?0:round(sin(28*t)),n=3+round(6*pulse)+(hot?4:0)+extra;
        for(const [x,h] of [[-13,3],[-10,5]]){
          const k=round(n*.46);
          poly(g,[[x+1,h-2],[x-n,h+k-1],[x-4,h+k],[x-n+2,h+k+2],[x+2,h+1]],hot?'#f94d45':'#ff8b38');
          line(g,x,h,x-n+2,h+k-1,2,hot?sun:'#ffe49a');
          rect(x-2,h,3,1,'#fff');
        }
      }
      sprite(g,packPixels,suitPixels,-15,-1);
      // A mitten out front, silver blouse and cyan tie.
      box(2,4,6,4,1,ink);rect(3,4,3,2,slate);rect(5,4,1,3,aqua);
      box(6,2,4,4,1,ink);rect(7,3,2,2,warm);
      rect(-3,4,4,2,white);rect(-2,5,2,3,hairMid);rect(-6,7,2,2,warm);
      oval(2,-3,8,7,ink);oval(2,-3,7,6,hairBlue);
      oval(2,-4,7,5,hairMid);
      oval(3,-1,6,5,rose);oval(4,-1,5,4,warm);span(1,3,6,warm);
      for(const x of [-6,8]){
        rect(x,-9,3,4,ink);rect(x+1,-9,1,3,red);
      }
      sprite(g,[
        '..mmmmm......',
        'mmmmmmmmmm...',
        'mmmmmmmmmmmcc',
        'mmmmmmmcmmmmc',
        'mmmccmmmccmmc',
        'mcdppdcmmddcc',
        'cdppppddpppdd'
      ],{...suitPixels,d:hairDeep},-3,-9);
      span(-2,-8,5,hairLight);span(-3,-7,2,glint);rect(5,-7,1,1,aqua);
      span(1,-9,3,glint);rect(7,-6,2,1,hairLight);rect(4,-4,1,2,hairBlue);
      rect(-5,-10,1,3,pink);rect(9,-9,1,2,pink);
      box(-6,-5,4,7,1,ink);rect(-5,-4,2,5,slate);rect(-5,-3,1,3,red);rect(-4,-2,1,2,pink);
      if(hurt){
        for(const x of [1,6]){
          oval(x,-1,2,2,ink);span(x-1,-2,3,white);rect(x+1,-1,1,2,white);rect(x-1,0,2,1,white);
        }
        dotStar(-5,-11,2,sun);dotStar(6,-13,2,sun);
      }else{
        for(const x of [1,6]){
          if(ready&&t%3.7>3.53){span(x-1,0,3,ink);continue}
          span(x-1,-2,3,ink);rect(x,-1,2,3,ink);
          rect(x,-1,1,1,white);rect(x+1,1,1,1,hairMid);
        }
        span(-1,2,2,rose);span(7,2,2,rose);span(4,2,2,'#873151');
      }
      g.restore();
    }
    function gameFrame(){
      const s=game,t=s.clock,ready=scene==='ready'||(scene==='paused'&&frozen==='ready');
      const birdY=round(s.y+(ready&&!reduced?sin(t*4)*2:0));
      g.save();
      g.beginPath();g.rect(0,topEdge,W,bottomEdge-topEdge);g.clip();
      if(s.crash>.58&&!reduced)g.translate(round(1.6*sin(t*87)),0);
      backdrop(s.distance,reduced?0:t);
      if(s.boost>0&&!reduced){
        for(let i=0;i<10;i++){
          const x=round((i*97+2*W-s.distance*2.2%W)%W)-28;
          rect(x,topEdge+7+(i*49)%148,11+(i*11)%25,1,i%2?'#fff7bfad':'#ff927a88');
        }
      }
      for(const gate of s.gates)gateArt(gate,reduced?0:t);
      if(!reduced)for(let i=0;i<s.trail.length;i++){
        const q=s.trail[i],x=birdX-16-s.distance+q.x;
        const trailY=q.y+6;
        g.globalAlpha=(1-i/14)*.85;
        if(s.boost>0){
          rect(x,trailY-2,6,6,'#ff5365');rect(x,trailY-1,6,4,'#ffbc32');rect(x,trailY,6,2,butter);
        }else{
          rect(x,trailY,4,2,'#fff');rect(x,trailY+2,4,1,pink);rect(x,trailY-1,4,1,aqua);
        }
      }
      g.globalAlpha=1;
      for(const p of s.spark){
        g.globalAlpha=Math.min(1,p.life*5);
        if(p.text)banner(p.text,p.x,p.y,1,p.color);
        else dotStar(p.x,p.y,p.r,p.color);
      }
      g.globalAlpha=1;
      if(s.shield){
        oval(birdX,birdY,14,14,'#35f7ed55');ring(birdX,birdY,14,'#125683');
        ring(birdX,birdY,13,aqua);span(birdX-6,birdY-11,5,'#fff');
        dotStar(birdX+10,birdY-9,reduced?2:2+round(sin(6*t)),butter);
      }else if(s.shatter>0&&!reduced){
        g.globalAlpha=s.shatter/.48;
        ring(birdX,birdY,round(14+(.48-s.shatter)*50),aqua);g.globalAlpha=1;
      }
      jetSprite(birdY,t);
      if(ready){
        const d=reduced?0:round(1.5*sin(t*5));
        for(let i=0;i<2;i++){
          const y=90+d+i*5;
          line(g,birdX-6,y,birdX,y-5,2,ink);line(g,birdX,y-5,birdX+6,y,2,ink);
          line(g,birdX-6,y-1,birdX,y-6,1,butter);line(g,birdX,y-6,birdX+6,y-1,1,butter);
        }
        for(let j=0;j<6;j++)rect(91+10*j,111-round(5*sin(pi*j/6)),3,2,butter);
      }else if(s.delay>0)banner('GO!',164,75,2,butter);
      g.restore();
      rect(0,0,W,26,'#171535');span(0,25,W,'#7c82cc');
      rect(0,190,W,22,'#171535');span(0,190,W,'#8a74b4');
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
        case 'go':flap();break;
        case 'pause':pause();break;
        case 'resume':resume();break;
        case 'home':case 'exit':switchTo('home');chirp(393);break;
      }
    }
    for(const btn of all('[data-act]'))btn.addEventListener('click',()=>action(btn.dataset.act));
    screen.addEventListener('pointerdown',e=>{
      if(e.isPrimary&&e.button===0&&(scene==='running'||scene==='ready')){
        e.preventDefault();flap();
      }
    });
    window.addEventListener('keydown',e=>{
      if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing)return;
      const key=e.code;
      if(modal){
        if(key==='Escape'){e.preventDefault();action('close')}
        return;
      }
      if((key==='Escape'||key==='KeyP')&&active()){
        e.preventDefault();
        if(!e.repeat)scene==='paused'?action('resume'):pause();
        return;
      }
      if(key==='Escape'&&scene==='finish'){e.preventDefault();action('home');return}
      if(flyKeys.includes(key)&&(scene==='running'||scene==='ready')){
        e.preventDefault();if(!e.repeat)flap();return;
      }
      if(!['Space','Enter','NumpadEnter'].includes(key)||e.target.closest?.('button'))return;
      e.preventDefault();if(e.repeat)return;
      if(scene==='home'||scene==='finish')action('start');
      else if(scene==='ready')flap();
      else if(scene==='paused')action('resume');
    });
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
        update(Math.min(.08,Math.max(0,dt*.001)));
      }
      if(active())artwork.gameFrame();
      else artwork.titleWorld(reduced?1:now*.001,scene==='finish');
    }
    sync();artwork.titleWorld(1,false);requestAnimationFrame(frame);
  }

  function render(time) {
    if (!artwork) return;
    if (active()) artwork.gameFrame();
    else artwork.titleWorld(reduced?1:time,scene==='finish',game?.won);
  }
  function input(code) {
    if(flyKeys.includes(code))flap();
  }
  function snapshot(detail = true) {
    const state={id:'beat-wing',mode:modal||scene,origin:'top left, right +x, down +y',score:game?.score??0,best:best(),rival:rival()};
    if(!game)return state;
    const s=game;
    return {...state,player:{x:birdX,y:s.y,vy:s.vy},gates:s.gates,shield:s.shield,boost:s.boost,passed:s.passed,notes:s.notes,
      level:levelFor(s.passed)+1,notice:s.notice?s.news:''};
  }
  return {mount,render,snapshot,active,begin,pause,resume,update,input,
    mode:()=>scene,score:()=>game?.score??0,resetClock:()=>{last=performance.now()}};
});
