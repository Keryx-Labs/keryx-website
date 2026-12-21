import * as T from 'three';
import emblem from './assets/icon.png';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
const { sin, cos, min, max, PI, abs } = Math,
  TAU = 2 * PI;
const mint = [0.18, 1, 0.4],
  sky = [0.3, 0.71, 1],
  silver = [0.85, 1, 0.89];
function renderer(canvas) {
  const opts = { alpha: true, antialias: true, powerPreference: 'low-power' };
  const context = canvas.getContext('webgl2', opts);
  if (!context) return;
  const r = new T.WebGLRenderer({ canvas, context, ...opts });
  r.setClearColor(0, 0);
  r.setPixelRatio(1);
  return r;
}
const vertexShader = `
varying vec3 nrm,p,eye,ink;
varying vec2 coord;
uniform vec3 tint;
void main(){
  vec3 norm=normal;
  vec4 v=vec4(position,1.);
  ink=tint;
  #ifdef USE_INSTANCING
   v=instanceMatrix*v;
   norm=mat3(instanceMatrix)*norm;
  #endif
  #ifdef USE_INSTANCING_COLOR
   ink=instanceColor.rgb;
  #endif
  coord=uv;
  vec4 mv=modelViewMatrix*v;
  eye=-mv.xyz;
  nrm=normalize(normalMatrix*norm);
  p=position;
  gl_Position=projectionMatrix*mv;
}`;
const fragmentShader = `
varying vec3 nrm,p,eye,ink;
varying vec2 coord;
uniform float time;
uniform float style;
uniform float strength;
uniform float opacity;
float glint(float x,float w){return exp(-x*x/(w*w));}
void main(){
 vec3 N=normalize(nrm);
 vec3 V=normalize(eye);
 float f=pow(clamp(1.-abs(dot(N,V)),0.,1.),2.55);
 vec3 R=reflect(-V,N);
 float A=R.x*.64+R.y*.74+.14*sin(time*.78+R.z*2.);
 float B=R.x*.36-R.y*.6+R.z*.64;
 float gloss=glint(A-.38,.14)+.82*glint(A+.75,.19)+.65*glint(B-.43,.12);
 float spec=glint(A-.34,.057)+.77*glint(B+.65,.066);
 float light=dot(N,normalize(vec3(-.44,.89,.41)))*.5+.5;
 vec3 ice=mix(ink,vec3(1.),.74);
 vec3 color=ink*(.017+light*.095+.27*gloss+.64*f)+ice*(.32*spec+.57*pow(f,4.));
 if(style<.5){
   // A beveled block with internal reflections and a luminous edge on each face.
   vec2 xy=abs(coord*2.-1.);
   float d=max(xy.x,xy.y);
   float aa=clamp(fwidth(d),.004,.19);
   float edge=smoothstep(.87-aa,.99,d);
   float rim=glint(d-.78,.012+aa*.39);
   float bands=glint(d-.575,.005+aa*.22)*.3;
   float core=pow(1.-min(1.,length(xy)*.8),3.);
   float sweep=glint(xy.y*.23+coord.x-.5-.8*sin(time*1.17+p.y*.4),.15);
   color+=ink*(.082+light*.16+.58*rim+bands+.12*sweep+.49*core);
   color+=mix(ink,ice,.38)*edge*(.47+light*.22);
   color+=ice*.41*glint(d-.92,.04+aa*.27);
 }else if(style<1.5){
   float brushed=sin(length(p.xy)*186.)*.028;
   float a=atan(p.y,p.x);
   float polar=pow(abs(cos(a-.67+time*.34)),11.);
   color+=ink*(.055+.12*light+brushed+.48*polar)+ice*(.18*gloss+.34*polar);
 }else if(style<2.5){
   color+=ink*(.54+.5*light)+ice*(.2+.22*gloss);
 }else if(style<3.5){
   float v=glint(N.y+.14,.14);
   color+=ink*(.48*f+.25*v+.18*pow(light,4.));
 }else{
   color+=ink*(.048+.34*gloss)+ice*(.14*light+.38*spec);
 }
 gl_FragColor=vec4(color*strength,opacity);
}`;
function metal(tint, style, opacity = 1, strength = 1) {
  return new T.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      tint: { value: new T.Vector3(...tint) },
      time: { value: 0 },
      style: { value: style },
      strength: { value: strength },
      opacity: { value: opacity },
    },
    transparent: opacity < 1,
    depthWrite: opacity === 1,
    side: T.FrontSide,
  });
}
function blockRenderer(parent) {
  const surface = document.createElement('canvas');
  surface.className = 'webglBlocks';
  surface.setAttribute('aria-hidden', 'true');
  const r = renderer(surface);
  if (!r) return;
  parent.after(surface);
  const scene = new T.Scene(),
    cam = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 6000);
  cam.position.z = 2700;
  const m = metal(mint, 0);
  const cubes = new T.InstancedMesh(new RoundedBoxGeometry(2, 2, 2, 1, 0.165), m, 220);
  cubes.frustumCulled = false;
  cubes.instanceMatrix.setUsage(T.DynamicDrawUsage);
  const color = new T.Color(),
    body = new T.Object3D();
  scene.add(cubes);
  let lastW,
    lastH,
    lost = false;
  surface.addEventListener('webglcontextlost', () => {
    lost = true;
  });
  surface.addEventListener('webglcontextrestored', () => {
    lost = false;
  });
  return (list, width, height, dpr, yaw, pitch, roll, t) => {
    if (lost) return false;
    if (!list.length) {
      r.clear();
      return false;
    }
    if (lastW !== width || lastH !== height) {
      lastW = width;
      lastH = height;
      r.setSize(Math.round(width * dpr), Math.round(height * dpr), false);
      cam.left = -width / 2;
      cam.right = width / 2;
      cam.top = height / 2;
      cam.bottom = -height / 2;
      cam.updateProjectionMatrix();
    }
    m.uniforms.time.value = t;
    cubes.count = 0;
    for (const b of list) {
      if (b.x < -90 || b.x > width + 90 || b.y < -90 || b.y > height + 90) continue;
      const id = cubes.count++;
      const a = Number.parseInt(b.id.slice(0, 3), 16) / 4096;
      const twist = (1 - b.opacity) * 1.3;
      body.rotation.set(-pitch + 0.05, -0.97 - yaw + twist + (a - 0.5) * 0.24, -roll + twist, 'ZXY');
      body.position.set(b.x - width / 2, height / 2 - b.y, b.z * 1.9);
      body.scale.setScalar(b.r * (1.025 + 0.04 * sin(t * 1.95 + a * TAU)));
      body.updateMatrix();
      cubes.setMatrixAt(id, body.matrix);
      color.setRGB(b.col[0] / 255, b.col[1] / 255, b.col[2] / 255);
      color.multiplyScalar((b.isChain ? 1.05 : 0.89) * Math.max(0.22, b.opacity));
      cubes.setColorAt(id, color);
    }
    cubes.instanceMatrix.needsUpdate = true;
    if (cubes.instanceColor) cubes.instanceColor.needsUpdate = true;
    r.render(scene, cam);
    return true;
  };
}
function exhibit(canvas, page, stop) {
  const r = renderer(canvas);
  if (!r) return false;
  const scene = new T.Scene(),
    cam = new T.PerspectiveCamera(29, 1, 0.1, 100);
  cam.position.z = 7.6;
  const root = new T.Group();
  scene.add(root);
  const paints = [];
  function coat(...v) {
    const mat = metal(...v);
    paints.push(mat);
    return mat;
  }
  const glass = coat(mint, 0, 1, 0.88),
    aqua = coat(sky, 0, 1, 0.9),
    bright = coat(mint, 2),
    ice = coat(silver, 2),
    chrome = coat(silver, 4),
    green = coat(mint, 1),
    black = coat([0.065, 0.36, 0.19], 4, 1, 0.68),
    shade = coat(mint, 4);
  function add(geo, material, parent = root, x = 0, y = 0, z = 0) {
    const m = new T.Mesh(geo, material);
    parent.add(m);
    m.position.set(x, y, z);
    return m;
  }
  const sphere = new T.SphereGeometry(1, 16, 12);
  function pearl(size, parent, x, y, z, mat = bright) {
    const m = add(sphere, mat, parent, x, y, z);
    m.scale.setScalar(size);
    return m;
  }
  function box(x, y, z, w, h, d, m, parent = root, rad = 0.08) {
    return add(
      new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d, rad * 2) * 0.48),
      m,
      parent,
      x,
      y,
      z,
    );
  }
  function ring(radius, tube, mat, parent = root, z = 0) {
    return add(new T.TorusGeometry(radius, tube, 8, 144), mat, parent, 0, 0, z);
  }
  function group(parent = root) {
    const g = new T.Group();
    parent.add(g);
    return g;
  }
  function rod(a, b, d, m, parent = root) {
    const vec = b.clone().sub(a);
    const c = add(new T.CylinderGeometry(d, d, vec.length(), 7), m, parent);
    c.position.lerpVectors(a, b, 0.5);
    c.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), vec.normalize());
    return c;
  }
  const orbiters = [],
    jobs = [];
  function orbit(R, tilt, roll, rate, host = scene) {
    const g = group(host);
    g.rotation.set(tilt, 0, roll, 'ZXY');
    const m = ring(R, 0.004, coat(mint, 2, 0.39), g);
    const p = pearl(0.03, g, 0, 0, 0, ice);
    orbiters.push({ g, R, p, rate, roll });
  }
  const dust = new Float32Array(540 * 3);
  for (let i = 0; i < dust.length; i += 3) {
    dust[i] = sin(i * 13.9) * 4.3;
    dust[i + 1] = sin(i * 7.78) * 2.5;
    dust[i + 2] = cos(i * 117.37) * 2;
  }
  const geom = new T.BufferGeometry();
  geom.setAttribute('position', new T.BufferAttribute(dust, 3));
  const cloud = new T.Points(
    geom,
    new T.PointsMaterial({
      color: 0xb9f0c5,
      size: 0.015,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      blending: T.AdditiveBlending,
    }),
  );
  scene.add(cloud);
  let height = 0,
    width = 0,
    t = 0,
    last = 0,
    frame = 0,
    visible = true;
  let paused = document.documentElement.classList.contains('still');
  let turn = 0,
    pitch = 0,
    tx = 0,
    ty = 0,
    drag = null,
    spin = 0,
    bounce = 0;
  let values = [];
  const block = new T.BoxGeometry(1, 1, 1);
  function logo() {
    // Embed the official icon for WebGL, including local file previews.
    const texture = new T.TextureLoader().load(emblem, () => request());
    texture.colorSpace = T.SRGBColorSpace;
    const face = new T.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    add(new T.PlaneGeometry(1.82, 1.82), face, root, 0, 0, 0.165);
  }
  if (page === 'wallet') {
    for (const [radius, depth, z, mat] of [
      [1.347, 0.21, 0, green],
      [1.319, 0.245, 0, chrome],
      [1.22, 0.29, 0, black],
      [1.026, 0.31, 0, coat([0.018, 0.083, 0.045], 1, 1, 0.46)],
    ]) {
      const c = add(new T.CylinderGeometry(radius, radius, depth, 144), mat, root, 0, 0, z);
      c.rotation.x = PI / 2;
    }
    for (const [radius, tube, z, mat] of [
      [1.3, 0.038, 0.115, green],
      [1.25, 0.019, 0.132, ice],
      [1.198, 0.011, 0.147, bright],
      [1.024, 0.016, 0.155, chrome],
      [0.976, 0.009, 0.16, bright],
      [1.31, 0.026, -0.1, chrome],
    ])
      ring(radius, tube, mat, root, z);
    for (let i = 0; i < 112; i++) {
      const u = (i / 112) * TAU;
      const edge = add(block, chrome, root, 1.346 * cos(u), 1.346 * sin(u), 0);
      edge.scale.set(0.026, 0.02, 0.18);
      edge.rotation.z = u;
      const tick = add(block, i % 4 ? green : ice, root, 1.11 * cos(u), 1.11 * sin(u), 0.152);
      tick.scale.set(i % 4 ? 0.058 : 0.103, 0.014, 0.017);
      tick.rotation.z = u;
    }
    logo();
    orbit(2.23, 1.33, 0.24, 0.63);
    orbit(2.58, 1.41, -0.36, -0.45);
    jobs.push(() =>
      root.rotation.set(
        0.19 + pitch + 0.09 * cos(t * 0.85),
        -0.47 + 0.4 * sin(t * 0.71) + turn,
        -0.2 + 0.07 * cos(t * 0.86),
      ),
    );
  } else if (page === 'infer') {
    const cage = group(),
      cors = group();
    const crystal = add(new T.IcosahedronGeometry(0.66, 0), coat(mint, 4), cors);
    const shell = add(new T.SphereGeometry(1.31, 72, 48), coat(mint, 3, 0.34), cage);
    const grid = new T.EdgesGeometry(new T.IcosahedronGeometry(1.37, 2), 1);
    const shellLines = new T.LineSegments(
      grid,
      new T.LineBasicMaterial({ color: 0x2dffb4, opacity: 0.34, transparent: true }),
    );
    cage.add(shellLines);
    const centers = [];
    const pos = grid.getAttribute('position');
    const seen = new Set();
    for (let i = 0; i < pos.count; i++) {
      const a = new T.Vector3().fromBufferAttribute(pos, i);
      const key = a
        .toArray()
        .map((x) => x.toFixed(3))
        .join('/');
      if (!seen.has(key)) {
        centers.push(a);
        seen.add(key);
      }
    }
    const neurons = new T.InstancedMesh(new T.IcosahedronGeometry(0.026, 1), bright, centers.length);
    const mat = new T.Matrix4();
    centers.forEach((v, i) => neurons.setMatrixAt(i, mat.makeTranslation(...v.toArray())));
    cage.add(neurons);
    const beams = coat(sky, 2, 0.46);
    for (let i = 0; i < centers.length; i += 6) rod(new T.Vector3(), centers[i], 0.006, beams, cage);
    for (let i = 0; i < 4; i++) {
      const m = ring(0.82 + 0.062 * i, 0.011, i % 2 ? chrome : bright, cors);
      m.rotation.set(1 + i * 0.36, 0.17 * i, i);
    }
    orbit(1.79, 1.13, 0.53, 0.83);
    orbit(2.19, 1.4, -0.37, -0.92);
    jobs.push(() => {
      const model = document.querySelector('#model').selectedIndex;
      cage.rotation.set(0.42 + pitch, t * 0.24 + turn, 0.31);
      neurons.scale.setScalar(1 + 0.02 * sin(t * 1.65));
      cors.rotation.set(t * 0.35, t * -0.36, 0.28);
      crystal.rotation.set(t * 0.61, model * 0.72, t * 0.22);
      cors.scale.setScalar(0.85 + model * 0.024 + 0.21 * bounce);
      shell.material.uniforms.opacity.value = 0.29 + 0.04 * sin(t * 1.43) + bounce * 0.24;
    });
  } else if (page === 'whitepaper') {
    const sheets = [];
    for (let i = 0; i < 6; i++) {
      const sheet = group();
      sheets.push(sheet);
      box(0, 0, 0, 2.13, 0.055, 2.72, i === 5 ? shade : i % 2 ? black : glass, sheet, 0.025);
      for (let j = 0; j < 10; j++) {
        const width = j === 0 ? 0.85 : j % 4 === 0 ? 1.18 : 1.55;
        const m = add(block, j ? chrome : bright, sheet, -0.79 + width / 2, 0.032, -1.03 + j * 0.21);
        m.scale.set(width, 0.008, j ? 0.022 : 0.08);
      }
      box(-0.97, 0.018, 0, 0.025, 0.026, 2.54, bright, sheet);
    }
    jobs.push(() => {
      root.rotation.set(0.61 + pitch, 0.58 + turn + 0.16 * sin(0.4 * t), 0.05);
      sheets.forEach((sh, i) => {
        sh.position.y = (i - 2.5) * 0.238 + 0.09 * sin(t * 1.5 - i * 0.36);
        sh.rotation.y = (i - 2.5) * 0.09 * sin(t * 0.57);
      });
    });
  } else if (page === 'explorer' || page === 'blocks' || page === 'detail') {
    const assembly = group();
    if (page === 'explorer') {
      const points = [],
        signals = [];
      for (let i = 0; i < 5; i++) {
        const x = (i - 2) * 1.18;
        const center = box(x, 0, 0, 0.57, 0.57, 0.57, glass, assembly);
        points.push(center);
        if (i === 4) continue;
        for (const dir of [-1, 1]) {
          const y = dir * (0.8 + 0.21 * cos(i * 4.12));
          const side = box(x + 0.59, y, 0.54 * dir, 0.31, 0.31, 0.31, aqua, assembly);
          points.push(side);
          const a = new T.Vector3(x, 0, 0),
            c = new T.Vector3(x + 1.18, 0, 0);
          rod(a, side.position, 0.012, chrome, assembly);
          rod(side.position, c, 0.012, chrome, assembly);
          rod(a, c, 0.021, bright, assembly);
          signals.push([a, side.position, c, pearl(0.046, assembly, 0, 0, 0, ice)]);
        }
      }
      jobs.push(() => {
        assembly.rotation.set(0.31 + pitch, -0.33 + 0.36 * sin(t * 0.47) + turn, 0.15);
        signals.forEach(([a, b, c, p], i) => {
          const u = (t * 0.61 + i * 0.25) % 1;
          p.position.lerpVectors(u < 0.5 ? a : b, u < 0.5 ? b : c, (u * 2) % 1);
        });
        points.forEach((m, i) => m.rotation.set(0.12 * sin(t + i), t * 0.28 + i * 0.63, 0.16));
      });
    } else if (page === 'blocks') {
      const levels = [];
      for (let j = 0; j < 5; j++) {
        const plate = group();
        levels.push(plate);
        box(0, 0, 0, 1.86, 0.24, 1.86, j % 2 ? black : glass, plate);
        box(0, -0.106, 0, 1.81, 0.067, 1.81, bright, plate);
        for (const x of [-0.61, 0.61])
          for (const z of [-0.61, 0.61]) box(x, 0.11, z, 0.13, 0.07, 0.13, chrome, plate);
      }
      orbit(2.15, 1.31, 0.27, 0.68);
      jobs.push(() => {
        assembly.rotation.set(0.35 + pitch, -0.72 + 0.35 * t + turn, 0.06);
        levels.forEach((p, i) => {
          p.rotation.copy(assembly.rotation);
          p.rotation.y += 0.21 * sin(1.6 * t - i * 0.68);
          p.position.y = (i - 2) * 0.48 + 0.034 * cos(i * 1.4 + t * 2) + (i - 2) * bounce * 0.056;
        });
      });
    } else {
      box(0, 0, 0, 1.77, 1.77, 1.77, glass);
      for (let i = 0; i < 3; i++) {
        const g = group();
        g.rotation.set(i === 1 ? PI / 2 : 0, i === 2 ? PI / 2 : 0, 0);
        ring(1.55, 0.012, bright, g);
      }
      jobs.push(() => root.rotation.set(0.42 + pitch, t * 0.43 + turn, 0.23));
    }
  } else {
    const columns = [];
    if (page === 'distribution') {
      const model = new RoundedBoxGeometry(0.274, 1, 0.274, 1, 0.028);
      const bars = new T.InstancedMesh(model, glass, 36);
      root.add(bars);
      const m = new T.Object3D();
      jobs.push(() => {
        root.rotation.set(0.38 + pitch, -0.43 + turn + 0.17 * sin(t * 0.67), 0.05);
        root.scale.setScalar(1.22);
        for (let i = 0; i < 36; i++) {
          const target = 0.12 + 1.59 * Math.sqrt(values[i] || 0);
          columns[i] = paused ? target : (columns[i] || 0.09) * 0.89 + target * 0.11;
          const len = columns[i];
          m.position.set(((i % 9) - 4) * 0.322, -0.52 + len / 2, (Math.floor(i / 9) - 1.5) * 0.34);
          m.scale.set(1, len, 1);
          m.updateMatrix();
          bars.setMatrixAt(i, m.matrix);
          bars.setColorAt(i, new T.Color(...(i % 9 === 0 ? sky : mint)));
        }
        bars.instanceMatrix.needsUpdate = bars.instanceColor.needsUpdate = true;
      });
    } else {
      const bars = new T.InstancedMesh(new RoundedBoxGeometry(0.062, 1, 0.18, 1, 0.026), glass, 62);
      const curve = new T.BufferGeometry(),
        sample = new Float32Array(62 * 3);
      curve.setAttribute('position', new T.BufferAttribute(sample, 3));
      const ridge = new T.Line(curve, new T.LineBasicMaterial({ color: 0xb1ffed }));
      root.add(bars, ridge);
      const m = new T.Object3D(),
        ticker = pearl(0.057, root, 0, 0, 0, ice);
      jobs.push(() => {
        const high = max(...values, 0),
          low = values.length ? min(...values) : 0;
        root.rotation.set(0.32 + pitch, -0.27 + turn + 0.23 * sin(0.46 * t), 0.085);
        for (let i = 0; i < 62; i++) {
          const target = values.length
            ? 0.22 +
              (1.8 * (values[Math.round(((values.length - 1) * i) / 61)] - low)) / (high - low || 1)
            : 0.16;
          const h = (columns[i] = paused ? target : (columns[i] || 0.06) * 0.88 + target * 0.12);
          const x = (i - 30.5) * 0.081;
          m.position.set(x, -0.98 + h / 2, 0);
          m.scale.set(1, h, 1);
          m.updateMatrix();
          bars.setMatrixAt(i, m.matrix);
          bars.setColorAt(i, new T.Color(...(i % 10 === 0 ? sky : mint)));
          sample.set([x, h - 0.96, 0], i * 3);
        }
        const u = ((t * 0.18) % 1) * 61,
          j = Math.floor(u);
        ticker.position.set(
          (u - 30.5) * 0.081,
          columns[j] + (columns[j + 1] - columns[j]) * (u - j) - 0.95,
          0.01,
        );
        bars.instanceMatrix.needsUpdate = bars.instanceColor.needsUpdate = true;
        curve.attributes.position.needsUpdate = true;
        ridge.frustumCulled = false;
      });
    }
  }
  function render(ts) {
    frame = 0;
    if (!visible || document.hidden || !width) return;
    if (!paused && last && ts - last < 31) {
      request();
      return;
    }
    const dt = paused ? 0 : min(0.075, (ts - last) / 1000);
    last = ts;
    t += dt;
    turn += (tx - turn) * (paused ? 1 : 0.13);
    pitch += (ty - pitch) * (paused ? 1 : 0.13);
    if (!paused && !drag && abs(spin) > 0.0001) {
      tx += spin;
      offset = tx;
      spin *= 0.927;
    }
    bounce *= 0.94;
    for (const m of paints) m.uniforms.time.value = t;
    root.position.y = 0.046 * sin(t * 1.43) + (page === 'explorer' || page === 'blocks' ? 0.075 : 0);
    cloud.rotation.set(0.08 * sin(t * 0.38), 0.05 * t, 0.055 + turn * 0.04);
    orbiters.forEach(({ g, R, p, rate, roll }) => {
      const u = t * rate + roll * 4;
      g.rotation.z = roll + sin(t * 0.42) * 0.06;
      p.position.set(cos(u) * R, sin(u) * R, 0);
    });
    jobs.forEach((fn) => fn());
    r.render(scene, cam);
    if (!paused) request();
  }
  function request() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(render);
  }
  function size() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const scale = min(2, max(1.33, devicePixelRatio), 1080 / width);
    r.setSize(Math.round(width * scale), Math.round(height * scale), false);
    cam.aspect = width / height;
    cam.position.z = 7.6 * max(1, 1.62 / cam.aspect);
    cam.updateProjectionMatrix();
    request();
  }
  function state() {
    stop.setAttribute('aria-label', (stop.title = paused ? 'Play animation' : 'Pause animation'));
    stop
      .querySelector('path')
      .setAttribute('d', paused ? 'M6 3l14 9L6 21z' : 'M6 4h4v16H6zm8 0h4v16h-4z');
    request();
  }
  stop.onclick = () => {
    paused = !paused;
    state();
  };
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    paused = e.matches;
    state();
  });
  new ResizeObserver(size).observe(canvas);
  new IntersectionObserver(([it]) => {
    visible = it.isIntersecting;
    request();
  }).observe(canvas);
  document.addEventListener('visibilitychange', request);
  const linked = canvas.parentElement.matches('a');
  let offset = 0;
  if (!linked) {
    canvas.onpointerdown = (e) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, a: turn, b: pitch };
      spin = 0;
    };
    canvas.onlostpointercapture =
      canvas.onpointerup =
      canvas.onpointercancel =
        () => {
          drag = null;
          offset = tx;
          ty = 0;
          request();
        };
  }
  canvas.onpointermove = (e) => {
    const rect = canvas.getBoundingClientRect();
    if (drag) {
      const x = drag.a + (7 * (e.clientX - drag.x)) / width;
      spin = paused ? 0 : max(-0.05, min(0.05, (x - tx) * 0.24));
      tx = x;
      ty = max(-1.1, min(1.1, drag.b + (4 * (e.clientY - drag.y)) / height));
      request();
    } else if (!paused && e.pointerType === 'mouse') {
      tx = offset + ((e.clientX - rect.left) / width - 0.5) * 0.85;
      ty = ((e.clientY - rect.top) / height - 0.5) * 0.57;
    }
  };
  canvas.onpointerleave = () => {
    if (!drag && !paused) {
      tx = offset;
      ty = 0;
    }
  };
  document.addEventListener('series', (e) => {
    values = e.detail;
    request();
  });
  document.addEventListener('newblocks', () => {
    bounce = 1;
    request();
  });
  document.querySelector('#model')?.addEventListener('change', () => {
    bounce = 1;
    request();
  });
  canvas.dataset.renderer = 'webgl2';
  size();
  state();
  return true;
}
window.KeryxOptics = { blockRenderer, exhibit };
