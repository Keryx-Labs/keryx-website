import * as T from 'three';
import emblem from './assets/icon.png';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
const { sin, cos, min, max, PI, abs } = Math,
  TAU = 2 * PI;
const mint = [0.18, 1, 0.4],
  moss = [0.13, 0.5, 0.27],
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
function exhibit(canvas, page) {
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
    aqua = coat(moss, 0, 1, 0.9),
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
  function logo(size = 1.82, parent = root, z = 0.165) {
    // Embed the official icon for WebGL, including local file previews.
    const texture = new T.TextureLoader().load(emblem, () => request());
    texture.colorSpace = T.SRGBColorSpace;
    const face = new T.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    });
    return add(new T.PlaneGeometry(size, size), face, parent, 0, 0, z);
  }
  const TIP = 0.034;
  // Parts shared by the robots of the gateway and of the home page.
  function robots() {
    const soft = (w, h, d, r, mat, parent, x = 0, y = 0, z = 0) =>
      add(new RoundedBoxGeometry(w, h, d, 7, r), mat, parent, x, y, z);
    const shell = coat([0.1, 0.78, 0.34], 4, 1, 1.25),
      trim = coat([0.035, 0.3, 0.14], 4, 1, 1.1),
      screen = coat([0.006, 0.05, 0.026], 4, 1, 0.8),
      glow = coat(mint, 2),
      halo = coat(mint, 2, 0.32);
    // A bevelled armour plate: a right half outline, mirrored, extruded and centred in depth.
    const plate = (half, depth, bevel, mat, parent, x = 0, y = 0, z = 0) => {
      const outline = [...half, ...half.map(([u, v]) => [-u, v]).reverse()];
      const geo = new T.ExtrudeGeometry(new T.Shape(outline.map(([u, v]) => new T.Vector2(u, v))), {
        depth: max(0.001, depth - 2 * bevel),
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelOffset: -bevel,
        bevelSegments: 3,
      });
      geo.translate(0, 0, bevel - depth / 2);
      return add(geo, mat, parent, x, y, z);
    };
    // An armoured helmet with two camera eyes under a heavy brow; the drones reuse it.
    function face(parent, k) {
      const head = group(parent);
      const part = (half, depth, bevel, mat, y, z) =>
        plate(
          half.map(([u, v]) => [u * k, v * k]),
          depth * k,
          bevel * k,
          mat,
          head,
          0,
          y * k,
          z * k,
        );
      part(
        [
          [0.34, 0.56],
          [0.6, 0.36],
          [0.66, 0.02],
          [0.52, -0.3],
          [0.3, -0.42],
        ],
        1.02,
        0.09,
        shell,
        0,
        0,
      );
      part(
        [
          [0.57, 0.2],
          [0.55, -0.1],
          [0.36, -0.24],
        ],
        0.2,
        0.03,
        screen,
        0,
        0.5,
      );
      // Brow: low over the nose, higher at the temples.
      part(
        [
          [0.08, 0.26],
          [0.57, 0.33],
          [0.62, 0.12],
          [0.12, 0.045],
        ],
        0.26,
        0.035,
        shell,
        0,
        0.55,
      );
      part(
        [
          [0.07, 0.57],
          [0.12, 0.24],
        ],
        0.2,
        0.03,
        trim,
        0,
        0.46,
      );
      // Jaw, with its vents.
      part(
        [
          [0.42, -0.2],
          [0.36, -0.42],
          [0.2, -0.54],
        ],
        0.62,
        0.05,
        trim,
        0,
        0.3,
      );
      for (const u of [-0.16, -0.08, 0, 0.08, 0.16])
        soft(0.026 * k, 0.13 * k, 0.03 * k, 0.012 * k, screen, head, u * k, -0.37 * k, 0.615 * k);
      const eyes = [-1, 1].map((side) => {
        const lens = add(new T.TorusGeometry(0.115 * k, 0.022 * k, 10, 40), trim, head);
        lens.position.set(0.28 * side * k, 0.01 * k, 0.6 * k);
        const eye = add(sphere, glow, head, 0.28 * side * k, 0.01 * k, 0.6 * k);
        eye.scale.set(0.078 * k, 0.078 * k, 0.03 * k);
        // `open` goes from 0 to 1.
        return { look: (open) => (eye.scale.y = 0.078 * k * open) };
      });
      for (const side of [-1, 1]) {
        const ear = add(new T.CylinderGeometry(0.17 * k, 0.21 * k, 0.12 * k, 6), trim, head);
        ear.position.set(0.68 * side * k, 0.04 * k, -0.04 * k);
        ear.rotation.z = (-PI / 2) * side;
        const light = add(new T.TorusGeometry(0.095 * k, 0.014 * k, 6, 6), glow, head);
        light.position.set(0.745 * side * k, 0.04 * k, -0.04 * k);
        light.rotation.y = PI / 2;
      }
      // One short antenna, swept back from the right side.
      const base = new T.Vector3(0.66 * k, 0.16 * k, -0.12 * k),
        end = new T.Vector3(0.72 * k, 0.74 * k, -0.34 * k);
      rod(base, end, 0.018 * k, trim, head);
      const tip = pearl(TIP * k, head, end.x, end.y, end.z, glow);
      return { head, eyes, tip };
    }
    return { soft, plate, shell, trim, screen, glow, halo, face };
  }
  if (page === 'home') {
    // Agents around the network core: a dollar goes in, a sealed answer comes back.
    const { soft, shell, trim, screen, glow, face } = robots();
    const core = group();
    soft(1.5, 1.5, 1.5, 0.3, shell, core);
    for (const [x, y] of [
      [0, 0],
      [PI / 2, 0],
      [PI, 0],
      [-PI / 2, 0],
      [0, PI / 2],
      [0, -PI / 2],
    ]) {
      const side = group(core);
      side.rotation.set(y, x, 0, 'YXZ');
      soft(1.14, 1.14, 0.1, 0.045, screen, side, 0, 0, 0.735);
      logo(0.94, side, 0.79);
    }
    const hoops = [1.42, 1.56].map((r, n) => {
      const h = group();
      ring(r, n ? 0.008 : 0.016, n ? bright : trim, h);
      for (let i = 0; i < 8; i++) {
        const u = (i / 8) * TAU;
        pearl(n ? 0.026 : 0.038, h, r * cos(u), r * sin(u), 0, glow);
      }
      return h;
    });
    const sign = document.createElement('canvas');
    sign.width = sign.height = 128;
    const pen = sign.getContext('2d');
    pen.fillStyle = '#04150b';
    pen.arc(64, 64, 62, 0, TAU);
    pen.fill();
    pen.fillStyle = '#7dffa4';
    pen.font = '700 92px sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText('$', 64, 70);
    const dollar = new T.MeshBasicMaterial({
      map: new T.CanvasTexture(sign),
      transparent: true,
      toneMapped: false,
    });
    const rimmed = new T.CylinderGeometry(0.17, 0.17, 0.05, 40).rotateX(PI / 2),
      stampGeo = new T.CircleGeometry(0.135, 32);
    const agents = [
      { x: -2.05, y: 0.95, z: 0.5, k: 0.52 },
      { x: 2.1, y: 0.72, z: 0.1, k: 0.46 },
      { x: -1.45, y: -1.55, z: 0.9, k: 0.44 },
      { x: 1.6, y: -1.45, z: 0.8, k: 0.54 },
    ].map((a, n) => {
      const coin = group();
      add(rimmed, shell, coin);
      for (const side of [-1, 1]) {
        const f = add(stampGeo, dollar, coin, 0, 0, 0.027 * side);
        if (side < 0) f.rotation.y = PI;
      }
      const letter = group();
      soft(0.3, 0.2, 0.06, 0.028, shell, letter);
      soft(0.09, 0.09, 0.03, 0.013, glow, letter, 0, 0, 0.03);
      const line = new T.BufferGeometry().setFromPoints([
        new T.Vector3(a.x, a.y, a.z),
        new T.Vector3(0, 0, 0),
      ]);
      root.add(
        new T.Line(line, new T.LineBasicMaterial({ color: 0x2dffb4, opacity: 0.17, transparent: true })),
      );
      return { ...a, ...face(root, a.k), coin, letter, n };
    });
    const ease = (x) => x * x * (3 - 2 * x);
    jobs.push(() => {
      root.rotation.set(0.12 + pitch * 0.6, 0.16 * sin(t * 0.32) + turn, 0.02 * sin(t * 0.8));
      core.rotation.set(0.3 + 0.08 * sin(t * 0.7), t * 0.32, 0.08);
      let glowing = 0;
      agents.forEach(({ x, y, z, k, head, eyes, tip, coin, letter, n }) => {
        const bob = 0.07 * sin(t * 1.3 + n * 1.9);
        head.position.set(x, y + bob, z);
        head.rotation.set(
          0.1 * y + 0.05 * sin(t + n),
          -0.24 * x + 0.12 * sin(t * 0.6 + n),
          0.08 * sin(t * 1.1 + n),
        );
        const blink = 1 - 0.9 * Math.exp(-((((t + n * 1.3) % 4.6) - 4) ** 2) / 0.0035);
        eyes.forEach((e) => e.look(blink));
        // One round: the payment out, the work, the answer back, a pause.
        const u = (t * 0.21 + n * 0.27) % 1,
          pay = u / 0.32,
          back = (u - 0.44) / 0.32;
        coin.visible = pay < 1;
        letter.visible = back > 0 && back < 1;
        const place = (thing, far) => {
          const w = 0.16 + 0.62 * far;
          thing.position.set(
            x * w,
            (y + bob) * w + 0.22 * sin(far * PI),
            z * w + 0.75 * (1 - far) + 0.2,
          );
        };
        place(coin, 1 - ease(min(1, pay)));
        coin.rotation.y = t * 3 + n;
        coin.scale.setScalar(min(1, 6 * pay, 6 * max(0.01, 1 - pay)));
        place(letter, ease(max(0, min(1, back))));
        letter.rotation.set(0.15 * sin(t * 2), 0.5 * sin(t * 1.6 + n), 0.1);
        letter.scale.setScalar(max(0.01, min(1.15, 6 * back, 6 * (1 - back))));
        const glad = back > 0.9 || u > 0.76 ? Math.exp(-max(0, u - 0.76) * 14) : 0;
        tip.scale.setScalar(TIP * k * (1 + 0.9 * glad));
        head.position.y += 0.1 * glad * abs(sin(t * 9));
        glowing += max(0, 1 - abs(u - 0.36) * 9);
      });
      core.scale.setScalar(1 + 0.05 * min(1, glowing));
      hoops[0].rotation.set(1.25 + 0.1 * sin(t * 0.5), 0.25, t * 0.35);
      hoops[1].rotation.set(1.05, -0.5, -t * 0.28);
    });
  } else if (page === 'wallet') {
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
    // A conversation: the prompt is written, sealed under a padlock, sent, then answered.
    const pane = new T.MeshBasicMaterial({ color: 0x06200f }),
      edge = coat(mint, 2, 1, 0.8),
      reply = coat(mint, 2, 1, 0.95),
      dim = coat([0.1, 0.62, 0.28], 0, 1, 1.1),
      steel = coat([0.14, 0.9, 0.4], 4, 1, 1.5);
    const smooth = (x) => {
      const u = max(0, min(1, x));
      return u * u * (3 - 2 * u);
    };
    // A rounded panel whose tail points down on one side.
    function bubble(w, h, side) {
      const g = group(),
        o = new T.Shape(),
        x = w / 2,
        y = h / 2,
        r = 0.24;
      o.moveTo(-x + r, y);
      o.lineTo(x - r, y);
      o.quadraticCurveTo(x, y, x, y - r);
      if (side > 0) {
        o.lineTo(x, -y - 0.3);
        o.lineTo(x - 0.42, -y);
      } else {
        o.lineTo(x, -y + r);
        o.quadraticCurveTo(x, -y, x - r, -y);
      }
      if (side < 0) {
        o.lineTo(-x + 0.42, -y);
        o.lineTo(-x, -y - 0.3);
      } else {
        o.lineTo(-x + r, -y);
        o.quadraticCurveTo(-x, -y, -x, -y + r);
      }
      o.lineTo(-x, y - r);
      o.quadraticCurveTo(-x, y, -x + r, y);
      const solid = new T.ExtrudeGeometry(o, {
        depth: 0.16,
        bevelSize: 0.03,
        bevelThickness: 0.03,
        bevelSegments: 4,
        curveSegments: 14,
      });
      add(solid, pane, g, 0, 0, -0.1);
      const line = o.getSpacedPoints(150).map((v) => new T.Vector3(v.x, v.y, 0.09));
      const tube = new T.TubeGeometry(new T.CatmullRomCurve3(line, true), 300, 0.017, 8, true);
      add(tube, edge, g);
      return g;
    }
    // Text typed letter by letter on a transparent sheet.
    function text(parent, lines, left, top, em, color) {
      const sheet = document.createElement('canvas'),
        pen = sheet.getContext('2d'),
        px = 72,
        gap = 1.42,
        size = Math.max(...lines.map((l) => l.length)) + 1,
        total = lines.join('').length;
      sheet.width = Math.ceil(size * px * 0.6);
      sheet.height = Math.ceil(lines.length * px * gap);
      const texture = new T.CanvasTexture(sheet);
      texture.colorSpace = T.SRGBColorSpace;
      texture.anisotropy = r.capabilities.getMaxAnisotropy();
      const mat = new T.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
      const w = (sheet.width / px) * em,
        h = (sheet.height / px) * em;
      add(new T.PlaneGeometry(w, h), mat, parent, left + w / 2, top - h / 2, 0.12);
      let shown = -1;
      function draw(n) {
        shown = n;
        pen.clearRect(0, 0, sheet.width, sheet.height);
        pen.font = '600 ' + px + 'px "JetBrains Mono", monospace';
        pen.textBaseline = 'middle';
        pen.fillStyle = color;
        let rest = n;
        lines.forEach((line, row) => {
          const part = line.slice(0, max(0, rest)),
            y = (row + 0.5) * px * gap;
          pen.fillText(part, 0, y);
          // The cursor follows the last letter until the text is complete.
          if (n < total && rest >= 0 && rest < line.length)
            pen.fillRect(part.length * px * 0.6 + 4, y - px * 0.46, px * 0.5, px * 0.86);
          rest -= line.length;
        });
        texture.needsUpdate = true;
      }
      document.fonts.load('600 ' + px + 'px "JetBrains Mono"').then(() => {
        draw(shown);
        request();
      });
      return (part, opacity) => {
        const n = Math.round(total * max(0, min(1, part)));
        if (n !== shown) draw(n);
        mat.opacity = part > 0 ? opacity : 0;
      };
    }
    const ask = bubble(2.75, 0.98, 1),
      answer = bubble(3.05, 1.2, -1);
    ask.position.set(0.72, 0.78, 0.1);
    answer.position.set(-0.5, -0.74, 0.35);
    const typeAsk = text(ask, ['Who can read', 'my prompt?'], -1.05, 0.35, 0.22, '#c9ffd6');
    const typeAnswer = text(
      answer,
      ['Only you and the miners', 'of the model. The answer', 'is sealed to your wallet.'],
      -1.36,
      0.41,
      0.18,
      '#5dff8e',
    );
    // The sealed prompt: a grid of cipher blocks, which then travel to the answer.
    const cells = [];
    for (let row = 0; row < 3; row++)
      for (let col = 0; col < 11; col++) {
        const x = -1.02 + col * 0.19,
          y = 0.25 - row * 0.25;
        cells.push({ x, y, col, row, m: box(x, y, 0.16, 0.135, 0.135, 0.1, dim, root, 0.03) });
      }
    const lock = group(ask);
    lock.position.set(-1.36, 0.45, 0.2);
    const shackle = group(lock);
    const arc = add(new T.TorusGeometry(0.15, 0.036, 12, 40, PI), ice, shackle, 0, 0.12, 0);
    arc.scale.y = 1.1;
    for (const side of [-1, 1]) {
      const leg = add(
        new T.CylinderGeometry(0.036, 0.036, 0.16, 14),
        ice,
        shackle,
        0.15 * side,
        0.05,
        0,
      );
      leg.scale.y = side < 0 ? 1.4 : 1;
    }
    box(0, -0.13, 0, 0.5, 0.38, 0.2, steel, lock, 0.1);
    pearl(0.052, lock, 0, -0.1, 0.1, ice);
    box(0, -0.18, 0.1, 0.034, 0.12, 0.03, ice, lock, 0.01);
    const waiting = [0, 1, 2].map((n) => pearl(0.075, answer, -0.3 + n * 0.3, 0, 0.17, reply));
    root.scale.setScalar(1.06);
    const from = new T.Vector3(),
      to = new T.Vector3();
    jobs.push(() => {
      // Starts, and rests when paused, on a finished conversation.
      const u = (t + 8.2) % 11,
        leave = smooth((u - 10.3) / 0.6);
      root.rotation.set(0.04 + pitch * 0.6, -0.24 + 0.1 * sin(t * 0.5) + turn * 0.8, 0);
      ask.position.y = 0.78 + 0.03 * sin(t * 1.3);
      answer.position.y = -0.74 + 0.03 * sin(t * 1.3 + 1.6);
      answer.scale.setScalar(1 + 0.05 * bounce);
      const sealed = smooth((u - 2.2) / 0.4),
        opened = smooth((u - 7.6) / 0.5);
      typeAsk(u < 7 ? (u - 0.2) / 1.7 : 1, u < 7 ? 1 - sealed : opened * (1 - leave));
      typeAnswer((u - 5.2) / 2.3, 1 - leave);
      shackle.position.y = 0.13 * (1 - sealed) + 0.13 * opened;
      shackle.rotation.y = -0.55 * (1 - sealed) - 0.55 * opened;
      lock.scale.setScalar(1 + 0.22 * sin(PI * max(0, min(1, (u - 2.3) / 0.5))));
      lock.rotation.y = 0.18 * sin(t * 0.9);
      for (const { m, x, y, col, row } of cells) {
        const fly = smooth((u - 3.1 - col * 0.055 - row * 0.09) / 1.05);
        from.set(x, y, 0.16).add(ask.position);
        to.set(-0.5 + x * 0.2, -0.74, 0.5);
        m.position.lerpVectors(from, to, fly);
        m.position.x += 0.5 * sin(PI * fly) * (row - 0.4);
        m.position.z += 0.75 * sin(PI * fly);
        const flicker = 0.75 + 0.25 * sin(t * 7 + col * 2.3 + row * 4.1);
        const s = sealed * flicker * (1 - smooth((fly - 0.8) / 0.2));
        m.visible = s > 0.02;
        m.scale.setScalar(max(s, 0.01));
        m.rotation.set(fly * 4, fly * 5 + (1 - sealed) * 2, 0);
      }
      waiting.forEach((m, n) => {
        const on = smooth((u - 3.9) / 0.3) * (1 - smooth((u - 5) / 0.25));
        m.visible = on > 0.02;
        m.scale.setScalar(0.075 * max(0.01, on) * (1 + 0.3 * sin(t * 6 - n * 0.9)));
      });
    });
  } else if (page === 'gateway') {
    const { soft, plate, shell, trim, screen, glow, halo, face } = robots();
    const bot = group(),
      main = face(bot, 1);
    main.head.position.y = 0.52;
    add(new T.CylinderGeometry(0.13, 0.17, 0.24, 20), trim, bot, 0, -0.03, -0.02);
    for (const side of [-1, 1])
      rod(
        new T.Vector3(0.17 * side, 0.08, 0.1),
        new T.Vector3(0.27 * side, -0.24, 0.12),
        0.028,
        shell,
        bot,
      );
    const torso = group(bot);
    torso.position.y = -0.62;
    plate(
      [
        [0.3, 0.45],
        [0.6, 0.32],
        [0.55, 0.02],
        [0.3, -0.26],
      ],
      0.66,
      0.07,
      shell,
      torso,
    );
    // Chest plates on both sides of the badge, then a segmented waist.
    plate(
      [
        [0.2, 0.36],
        [0.47, 0.28],
        [0.42, 0.02],
        [0.22, -0.17],
      ],
      0.12,
      0.03,
      trim,
      torso,
      0,
      0,
      0.32,
    );
    [0.25, 0.22, 0.18].forEach((w, n) =>
      plate(
        [
          [w, 0.045],
          [w - 0.03, -0.045],
        ],
        0.42 - 0.05 * n,
        0.02,
        n % 2 ? shell : trim,
        torso,
        0,
        -0.31 - 0.1 * n,
        0,
      ),
    );
    const badge = add(new T.CylinderGeometry(0.21, 0.21, 0.09, 6), screen, torso, 0, 0.07, 0.36);
    badge.rotation.x = PI / 2;
    const core = add(new T.TorusGeometry(0.215, 0.015, 8, 6), glow, torso, 0, 0.07, 0.405);
    core.rotation.z = PI / 2;
    logo(0.31, torso, 0.415).position.y = 0.07;
    // Armoured arms; the right one is raised now and then as a greeting.
    const arms = [-1, 1].map((side) => {
      const arm = group(torso);
      arm.position.set(0.69 * side, 0.2, 0);
      plate(
        [
          [0.1, 0.17],
          [0.19, 0.04],
          [0.16, -0.14],
        ],
        0.42,
        0.05,
        shell,
        arm,
        0.02 * side,
        0.03,
        0,
      );
      rod(new T.Vector3(0, -0.08, 0), new T.Vector3(0, -0.34, 0), 0.06, trim, arm);
      const fore = group(arm);
      fore.position.y = -0.34;
      pearl(0.085, fore, 0, 0, 0, trim);
      plate(
        [
          [0.075, 0],
          [0.115, -0.1],
          [0.075, -0.36],
        ],
        0.22,
        0.03,
        shell,
        fore,
      );
      soft(0.03, 0.2, 0.02, 0.009, glow, fore, 0, -0.17, 0.11);
      soft(0.15, 0.1, 0.13, 0.03, trim, fore, 0, -0.41, 0);
      for (const f of [-0.05, 0, 0.05]) soft(0.036, 0.13, 0.05, 0.014, shell, fore, f, -0.5, 0.02);
      return { arm, fore, side };
    });
    // It hovers over rings of light instead of standing on legs.
    const thrust = [0, 1, 2].map((n) => {
      const m = add(new T.TorusGeometry(0.33 - n * 0.075, 0.017, 8, 64), n ? halo : glow, bot);
      m.rotation.x = PI / 2;
      return m;
    });
    const drones = [0, 1].map((n) => {
      const d = face(scene, 0.25);
      // A sealed packet shuttles between the drone and the robot.
      const packet = soft(0.13, 0.13, 0.13, 0.03, glow, scene);
      return { ...d, n, packet };
    });
    root.scale.setScalar(1.12);
    const ease = (x) => x * x * (3 - 2 * x);
    // 1 while the eyes are open, close to 0 for a blink.
    const lids = (u) => 1 - 0.9 * Math.exp(-(((u % 4.3) - 4) ** 2) / 0.0035);
    jobs.push(() => {
      root.rotation.set(0.05 + pitch * 0.35, -0.3 + 0.16 * sin(t * 0.5) + turn, 0.03 * sin(t * 0.9));
      main.head.rotation.set(
        pitch * 0.6 + 0.05 * sin(t * 0.8) + 0.22 * bounce,
        0.2 * sin(t * 0.37),
        0.07 * sin(t * 0.63),
      );
      main.head.position.y = 0.52 + 0.022 * sin(t * 1.9);
      main.eyes.forEach((e) => e.look(lids(t)));
      const pulse = 1 + 0.12 * sin(t * 3.1) + 0.5 * bounce;
      main.tip.scale.setScalar(TIP * pulse);
      core.scale.setScalar(1 + 0.03 * sin(t * 3.1) + 0.08 * bounce);
      // A raised hand for three seconds, every nine.
      const w = t % 9,
        up = w > 1 && w < 4.4 ? ease(min(1, (w - 1) / 0.6)) * ease(min(1, (4.4 - w) / 0.6)) : 0;
      arms.forEach(({ arm, fore, side }) => {
        const lift = side > 0 ? up : 0;
        arm.rotation.set(
          0.06 * sin(t * 1.1 + side) - 0.25 * lift,
          0,
          side * (0.14 + 0.03 * sin(t * 1.4 + side)) + 0.6 * lift,
        );
        fore.rotation.set(-0.3 - 0.2 * lift, 0, side * -0.08 + lift * (2.1 + 0.07 * sin(t * 4)));
      });
      thrust.forEach((m, n) => {
        const u = (t * 0.55 + n / 3) % 1;
        m.position.y = -1.13 - 0.42 * u;
        m.scale.setScalar(1 - 0.45 * u);
      });
      drones.forEach(({ head, eyes, n, packet }) => {
        // One drone on each side, never across the face.
        const side = n ? 1 : -1;
        head.position.set(
          side * (1.95 + 0.16 * sin(t * 0.7 + n)),
          0.35 - side * 0.3 + 0.2 * sin(t * 1.3 + n * 2),
          0.45 * cos(t * 0.6 + n * 2),
        );
        head.rotation.set(0.12 * sin(t + n), -0.5 * side + turn, 0.12 * sin(t * 1.7 + n));
        eyes.forEach((e) => e.look(lids(t + 1.7 + n)));
        const trip = (t * 0.38 + n * 0.5) % 1,
          out = ease(trip < 0.5 ? trip * 2 : 2 - trip * 2);
        packet.position.set(
          head.position.x * (1 - out) + side * 0.75 * out,
          (head.position.y - 0.2) * (1 - out) - 0.55 * out + 0.3 * sin(out * PI),
          head.position.z * (1 - out) + 0.55 * out,
        );
        packet.rotation.set(t * 1.3, t * 1.7 + n, 0);
        packet.scale.setScalar(max(0.01, min(1, 7 * out, 7 * (1 - out))));
      });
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
  } else if (['explorer', 'blocks', 'transactions', 'detail'].includes(page)) {
    const assembly = group();
    if (page === 'explorer' || page === 'transactions') {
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
    if (page === 'distribution') {
      // The supply split as a raised ring: one segment per share, a KRX coin at its centre.
      root.scale.setScalar(1.02);
      const tints = [
          [0.2, 1, 0.55],
          [0.08, 0.92, 0.42],
          [0.06, 0.72, 0.33],
          [0.05, 0.54, 0.26],
          [0.045, 0.4, 0.2],
          [0.04, 0.3, 0.16],
          [0.02, 0.17, 0.08],
        ].map((v, i) => coat(v, 4, 1, i < 5 ? 1.45 : 0.75)),
        disk = group();
      let segments = [],
        chosen = null;
      const build = (shares) => {
        for (const g of segments) {
          disk.remove(g.host);
          g.host.traverse((o) => o.geometry?.dispose());
        }
        const gap = 0.028;
        let from = 0;
        segments = shares.map((share, i) => {
          const a = from * TAU + gap / 2,
            b = (from += share) * TAU - gap / 2,
            tall = 0.74 - 0.085 * i,
            host = group(disk),
            mid = (a + b) / 2;
          const arc = new T.Shape();
          arc.absarc(0, 0, 1.62, a, max(a + 0.01, b), false);
          arc.absarc(0, 0, 0.88, max(a + 0.01, b), a, true);
          const solid = new T.ExtrudeGeometry(arc, {
            depth: tall,
            bevelThickness: 0.035,
            bevelSize: 0.03,
            bevelSegments: 3,
            curveSegments: max(6, Math.ceil(90 * share)),
          });
          solid.rotateX(-PI / 2);
          add(solid, tints[i % tints.length], host);
          const edge = new T.TorusGeometry(
            1.63,
            0.011,
            6,
            max(8, Math.ceil(110 * share)),
            max(0.01, b - a),
          );
          edge.rotateZ(a);
          edge.rotateX(-PI / 2);
          add(edge, bright, host, 0, tall + 0.03, 0);
          return { host, x: cos(mid), z: -sin(mid), out: 0, rise: 0 };
        });
      };
      build([0.12, 0.22, 0.21, 0.07, 0.06, 0.02, 0.3]);
      document.addEventListener('shares', (e) => {
        build(e.detail);
        request();
      });
      document.addEventListener('share', (e) => {
        chosen = e.detail;
        request();
      });
      const coin = group();
      for (const [radius, depth, mat] of [
        [0.56, 0.13, chrome],
        [0.53, 0.15, green],
        [0.45, 0.17, black],
      ]) {
        const c = add(new T.CylinderGeometry(radius, radius, depth, 72), mat, coin);
        c.rotation.x = PI / 2;
      }
      for (const side of [-1, 1]) {
        ring(0.46, 0.012, bright, coin, 0.088 * side);
        const mark = logo(0.7, coin, 0.094 * side);
        if (side < 0) mark.rotation.y = PI;
      }
      // Specks of KRX leave the coin for the segments.
      const specks = Array.from({ length: 14 }, (_, i) => ({
        mesh: pearl(0.024, root, 0, 0, 0, i % 3 ? bright : ice),
        angle: i * 2.4,
        lag: i / 14,
      }));
      jobs.push(() => {
        root.rotation.set(0.62 + pitch, turn, 0.05 * sin(t * 0.6));
        disk.position.y = -0.46;
        disk.rotation.y = t * 0.16;
        segments.forEach((g, i) => {
          const goal = i === chosen ? 1 : 0;
          g.out = paused ? goal : g.out * 0.86 + goal * 0.14;
          g.rise += ((paused ? 1 : min(1, t * 0.9 - i * 0.09)) - g.rise) * (paused ? 1 : 0.12);
          g.host.scale.y = max(0.02, g.rise);
          g.host.position.set(
            g.x * 0.2 * g.out,
            0.03 * sin(t * 1.5 + i) + 0.22 * g.out,
            g.z * 0.2 * g.out,
          );
        });
        coin.position.y = 0.78 + 0.06 * sin(t * 1.4);
        coin.rotation.y = t * 0.85;
        specks.forEach(({ mesh, angle, lag }) => {
          const u = (t * 0.33 + lag) % 1,
            r = 0.2 + 1.05 * u,
            a = angle + t * 0.16;
          mesh.position.set(r * cos(a), 0.76 + 0.5 * sin(u * PI) - 0.62 * u * u, r * sin(a));
          mesh.scale.setScalar(0.024 * min(1, 5 * u, 5 * (1 - u)));
        });
      });
    } else {
      // Stacks of coins, each half the height of the one before: the halvings.
      root.scale.setScalar(0.88);
      const thick = 0.15,
        radius = 0.43,
        floor = -1.2,
        counts = [16, 8, 4, 2, 1],
        placeX = (n) => (n - 2) * 1.02;
      const body = coat([0.09, 0.72, 0.3], 4, 1, 1.25),
        rim = coat(mint, 2, 1, 0.9);
      const spots = counts.flatMap((count, n) =>
        Array.from({ length: count }, (_, i) => [
          placeX(n) + 0.018 * sin(i * 5.3 + n),
          floor + thick * (i + 0.5),
          0.018 * cos(i * 3.7 + n),
        ]),
      );
      const disc = new T.CylinderGeometry(radius, radius, thick * 0.86, 48),
        hoop = new T.TorusGeometry(radius - 0.012, 0.012, 6, 56);
      hoop.rotateX(PI / 2);
      hoop.translate(0, thick * 0.43, 0);
      const coins = new T.InstancedMesh(disc, body, spots.length),
        hoops = new T.InstancedMesh(hoop, rim, spots.length),
        at = new T.Matrix4();
      spots.forEach((p, i) => {
        at.makeTranslation(...p);
        coins.setMatrixAt(i, at);
        hoops.setMatrixAt(i, at);
      });
      root.add(coins, hoops);
      counts.forEach((count, n) => {
        const mark = logo(0.56);
        mark.rotation.x = -PI / 2;
        mark.position.set(placeX(n), floor + thick * count + 0.004, 0);
      });
      // Coins fall on the first stack; one in three burns up on the way.
      const fresh = group();
      add(disc, body, fresh);
      add(hoop, rim, fresh);
      const stamp = logo(0.56, fresh);
      stamp.rotation.x = -PI / 2;
      stamp.position.set(0, thick * 0.43 + 0.012, 0);
      const embers = new T.InstancedMesh(new T.IcosahedronGeometry(0.03, 0), bright, 26),
        spark = new T.Object3D(),
        top = floor + thick * 16.5;
      root.add(embers);
      embers.frustumCulled = false;
      jobs.push(() => {
        root.rotation.set(0.42 + pitch, 0.2 + turn + 0.13 * sin(0.46 * t), 0);
        const cycle = t / 2.1,
          u = cycle % 1,
          burns = Math.floor(cycle) % 3 === 2,
          fall = min(1, u / 0.55),
          y = top + 0.8 * (1 - fall * fall);
        fresh.visible = burns ? u < 0.36 : u < 0.97;
        fresh.position.set(placeX(0), burns ? max(y, top + 0.4) : y, 0);
        fresh.rotation.set(1.5 * (1 - fall), 0, 0.8 * (1 - fall));
        const flame = burns ? max(0, (u - 0.3) / 0.7) : 0;
        for (let i = 0; i < 26; i++) {
          const a = i * 2.4,
            r = 0.1 + 0.36 * ((i * 0.37) % 1) + 0.3 * flame;
          spark.position.set(
            placeX(0) + r * cos(a + flame * 2),
            top + 0.35 + flame * (0.2 + 0.55 * ((i * 0.61) % 1)),
            r * sin(a + flame * 2),
          );
          spark.scale.setScalar(flame > 0 ? max(0.001, 1.5 * (1 - flame)) : 0.001);
          spark.updateMatrix();
          embers.setMatrixAt(i, spark.matrix);
        }
        embers.instanceMatrix.needsUpdate = true;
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
    root.position.y =
      0.046 * sin(t * 1.43) + (['explorer', 'blocks', 'transactions'].includes(page) ? 0.075 : 0);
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
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    paused = e.matches;
    request();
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
  document.querySelector('#chat-app')?.addEventListener('change', () => {
    bounce = 1;
    request();
  });
  canvas.dataset.renderer = 'webgl2';
  size();
  request();
  return true;
}
window.KeryxOptics = { blockRenderer, exhibit };
