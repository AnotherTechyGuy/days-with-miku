import * as T from 'three';

// Reuse Three's skinning, morph and shadow chunks for the PMX material pass.
const vertex = T.ShaderLib.shadow.vertexShader
  .replace('void main()', 'varying vec2 authorUv; varying vec3 worldN; varying vec3 worldP; void main()')
  .replace('#include <project_vertex>', `authorUv = uv;
    worldP = (modelMatrix * vec4(transformed, 1.)).xyz;
    worldN = inverseTransformDirection(normalize(transformedNormal), viewMatrix);
    #include <project_vertex>`);
const shadowHeader = T.ShaderLib.shadow.fragmentShader.split('void main()')[0];
const colorOutput = '\n#include <colorspace_fragment>\n}';

export function roomMaterial(image, projector, shadowDepthRange, {chair = false, shadowPlate} = {}) {
  return new T.ShaderMaterial({
    defines: {...(chair && {CHAIR_SHADOW: 1}), ...(shadowPlate && {CHAIR_DARK_PLATE: 1})},
    uniforms: {...T.UniformsUtils.clone(T.UniformsLib.lights), plate: {value:image},
      ...(shadowPlate && {shadowPlate: {value:shadowPlate}}),
      projector:{value:projector}, shadowDepthRange:{value:shadowDepthRange}},
    lights:true, side:T.DoubleSide,
    // The merged room has positions only. It receives the performer's shadow
    // without a normal offset. A normal-based bias needs valid mesh normals.
    vertexShader:vertex.replace('#include <shadowmap_vertex>', `
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        vDirectionalShadowCoord[0] = directionalShadowMatrix[0] * vec4(worldP, 1.);
      #endif`),
    fragmentShader:shadowHeader + `
      varying vec3 worldP;
      uniform mat4 projector;
      uniform sampler2D plate;
      #ifdef CHAIR_DARK_PLATE
      uniform sampler2D shadowPlate;
      #endif
      uniform float shadowDepthRange;
      // Filter coverage at the shadow edge. The material supplies the shadow color.
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      float contactOcclusion(ivec2 texel, float depth) {
        ivec2 edge = ivec2(directionalLightShadows[0].shadowMapSize) - 1;
        float blocker = unpackRGBAToDepth(texelFetch(directionalShadowMap[0], clamp(texel, ivec2(0), edge), 0));
        float gap = (depth - blocker) * shadowDepthRange;
        #ifdef CHAIR_SHADOW
        return smoothstep(0., 0.002, gap);
        #else
        return smoothstep(0., 0.002, gap) * mix(0.64, 0.19, smoothstep(0.035, 0.29, gap));
        #endif
      }
      #endif
      float roomVisibility() {
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          if (!receiveShadow) return 1.;
          vec3 coord = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
          if (any(lessThan(coord, vec3(0.))) || any(greaterThan(coord, vec3(1.)))) return 1.;
          vec2 size = directionalLightShadows[0].shadowMapSize;
          vec2 pixel = coord.xy * size - 0.5;
          vec2 t = fract(pixel);
          ivec2 p = ivec2(floor(pixel));
          float z = coord.z + directionalLightShadows[0].shadowBias;
          float bottom = mix(contactOcclusion(p, z), contactOcclusion(p + ivec2(1,0), z), t.x);
          float top = mix(contactOcclusion(p + ivec2(0,1), z), contactOcclusion(p + ivec2(1,1), z), t.x);
          return 1. - mix(bottom, top, t.y);
        #else
          return 1.;
        #endif
      }
      void main() {
        vec4 clip = projector * vec4(worldP, 1.);
        vec2 st = clip.xy / clip.w * 0.5 + 0.5;
        vec3 baked = texture2D(plate, st).rgb;
        float visibility = roomVisibility();
        #ifdef CHAIR_DARK_PLATE
          vec3 shaded = mix(texture2D(shadowPlate, st).rgb, baked, visibility);
        #elif defined(CHAIR_SHADOW)
          // Older published rooms only contain the lit plate.
          vec3 shaded = baked * mix(0.70, 1., visibility);
        #else
          vec3 shaded = baked * visibility;
        #endif
        gl_FragColor = vec4(shaded, 1.);` + colorOutput,
  });
}

