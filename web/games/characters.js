// Pixel animation for the three arcade games. See THIRD_PARTY_NOTICES.md.
// The game passes a clock and pose inputs. No simulation, listeners or timers here.
'use strict';
globalThis.mikuArcade.characters = function characters(target, reduced, scale) {
  const colors = {
    k:'#161831',d:'#334050',n:'#4f6a7d',v:'#7e9bab',s:'#cfd8df',w:'#ffffff',
    b:'#3e808c',t:'#72c8df',i:'#d4f9ff',f:'#ffeee0',h:'#fed8c5',p:'#e6837e',
    l:'#3fb231',r:'#c94143',y:'#ffe78a',o:'#ff955b',m:'#ff81a1',a:'#c5f374',
  };
  const {cos,sin,round,abs,hypot,ceil} = Math;
  const tau=2*Math.PI;
  const width=88, height=80, center=44;
  const frames=new Map();
  let c;
  function box(x,y,w,h,color) {
    c.fillStyle=colors[color];
    c.fillRect(round(x),round(y),w,h);
  }
  function dots(x,y,rows) {
    rows.forEach((row,j)=>{
      for(let i=0;i<row.length;i++)if(row[i]!=='.')box(x+i,y+j,1,1,row[i]);
    });
  }
  function line(x,y,u,v,color) {
    const n=ceil(Math.max(abs(u-x),abs(v-y)))||1;
    for(let i=0;i<=n;i++)box(x+(u-x)*i/n,y+(v-y)*i/n,1,1,color);
  }
  // Scanline fills keep diagonal edges on the same grid as the facial pixels.
  function poly(color,points,edge='k') {
    const ys=points.map(p=>p[1]);
    for(let y=ceil(Math.min(...ys));y<=Math.max(...ys);y++){
      const xs=[];
      for(let i=0;i<points.length;i++){
        const [x1,y1]=points[i], [x2,y2]=points[(i+1)%points.length];
        if((y1<=y&&y2>y)||(y2<=y&&y1>y))xs.push(x1+(x2-x1)*(y-y1)/(y2-y1));
      }
      xs.sort((a,b)=>a-b);
      for(let i=0;i+1<xs.length;i+=2){
        const x=round(xs[i]);
        box(x,y,round(xs[i+1])-x+1,1,color);
      }
    }
    if(edge)points.forEach(([x,y],i)=>line(x,y,...points[(i+1)%points.length],edge));
  }
  function band(x,y,u,v,w,end,color,edge='k'){
    const length=hypot(u-x,v-y)||1,dx=(v-y)/length,dy=(x-u)/length;
    poly(color,[[x-dx*w,y-dy*w],[x+dx*w,y+dy*w],[u+dx*end,v+dy*end],[u-dx*end,v-dy*end]],edge);
  }
  function star(x,y,col='y',size=2){
    box(x-size,y,2*size+1,1,col);box(x,y-size,1,2*size+1,col);
  }
  function local(x,y,fn) {
    c.save();c.translate(round(x),round(y));fn();c.restore();
  }
  // Each pigtail follows a cubic spine. The end lags the root. Cross sections
  // taper and turn with the tangent, including the narrow reflected light.
  function lock(start,a,b,end,radius,side) {
    const rim=[],inside=[],shade=[],shine=[];
    for(let j=0;j<=18;j++){
      const t=j/18,s=1-t;
      const sample=i=>s*s*s*start[i]+3*s*s*t*a[i]+3*s*t*t*b[i]+t*t*t*end[i];
      const tangent=i=>s*s*(a[i]-start[i])+2*s*t*(b[i]-a[i])+t*t*(end[i]-b[i]);
      const x=sample(0),y=sample(1),dx=tangent(0),dy=tangent(1),len=hypot(dx,dy)||1;
      const r=radius*(.68+.34*sin(t*3.5))*Math.min(1,(1-t)*5);
      const cross=m=>[x+side*dy/len*r*m,y-side*dx/len*r*m];
      rim.push(cross(1));inside.push(cross(-1));shade.push(cross(-.63));
      if(j>1&&j<9)shine.push(cross(.76));
    }
    poly('t',rim.concat([...inside].reverse()));
    poly('b',inside.slice(1,18).concat(shade.slice(1,18).reverse()),null);
    for(let j=1;j<shine.length;j++)line(...shine[j-1],...shine[j],'i');
    for(let j=1;j<inside.length;j++)line(...inside[j-1],...inside[j],'k');
    line(...rim[12],...shade[13],'i');
    line(...rim[13],...shade[13],'i');
  }

  // Palette indices follow the supplied 64 px reference. Preserve the front
  // silhouette and eye clusters. The other two views have their own bangs,
  // facial proportions and headset rather than scaling the front view.
  const front = [
    '......kk....................kk......',
    '.....kkrkk....kkkkkkkk....kkrkk.....',
    '....kkrkkk.kkkttttttttkkkkkkkrkk....',
    '...kkkrkkkkttttttttttttttkkkkrkkk...',
    '...kkrkkkitttbttttttttttttikkkrkk...',
    '..kkrkkkitttbttttttttttttttikkkrkk..',
    '.kkrkkkittttbtttttttttttttttikkrkkk.',
    '.kkrkkitttttbtttttttttttttttiikkrkk.',
    'kkrkkiittttbttttttttiittiiiiiiikrkkk',
    'krkkkiiiiitbttttttttttttttttttikkrkk',
    'krkkiitttttbtttttttttttttttttttikrkk',
    '.kkkittttttbttttttttbtttttttttttkkr.',
    '.kkitttttttbttttttttbttttttttttttkk.',
    '..kitttttttbttttttttbbtttttttttttkk.',
    '..kittttttbhtttttttthbbttttttttttkk.',
    '.kktttttttbhtttttttthhhbttttttttttk.',
    '.kkttttttbhfhtttttttffhhbtttttttttk.',
    '.kttttttbhffftttttttffffhbttttttttk.',
    '.ktttttbkkkkffttttttffkkkkkbtttttttk',
    'kkttttbkkkbbkfftttttfkkbbkkkbttttttk',
    'kktttbbkkbdddkffttttkbddddkkbbtttttk',
    'kkttbbbksddsdffffffffddsddskbbbttttk',
    'kktkbtbkwddwdffffffffddwddwkbtbbbttk',
    '.kkkttbpwttttfffffffftttttwpbtttkkkk',
    '.kkkttbphhttffffffffffttthhpbtttk...',
    '..kkttbphhhhfffffffffffhhhhbtttkk...',
    '..kktttbhhhfffffffffffffhhhbtttkk...',
    '....kttbpffffffpffpfffffffpbttk.....',
    '....kttbkpffffffppfffffffkktttk.....',
    '.....kttkkkpfffffffffffkk.kttk......',
    '......kkk..kkkffffffpkk...kkk.......',
    '..............kkpppnk...............',
  ];
  const threeQuarter = [
    '......kk...............kk...........',
    '.....krkk....kkkkkkkk.kkrkk.........',
    '....krkkk.kkkttttttttkkkkrkk........',
    '....krkkkkittttttttttttkkkrkk.......',
    '...krkkkiittttttttttttttkkkrkk......',
    '..krkkkitttttttttttttttttkkkrkk.....',
    '..krkkitttbtttttttttttttttkkrkk.....',
    '.krkkitttbtttttttttttttttttkkrkk....',
    '.kkkittttbtttttttiittiiitttkkrkk....',
    '..kitiiiibtttttttttttttiittkkkrkk...',
    '..kittttbtttttttbttttttttttikkkrk...',
    '.kitttttbtttttttbtttttttttttikrkk...',
    '.kitttttbtttttttbbtttttttttttkkkbk..',
    '.ktttttbhttttttthbbtttttttttttkkbk..',
    '.ktttttbhttttttthhbbtttttttttttbbk..',
    '.kttttbhhtttttttfhhbbtttttttttttbk..',
    '.ktttbhffhttttttfffhhbttttttttttbk..',
    '.kttbhffftttttttffffffbtttttttttbk..',
    'kttbkkkffftttttffkkkkkkbttttttttbk..',
    'kttkkbbkfftttttfkkkbbkkkbtttttttbk..',
    'ktbkdbdkffftttfkbbddddkkbbttttttbk..',
    'ktbkdsdffffffffdddsddskbbttkkkttdk..',
    'ktbfddwffffffffdddwddwkbttkdrkkbdk..',
    'kkpftttffffffffttttttwfbttkrknkddk..',
    '.ktphhffffffffffttthhfpbttkrknkdk...',
    '.kthhhfffffffffffhhhhfbtttknnkkdk...',
    '.kkphfffffffffffffhhfpbtttkktkkk....',
    '..kkfffpffpffffffffpkbtttbkttbk.....',
    '....kkffppfffffffkkk.ktbbkttbk......',
    '......kkffffffkkk...ktbbk.kkk.......',
    '........kkkkkk.....kkkkk............',
    '............k.......................',
  ];
  const profile = [
    '............kkkkkkkkk..............',
    '.........kkktttttttttkkk...........',
    '.......kkittttttttttttttkk.........',
    '.....kkittttttttttttttttttkk.......',
    '....kittkkttttttttttttttttttk......',
    '...kittkrkttttttttbttttttttttk.....',
    '..kittkkrrktttttttbtttttttttttk....',
    '.kittkkkkrkttttttttbtttttttitttk...',
    '.kttkkttkrkttiittttbtiiittiiitttk..',
    '.kttktttkrktttttttttbttttttttittk..',
    'kttkkttkrkktttttttttbttttttttttttk.',
    'kttktttkrkttttttttttbttttttttttttk.',
    'ktkkttkrkkttttttttttbbtttttbtttttbk',
    'ktktttkrktbttttttttttbtttttbbttttbk',
    'kkktttkkktbttttttttttbhttttfbbtttbk',
    'kkbtttttttbbtttttttttbhhtttffhbttbk',
    '.kbtttttttbbtttttttttbhfhttffhhbtbk',
    '.kbbtttttbkkbttttttttbhffhtfffhkbtk',
    '.kbttttbkkddkbtttttttbfffkkkkffkktk',
    '..kbtttkdvnnnktttttttbffkkbbkkfk.kk',
    '..kbttkdnkttnktttttttbffkddddkfk...',
    '..kbbtkdnkrtnkttttttbfffdddsdffk...',
    '...kbbkdnkrtnkttttttbfffddwddfffk..',
    '...kdbkdnkttnktttttbpffftttttffk...',
    '....kdkkdvnnkttttttbphhhffttfffk...',
    '.....kkbkddktttttttbphhhffffffk....',
    '.......kbkkbttttttbffhhhffpfppk....',
    '........kkbttttttbfffffffffpfk.....',
    '..........ktttttbkkhfffffffffk.....',
    '.........ktttbbk...kkhhffffkk......',
    '.........kbbkk.......kkkkkk........',
    '.........kk........................',
  ];

  const back = [
    ...front.slice(0,8),
    'kkrkkiittttttttttttttttttttttiikrkkk',
    'krkkkiiiiittitttttttitttiiiiiiikkrkk',
    'krkkiittttttttttttttttttttttttikrkk',
    '.kkkitttttttttttttttttttttttttttkkr.',
    '.kkitttttttttttttttttttttttttttttkk.',
    '..kitttttttttttttttttttttttttttttkk.',
    '..kitttttttttttttttttttttttttttttbk.',
    '..kttttttttttttttttttttttttttttttbk.',
    '..kttttttttttttttttttttttttttttttbk.',
    '..ktttttttttttttttttttttttttttttbbk.',
    '..kbttttttttttttttttttttttttttttbbk.',
    '..kbtttttttttttttttttttttttttttbbbk.',
    '..kbtttttttttttttttttttttttttttbbk..',
    '..kbbtttttttttttttttttttttttttbbbk..',
    '...kbbtttttttttttttttttttttttbbbbk..',
    '...ktbbttttttttttttttttttttbbbbtbk..',
    '...kttbbttttttttttttttttttbbbbttk...',
    '...kttbbbbttttttttttttttbbbbbtttk...',
    '....kttkbbbbttttttttttbbbbbktttbk...',
    '....kttbkkbbbbbbbbbbbbbbbkkbttbk....',
    '.....kttk.kkbbbbbbbbbbbkk.ktttk.....',
    '......ktk...kkkbbbbbkkk....ktk......',
    '.......kk......kkkkk.......kk.......',
  ];

  function eyes(x,y,side) {
    const left=['bffffff','kffffff','kffffff','kffffff','kfkkkkf','phfffff','phhffff'];
    const right=['fffffffb','fffffffk','fffffffk','fffffffk','fkkkkkfk','ffffffhp','fffffhhp'];
    if(side!=='right')dots(x+7,y+18,left);
    if(side!=='left')dots(x+20,y+18,right);
  }
  function face(x,y,view,blink,mouth) {
    local(x-18,y,()=>{
      dots(0,0,view);
      if(view===back)return;
      if(view===front){
        if(blink)eyes(0,0,blink);
        if(mouth)dots(15,27,['pppp','prrp','.pp.']);
      }else if(view===profile){
        if(blink)dots(24,18,['ffffff','ffffff','ffffff','ffffkf','kkkkff','ffffff','ffffff']);
      }else{
        if(blink){
          dots(3,18,['bhffh','bhfff','bffff','ffkkf','kkffk','fffff']);
          dots(15,18,['ffhhhhff','fffffffh','ffkkkfff','fkkkkkff','kkfffkkh','ffffffhf']);
        }
        if(mouth)dots(7,26,['ppppp','prrrp','.pmp.','..p..']);
      }
    });
  }
  function palm(x,y) {
    dots(round(x)-2,round(y)-2,['.kkk.','kfffk','kfffk','khfhk','.kkk.']);
  }
  function arm(x,y,elbowX,elbowY,endX,endY){
    band(x,y,elbowX,elbowY,2.4,2.1,'f');
    const u=elbowX*.7+x*.3,v=elbowY*.7+y*.3;
    band(u,v,endX,endY,2.6,4.2,'n');
    band(u,v,u*.86+endX*.14,v*.86+endY*.14,2,2,'t',null);
    line(u,v,endX,endY,'v');
    band(endX*.86+u*.14,endY*.86+v*.14,endX,endY,3,3,'t',null);
    palm(endX,endY);
  }
  function leg(x,y,kx,ky,ax,ay,toe){
    band(x,y,kx,ky,2.5,2.2,'f');
    const u=.69*kx+.31*x,v=.69*ky+.31*y;
    band(u,v,ax,ay,2.5,2.4,'d');
    line(u-1,v,ax-1,ay,'n');
    band(u,v,u*.82+ax*.18,v*.82+ay*.18,1.8,1.8,'t',null);
    const heel=round(ax),sole=round(ay);
    poly('d',[[heel-2,sole-2],[heel+2,sole-2],[heel+2+toe,sole],[heel+2+toe,sole+2],[heel-2+toe,sole+2],[heel-2,sole+1]]);
    line(heel-1+toe,sole+1,heel+1+toe,sole+1,'t');
  }
  function dress(x,y,lean,fan,tie){
    const waist=x+lean;
    poly('w',[[x-5,y],[x-2,y-2],[x+3,y-2],[x+6,y],[waist+4,y+11],[waist+6,y+15],
      [waist,y+18],[waist-6,y+15],[waist-4,y+10]]);
    poly('s',[[x+4,y+1],[x+5,y+1],[waist+3,y+11],[waist+5,y+14],[waist,y+15]],null);
    poly('n',[[waist-5,y+11],[waist+5,y+11],[waist+11+fan,y+18],
      [waist+5+fan,y+20],[waist-3+fan,y+21],[waist-11+fan,y+19]]);
    for(const p of [-4,-1,2,4])line(waist+p,y+13,waist+2*p+fan,y+18,'d');
    line(waist-9+fan,y+18,waist-2+fan,y+20,'t');
    line(waist-2+fan,y+20,waist+9+fan,y+18,'t');
    poly('s',[[x-4,y-1],[x,y+2],[x-3,y+4]],'n');
    poly('s',[[x+5,y-1],[x,y+2],[x+3,y+4]],'n');
    poly('t',[[x-2,y+1],[x+2,y+1],[x+1,y+4],[waist+tie+2,y+11],[waist+tie,y+14],
      [waist+tie-2,y+11],[x-1,y+4]],'b');
    line(x-1,y+2,x+1,y+2,'i');
  }
  function leek(x,y,angle){
    const dx=cos(angle),dy=sin(angle);
    const point=(u,v)=>[x+dx*u-dy*v,y+dy*u+dx*v];
    band(...point(-6,0),...point(16,0),1.3,2,'w');
    line(...point(-5,1),...point(14,1),'s');
    poly('l',[[12,-2],[25,-4],[29,-2],[23,0],[32,2],[30,4],[20,3],[23,6],[19,6],[13,3]].map(p=>point(...p)));
    line(...point(14,0),...point(27,2),'a');
    line(...point(13,-1),...point(23,-2),'a');
    palm(x,y);
  }
  // Feet land on alternating eighth notes. The elbow leads the hand; the
  // scallion tip and the two locks follow through after each change of side.
  function dance(phase,loss,cheer) {
    const sway=sin(phase),reach=sin(phase*2-.6),wave=cos(phase*2);
    const x=44+round(2*sway),y=8+round(1.5*wave)+(loss?3:0);
    const hip=44-round(sway);
    const lag=round(4*sin(phase-.8));
    lock([x-12,y+8],[x-31,y-4],[10+lag,49],[18+lag,65-round(4*wave)],6.4,-1);
    lock([x+12,y+7],[x+31,y-3],[78+lag,55],[66+lag,68+round(4*wave)],6.6,1);
    for(const side of [-1,1]){
      const kick=loss?0:Math.max(0,side*sway);
      leg(hip+side*5,y+49,hip+side*7,64-kick*2,hip+side*(8+5*kick),73-6*kick,side*2);
    }
    dress(x,y+32,hip-x,round(2*sway),round(-2-2*reach));
    arm(x+5,y+34,x+10,y+40,x+16+2*reach,y+37+wave*4);
    face(x,y,front,loss?'both':phase>3.8&&phase<4.7?'right':phase>5.8?'both':null,cheer||reach>.1);
    const gripX=x-21-round(2*cos(phase)),gripY=y+36+round(5*reach);
    arm(x-5,y+34,x-10,y+41,gripX,gripY);
    leek(gripX,gripY,loss?-2.85:-2.04-.44*sin(phase*2-1.15));
    if(!loss&&wave<-.45)star(10,21+round(2*sway),'y',2);
  }

  // A side view: the elbow, feet and exhaust respond to the climb or dive.
  function flight(phase,loss,thrust,tilt){
    const beat=sin(phase),wind=sin(phase-.8),pulse=sin(phase*3);
    const y=10+round(3*beat+tilt*2),x=57+round(wind*1.5);
    const hip=x-20,h=y+41-tilt*3;
    lock([x-8,y+9],[x-21,y-5],[x-34,y+21+10*wind],[x-52,y+3+7*wind],5.5,-1);
    lock([x-12,y+10],[x-31,y+9],[x-31,45+12*wind],[x-52,34+6*pulse],6.6,-1);
    leg(hip-3,h+5,hip-9,h+10,hip-18,h+8+4*wind,-2);
    leg(hip+4,h+7,hip+6,h+15,hip-2-4*beat,h+21-tilt,2);
    const tankX=x-32,tankY=y+27;
    // Back plate, shoulder strap and belt stay attached through the dive.
    band(tankX+5,tankY+8,x-6,y+31,4,2,'n');
    band(tankX+4,tankY+11,hip,h+2,3,3,'d');
    line(tankX+8,tankY+5,x-8,y+30,'v');
    // Twin bell nozzles set behind the near arm.
    for(let i=0;i<2;i++){
      const u=tankX-6+i*5,v=tankY+10+i*3;
      if(!loss){
        const size=10+i*2+round(pulse*2+thrust*5);
        poly('o',[[u-2,v-2],[u-size*.7,v+2],[u-size*.55,v+2],[u-size,v+size*.52],[u-4,v+5],[u+1,v+3]],'r');
        line(u,v,u-size*.7,v+size*.35,'y');
        line(u,v+1,u-size*.5,v+1+size*.24,'w');
      }
      band(u+2,v-3,u-1,v+1,3.5,4,'d');
      band(u+1,v-2,u,v-1,3,3,'t',null);
    }
    local(tankX,tankY,()=>{
      poly('n',[[-8,6],[-1,-3],[7,-3],[12,4],[8,13],[0,16],[-6,12]]);
      poly('s',[[-7,6],[0,-2],[6,-2],[9,2],[3,8],[-2,12]],null);
      line(-5,5,0,0,'w');line(-2,7,4,1,'w');
      band(0,11,6,5,2,2,'d');line(1,10,5,6,'t');
    });
    arm(x+2,y+31,x+10,y+35, x+20,y+30+tilt*4+round(beat));
    // Wind lifts the skirt, collar and narrow tie toward the exhaust.
    poly('w',[[x-6,y+27],[x+5,y+31],[x+1,y+39],[hip+6,h+3],[hip-3,h],[x-11,y+30]]);
    poly('s',[[x-8,y+30],[x-3,y+35],[hip+2,h+1],[hip-2,h]],null);
    poly('n',[[hip-2,h-4],[hip+7,h+2],[hip+9,h+11],[hip-3,h+10],[hip-11,h+4]]);
    line(hip-9,h+4,hip-2,h+9,'t');line(hip-2,h+10,hip+7,h+10,'t');
    for(let j=0;j<3;j++)line(hip+2+j*2,h+j,hip-6+j*5,h+6+j*2,'d');
    poly('t',[[x+1,y+30],[x+5,y+33],[x+2,y+39],[x-9,y+46+beat*3],[x-13,y+45+beat*3],[x-1,y+37]],'b');
    band(x-12,y+28,x-7,y+34,2,2,'n');
    line(x-11,y+28,x-7,y+33,'v');
    arm(x-7,y+31,x-9,y+38,hip-1,h+4-round(2*beat));
    face(x,y,profile,loss||phase>5.86,false);
    if(loss)star(x+6,y-2,'y',3);
  }

  function sing(phase,loss,encore){
    const rock=sin(phase),beat=cos(2*phase),raise=sin(phase-.5);
    const hip=43-round(rock*3);
    const x=45+round(rock*3),y=10+round(2*beat)+(loss?2:0);
    const left=round(5*cos(phase-.5));
    lock([x-12,y+8],[13,y-2],[22+left,y+47],[8+left,y+45+3*beat],5.6,-1);
    lock([x+10,y+9],[x+31,y-8],[70+left,y+47],[82+left*.45,y+40+4*beat],6.7,1);
    leg(hip-4,y+49,hip-7,66,hip-8,74,-2);
    const kick=Math.max(0,raise);
    leg(hip+5,y+49,hip+9,66,hip+10+8*kick,74-12*kick,1);
    dress(x-1,y+32,hip-x+1,round(3*rock),round(-2*rock));
    const high=(encore?1:raise)*.5+.5;
    const handX=round(x+20+3*high),handY=round(y+42-21*high);
    arm(x+5,y+34,x+15,y+39-7*high,handX,handY);
    const endX=handX+round(6*cos(phase*2)),endY=handY-17;
    band(handX,handY,endX,endY,1.7,1.7,'t');
    line(handX,handY,endX,endY,'i');
    star(endX,endY,'y',2+round(high));
    palm(handX,handY);
    face(x,y,threeQuarter,loss||phase>1.35&&phase<2.08, !loss&&(beat<.45||encore));
    star(x+7,y+9,'y',3);
    const micX=x-18+round(2*rock),micY=y+29+round(2*beat);
    arm(x-6,y+34,x-13,y+41,micX+5,micY+8);
    band(micX+8,micY+12,micX,micY,1.5,2.4,'d');
    local(micX,micY,()=>dots(-4,-4,[
      '..kkkkk..','.kvswsvk.','kvswsvnvk','kswsvnvnk','kvsvnvndk',
      'knvnvndnk','.knvnddk.','..kkttk..','....kk...',
    ]));
    palm(micX+5,micY+8);
  }

  function running(phase,moving,hurt,dir){
    const stride=moving?sin(phase):0;
    const x=44,y=9-round(moving?abs(stride)*3:sin(phase));
    const sway=round(3*cos(phase));
    const drift=moving&&dir===0?9:0;
    lock([x-12,y+9],[18,y-1],[21+drift,y+44],[14+drift+sway,y+48],5,-1);
    lock([x+10,y+8],[x+25,y-5],[64+drift,y+41],[67+drift+sway,y+49-drift],6,1);
    for(const side of [-1,1]){
      const kick=stride*side;
      const knee=dir===0?kick*6:0;
      leg(x+side*5,y+49,x+side*4+knee,65,x+side*5+1.6*knee,71-Math.max(0,kick*6),-1);
    }
    dress(x,y+31,1,round(stride*2),sway);
    if(dir===3){
      poly('s',[[x-5,y+31],[x+5,y+31],[x+5,y+43],[x-3,y+43]]);
      line(x,y+35,x+1,y+41,'v');
    }
    arm(x+5,y+34,x+10,y+41,x+13-stride*6,y+44-stride*3);
    const hand=x-11+stride*4;
    arm(x-5,y+34,x-10,y+42,hand,y+39);
    const view=dir===3?back:dir===0?threeQuarter:front;
    face(x,y,view,hurt?'both':null,false);
    if(dir!==3){
      band(hand,y+39,hand-4,y+32,1,1.6,'d');
      local(hand-4,y+32,()=>dots(-3,-3,['..kkk..','.kvsvk.','kswsvnk','kvsvndk','.ktttk.']));
    }
  }
  function snake(phase,dir,bite){
    const side=dir%2===0;
    const y=dir===3?21:23,shift=round(sin(phase)*1.5);
    const x=44;
    lock([x-13,y+8],[x-23,y-1],[x-22,y+28],[x-18+shift,y+35],4,-1);
    lock([x+12,y+8],[x+22,y-1],[x+22,y+29],[x+17-shift,y+35],4,1);
    dots(x-5,y+30,['.kkkpppkkk.','kwwkttkwwwk','.kkbttbkkk.','...kttk....','....kk.....']);
    face(x,y,side?threeQuarter:front,bite?'both':null,bite);
    if(dir===3)star(x,y-2,'y',2);
  }
  // One 6 by 4 sheet per action. Populate only the requested frames; the
  // animation clock never advances the simulation or consumes its random input.
  function draw(kind,t,x,y,{small=false,mirror=false,loss=false,win=false,
    thrust=false,tilt=0,dir=0,moving=false}={}) {
    const frame=reduced?3:Math.floor(t*(moving?18:12))%24;
    const key=[kind,loss,win,thrust,tilt,dir,moving].join('/');
    const sx=frame%6*width,sy=Math.floor(frame/6)*height;
    let sheet=frames.get(key);
    if(!sheet){
      const canvas=document.createElement('canvas');
      canvas.width=width*6;canvas.height=height*4;
      sheet={canvas,ready:new Set()};
      frames.set(key,sheet);
    }
    if(!sheet.ready.has(frame)){
      c=sheet.canvas.getContext('2d');
      c.save();c.translate(sx,sy);
      c.beginPath();c.rect(0,0,width,height);c.clip();
      const phase=frame*tau/24;
      if(kind==='dance')dance(phase,loss,win);
      if(kind==='flight')flight(phase,loss,Number(thrust),tilt);
      if(kind==='sing')sing(phase,loss,win);
      if(kind==='running')running(phase,moving,loss,dir);
      if(kind==='snake')snake(phase,dir,loss);
      c.restore();
      sheet.ready.add(frame);
    }
    target.save();
    target.translate(round(x*scale)/scale,round(y*scale)/scale);
    const zoom=small?1/scale:2;
    target.scale(mirror?-zoom:zoom,zoom);
    target.drawImage(sheet.canvas,sx,sy,width,height,-center,-height/2,width,height);
    target.restore();
  }
  return draw;
};
