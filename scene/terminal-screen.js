import * as T from 'three';

const width = 1280, height = 720, header = 36, bottom = height - 6;
const colors = {cmd:'#f9f1a5', param:'#aaa', heading:'#82be76', ok:'#61b969', info:'#69b6cc'};

// Rasterize history once. Padding it with the previous cycle makes the wrap a normal scroll.
export function createTerminalScreen(surface, recording, capabilities) {
  const {sessions, events, promptText, commandParts, outputParts, fontSize, lineHeight} = recording;
  const prefixRows = Math.ceil((bottom - header) / lineHeight);
  const atlas = document.createElement('canvas');
  const ctx = atlas.getContext('2d');
  const font = fontSize + 'px "Cascadia Mono", Consolas, monospace';
  ctx.font = font;
  const cellWidth = ctx.measureText('M').width;
  const columns = Math.floor((width - 18) / cellWidth);
  const rows = [];
  const rowStarts = [];
  // PowerShell wraps at the right edge. Keep physical rows in the atlas so a
  // long output advances the next prompt by its actual displayed height.
  function addLine(parts) {
    rowStarts.push(rows.length);
    let column = 0, row = [];
    rows.push(row);
    for (const [text,color] of parts) {
      let run = '';
      for (const ch of text) {
        const cells = ch.charCodeAt(0) > 0x2e80 ? 2 : 1;
        if (column + cells > columns) {
          row.push([run,color]);
          row = [];
          rows.push(row);
          run = '';
          column = 0;
        }
        run += ch;
        column += cells;
      }
      row.push([run,color]);
    }
  }
  for (const {command, lines} of sessions) {
    addLine([[promptText, ''], ...commandParts(command)]);
    for (const line of lines) addLine(outputParts(line));
  }
  rowStarts.push(rows.length);
  const padded = [...rows.slice(-prefixRows), ...rows];
  const logicalHeight = header + padded.length * lineHeight;
  // The main camera views the screen at a grazing angle. Prefilter horizontally.
  atlas.width = width / 2;
  atlas.height = Math.min(logicalHeight, 4096, capabilities.maxTextureSize);
  ctx.scale(atlas.width / width, atlas.height / logicalHeight);
  ctx.fillStyle = '#0c0c0c';
  ctx.fillRect(0, 0, width, logicalHeight);
  ctx.fillStyle = '#202020';
  ctx.fillRect(0, 0, width, header);
  ctx.fillStyle = '#0c0c0c';
  ctx.fillRect(8, 6, 185, 30);
  ctx.font = '12px "Segoe UI", sans-serif';
  ctx.fillStyle = '#225da3';
  ctx.fillRect(20, 14, 18, 14);
  ctx.fillStyle = '#ececec';
  ctx.fillText('>_', 21, 25);
  ctx.fillText('PowerShell', 48, 25);
  ctx.font = font;
  padded.forEach((parts, i) => {
    let x = 9;
    for (const [text, color] of parts) {
      ctx.fillStyle = colors[color] || '#ccc';
      ctx.fillText(text, x, header + i * lineHeight + fontSize);
      x += ctx.measureText(text).width;
    }
  });
  const texture = new T.CanvasTexture(atlas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = Math.min(8, capabilities.getMaxAnisotropy());

  let row = -1, duration = 0;
  const frames = events.map(event => {
    if (event.kind === 'prompt' || event.kind === 'line') row++;
    const typing = event.kind === 'prompt' || event.kind === 'type';
    const typedCells = promptText.length + (event.text?.length || 0);
    const cursorRow = Math.floor((typedCells-1) / columns);
    const physicalRow = typing ? rowStarts[row]+cursorRow : rowStarts[row+1]-1;
    duration += event.hold;
    return {
      until:duration,
      top:header + (prefixRows + physicalRow + 1) * lineHeight - bottom,
      cursor:typing ? 9 + (typedCells - cursorRow*columns) * cellWidth : -1,
    };
  });

  const uniforms = {
    atlas: {value:texture},
    atlasHeight: {value:logicalHeight},
    scroll: {value:frames[0].top},
    cursor: {value:frames[0].cursor},
    blink: {value:1},
  };
  const material = new T.ShaderMaterial({
    side:T.DoubleSide, uniforms,
    vertexShader:`varying vec2 screenUv;
      void main() {
        screenUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader:`varying vec2 screenUv;
      uniform sampler2D atlas;
      uniform float atlasHeight, scroll, cursor, blink;
      void main() {
        vec2 pixel = vec2(screenUv.x, 1.-screenUv.y) * vec2(${width}., ${height}.);
        float y = pixel.y < ${header}. ? pixel.y : pixel.y + scroll;
        vec3 ink = texture2D(atlas, vec2(screenUv.x, 1. - y / atlasHeight)).rgb;
        if (pixel.y >= ${bottom}.) ink = vec3(0.00368);
        if (cursor >= 0. && pixel.y >= ${bottom-lineHeight}. && pixel.y < ${bottom}. && pixel.x >= cursor) {
          ink = vec3(0.00368);
          if (pixel.x < cursor+2. && pixel.y > ${bottom-lineHeight+1}. && blink > 0.) ink = vec3(0.79);
        }
        // The glass picks up the room's cool ambient even over the terminal's black.
        gl_FragColor = vec4(ink * 0.84 + vec3(0.006, 0.009, 0.014), 1.);
        #include <colorspace_fragment>
      }`,
  });
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(surface.positions, 3));
  geometry.setAttribute('uv', new T.Float32BufferAttribute(surface.uv, 2));
  const mesh = new T.Mesh(geometry, material);
  mesh.name = 'PowerShell display';
  let time = 0, frame = 0;
  function advance(milliseconds) {
    time += milliseconds;
    if (time >= duration) {
      time %= duration;
      frame = 0;
    }
    while (frames[frame].until <= time) frame++;
    uniforms.scroll.value = frames[frame].top;
    uniforms.cursor.value = frames[frame].cursor;
    uniforms.blink.value = time % 1100 < 550 ? 1 : 0;
  }
  return {mesh, advance};
}
