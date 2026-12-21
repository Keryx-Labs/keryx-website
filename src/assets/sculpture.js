/* Keryx — real-time parametric trefoil. No remote textures or dependencies. */
(() => {
  'use strict';
  const view = document.querySelector('#sculpture'),
    expand = view.querySelector('#expand');
  let canvas = view.querySelector('canvas');
  const { sin, cos, PI, pow } = Math,
    TAU = 2 * PI;
  const small = matchMedia('(max-width:760px)').matches || navigator.hardwareConcurrency <= 4;
  let width,
    height,
    scale = 1,
    t = 0,
    yaw = 0,
    pitch = 0,
    roll = 0,
    mouseX = 0,
    mouseY = 0,
    pulse = -10;
  let panX = 0,
    panY = 0,
    wantX = 0,
    wantY = 0,
    drag = null,
    prev = 0,
    frame = 0,
    visible = true,
    dirty = true;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reduce.matches;
  function glScene(gl) {
    const vs = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 data;
  uniform vec3 rot;
  uniform vec2 extent;
  uniform float t,dpr,burst;
  uniform highp int kind;
  out vec3 P,N;
  out vec2 uv;
  out float power;
  const float TAU=6.28318530718;
  mat2 r(float x){float c=cos(x),s=sin(x);return mat2(c,s,-s,c);}
  vec3 rotate(vec3 p){
    p.xy=r(rot.z)*p.xy;
    p.yz=r(rot.x)*p.yz;
    p.xz=r(rot.y)*p.xz;
    return p;
  }
  vec3 knot(float u,float a,float radius,out vec3 n){
    vec3 p=vec3(sin(u)+2.*sin(2.*u),cos(u)-2.*cos(2.*u),-1.10*sin(3.*u));
    vec3 T=normalize(vec3(cos(u)+4.*cos(2.*u),-sin(u)+4.*sin(2.*u),-3.3*cos(3.*u)));
    vec3 B=normalize(vec3(T.y,-T.x,0.)),C=cross(T,B);
    float twist=.5*sin(3.*u+t*.54)+2.*u;
    vec3 W=B*cos(twist)+C*sin(twist),V=C*cos(twist)-B*sin(twist);
    float k=.66+.095*sin(3.*u-t*.88)+.055*cos(5.*a+sin(2.*u+t*.6));
    n=normalize(W*cos(a)/k+V*sin(a)/.55);
    return p+radius*(W*cos(a)*k+V*sin(a)*.55);
  }
  void main(){
    float u=data.x*TAU,a=data.y*TAU;
    vec3 pos=vec3(0.),n=vec3(0.);
    power=1.;gl_PointSize=1.;
    if(kind==0){
      pos=knot(u,a,1.,n);
    }else if(kind==1||kind==2){
      float i=data.z;
      float random=fract(i*.618034);
      u+=t*(.1+.05*random);
      float b=1.09+random*.32+.09*sin(u*5.+i+t);
      pos=knot(u,a+t*.16,b,n);
      power=kind==1?.18+.19*pow(.5+.5*cos(u*4.-t*1.6+i),5.):.34+random*.9;
      gl_PointSize=dpr*(1.9+random*3.4);
    }else if(kind==6||kind==7){
      float i=floor(data.z/6.);
      float face=mod(data.z,6.);
      float band=mod(i,3.);
      float speed=.41+.088*band;
      float tail=kind==7?data.x:0.;
      float phase=i*2.39+speed*t-.46*tail;
      pos=vec3(cos(phase)*4.12,sin(phase)*4.12,0.);
      pos.yz=r(1.05+.19*sin(band+0.29*t))*pos.yz;
      pos.xy=r(.48+band*1.03+.08*t)*pos.xy;
      if(kind==6){
        float dir=mod(face,2.)<.5?-1.:1.;
        vec3 local=vec3(data.xy,dir);
        n=vec3(0.,0.,dir);
        if(face>=4.){local=local.zxy;n=n.zxy;}
        else if(face>=2.){local=local.yzx;n=n.yzx;}
        mat2 spinX=r(t*.88+i);
        mat2 spinZ=r(t*.52-i*.79);
        local.xy=spinX*local.xy;n.xy=spinX*n.xy;
        local.yz=spinZ*local.yz;n.yz=spinZ*n.yz;
        pos+=local*(.082+.032*cos(i*4.43)+.038*sin(min(1.,burst*.7)*3.14159));
      }else{
        power=pow(1.-tail,2.)*.93;
      }
    }else if(kind==3||kind==4){
      float i=data.y;
      float f=u+t*(.21+.047*i);
      pos=vec3(cos(f)*4.12,sin(f)*4.12,0.);
      pos.yz=r(1.05+.19*sin(i+0.29*t))*pos.yz;
      pos.xy=r(.48+i*1.03+.08*t)*pos.xy;
      power=kind==3?.24:1.05;
      gl_PointSize=dpr*7.;
    }else{
      float i=data.x;
      float size=fract(i*53.41);
      pos=vec3((data.xy-.5)*12.,data.z*6.-3.);
      pos.xy+=.32*vec2(cos(t*.22+i*23.),sin(t*.19+i*58.));
      power=(.12+.88*size*size)*(.7+.3*sin(t*(1.+size)+i*94.));
      gl_PointSize=dpr*(.8+3.4*size*size);
    }
    pos=rotate(pos);N=rotate(n);
    if(kind<3)pos.y+=.16;
    float wave=sin(min(1.,burst*.7)*3.141593);
    if(kind==2||kind==4||kind==5)pos*=1.+wave*.25;
    pos.x*=1.115;
    P=pos;uv=data.xy;
    float z=1.-pos.z*.058;
    gl_Position=vec4(pos.xy*extent,-pos.z*.084,z);
  }`;
    const fs = `#version 300 es
  precision highp float;
  in vec3 P,N;
  in vec2 uv;
  in float power;
  uniform float t,burst;
  uniform highp int kind;
  out vec4 col;
  float sq(float x){return x*x;}
  float gauss(float x,float s){return exp(-sq(x/s));}
  float band(float a,float freq,float width){
    float p=a*freq,w=max(.0001,fwidth(p));
    float d=abs(fract(p+.5)-.5);
    return (1.-smoothstep(width-.5*w,width+.5*w,d))*(1.-smoothstep(.42,1.4,w));
  }
  void main(){
    vec3 mint=vec3(.18,1.,.395),ice=vec3(.77,1.,.83),teal=vec3(.012,.61,.235);
    float dist=length(P.xy);
    float impact=gauss(dist-burst*5.,.42);
    if(kind==6){
      float edge=max(abs(uv.x),abs(uv.y));
      float light=.48+.37*dot(normalize(N),normalize(vec3(-.2,.92,.35)));
      float gleam=smoothstep(.57,1.,edge);
      vec3 glass=mix(mint*.33,vec3(.18,.94,.46),.43+.4*sin(P.x));
      col=vec4((glass*light+ice*.87*gleam+mint*pow(max(0.,1.-length(uv)),3.)*.55)*(.84+.08*P.z),1.);
      return;
    }
    if(kind==7){col=vec4(vec3(.25,.97,.38)*power,1.);return;}
    if(kind!=0){
      float falloff=1.;
      if(kind!=1&&kind!=3){
        float rho=length(gl_PointCoord-.5)*2.;
        falloff=exp(-rho*rho*4.5)+exp(-rho*rho*30.)*2.;
      }
      col=vec4(mix(mint,ice,kind==1?.12:.42)*power*falloff*(1.+impact*4.),1.);
      return;
    }
    vec3 n=normalize(N),v=normalize(vec3(0.,0.,17.24)-P);
    if(dot(n,v)<0.)n=-n;
    float u=uv.x*6.2831853;
    float a=uv.y+.025*sin(4.*u+.45*t)+.012*sin(8.*u-.5*t);
    float view=clamp(dot(n,v),0.,1.);
    float edge=pow(1.-view,3.);
    vec3 ref=reflect(-v,n);
    float shade=.36+.64*smoothstep(-1.45,.95,P.z);
    float reflection=dot(ref,normalize(vec3(-.6,.89,.24)));
    float shine=dot(ref,normalize(vec3(.52,.3,-.56)));
    float fresnel=pow(1.-view,1.3);
    float bevel=ref.y+.28*ref.x+.12*sin(2.*u-t*.4);
    float caustic=sin(13.*a+ref.x*1.5+2.*u+t*.4)+.48*ref.z;
    vec3 color=vec3(.004,.027,.027)+teal*(.034+.18*pow(shine*.5+.5,5.));
    color+=mint*(.06+.33*gauss(caustic,.38))*(.5+.5*sin(u*3.-t*.6));
    color+=mint*(.34*gauss(bevel-.55,.22)+.8*gauss(bevel-.62,.048));
    color+=ice*(.37*gauss(bevel-.6,.016)+.36*gauss(bevel+.81,.047));
    color+=vec3(.035,.63,.36)*(.52*gauss(bevel+.69,.21)+.36*gauss(caustic,.13));
    color+=ice*1.1*pow(max(0.,reflection),20.);
    color+=mint*(.62*fresnel+.84*edge)+ice*pow(1.-view,9.);
    float seam=band(a,5.,.016);
    float thin=band(a+.008*sin(u*5.+a*7.),36.,.045);
    float fibers=band(a,96.,.07);
    float flux=pow(.5+.5*cos(u*4.-t*2.7+a*12.566),12.);
    float signal=gauss(sin(u*2.-t*1.35+.3*sin(a*12.566)),.1);
    color*=.86+.14*cos(a*201.062);
    color+=mint*(.11*fibers+.23*thin+.22*seam);
    color+=(mint+.24*ice)*flux*(.23+1.4*seam+.67*thin);
    color+=ice*signal*(.07+.8*thin+seam);
    color+=ice*impact*(.4+seam+thin);
    color+=ice*.34*band(a,5.,.004)*(.5+.5*ref.y);
    color+=teal*.25*gauss(caustic-.32,.053);
    color*=shade;
    color=pow(color,vec3(1.38))*vec3(.87,.64,.61);
    color+=ice*.68*gauss(bevel-.612,.018)*shade;
    color+=ice*.85*pow(1.-view,11.);
    color+=vec3(.57,.72,.64)*(.53*gauss(bevel+.757,.024)+.37*gauss(caustic,.04))*shade;
    col=vec4(color,1.);
  }`;
    const postVS = `#version 300 es
  out vec2 uv;
  void main(){
    vec2 p=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
    uv=p;gl_Position=vec4(p*2.-1.,0.,1.);
  }`;
    const postFS = `#version 300 es
  precision highp float;
  in vec2 uv;
  uniform sampler2D scene;
  out vec4 color;
  void main(){
    vec3 base=textureLod(scene,uv,0.).rgb;
    vec3 close=textureLod(scene,uv,2.).rgb;
    vec3 mid=textureLod(scene,uv,4.).rgb;
    vec3 halo=textureLod(scene,uv,5.5).rgb;
    vec3 glow=close*close*.54+mid*mid*.53+halo*.32;
    color=vec4(base+glow*vec3(.52,.63,.54),1.);
  }`;
    function program(vertex, frag) {
      const p = gl.createProgram();
      function attach(type, src) {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(p, s);
        gl.deleteShader(s);
      }
      attach(gl.VERTEX_SHADER, vertex);
      attach(gl.FRAGMENT_SHADER, frag);
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
      return p;
    }
    const scene = program(vs, fs),
      post = program(postVS, postFS);
    const loc = {};
    for (const name of ['rot', 'extent', 't', 'burst', 'dpr', 'kind'])
      loc[name] = gl.getUniformLocation(scene, name);
    function mesh(arr, mode, kind, indices) {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      if (indices) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
      }
      const count = indices ? indices.length : arr.length / 3;
      return () => {
        gl.uniform1i(loc.kind, kind);
        gl.bindVertexArray(vao);
        if (indices) gl.drawElements(mode, count, gl.UNSIGNED_SHORT, 0);
        else gl.drawArrays(mode, 0, count);
      };
    }
    const n = small ? 240 : 380,
      m = small ? 52 : 80,
      body = [],
      faces = [];
    for (let i = 0; i <= n; i++)
      for (let j = 0; j <= m; j++) {
        body.push(i / n, j / m, 0);
        const k = i * (m + 1) + j;
        if (i < n && j < m) faces.push(k, k + 1, k + m + 1, k + 1, k + m + 2, k + m + 1);
      }
    let seed = 8129;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const lines = [],
      sparks = [],
      paths = [],
      lights = [],
      stars = [];
    for (let k = 0; k < (small ? 9 : 15); k++) {
      const a = random();
      for (let i = 0; i < 220; i++) lines.push(i / 220, a, k, (i + 1) / 220, a, k);
      for (let i = 0; i < 70; i++) sparks.push(random(), a, k);
    }
    for (let k = 0; k < 3; k++) {
      for (let i = 0; i < 200; i++) paths.push(i / 200, k, 0, (i + 1) / 200, k, 0);
      for (let i = 0; i < 5; i++) lights.push(random(), k, 0);
    }
    for (let i = 0; i < (small ? 800 : 1600); i++) stars.push(random(), random(), random());
    const cubes = [],
      tails = [];
    for (let i = 0; i < 9; i++) {
      for (let n = 0; n < 6; n++)
        for (const [x, y] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [1, 1],
          [-1, 1],
          [-1, -1],
        ])
          cubes.push(x, y, i * 6 + n);
      for (let k = 0; k < 36; k++) tails.push(k / 36, 0, i * 6, (k + 1) / 36, 0, i * 6);
    }
    const satellites = mesh(cubes, gl.TRIANGLES, 6);
    const solid = mesh(body, gl.TRIANGLES, 0, faces);
    const details = [
      mesh(tails, gl.LINES, 7),
      mesh(lines, gl.LINES, 1),
      mesh(sparks, gl.POINTS, 2),
      mesh(paths, gl.LINES, 3),
      mesh(lights, gl.POINTS, 4),
      mesh(stars, gl.POINTS, 5),
    ];
    const target = gl.createFramebuffer(),
      color = gl.createTexture(),
      depth = gl.createRenderbuffer();
    gl.bindTexture(gl.TEXTURE_2D, color);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    let w = 0,
      h = 0;
    return () => {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      if (w !== width || h !== height) {
        w = width;
        h = height;
        gl.viewport(0, 0, w, h);
        gl.bindTexture(gl.TEXTURE_2D, color);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          throw Error('Incomplete framebuffer');
      }
      gl.clearColor(0, 0, 0, 1);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(scene);
      gl.uniform3f(loc.rot, pitch, yaw, roll);
      const k = Math.min(h, w * 0.94) * 0.241;
      gl.uniform2f(loc.extent, k / w, k / h);
      gl.uniform1f(loc.t, t);
      gl.uniform1f(loc.dpr, Math.max(0.7, h / 590));
      gl.uniform1f(loc.burst, Math.min(3, t - pulse));
      solid();
      satellites();
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      for (const draw of details) draw();
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.bindVertexArray(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindTexture(gl.TEXTURE_2D, color);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.useProgram(post);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }
  // A projected 3D filament model for browsers without WebGL 2.
  function cpuScene(ctx) {
    const p = new Float32Array(225 * 9);
    const layers = small ? 36 : 62;
    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const cx = cos(pitch),
        sx = sin(pitch),
        cy = cos(yaw),
        sy = sin(yaw),
        cz = cos(roll),
        sz = sin(roll);
      const K = Math.min(height, width * 0.94) * 0.121;
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i <= 224; i++) {
        const u = (TAU * i) / 224,
          I = i * 9;
        const x = sin(u) + 2 * sin(u * 2),
          y = cos(u) - 2 * cos(u * 2),
          z = -1.1 * sin(3 * u);
        const dx = cos(u) + 4 * cos(2 * u),
          dy = -sin(u) + 4 * sin(2 * u),
          dz = -3.3 * cos(3 * u);
        const l = Math.hypot(dx, dy),
          h = Math.hypot(l, dz);
        p.set([x, y, z, dy / l, -dx / l, 0, (dz * dx) / h / l, (dz * dy) / h / l, -l / h], I);
      }
      for (let j = 0; j < layers; j++) {
        ctx.beginPath();
        const r = 0.66 + 0.09 * sin(j * 77.1),
          f = (j / layers) * TAU;
        for (let i = 0; i <= 224; i++) {
          const u = (i / 224) * TAU,
            I = i * 9,
            a = f + u * 2 + t * 0.34 + 0.65 * sin(3 * u - t * 0.75);
          const glowPulse = 1 + 0.22 * Math.sin(PI * Math.min(1, (t - pulse) * 0.7));
          const m = r * cos(a) * glowPulse,
            n = r * sin(a) * glowPulse;
          const x = p[I] + m * p[I + 3] + n * p[I + 6],
            y = p[I + 1] + m * p[I + 4] + n * p[I + 7],
            z = p[I + 2] + n * p[I + 8];
          const xx = x * cz - y * sz,
            yy = x * sz + y * cz;
          const zz = z * cx + yy * sx;
          const k = K / (1 - 0.058 * (zz * cy + xx * sy));
          const X = width * 0.5 + k * (xx * cy - zz * sy) * 1.08,
            Y = height * 0.5 - k * (yy * cx - z * sx + 0.16);
          ctx.lineTo(X, Y);
          if ((i + j * 109) % 83 === 0) {
            ctx.fillStyle = 'rgba(100,255,140,.82)';
            ctx.fillRect(X, Y, 2 * scale, 2 * scale);
          }
        }
        ctx.strokeStyle = j % 5 === 0 ? 'rgba(130,255,155,.8)' : 'rgba(31,245,81,.34)';
        ctx.lineWidth = Math.max(0.6, K / 92);
        ctx.stroke();
      }
      const radius = K * 3.5;
      const glow = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, radius);
      glow.addColorStop(0, 'rgba(0,230,72,.11)');
      glow.addColorStop(1, 'rgba(0,218,65,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);
    };
    return draw;
  }
  let render, gl;
  try {
    gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'low-power',
      depth: false,
    });
    if (gl) render = glScene(gl);
  } catch (error) {
    console.warn(error);
    const next = canvas.cloneNode(false);
    canvas.replaceWith(next);
    canvas = next;
    gl = null;
  }
  if (!render) {
    const context = canvas.getContext('2d');
    if (!context) return;
    render = cpuScene(context);
  }
  view.dataset.renderer = gl ? 'webgl2' : 'canvas';
  let quality = 1,
    frames = 0,
    total = 0;
  function resize() {
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || !h) return;
    scale =
      Math.min(
        small ? 1.65 : 1.75,
        Math.max(1.25, devicePixelRatio),
        (small ? 690 : 1300) / Math.max(w, h),
      ) * quality;
    width = canvas.width = Math.round(w * scale);
    height = canvas.height = Math.round(h * scale);
    dirty = true;
    request();
  }
  function request() {
    if (!frame && visible && !document.hidden) frame = requestAnimationFrame(loop);
  }
  function loop(now) {
    frame = 0;
    if (!visible || document.hidden || !width) return;
    const elapsed = prev ? now - prev : 0;
    if (!dirty && elapsed && elapsed < (small || !gl ? 30 : 14)) {
      request();
      return;
    }
    prev = now;
    const dt = Math.min(0.09, elapsed / 1000);
    if (!paused) {
      t += dt;
      if (elapsed > 0 && frames < 28 && !drag) {
        total += elapsed;
        if (++frames === 28 && total / 28 > 50) {
          quality = 0.79;
          resize();
        }
      }
    }
    const smooth = paused ? 1 : 1 - Math.exp(-dt * 7);
    panX += (wantX - panX) * smooth;
    panY += (wantY - panY) * smooth;
    const entrance = enter ? Math.exp(-t * 2.85) : 0;
    pitch = 0.15 + 0.29 * sin(t * 0.58) + panY + entrance * 0.8;
    yaw = 0.32 * sin(t * 0.5 + 0.32) + panX - entrance * 0.98;
    roll = 0.31 + 0.23 * sin(0.39 * t) + 0.124 * t + entrance * 0.29;
    render();
    if (!view.classList.contains('painted')) view.classList.add('painted');
    dirty = false;
    if (!paused) request();
  }
  function rotation() {
    wantX = mouseX;
    wantY = mouseY;
    dirty = true;
    request();
  }
  let startX = 0,
    startY = 0;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = [e.clientX, e.clientY, mouseX, mouseY];
    canvas.setPointerCapture(e.pointerId);
    startX = e.clientX;
    startY = e.clientY;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const sensitivity = 5.1 / canvas.clientWidth;
    mouseX = drag[2] + (e.clientX - drag[0]) * sensitivity;
    mouseY = drag[3] + (e.clientY - drag[1]) * sensitivity;
    rotation();
  });
  canvas.onpointerup = (e) => {
    if (drag && Math.hypot(startX - e.clientX, startY - e.clientY) < 8) {
      pulse = t;
      rotation();
    }
    drag = null;
  };
  canvas.onpointercancel = canvas.onlostpointercapture = () => (drag = null);
  canvas.addEventListener('keydown', (e) => {
    switch (e.key) {
      case 'ArrowRight':
        mouseX += 0.26;
        break;
      case 'ArrowLeft':
        mouseX -= 0.26;
        break;
      case 'ArrowDown':
        mouseY += 0.26;
        break;
      case 'ArrowUp':
        mouseY -= 0.26;
        break;
      case 'Enter':
        pulse = t;
        break;
      case 'Home':
        mouseX = mouseY = 0;
        break;
      default:
        return;
    }
    e.preventDefault();
    rotation();
  });
  window.addEventListener('pointermove', (e) => {
    if (!visible || drag || paused || e.pointerType !== 'mouse') return;
    wantX = mouseX + 0.21 * (e.clientX / innerWidth - 0.5);
    wantY = mouseY + 0.21 * (e.clientY / innerHeight - 0.5);
  });
  function setExpanded(open) {
    view.classList.toggle('expanded', open);
    expand.title = open ? 'Close 3D view' : 'Expand 3D view';
    expand.setAttribute('aria-label', expand.title);
    expand
      .querySelector('path')
      .setAttribute('d', open ? 'M5 5l14 14m-14 0L19 5' : 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5');
    if (open) {
      view.parentElement.querySelector('.intro').inert = true;
      canvas.focus({ preventScroll: true });
    } else {
      view.parentElement.querySelector('.intro').inert = false;
      expand.focus({ preventScroll: true });
    }
    resize();
  }
  expand.onclick = () => setExpanded(!view.classList.contains('expanded'));
  document.addEventListener('keydown', (e) => {
    if (!view.classList.contains('expanded')) return;
    if (e.key === 'Escape') setExpanded(false);
    if (e.key === 'Tab' && e.target === expand && !e.shiftKey) {
      e.preventDefault();
      canvas.focus();
    }
    if (e.key === 'Tab' && e.target === canvas && e.shiftKey) {
      e.preventDefault();
      expand.focus();
    }
  });
  document.addEventListener('keryx-motion', (e) => {
    paused = e.detail;
    prev = 0;
    dirty = true;
    request();
  });
  paused = document.documentElement.classList.contains('still');
  const enter = !paused;
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    prev = 0;
    request();
  }).observe(view);
  document.addEventListener('visibilitychange', () => {
    prev = 0;
    request();
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    visible = false;
    view.classList.remove('painted');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    render = glScene(gl);
    visible = true;
    resize();
  });
  resize();
})();
