import * as T from 'three';

const routeNames = {phone:'phone-camera-in', crt:'camera-crt', board:'camera-achievements'};
const poseA = new T.Quaternion(), poseB = new T.Quaternion();
export function pose(rows, frame, object) {
  const f = T.MathUtils.clamp(frame-1, 0, rows.length-1);
  const a = rows[Math.floor(f)], b = rows[Math.ceil(f)], w = f%1;
  object.position.set(a[0]+(b[0]-a[0])*w, a[1]+(b[1]-a[1])*w, a[2]+(b[2]-a[2])*w);
  object.quaternion.copy(poseA.fromArray(a,3)).slerp(poseB.fromArray(b,3),w);
}

export function cameraPlayer(camera, routes, light) {
  let target='main', route=null, frame=1, dest='main';
  let next=null;
  function update(frames) {
    if(next && !inTransit()){target=next;next=null;}
    if (!route && target!=='main') {dest=target; route=routeNames[target]; frame=1;}
    if (!route) return;
    const end=routes[route].poses.length;
    let dir=route==='phone-camera-out' ? (target==='phone'?-1:1) : (dest===target?1:-1);
    if (route==='phone-camera-in' && dir<0 && frame>=end) {
      route='phone-camera-out'; frame=1; dest='main'; dir=1;
    }
    const max=routes[route].poses.length;
    frame=T.MathUtils.clamp(frame+dir*frames,1,max);
    pose(routes[route].poses,frame,camera);
    camera.updateMatrixWorld();
    const lum=routes[route].light;
    light.value=lum.length ? T.MathUtils.lerp(lum[Math.floor(frame)-1],lum[Math.ceil(frame)-1],frame%1) : 0;
    if ((dir<0 && frame===1 && route!=='phone-camera-out') || (route==='phone-camera-out' && dir>0 && frame===max)) {
      route=null; dest='main';
    } else if (route==='phone-camera-out' && dir<0 && frame===1) {
      route='phone-camera-in'; frame=routes[route].poses.length; dest='phone';
    }
  }
  const inTransit=()=>route ? dest!==target || frame<routes[route].poses.length : target!=='main';
  function replay(key) {
    if(key==='phone-camera-out'){
      target='phone';next='main';
    }else{
      const close=Object.keys(routeNames).find(id=>routeNames[id]===key);
      if(route===key){target='main';next=close;}
      else{target=close;next=null;}
    }
  }
  return {set(which){target=which;next=null;}, replay,update,moving:()=>!!next||inTransit(),
    state:()=>({target,route,frame:Math.round(frame)})};
}

