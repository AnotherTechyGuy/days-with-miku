// Shared by the CRT and the three offline HTML pages. Classic scripts keep file:// playable.
// Game and original pixel artwork by @Zwdmw001.
'use strict';
globalThis.mikuArcade = (() => {
  const games = new Map();
  function define(id, name, help, starter, factory) {
    games.set(id, { id, name, help, starter, factory });
  }

  // Shared pixel masks for the games, controls and upgrade cards.
  const art = {
    clock: ['....wwww....','..ww....ww..','.w...w....w.','.w...w....w.','w....w.....w','w....www...w','w......ww..w','w..........w','.w........w.','.w........w.','..ww....ww..','....wwww....'],
    leek: [
      '..........kk....','.........klmk.kk','.......kkklmkkmk','......klmklmlmmk','......klmmlmmmfk','......kllmmfffk.','......kllmffkk..','.....kwllffk....','....kwwllfk.....','...kwwwhkk......','..kwwwhk........','.kwwwhk.........','.khwhk..........','..khk...........','.k.k............','................'],
    cherry: [
      '..........kk....','........kkllkk..','.......kommmlmk.','......koofkkkk..','.....ko.ok......','....ko..ok......','..kkokk.kokkk...','.kppprkkkorrkk..','kpwwprrkpprrrqk.','kppprrkpwwprrrk.','krrrrqkppprrrqk.','kqrrrqkrrrrrrqk.','.kqqqkkqrrrrqqk.','..kkk..kqqqqqk..','........kkkkk...','................'],
    phones: [
      '.....kkkkkk.....','...kkaaaattkk...','..kattttttttuk..','.katukkkkkkutuk.','.ktuuk....kuutk.','kauk........kutk','ktuk........kutk','ktkkkk....kkkktk','kkaatk....ktaukk','ktwatuk..kutwatk','katutbk..kbtutak','katupbk..kbputak','ktuuubk..kbuuutk','.kutkk....kktuk.','..kk........kk..','................'],
    trophy: [
      '................','...wwwwwwwww....','.yyooyyyyyyoyyy.','.y.ywhyyyyyy..y.','.y.ywhyyyyyy..y.','.y.yhyyyyyyo..y.','..yyoyyyyyyoyy..','....oyyyyyo.....','.....oyyyo......','......ooo.......','.......y........','......oyo.......','.....oyyyo......','....wwwwwww.....','....ooooooo.....','................'],
    sound: [
      '................','................','.............a..','.......w......a.','......ww...a..a.','.....www....a..a','..wwwwww....a..a','..wwwwww....a..a','..wwwwww....a..a','..wwwwww....a..a','.....www...a..a.','......ww......a.','.......w.....a..','................','................','................'],
    mute: ['................','................','................','.......v........','......vv........','.....vvv..pp..pp','..vvvvvv...pppp.','..vvvvvv....pp..','..vvvvvv...pppp.','..vvvvvv..pp..pp','.....vvv........','......vv........','.......v........','................','................','................'],
    help: ['................','................','.....aaaaaa.....','...aaaaaaaaa....','...aaa....aaa...','..........aaa...','.........aaa....','.......aaaa.....','......aaa.......','......aaa.......','................','......www.......','......www.......','......www.......','................','................'],
    pause: ['................','................','...www....www...','...www....www...','...www....www...','...www....www...','...www....www...','...www....www...','...www....www...','...www....www...','...www....www...','...www....www...','...www....www...','................','................','................'],
    close: ['................','................','..ww........ww..','..www......www..','...www....www...','....www..www....','.....wwwwww.....','......wwww......','......wwww......','.....wwwwww.....','....www..www....','...www....www...','..www......www..','..ww........ww..','................','................'],
    note: ['....aaaa','....a..a','....a..a','....a.aa','....a.aa','..aaa...','.aaaa...','.aaa....'],
    shield: [
      '......kkkk......','....kkwaawkk....','..kkwwaaaawwkk..','.kwwattttttawwk.',
      '.kwatttwwtttawk.','.katttwwwwtttak.','.katwwwwwwwwtak.','.katttwwwwtttak.',
      '.katuuawwauutak.','..katuaawautak..','..kaattuuttwak..','...kwaattuawk...',
      '....kwwaawwk....','.....kkaakk.....','.......kk.......','................'],
    boost: [
      '.......kkkkk....','......kwwwyk....','.....kwwyyk.....','....kwwyyok.....',
      '...kwwyyok......','..kwwyyykkkkkk..','.kwyyyyyywwyyk..','.kooyyyyyyyok...',
      '..kkkkoyyyok....','.....koyyok.....','....koyyok......','....kyyok.......',
      '...kyyok........','..kyyok.........','..kok...........','..kk............'],
    speaker: ['.kkkkkkkkkkkkkk.','.kbbbbbbbbbbbbk.','.kdvddddddddvdk.','.kddddkkkkddddk.','.kdddkaattkdddk.','.kddkaaddttkddk.','.kddkaddddtkddk.','.kddkaddddtkddk.','.kddkuuddaakddk.','.kdddkuuaakdddk.','.kddddkkkkddddk.','.kbbbbbbbbbbbbk.','kppppppppppppppk','kwwkwwkkwwkkwwkk','kqqqqqqqqqqqqqqk','.kkkkkkkkkkkkkk.'],
    coin: ['................','.......kkkk.....','......kwyyok....','......kyoyyok...','......kykoyyok..','......kykkoyok..','......kyk.kokk..','......kyk..kk...','...kkkkyk.......','..kwwyyyk.......','.kwyyyyyk.......','.kyyyyyok.......','.koyyyook.......','..koookk........','...kkk..........','................'],
    heart: ['..........','.rrr..rrr.','rpwwrrpprr','rpwpppprrr','rpppprrrrq','.rrrrrrrq.','..rrrrqq..','...rrqq...','....qq....','..........'],
    star: ['................','.......yy.......','.......ww.......','......ywwy......','......ywwy......','..yyyywwwwyyyy..','.ywwwwwwwwwwwwy.','..oywwwwwwwwyo..','...oywwwwwyyo...','....oyyyyyyo....','....yyyyyyyy....','....yyyooyyy....','...oyyo..oyyo...','...yo......oy...','................','................'],
    gem: ['.......aa.......','......awwa......','.....awwwwa.....','....awwaaaaa....','...awawaaatta...','..awaaawaattta..','.awaaaaawaattua.','.aaaaaaattttuua.','..taaaattttuut..','...taattttuut...','....tatttuut....','.....tttuut.....','......tuut......','.......uu.......','................','................'],
    ghost: ['................','.....kkkkkk.....','...kkppppppkk...','..kprwhhrrrrrk..','.kpwhrrrrrrrrrk.','.kphrrkkkkrrrqk.','kprrkkrrrrkkrrqk','krrrkkwrrwkkrrqk','krrrkkwrrwkkrrqk','krrrkkrrrrkkrrqk','krrprrrkkrrrpqqk','kqrrrrkrrkrrrqqk','kqqrrrrrrrrrqqqk','kqqkkqqkkqqkkqqk','.kk..kk..kk..kk.','................'],
    disc: ['......kkkk......','....kkvvvvkk....','...kvwwbbbvvk...','..kvwwbdddbbvk..','.kvwwbdddddbbvk.','.kvwbddkkdddbvk.','kvwbddkppkdddbvk','kvbbdkpwwpkddbvk','kvbbdkpwwpkddbvk','kvvbdhkpprkddbwk','.kbbhddkkdddbwk.','.kvbhddddddbwvk.','..kvbbbdddbwvk..','...kvvbbbbvvk...','....kkvvvvkk....','......kkkk......'],
    magnet: ['................','..aaa.....aaa...','..www.....www...','..bbb.....bbb...','..ppp.....ppp...','..prr.....prr...','..prr.....prr...','..prr.....prr...','..prr.....prr...','..prrr...prrr...','..hprrrrrrrrq...','...hprrrrrrq....','....hprrrqq.....','.....qqqqq......','................','................'],
    duet: ['................','...........yyyy.','.......yyyyyyyy.','....yyyyyy...yy.','....yy.......yy.','....yy.......yy.','....yy.......yy.','....yy.......yy.','....yy.....yyyy.','....yy....ywwyy.','....yy....yyyyy.','..yyyy.....ooo..','.ywwyy..........','.yyyyy..........','..ooo...........','................'],
    speed: ['................','................','..aa.....aa.....','..aaa....aaa....','...aaa....aaa...','....aaa....aaa..','.....aaa....aaa.','......aaa....aaa','......att....att','.....att....att.','....att....att..','...att....att...','..att....att....','..tt.....tt.....','................','................'],
    beam: ['................','................','...........a....','...........aa...','............aa..','..aaaaaaa....aa.','.awwwwwwwwwwwwaa','..aaaaaaa....aa.','............aa..','...........aa...','...........a....','....ttt.........','..aa............','................','................','................'],
  };
  const pigments={k:'#100e30',d:'#29305a',b:'#6366aa',v:'#918edf',w:'#fff7da',y:'#ffdc66',o:'#f19143',l:'#aeff59',m:'#4ada60',f:'#0c9b77',a:'#75ffe1',t:'#28c8b9',u:'#0d788a',r:'#ef365c',p:'#ff8499',q:'#ac2757',h:'#ffd0b0'};
  function sprite(c, rows, palette, x=0, y=0, scale=1) {
    rows.forEach((row, j) => {
      for (let i=0; i<row.length; i++) {
        const color = palette[row[i]];
        if (!color) continue;
        c.fillStyle = color;
        c.fillRect(Math.round(x+i*scale), Math.round(y+j*scale), scale, scale);
      }
    });
  }
  const item = (c,id,x,y,scale=1) => sprite(c,art[id],pigments,x,y,scale);
  function pixels(screen,reduced) {
    const g=screen.getContext('2d',{alpha:false});
    g.imageSmoothingEnabled=false;
    const W=328,H=212, ink='#100e30', aqua='#75ffe1', butter='#fff4cb', pink='#ff76a7',sun='#ffdc66';
    const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
    const round=Math.round, sin=Math.sin, cos=Math.cos, pi=Math.PI;
    function rect(x,y,w,h,color,c=g){c.fillStyle=color;c.fillRect(round(x),round(y),round(w),round(h))}
    function span(x,y,w,color){rect(x,y,w,1,color)}
    function box(x,y,w,h,r,color,c=g){
      rect(x+r,y,w-2*r,h,color,c);rect(x,y+r,w,h-2*r,color,c);
      if(r>=2)rect(x+1,y+1,w-2,h-2,color,c);
    }
    function oval(x,y,a,b,col,c=g){
      for(let j=-b;j<=b;j++){
        const w=Math.floor((a+.35)*Math.sqrt(1-j*j/((b+.3)*(b+.3))));
        rect(x-w,y+j,w*2+1,1,col,c);
      }
    }
    function dotStar(x,y,r,col,c=g){
      rect(x-r,y,2*r+1,1,col,c);rect(x,y-r,1,2*r+1,col,c);
      if(r>2)rect(x-1,y-1,3,3,col,c);
      if(r>4){rect(x-2,y-1,5,3,col,c);rect(x-1,y-2,3,5,col,c)}
    }
    const glyph={
    A:'0e11111f111111',B:'1e11111e11111e',C:'0f10101010100f',D:'1e11111111111e',E:'1f10101e10101f',F:'1f10101e101010',G:'0f10101711110f',H:'1111111f111111',I:'0e04040404040e',J:'0702020212120c',K:'11121418141211',L:'1010101010101f',M:'111b1515111111',N:'11191513111111',O:'0e11111111110e',P:'1e11111e101010',Q:'0e11111115120d',R:'1e11111e141211',S:'0f10100e01011e',T:'1f040404040404',U:'1111111111110e',V:'11111111110a04',W:'1111111515150a',X:'11110a040a1111',Y:'11110a04040404',Z:'1f01020408101f',
    '!':'04040404040004','+':'0004041f040400',0:'0e11131519110e',1:'040c040404040e',2:'0e11010204081f',3:'1e01010e01011e',4:'02060a121f0202',5:'1f101e0101011e',6:'0e10101e11110e',7:'1f010204080808',8:'0e11110e11110e',9:'0e11110f01010e'};
    function txt(str,x,y,s,col,shade=0){
      if(shade)txt(str,x,y+shade,s,ink);
      for(const ch of str){
        const code=glyph[ch];
        if(code)for(let j=0;j<7;j++){
          const line=parseInt(code.slice(j*2,j*2+2),16);
          for(let i=0;i<5;i++)if(line&(16>>i))rect(x+i*s,y+j*s,s,s,col);
        }
        x+=s*6;
      }
    }
    function banner(str,x,y,s,col){
      const left=x-(str.length*6-1)*s/2;
      for(let dx=-2;dx<=2;dx++)for(let dy=-2;dy<=3;dy++)if(Math.abs(dx)+Math.abs(dy)<=4)txt(str,left+dx,y+dy,s,ink);
      txt(str,left,y+1,s,'#724e99');txt(str,left,y,s,col);
    }
    function makeLayer(draw){
      const layer=document.createElement('canvas');layer.width=W;layer.height=H;
      const ctx=layer.getContext('2d');ctx.imageSmoothingEnabled=false;draw(ctx);return layer;
    }
    function seed(n){return ()=>((n=Math.imul(1664525,n)+1013904223>>>0)/4294967296)}
    function line(c,x,y,u,v,w,col){
      const n=Math.ceil(Math.max(Math.abs(x-u),Math.abs(y-v)))||1;
      for(let j=0;j<=n;j++)rect(x+(u-x)*j/n,y+(v-y)*j/n,w,w,col,c);
    }
    function poly(c,pts,col){
      const ys=pts.map(p=>p[1]);
      for(let j=Math.floor(Math.min(...ys));j<=Math.max(...ys);j++){
        const hits=[];
        for(let k=0;k<pts.length;k++){
          const [x1,y1]=pts[k],[x2,y2]=pts[(k+1)%pts.length];
          if((y1<=j&&y2>j)||(y2<=j&&y1>j))hits.push(x1+(x2-x1)*(j-y1)/(y2-y1));
        }
        hits.sort((a,b)=>a-b);
        for(let k=0;k+1<hits.length;k+=2)rect(hits[k],j,Math.max(1,round(hits[k+1])-round(hits[k])),1,col,c);
      }
    }
    function spiral(x,y,t){
      oval(x,y,9,9,ink);oval(x,y,8,8,'#fff4cd');
      for(let i=0;i<115;i++){
        const a=i*.113+t*5,r=i*.06;
        rect(x+r*cos(a)-.5,y+r*sin(a)-.5,2,2,'#322454');
      }
    }
    const hairDeep='#10486a',hairBlue='#127f91',hairMid='#1cbab2',hairLight='#48ebce',glint='#b1ffe2';
    const charcoal='#262241',slate='#514c79',steel='#a5b2d7',white='#f5f6fa',warm='#ffe0c5',rose='#f5a38d',red='#ed3776';
    function shape(pts,col,edge=ink){
      if(edge){
        for(let i=0;i<pts.length;i++){
          const a=pts[i],b=pts[(i+1)%pts.length];
          line(g,a[0]-1,a[1]-1,b[0]-1,b[1]-1,3,edge);
        }
      }
      poly(g,pts,col);
    }
    function locks(t){
      // Each tail trails the hover by a different amount.
      const drift=reduced?0:round(3*sin(3.15*t-.8));
      const curl=reduced?0:round(3*sin(3.15*t-1.5));
      const near=(a,c,border=null)=>shape(a.map(([x,y])=>[x+round(8*clamp((195-x)/44,0,1)),y+round(drift*clamp((209-x)/34,0,1)+curl*clamp((y-75)/24,0,1))]),c,border);
      const far=(a,c,border=null)=>shape(a.map(([x,y])=>[x+round(curl*clamp((y-75)/60,0,1)),y+round(drift*clamp((y-70)/50,0,1))]),c,border);
      far([[276,59],[291,51],[302,53],[311,60],[317,73],[319,94],[316,116],[309,129],[298,138],[282,140],[291,131],[294,116],[289,93]],hairDeep,ink);
      far([[282,57],[297,54],[305,57],[312,67],[316,84],[316,103],[311,118],[302,129],[290,136],[300,113],[293,74]],hairMid);
      far([[293,54],[304,57],[313,69],[316,82],[315,98],[313,85],[308,72],[302,68],[300,62]],hairLight);
      far([[302,73],[309,84],[311,103],[307,119],[301,125],[304,110],[303,90]],hairBlue);
      far([[303,61],[309,66],[312,74],[308,71]],glint);
      near([[222,58],[208,51],[196,52],[187,58],[181,67],[176,82],[170,90],[158,95],[151,94],[158,101],[167,105],[182,104],[191,99],[185,107],[197,102],[206,94],[215,71]],hairDeep,ink);
      near([[216,59],[203,53],[194,55],[185,63],[179,81],[171,92],[157,96],[164,101],[178,101],[193,94],[201,83],[208,68]],hairMid);
      near([[202,54],[193,56],[185,64],[179,82],[174,91],[182,83],[188,70],[193,73],[198,62],[206,58]],hairLight);
      near([[205,61],[202,72],[189,91],[175,100],[185,98],[195,91],[190,98],[203,87],[211,68]],hairBlue);
      near([[189,62],[195,58],[193,64],[187,69]],glint);
      near([[165,96],[172,94],[169,97]],glint);
      // Rectangular magenta hair clips, seen at an angle.
      shape([[207,51],[215,39],[221,42],[211,71],[204,68]],charcoal);
      shape([[207,52],[215,41],[218,43],[209,65],[207,64]],red,null);
      shape([[277,43],[284,38],[297,60],[292,66]],charcoal);
      shape([[281,43],[284,41],[295,60],[293,62]],red,null);
    }
    function plushFace(t,dizzy){
      // Big round face and fringed hairline, with the side part of the plush.
      oval(251,77,44,41,ink);oval(251,77,42,39,hairDeep);
      oval(250,75,41,37,hairBlue);oval(249,70,38,31,hairMid);
      oval(257,88,36,31,ink);oval(257,88,34,29,rose);
      oval(259,88,31,27,warm);
      oval(258,90,29,24,'#ffe8ce');
      for(const x of [244,273]){
        if(dizzy)spiral(x,91,t);
        else if(t%4.8>4.62){
          rect(x-5,91,11,2,ink);span(x-3,90,7,ink);
        }else{
          oval(x,90,5,8,ink);
          oval(x+1,92,4,5,hairDeep);oval(x+1,94,3,3,hairMid);
          rect(x-2,84,4,4,'#fff');rect(x+2,90,2,2,white);span(x,95,3,glint);
          line(g,x-5,84,x+3,82,2,ink);
        }
      }
      oval(234,99,6,3,'#ff99a1');oval(282,99,5,3,'#ff99a1');
      for(const x of [232,235,280,283])line(g,x,98,x-1,100,1,'#ffdbb5');
      if(dizzy){
        for(let i=0;i<14;i++)rect(252+i,104+round(1.4*sin(i)),2,2,'#692641');
      }else{
        shape([[253,102],[265,102],[263,107],[259,109],[255,107]],'#8f3854','#622043');
        oval(259,106,3,1,'#ff8491');
      }
      // Fringe shadow and overlapping locks.
      shape([[218,72],[222,60],[256,54],[284,62],[291,82],[285,90],[281,79],[270,69],[273,81],[260,74],[265,89],[251,80],[245,74],[231,90],[227,105]],'#f4b29e',null);
      shape([[213,79],[217,61],[228,48],[245,42],[269,46],[284,57],[290,70],[289,87],[282,76],[266,66],[269,78],[256,69],[262,86],[250,78],[244,70],[234,81],[226,103],[221,91]],hairBlue);
      shape([[212,77],[215,62],[223,51],[236,43],[253,39],[267,43],[280,50],[288,63],[290,80],[280,69],[262,61],[267,74],[252,63],[256,77],[245,66],[242,61],[235,74],[229,76],[223,93]],hairMid,null);
      shape([[216,62],[222,52],[235,43],[252,39],[266,42],[276,48],[251,44],[240,47],[231,54],[227,53],[222,61]],hairLight,null);
      shape([[224,67],[227,59],[241,53],[232,65],[230,61]],glint,null);
      shape([[244,53],[250,52],[254,56],[246,58]],hairLight,null);
      shape([[263,50],[276,53],[281,61],[272,57],[270,59]],hairLight,null);
      shape([[217,63],[222,61],[217,72],[220,86],[224,93],[221,102],[214,89]],hairDeep,null);
      // Headset with a glowing level meter.
      oval(216,88,11,14,ink);oval(215,87,9,12,slate);
      oval(214,88,8,10,red);oval(214,88,6,9,charcoal);
      rect(210,86,2,5,pink);rect(213,83,2,11,aqua);rect(216,86,2,5,pink);
      line(g,216,98,225,105,2,ink);rect(226,104,6,3,charcoal);
    }

    return {g,rect,span,box,oval,dotStar,sprite,pigments,txt,banner,makeLayer,seed,line,poly,spiral,
      hairDeep,hairBlue,hairMid,hairLight,glint,charcoal,slate,steel,white,warm,rose,red,shape,locks,plushFace};
  }

  function create(id, {root, random = Math.random, bestScore = 0, herScore, volume = () => 1} = {}) {
    const def = games.get(id);
    const screen = root ? root.querySelector('.ll-art') : globalThis.document?.createElement('canvas');
    if (screen) { screen.width = 328; screen.height = 212; }
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion:reduce)').matches ?? false;
    const $ = selector => root?.querySelector(selector);
    const all = selector => root ? Array.from(root.querySelectorAll(selector)) : [];
    const stage = $('.ll-stage');
    const key = id + '.v1', starter = def.starter;
    const bestFive=a=>a.filter(x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000&&x%10===0).sort((a,b)=>b-a).slice(0,5);
    const profile={you:[],her:[],rounds:0,sound:true};
    function restore(v){
      if(!v||v.game!==key)return;
      for(const k of ['you','her'])if(Array.isArray(v[k]))profile[k]=bestFive(v[k]);
      if(Number.isSafeInteger(v.rounds)&&v.rounds>=0)profile.rounds=v.rounds;
      if(typeof v.sound==='boolean')profile.sound=v.sound;
    }
    if(root)try{restore(JSON.parse(localStorage.getItem(key)))}catch{}
    function save(){
      if(!root)return;
      const snap={game:key,...profile};
      try{localStorage.setItem(key,JSON.stringify(snap))}catch{}
    }
    const best=()=>profile.you[0]||0, rival=()=>profile.her[0]??starter;
    const pad=(n,len=4)=>String(n).padStart(len,'0');
    const fields=Object.fromEntries(all('[data-value]').map(el=>[el.dataset.value,all('[data-value="'+el.dataset.value+'"]')]));
    function set(k,v){for(const el of fields[k]??[])if(el.textContent!==String(v))el.textContent=v}
    function announce(v){if(root)$('.ll-live').textContent=v}
    function records(){
      if(!root)return;
      set('best',pad(best()));set('miku',pad(rival()));
      const list=$('tbody');list.replaceChildren();
      for(let i=0;i<5;i++){
        const tr=list.insertRow();
        for(const v of [pad(i+1,2),profile.you[i]??'—',profile.her[i]??(i===0?starter:'—')])tr.insertCell().textContent=v;
      }
      set('draw',profile.rounds?'已模拟 '+profile.rounds+' 局':'Miku 起始分 '+starter);
      const el=$('[data-act="sound"]');
      el.setAttribute('aria-pressed',String(profile.sound));
      el.setAttribute('aria-label',profile.sound?'关闭音效':'打开音效');
      icon(el,profile.sound?'sound':'mute');
    }
    function simulate(){
      const n=profile.rounds,add=(id==='echo-rush'?25:5)*Math.min(n,60);
      const v=Math.round(((id==='echo-rush'?490:80)+add+random()*(id==='echo-rush'?2020:170))/10)*10;
      profile.rounds++;profile.her=bestFive([...profile.her,v]);save();records();
      set('draw','Miku 本局 '+v+' 分');announce('Miku 模拟成绩 '+v+' 分');chime([659,988]);
    }
    let audio,master;
    function wake(){
      if(!profile.sound||!screen)return;
      try{
        if(!audio){
          const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
          audio=new AC();master=audio.createGain();master.gain.value=.42*volume();master.connect(audio.destination);
        }
        if(audio.state==='suspended')audio.resume().catch(()=>{});
      }catch{audio=null;master=null}
    }
    function chirp(hz,d=.08,delay=0,type='square',vol=.11){
      if(!profile.sound||!audio||!master||audio.state!=='running')return;
      master.gain.value=.42*volume();
      const start=audio.currentTime+delay,o=audio.createOscillator(),a=audio.createGain();
      o.type=type;o.frequency.value=hz;
      a.gain.setValueAtTime(0,start);a.gain.linearRampToValueAtTime(vol,start+.005);
      a.gain.exponentialRampToValueAtTime(.0001,start+d);
      o.connect(a);a.connect(master);o.start(start);o.stop(start+d+.01);
    }
    function chime(notes,d=.08){notes.forEach((n,i)=>chirp(n,d*1.55,d*i))}

    if (!root) { profile.you = [bestScore]; profile.her = [herScore ?? starter]; }
    function icon(btn,id) {
      let canvas=btn.querySelector('canvas');
      if(!canvas){canvas=document.createElement('canvas');canvas.height=canvas.width=16;btn.appendChild(canvas)}
      const ctx=canvas.getContext('2d');ctx.clearRect(0,0,16,16);item(ctx,id,0,0);
    }
    function sound() {
      profile.sound = !profile.sound;
      if (master) master.gain.value = profile.sound ? .42 * volume() : 0;
      save(); records(); wake(); chirp(880);
    }
    function record(score) {
      if (!root) return; // The desktop submits completed rounds through /arcade.
      profile.you=bestFive([...profile.you,score]); save(); records();
    }
    const round = def.factory({root,screen,stage,$,all,random,reduced,fields,set,announce,records,record,best,rival,pad,
      wake,chirp,chime,sound,simulate,pixels,art,item});
    if (root) {
      all('canvas[data-item]').forEach(el=>item(el.getContext('2d'),el.dataset.item,0,0));
      all('.ll-bar button,.ll-close').forEach(el=>icon(el,el.dataset.act==='rank'?'trophy':el.dataset.act));
      records();
      round.mount();
    }
    // The CRT owns the clock and keys. Never bind window listeners or start another
    // animation loop for an embedded round.
    let time = 0;
    function update(dt, {pressed, down}) {
      time += dt;
      for (const code of pressed) {
        const mode = round.mode();
        if (mode === 'home') {
          if (['Enter','NumpadEnter','Space'].includes(code)) { wake(); round.begin(); }
        } else if (code === 'KeyP' || (id === 'leek-loop' && code === 'Space')) {
          if (mode === 'paused') round.resume(); else round.pause();
        } else if (mode !== 'paused') round.input(code);
      }
      round.held?.(down);
      if (round.active() && round.mode() !== 'paused') round.update(dt);
    }
    return { screen, item, update, render: () => round.render(time), snapshot: round.snapshot,
      mode: round.mode, done: () => round.mode() === 'finish', score: round.score,
      dispose() { if (audio) void audio.close(); },
      advanceTime(ms) {
        for (let left=ms; left>0; left-=1000/60) {
          const dt = Math.min(left/1000, 1/60);
          time += dt;
          if (round.active() && round.mode() !== 'paused') round.update(dt);
        }
        round.resetClock();
        round.render(time);
      },
    };
  }
  function standalone(id) {
    const root = document.getElementById(id);
    const round = create(id, {root});
    window.render_game_to_text = () => JSON.stringify(round.snapshot());
    window.advanceTime = ms => round.advanceTime(ms);
  }
  return { define, games, create, standalone };
})();
