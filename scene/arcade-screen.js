import * as T from 'three';

export async function createArcadeScreen(geometry, surface, assets, textures) {
  const video = document.createElement('video');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = 'auto';
  const firstFrame = new Promise((resolve, reject) => {
    video.addEventListener('loadeddata', resolve, {once:true});
    video.addEventListener('error', () => reject(new Error(surface.video + ' 载入失败')), {once:true});
  });
  video.src = assets + surface.video;
  const [glass] = await Promise.all([textures.loadAsync(assets + surface.glass), firstFrame]);
  const movie = new T.VideoTexture(video);
  movie.colorSpace = glass.colorSpace = T.SRGBColorSpace;
  movie.needsUpdate = true;
  const material = new T.ShaderMaterial({
    side:T.DoubleSide,
    uniforms:{movie:{value:movie}, glass:{value:glass}, intensity:{value:surface.intensity}},
    vertexShader:`varying vec2 screenUv;
      void main() {
        screenUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader:`varying vec2 screenUv;
      uniform sampler2D movie, glass;
      uniform float intensity;
      void main() {
        // Three uploads video as RGBA8; the PNG sampler already returns linear color.
        vec3 game = sRGBTransferEOTF(texture2D(movie, screenUv)).rgb;
        vec4 ink = texture2D(glass, screenUv);
        gl_FragColor = vec4(mix(game, ink.rgb, ink.a) * intensity, 1.);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'NIGHT CIRCUIT CRT';
  let wantsPlayback = false;
  function resume() {
    document.removeEventListener('pointerdown', resume);
    if (wantsPlayback) video.play().catch(error => {
      if (error.name === 'NotAllowedError' && wantsPlayback) {
        document.addEventListener('pointerdown', resume, {once:true});
      } else if (error.name !== 'AbortError' && error.name !== 'NotAllowedError') {
        console.error(error);
      }
    });
  }
  function setPlaying(playing) {
    wantsPlayback = playing;
    if (playing) resume();
    else {
      document.removeEventListener('pointerdown', resume);
      video.pause();
    }
  }
  return {mesh, setPlaying};
}