const characterFragment = shadowHeader + `
  varying vec2 authorUv;
  varying vec3 worldN;
  varying vec3 worldP;
  uniform sampler2D baseMap, shadeMap, biasMap, sphereMap, toonMap, ramp;
  uniform vec3 keyDirection, keyColor, bouncePos, bounceColor, lampPositions[5], lampColors[5], lampAxes[5];
  uniform vec3 windowPos, windowColor;
  uniform float sphereMode, hasShade, alpha;
  void main() {
    vec4 base = texture2D(baseMap, authorUv);
    if (base.a * alpha < 0.045) discard;
    vec3 n = normalize(worldN);
    if (!gl_FrontFacing) n = -n;
    vec3 vNormal = mat3(viewMatrix) * n;
    vec3 sphere = texture2D(sphereMap, vec2(vNormal.x, -vNormal.y) * 0.5 + 0.5).rgb;
    float bias = (texture2D(biasMap, authorUv).r * 2. - 1.) * hasShade;
    float facingKey = dot(n, keyDirection);
    float light = facingKey + 0.48 * bias;
    vec3 lit = base.rgb;
    vec3 shade = mix(base.rgb * texture2D(toonMap, vec2(0.5, 0.97)).rgb, texture2D(shadeMap, authorUv).rgb, hasShade);
    if (sphereMode > 0.5 && sphereMode < 1.5) {
      lit *= sphere; shade *= sphere;
    }
    float band = texture2D(ramp, vec2(clamp(light, 0., 1.), 0.5)).r;
    #ifdef PMX_HAIR
      band = mix(band, smoothstep(-0.16, 0.59, light), 0.42);
    #endif
    float visibility = getShadowMask();
    band *= smoothstep(0.15, 0.85, visibility);
    vec3 fill = vec3(0.);
    for (int i=0; i<5; ++i) {
      vec3 delta = lampPositions[i] - worldP;
      float dist2 = max(dot(delta,delta), 0.025);
      vec3 toLamp = normalize(delta);
      float facing = max(dot(toLamp, lampAxes[i]), 0.);
      fill += lampColors[i] * max(dot(n, toLamp), 0.) * facing / (0.14 + dist2);
    }
    // A small patch of warm reflected light under the chin and at the keyboard.
    vec3 toDesk = bouncePos - worldP;
    fill += bounceColor * max(dot(n, normalize(toDesk)), 0.) / (0.09 + dot(toDesk,toDesk));
    vec3 ambient = vec3(0.145, 0.165, 0.235);
    vec3 pigment = mix(shade, lit, band);
    vec3 irradiance = ambient + band * keyColor * (0.62 + 0.38 * max(facingKey, 0.));
    irradiance += fill * mix(0.55, 1., visibility);
    #ifdef PMX_SKIN
      // Skin scatters the desk's warm bounce into the shadow transition.
      float wrap = 0.5 + 0.5 * dot(n, normalize(toDesk));
      irradiance += vec3(0.18, 0.055, 0.018) * wrap / (0.8 + dot(toDesk,toDesk));
    #endif
    #ifdef PMX_EYE
      irradiance += vec3(0.12, 0.14, 0.15);
    #endif
    #ifdef PMX_HAIR
      // Indigo window light grazes the outer strands and lifts the shaded crown.
      pigment = mix(pigment, lit, 0.25 * (1. - band));
      float windowFace = max(dot(n, normalize(windowPos - worldP)), 0.);
      float grazing = 1. - abs(dot(n, normalize(cameraPosition - worldP)));
      irradiance += windowColor * windowFace * (0.06 + 0.22 * grazing * grazing);
    #endif
    vec3 surface = pigment * irradiance;
    if (sphereMode > 1.5) {
      // Preserve the PMX highlight pattern; let it appear on the light-facing strands.
      surface += sphere * smoothstep(0.18, 0.84, facingKey) * visibility * keyColor * 0.60;
    }
    gl_FragColor = vec4(surface, base.a * alpha);` + colorOutput;

const nightMaterialDefines = {
  'hair_shd.png': {PMX_HAIR:1},
  'body_shd.png': {PMX_SKIN:1},
  'eye_shd.png': {PMX_EYE:1},
};

export function characterMaterial(spec, maps, lighting) {
  const material = new T.ShaderMaterial({
    defines:nightMaterialDefines[spec.shd] || {},
    lights:true, side:spec.double ? T.DoubleSide : T.FrontSide,
    transparent:spec.alpha < 0.98, depthWrite:spec.alpha >= 0.98,
    uniforms:{
      ...T.UniformsUtils.clone(T.UniformsLib.lights), ...lighting,
      baseMap:{value:maps.get(spec.base)}, shadeMap:{value:maps.get(spec.shd || spec.base)},
      biasMap:{value:maps.get(spec.bias || 'shading_hint.png')}, ramp:{value:maps.get('shading_hint.png')},
      toonMap:{value:maps.get(spec.toon || null)}, sphereMap:{value:maps.get(spec.sphere || spec.base)}, sphereMode:{value:spec.sphereMode},
      hasShade:{value:spec.shd ? 1 : 0}, alpha:{value:spec.alpha},
    },
    vertexShader:vertex, fragmentShader:characterFragment,
  });
  // Alpha-tested hair and eyelashes must cast their cutout silhouettes.
  const depth = new T.MeshDepthMaterial({depthPacking:T.RGBADepthPacking,
    map:maps.get(spec.base), alphaTest:0.35, side:material.side});
  return {material, depth};
}

export function edgeMaterial(spec) {
  return new T.ShaderMaterial({
    side:T.BackSide, uniforms:{edge:{value:spec.edge * 0.00165},
      ink:{value:new T.Color().fromArray(spec.edgeColor).convertSRGBToLinear()}},
    vertexShader:vertex.replace('varying vec2 authorUv;', 'uniform float edge; varying vec2 authorUv;')
      .replace('#include <project_vertex>', `
        #include <project_vertex>
        gl_Position.xy += projectionMatrix[1][1] * edge * transformedNormal.xy / max(length(transformedNormal), 0.0001);`),
    fragmentShader:'uniform vec3 ink; void main(){gl_FragColor=vec4(ink,1.);' + colorOutput,
  });
}

