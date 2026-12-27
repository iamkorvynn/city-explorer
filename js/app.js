/* City Explorer — walkable neon city, 12 landmarks (code-only textures, PBR-ish materials, env reflections) */
function startCityExplorer() {
  'use strict';
  var errorBox = document.getElementById('error');
  function showError(msg) { errorBox.style.display = 'block'; errorBox.textContent = msg; }
  window.addEventListener('error', function (e) { showError('Something failed in the city: ' + (e.message || e.type)); });
  window.addEventListener('unhandledrejection', function (e) { showError('Something failed in the city: ' + (e.reason && e.reason.message || e.reason)); });

  /* ---------------- rng / math helpers ---------------- */
  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  var rand = mulberry32(20261227);
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function sstep(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function pick(arr) { return arr[(rand() * arr.length) | 0]; }
  function fmtTime(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function angWrap(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }

  /* ---------------- city layout constants ---------------- */
  var ROADS = [-75, -60, -30, 0, 30, 60, 75];       // road centrelines (both axes)
  var ROAD_W = 12;
  var BLOCKS = [-45, -15, 15, 45];                    // block centres (both axes)
  var BLOCK = 18;                                     // block size
  var BOUND = 80.5;                                   // playable bound
  var colliders = [];                                 // {minX,maxX,minZ,maxZ}
  function addCollider(cx, cz, w, d, h) {
    colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, h: h || 3 });
  }
  function onRoad(x, z) {
    for (var i = 0; i < ROADS.length; i++) {
      if (Math.abs(x - ROADS[i]) < ROAD_W / 2 + 0.4) return true;
      if (Math.abs(z - ROADS[i]) < ROAD_W / 2 + 0.4) return true;
    }
    return false;
  }

  /* ---------------- renderer / quality ---------------- */
  var params = new URLSearchParams(window.location.search);
  var isSoftware = false, rendererName = '';
  try {
    var probe = document.createElement('canvas');
    var pgl = probe.getContext('webgl2') || probe.getContext('webgl');
    var dbg = pgl && pgl.getExtension('WEBGL_debug_renderer_info');
    rendererName = dbg ? String(pgl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    isSoftware = /swiftshader|llvmpipe|software rasterizer/i.test(rendererName);
    // Release the probe context immediately — some mobile GPUs cap live
    // WebGL contexts and a leaked probe can starve the real renderer.
    var lose = pgl && pgl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
  } catch (e) { isSoftware = false; }
  var smallScreen = Math.min(window.innerWidth, window.innerHeight) < 700;
  var isTouch = ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
  var lowQ = isSoftware || params.get('quality') === 'low';
  if (params.get('quality') === 'high') lowQ = false;
  // Bloom (HalfFloat render targets) renders pure black on some real
  // mobile GPUs, so it is desktop-only by default. ?bloom=1 forces it on,
  // ?bloom=0 forces it off. A black-frame check below also auto-disables it.
  var wantBloom = !lowQ && !isTouch && !smallScreen;
  if (params.get('bloom') === '1') wantBloom = !lowQ;
  if (params.get('bloom') === '0') wantBloom = false;
  var renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: !lowQ, powerPreference: 'high-performance' });
  } catch (e) {
    showError('WebGL could not start on this device (' + e.message + '). Try reloading, or open the link in Chrome.');
    var loadEl = document.getElementById('loading');
    if (loadEl) loadEl.querySelector('.s').textContent = 'WebGL could not start — see the message below.';
    return;
  }
  renderer.setPixelRatio(lowQ ? 0.55 : Math.min(window.devicePixelRatio || 1, isTouch ? 1.35 : 1.6));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = !lowQ;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.35;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  document.getElementById('scene').appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', function (e) {
    e.preventDefault();
    showError('The graphics context was lost (GPU reset / out of memory). Reload the page — if it keeps happening, add ?quality=low to the link.');
  });
  renderer.domElement.addEventListener('webglcontextrestored', function () {
    window.location.reload();
  });

  var scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x2a2440, 90, 380);
  var camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.3, 900);
  camera.position.set(40, 26, 60);

  var sun = new THREE.DirectionalLight(0xffb066, 2.6);
  sun.castShadow = !lowQ;
  var shadowSize = smallScreen ? 1536 : 3072;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  sun.shadow.camera.left = -115; sun.shadow.camera.right = 115;
  sun.shadow.camera.top = 115; sun.shadow.camera.bottom = -115;
  sun.shadow.camera.near = 10; sun.shadow.camera.far = 420;
  sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.22; sun.shadow.radius = 4;
  scene.add(sun); scene.add(sun.target);
  var hemi = new THREE.HemisphereLight(0x8fa8d8, 0x3a3040, 0.55);
  scene.add(hemi);
  var amb = new THREE.AmbientLight(0x404860, 0.35);
  scene.add(amb);

  /* ---------------- canvas texture helper ---------------- */
  function canvasTex(w, h, draw) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = lowQ ? 2 : 8;
    return t;
  }
  var softTex = canvasTex(128, 128, function (g) {
    var grad = g.createRadialGradient(64, 64, 2, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.4)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  });

  /* ---------------- 14 Words FX helpers ----------------
     Shared uniforms + shader injections for the guide techniques that were
     missing/weak: true normal maps (Sobel from height), roughness maps,
     Fresnel on glass/wet surfaces, leaf subsurface scattering, contact AO,
     volumetric sun shafts + mist, fountain flow/caustics. Heavy pieces are
     quality-gated; everything degrades to the previous look on lowQ. */
  var fxU = {
    uTime: { value: 0 },
    uSunDirW: { value: new THREE.Vector3(-0.82, 0.14, -0.34).normalize() },
    uSunColW: { value: new THREE.Color(0xffbe78) },
    uSkyColW: { value: new THREE.Color(0xffa95e) },
    uNight: { value: 0.55 },
    uBeam: { value: 0 }
  };
  // Sobel height -> tangent-space normal map (tileable wrap sampling)
  function heightToNormalTex(srcCanvas, strength) {
    var W = srcCanvas.width, H = srcCanvas.height;
    var sg = srcCanvas.getContext('2d');
    var src = sg.getImageData(0, 0, W, H).data;
    var out = document.createElement('canvas'); out.width = W; out.height = H;
    var og = out.getContext('2d');
    var img = og.createImageData(W, H), dst = img.data;
    function hgt(x, y) {
      x = (x + W) % W; y = (y + H) % H;
      return src[(y * W + x) * 4] / 255;
    }
    for (var y = 0; y < H; y++) for (var x = 0; x < W; x++) {
      var dx = (hgt(x - 1, y - 1) + 2 * hgt(x - 1, y) + hgt(x - 1, y + 1))
             - (hgt(x + 1, y - 1) + 2 * hgt(x + 1, y) + hgt(x + 1, y + 1));
      var dy = (hgt(x - 1, y + 1) + 2 * hgt(x, y + 1) + hgt(x + 1, y + 1))
             - (hgt(x - 1, y - 1) + 2 * hgt(x, y - 1) + hgt(x + 1, y - 1));
      var nx = dx * strength, ny = dy * strength, nz = 1;
      var il = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      var o = (y * W + x) * 4;
      dst[o] = (nx * il * 0.5 + 0.5) * 255;
      dst[o + 1] = (ny * il * 0.5 + 0.5) * 255;
      dst[o + 2] = (nz * il * 0.5 + 0.5) * 255;
      dst[o + 3] = 255;
    }
    og.putImageData(img, 0, 0);
    var t = new THREE.CanvasTexture(out);
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = lowQ ? 4 : 8;
    return t;
  }
  // tileable value-noise height canvas (procedural noise, word 2)
  function noiseHeightCanvas(size, cells) {
    var grids = [];
    for (var gi = 0; gi < 4; gi++) {
      var gg = [];
      for (var i = 0; i < (cells << gi) * (cells << gi); i++) gg.push(rand());
      grids.push(gg);
    }
    var grid = grids[0];
    var c = document.createElement('canvas'); c.width = c.height = size;
    var g = c.getContext('2d');
    var img = g.createImageData(size, size);
    var latCells = cells;
    function lat(ix, iy) { return grid[((iy % latCells + latCells) % latCells) * latCells + ((ix % latCells + latCells) % latCells)]; }
    for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
      var v = 0, amp = 0.55, fr = cells / size;
      for (var oct = 0; oct < 4; oct++) {
        grid = grids[oct]; latCells = cells << oct;
        var gx = x * fr, gy = y * fr;
        var ix = Math.floor(gx), iy = Math.floor(gy);
        var fx2 = gx - ix, fy2 = gy - iy;
        var sx = fx2 * fx2 * (3 - 2 * fx2), sy = fy2 * fy2 * (3 - 2 * fy2);
        var top = lat(ix, iy) + (lat(ix + 1, iy) - lat(ix, iy)) * sx;
        var bot = lat(ix, iy + 1) + (lat(ix + 1, iy + 1) - lat(ix, iy + 1)) * sx;
        v += (top + (bot - top) * sy) * amp;
        amp *= 0.5; fr *= 2;
      }
      var o = (y * size + x) * 4;
      var b = Math.max(0, Math.min(255, v * 255));
      img.data[o] = img.data[o + 1] = img.data[o + 2] = b; img.data[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c;
  }
  var detailNormalTex = lowQ ? null : heightToNormalTex(noiseHeightCanvas(256, 8), 1.6);
  if (detailNormalTex) detailNormalTex.repeat.set(60, 60);
  var detailRoughTex = null;
  if (!lowQ) {
    detailRoughTex = new THREE.CanvasTexture(noiseHeightCanvas(256, 6));
    detailRoughTex.colorSpace = THREE.NoColorSpace;
    detailRoughTex.wrapS = detailRoughTex.wrapT = THREE.RepeatWrapping;
    detailRoughTex.repeat.set(60, 60);
  }
  // Fresnel (word 11): grazing-angle sky reflection added as emissive.
  // Works on standard/physical materials incl. instanced meshes.
  function addFresnel(mat, strength, power) {
    if (lowQ) return mat;
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.uSkyColW = fxU.uSkyColW;
      sh.uniforms.uFresnelK = { value: strength };
      sh.vertexShader = 'varying vec3 vFxWPos; varying vec3 vFxWNormal;\n' + sh.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n' +
        '#ifdef USE_INSTANCING\n' +
        ' vFxWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n' +
        ' vFxWNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);\n' +
        '#else\n' +
        ' vFxWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n' +
        ' vFxWNormal = normalize(mat3(modelMatrix) * objectNormal);\n' +
        '#endif');
      sh.fragmentShader = ('varying vec3 vFxWPos; varying vec3 vFxWNormal;' +
        'uniform vec3 uSkyColW; uniform float uFresnelK;\n') + sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n' +
        ' vec3 fxV = normalize(cameraPosition - vFxWPos);\n' +
        ' float fxF = pow(1.0 - clamp(dot(fxV, normalize(vFxWNormal)), 0.0, 1.0), ' + power.toFixed(1) + ');\n' +
        ' totalEmissiveRadiance += uSkyColW * fxF * uFresnelK;');
    };
    mat.customProgramCacheKey = function () { return 'fresnel' + strength + '_' + power; };
    return mat;
  }
  // Subsurface scattering (word 7): leaves glow toward the sun.
  function addLeafSSS(mat) {
    if (lowQ) return mat;
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.uSunDirW = fxU.uSunDirW;
      sh.uniforms.uSunColW = fxU.uSunColW;
      sh.uniforms.uBeam = fxU.uBeam;
      sh.vertexShader = 'varying vec3 vFxWPos;\n' + sh.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n' +
        '#ifdef USE_INSTANCING\n' +
        ' vFxWPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n' +
        '#else\n' +
        ' vFxWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n' +
        '#endif');
      sh.fragmentShader = ('varying vec3 vFxWPos; uniform vec3 uSunDirW;' +
        'uniform vec3 uSunColW; uniform float uBeam;\n') + sh.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n' +
        ' vec3 fxV2 = normalize(vFxWPos - cameraPosition);\n' +
        ' float fxSSS = pow(clamp(dot(fxV2, normalize(uSunDirW)), 0.0, 1.0), 3.0);\n' +
        ' totalEmissiveRadiance += uSunColW * vec3(0.45, 0.7, 0.28) * fxSSS * (0.015 + uBeam * 0.11);');
    };
    mat.customProgramCacheKey = function () { return 'leafSSS'; };
    return mat;
  }

  /* Image-based lighting: a painted gradient sky (blue zenith, warm horizon,
     dark city floor, bright sun blob) PMREM-filtered so car paint, glass and
     puddles pick up believable reflections at every time of day. */
  (function buildEnvironment() {
    try {
      var envTex = canvasTex(512, 256, function (g, W, H) {
        var grad = g.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, '#33508e'); grad.addColorStop(0.34, '#7d94c4');
        grad.addColorStop(0.48, '#e8a06a'); grad.addColorStop(0.52, '#8a5f56');
        grad.addColorStop(0.62, '#3c3644'); grad.addColorStop(1, '#191b22');
        g.fillStyle = grad; g.fillRect(0, 0, W, H);
        // distant tower silhouettes around the horizon band
        for (var i = 0; i < 90; i++) {
          var bw = 6 + rand() * 22, bh = 14 + rand() * 46;
          g.fillStyle = 'rgba(24,26,38,' + (0.5 + rand() * 0.5) + ')';
          g.fillRect(rand() * W, H * 0.52 - bh, bw, bh);
        }
        // sun blob + halo (west)
        var sx = W * 0.72, sy = H * 0.46;
        var sg = g.createRadialGradient(sx, sy, 1, sx, sy, 90);
        sg.addColorStop(0, 'rgba(255,244,214,1)');
        sg.addColorStop(0.12, 'rgba(255,196,120,0.95)');
        sg.addColorStop(0.45, 'rgba(255,150,80,0.35)');
        sg.addColorStop(1, 'rgba(255,140,70,0)');
        g.fillStyle = sg; g.fillRect(sx - 95, sy - 95, 190, 190);
        // cool sky fill opposite the sun
        var cg = g.createRadialGradient(W * 0.2, H * 0.3, 4, W * 0.2, H * 0.3, 130);
        cg.addColorStop(0, 'rgba(170,200,255,0.5)'); cg.addColorStop(1, 'rgba(170,200,255,0)');
        g.fillStyle = cg; g.fillRect(0, 0, W, H * 0.62);
      });
      envTex.mapping = THREE.EquirectangularReflectionMapping;
      var pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromEquirectangular(envTex).texture;
      if ('environmentIntensity' in scene) scene.environmentIntensity = 0.5;
      envTex.dispose(); pmrem.dispose();
    } catch (e) { /* reflections are an enhancement; plain lights still work */ }
  })();

  /* ---------------- sky dome, stars, clouds ---------------- */
  var skyU = {
    topColor: { value: new THREE.Color(0x35477d) },
    midColor: { value: new THREE.Color(0xd96a4e) },
    botColor: { value: new THREE.Color(0xffb066) },
    sunDir: { value: new THREE.Vector3(-0.75, 0.18, -0.35).normalize() },
    sunColor: { value: new THREE.Color(0xffc27d) }
  };
  var sky = new THREE.Mesh(
    new THREE.SphereGeometry(760, 24, 14),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: skyU,
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: [
        'uniform vec3 topColor; uniform vec3 midColor; uniform vec3 botColor;',
        'uniform vec3 sunDir; uniform vec3 sunColor; varying vec3 vDir;',
        'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }',
        'void main(){',
        ' vec3 d = normalize(vDir);',
        ' float h = clamp(d.y, -0.08, 1.0);',
        ' vec3 col = mix(botColor, midColor, smoothstep(0.0, 0.075, h));',
        ' col = mix(col, topColor, smoothstep(0.035, 0.3, h));',
        ' float s = max(dot(d, normalize(sunDir)), 0.0);',
        ' float az = pow(max(dot(normalize(vec3(d.x,0.0,d.z)), normalize(vec3(sunDir.x,0.0,sunDir.z))), 0.0), 3.0);',
        ' col += sunColor * az * exp(-max(h,0.0) * 5.5) * 0.55;',           // warm haze around sun azimuth
        ' col += sunColor * (pow(s, 900.0) * 3.2 + pow(s, 90.0) * 0.85 + pow(s, 7.0) * 0.22);', // disc + halo + scatter
        ' col += (hash(gl_FragCoord.xy) - 0.5) * 0.006;',                    // dither vs banding
        ' gl_FragColor = vec4(col, 1.0);',
        '}'
      ].join('\n')
    })
  );
  scene.add(sky);

  var starGeo = new THREE.BufferGeometry();
  (function () {
    var n = lowQ ? 350 : 900, pos = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) {
      var th = rand() * Math.PI * 2, ph = Math.acos(rand() * 0.92);
      var r = 700;
      pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
      pos[i * 3 + 1] = r * Math.cos(ph) + 10;
      pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  })();
  var starMat = new THREE.PointsMaterial({ color: 0xcfe0ff, size: 1.9, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false });
  scene.add(new THREE.Points(starGeo, starMat));

  var cloudTex = canvasTex(lowQ ? 256 : 512, lowQ ? 128 : 256, function (g, cw, ch) {
    g.scale(cw / 512, ch / 256);
    g.clearRect(0, 0, 512, 256);
    function puff(x, y, r, a, tone) {
      var grad = g.createRadialGradient(x, y - r * 0.25, 1, x, y, r);
      grad.addColorStop(0, 'rgba(' + tone + ',' + a + ')');
      grad.addColorStop(0.65, 'rgba(' + tone + ',' + (a * 0.45) + ')');
      grad.addColorStop(1, 'rgba(' + tone + ',0)');
      g.fillStyle = grad;
      g.beginPath(); g.ellipse(x, y, r * 1.55, r * 0.62, 0, 0, Math.PI * 2); g.fill();
    }
    var i, x, y, r;
    for (i = 0; i < 22; i++) { x = 70 + rand() * 372; y = 118 + rand() * 46; r = 34 + rand() * 62; puff(x, y + 16, r, 0.34, '96,104,138'); }
    for (i = 0; i < 30; i++) { x = 60 + rand() * 392; y = 92 + rand() * 62; r = 26 + rand() * 58; puff(x, y, r, 0.5, '255,255,255'); }
    for (i = 0; i < 16; i++) { x = 90 + rand() * 332; y = 74 + rand() * 40; r = 18 + rand() * 36; puff(x, y, r, 0.55, '255,252,248'); }
  });
  var clouds = [];
  for (var ci = 0; ci < (lowQ ? 8 : 16); ci++) {
    var cm = new THREE.SpriteMaterial({ map: cloudTex, transparent: true, opacity: 0.5, depthWrite: false, fog: false });
    var sp = new THREE.Sprite(cm);
    sp.position.set((rand() - 0.5) * 620, 120 + rand() * 90, (rand() - 0.5) * 620);
    var sc = 130 + rand() * 170;
    sp.scale.set(sc, sc * 0.34, 1);
    sp.userData.speed = 0.7 + rand() * 1.1;
    scene.add(sp); clouds.push(sp);
  }

  /* ---------------- ground (one painted city plan) ---------------- */
  var WORLD = 176; // ground plane size, -88..88
  function w2c(v, size) { return (v + WORLD / 2) / WORLD * size; }
  var puddleMat = null;
  var groundTex = canvasTex((lowQ || smallScreen) ? 2048 : 4096, (lowQ || smallScreen) ? 2048 : 4096, function (g, S) {
    var m = S / WORLD; // px per metre
    function X(v) { return w2c(v, S); }
    function speckle(n, x0, z0, w, d, cols, aMax, sz) {
      for (var i = 0; i < n; i++) {
        g.fillStyle = cols[(rand() * cols.length) | 0];
        g.globalAlpha = 0.12 + rand() * aMax;
        var r = (0.4 + rand()) * (sz || 2.2);
        g.fillRect(X(x0 + rand() * w), X(z0 + rand() * d), r, r * (0.5 + rand()));
      }
      g.globalAlpha = 1;
    }
    // base: city floor under everything (sidewalk slabs sit on top of blocks)
    g.fillStyle = '#565b62'; g.fillRect(0, 0, S, S);
    speckle(lowQ ? 4200 : 9000, -88, -88, 176, 176, ['#4a4f56', '#666c74', '#5d6269', '#71767e'], 0.3, 3);
    function blockFloor(cx, cz, fill) {
      g.fillStyle = fill;
      g.fillRect(X(cx - BLOCK / 2), X(cz - BLOCK / 2), BLOCK * m, BLOCK * m);
    }
    blockFloor(-15, -15, '#3c6034'); blockFloor(15, 15, '#7d766b');
    blockFloor(-45, 15, '#363b42'); blockFloor(45, -15, '#6b5a48');
    // ---- roads: layered asphalt ----
    ROADS.forEach(function (c) {
      g.fillStyle = '#33373f';
      g.fillRect(X(c - ROAD_W / 2), 0, ROAD_W * m, S);
      g.fillRect(0, X(c - ROAD_W / 2), S, ROAD_W * m);
    });
    // large tonal patches / resurfaced strips / utility trenches
    for (var pi = 0; pi < 260; pi++) {
      var vertical = rand() > 0.5, rc = ROADS[(rand() * ROADS.length) | 0];
      var along = -86 + rand() * 172, off = (rand() - 0.5) * (ROAD_W - 3);
      var pw = 2 + rand() * 6, pl = 3 + rand() * 13;
      var tone = 42 + rand() * 26 | 0;
      g.fillStyle = 'rgba(' + tone + ',' + (tone + 3) + ',' + (tone + 9) + ',' + (0.25 + rand() * 0.4) + ')';
      if (vertical) g.fillRect(X(rc + off - pw / 2), X(along), pw * m, pl * m);
      else g.fillRect(X(along), X(rc + off - pw / 2), pl * m, pw * m);
    }
    // tyre-polished dark wheel tracks in each lane
    ROADS.forEach(function (c) {
      [-3.4, -1.7, 1.7, 3.4].forEach(function (off) {
        g.fillStyle = 'rgba(18,20,26,0.20)';
        g.fillRect(X(c + off - 0.42), 0, 0.84 * m, S);
        g.fillRect(0, X(c + off - 0.42), S, 0.84 * m);
      });
    });
    // aggregate speckle on asphalt
    for (var j = 0; j < (lowQ ? 12000 : 26000); j++) {
      var rx = (rand() - 0.5) * WORLD, rz = (rand() - 0.5) * WORLD;
      if (!onRoad(rx, rz)) continue;
      var v = 34 + rand() * 52 | 0;
      g.fillStyle = 'rgba(' + v + ',' + (v + 3) + ',' + (v + 9) + ',' + (0.3 + rand() * 0.5) + ')';
      g.fillRect(X(rx), X(rz), 1.6 + rand() * 2.2, 1.6 + rand() * 2.2);
    }
    // cracks + tar snakes
    g.lineCap = 'round';
    for (var ci = 0; ci < 150; ci++) {
      var cx0 = (rand() - 0.5) * 168, cz0 = (rand() - 0.5) * 168;
      if (!onRoad(cx0, cz0)) continue;
      g.strokeStyle = rand() > 0.45 ? 'rgba(14,15,20,0.55)' : 'rgba(20,21,27,0.8)';
      g.lineWidth = (rand() > 0.45 ? 0.05 : 0.11) * m;
      g.beginPath(); g.moveTo(X(cx0), X(cz0));
      var a = rand() * Math.PI * 2;
      for (var seg = 0; seg < 5; seg++) {
        a += (rand() - 0.5) * 1.1;
        cx0 += Math.cos(a) * (0.7 + rand() * 1.6); cz0 += Math.sin(a) * (0.7 + rand() * 1.6);
        g.lineTo(X(cx0), X(cz0));
      }
      g.stroke();
    }
    // oil stains near intersections
    for (var oi = 0; oi < 90; oi++) {
      var ox = ROADS[(rand() * ROADS.length) | 0] + (rand() - 0.5) * 9;
      var oz = ROADS[(rand() * ROADS.length) | 0] + (rand() - 0.5) * 9;
      var orad = (0.5 + rand() * 1.5) * m;
      var og = g.createRadialGradient(X(ox), X(oz), 1, X(ox), X(oz), orad);
      og.addColorStop(0, 'rgba(10,11,16,0.5)'); og.addColorStop(1, 'rgba(10,11,16,0)');
      g.fillStyle = og;
      g.beginPath(); g.ellipse(X(ox), X(oz), orad, orad * 0.7, rand() * 3, 0, Math.PI * 2); g.fill();
    }
    // ---- painted markings (worn afterwards) ----
    function wornPaint(drawFn) { drawFn(); }
    // centre dashes (worn yellow)
    ROADS.forEach(function (c) {
      for (var d = -86; d < 86; d += 4.6) {
        if (ROADS.some(function (o) { return Math.abs(d + 1.3 - o) < ROAD_W / 2 + 1.8; })) continue;
        g.fillStyle = 'rgba(232,196,92,' + (0.55 + rand() * 0.4) + ')';
        g.fillRect(X(c) - 0.1 * m, X(d), 0.2 * m, 2.5 * m);
        g.fillRect(X(d), X(c) - 0.1 * m, 2.5 * m, 0.2 * m);
      }
      // lane divider dashes
      [-2.55, 2.55].forEach(function (off) {
        for (var d2 = -86; d2 < 86; d2 += 5.2) {
          if (ROADS.some(function (o) { return Math.abs(d2 + 1 - o) < ROAD_W / 2 + 1.8; })) continue;
          g.fillStyle = 'rgba(226,231,238,' + (0.34 + rand() * 0.34) + ')';
          g.fillRect(X(c + off) - 0.07 * m, X(d2), 0.14 * m, 1.9 * m);
          g.fillRect(X(d2), X(c + off) - 0.07 * m, 1.9 * m, 0.14 * m);
        }
      });
    });
    // edge lines
    g.strokeStyle = 'rgba(228,233,240,0.6)'; g.lineWidth = 0.15 * m;
    ROADS.forEach(function (c) {
      [-ROAD_W / 2 + 0.4, ROAD_W / 2 - 0.4].forEach(function (off) {
        g.beginPath(); g.moveTo(X(c + off), 0); g.lineTo(X(c + off), S); g.stroke();
        g.beginPath(); g.moveTo(0, X(c + off)); g.lineTo(S, X(c + off)); g.stroke();
      });
    });
    // crosswalks + stop lines at inner intersections
    [-60, -30, 0, 30, 60].forEach(function (ix) {
      [-60, -30, 0, 30, 60].forEach(function (iz) {
        for (var s2 = -4.7; s2 <= 4.7; s2 += 1.5) {
          g.fillStyle = 'rgba(238,240,244,' + (0.5 + rand() * 0.38) + ')';
          g.fillRect(X(ix + s2 - 0.4), X(iz - ROAD_W / 2 - 2.15), 0.8 * m, 1.75 * m);
          g.fillRect(X(ix + s2 - 0.4), X(iz + ROAD_W / 2 + 0.4), 0.8 * m, 1.75 * m);
          g.fillRect(X(ix - ROAD_W / 2 - 2.15), X(iz + s2 - 0.4), 1.75 * m, 0.8 * m);
          g.fillRect(X(ix + ROAD_W / 2 + 0.4), X(iz + s2 - 0.4), 1.75 * m, 0.8 * m);
        }
        g.fillStyle = 'rgba(238,240,244,0.75)';
        g.fillRect(X(ix - ROAD_W / 2 + 0.3), X(iz - ROAD_W / 2 - 2.75), (ROAD_W / 2 - 0.4) * m, 0.42 * m);
        g.fillRect(X(ix + 0.1), X(iz + ROAD_W / 2 + 2.33), (ROAD_W / 2 - 0.4) * m, 0.42 * m);
      });
    });
    // wear: asphalt-coloured chips eaten into all the paint
    for (var wi = 0; wi < (lowQ ? 4200 : 9000); wi++) {
      var wx = (rand() - 0.5) * WORLD, wz = (rand() - 0.5) * WORLD;
      if (!onRoad(wx, wz)) continue;
      g.fillStyle = 'rgba(48,52,60,' + (0.35 + rand() * 0.5) + ')';
      g.fillRect(X(wx), X(wz), 1.5 + rand() * 3, 1.5 + rand() * 3);
    }
    // manholes + drain grates
    for (var mi = 0; mi < 64; mi++) {
      var mx2 = ROADS[(rand() * ROADS.length) | 0] + (rand() - 0.5) * 8;
      var mz2 = -82 + rand() * 164;
      if (rand() > 0.5) { var tmp = mx2; mx2 = mz2; mz2 = tmp; }
      g.beginPath(); g.arc(X(mx2), X(mz2), 0.42 * m, 0, Math.PI * 2);
      g.fillStyle = '#24272e'; g.fill();
      g.strokeStyle = 'rgba(150,158,170,0.55)'; g.lineWidth = 0.07 * m; g.stroke();
      g.beginPath(); g.arc(X(mx2), X(mz2), 0.27 * m, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(120,128,140,0.4)'; g.stroke();
    }
    ROADS.forEach(function (c) {
      for (var d3 = -78; d3 <= 78; d3 += 15) {
        if (ROADS.some(function (o) { return Math.abs(d3 - o) < 8; })) continue;
        [-ROAD_W / 2 + 0.55, ROAD_W / 2 - 0.55].forEach(function (off) {
          g.fillStyle = '#1e2128';
          g.fillRect(X(c + off - 0.3), X(d3), 0.6 * m, 1.1 * m);
          g.fillRect(X(d3), X(c + off - 0.3), 1.1 * m, 0.6 * m);
          g.fillStyle = 'rgba(160,168,180,0.5)';
          for (var b = 0; b < 4; b++) {
            g.fillRect(X(c + off - 0.3), X(d3 + 0.18 + b * 0.24), 0.6 * m, 0.07 * m);
            g.fillRect(X(d3 + 0.18 + b * 0.24), X(c + off - 0.3), 0.07 * m, 0.6 * m);
          }
        });
      }
    });
  });
  groundTex.anisotropy = renderer.capabilities.getMaxAnisotropy ? Math.min(16, renderer.capabilities.getMaxAnisotropy()) : 8;
  // Roughness map (word 4): dry asphalt/sidewalk matte, damp patches and
  // tyre-polished lanes glossy so they catch sky/neon at grazing angles.
  var groundRoughTex = lowQ ? null : canvasTex(1024, 1024, function (g, S) {
    var m = S / WORLD;
    function X(v) { return w2c(v, S); }
    g.fillStyle = '#e2e2e2'; g.fillRect(0, 0, S, S);            // dry: ~0.89
    ROADS.forEach(function (c) {
      g.fillStyle = '#c4c4c4';                                    // asphalt: ~0.77
      g.fillRect(X(c - ROAD_W / 2), 0, ROAD_W * m, S);
      g.fillRect(0, X(c - ROAD_W / 2), S, ROAD_W * m);
      [-3.4, -1.7, 1.7, 3.4].forEach(function (off) {            // polished wheel tracks
        g.fillStyle = 'rgba(120,120,120,0.55)';
        g.fillRect(X(c + off - 0.42), 0, 0.84 * m, S);
        g.fillRect(0, X(c + off - 0.42), S, 0.84 * m);
      });
    });
    for (var i = 0; i < 420; i++) {                               // damp/wet patches
      var rx = (rand() - 0.5) * WORLD, rz = (rand() - 0.5) * WORLD;
      if (!onRoad(rx, rz)) continue;
      var rr = (0.8 + rand() * 3.2) * m;
      var rg = g.createRadialGradient(X(rx), X(rz), 1, X(rx), X(rz), rr);
      rg.addColorStop(0, 'rgba(38,38,38,' + (0.5 + rand() * 0.45) + ')');   // wet: ~0.15-0.3
      rg.addColorStop(1, 'rgba(38,38,38,0)');
      g.fillStyle = rg;
      g.beginPath(); g.ellipse(X(rx), X(rz), rr, rr * (0.5 + rand() * 0.6), rand() * 3, 0, Math.PI * 2); g.fill();
    }
  });
  if (groundRoughTex) groundRoughTex.colorSpace = THREE.NoColorSpace;
  var ground = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD, WORLD),
    new THREE.MeshStandardMaterial({
      map: groundTex, roughnessMap: groundRoughTex,
      normalMap: detailNormalTex, normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 1, metalness: 0.03, envMapIntensity: 0.5
    })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  // reflective puddle patches on the asphalt (env-mapped, near-mirror)
  (function puddles() {
    puddleMat = addFresnel(new THREE.MeshStandardMaterial({
      color: 0x44546c, roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.35,
      envMapIntensity: 1.9, depthWrite: false
    }), 0.55, 2.6);
    var n = lowQ ? 26 : 52;
    var inst = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 20), puddleMat, n);
    var dummy = new THREE.Object3D();
    for (var i = 0; i < n; i++) {
      var c = ROADS[(rand() * ROADS.length) | 0];
      var along = -80 + rand() * 160, off = (rand() - 0.5) * 8.5;
      var vert = rand() > 0.5;
      dummy.position.set(vert ? c + off : along, 0.02, vert ? along : c + off);
      dummy.rotation.set(-Math.PI / 2, 0, rand() * Math.PI);
      dummy.scale.set(1 + rand() * 2.6, 0.7 + rand() * 1.5, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.renderOrder = 1;
    scene.add(inst);
  })();
  var outerGround = new THREE.Mesh(
    new THREE.PlaneGeometry(1700, 1700),
    new THREE.MeshStandardMaterial({ color: 0x33363f, roughness: 1, envMapIntensity: 0.2 })
  );
  outerGround.rotation.x = -Math.PI / 2;
  outerGround.position.y = -0.08;
  scene.add(outerGround);

  /* ---------------- building facades ----------------
     Each facade tile is 6 bays x 8 floors. Repeat is chosen so a bay is
     always ~3 m and a floor ~3.1 m on every building, whatever its size —
     windows stay real-world sized instead of stretching. Separate emissive
     map (lit windows only) + bump map (recessed windows, slab lines). */
  var facadeMats = [];   // tracked for day/sunset/night emissive intensity
  var glowColorMats = []; // {mat, base} neon-coloured solids scaled by preset
  function shade(hex, f) {
    var n = parseInt(hex.slice(1), 16);
    var r = Math.min(255, ((n >> 16) & 255) * f) | 0;
    var g2 = Math.min(255, ((n >> 8) & 255) * f) | 0;
    var b = Math.min(255, (n & 255) * f) | 0;
    return 'rgb(' + r + ',' + g2 + ',' + b + ')';
  }
  function facadeTextures(style) {
    var cols = 6, rows = 8;
    var bay = lowQ ? 48 : 96;
    var W = cols * bay, H = rows * bay;
    var win = [];
    for (var i = 0; i < cols * rows; i++) {
      var r = rand();
      win.push({
        lit: r < style.lit ? (rand() < 0.72 ? 1 : 2) : 0,   // 1 warm, 2 cool
        bright: 0.55 + rand() * 0.45,
        blind: rand() < 0.34 ? 0.25 + rand() * 0.55 : 0,     // blind coverage
        curtain: rand() < 0.22,
        ac: rand() < 0.16,
        tint: rand()
      });
    }
    function winRect(x, y) {
      var ww = bay * (style.glass ? 0.8 : 0.47), wh = bay * (style.glass ? 0.68 : 0.54);
      return { x: x * bay + (bay - ww) / 2, y: y * bay + bay * 0.17, w: ww, h: wh };
    }
    function drawWindow(g, x, y, mode) { // mode: 'map' | 'emissive' | 'bump'
      var w = win[y * cols + x], R = winRect(x, y);
      if (mode === 'rough') { // glass smooth, frames mid, wall handled by fill
        g.fillStyle = style.glass ? '#2e2e2e' : '#454545';
        g.fillRect(R.x, R.y, R.w, R.h);
        g.fillStyle = '#8a8a8a';
        g.fillRect(R.x + R.w / 2 - 1.5, R.y, 3, R.h);
        g.fillRect(R.x, R.y + R.h * 0.34, R.w, 3);
        return;
      }
      if (mode === 'bump') {
        g.fillStyle = '#4a4a4a'; g.fillRect(R.x, R.y, R.w, R.h);
        g.strokeStyle = '#b4b4b4'; g.lineWidth = 3; g.strokeRect(R.x, R.y, R.w, R.h);
        g.fillStyle = '#8c8c8c';
        g.fillRect(R.x + R.w / 2 - 1.5, R.y, 3, R.h);
        g.fillRect(R.x, R.y + R.h * 0.34, R.w, 3);
        return;
      }
      if (mode === 'emissive') {
        if (!w.lit) return;
        var base = w.lit === 1 ? [255, 186, 110] : [178, 214, 255];
        var grad = g.createLinearGradient(R.x, R.y, R.x, R.y + R.h);
        grad.addColorStop(0, 'rgba(' + base[0] + ',' + base[1] + ',' + base[2] + ',' + (0.95 * w.bright) + ')');
        grad.addColorStop(1, 'rgba(' + (base[0] * 0.82 | 0) + ',' + (base[1] * 0.66 | 0) + ',' + (base[2] * 0.5 | 0) + ',' + (0.8 * w.bright) + ')');
        g.fillStyle = grad; g.fillRect(R.x, R.y, R.w, R.h);
        if (w.blind) { // blinds block the glow in stripes
          g.fillStyle = 'rgba(0,0,0,0.72)';
          for (var by = 0; by < R.h * w.blind; by += 5) g.fillRect(R.x, R.y + by, R.w, 2.6);
        }
        if (w.curtain) {
          g.fillStyle = 'rgba(0,0,0,0.55)';
          g.fillRect(R.x, R.y, R.w * 0.2, R.h); g.fillRect(R.x + R.w * 0.8, R.y, R.w * 0.2, R.h);
        }
        g.fillStyle = 'rgba(0,0,0,0.85)'; // mullions stay dark
        g.fillRect(R.x + R.w / 2 - 1.5, R.y, 3, R.h);
        g.fillRect(R.x, R.y + R.h * 0.34, R.w, 3);
        return;
      }
      // ---- colour map ----
      // recess shadow + frame
      g.fillStyle = 'rgba(0,0,0,0.42)';
      g.fillRect(R.x - 3, R.y - 2, R.w + 6, R.h + 7);
      g.fillStyle = style.trim;
      g.fillRect(R.x - 2.5, R.y - 2.5, R.w + 5, R.h + 5);
      // glass
      var gg = g.createLinearGradient(R.x, R.y, R.x + R.w * 0.7, R.y + R.h);
      if (w.lit === 1) {
        gg.addColorStop(0, shade('#ffd9a3', 0.75 + w.bright * 0.35));
        gg.addColorStop(0.55, shade('#f2a95c', 0.7 + w.bright * 0.35));
        gg.addColorStop(1, shade('#c47a3d', 0.72 + w.bright * 0.3));
      } else if (w.lit === 2) {
        gg.addColorStop(0, shade('#d8ecff', 0.72 + w.bright * 0.32));
        gg.addColorStop(1, shade('#8fb6d9', 0.7 + w.bright * 0.3));
      } else if (style.glass) {
        gg.addColorStop(0, w.tint > 0.5 ? '#7d9fbc' : '#6888a8');
        gg.addColorStop(0.45, '#3d5a76');
        gg.addColorStop(0.62, '#5d7f9e');
        gg.addColorStop(1, '#2c4258');
      } else {
        gg.addColorStop(0, w.tint > 0.5 ? '#5a6b7c' : '#4c5a68');
        gg.addColorStop(0.5, '#2e3947');
        gg.addColorStop(1, '#3d4c5c');
      }
      g.fillStyle = gg; g.fillRect(R.x, R.y, R.w, R.h);
      // interior hint in lit windows: lamp glow + dark furniture block
      if (w.lit) {
        var lg = g.createRadialGradient(R.x + R.w * (0.3 + w.tint * 0.4), R.y + R.h * 0.42, 1,
                                        R.x + R.w * 0.5, R.y + R.h * 0.5, R.w * 0.75);
        lg.addColorStop(0, 'rgba(255,246,220,0.75)'); lg.addColorStop(1, 'rgba(255,246,220,0)');
        g.fillStyle = lg; g.fillRect(R.x, R.y, R.w, R.h);
        g.fillStyle = 'rgba(70,42,26,0.5)';
        g.fillRect(R.x + R.w * 0.12, R.y + R.h * 0.68, R.w * 0.5, R.h * 0.32);
      } else {
        // sky reflection streak
        g.fillStyle = 'rgba(220,236,255,' + (style.glass ? 0.34 : 0.2) + ')';
        g.beginPath();
        g.moveTo(R.x + R.w * 0.08, R.y + R.h); g.lineTo(R.x + R.w * 0.52, R.y);
        g.lineTo(R.x + R.w * 0.78, R.y); g.lineTo(R.x + R.w * 0.34, R.y + R.h);
        g.closePath(); g.fill();
      }
      if (w.blind) {
        g.fillStyle = w.lit ? 'rgba(240,226,200,0.85)' : 'rgba(196,200,206,0.8)';
        g.fillRect(R.x, R.y, R.w, R.h * w.blind);
        g.fillStyle = 'rgba(60,60,66,0.35)';
        for (var by2 = 3; by2 < R.h * w.blind; by2 += 5) g.fillRect(R.x, R.y + by2, R.w, 1.4);
      }
      if (w.curtain) {
        g.fillStyle = w.lit ? 'rgba(214,178,140,0.9)' : 'rgba(150,152,160,0.85)';
        g.fillRect(R.x, R.y, R.w * 0.18, R.h); g.fillRect(R.x + R.w * 0.82, R.y, R.w * 0.18, R.h);
        g.fillStyle = 'rgba(0,0,0,0.18)';
        for (var cx2 = 3; cx2 < R.w * 0.18; cx2 += 5) {
          g.fillRect(R.x + cx2, R.y, 1.6, R.h); g.fillRect(R.x + R.w * 0.82 + cx2, R.y, 1.6, R.h);
        }
      }
      // mullions
      g.fillStyle = style.glass ? 'rgba(24,32,42,0.95)' : shade(style.trim, 0.62);
      g.fillRect(R.x + R.w / 2 - 1.6, R.y, 3.2, R.h);
      g.fillRect(R.x, R.y + R.h * 0.34, R.w, 3);
      if (style.glass) g.fillRect(R.x, R.y + R.h * 0.72, R.w, 2.4);
      // sill + weather stain below
      g.fillStyle = 'rgba(255,255,255,0.28)'; g.fillRect(R.x - 3, R.y + R.h + 2.5, R.w + 6, 2.4);
      var sg2 = g.createLinearGradient(0, R.y + R.h + 4, 0, R.y + R.h + bay * 0.3);
      sg2.addColorStop(0, 'rgba(28,26,24,0.34)'); sg2.addColorStop(1, 'rgba(28,26,24,0)');
      g.fillStyle = sg2; g.fillRect(R.x + 2, R.y + R.h + 4, R.w - 4, bay * 0.3);
      // wall AC unit under some windows
      if (w.ac && !style.glass) {
        var ax = R.x + R.w * 0.18, ay = R.y + R.h + bay * 0.1, aw = R.w * 0.64, ah = bay * 0.17;
        g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(ax + 2, ay + 3, aw, ah);
        g.fillStyle = '#b9bec4'; g.fillRect(ax, ay, aw, ah);
        g.fillStyle = 'rgba(70,76,84,0.8)';
        for (var v = 3; v < ah - 2; v += 4) g.fillRect(ax + 3, ay + v, aw - 6, 1.8);
      }
    }
    var map = canvasTex(W, H, function (g) {
      var grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, shade(style.wall, 1.06)); grad.addColorStop(1, shade(style.wall, 0.9));
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
      // large tonal blotches
      for (var i = 0; i < (lowQ ? 34 : 70); i++) {
        var bx = rand() * W, by = rand() * H, br = 30 + rand() * 130;
        var bg = g.createRadialGradient(bx, by, 1, bx, by, br);
        var dark = rand() > 0.5;
        bg.addColorStop(0, dark ? 'rgba(20,18,16,0.13)' : 'rgba(255,250,240,0.1)');
        bg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = bg; g.fillRect(bx - br, by - br, br * 2, br * 2);
      }
      if (style.kind === 'brick') {
        var bh = bay / 11, bw2 = bay / 3.4;
        for (var ry = 0, row = 0; ry < H; ry += bh, row++) {
          for (var rx = -bw2; rx < W; rx += bw2) {
            g.fillStyle = shade(style.wall, 0.86 + rand() * 0.3);
            g.fillRect(rx + (row % 2) * bw2 / 2 + 1, ry + 1, bw2 - 2, bh - 2);
          }
        }
        g.fillStyle = 'rgba(30,22,18,0.16)'; g.fillRect(0, 0, W, H);
      }
      if (style.kind === 'stone') {
        g.strokeStyle = 'rgba(40,36,30,0.35)'; g.lineWidth = 2;
        for (var sy = 0; sy <= H; sy += bay / 2) { g.beginPath(); g.moveTo(0, sy); g.lineTo(W, sy); g.stroke(); }
        for (var sx = 0; sx <= W; sx += bay) { g.beginPath(); g.moveTo(sx, 0); g.lineTo(sx, H); g.stroke(); }
      }
      if (style.kind === 'concrete') {
        g.strokeStyle = 'rgba(30,32,38,0.28)'; g.lineWidth = 2;
        for (var px = 0; px <= W; px += bay) { g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke(); }
      }
      // fine grain
      for (var n = 0; n < (lowQ ? 1700 : 5200); n++) {
        var v = rand() > 0.5 ? 255 : 0;
        g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + (0.03 + rand() * 0.07) + ')';
        g.fillRect(rand() * W, rand() * H, 1.8, 1.8);
      }
      // piers between bays (light edge / shadow edge)
      for (var pxi = 0; pxi <= cols; pxi++) {
        g.fillStyle = 'rgba(255,255,255,0.13)'; g.fillRect(pxi * bay - 2, 0, 3, H);
        g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(pxi * bay + 1, 0, 4, H);
      }
      // floor slab lines with AO under each slab
      for (var fy = 0; fy <= rows; fy++) {
        g.fillStyle = style.glass ? 'rgba(16,22,30,0.9)' : 'rgba(255,255,255,0.2)';
        g.fillRect(0, fy * bay - 2, W, style.glass ? 5 : 3);
        var ag = g.createLinearGradient(0, fy * bay, 0, fy * bay + bay * 0.16);
        ag.addColorStop(0, 'rgba(0,0,0,0.3)'); ag.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = ag; g.fillRect(0, fy * bay, W, bay * 0.16);
        if (style.glass) { // spandrel panel under each floor of glass
          g.fillStyle = 'rgba(38,56,74,0.85)';
          g.fillRect(0, fy * bay + bay * 0.88, W, bay * 0.12);
        }
      }
      for (var y = 0; y < rows; y++) for (var x = 0; x < cols; x++) drawWindow(g, x, y, 'map');
    });
    var emissiveMap = canvasTex(W, H, function (g) {
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      for (var y = 0; y < rows; y++) for (var x = 0; x < cols; x++) drawWindow(g, x, y, 'emissive');
    });
    var bumpMap = canvasTex(W, H, function (g) {
      g.fillStyle = '#808080'; g.fillRect(0, 0, W, H);
      for (var fy = 0; fy <= rows; fy++) { g.fillStyle = '#5a5a5a'; g.fillRect(0, fy * bay - 2, W, 4); }
      for (var pxi = 0; pxi <= cols; pxi++) { g.fillStyle = '#969696'; g.fillRect(pxi * bay - 2, 0, 4, H); }
      for (var y = 0; y < rows; y++) for (var x = 0; x < cols; x++) drawWindow(g, x, y, 'bump');
    });
    bumpMap.colorSpace = THREE.NoColorSpace;
    // Word 3: true normal map Sobel-derived from the height/bump canvas,
    // so recessed windows, piers and slab lines catch raking sunset light.
    var normalMap = lowQ ? null : heightToNormalTex(bumpMap.image, 2.0);
    // Word 4: roughness map — glass ~0.2, frames ~0.55, wall ~0.88.
    var roughMap = lowQ ? null : canvasTex(W, H, function (g) {
      g.fillStyle = style.glass ? '#4d4d4d' : '#e0e0e0'; g.fillRect(0, 0, W, H);
      for (var i = 0; i < 2600; i++) { // grime roughness variation
        var v = 150 + rand() * 105 | 0;
        g.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',0.25)';
        g.fillRect(rand() * W, rand() * H, 3 + rand() * 9, 3 + rand() * 9);
      }
      for (var y = 0; y < rows; y++) for (var x = 0; x < cols; x++) drawWindow(g, x, y, 'rough');
    });
    if (roughMap) roughMap.colorSpace = THREE.NoColorSpace;
    [map, emissiveMap, bumpMap, normalMap, roughMap].forEach(function (t) {
      if (!t) return;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = lowQ ? 4 : 8;
    });
    return { map: map, emissiveMap: emissiveMap, bumpMap: bumpMap, normalMap: normalMap, roughMap: roughMap, cols: cols, rows: rows, style: style };
  }
  var facadeStyles = [
    { wall: '#a08b74', trim: '#cbb99e', kind: 'stone',    lit: 0.34 },
    { wall: '#8a5a48', trim: '#c9b3a2', kind: 'brick',    lit: 0.36 },
    { wall: '#8d949e', trim: '#c3c9d1', kind: 'concrete', lit: 0.3 },
    { wall: '#46586c', trim: '#22303f', kind: 'glass', glass: true, lit: 0.3 },
    { wall: '#b3a58e', trim: '#d8cbb2', kind: 'stone',    lit: 0.32 },
    { wall: '#5d6b7d', trim: '#2c3846', kind: 'glass', glass: true, lit: 0.34 },
    { wall: '#96685a', trim: '#d0b8a4', kind: 'brick',    lit: 0.38 },
    { wall: '#39485e', trim: '#1d2836', kind: 'glass', glass: true, lit: 0.27 },
    { wall: '#7e8894', trim: '#b4bcc6', kind: 'concrete', lit: 0.33 },
    { wall: '#a68a6d', trim: '#cdb894', kind: 'brick',    lit: 0.35 }
  ];
  var facades = facadeStyles.map(facadeTextures);
  // roof gravel + seams
  var roofTex = canvasTex(256, 256, function (g, W, H) {
    g.fillStyle = '#3a3d44'; g.fillRect(0, 0, W, H);
    for (var i = 0; i < 5200; i++) {
      var v = 42 + rand() * 44 | 0;
      g.fillStyle = 'rgb(' + v + ',' + (v + 2) + ',' + (v + 7) + ')';
      g.fillRect(rand() * W, rand() * H, 2, 2);
    }
    g.strokeStyle = 'rgba(16,17,22,0.7)'; g.lineWidth = 3;
    g.strokeRect(1, 1, W - 2, H - 2);
    g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H); g.stroke();
    for (var s2 = 0; s2 < 8; s2++) {
      g.fillStyle = 'rgba(18,19,24,0.28)';
      g.beginPath(); g.ellipse(rand() * W, rand() * H, 18 + rand() * 42, 12 + rand() * 26, rand() * 3, 0, Math.PI * 2); g.fill();
    }
  });
  roofTex.wrapS = roofTex.wrapT = THREE.RepeatWrapping;
  var roofMat = new THREE.MeshStandardMaterial({ map: roofTex, roughness: 0.98, envMapIntensity: 0.25 });
  var corniceMat = new THREE.MeshStandardMaterial({ color: 0xb8b0a2, roughness: 0.85, envMapIntensity: 0.4 });
  var ventMat = new THREE.MeshStandardMaterial({ color: 0x9aa1ab, roughness: 0.55, metalness: 0.55, envMapIntensity: 0.7 });
  var facadeSharedMats = facades.map(function (facade) {
    var st = facade.style;
    var mat = new THREE.MeshStandardMaterial({
      map: facade.map, emissiveMap: facade.emissiveMap,
      normalMap: facade.normalMap,
      normalScale: new THREE.Vector2(st.glass ? 0.55 : 0.9, st.glass ? 0.55 : 0.9),
      roughnessMap: facade.roughMap,
      emissive: 0xffffff, emissiveIntensity: 0.2,
      roughness: lowQ ? (st.glass ? 0.32 : 0.86) : 1, metalness: st.glass ? 0.25 : 0.04,
      envMapIntensity: st.glass ? 1.3 : 0.5
    });
    if (st.glass) addFresnel(mat, 0.34, 3.0); // word 11: curtain-wall sky sheen
    mat.userData.emissiveScale = 1;
    facadeMats.push(mat);
    return mat;
  });
  // Box with facade UVs scaled so bays are ~3 m and floors ~3.1 m on every
  // face, with a random whole-bay/floor offset for variety.
  function buildingGeometry(w, h, d, facade) {
    var geo = new THREE.BoxGeometry(w, h, d);
    var uv = geo.attributes.uv;
    var baysW = Math.max(2, Math.round(w / 3)), baysD = Math.max(2, Math.round(d / 3));
    var floors = Math.max(2, Math.round(h / 3.1));
    var ox = ((rand() * facade.cols) | 0) / facade.cols;
    var oy = ((rand() * facade.rows) | 0) / facade.rows;
    // face order: +x,-x (width d), +y,-y (roof), +z,-z (width w); 4 verts each
    for (var f = 0; f < 6; f++) {
      if (f === 2 || f === 3) continue;
      var ru = (f < 2 ? baysD : baysW) / facade.cols;
      var rv = floors / facade.rows;
      for (var v = 0; v < 4; v++) {
        var idx = f * 4 + v;
        uv.setXY(idx, uv.getX(idx) * ru + ox, uv.getY(idx) * rv + oy);
      }
    }
    return geo;
  }
  /* ground-floor storefronts: sign band, glazed shopfront, warm interior */
  var shopDefs = [
    ['CAFE LUNA', '#3d2b23', '#ffd9a0'], ['NOODLE BAR', '#40222a', '#ffb03d'],
    ['BOOKS & CO', '#24343c', '#ffe9a8'], ['MART 24H', '#1f3a2e', '#7dffb0'],
    ['BAKERY', '#43301f', '#ffd23e'], ['SALON', '#35243e', '#ff9ad5'],
    ['PHARMACY', '#1e3644', '#7df9ff'], ['PIZZA CO', '#40261c', '#ff8a5c']
  ];
  var shopfronts = shopDefs.map(function (def) {
    var W = lowQ ? 384 : 768, H = lowQ ? 128 : 256, bays = 3, bw = W / bays;
    function draw(g, emissive) {
      g.fillStyle = emissive ? '#000' : def[1]; g.fillRect(0, 0, W, H);
      if (!emissive) { // stone piers + base
        g.fillStyle = 'rgba(255,255,255,0.1)';
        for (var p = 0; p <= bays; p++) g.fillRect(p * bw - 7, 64, 14, H - 64);
        g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, H - 18, W, 18);
      }
      // sign band
      g.fillStyle = emissive ? '#000' : 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, W, 62);
      g.fillStyle = def[2];
      g.shadowColor = def[2]; g.shadowBlur = emissive ? 16 : 10;
      g.font = '800 ' + Math.round(40 * W / 768) + 'px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(def[0], W / 2, 33); g.fillText(def[0], W / 2, 33);
      g.shadowBlur = 0;
      for (var b = 0; b < bays; b++) {
        var x = b * bw + 18, y = 78, w = bw - 36, h = H - y - 20;
        var warm = rand() > 0.3;
        var grad = g.createLinearGradient(x, y, x, y + h);
        if (emissive) {
          grad.addColorStop(0, warm ? 'rgba(255,196,120,0.95)' : 'rgba(170,220,255,0.9)');
          grad.addColorStop(1, warm ? 'rgba(214,130,62,0.85)' : 'rgba(110,160,210,0.8)');
        } else {
          grad.addColorStop(0, warm ? '#f7cf96' : '#b9d9ee');
          grad.addColorStop(0.6, warm ? '#d99a58' : '#7fa8c4');
          grad.addColorStop(1, warm ? '#a96c38' : '#557b99');
        }
        g.fillStyle = grad; g.fillRect(x, y, w, h);
        // interior silhouettes: shelves, counter, hanging lamps, a figure
        g.fillStyle = emissive ? 'rgba(0,0,0,0.55)' : 'rgba(64,38,24,0.62)';
        for (var sh = 0; sh < 3; sh++) g.fillRect(x + 12, y + 26 + sh * 34, w * 0.52, 7);
        for (var it = 0; it < 16; it++) g.fillRect(x + 14 + rand() * (w * 0.5 - 16), y + 12 + rand() * 92, 7, 15);
        g.fillRect(x + w * 0.6, y + h - 42, w * 0.36, 42); // counter
        if (b === 1) { // door in the middle bay
          g.fillStyle = emissive ? 'rgba(0,0,0,0.4)' : 'rgba(30,34,42,0.75)';
          g.fillRect(x + w * 0.38, y + 8, w * 0.24, h - 8);
          g.fillStyle = def[2]; g.fillRect(x + w * 0.56, y + h * 0.52, 4, 22);
        }
        g.fillStyle = emissive ? 'rgba(255,250,230,0.9)' : '#fff3d0';
        [0.25, 0.55, 0.85].forEach(function (fx) {
          g.beginPath(); g.arc(x + w * fx, y + 16, 6, 0, Math.PI * 2); g.fill();
          g.fillRect(x + w * fx - 1, y, 2, 12);
        });
        // mullions + frame + glass streak
        g.fillStyle = emissive ? '#000' : '#22262e';
        g.fillRect(x - 4, y - 4, w + 8, 5); g.fillRect(x - 4, y + h, w + 8, 5);
        g.fillRect(x - 4, y, 5, h); g.fillRect(x + w - 1, y, 5, h);
        g.fillRect(x + w / 3, y, 4, h); g.fillRect(x + 2 * w / 3, y, 4, h);
        g.fillRect(x, y + h * 0.3, w, 4);
        if (!emissive) {
          g.fillStyle = 'rgba(255,255,255,0.22)';
          g.beginPath();
          g.moveTo(x + w * 0.1, y + h); g.lineTo(x + w * 0.42, y);
          g.lineTo(x + w * 0.6, y); g.lineTo(x + w * 0.28, y + h);
          g.closePath(); g.fill();
        }
      }
    }
    var map = canvasTex(W, H, function (g) { draw(g, false); });
    var em = canvasTex(W, H, function (g) { draw(g, true); });
    [map, em].forEach(function (t) { t.wrapS = THREE.RepeatWrapping; t.anisotropy = lowQ ? 4 : 8; });
    return { map: map, emissiveMap: em };
  });
  var shopSharedMats = shopfronts.map(function (shop) {
    var mat = addFresnel(new THREE.MeshStandardMaterial({
      map: shop.map, emissiveMap: shop.emissiveMap,
      emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.42, metalness: 0.1, envMapIntensity: 0.85
    }), 0.3, 3.0);
    mat.userData.emissiveScale = 1.3;
    facadeMats.push(mat);
    return mat;
  });
  function podiumGeometry(w, h, d) {
    var geo = new THREE.BoxGeometry(w, h, d);
    var uv = geo.attributes.uv;
    var ox = ((rand() * 3) | 0) / 3;
    for (var f = 0; f < 6; f++) {
      if (f === 2 || f === 3) continue;
      var faceW = f < 2 ? d : w;
      var rx = Math.max(1, Math.round(faceW / 13.5));
      for (var v = 0; v < 4; v++) {
        var idx = f * 4 + v;
        uv.setXY(idx, uv.getX(idx) * rx + ox, uv.getY(idx));
      }
    }
    return geo;
  }
  var awningTex = canvasTex(256, 128, function (g, W, H) {
    var cols = ['#a63d40', '#e8ddcb', '#2e5d6b', '#e8ddcb', '#b5792e', '#e8ddcb'];
    for (var x = 0, i = 0; x < W; x += 32, i++) { g.fillStyle = cols[i % cols.length]; g.fillRect(x, 0, 32, H); }
    var grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, 'rgba(255,255,255,0.16)'); grad.addColorStop(1, 'rgba(0,0,0,0.3)');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
  });
  awningTex.wrapS = THREE.RepeatWrapping;
  var awningMat = new THREE.MeshStandardMaterial({ map: awningTex, roughness: 0.9, side: THREE.DoubleSide });
  var boxGeoCache = {};
  function boxGeo(w, h, d) {
    var k = w.toFixed(2) + ',' + h.toFixed(2) + ',' + d.toFixed(2);
    if (!boxGeoCache[k]) boxGeoCache[k] = new THREE.BoxGeometry(w, h, d);
    return boxGeoCache[k];
  }
  var beacons = [];
  var aoSkirtMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.FrontSide,
    vertexShader: 'varying vec3 vL; void main(){ vL = position;' +
      ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec3 vL; void main(){' +
      ' float t = clamp((vL.y + 1.3) / 2.6, 0.0, 1.0);' +
      ' float a = pow(1.0 - t, 2.1) * 0.42;' +
      ' gl_FragColor = vec4(vec3(0.012, 0.014, 0.03), a); }'
  });
  function addBuilding(cx, cz, w, d, h, facadeIdx) {
    var fIdx = facadeIdx != null ? facadeIdx : (rand() * facades.length) | 0;
    var facade = facades[fIdx];
    var sideMat = facadeSharedMats[fIdx];
    var mesh = new THREE.Mesh(buildingGeometry(w, h, d, facade),
      [sideMat, sideMat, roofMat, roofMat, sideMat, sideMat]);
    mesh.position.set(cx, h / 2, cz);
    mesh.castShadow = !lowQ; mesh.receiveShadow = true;
    scene.add(mesh);
    addCollider(cx, cz, w, d, h);
    // storefront podium (slightly proud of the tower, same collider)
    if (h > 7) {
      var podH = 3.9;
      var shopMat = shopSharedMats[(rand() * shopSharedMats.length) | 0];
      var pod = new THREE.Mesh(podiumGeometry(w + 0.34, podH, d + 0.34),
        [shopMat, shopMat, corniceMat, corniceMat, shopMat, shopMat]);
      pod.position.set(cx, podH / 2, cz);
      pod.castShadow = !lowQ; pod.receiveShadow = true;
      scene.add(pod);
      var podCap = new THREE.Mesh(boxGeo(w + 0.62, 0.24, d + 0.62), corniceMat);
      podCap.position.set(cx, podH + 0.1, cz);
      scene.add(podCap);
      if (rand() > 0.45) { // striped awning over the front shopfront
        var awn = new THREE.Mesh(boxGeo(w * 0.72, 0.09, 1.5), awningMat);
        awn.position.set(cx, 3.05, cz + d / 2 + 0.85);
        awn.rotation.x = 0.42;
        awn.castShadow = !lowQ;
        scene.add(awn);
      }
    }
    // Word 5: AO skirt — soft darkness climbing the first metres of wall
    if (!lowQ) {
      var skirt = new THREE.Mesh(boxGeo(w + 0.72, 2.6, d + 0.72), aoSkirtMat);
      skirt.position.set(cx, 1.3, cz);
      skirt.renderOrder = 2;
      scene.add(skirt);
    }
    // cornice + inset roof slab
    var cornice = new THREE.Mesh(boxGeo(w + 0.5, 0.42, d + 0.5), corniceMat);
    cornice.position.set(cx, h - 0.12, cz);
    cornice.castShadow = !lowQ;
    scene.add(cornice);
    var roofSlab = new THREE.Mesh(boxGeo(Math.max(1, w - 0.7), 0.3, Math.max(1, d - 0.7)), roofMat);
    roofSlab.position.set(cx, h + 0.12, cz);
    roofSlab.receiveShadow = true;
    scene.add(roofSlab);
    // rooftop clutter: AC units, vents, water tower, mast + beacon
    var units = h > 14 ? 1 + ((rand() * 3) | 0) : (rand() > 0.5 ? 1 : 0);
    for (var u = 0; u < units; u++) {
      var rw = 1.4 + rand() * 2.2, rh = 0.8 + rand() * 0.9;
      var unit = new THREE.Mesh(boxGeo(rw, rh, rw * (0.7 + rand() * 0.6)), ventMat);
      unit.position.set(cx + (rand() - 0.5) * Math.max(0.5, w - rw - 1.6), h + 0.27 + rh / 2,
                        cz + (rand() - 0.5) * Math.max(0.5, d - rw - 1.6));
      unit.rotation.y = (rand() * 4 | 0) * Math.PI / 2;
      unit.castShadow = !lowQ;
      scene.add(unit);
      if (!lowQ && rand() > 0.5) {
        var fan = new THREE.Mesh(new THREE.CylinderGeometry(rw * 0.3, rw * 0.3, 0.14, 14),
          new THREE.MeshStandardMaterial({ color: 0x565d68, roughness: 0.6, metalness: 0.5 }));
        fan.position.set(unit.position.x, h + 0.34 + rh, unit.position.z);
        scene.add(fan);
      }
    }
    if (rand() > 0.55) {
      var vent = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.42, 1.5, 10), ventMat);
      vent.position.set(cx + (rand() - 0.5) * (w - 3), h + 1, cz + (rand() - 0.5) * (d - 3));
      scene.add(vent);
      var ventCap = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.5, 10), ventMat);
      ventCap.position.set(vent.position.x, h + 2, vent.position.z);
      scene.add(ventCap);
    }
    if (h < 30 && rand() > 0.72) { // wooden water tower on older blocks
      var tx = cx + (rand() - 0.5) * (w - 5), tz = cz + (rand() - 0.5) * (d - 5);
      var woodMat = new THREE.MeshStandardMaterial({ color: 0x7a5c42, roughness: 0.95 });
      var tank = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.65, 2.9, 12), woodMat);
      tank.position.set(tx, h + 3.6, tz); tank.castShadow = !lowQ; scene.add(tank);
      var tankRoof = new THREE.Mesh(new THREE.ConeGeometry(1.85, 1.2, 12),
        new THREE.MeshStandardMaterial({ color: 0x4c423a, roughness: 0.9 }));
      tankRoof.position.set(tx, h + 5.65, tz); scene.add(tankRoof);
      [[-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]].forEach(function (o) {
        var leg = new THREE.Mesh(boxGeo(0.18, 2.4, 0.18), woodMat);
        leg.position.set(tx + o[0], h + 1.35, tz + o[1]);
        leg.rotation.z = o[0] * 0.09; leg.rotation.x = -o[1] * 0.09;
        scene.add(leg);
      });
    }
    if (h > 32 && rand() > 0.35) {
      var mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.2, 7.5, 6), ventMat);
      mast.position.set(cx, h + 3.9, cz);
      scene.add(mast);
      var beacon = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8),
        new THREE.MeshBasicMaterial({ color: 0xff2233 }));
      beacon.position.set(cx, h + 7.8, cz);
      beacon.userData.phase = rand() * Math.PI * 2;
      scene.add(beacon); beacons.push(beacon);
      var bGlow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: softTex, color: 0xff3040, transparent: true, opacity: 0.5,
        depthWrite: false, blending: THREE.AdditiveBlending
      }));
      bGlow.scale.set(2.6, 2.6, 1); bGlow.position.copy(beacon.position);
      scene.add(bGlow);
      beacon.userData.glow = bGlow;
    }
    return mesh;
  }
  // distant skyline ring: same facades, hazed by fog, lit windows at night
  (function backdrop() {
    var n = lowQ ? 30 : 54;
    for (var bi = 0; bi < n; bi++) {
      var ang = (bi / n) * Math.PI * 2 + rand() * 0.09;
      var dist = 175 + rand() * 165;
      var bw = 20 + rand() * 30, bh = 26 + rand() * 92, bd = 20 + rand() * 30;
      var fIdx = pick([3, 5, 2, 7]);
      var side = facadeSharedMats[fIdx];
      var bm = new THREE.Mesh(buildingGeometry(bw, bh, bd, facades[fIdx]),
        [side, side, roofMat, roofMat, side, side]);
      bm.position.set(Math.cos(ang) * dist, bh / 2 - 2, Math.sin(ang) * dist);
      bm.rotation.y = rand() * Math.PI;
      scene.add(bm);
    }
  })();

  /* ---------------- neon signs ---------------- */
  var signMats = [];
  var signGlowMats = [];
  function neonSign(text, color, w, h, vertical) {
    var tex = canvasTex(vertical ? (lowQ ? 96 : 160) : (lowQ ? 384 : 640), vertical ? (lowQ ? 384 : 640) : (lowQ ? 96 : 160), function (g, W, H) {
      g.scale(W / (vertical ? 160 : 640), H / (vertical ? 640 : 160));
      W = vertical ? 160 : 640; H = vertical ? 640 : 160;
      g.fillStyle = 'rgba(10,10,20,0.96)'; g.fillRect(0, 0, W, H);
      g.strokeStyle = color; g.lineWidth = 6;
      g.shadowColor = color; g.shadowBlur = 18;
      g.strokeRect(10, 10, W - 20, H - 20);
      g.strokeRect(10, 10, W - 20, H - 20);
      g.fillStyle = '#ffffff';
      g.shadowBlur = 26;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      if (vertical) {
        g.font = '900 76px Arial';
        var letters = text.split('');
        letters.forEach(function (ch, i) {
          g.fillStyle = color;
          g.fillText(ch, W / 2, (i + 0.5) * (H / letters.length));
          g.fillStyle = 'rgba(255,255,255,0.92)';
          g.font = '900 62px Arial';
          g.fillText(ch, W / 2, (i + 0.5) * (H / letters.length));
          g.font = '900 76px Arial';
        });
      } else {
        var size = Math.min(92, (W - 56) / Math.max(1, text.length * 0.6));
        g.font = '900 ' + size + 'px Arial';
        g.fillStyle = color;
        g.fillText(text, W / 2, H / 2 + 3);
        g.fillText(text, W / 2, H / 2 + 3);
        g.fillStyle = 'rgba(255,255,255,0.9)';
        g.font = '900 ' + (size * 0.82) + 'px Arial';
        g.fillText(text, W / 2, H / 2 + 3);
      }
    });
    var mat = new THREE.MeshBasicMaterial({ map: tex });
    signMats.push(mat);
    var group = new THREE.Group();
    var backing = new THREE.Mesh(boxGeo(w + 0.18, h + 0.18, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x171a24, roughness: 0.6, metalness: 0.4 }));
    group.add(backing);
    var face = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    face.position.z = 0.13;
    group.add(face);
    var glowMat = new THREE.SpriteMaterial({
      map: softTex, color: new THREE.Color(color), transparent: true, opacity: 0.34,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    var glow = new THREE.Sprite(glowMat);
    glow.scale.set(w * 1.7, h * 2.1, 1);
    glow.position.z = 0.3;
    group.add(glow);
    signGlowMats.push(glowMat);
    return group;
  }
  var signDefs = [
    ['HOTEL', '#ff2e88', true], ['RAMEN', '#ffb03d', false], ['CINEMA', '#7df9ff', false],
    ['BAR', '#ff3860', true], ['ARCADE', '#b26bff', false], ['COFFEE', '#ffd23e', false],
    ['CLUB NEON', '#ff2e88', false], ['24H MART', '#37e08b', false], ['GYM', '#00c6ff', true],
    ['PIZZA', '#ff7a18', false], ['KARAOKE', '#ff5bd6', false], ['BOOKS', '#ffe9a8', false],
    ['SUSHI', '#ff6b6b', true], ['MOTEL', '#4dd0e1', true], ['DINER', '#ffd23e', false],
    ['TOKYO', '#ff2e88', true]
  ];
  var signIdx = 0;
  function placeSign(x, y, z, rotY) {
    var def = signDefs[signIdx++ % signDefs.length];
    var vertical = def[2];
    var sign = neonSign(def[0], def[1], vertical ? 1.7 : 7.5, vertical ? 7.5 : 1.9, vertical);
    sign.position.set(x, y, z);
    sign.rotation.y = rotY;
    scene.add(sign);
    return sign;
  }

  /* ---------------- build the blocks ---------------- */
  function slabTopTexture(kind) {
    return canvasTex(lowQ ? 384 : 512, lowQ ? 384 : 512, function (g, W, H) {
      g.scale(W / 512, H / 512); W = 512; H = 512;
      var i, x, y;
      if (kind === 'park') {
        g.fillStyle = '#40663a'; g.fillRect(0, 0, W, H);
        for (i = 0; i < 15000; i++) {
          var gv = 52 + rand() * 66 | 0;
          g.fillStyle = 'rgba(' + (gv * 0.55 | 0) + ',' + gv + ',' + (gv * 0.5 | 0) + ',0.8)';
          g.fillRect(rand() * W, rand() * H, 2, 3.4);
        }
        for (i = 0; i < 26; i++) { // worn patches
          g.fillStyle = 'rgba(122,104,66,' + (0.1 + rand() * 0.22) + ')';
          g.beginPath(); g.ellipse(rand() * W, rand() * H, 14 + rand() * 44, 9 + rand() * 26, rand() * 3, 0, Math.PI * 2); g.fill();
        }
        // gravel paths: cross + fountain ring (slab is 19.6 m, centre 256)
        g.strokeStyle = '#a3947c'; g.lineCap = 'round';
        g.lineWidth = 58;
        g.beginPath(); g.moveTo(0, 256); g.lineTo(W, 256); g.moveTo(256, 0); g.lineTo(256, H); g.stroke();
        g.lineWidth = 34;
        g.beginPath(); g.arc(256, 256, 122, 0, Math.PI * 2); g.stroke();
        for (i = 0; i < 5200; i++) {
          var px = rand() * W, py = rand() * H;
          if (Math.abs(py - 256) > 34 && Math.abs(px - 256) > 34 && Math.abs(Math.hypot(px - 256, py - 256) - 122) > 20) continue;
          var pv = 128 + rand() * 60 | 0;
          g.fillStyle = 'rgb(' + pv + ',' + (pv - 12) + ',' + (pv - 34) + ')';
          g.fillRect(px, py, 2.4, 2.4);
        }
        g.strokeStyle = 'rgba(70,60,44,0.55)'; g.lineWidth = 4;
        g.beginPath(); g.arc(256, 256, 140, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.arc(256, 256, 104, 0, Math.PI * 2); g.stroke();
      } else if (kind === 'plaza') {
        g.fillStyle = '#8a8174'; g.fillRect(0, 0, W, H);
        var tile = 64;
        for (y = 0; y < H; y += tile) for (x = 0; x < W; x += tile) {
          g.fillStyle = shade('#8a8174', 0.92 + rand() * 0.16);
          g.fillRect(x + 2, y + 2, tile - 4, tile - 4);
        }
        for (i = 0; i < 7000; i++) {
          var sv = 96 + rand() * 70 | 0;
          g.fillStyle = 'rgba(' + sv + ',' + (sv - 8) + ',' + (sv - 24) + ',0.5)';
          g.fillRect(rand() * W, rand() * H, 2, 2);
        }
        for (var r = 52; r < 250; r += 44) {
          g.beginPath(); g.arc(256, 256, r, 0, Math.PI * 2);
          g.strokeStyle = (r / 44 | 0) % 2 ? 'rgba(66,58,48,0.65)' : 'rgba(216,204,182,0.55)';
          g.lineWidth = 11; g.stroke();
        }
      } else if (kind === 'parking') {
        g.fillStyle = '#363b42'; g.fillRect(0, 0, W, H);
        for (i = 0; i < 11000; i++) {
          var av = 40 + rand() * 46 | 0;
          g.fillStyle = 'rgba(' + av + ',' + (av + 3) + ',' + (av + 9) + ',0.6)';
          g.fillRect(rand() * W, rand() * H, 2, 2);
        }
        // bays: slab spans -54.8..-35.2 x, 5.2..24.8 z around (-45,15)
        g.strokeStyle = 'rgba(238,240,236,0.8)'; g.lineWidth = 4;
        function px2(wx) { return (wx + 54.8) / 19.6 * W; }
        function pz2(wz) { return (wz - 5.2) / 19.6 * H; }
        for (var bx = -53; bx <= -38; bx += 3) {
          g.strokeRect(px2(bx), pz2(7.2), 2.8 / 19.6 * W, 5.4 / 19.6 * H);
          g.strokeRect(px2(bx), pz2(17.4), 2.8 / 19.6 * W, 5.4 / 19.6 * H);
        }
        for (i = 0; i < 26; i++) { // oil stains in bays
          g.fillStyle = 'rgba(12,13,18,' + (0.18 + rand() * 0.3) + ')';
          g.beginPath(); g.ellipse(rand() * W, rand() * H, 9 + rand() * 26, 6 + rand() * 16, rand() * 3, 0, Math.PI * 2); g.fill();
        }
      } else if (kind === 'market') {
        g.fillStyle = '#77644e'; g.fillRect(0, 0, W, H);
        var cw = 42;
        for (y = 0; y < H; y += cw) for (x = 0; x < W; x += cw) {
          g.fillStyle = shade('#77644e', 0.86 + rand() * 0.28);
          g.beginPath();
          g.ellipse(x + cw / 2 + (rand() - 0.5) * 4, y + cw / 2, cw * 0.46, cw * 0.4, 0, 0, Math.PI * 2);
          g.fill();
        }
        for (i = 0; i < 6000; i++) {
          g.fillStyle = 'rgba(40,32,24,' + (0.1 + rand() * 0.25) + ')';
          g.fillRect(rand() * W, rand() * H, 2.2, 2.2);
        }
      } else { // sidewalk paving (tiled, repeats)
        g.fillStyle = '#7c8189'; g.fillRect(0, 0, W, H);
        var t2 = 128;
        for (y = 0; y < H; y += t2) for (x = 0; x < W; x += t2) {
          g.fillStyle = shade('#7c8189', 0.93 + rand() * 0.14);
          g.fillRect(x + 3, y + 3, t2 - 6, t2 - 6);
        }
        for (i = 0; i < 9000; i++) {
          var cv = 92 + rand() * 66 | 0;
          g.fillStyle = 'rgba(' + cv + ',' + (cv + 3) + ',' + (cv + 9) + ',0.55)';
          g.fillRect(rand() * W, rand() * H, 2, 2);
        }
        for (i = 0; i < 16; i++) {
          g.fillStyle = 'rgba(52,54,60,' + (0.08 + rand() * 0.16) + ')';
          g.beginPath(); g.ellipse(rand() * W, rand() * H, 16 + rand() * 52, 10 + rand() * 30, rand() * 3, 0, Math.PI * 2); g.fill();
        }
        g.strokeStyle = 'rgba(38,40,46,0.75)'; g.lineWidth = 5;
        for (var jx = 0; jx <= W; jx += t2) { g.beginPath(); g.moveTo(jx, 0); g.lineTo(jx, H); g.stroke(); }
        for (var jy = 0; jy <= H; jy += t2) { g.beginPath(); g.moveTo(0, jy); g.lineTo(W, jy); g.stroke(); }
      }
    });
  }
  var curbTex = canvasTex(256, 64, function (g, W, H) {
    g.fillStyle = '#6d727b'; g.fillRect(0, 0, W, H);
    for (var i = 0; i < 2200; i++) {
      var v = 84 + rand() * 56 | 0;
      g.fillStyle = 'rgb(' + v + ',' + (v + 3) + ',' + (v + 8) + ')';
      g.fillRect(rand() * W, rand() * H, 2, 2);
    }
    g.fillStyle = 'rgba(255,255,255,0.22)'; g.fillRect(0, 0, W, 5);
    var grad = g.createLinearGradient(0, H * 0.4, 0, H);
    grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(12,12,16,0.55)');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(30,32,38,0.6)';
    for (var x = 0; x <= W; x += 64) g.fillRect(x, 0, 3, H);
  });
  curbTex.wrapS = THREE.RepeatWrapping; curbTex.repeat.set(6, 1);
  var curbMat = new THREE.MeshStandardMaterial({ map: curbTex, roughness: 0.95, envMapIntensity: 0.3 });
  var slabMats = {};
  ['park', 'plaza', 'parking', 'market', 'paving'].forEach(function (kind) {
    var tex = slabTopTexture(kind);
    if (kind === 'paving') { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(5, 5); }
    tex.anisotropy = lowQ ? 4 : 8;
    var slabNormal = null;
    if (detailNormalTex) {
      slabNormal = detailNormalTex.clone();
      slabNormal.repeat.set(9, 9);
      slabNormal.needsUpdate = true;
    }
    slabMats[kind] = new THREE.MeshStandardMaterial({
      map: tex, normalMap: slabNormal,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: kind === 'park' ? 1 : 0.9, envMapIntensity: 0.4
    });
  });
  var specials = { '-15,-15': 'park', '15,15': 'plaza', '-45,15': 'parking', '45,-15': 'market' };
  var landmarkSpots = [[-15, 15], [45, 45], [-45, -45]];
  BLOCKS.forEach(function (bx) {
    BLOCKS.forEach(function (bz) {
      var key = bx + ',' + bz;
      var topMat = slabMats[specials[key] || 'paving'];
      var slab = new THREE.Mesh(boxGeo(BLOCK + 1.6, 0.22, BLOCK + 1.6),
        [curbMat, curbMat, topMat, curbMat, curbMat, curbMat]);
      slab.position.set(bx, 0.11, bz);
      slab.receiveShadow = true;
      scene.add(slab);
      if (specials[key]) return;
      var isLandmark = landmarkSpots.some(function (s) { return s[0] === bx && s[1] === bz; });
      var centreBoost = 1 - Math.hypot(bx, bz) / 95;
      if (isLandmark) {
        var lh = 52 + rand() * 22;
        addBuilding(bx, bz, 13.5, 13.5, lh, pick([3, 5, 7]));
        addBuilding(bx, bz, 9.5, 9.5, lh + 7, 3); // crown step (same footprint centre)
        colliders.pop(); // crown shares the tower collider
        var crownMat = new THREE.MeshBasicMaterial({ color: pick([0xff2e88, 0x00c6ff, 0xb26bff]) });
        var crown = new THREE.Mesh(new THREE.BoxGeometry(9.9, 0.45, 9.9), crownMat);
        crown.position.set(bx, lh + 7.25, bz);
        scene.add(crown);
        glowColorMats.push({ mat: crownMat, base: crownMat.color.clone() });
        placeSign(bx, 9, bz + 6.95, 0);
      } else if (rand() > 0.42) {
        var h = 16 + rand() * 30 * (0.45 + centreBoost);
        var bw3 = 12 + rand() * 3.5, bd3 = 12 + rand() * 3.5;
        var ox3 = (rand() - 0.5) * 2, oz3 = (rand() - 0.5) * 2;
        addBuilding(bx + ox3, bz + oz3, bw3, bd3, h);
        if (rand() > 0.35) placeSign(bx + ox3, 4.9, bz + oz3 + bd3 / 2 + 0.35, 0);
        if (rand() > 0.6) placeSign(bx + ox3 + bw3 / 2 + 0.35, 6.8, bz + oz3, Math.PI / 2);
      } else {
        [-4.6, 4.6].forEach(function (ox) {
          [-4.6, 4.6].forEach(function (oz) {
            var h2 = 9 + rand() * 20 * (0.4 + centreBoost);
            addBuilding(bx + ox, bz + oz, 8.2, 8.2, h2);
          });
        });
        if (rand() > 0.3) placeSign(bx - 4.6, 4.6, bz + 8.95, 0);
        if (rand() > 0.55) placeSign(bx + 8.95, 5.8, bz - 4.6, Math.PI / 2);
      }
    });
  });

  /* ---------------- park fountain / plaza obelisk / market ---------------- */
  var fountainWater, fountainSpray;
  var stoneTex = canvasTex(256, 256, function (g, W, H) {
    g.fillStyle = '#9aa0a8'; g.fillRect(0, 0, W, H);
    for (var y = 0; y < H; y += 42) for (var x = 0; x < W; x += 84) {
      g.fillStyle = shade('#9aa0a8', 0.9 + rand() * 0.18);
      g.fillRect(x + ((y / 42 | 0) % 2) * 42 - 42 + 2, y + 2, 80, 38);
    }
    for (var i = 0; i < 5000; i++) {
      var v = 116 + rand() * 66 | 0;
      g.fillStyle = 'rgba(' + v + ',' + (v + 4) + ',' + (v + 10) + ',0.6)';
      g.fillRect(rand() * W, rand() * H, 2, 2);
    }
  });
  stoneTex.wrapS = stoneTex.wrapT = THREE.RepeatWrapping;
  var stoneMat = new THREE.MeshStandardMaterial({
    map: stoneTex, roughness: 0.8, envMapIntensity: 0.5,
    normalMap: detailNormalTex ? (function () {
      var t = detailNormalTex.clone(); t.repeat.set(3, 3); t.needsUpdate = true; return t;
    })() : null,
    normalScale: new THREE.Vector2(0.45, 0.45)
  });
  var woodMat2 = new THREE.MeshStandardMaterial({ color: 0x7d5a3c, roughness: 0.92 });
  var ironMat = new THREE.MeshStandardMaterial({ color: 0x2e333c, roughness: 0.55, metalness: 0.6, envMapIntensity: 0.7 });
  function makeBench(x, z, rotY) {
    var g = new THREE.Group();
    for (var i = 0; i < 3; i++) {
      var slat = new THREE.Mesh(boxGeo(2.2, 0.07, 0.16), woodMat2);
      slat.position.set(0, 0.48, -0.2 + i * 0.2); g.add(slat);
      var back = new THREE.Mesh(boxGeo(2.2, 0.15, 0.06), woodMat2);
      back.position.set(0, 0.72 + i * 0.2, -0.34 - i * 0.035);
      back.rotation.x = -0.16; g.add(back);
    }
    [-0.95, 0.95].forEach(function (lx) {
      var leg = new THREE.Mesh(boxGeo(0.09, 0.48, 0.55), ironMat);
      leg.position.set(lx, 0.24, 0); g.add(leg);
      var post = new THREE.Mesh(boxGeo(0.09, 0.85, 0.09), ironMat);
      post.position.set(lx, 0.68, -0.36); post.rotation.x = -0.16; g.add(post);
    });
    g.position.set(x, 0.22, z); g.rotation.y = rotY;
    g.traverse(function (o) { if (o.isMesh) o.castShadow = !lowQ; });
    scene.add(g);
    addCollider(x, z, Math.abs(Math.sin(rotY)) > 0.5 ? 0.8 : 2.3, Math.abs(Math.sin(rotY)) > 0.5 ? 2.3 : 0.8, 1);
    return g;
  }
  (function park() {
    var cx = -15, cz = -15;
    var basin = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.95, 0.95, 28), stoneMat);
    basin.position.set(cx, 0.68, cz); basin.castShadow = !lowQ; basin.receiveShadow = true;
    scene.add(basin);
    var rim = new THREE.Mesh(new THREE.TorusGeometry(3.62, 0.17, 10, 36), stoneMat);
    rim.rotation.x = Math.PI / 2; rim.position.set(cx, 1.16, cz);
    scene.add(rim);
    addCollider(cx, cz, 7.6, 7.6, 1.4);
    var waterTex = canvasTex(256, 256, function (g, W, H) {
      g.fillStyle = '#2c6d94'; g.fillRect(0, 0, W, H);
      for (var i = 0; i < 240; i++) {
        g.strokeStyle = 'rgba(190,228,255,' + (0.1 + rand() * 0.3) + ')';
        g.lineWidth = 1.4;
        g.beginPath();
        g.arc(W / 2, H / 2, 8 + rand() * 116, rand() * 6.3, rand() * 6.3 + 0.7);
        g.stroke();
      }
    });
    // Words 8+9+10+11: flow-mapped water with Fresnel sky reflection and
    // animated caustics. True planar reflection would re-render the whole
    // ~1400-draw-call city per frame, so reflection = sky/sun colour by
    // Fresnel angle (honest cheap version, same read at street level).
    var waterMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        uTime: fxU.uTime, uSkyColW: fxU.uSkyColW, uSunColW: fxU.uSunColW,
        uNight: fxU.uNight, uMap: { value: waterTex }
      },
      vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv;' +
        ' vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz;' +
        ' gl_Position = projectionMatrix * viewMatrix * wp; }',
      fragmentShader: [
        'uniform float uTime; uniform vec3 uSkyColW; uniform vec3 uSunColW;',
        'uniform float uNight; uniform sampler2D uMap;',
        'varying vec2 vUv; varying vec3 vW;',
        'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }',
        'float noise(vec2 p){ vec2 i = floor(p), f = fract(p);',
        ' f = f * f * (3.0 - 2.0 * f);',
        ' return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),',
        '            mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }',
        'float caustic(vec2 p, float t){',
        ' float c = 0.0;',
        ' for (int i = 0; i < 3; i++) {',
        '   float fi = float(i);',
        '   vec2 q = p * (2.1 + fi * 1.35) + vec2(t * (0.16 + fi * 0.07), -t * (0.11 + fi * 0.05));',
        '   float n = noise(q) * noise(q * 1.7 - t * 0.13);',
        '   c += pow(1.0 - abs(n * 2.0 - 1.0), 6.0) / (fi + 1.6);',
        ' }',
        ' return c; }',
        'void main(){',
        ' vec2 c = vUv - 0.5;',
        ' float r = length(c) * 2.0;',
        ' float ang = atan(c.y, c.x);',
        // flow mapping: two offset noise copies swirling, blended (no pop)
        ' vec2 flowUv = vec2(ang * 1.6, r * 2.4 - uTime * 0.14);',
        ' float f1 = noise(flowUv * 3.0);',
        ' float f2 = noise(flowUv * 3.0 + vec2(4.7, -uTime * 0.28));',
        ' float flow = mix(f1, f2, 0.5 + 0.5 * sin(uTime * 0.5));',
        ' vec3 deep = mix(vec3(0.035, 0.14, 0.22), vec3(0.012, 0.05, 0.11), uNight);',
        ' vec3 shallow = mix(vec3(0.1, 0.34, 0.46), vec3(0.04, 0.13, 0.24), uNight);',
        ' vec3 col = mix(shallow, deep, smoothstep(0.1, 1.0, r));',
        ' col += (flow - 0.5) * 0.09;',
        // caustics where sun reaches, fading at rim/depth
        ' float ca = caustic(vUv * 7.0, uTime) * (1.0 - r * 0.55) * (1.0 - uNight * 0.75);',
        ' col += uSunColW * ca * 0.5;',
        // foam ring where spray lands + rim foam
        ' float foam = smoothstep(0.06, 0.0, abs(r - 0.62 - 0.05 * sin(ang * 9.0 + uTime * 1.7))) * 0.5',
        '            + smoothstep(0.9, 1.0, r) * (0.25 + 0.35 * noise(vec2(ang * 6.0, uTime * 0.4)));',
        ' col = mix(col, vec3(0.92, 0.97, 1.0), clamp(foam, 0.0, 0.75));',
        // Fresnel sky reflection (grazing = mirror, top-down = see in)
        ' vec3 V = normalize(cameraPosition - vW);',
        ' float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 2.4);',
        ' col = mix(col, uSkyColW * (0.75 + uNight * 0.5), fres * 0.72);',
        // sun glints
        ' float glint = pow(noise(vUv * 26.0 + uTime * 0.7), 9.0);',
        ' col += uSunColW * glint * (1.2 - uNight * 0.7);',
        ' float alpha = 0.9 * smoothstep(1.0, 0.985, r);',
        ' gl_FragColor = vec4(col, alpha);',
        '}'
      ].join('\n')
    });
    fountainWater = new THREE.Mesh(new THREE.CircleGeometry(3.4, 36), waterMat);
    fountainWater.renderOrder = 3;
    // caustics light dancing on the basin floor under the water
    var causticFloor = new THREE.Mesh(new THREE.CircleGeometry(3.38, 36),
      new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { uTime: fxU.uTime, uSunColW: fxU.uSunColW, uNight: fxU.uNight },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv;' +
          ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: [
          'uniform float uTime; uniform vec3 uSunColW; uniform float uNight;',
          'varying vec2 vUv;',
          'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }',
          'float noise(vec2 p){ vec2 i = floor(p), f = fract(p);',
          ' f = f * f * (3.0 - 2.0 * f);',
          ' return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),',
          '            mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }',
          'void main(){',
          ' vec2 p = vUv * 9.0;',
          ' float c = 0.0;',
          ' for (int i = 0; i < 3; i++) {',
          '   float fi = float(i);',
          '   vec2 q = p * (1.0 + fi * 0.6) + vec2(uTime * (0.14 + fi * 0.06), -uTime * 0.1);',
          '   float n = noise(q) * noise(q * 1.8 - uTime * 0.12);',
          '   c += pow(1.0 - abs(n * 2.0 - 1.0), 7.0) / (fi + 1.5);',
          ' }',
          ' float r = length(vUv - 0.5) * 2.0;',
          ' float a = c * (1.0 - r * 0.5) * (1.0 - uNight * 0.8) * 0.55;',
          ' gl_FragColor = vec4(uSunColW, a);',
          '}'
        ].join('\n')
      }));
    causticFloor.rotation.x = -Math.PI / 2;
    causticFloor.position.set(cx, 0.99, cz);
    causticFloor.renderOrder = 2;
    scene.add(causticFloor);
    fountainWater.rotation.x = -Math.PI / 2;
    fountainWater.position.set(cx, 1.02, cz);
    scene.add(fountainWater);
    var pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.52, 2.1, 12), stoneMat);
    pillar.position.set(cx, 1.9, cz); pillar.castShadow = !lowQ; scene.add(pillar);
    var bowl = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 0.45, 0.42, 20), stoneMat);
    bowl.position.set(cx, 3.05, cz); scene.add(bowl);
    var bowlWater = new THREE.Mesh(new THREE.CircleGeometry(1.16, 20), fountainWater.material);
    bowlWater.rotation.x = -Math.PI / 2; bowlWater.position.set(cx, 3.24, cz);
    scene.add(bowlWater);
    var finial = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), stoneMat);
    finial.position.set(cx, 3.62, cz); scene.add(finial);
    var n = lowQ ? 180 : 460, pos = new Float32Array(n * 3), vel = [];
    for (var i = 0; i < n; i++) {
      var a = rand() * Math.PI * 2, sp = 1.1 + rand() * 1.5;
      vel.push({ x: Math.cos(a) * sp, y: 2.6 + rand() * 1.3, z: Math.sin(a) * sp, t: rand() });
      pos[i * 3] = cx; pos[i * 3 + 1] = 3.3; pos[i * 3 + 2] = cz;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    fountainSpray = new THREE.Points(geo, new THREE.PointsMaterial({
      color: 0xcfeaff, size: 0.15, transparent: true, opacity: 0.85,
      map: softTex, depthWrite: false, blending: THREE.AdditiveBlending
    }));
    fountainSpray.userData = { vel: vel, cx: cx, cz: cz };
    scene.add(fountainSpray);
    makeBench(-21, -11, Math.PI * 0.75); makeBench(-9, -11, -Math.PI * 0.75);
    makeBench(-21, -19, Math.PI * 0.25); makeBench(-9, -19, -Math.PI * 0.25);
    makeBench(-15, -21.5, 0); makeBench(-15, -8.5, Math.PI);
  })();
  (function plaza() {
    var cx = 15, cz = 15;
    // stepped plinth + granite obelisk with a neon ring (abstract centrepiece)
    [[5.6, 0.5], [4.5, 0.95], [3.4, 1.4]].forEach(function (step) {
      var s = new THREE.Mesh(boxGeo(step[0], 0.48, step[0]), stoneMat);
      s.position.set(cx, step[1] - 0.02, cz);
      s.castShadow = !lowQ; s.receiveShadow = true;
      scene.add(s);
    });
    addCollider(cx, cz, 5.4, 5.4, 2);
    var granite = new THREE.MeshStandardMaterial({ color: 0x3a404c, roughness: 0.32, metalness: 0.25, envMapIntensity: 1 });
    var obelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 1.05, 7.6, 4), granite);
    obelisk.rotation.y = Math.PI / 4;
    obelisk.position.set(cx, 1.62 + 3.8, cz);
    obelisk.castShadow = !lowQ;
    scene.add(obelisk);
    var cap = new THREE.Mesh(new THREE.ConeGeometry(0.74, 1.15, 4),
      new THREE.MeshStandardMaterial({ color: 0xc9a24d, roughness: 0.3, metalness: 0.85, envMapIntensity: 1.4 }));
    cap.rotation.y = Math.PI / 4;
    cap.position.set(cx, 9.8, cz);
    scene.add(cap);
    var ringMat = new THREE.MeshBasicMaterial({ color: 0x00c6ff });
    var ring = new THREE.Mesh(new THREE.TorusGeometry(1.85, 0.07, 10, 44), ringMat);
    ring.rotation.x = Math.PI / 2 - 0.32;
    ring.position.set(cx, 6.4, cz);
    scene.add(ring);
    glowColorMats.push({ mat: ringMat, base: ringMat.color.clone() });
    var ringGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: softTex, color: 0x00c6ff, transparent: true, opacity: 0.4,
      depthWrite: false, blending: THREE.AdditiveBlending
    }));
    ringGlow.scale.set(6.5, 6.5, 1); ringGlow.position.set(cx, 6.4, cz);
    scene.add(ringGlow);
    signGlowMats.push(ringGlow.material);
    // shallow reflecting pool around the plinth
    var pool = new THREE.Mesh(new THREE.CircleGeometry(4.6, 32),
      addFresnel(new THREE.MeshStandardMaterial({ color: 0x2a4258, roughness: 0.05, metalness: 0.8, envMapIntensity: 1.9, transparent: true, opacity: 0.88 }), 0.6, 2.4));
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(cx, 0.26, cz);
    scene.add(pool);
    makeBench(9.5, 9.5, Math.PI * 0.75); makeBench(20.5, 9.5, -Math.PI * 0.75);
    makeBench(9.5, 20.5, Math.PI * 0.25); makeBench(20.5, 20.5, -Math.PI * 0.25);
    placeSign(cx, 3.4, cz + 8.7, 0);
  })();
  (function market() {
    var cx = 45, cz = -15;
    var awningTints = [0xff8fb8, 0xffc46b, 0x7de8b0, 0x7dd8ff, 0xd0a6ff, 0xffab7a];
    var crateCols = [0xb5792e, 0x8a5a34, 0x6b7d4a, 0xa63d40, 0x3d6b7a];
    var bulbPos = [];
    for (var i = 0; i < 6; i++) {
      var sx = cx - 6.4 + (i % 3) * 6.4, sz = cz + (i < 3 ? -4.6 : 4.6);
      var facing = i < 3 ? 1 : -1;
      var stall = new THREE.Mesh(boxGeo(4.6, 1.05, 3.2), woodMat2);
      stall.position.set(sx, 0.75, sz); stall.castShadow = !lowQ; stall.receiveShadow = true;
      scene.add(stall); addCollider(sx, sz, 4.6, 3.4, 2.6);
      var counter = new THREE.Mesh(boxGeo(4.8, 0.14, 3.5),
        new THREE.MeshStandardMaterial({ color: 0xcbb894, roughness: 0.85 }));
      counter.position.set(sx, 1.34, sz); scene.add(counter);
      // crates of produce on the counter
      for (var cr = 0; cr < 4; cr++) {
        var crate = new THREE.Mesh(boxGeo(0.95, 0.42, 0.95),
          new THREE.MeshStandardMaterial({ color: crateCols[(rand() * crateCols.length) | 0], roughness: 0.95 }));
        crate.position.set(sx - 1.65 + cr * 1.1, 1.62, sz + facing * 0.7);
        crate.rotation.y = (rand() - 0.5) * 0.3;
        scene.add(crate);
        var goods = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 7),
          new THREE.MeshStandardMaterial({ color: pick([0xd94f3d, 0xe8a83c, 0x6fae4e, 0xc93d6e, 0xe8d44d]), roughness: 0.7 }));
        goods.scale.y = 0.55;
        goods.position.set(crate.position.x, 1.88, crate.position.z);
        scene.add(goods);
      }
      [[-2.25, -1.6], [2.25, -1.6], [-2.25, 1.6], [2.25, 1.6]].forEach(function (o) {
        var post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.9, 6), ironMat);
        post.position.set(sx + o[0], 1.67, sz + o[1]);
        scene.add(post);
      });
      var awnMat = awningMat.clone();
      awnMat.color = new THREE.Color(awningTints[i]);
      var awn = new THREE.Mesh(boxGeo(5.3, 0.1, 4.1), awnMat);
      awn.position.set(sx, 3.18, sz); awn.rotation.x = facing * 0.17;
      awn.castShadow = !lowQ;
      scene.add(awn);
      for (var b = 0; b < 7; b++) {
        bulbPos.push([sx - 2.3 + b * 0.77, 2.78 - Math.sin(b / 6 * Math.PI) * 0.16, sz + facing * 1.95]);
      }
    }
    // string lights across the market aisle
    for (var s2 = 0; s2 < 26; s2++) {
      var t = s2 / 25;
      bulbPos.push([cx - 8 + t * 16, 4.1 - Math.sin(t * Math.PI * 4) * 0.35, cz]);
    }
    var bulbGeo = new THREE.BufferGeometry();
    var bp = new Float32Array(bulbPos.length * 3);
    bulbPos.forEach(function (p, i) { bp[i * 3] = p[0]; bp[i * 3 + 1] = p[1]; bp[i * 3 + 2] = p[2]; });
    bulbGeo.setAttribute('position', new THREE.BufferAttribute(bp, 3));
    var bulbMat = new THREE.PointsMaterial({
      color: 0xffd9a0, size: 0.34, map: softTex, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    scene.add(new THREE.Points(bulbGeo, bulbMat));
    signGlowMats.push(bulbMat);
    placeSign(cx, 5.2, cz + 8.7, 0);
  })();

  /* ---------------- trees: alpha-cut foliage cards (instanced) ---------------- */
  var treeSpots = [];
  BLOCKS.forEach(function (bx) {
    BLOCKS.forEach(function (bz) {
      [[-8.6, -8.6], [8.6, -8.6], [-8.6, 8.6], [8.6, 8.6]].forEach(function (o) {
        if (rand() > 0.32) treeSpots.push([bx + o[0], bz + o[1]]);
      });
    });
  });
  [[-20, -20], [-10, -20], [-20, -10], [-10, -10], [-21.5, -15], [-8.5, -15]].forEach(function (p) { treeSpots.push(p); });
  for (var ti = -66; ti <= 66; ti += 12) {
    treeSpots.push([ti + 3, -66.5]); treeSpots.push([ti - 3, 66.5]);
    treeSpots.push([-66.5, ti - 3]); treeSpots.push([66.5, ti + 3]);
  }
  (function trees() {
    // leaf-cluster card: hundreds of small leaves in an irregular crown blob
    var leafTex = canvasTex(lowQ ? 192 : 256, lowQ ? 192 : 256, function (g, W, H) {
      g.scale(W / 256, H / 256); W = 256; H = 256;
      g.clearRect(0, 0, W, H);
      function leaf(x, y, r, tone) {
        g.save();
        g.translate(x, y); g.rotate(rand() * Math.PI);
        g.fillStyle = tone;
        g.beginPath(); g.ellipse(0, 0, r, r * 0.45, 0, 0, Math.PI * 2); g.fill();
        g.restore();
      }
      var i, a, d, x, y;
      // dark inner mass
      for (i = 0; i < (lowQ ? 260 : 420); i++) {
        a = rand() * Math.PI * 2; d = Math.pow(rand(), 0.55) * 104;
        x = 128 + Math.cos(a) * d; y = 128 + Math.sin(a) * d * 0.92;
        leaf(x, y, 7 + rand() * 10, 'rgba(' + (26 + rand() * 22 | 0) + ',' + (62 + rand() * 34 | 0) + ',' + (30 + rand() * 20 | 0) + ',0.95)');
      }
      // mid + sunlit outer leaves
      for (i = 0; i < (lowQ ? 380 : 620); i++) {
        a = rand() * Math.PI * 2; d = 34 + Math.pow(rand(), 0.7) * 86;
        x = 128 + Math.cos(a) * d; y = 122 + Math.sin(a) * d * 0.92;
        var lit = clamp(1 - (y / H), 0, 1);
        leaf(x, y, 5 + rand() * 8,
          'rgba(' + (44 + lit * 74 + rand() * 30 | 0) + ',' + (96 + lit * 66 + rand() * 34 | 0) + ',' + (40 + rand() * 26 | 0) + ',0.96)');
      }
      // sparse twigs poking out
      g.strokeStyle = 'rgba(74,56,40,0.9)'; g.lineWidth = 2.4;
      for (i = 0; i < 26; i++) {
        a = rand() * Math.PI * 2;
        g.beginPath();
        g.moveTo(128 + Math.cos(a) * 40, 140 + Math.sin(a) * 34);
        g.lineTo(128 + Math.cos(a) * (96 + rand() * 26), 128 + Math.sin(a) * (88 + rand() * 24));
        g.stroke();
      }
    });
    leafTex.anisotropy = 4;
    var barkTex = canvasTex(128, 256, function (g, W, H) {
      g.fillStyle = '#5d4632'; g.fillRect(0, 0, W, H);
      for (var i = 0; i < 130; i++) {
        g.strokeStyle = 'rgba(' + (34 + rand() * 40 | 0) + ',' + (26 + rand() * 30 | 0) + ',' + (18 + rand() * 20 | 0) + ',0.85)';
        g.lineWidth = 1.5 + rand() * 3.4;
        var x = rand() * W;
        g.beginPath(); g.moveTo(x, -6);
        g.bezierCurveTo(x + (rand() - 0.5) * 16, H * 0.33, x + (rand() - 0.5) * 16, H * 0.66, x + (rand() - 0.5) * 10, H + 6);
        g.stroke();
      }
      for (var j = 0; j < 1600; j++) {
        g.fillStyle = 'rgba(150,120,90,' + (0.1 + rand() * 0.25) + ')';
        g.fillRect(rand() * W, rand() * H, 2, 3.4);
      }
    });
    barkTex.wrapS = barkTex.wrapT = THREE.RepeatWrapping;
    var n = treeSpots.length;
    var trunk = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.15, 0.3, 2.9, 7),
      new THREE.MeshStandardMaterial({ map: barkTex, roughness: 1, bumpMap: lowQ ? null : barkTex, bumpScale: 0.4 }), n);
    var branches = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.05, 0.11, 1.9, 5),
      new THREE.MeshStandardMaterial({ map: barkTex, roughness: 1 }), n * 3);
    var planter = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.95, 1.05, 0.42, 14), stoneMat, n);
    var soil = new THREE.InstancedMesh(
      new THREE.CircleGeometry(0.88, 14),
      new THREE.MeshStandardMaterial({ color: 0x3a2e22, roughness: 1 }), n);
    var leafMat = addLeafSSS(new THREE.MeshStandardMaterial({
      map: leafTex, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.95,
      envMapIntensity: 0.35
    }));
    var cardGeo = new THREE.PlaneGeometry(3.7, 3.7);
    cardGeo.translate(0, 0.4, 0);
    var tiers = [
      { y: 3.5, s: 1 }, { y: 4.6, s: 0.74 }, { y: 5.5, s: 0.5 }
    ];
    var dummy = new THREE.Object3D(), col = new THREE.Color();
    var scales = treeSpots.map(function () { return 0.82 + rand() * 0.62; });
    var rots = treeSpots.map(function () { return rand() * Math.PI * 2; });
    treeSpots.forEach(function (p, i) {
      var s = scales[i];
      dummy.rotation.set(0, rots[i], 0);
      dummy.position.set(p[0], 0.21, p[1]); dummy.scale.set(1, 1, 1);
      dummy.updateMatrix(); planter.setMatrixAt(i, dummy.matrix);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.position.y = 0.43; dummy.updateMatrix(); soil.setMatrixAt(i, dummy.matrix);
      dummy.rotation.set(0, rots[i], 0);
      dummy.position.set(p[0], 1.45 * s + 0.2, p[1]); dummy.scale.set(s, s, s);
      dummy.updateMatrix(); trunk.setMatrixAt(i, dummy.matrix);
      for (var b = 0; b < 3; b++) {
        var ba = rots[i] + b * 2.1 + rand() * 0.5;
        dummy.position.set(p[0] + Math.cos(ba) * 0.55 * s, (2.9 + 0.75) * s, p[1] + Math.sin(ba) * 0.55 * s);
        dummy.rotation.set(Math.sin(ba) * 0.72, 0, -Math.cos(ba) * 0.72);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix(); branches.setMatrixAt(i * 3 + b, dummy.matrix);
      }
      addCollider(p[0], p[1], 0.6, 0.6, 6);
    });
    tiers.forEach(function (tier) {
      for (var k = 0; k < 3; k++) {
        var cards = new THREE.InstancedMesh(cardGeo, leafMat, n);
        treeSpots.forEach(function (p, i) {
          var s = scales[i] * tier.s;
          dummy.position.set(p[0], tier.y * scales[i] + 0.2, p[1]);
          dummy.rotation.set(0, rots[i] + k * Math.PI / 3, 0);
          dummy.scale.set(s * (1.02 + (i % 5) * 0.06), s * 0.94, s);
          dummy.updateMatrix();
          cards.setMatrixAt(i, dummy.matrix);
          if (i % 11 === 4) col.setHSL(0.07 + (i % 3) * 0.015, 0.62, 0.5); // occasional autumn tree
          else col.setHSL(0.29 + (i % 7) * 0.008, 0.36, 0.44 + (i % 5) * 0.04);
          cards.setColorAt(i, col);
        });
        cards.castShadow = !lowQ;
        cards.customDepthMaterial = new THREE.MeshDepthMaterial({
          depthPacking: THREE.RGBADepthPacking, map: leafTex, alphaTest: 0.42
        });
        scene.add(cards);
      }
    });
    trunk.castShadow = !lowQ;
    planter.receiveShadow = true;
    scene.add(trunk); scene.add(branches); scene.add(planter); scene.add(soil);
  })();

  /* ---------------- street lamps (instanced + glow pools) ---------------- */
  var lampHeadMat, lampPoolMat, lampGlowMat, lampPointsMat;
  (function lamps() {
    var spots = []; // x, z, armAngle (direction the arm reaches, toward road)
    ROADS.forEach(function (c) {
      for (var d = -66; d <= 66; d += 22) {
        if (ROADS.some(function (o) { return Math.abs(d - o) < 9; })) continue;
        spots.push([c - ROAD_W / 2 - 0.75, d, 0]);            // arm +x
        spots.push([c + ROAD_W / 2 + 0.75, d + 11, Math.PI]); // arm -x
        spots.push([d, c - ROAD_W / 2 - 0.75, Math.PI / 2]);  // arm +z (rotY)
        spots.push([d + 11, c + ROAD_W / 2 + 0.75, -Math.PI / 2]);
      }
    });
    var n = spots.length;
    var pole = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.07, 0.14, 6.4, 7), ironMat, n);
    var base = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.26, 0.34, 0.7, 10), ironMat, n);
    var arm = new THREE.InstancedMesh(boxGeo(2.1, 0.09, 0.09), ironMat, n);
    var fixture = new THREE.InstancedMesh(boxGeo(0.85, 0.13, 0.34), ironMat, n);
    lampHeadMat = new THREE.MeshBasicMaterial({ color: 0x8a8f96 });
    var bulb = new THREE.InstancedMesh(new THREE.SphereGeometry(0.17, 10, 8), lampHeadMat, n);
    lampPoolMat = new THREE.MeshBasicMaterial({
      map: softTex, color: 0xffb45e, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    var pool = new THREE.InstancedMesh(new THREE.PlaneGeometry(12.5, 12.5), lampPoolMat, n);
    var dummy = new THREE.Object3D();
    var glowPos = new Float32Array(n * 3);
    spots.forEach(function (p, i) {
      var dx = Math.cos(p[2]), dz = -Math.sin(p[2]);
      // rotY convention: arm box along +x rotated by -angle around Y
      dummy.scale.set(1, 1, 1);
      dummy.rotation.set(0, 0, 0);
      dummy.position.set(p[0], 3.2, p[1]); dummy.updateMatrix();
      pole.setMatrixAt(i, dummy.matrix);
      dummy.position.y = 0.35; dummy.updateMatrix();
      base.setMatrixAt(i, dummy.matrix);
      dummy.rotation.set(0, p[2], 0);
      dummy.position.set(p[0] + dx * 0.95, 6.32, p[1] + dz * 0.95); dummy.updateMatrix();
      arm.setMatrixAt(i, dummy.matrix);
      dummy.position.set(p[0] + dx * 1.95, 6.3, p[1] + dz * 1.95); dummy.updateMatrix();
      fixture.setMatrixAt(i, dummy.matrix);
      dummy.position.y = 6.18; dummy.updateMatrix();
      bulb.setMatrixAt(i, dummy.matrix);
      glowPos[i * 3] = dummy.position.x; glowPos[i * 3 + 1] = 6.18; glowPos[i * 3 + 2] = dummy.position.z;
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.position.set(p[0] + dx * 1.95, 0.05, p[1] + dz * 1.95); dummy.updateMatrix();
      pool.setMatrixAt(i, dummy.matrix);
    });
    pole.castShadow = !lowQ;
    scene.add(pole); scene.add(base); scene.add(arm); scene.add(fixture);
    scene.add(bulb); scene.add(pool);
    var glowGeo = new THREE.BufferGeometry();
    glowGeo.setAttribute('position', new THREE.BufferAttribute(glowPos, 3));
    lampPointsMat = new THREE.PointsMaterial({
      color: 0xffc98a, size: 2.6, map: softTex, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    scene.add(new THREE.Points(glowGeo, lampPointsMat));
    lampGlowMat = lampPoolMat;
  })();

  /* ---------------- traffic lights ---------------- */
  var trafficLights = [];
  (function traffic() {
    [-30, 0, 30].forEach(function (ix) {
      [-30, 0, 30].forEach(function (iz) {
        [[1, 1], [-1, -1]].forEach(function (corner) {
          var x = ix + corner[0] * (ROAD_W / 2 + 0.85);
          var z = iz + corner[1] * (ROAD_W / 2 + 0.85);
          var group = new THREE.Group();
          var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.13, 4.7, 7), ironMat);
          pole.position.y = 2.35; pole.castShadow = !lowQ; group.add(pole);
          var housing = new THREE.Mesh(boxGeo(0.46, 1.32, 0.4),
            new THREE.MeshStandardMaterial({ color: 0x1e222a, roughness: 0.55, metalness: 0.35 }));
          housing.position.y = 5.15; group.add(housing);
          var backplate = new THREE.Mesh(boxGeo(0.58, 1.46, 0.05),
            new THREE.MeshStandardMaterial({ color: 0xd8b62e, roughness: 0.6 }));
          backplate.position.set(0, 5.15, corner[1] > 0 ? 0.2 : -0.2);
          group.add(backplate);
          var faceDir = corner[1] > 0 ? -1 : 1;
          var lamps3 = [];
          [0xff2438, 0xffb03d, 0x2ee06b].forEach(function (c, li) {
            var ly = 5.58 - li * 0.43;
            var lens = new THREE.Mesh(new THREE.CircleGeometry(0.145, 16),
              new THREE.MeshBasicMaterial({ color: 0x222222 }));
            lens.position.set(0, ly, faceDir * 0.21);
            if (faceDir < 0) lens.rotation.y = Math.PI;
            group.add(lens);
            var visor = new THREE.Mesh(boxGeo(0.36, 0.05, 0.34), ironMat);
            visor.position.set(0, ly + 0.17, faceDir * 0.34);
            visor.rotation.x = faceDir * 0.5;
            group.add(visor);
            var glowMat = new THREE.SpriteMaterial({
              map: softTex, color: c, transparent: true, opacity: 0,
              depthWrite: false, blending: THREE.AdditiveBlending
            });
            var glow = new THREE.Sprite(glowMat);
            glow.scale.set(1.15, 1.15, 1);
            glow.position.set(0, ly, faceDir * 0.4);
            group.add(glow);
            lens.userData = { onColor: c, glowMat: glowMat };
            lamps3.push(lens);
          });
          group.position.set(x, 0, z);
          scene.add(group);
          trafficLights.push({ lamps: lamps3, ns: corner[0] > 0 });
          addCollider(x, z, 0.42, 0.42, 5.8);
        });
      });
    });
  })();
  function updateTraffic(t) {
    var cycle = t % 12;
    var nsGreen = cycle < 5, nsAmber = cycle >= 5 && cycle < 6;
    var ewGreen = cycle >= 6 && cycle < 11, ewAmber = cycle >= 11;
    var dim = [0x3a1218, 0x38290f, 0x10301c];
    trafficLights.forEach(function (tl) {
      var green = tl.ns ? nsGreen : ewGreen;
      var amber = tl.ns ? nsAmber : ewAmber;
      var on = [!green && !amber, amber, green];
      tl.lamps.forEach(function (lamp, li) {
        lamp.material.color.setHex(on[li] ? lamp.userData.onColor : dim[li]);
        lamp.userData.glowMat.opacity = on[li] ? 0.55 : 0;
      });
    });
  }

  /* ---------------- street props: bins, hydrants, bus stops ---------------- */
  (function streetProps() {
    var binSpots = [], hydSpots = [];
    BLOCKS.forEach(function (bx) {
      BLOCKS.forEach(function (bz) {
        binSpots.push([bx - 8.9, bz + 5.5], [bx + 8.9, bz - 5.5]);
        hydSpots.push([bx + 8.9, bz + 8.9]);
      });
    });
    var bin = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.34, 0.3, 0.85, 12),
      new THREE.MeshStandardMaterial({ color: 0x2e4a3e, roughness: 0.6, metalness: 0.4 }), binSpots.length);
    var binLid = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.37, 0.37, 0.09, 12), ironMat, binSpots.length);
    var hydBody = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.17, 0.21, 0.62, 10),
      new THREE.MeshStandardMaterial({ color: 0xb03030, roughness: 0.45, metalness: 0.3, envMapIntensity: 0.8 }), hydSpots.length);
    var hydCap = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.18, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xd8b62e, roughness: 0.45, metalness: 0.4 }), hydSpots.length);
    var dummy = new THREE.Object3D();
    binSpots.forEach(function (p, i) {
      dummy.rotation.set(0, rand() * 3, 0); dummy.scale.set(1, 1, 1);
      dummy.position.set(p[0], 0.65, p[1]); dummy.updateMatrix();
      bin.setMatrixAt(i, dummy.matrix);
      dummy.position.y = 1.1; dummy.updateMatrix();
      binLid.setMatrixAt(i, dummy.matrix);
      addCollider(p[0], p[1], 0.7, 0.7, 1.1);
    });
    hydSpots.forEach(function (p, i) {
      dummy.rotation.set(0, rand() * 3, 0); dummy.scale.set(1, 1, 1);
      dummy.position.set(p[0], 0.53, p[1]); dummy.updateMatrix();
      hydBody.setMatrixAt(i, dummy.matrix);
      dummy.position.y = 0.9; dummy.updateMatrix();
      hydCap.setMatrixAt(i, dummy.matrix);
      addCollider(p[0], p[1], 0.5, 0.5, 1);
    });
    scene.add(bin); scene.add(binLid); scene.add(hydBody); scene.add(hydCap);
    // two glass bus-stop shelters
    [[7.4, 44, Math.PI], [-7.4, -44, 0]].forEach(function (def) {
      var g = new THREE.Group();
      var glass = new THREE.MeshStandardMaterial({
        color: 0xa8c8dc, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.32,
        envMapIntensity: 1.6, side: THREE.DoubleSide
      });
      var back = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 2.1), glass);
      back.position.set(0, 1.45, -0.75); g.add(back);
      [-2.2, 2.2].forEach(function (lx) {
        var side = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 2.1), glass);
        side.rotation.y = Math.PI / 2;
        side.position.set(lx, 1.45, 0); g.add(side);
        var post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.7, 7), ironMat);
        post.position.set(lx, 1.35, 0.72); g.add(post);
        var post2 = post.clone(); post2.position.z = -0.75; g.add(post2);
      });
      var roof = new THREE.Mesh(boxGeo(4.9, 0.12, 2),
        new THREE.MeshStandardMaterial({ color: 0x39424f, roughness: 0.5, metalness: 0.5 }));
      roof.position.set(0, 2.72, 0); roof.rotation.x = 0.06;
      roof.castShadow = !lowQ; g.add(roof);
      var seat = new THREE.Mesh(boxGeo(3.8, 0.09, 0.45), woodMat2);
      seat.position.set(0, 0.72, -0.42); g.add(seat);
      var adTex = canvasTex(256, 384, function (gg, W, H) {
        var grad = gg.createLinearGradient(0, 0, 0, H);
        grad.addColorStop(0, '#ff2e88'); grad.addColorStop(1, '#5b2ee5');
        gg.fillStyle = grad; gg.fillRect(0, 0, W, H);
        gg.fillStyle = '#fff'; gg.textAlign = 'center';
        gg.font = '900 54px Arial'; gg.fillText('NEON', W / 2, 110);
        gg.fillText('DISTRICT', W / 2, 172);
        gg.font = '700 30px Arial'; gg.fillText('visit after dark', W / 2, 250);
        gg.beginPath(); gg.arc(W / 2, 322, 34, 0, Math.PI * 2);
        gg.fillStyle = '#ffd23e'; gg.fill();
      });
      var adMat = new THREE.MeshBasicMaterial({ map: adTex });
      signMats.push(adMat);
      var ad = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.75), adMat);
      ad.position.set(1.55, 1.5, -0.72); g.add(ad);
      g.position.set(def[0], 0.22, def[1]);
      g.rotation.y = def[2];
      scene.add(g);
      addCollider(def[0], def[1], 4.8, 1.8, 2.9);
    });
  })();

  /* ---------------- edge barriers + viewing ramps ---------------- */
  (function barriers() {
    var barrierTex = canvasTex(256, 128, function (g, W, H) {
      g.fillStyle = '#b9bec6'; g.fillRect(0, 0, W, H);
      for (var i = 0; i < 4200; i++) {
        var v = 140 + rand() * 70 | 0;
        g.fillStyle = 'rgba(' + v + ',' + (v + 3) + ',' + (v + 8) + ',0.7)';
        g.fillRect(rand() * W, rand() * H, 2.2, 2.2);
      }
      // hazard band
      g.save();
      g.beginPath(); g.rect(0, 10, W, 30); g.clip();
      for (var x = -40; x < W + 40; x += 44) {
        g.fillStyle = '#d8a62e';
        g.beginPath();
        g.moveTo(x, 40); g.lineTo(x + 22, 10); g.lineTo(x + 44, 10); g.lineTo(x + 22, 40);
        g.closePath(); g.fill();
      }
      g.restore();
      g.fillStyle = 'rgba(30,32,38,0.8)'; g.fillRect(0, 40, W, 4);
      var grad = g.createLinearGradient(0, H * 0.55, 0, H);
      grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(16,16,20,0.5)');
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(40,42,48,0.55)';
      for (var s2 = 0; s2 < 12; s2++) g.fillRect(rand() * W, 44 + rand() * 30, 2.4, 26 + rand() * 44);
    });
    barrierTex.wrapS = THREE.RepeatWrapping;
    var mat = new THREE.MeshStandardMaterial({ map: barrierTex, roughness: 0.85, envMapIntensity: 0.35 });
    var stripeMat = new THREE.MeshBasicMaterial({ color: 0xff2e88 });
    glowColorMats.push({ mat: stripeMat, base: stripeMat.color.clone() });
    var seg = 8, spots = [];
    for (var d = -BOUND; d < BOUND; d += seg) {
      spots.push([d + seg / 2, -BOUND - 1.2, 0], [d + seg / 2, BOUND + 1.2, 0],
                 [-BOUND - 1.2, d + seg / 2, 1], [BOUND + 1.2, d + seg / 2, 1]);
    }
    var blocks = new THREE.InstancedMesh(boxGeo(seg - 0.15, 1.05, 0.8), mat, spots.length);
    var strips = new THREE.InstancedMesh(boxGeo(seg - 0.15, 0.09, 0.86), stripeMat, spots.length);
    var dummy = new THREE.Object3D();
    spots.forEach(function (p, i) {
      dummy.rotation.set(0, p[2] ? Math.PI / 2 : 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p[0], 0.52, p[1]); dummy.updateMatrix();
      blocks.setMatrixAt(i, dummy.matrix);
      dummy.position.y = 1.09; dummy.updateMatrix();
      strips.setMatrixAt(i, dummy.matrix);
    });
    blocks.castShadow = !lowQ; blocks.receiveShadow = true;
    scene.add(blocks); scene.add(strips);
  })();
  var ramps = [
    { x: 75, z: 14, dirZ: -1, len: 11, w: 5.4, h: 2.6 },   // east ring road, launch north
    { x: -75, z: -14, dirZ: 1, len: 11, w: 5.4, h: 2.6 }   // west ring road, launch south
  ];
  ramps.forEach(function (r) {
    var geo = new THREE.BufferGeometry();
    var x0 = r.x - r.w / 2, x1 = r.x + r.w / 2;
    var zBase = r.z, zTop = r.z + r.dirZ * r.len;
    var v = new Float32Array([
      x0, 0, zBase, x1, 0, zBase, x1, r.h, zTop,
      x0, 0, zBase, x1, r.h, zTop, x0, r.h, zTop,
      x0, 0, zBase, x0, r.h, zTop, x0, 0, zTop,
      x1, 0, zBase, x1, 0, zTop, x1, r.h, zTop,
      x0, 0, zTop, x0, r.h, zTop, x1, r.h, zTop,
      x0, 0, zTop, x1, r.h, zTop, x1, 0, zTop
    ]);
    geo.setAttribute('position', new THREE.BufferAttribute(v, 3));
    geo.computeVertexNormals();
    var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      color: 0x596273, roughness: 0.65, side: THREE.DoubleSide,
      emissive: 0xff7a18, emissiveIntensity: 0.07
    }));
    mesh.castShadow = !lowQ;
    scene.add(mesh);
    for (var i = 0; i < 4; i++) {
      var t = 0.25 + i * 0.22;
      var arrow = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.5),
        new THREE.MeshBasicMaterial({ color: 0xffd23e, transparent: true, opacity: 0.9 }));
      arrow.position.set(r.x, r.h * t + 0.06, r.z + r.dirZ * r.len * t);
      arrow.rotation.x = -Math.PI / 2 + Math.atan2(r.h, r.len) * r.dirZ;
      if (r.dirZ < 0) arrow.rotation.z = Math.PI;
      scene.add(arrow);
    }
  });
  function rampHeightAt(x, z) {
    for (var i = 0; i < ramps.length; i++) {
      var r = ramps[i];
      if (Math.abs(x - r.x) > r.w / 2) continue;
      var along = (z - r.z) * r.dirZ;
      if (along >= 0 && along <= r.len) return r.h * (along / r.len);
    }
    return 0;
  }

  /* ---------------- cars ----------------
     Bodies are extruded side profiles (hood slope, beltline, trunk) with
     bevelled edges; glass cabin extrusion + painted pillars + roof panel;
     canvas fascia/side textures for grille, lamps, door seams, wheel
     arches and liveries; clearcoat paint over the PMREM environment. */
  var headlightMat = new THREE.MeshBasicMaterial({ color: 0xfff2c8 });
  var taillightMat = new THREE.MeshBasicMaterial({ color: 0xff2438 });
  var tyreMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.95 });
  var glassMat = lowQ
    ? new THREE.MeshStandardMaterial({ color: 0x16222e, roughness: 0.08, metalness: 0.35, envMapIntensity: 1.7 })
    : new THREE.MeshPhysicalMaterial({
        color: 0x16222e, roughness: 0.06, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.08,
        envMapIntensity: 1.7
      });
  addFresnel(glassMat, 0.4, 3.2);
  var chromeMat = new THREE.MeshStandardMaterial({ color: 0xd6dbe2, roughness: 0.18, metalness: 0.95, envMapIntensity: 1.5 });
  var darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x1a1d23, roughness: 0.72, metalness: 0.2, envMapIntensity: 0.6 });
  var glowSpriteMats = [];  // headlight beam pools
  var headGlowMats = [];    // headlight lens glow sprites
  var tailGlowMats = [];
  function extrudeProfile(pts, width, bevel) {
    var shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    var geo = new THREE.ExtrudeGeometry(shape, {
      depth: Math.max(0.1, width - bevel * 2), bevelEnabled: true,
      bevelThickness: bevel, bevelSize: bevel * 0.85, bevelSegments: 2, steps: 1
    });
    geo.rotateY(-Math.PI / 2); // shape x -> world z (front +z), extrusion -> world x
    geo.computeBoundingBox();
    var bb = geo.boundingBox;
    geo.translate(-(bb.min.x + bb.max.x) / 2, 0, 0);
    geo.computeVertexNormals();
    return geo;
  }
  var BODY_PROFILES = {
    sedan: [[-2.24, 0.3], [-2.28, 0.6], [-2.14, 0.84], [-1.5, 0.9], [-0.4, 0.9], [0.72, 0.88],
            [1.35, 0.8], [1.95, 0.68], [2.3, 0.56], [2.34, 0.36], [2.18, 0.22], [-2.05, 0.22]],
    sport: [[-2.28, 0.32], [-2.32, 0.58], [-2.2, 0.8], [-1.45, 0.84], [-0.3, 0.82], [0.85, 0.78],
            [1.55, 0.66], [2.12, 0.52], [2.36, 0.4], [2.34, 0.26], [2.1, 0.18], [-2.08, 0.18]],
    suv: [[-2.26, 0.34], [-2.3, 0.78], [-2.22, 1.0], [-1.2, 1.04], [0.55, 1.02],
          [1.3, 0.94], [1.98, 0.82], [2.3, 0.68], [2.32, 0.4], [2.14, 0.26], [-2.06, 0.26]]
  };
  var CABIN_PROFILES = {
    sedan: [[-1.42, 0.86], [-0.78, 1.34], [0.12, 1.38], [0.82, 0.86]],
    sport: [[-1.3, 0.8], [-0.72, 1.2], [0.05, 1.24], [0.92, 0.76]],
    suv: [[-1.72, 1.0], [-1.35, 1.56], [0.18, 1.6], [0.78, 1.0]]
  };
  var bodyGeos = {}, cabinGeos = {};
  Object.keys(BODY_PROFILES).forEach(function (k) {
    bodyGeos[k] = extrudeProfile(BODY_PROFILES[k], k === 'sport' ? 1.92 : 1.86, 0.07);
    cabinGeos[k] = extrudeProfile(CABIN_PROFILES[k], k === 'suv' ? 1.66 : 1.6, 0.06);
  });
  // wheel: tread + drawn rim cap
  var treadTex = canvasTex(128, 64, function (g, W, H) {
    g.fillStyle = '#17191d'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#0c0d10';
    for (var x = 0; x < W; x += 16) {
      g.save(); g.translate(x, 0); g.transform(1, 0, -0.5, 1, 0, 0);
      g.fillRect(0, -8, 7, H + 16); g.restore();
    }
    g.fillStyle = 'rgba(120,128,140,0.18)';
    g.fillRect(0, 4, W, 3); g.fillRect(0, H - 7, W, 3);
  });
  treadTex.wrapS = THREE.RepeatWrapping; treadTex.repeat.set(6, 1);
  function wheelCapTexture(style) {
    return canvasTex(256, 256, function (g, W, H) {
      var c = W / 2;
      g.fillStyle = '#101216'; g.fillRect(0, 0, W, H);
      g.beginPath(); g.arc(c, c, 126, 0, Math.PI * 2); g.fillStyle = '#1b1e24'; g.fill();
      g.beginPath(); g.arc(c, c, 104, 0, Math.PI * 2); g.fillStyle = '#14161b'; g.fill();
      g.strokeStyle = 'rgba(190,198,210,0.35)'; g.lineWidth = 3;
      g.beginPath(); g.arc(c, c, 112, 0, Math.PI * 2); g.stroke();
      // brake disc
      g.beginPath(); g.arc(c, c, 62, 0, Math.PI * 2); g.fillStyle = '#565d68'; g.fill();
      g.beginPath(); g.arc(c, c, 62, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(20,22,28,0.6)'; g.lineWidth = 8; g.stroke();
      // rim ring + spokes
      var rimCol = style === 'sport' ? '#2b2f38' : '#c8ced8';
      g.beginPath(); g.arc(c, c, 88, 0, Math.PI * 2);
      g.strokeStyle = rimCol; g.lineWidth = 15; g.stroke();
      var spokes = style === 'sport' ? 5 : 7;
      g.fillStyle = rimCol;
      for (var i = 0; i < spokes; i++) {
        var a = i / spokes * Math.PI * 2;
        g.save(); g.translate(c, c); g.rotate(a);
        g.beginPath();
        g.moveTo(-11, -16); g.lineTo(11, -16); g.lineTo(7, -84); g.lineTo(-7, -84);
        g.closePath(); g.fill();
        g.restore();
      }
      g.beginPath(); g.arc(c, c, 24, 0, Math.PI * 2); g.fillStyle = rimCol; g.fill();
      g.beginPath(); g.arc(c, c, 10, 0, Math.PI * 2); g.fillStyle = '#333842'; g.fill();
      if (style === 'sport') {
        g.strokeStyle = '#ff3355'; g.lineWidth = 5;
        g.beginPath(); g.arc(c, c, 97, 0, Math.PI * 2); g.stroke();
      }
    });
  }
  var wheelMats = {};
  ['sedan', 'sport', 'suv'].forEach(function (k) {
    var cap = new THREE.MeshStandardMaterial({ map: wheelCapTexture(k), roughness: 0.5, metalness: 0.55, envMapIntensity: 0.9 });
    wheelMats[k] = [new THREE.MeshStandardMaterial({ map: treadTex, roughness: 0.96 }), cap, cap];
  });
  var wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 22);
  // fascia + side textures
  function fasciaTexture(kind, rear) {
    return canvasTex(512, 144, function (g, W, H) {
      g.clearRect(0, 0, W, H);
      if (!rear) {
        // lower intake + grille
        g.fillStyle = 'rgba(16,18,24,0.96)';
        g.beginPath(); g.roundRect(W * 0.3, H * 0.3, W * 0.4, H * 0.34, 14); g.fill();
        g.fillStyle = 'rgba(190,200,214,0.85)';
        for (var i = 0; i < 4; i++) g.fillRect(W * 0.325, H * (0.36 + i * 0.07), W * 0.35, 3.4);
        g.fillStyle = 'rgba(12,13,18,0.95)';
        g.beginPath(); g.roundRect(W * 0.16, H * 0.72, W * 0.68, H * 0.24, 10); g.fill();
        g.fillStyle = 'rgba(150,160,176,0.5)';
        for (var j = 0; j < 9; j++) g.fillRect(W * (0.2 + j * 0.075), H * 0.75, 4, H * 0.18);
        // headlights with DRL strip + projector lenses
        [0, 1].forEach(function (side) {
          var x = side ? W * 0.735 : W * 0.045, w = W * 0.22;
          var grad = g.createLinearGradient(x, 0, x + w, H * 0.5);
          grad.addColorStop(0, '#e8f2fb'); grad.addColorStop(0.5, '#9fb8cc'); grad.addColorStop(1, '#5d768c');
          g.fillStyle = grad;
          g.beginPath();
          g.moveTo(x, H * 0.42); g.lineTo(x + w * 0.18, H * 0.16);
          g.lineTo(x + w, H * 0.2); g.lineTo(x + w * 0.92, H * 0.5);
          g.lineTo(x + w * 0.1, H * 0.54); g.closePath(); g.fill();
          g.strokeStyle = 'rgba(20,26,34,0.9)'; g.lineWidth = 4; g.stroke();
          g.fillStyle = '#ffffff';
          g.shadowColor = '#cfe8ff'; g.shadowBlur = 12;
          g.fillRect(x + w * 0.08, H * 0.3, w * 0.84, 6);
          g.shadowBlur = 0;
          [0.3, 0.62].forEach(function (fx) {
            g.beginPath(); g.arc(x + w * fx, H * 0.42, 11, 0, Math.PI * 2);
            g.fillStyle = '#2c3e50'; g.fill();
            g.beginPath(); g.arc(x + w * fx - 3, H * 0.42 - 3, 4.4, 0, Math.PI * 2);
            g.fillStyle = '#eaf6ff'; g.fill();
          });
          // fog lamp
          g.beginPath(); g.arc(x + w * 0.32, H * 0.82, 10, 0, Math.PI * 2);
          g.fillStyle = '#dfeaf4'; g.fill();
          g.strokeStyle = '#22262e'; g.lineWidth = 3.4; g.stroke();
        });
      } else {
        // full-width tail light bar + clusters
        g.fillStyle = 'rgba(90,10,20,0.95)';
        g.beginPath(); g.roundRect(W * 0.05, H * 0.2, W * 0.9, H * 0.2, 10); g.fill();
        var grad2 = g.createLinearGradient(0, H * 0.2, 0, H * 0.4);
        grad2.addColorStop(0, '#ff5a68'); grad2.addColorStop(0.5, '#e01430'); grad2.addColorStop(1, '#8c0c20');
        g.fillStyle = grad2;
        g.shadowColor = '#ff2438'; g.shadowBlur = 16;
        g.beginPath(); g.roundRect(W * 0.065, H * 0.245, W * 0.87, H * 0.11, 7); g.fill();
        g.shadowBlur = 0;
        g.fillStyle = 'rgba(255,220,225,0.85)';
        [0.12, 0.82].forEach(function (fx) { g.fillRect(W * fx, H * 0.27, W * 0.055, H * 0.06); });
        g.fillStyle = 'rgba(14,15,20,0.95)';
        g.beginPath(); g.roundRect(W * 0.18, H * 0.74, W * 0.64, H * 0.22, 9); g.fill();
      }
      // number plate
      g.fillStyle = '#eef1f4';
      g.beginPath(); g.roundRect(W * 0.435, H * (rear ? 0.5 : 0.66), W * 0.13, H * 0.2, 5); g.fill();
      g.strokeStyle = '#39404c'; g.lineWidth = 3; g.stroke();
      g.fillStyle = '#22262e'; g.font = '800 21px Arial'; g.textAlign = 'center';
      g.fillText('ND·427', W / 2, H * (rear ? 0.65 : 0.81));
    });
  }
  function sideTexture(kind) {
    return canvasTex(1024, 208, function (g, W, H) {
      g.clearRect(0, 0, W, H);
      function U(z) { return (z + 2.3) / 4.6 * W; }        // u: rear -> front
      function V(y) { return (0.98 - y) / 0.82 * H; }       // v: y 0.98 top, 0.16 bottom
      if (kind === 'taxi') {
        for (var i = 0; i < 22; i++) {
          g.fillStyle = i % 2 ? '#17191f' : '#f2f4f8';
          g.fillRect(U(-1.9) + i * (U(1.5) - U(-1.9)) / 22, V(0.56), (U(1.5) - U(-1.9)) / 22, V(0.44) - V(0.56));
        }
        g.fillStyle = '#17191f'; g.font = '900 54px Arial'; g.textAlign = 'center';
        g.fillText('TAXI', U(-0.2), V(0.62));
      } else if (kind === 'sport') {
        g.fillStyle = 'rgba(10,11,16,0.92)';
        g.fillRect(U(-2.05), V(0.34), U(2.05) - U(-2.05), V(0.16) - V(0.34));
        g.fillStyle = '#7df9ff';
        g.fillRect(U(-2.0), V(0.4), U(1.9) - U(-2.0), 5);
        g.fillStyle = 'rgba(10,11,16,0.85)'; // side vent behind front wheel
        g.beginPath();
        g.moveTo(U(0.72), V(0.72)); g.lineTo(U(1.02), V(0.72)); g.lineTo(U(0.9), V(0.46)); g.lineTo(U(0.66), V(0.46));
        g.closePath(); g.fill();
      } else {
        g.fillStyle = 'rgba(16,18,24,0.55)';
        g.fillRect(U(-2.05), V(0.3), U(2.05) - U(-2.05), V(0.16) - V(0.3));
        g.fillStyle = 'rgba(255,255,255,0.2)';
        g.fillRect(U(-2.0), V(0.62), U(2.0) - U(-2.0), 3.4); // character line
      }
      // door seams + handles
      g.strokeStyle = 'rgba(12,14,20,0.55)'; g.lineWidth = 3.4;
      [0.58, -0.52, -1.62].forEach(function (z) {
        g.beginPath(); g.moveTo(U(z), V(0.9)); g.lineTo(U(z - 0.04), V(0.3)); g.stroke();
      });
      g.fillStyle = 'rgba(20,24,32,0.8)';
      [0.32, -0.78].forEach(function (z) {
        g.beginPath(); g.roundRect(U(z), V(0.8), 44, 9, 4); g.fill();
      });
      // wheel arches (dark wells with a rim highlight)
      [-1.42, 1.42].forEach(function (z) {
        g.beginPath();
        g.arc(U(z), V(0.36), 0.47 / 4.6 * W, Math.PI, 0);
        g.lineTo(U(z) + 0.47 / 4.6 * W, V(0.14));
        g.lineTo(U(z) - 0.47 / 4.6 * W, V(0.14));
        g.closePath();
        g.fillStyle = '#0b0c10'; g.fill();
        g.beginPath();
        g.arc(U(z), V(0.36), 0.47 / 4.6 * W, Math.PI, 0);
        g.strokeStyle = 'rgba(230,238,248,0.34)'; g.lineWidth = 4; g.stroke();
      });
    });
  }
  var fasciaTex = {}, sideTex = {};
  ['sedan', 'sport', 'suv', 'taxi'].forEach(function (k) {
    fasciaTex[k] = { front: fasciaTexture(k, false), rear: fasciaTexture(k, true) };
  });
  var sideTexFlip = {};
  ['generic', 'sport', 'taxi'].forEach(function (k) {
    sideTex[k] = sideTexture(k);
    var flip = sideTex[k].clone(); flip.needsUpdate = true;
    flip.wrapS = THREE.RepeatWrapping; flip.repeat.x = -1;
    sideTexFlip[k] = flip;
  });
  function tubeBetween(a, b, r, mat) {
    var dir = new THREE.Vector3().subVectors(b, a);
    var len = dir.length();
    var mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 7), mat);
    mesh.position.copy(a).addScaledVector(dir, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    return mesh;
  }
  function makeCar(color, opts) {
    opts = opts || {};
    var kind = opts.taxi ? 'sedan' : (opts.kind || 'sedan');
    var livery = opts.taxi ? 'taxi' : kind;
    var group = new THREE.Group();
    var detail = !!(opts.spoiler || opts.taxi);
    var paint = lowQ
      ? new THREE.MeshStandardMaterial({ color: color, roughness: 0.32, metalness: 0.25, envMapIntensity: 1.25 })
      : new THREE.MeshPhysicalMaterial({
          color: color, roughness: 0.34, metalness: 0.12,
          clearcoat: 0.85, clearcoatRoughness: 0.22, envMapIntensity: 1.25
        });
    var body = new THREE.Mesh(bodyGeos[kind], paint);
    body.castShadow = !lowQ; body.receiveShadow = true;
    group.add(body);
    var cabin = new THREE.Mesh(cabinGeos[kind], glassMat);
    cabin.castShadow = !lowQ;
    group.add(cabin);
    // roof panel + pillars
    var roofY = kind === 'suv' ? 1.62 : (kind === 'sport' ? 1.26 : 1.4);
    var roofZ = kind === 'suv' ? -0.58 : -0.33;
    var roofLen = kind === 'suv' ? 1.62 : (kind === 'sport' ? 0.86 : 1.0);
    var roofMatCar = paint;
    var roof = new THREE.Mesh(boxGeo(1.46, 0.08, roofLen), roofMatCar);
    roof.position.set(0, roofY, roofZ);
    roof.castShadow = !lowQ;
    group.add(roof);
    if (opts.taxi) {
      var signTex = canvasTex(256, 96, function (g, W, H) {
        g.fillStyle = '#fff3cf'; g.fillRect(0, 0, W, H);
        g.strokeStyle = '#17191f'; g.lineWidth = 8; g.strokeRect(4, 4, W - 8, H - 8);
        g.fillStyle = '#17191f'; g.font = '900 58px Arial';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('TAXI', W / 2, H / 2 + 2);
      });
      var taxiSignMat = new THREE.MeshBasicMaterial({ map: signTex });
      signMats.push(taxiSignMat);
      var taxiSign = new THREE.Mesh(boxGeo(0.78, 0.3, 0.34),
        [taxiSignMat, taxiSignMat, darkTrimMat, darkTrimMat, taxiSignMat, taxiSignMat]);
      taxiSign.position.set(0, roofY + 0.22, roofZ);
      group.add(taxiSign);
    }
    var beltY = kind === 'suv' ? 1.0 : (kind === 'sport' ? 0.79 : 0.87);
    var aBase = kind === 'suv' ? 0.74 : (kind === 'sport' ? 0.88 : 0.78);
    var aTop = kind === 'suv' ? 0.14 : (kind === 'sport' ? 0.0 : 0.08);
    var cBase = kind === 'suv' ? -1.68 : (kind === 'sport' ? -1.26 : -1.38);
    var cTop = kind === 'suv' ? -1.32 : (kind === 'sport' ? -0.68 : -0.74);
    [-0.79, 0.79].forEach(function (x) {
      group.add(tubeBetween(new THREE.Vector3(x, beltY, aBase), new THREE.Vector3(x * 0.92, roofY - 0.03, aTop), 0.055, paint));
      group.add(tubeBetween(new THREE.Vector3(x, beltY, cBase), new THREE.Vector3(x * 0.92, roofY - 0.03, cTop), 0.07, paint));
      if (detail) {
        var bPillar = new THREE.Mesh(boxGeo(0.05, roofY - beltY, 0.09), darkTrimMat);
        bPillar.position.set(x, (roofY + beltY) / 2, kind === 'suv' ? -0.55 : -0.34);
        group.add(bPillar);
        group.add(tubeBetween(new THREE.Vector3(x, beltY + 0.1, aBase - 0.06),
                                new THREE.Vector3(x * 1.22, beltY + 0.17, aBase - 0.1), 0.03, darkTrimMat));
      }
      var mirror = new THREE.Mesh(boxGeo(0.09, 0.17, 0.3), paint);
      mirror.position.set(x * 1.26, beltY + 0.18, aBase - 0.12);
      group.add(mirror);
    });
    // fascia + side detail planes
    var frontZ = kind === 'sport' ? 2.35 : 2.33;
    var fasciaF = new THREE.Mesh(new THREE.PlaneGeometry(1.74, 0.52),
      new THREE.MeshStandardMaterial({ map: fasciaTex[livery].front, transparent: true, roughness: 0.4, metalness: 0.2, envMapIntensity: 0.9, polygonOffset: true, polygonOffsetFactor: -1 }));
    fasciaF.position.set(0, 0.5, frontZ);
    fasciaF.rotation.x = -0.1;
    group.add(fasciaF);
    var fasciaR = new THREE.Mesh(new THREE.PlaneGeometry(1.74, 0.52),
      new THREE.MeshStandardMaterial({ map: fasciaTex[livery].rear, transparent: true, roughness: 0.4, metalness: 0.2, envMapIntensity: 0.9, polygonOffset: true, polygonOffsetFactor: -1 }));
    fasciaR.position.set(0, kind === 'suv' ? 0.62 : 0.56, -2.3);
    fasciaR.rotation.y = Math.PI;
    group.add(fasciaR);
    var sideKind = (livery === 'sedan' || livery === 'suv') ? 'generic' : livery;
    [1, -1].forEach(function (side) {
      var tex = side > 0 ? sideTex[sideKind] : sideTexFlip[sideKind];
      var panel = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 0.82),
        new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.42, metalness: 0.12, envMapIntensity: 1, polygonOffset: true, polygonOffsetFactor: -1 }));
      panel.position.set(side * 0.945, 0.57, 0);
      panel.rotation.y = side * Math.PI / 2;
      group.add(panel);
    });
    // exhausts
    (detail ? (kind === 'sport' ? [-0.58, 0.58] : [0.58]) : []).forEach(function (x) {
      var ex = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.22, 10), chromeMat);
      ex.rotation.x = Math.PI / 2;
      ex.position.set(x, 0.24, -2.32);
      group.add(ex);
    });
    if (opts.spoiler) {
      var wingMat = new THREE.MeshStandardMaterial({ color: 0x14161c, roughness: 0.42, metalness: 0.3, envMapIntensity: 0.9 });
      var wing = new THREE.Mesh(boxGeo(1.86, 0.07, 0.44), wingMat);
      wing.position.set(0, 1.06, -2.2); wing.rotation.x = 0.1;
      wing.castShadow = !lowQ;
      group.add(wing);
      [-0.92, 0.92].forEach(function (x) {
        var plate = new THREE.Mesh(boxGeo(0.05, 0.3, 0.5), wingMat);
        plate.position.set(x, 1.0, -2.2); group.add(plate);
      });
      [-0.62, 0.62].forEach(function (x) {
        group.add(tubeBetween(new THREE.Vector3(x, 0.8, -2.05), new THREE.Vector3(x, 1.04, -2.24), 0.045, wingMat));
      });
      // twin racing stripes over hood / roof / trunk
      var stripeMatCar = new THREE.MeshStandardMaterial({ color: 0xd7e3ee, roughness: 0.35, metalness: 0.4, envMapIntensity: 1.1 });
      [[1.42, 0.7, 1.45, -0.15], [-1.82, 0.855, 0.9, 0.04]].forEach(function (seg) {
        [-0.14, 0.14].forEach(function (x) {
          var stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.15, seg[2]), stripeMatCar);
          stripe.rotation.x = -Math.PI / 2 + seg[3];
          stripe.position.set(x, seg[1], seg[0]);
          group.add(stripe);
        });
      });
    }
    // wheels (pivot steers, inner group spins)
    var wheels = [];
    [[-0.84, 1.42], [0.84, 1.42], [-0.84, -1.42], [0.84, -1.42]].forEach(function (p) {
      var pivot = new THREE.Group();
      pivot.position.set(p[0], 0.36, p[1]);
      var spin = new THREE.Group();
      var wheel = new THREE.Mesh(wheelGeo, wheelMats[kind]);
      wheel.rotation.z = Math.PI / 2;
      spin.add(wheel);
      pivot.add(spin);
      group.add(pivot);
      wheels.push({ pivot: pivot, wheel: spin, front: p[1] > 0 });
    });
    // lamp glow sprites
    (detail ? [-0.66, 0.66] : []).forEach(function (x) {
      var hgMat = new THREE.SpriteMaterial({
        map: softTex, color: 0xffeec4, transparent: true, opacity: 0.25,
        depthWrite: false, blending: THREE.AdditiveBlending
      });
      var hg = new THREE.Sprite(hgMat);
      hg.scale.set(0.85, 0.55, 1);
      hg.position.set(x, 0.58, frontZ + 0.08);
      group.add(hg);
      headGlowMats.push(hgMat);
    });
    var tgMat = new THREE.SpriteMaterial({
      map: softTex, color: 0xff3048, transparent: true, opacity: 0.3,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    var tg = new THREE.Sprite(tgMat);
    tg.scale.set(2.1, 0.62, 1);
    tg.position.set(0, kind === 'suv' ? 0.78 : 0.7, -2.38);
    group.add(tg);
    tailGlowMats.push(tgMat);
    if (opts.underglow) {
      var ugMat = new THREE.MeshBasicMaterial({
        map: softTex, color: opts.underglow, transparent: true, opacity: 0.5,
        depthWrite: false, blending: THREE.AdditiveBlending
      });
      var ug = new THREE.Mesh(new THREE.PlaneGeometry(4.4, 6.6), ugMat);
      ug.rotation.x = -Math.PI / 2;
      ug.position.y = 0.05;
      group.add(ug);
    }
    // headlight beam pool (fake, additive)
    var beamMat = new THREE.MeshBasicMaterial({
      map: softTex, color: 0xffe9b0, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    var beam = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 11.5), beamMat);
    beam.rotation.x = -Math.PI / 2;
    beam.position.set(0, 0.07, 7.6);
    group.add(beam);
    beamMat.userData.mesh = beam;
    glowSpriteMats.push(beamMat);
    group.userData.wheels = wheels;
    group.userData.beamMat = beamMat;
    scene.add(group);
    return group;
  }

  /* rounded-rectangle loop path (for traffic + train) */
  function rectPath(cx, cz, hx, hz, r) {
    var segs = [];
    function line(x0, z0, x1, z1) {
      var len = Math.hypot(x1 - x0, z1 - z0);
      segs.push({ type: 'l', x0: x0, z0: z0, x1: x1, z1: z1, len: len });
    }
    function arc(ccx, ccz, a0, a1) {
      segs.push({ type: 'a', cx: ccx, cz: ccz, r: r, a0: a0, a1: a1, len: Math.abs(a1 - a0) * r });
    }
    // counter-clockwise when viewed with +x right, +z down-screen (heading math below)
    line(cx - hx + r, cz - hz, cx + hx - r, cz - hz);
    arc(cx + hx - r, cz - hz + r, -Math.PI / 2, 0);
    line(cx + hx, cz - hz + r, cx + hx, cz + hz - r);
    arc(cx + hx - r, cz + hz - r, 0, Math.PI / 2);
    line(cx + hx - r, cz + hz, cx - hx + r, cz + hz);
    arc(cx - hx + r, cz + hz - r, Math.PI / 2, Math.PI);
    line(cx - hx, cz + hz - r, cx - hx, cz - hz + r);
    arc(cx - hx + r, cz - hz + r, Math.PI, Math.PI * 1.5);
    var total = segs.reduce(function (s, g) { return s + g.len; }, 0);
    return {
      total: total,
      at: function (d) {
        d = ((d % total) + total) % total;
        for (var i = 0; i < segs.length; i++) {
          var g = segs[i];
          if (d <= g.len) {
            var t = g.len === 0 ? 0 : d / g.len;
            if (g.type === 'l') {
              return {
                x: lerp(g.x0, g.x1, t), z: lerp(g.z0, g.z1, t),
                heading: Math.atan2(g.x1 - g.x0, g.z1 - g.z0)
              };
            }
            var a = lerp(g.a0, g.a1, t);
            var x = g.cx + Math.cos(a) * g.r, z = g.cz + Math.sin(a) * g.r;
            // tangent for increasing angle
            var tx = -Math.sin(a), tz = Math.cos(a);
            return { x: x, z: z, heading: Math.atan2(tx, tz) };
          }
          d -= g.len;
        }
        return { x: cx, z: cz, heading: 0 };
      }
    };
  }

  /* civilian traffic */
  var civilians = [];
  (function trafficCars() {
    var colors = [0xb9bfc9, 0x7e2a30, 0x2e4f73, 0xd6d0c2, 0x39594a, 0x8a8f96, 0x4a4458, 0x23272f, 0x9a5a34, 0x5d6d7a, 0x6e1f24, 0x2f3e50];
    var loops = [];
    BLOCKS.forEach(function (bx) {
      BLOCKS.forEach(function (bz) { loops.push(rectPath(bx, bz, 13.4, 13.4, 6.5)); });
    });
    loops.push(rectPath(0, 0, 75, 75, 16));       // ring road (outer lane-ish)
    loops.push(rectPath(0, 0, 71.6, 71.6, 14));
    var count = lowQ ? 9 : 16;
    for (var i = 0; i < count; i++) {
      var loop = loops[(rand() * loops.length) | 0];
      var isTaxi = i % 7 === 3;
      var mesh = isTaxi ? makeCar(0xe8b62e, { taxi: true })
        : makeCar(pick(colors), { kind: rand() > 0.62 ? 'suv' : 'sedan' });
      civilians.push({
        mesh: mesh, loop: loop, d: rand() * loop.total,
        speed: 8.5 + rand() * 4.5, baseSpeed: 0, x: 0, z: 0, heading: 0,
        nearCooldown: 0, honkCooldown: rand() * 8
      });
      civilians[i].baseSpeed = civilians[i].speed;
      for (var guard = 0; guard < 8; guard++) {
        var ip = loop.at(civilians[i].d);
        if (Math.hypot(ip.x - 0, ip.z - 38) > 17) break;
        civilians[i].d += 41;
      }
    }
    // parked cars in the lot
    for (var p = 0; p < 7; p++) {
      var px = -51.5 + p * 3, pz = p % 2 ? 20.1 : 9.9;
      if (p === 3) continue;
      var parked = makeCar(pick(colors), { kind: rand() > 0.6 ? 'suv' : 'sedan' });
      parked.position.set(px, 0.22, pz);
      parked.rotation.y = p % 2 ? Math.PI : 0;
      addCollider(px, pz, 2, 4.5);
    }
  })();

  /* elevated train loop */
  var train = { cars: [], path: rectPath(0, 0, 45, 45, 15), d: 0, speed: 17 };
  (function buildTrain() {
    // track beams + pillars
    var beamMat = new THREE.MeshStandardMaterial({ color: 0x454c59, roughness: 0.6, metalness: 0.4 });
    var pillarGeo = new THREE.CylinderGeometry(0.42, 0.55, 11, 8);
    var steps = lowQ ? 60 : 110;
    var beam = new THREE.InstancedMesh(boxGeo(1.5, 0.55, 4.4), beamMat, steps);
    var pillars = new THREE.InstancedMesh(pillarGeo, beamMat, Math.ceil(steps / 3));
    var dummy = new THREE.Object3D();
    var pi = 0;
    for (var i = 0; i < steps; i++) {
      var p = train.path.at(i / steps * train.path.total);
      dummy.position.set(p.x, 11, p.z);
      dummy.rotation.set(0, p.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      beam.setMatrixAt(i, dummy.matrix);
      if (i % 3 === 0 && pi < Math.ceil(steps / 3)) {
        dummy.position.y = 5.5; dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        pillars.setMatrixAt(pi++, dummy.matrix);
        addCollider(p.x, p.z, 1, 1);
      }
    }
    scene.add(beam); scene.add(pillars);
    var winTex = canvasTex(1024, 192, function (g, W, H) {
      var grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#c3c9d2'); grad.addColorStop(0.55, '#9aa2ae'); grad.addColorStop(1, '#6d7582');
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
      g.fillStyle = '#23272f'; g.fillRect(0, 0, W, 20);            // roof band
      g.fillStyle = '#c21847'; g.fillRect(0, H - 44, W, 17);       // livery stripe
      g.fillStyle = '#7d1230'; g.fillRect(0, H - 27, W, 6);
      g.fillStyle = 'rgba(24,27,34,0.9)'; g.fillRect(0, H - 21, W, 21); // skirt
      for (var x = 26; x < W - 70; x += 96) {
        var lit = rand() > 0.22;
        var wg = g.createLinearGradient(x, 34, x, 112);
        if (lit) { wg.addColorStop(0, '#ffe2b0'); wg.addColorStop(1, '#d99a58'); }
        else { wg.addColorStop(0, '#5d768c'); wg.addColorStop(1, '#2c3e50'); }
        g.fillStyle = wg;
        g.beginPath(); g.roundRect(x, 34, 72, 78, 12); g.fill();
        g.strokeStyle = '#22262e'; g.lineWidth = 5; g.stroke();
        if (lit && rand() > 0.45) { // passenger silhouette
          g.fillStyle = 'rgba(58,38,28,0.75)';
          g.beginPath(); g.arc(x + 24 + rand() * 26, 78, 13, 0, Math.PI * 2); g.fill();
          g.fillRect(x + 12 + rand() * 22, 88, 30, 24);
        }
        g.fillStyle = 'rgba(255,255,255,0.28)';
        g.beginPath();
        g.moveTo(x + 8, 112); g.lineTo(x + 34, 34); g.lineTo(x + 50, 34); g.lineTo(x + 24, 112);
        g.closePath(); g.fill();
      }
      // sliding doors
      [W * 0.46, W * 0.92].forEach(function (dx) {
        g.fillStyle = 'rgba(40,46,58,0.9)';
        g.fillRect(dx - 34, 28, 68, H - 52);
        g.fillStyle = '#ffe2b0';
        g.fillRect(dx - 27, 40, 22, 58); g.fillRect(dx + 5, 40, 22, 58);
        g.fillStyle = '#14171e'; g.fillRect(dx - 2, 28, 4, H - 52);
      });
      g.fillStyle = 'rgba(20,24,32,0.75)';
      g.font = '800 25px Arial'; g.textAlign = 'left';
      g.fillText('NEON LINE', 28, H - 56);
    });
    var winMat = new THREE.MeshStandardMaterial({
      map: winTex, emissiveMap: winTex, emissive: 0xffffff, emissiveIntensity: 0.22,
      roughness: 0.38, metalness: 0.45, envMapIntensity: 1
    });
    winMat.userData.emissiveScale = 0.42;
    facadeMats.push(winMat);
    var trainEndMat = new THREE.MeshStandardMaterial({ color: 0x8d95a2, roughness: 0.45, metalness: 0.5, envMapIntensity: 0.9 });
    for (var c = 0; c < 3; c++) {
      var car = new THREE.Group();
      var bodyM = new THREE.Mesh(boxGeo(2.7, 2.9, 11),
        [winMat, winMat, roofMat, roofMat, trainEndMat, trainEndMat]);
      bodyM.position.y = 1.78;
      bodyM.castShadow = !lowQ;
      car.add(bodyM);
      var roofGear = new THREE.Mesh(boxGeo(1.7, 0.34, 6.5), ventMat);
      roofGear.position.y = 3.4; car.add(roofGear);
      [-3.6, 3.6].forEach(function (bz) {
        var bogie = new THREE.Mesh(boxGeo(2.1, 0.62, 2.6), darkTrimMat);
        bogie.position.set(0, 0.18, bz); car.add(bogie);
      });
      var light = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), headlightMat);
      light.position.set(0, 1.25, 5.55); car.add(light);
      var tail = new THREE.Mesh(boxGeo(1.7, 0.2, 0.08), taillightMat);
      tail.position.set(0, 2.2, -5.55); car.add(tail);
      scene.add(car);
      train.cars.push(car);
    }
  })();

  /* pedestrians on park/plaza/sidewalks */
  var peds = [];
  (function pedestrians() {
    var skin = [0xe8b48c, 0xc98a5e, 0x8a5a3c, 0xf2c9a4, 0x6e4630];
    var shirts = [0x8a4a56, 0x3d5a73, 0xc2b49a, 0x4a6b52, 0xd8d3c8, 0x9a5a34, 0x5a4a6b, 0x37424e, 0xa63d40];
    var trousers = [0x2c313a, 0x3d4450, 0x54483c, 0x27324a, 0x6b6258];
    var hairCols = [0x1e1a16, 0x3a2a1e, 0x6b4a2e, 0x8a8d92, 0x14100e];
    var loops = [
      rectPath(-15, -15, 6.4, 6.4, 3), rectPath(15, 15, 6.8, 6.8, 3.4),
      rectPath(0, 0, 8.2, 8.2, 4), rectPath(45, -15, 7.6, 7.6, 3.6)
    ];
    var count = lowQ ? 8 : 18;
    for (var i = 0; i < count; i++) {
      var g = new THREE.Group();
      var shirtMat = new THREE.MeshStandardMaterial({ color: pick(shirts), roughness: 0.92 });
      var legMat = new THREE.MeshStandardMaterial({ color: pick(trousers), roughness: 0.95 });
      var skinMat = new THREE.MeshStandardMaterial({ color: pick(skin), roughness: 0.75 });
      var torso = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.24, 0.66, 10), shirtMat);
      torso.position.y = 1.14; torso.scale.z = 0.72;
      torso.castShadow = !lowQ;
      g.add(torso);
      var hips = new THREE.Mesh(boxGeo(0.34, 0.2, 0.22), legMat);
      hips.position.y = 0.8; g.add(hips);
      var head = new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 12), skinMat);
      head.position.y = 1.66; head.scale.y = 1.14;
      g.add(head);
      var hair = new THREE.Mesh(new THREE.SphereGeometry(0.162, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55),
        new THREE.MeshStandardMaterial({ color: pick(hairCols), roughness: 0.95 }));
      hair.position.set(0, 1.685, -0.012); hair.scale.y = 1.1;
      g.add(hair);
      function limb(x, y, len, r, mat) {
        var pivot = new THREE.Group();
        pivot.position.set(x, y, 0);
        var mesh = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.82, r, len, 8), mat);
        mesh.position.y = -len / 2;
        pivot.add(mesh);
        g.add(pivot);
        return pivot;
      }
      var armL = limb(-0.27, 1.4, 0.62, 0.062, shirtMat);
      var armR = limb(0.27, 1.4, 0.62, 0.062, shirtMat);
      var legL = limb(-0.11, 0.78, 0.74, 0.085, legMat);
      var legR = limb(0.11, 0.78, 0.74, 0.085, legMat);
      [legL, legR].forEach(function (leg) {
        var shoe = new THREE.Mesh(boxGeo(0.13, 0.09, 0.27),
          new THREE.MeshStandardMaterial({ color: pick([0xe8e4da, 0x22262e, 0x8a4a3a]), roughness: 0.8 }));
        shoe.position.set(0, -0.74, 0.05);
        leg.add(shoe);
      });
      var sc = 0.92 + rand() * 0.16;
      g.scale.set(sc, sc, sc);
      scene.add(g);
      var loop = loops[i % loops.length];
      peds.push({
        mesh: g, armL: armL, armR: armR, legL: legL, legR: legR,
        loop: loop, d: rand() * loop.total, speed: 1.1 + rand() * 0.9, phase: rand() * 9
      });
    }
  })();

  /* ---------------- player character: moonlit ninja ----------------
     Ported from Numaan's uploaded Moonlit_ninja_in_3D.html: lathe-geometry
     tapered limbs with cloth-fold ripple, weave/grain bump textures,
     cloth/dark/leather/armor/red/skin/steel/gold materials, red scarf +
     belt + headband, shoulder plates, arm/shin armor guards, drawn katana
     in the right hand and a sheathed katana on the back. Original units
     scaled by NS so the ninja stands ~1.75 m; the static pose is re-rigged
     into jointed groups for idle/walk/sprint/jump animation. */
  var hero = (function buildHero() {
    var NS = 0.524; // original model units -> metres (3.34 units tall)
    function noiseTex(weave, rep) {
      var c = document.createElement('canvas'); c.width = c.height = 256;
      var g = c.getContext('2d');
      for (var y = 0; y < 256; y += 2) for (var x = 0; x < 256; x += 2) {
        var v = 100 + rand() * 70 + (weave && (x + y) % 8 < 4 ? 60 : 0);
        g.fillStyle = 'rgb(' + (v | 0) + ',' + (v | 0) + ',' + (v | 0) + ')';
        g.fillRect(x, y, 2, 2);
      }
      var t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep, rep);
      t.colorSpace = THREE.NoColorSpace;
      return t;
    }
    var weave = noiseTex(true, 4), grain = noiseTex(false, 3);
    function M(color, rough, metal, bump, s) {
      return new THREE.MeshStandardMaterial({
        color: color, roughness: rough, metalness: metal,
        bumpMap: bump || null, bumpScale: s == null ? 0.004 : s,
        side: THREE.DoubleSide, envMapIntensity: metal > 0.3 ? 1.25 : 0.7
      });
    }
    var cloth = M(0x2b3444, 0.92, 0, weave), dark = M(0x171d28, 0.95, 0, weave),
      leather = M(0x2b1d17, 0.55, 0.1, grain), armor = M(0x4a5462, 0.38, 0.75, grain, 0.002),
      red = M(0xa81826, 0.8, 0, weave), skin = M(0xb98067, 0.6, 0, grain, 0.0015),
      steel = M(0xdfe6ee, 0.18, 1, grain, 0.0005), gold = M(0x9a7a3a, 0.35, 0.9, grain);

    var root = new THREE.Group();          // feet on ground, model faces +Z
    var body = new THREE.Group();          // lean / bob / squash applied here
    root.add(body);

    function add(geo, mat, x, y, z, parent) {
      var m = new THREE.Mesh(geo, mat);
      m.position.set(x || 0, y || 0, z || 0);
      m.castShadow = !lowQ; m.receiveShadow = false;
      (parent || body).add(m);
      return m;
    }
    function aim(m, a, b) {
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0),
        b.clone().sub(a).normalize());
      return m;
    }
    // tapered, muscle-shaped segment with cloth folds (original limb())
    function limb(a, b, r1, r2, mat, parent, bulge, fold) {
      if (bulge == null) bulge = 0.14;
      if (fold == null) fold = 0.004;
      var L = a.distanceTo(b), p = [new THREE.Vector2(0.001, -r1 * 0.7)];
      for (var i = 0; i <= 32; i++) {
        var t = i / 32;
        p.push(new THREE.Vector2(
          (r1 + (r2 - r1) * t) * (1 + bulge * Math.sin(Math.PI * t)) + Math.sin(t * 44) * fold * NS,
          t * L));
      }
      p.push(new THREE.Vector2(0.001, L + r2 * 0.7));
      return aim(add(new THREE.LatheGeometry(p, 24), mat, a.x, a.y, a.z, parent), a, b);
    }
    function rod(a, b, r, mat, parent) {
      var m = a.clone().add(b).multiplyScalar(0.5);
      return aim(add(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 14), mat, m.x, m.y, m.z, parent), a, b);
    }
    function ring(a, b, t, r, mat, parent, th) {
      var p = a.clone().lerp(b, t);
      var m = add(new THREE.TorusGeometry(r, th || 0.018 * NS, 8, 28), mat, p.x, p.y, p.z, parent);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize());
      return m;
    }
    function ball(r, mat, x, y, z, sx, sy, sz, parent) {
      var m = add(new THREE.SphereGeometry(r, 24, 18), mat, x, y, z, parent);
      m.scale.set(sx || 1, sy || 1, sz || 1);
      return m;
    }
    // original-unit point -> torso-local metres (torso pivot at y=1.95)
    function TP(x, y, z) { return new THREE.Vector3(x * NS, (y - 1.95) * NS, z * NS); }

    /* torso group (twist + breathing), pivot at belt height */
    var torso = new THREE.Group();
    torso.position.set(0, 1.95 * NS, 0);
    body.add(torso);
    var torsoMesh = add(new THREE.LatheGeometry(
      [[0.001, 1.58], [0.29, 1.68], [0.27, 1.9], [0.29, 2.1], [0.39, 2.36],
       [0.42, 2.54], [0.31, 2.7], [0.12, 2.8], [0.001, 2.82]]
        .map(function (p) { return new THREE.Vector2(p[0] * NS, (p[1] - 1.95) * NS); }), 36),
      cloth, 0, 0, 0, torso);
    torsoMesh.scale.z = 0.68;
    // crossed lapels, chest strap with kunai, red belt + knot + hanging tails
    [-1, 1].forEach(function (s) {
      rod(TP(0.17 * s, 2.73, 0.14), TP(-0.08 * s, 2.05, 0.21 + s * 0.006), 0.03 * NS, dark, torso);
    });
    [1.83, 1.9, 1.97].forEach(function (y) {
      var b = add(new THREE.TorusGeometry(0.278 * NS, 0.038 * NS, 10, 44), red, 0, (y - 1.95) * NS, 0, torso);
      b.rotation.x = Math.PI / 2; b.scale.y = 0.7;
    });
    ball(0.075 * NS, red, 0.1 * NS, (1.9 - 1.95) * NS, 0.21 * NS, 1.2, 1, 0.8, torso);
    limb(TP(0.1, 1.88, 0.23), TP(0.18, 1.35, 0.27), 0.045 * NS, 0.055 * NS, red, torso, 0, 0.006);
    limb(TP(0.08, 1.88, 0.23), TP(0.02, 1.45, 0.28), 0.04 * NS, 0.05 * NS, red, torso, 0, 0.006);
    rod(TP(-0.32, 2.52, 0.27), TP(0.26, 2.02, 0.23), 0.028 * NS, leather, torso);
    for (var ki = 0; ki < 3; ki++) {
      var kunai = add(new THREE.ConeGeometry(0.026 * NS, 0.2 * NS, 4), steel,
        (-0.2 + ki * 0.13) * NS, (2.42 - ki * 0.112 - 1.95) * NS, 0.31 * NS, torso);
      kunai.rotation.z = 2.45;
    }

    /* katana builder (original): wrapped handle, gold guard, blade or sheath */
    function katana(parent, base, dir, len, bare) {
      var g = new THREE.Group();
      g.position.copy(base);
      g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      parent.add(g);
      add(new THREE.CylinderGeometry(0.032 * NS, 0.034 * NS, 0.42 * NS, 14), dark, 0, 0, 0, g);
      for (var i = 0; i < 7; i++) {
        var w = add(new THREE.TorusGeometry(0.035 * NS, 0.006 * NS, 6, 14), leather,
          0, (-0.17 + i * 0.056) * NS, 0, g);
        w.rotation.x = Math.PI / 2 + 0.35;
      }
      add(new THREE.CylinderGeometry(0.085 * NS, 0.085 * NS, 0.022 * NS, 28), gold, 0, 0.22 * NS, 0, g);
      if (bare) {
        var sh = new THREE.Shape();
        sh.moveTo(-0.03 * NS, 0);
        sh.quadraticCurveTo(-0.01 * NS, len * 0.55 * NS, 0.08 * NS, len * NS);
        sh.quadraticCurveTo(0.06 * NS, len * 0.6 * NS, 0.035 * NS, 0);
        add(new THREE.ExtrudeGeometry(sh, {
          depth: 0.008 * NS, bevelThickness: 0.005 * NS, bevelSize: 0.006 * NS,
          bevelSegments: 2, curveSegments: 24
        }), steel, 0, 0.23 * NS, 0, g);
      } else {
        add(new THREE.CylinderGeometry(0.033 * NS, 0.045 * NS, len * NS, 14),
          M(0x16090b, 0.25, 0.4, grain, 0.0005), 0, (0.23 + len / 2) * NS, 0, g);
      }
      return g;
    }
    // sheathed katana on the back, handle over the right shoulder
    katana(torso, TP(0.46, 3.02, -0.33), new THREE.Vector3(-0.62, -0.78, 0), 1.55, false);

    /* arms: shoulder -> upper arm -> elbow -> forearm (armor guard) -> hand */
    function makeArm(s) {
      // layered shoulder plates (original)
      for (var i = 0; i < 3; i++) {
        var pl = ball((0.19 - i * 0.015) * NS, armor,
          (0.46 + i * 0.045) * s * NS, (2.62 - i * 0.085 - 1.95) * NS, 0, 1, 0.45, 1.1, torso);
        pl.rotation.z = -0.45 * s;
      }
      var shoulder = new THREE.Group();
      shoulder.position.copy(TP(0.43 * s, 2.57, 0));
      torso.add(shoulder);
      var elbowRel = new THREE.Vector3(0.23 * s * NS, -0.54 * NS, -0.02 * NS);
      limb(new THREE.Vector3(0, 0, 0), elbowRel, 0.14 * NS, 0.095 * NS, cloth, shoulder);
      var elbow = new THREE.Group();
      elbow.position.copy(elbowRel);
      shoulder.add(elbow);
      var wristRel = new THREE.Vector3(0, -0.48 * NS, 0.08 * NS);
      limb(new THREE.Vector3(0, 0, 0), wristRel, 0.1 * NS, 0.062 * NS, cloth, elbow);
      limb(wristRel.clone().multiplyScalar(0.25), wristRel, 0.105 * NS, 0.072 * NS, armor, elbow, 0.08, 0);
      [0.35, 0.6, 0.85].forEach(function (t) {
        ring(new THREE.Vector3(0, 0, 0), wristRel, t, (0.103 - t * 0.028) * NS, leather, elbow, 0.012 * NS);
      });
      ball(0.078 * NS, leather, wristRel.x, wristRel.y - 0.07 * NS, wristRel.z + 0.02 * NS,
        0.95, 1.15, 1, elbow);
      shoulder.rotation.z = 0.05 * s;
      return { shoulder: shoulder, elbow: elbow, baseZ: 0.05 * s, wristRel: wristRel };
    }
    var armL = makeArm(-1), armR = makeArm(1);
    // drawn katana in the right hand (original pose: blade down-forward)
    katana(armR.elbow,
      new THREE.Vector3(armR.wristRel.x, armR.wristRel.y - 0.07 * NS, armR.wristRel.z + 0.02 * NS),
      new THREE.Vector3(0.18, -0.62, 0.76), 1.35, true);

    /* legs: hip -> thigh -> knee -> shin (armor guard) -> foot.
       Stance narrowed vs the static pose so the walk cycle reads cleanly. */
    function makeLeg(s) {
      var hip = new THREE.Group();
      hip.position.set(0.19 * s * NS, 1.75 * NS, 0);
      body.add(hip);
      var kneeRel = new THREE.Vector3(0.11 * s * NS, -0.76 * NS, 0.1 * NS);
      limb(new THREE.Vector3(0, 0, 0), kneeRel, 0.2 * NS, 0.125 * NS, cloth, hip);
      var knee = new THREE.Group();
      knee.position.copy(kneeRel);
      hip.add(knee);
      var ankRel = new THREE.Vector3(0.07 * s * NS, -0.81 * NS, -0.1 * NS);
      limb(new THREE.Vector3(0, 0, 0), ankRel, 0.125 * NS, 0.085 * NS, cloth, knee);
      limb(ankRel.clone().multiplyScalar(0.3), ankRel, 0.125 * NS, 0.093 * NS, armor, knee, 0.1, 0);
      [0.3, 0.55, 0.8].forEach(function (t) {
        ring(new THREE.Vector3(0, 0, 0), ankRel, t, (0.125 - t * 0.033) * NS, leather, knee);
      });
      ball(0.11 * NS, armor, 0, 0, 0.07 * NS, 1, 1.2, 0.6, knee); // knee pad
      ball(0.13 * NS, dark, ankRel.x + 0.02 * s * NS, ankRel.y - 0.09 * NS, ankRel.z + 0.1 * NS,
        0.85, 0.65, 1.7, knee); // foot
      hip.rotation.z = 0.03 * s;
      return { hip: hip, knee: knee, baseZ: 0.03 * s };
    }
    var legL = makeLeg(-1), legR = makeLeg(1);

    /* head: hood, face mask, eyes/brows, red headband + armor plate */
    limb(TP(0, 2.72, 0), TP(0, 2.95, 0.01), 0.12 * NS, 0.11 * NS, dark, torso, 0);
    var headG = new THREE.Group();
    headG.position.copy(TP(0, 3.02, 0.02));
    headG.scale.set(0.93, 1.08, 0.95);
    torso.add(headG);
    ball(0.262 * NS, skin, 0, 0, 0, 1, 1, 1, headG);
    function cap(r, p0, pl, t0, tl, mat) {
      return add(new THREE.SphereGeometry(r * NS, 40, 20, p0, pl, t0, tl), mat, 0, 0, 0, headG);
    }
    cap(0.3, 0, Math.PI * 2, 0, 1.2, cloth);
    cap(0.299, Math.PI / 2 + 0.85, Math.PI * 2 - 1.7, 1.19, 0.62, cloth);
    cap(0.296, 0, Math.PI * 2, 1.73, 1.2, dark);
    [-1, 1].forEach(function (s) {
      ball(0.042 * NS, M(0xd8d4cc, 0.2, 0), 0.088 * s * NS, 0.005 * NS, 0.232 * NS, 1.25, 0.62, 1, headG);
      ball(0.021 * NS, M(0x3b2416, 0.1, 0), 0.086 * s * NS, 0.004 * NS, 0.268 * NS, 1, 1, 0.5, headG);
      ball(0.009 * NS, M(0x050505, 0.05, 0), 0.086 * s * NS, 0.004 * NS, 0.278 * NS, 1, 1, 0.4, headG);
      var brow = ball(0.05 * NS, M(0x1a100b, 0.9, 0), 0.092 * s * NS, 0.052 * NS, 0.253 * NS, 1.5, 0.25, 0.5, headG);
      brow.rotation.z = 0.22 * s;
      var lid = ball(0.048 * NS, skin, 0.09 * s * NS, 0.036 * NS, 0.238 * NS, 1.35, 0.36, 0.9, headG);
      lid.rotation.z = 0.12 * s;
    });
    ball(0.04 * NS, dark, 0, -0.08 * NS, 0.27 * NS, 0.8, 1.2, 1, headG);
    cap(0.308, 0, Math.PI * 2, 0.92, 0.25, red); // headband
    add(new THREE.BoxGeometry(0.2 * NS, 0.075 * NS, 0.025 * NS), armor,
      0, 0.147 * NS, 0.268 * NS, headG).rotation.x = -0.5;

    /* red scarf: neck wrap + two flowing tails (segmented cloth) */
    var wrap = add(new THREE.TorusGeometry(0.17 * NS, 0.075 * NS, 12, 40), red,
      0, (2.79 - 1.95) * NS, 0.01 * NS, torso);
    wrap.rotation.x = Math.PI / 2 + 0.12;
    var scarfTails = [0, 1].map(function (i) {
      var g = new THREE.PlaneGeometry(1, 1, 40, 4);
      var m = add(g, red, 0, 0, 0, torso);
      m.frustumCulled = false;
      return { g: g, i: i, base: g.attributes.position.array.slice() };
    });
    function updateScarf(t, speed, air) {
      var flow = clamp(speed / 9, 0, 1) + air * 0.35;
      scarfTails.forEach(function (tail) {
        var p = tail.g.attributes.position, i = tail.i, base = tail.base;
        for (var k = 0; k < p.count; k++) {
          var u = base[k * 3] + 0.5, v = base[k * 3 + 1];
          p.setXYZ(k,
            (-0.08 - u * (1.25 - i * 0.3)) * NS - flow * u * 0.06,
            (2.78 - i * 0.08 - 1.95 - u * 0.28 + v * (0.2 - u * 0.08)) * NS
              + Math.sin(u * 9 - t * (3 + flow * 5) + i * 2) * (0.09 + flow * 0.1) * u * NS
              + flow * u * 0.14,
            (-0.16 - u * 0.5 - i * 0.06) * NS
              + Math.cos(u * 7 - t * (2.4 + flow * 4) + i) * (0.14 + flow * 0.12) * u * NS
              - flow * u * 0.38);
        }
        p.needsUpdate = true;
        tail.g.computeVertexNormals();
      });
    }
    updateScarf(0, 0, 0);

    // moonlit rim + warm fill so the dark cloth reads against dark asphalt
    var rim = new THREE.PointLight(0x8fb6ff, 7, 8, 2);
    rim.position.set(0.6, 2.4, -1.6);
    root.add(rim);
    var fill = new THREE.PointLight(0xffc9a0, 3.2, 6, 2);
    fill.position.set(-0.8, 1.6, 1.8);
    root.add(fill);
    scene.add(root);

    // soft contact shadow (also carries the look on lowQ where sun shadows are off)
    var blob = new THREE.Mesh(
      new THREE.CircleGeometry(0.44, 24),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false })
    );
    blob.rotation.x = -Math.PI / 2;
    blob.renderOrder = 2;
    scene.add(blob);

    return {
      root: root, body: body, torso: torso, torsoMesh: torsoMesh, headG: headG, blob: blob,
      armL: armL, armR: armR, legL: legL, legR: legR, updateScarf: updateScarf,
      phase: 0, moveAmt: 0, airAmt: 0, sprintAmt: 0, faceYaw: Math.PI,
      sculptReady: false, sculptFailed: false, mixer: null, actions: {},
      curAnim: '', attackT: -1
    };
  })();

  /* ---------------- player character: sculpted ninja (GLB) ----------------
     Numaan's sculpted/painted ninja (ninja-rigged.glb, 1.8 m, 17-bone rig,
     Idle/Walk/Run/Attack clips; Walk+Run retargeted from his FBXs, Idle+Attack
     hand-made, no Jump clip). The city bundles a non-module Three.js build with
     no GLTFLoader, so this is a small purpose-built GLB reader for this asset
     (one skinned mesh, vertex colours, LINEAR/STEP bone tracks) using the
     bundled THREE classes. If the GLB fails to load for any reason, the
     code-built moonlit ninja above stays as the player. */
  var sculpt = new THREE.Group(); // inside hero.root: inherits position/facing
  hero.root.add(sculpt);
  hero.sculpt = sculpt;
  function playSculpt(name, fade) {
    if (!hero.actions[name] || hero.curAnim === name) return;
    var next = hero.actions[name];
    next.reset().setEffectiveWeight(1).fadeIn(fade == null ? 0.22 : fade).play();
    if (hero.curAnim && hero.actions[hero.curAnim]) hero.actions[hero.curAnim].fadeOut(fade == null ? 0.22 : fade);
    hero.curAnim = name;
  }
  hero.tryAttack = function () {
    if (!hero.sculptReady || hero.attackT >= 0 || camMode !== 'third') return;
    if (game.state !== 'playing' || !player.grounded) return;
    hero.attackT = 0;
    playSculpt('Attack', 0.08);
  };
  (function loadSculptedNinja() {
    function fail(err) {
      hero.sculptFailed = true;
      if (window.console) console.warn('Sculpted ninja GLB failed, keeping code ninja:', err);
    }
    if (!window.fetch) { fail('no fetch'); return; }
    fetch('ninja-rigged.glb').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(function (buf) {
      var dv = new DataView(buf);
      if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB');
      var off = 12, json = null, bin = null;
      while (off < buf.byteLength) {
        var len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
        var chunk = buf.slice(off + 8, off + 8 + len);
        if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
        else if (type === 0x004e4942) bin = chunk;
        off += 8 + len;
      }
      if (!json || !bin) throw new Error('missing GLB chunks');
      var COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
      var SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
      function accessor(idx) {
        var a = json.accessors[idx], bv = json.bufferViews[a.bufferView];
        var n = SIZE[a.type], Arr = COMP[a.componentType];
        var start = (bv.byteOffset || 0) + (a.byteOffset || 0);
        var stride = bv.byteStride || n * Arr.BYTES_PER_ELEMENT;
        if (stride === n * Arr.BYTES_PER_ELEMENT) {
          return new Arr(bin, start, a.count * n);
        }
        var out = new Arr(a.count * n);
        for (var i = 0; i < a.count; i++) {
          var src = new Arr(bin, start + i * stride, n);
          out.set(src, i * n);
        }
        return out;
      }
      // nodes -> bones/objects (dots in names like upper_arm.L break track
      // name parsing, so they become upper_arm_L everywhere)
      var nodes = json.nodes.map(function (nd) {
        var isJoint = json.skins[0].joints.indexOf(json.nodes.indexOf(nd)) >= 0;
        var o = isJoint ? new THREE.Bone() : new THREE.Object3D();
        o.name = (nd.name || '').replace(/\./g, '_');
        if (nd.translation) o.position.fromArray(nd.translation);
        if (nd.rotation) o.quaternion.fromArray(nd.rotation);
        if (nd.scale) o.scale.fromArray(nd.scale);
        return o;
      });
      json.nodes.forEach(function (nd, i) {
        (nd.children || []).forEach(function (c) { nodes[i].add(nodes[c]); });
      });
      // skinned mesh
      var prim = json.meshes[0].primitives[0];
      var geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(accessor(prim.attributes.POSITION), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(accessor(prim.attributes.NORMAL), 3));
      if (prim.attributes.COLOR_0 != null) {
        geo.setAttribute('color', new THREE.BufferAttribute(accessor(prim.attributes.COLOR_0), 3));
      }
      var joints = accessor(prim.attributes.JOINTS_0);
      geo.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(joints), 4));
      geo.setAttribute('skinWeight', new THREE.BufferAttribute(accessor(prim.attributes.WEIGHTS_0), 4));
      geo.setIndex(new THREE.BufferAttribute(accessor(prim.indices), 1));
      var matDef = (json.materials[0] || {}).pbrMetallicRoughness || {};
      var mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({
        vertexColors: true, side: THREE.DoubleSide,
        roughness: matDef.roughnessFactor != null ? matDef.roughnessFactor : 0.48,
        metalness: matDef.metallicFactor != null ? matDef.metallicFactor : 0.08,
        envMapIntensity: 0.7
      }));
      mesh.castShadow = !lowQ;
      mesh.frustumCulled = false;
      var skin = json.skins[0];
      var ibm = accessor(skin.inverseBindMatrices);
      var boneInverses = skin.joints.map(function (_, i) {
        return new THREE.Matrix4().fromArray(ibm, i * 16);
      });
      var skeleton = new THREE.Skeleton(
        skin.joints.map(function (j) { return nodes[j]; }), boneInverses);
      sculpt.add(mesh);
      sculpt.add(nodes[skin.joints[0]]); // hips root bone (armature child in the GLB)
      mesh.bind(skeleton, new THREE.Matrix4()); // identity bind: geometry is model-space
      // animation clips
      hero.mixer = new THREE.AnimationMixer(sculpt);
      (json.animations || []).forEach(function (anim) {
        var t0 = Infinity;
        anim.samplers.forEach(function (sm) {
          var times = accessor(sm.input);
          if (times.length && times[0] < t0) t0 = times[0];
        });
        var tracks = anim.channels.map(function (ch) {
          var sm = anim.samplers[ch.sampler];
          var times = Float32Array.from(accessor(sm.input), function (v) { return v - t0; });
          var values = Float32Array.from(accessor(sm.output));
          var nodeName = (json.nodes[ch.target.node].name || '').replace(/\./g, '_');
          var interp = sm.interpolation === 'STEP' ? THREE.InterpolateDiscrete : THREE.InterpolateLinear;
          if (ch.target.path === 'rotation') {
            return new THREE.QuaternionKeyframeTrack(nodeName + '.quaternion', times, values, interp);
          }
          var prop = ch.target.path === 'translation' ? 'position' : 'scale';
          return new THREE.VectorKeyframeTrack(nodeName + '.' + prop, times, values, interp);
        });
        var clip = new THREE.AnimationClip(anim.name, -1, tracks);
        var action = hero.mixer.clipAction(clip);
        if (anim.name === 'Attack') {
          action.setLoop(THREE.LoopOnce);
          action.clampWhenFinished = true;
        }
        hero.actions[anim.name] = action;
      });
      hero.body.visible = false; // sculpted ninja replaces the code ninja
      hero.sculptReady = true;
      playSculpt('Idle', 0.01);
    }).catch(fail);
  })();
  var camMode = 'third'; // 'third' | 'first'
  function setCamMode(mode, silent) {
    camMode = mode === 'first' ? 'first' : 'third';
    hero.root.visible = camMode === 'third';
    hero.blob.visible = camMode === 'third';
    var ch = document.getElementById('crosshair');
    if (ch) ch.style.display = camMode === 'first' ? '' : 'none';
    var btn = document.getElementById('camBtn');
    if (btn) {
      btn.textContent = camMode === 'third' ? '🥷' : '👁';
      btn.classList.toggle('active', camMode === 'third');
    }
    if (!silent && typeof toast === 'function') {
      toast(camMode === 'third' ? '🥷 Third person' : '👁 First person', 1300);
    }
  }
  function toggleCamMode() { setCamMode(camMode === 'third' ? 'first' : 'third'); }
  function updateHero(dt, t) {
    var speed = Math.hypot(player.vx, player.vz);
    var sprinting = (keys['shift'] || touchBtns.sprint) && speed > 6;
    // face movement direction, turning smoothly
    if (speed > 0.7) {
      var targetFace = Math.atan2(player.vx, player.vz);
      hero.faceYaw += angWrap(targetFace - hero.faceYaw) * (1 - Math.exp(-dt * 11));
    }
    hero.root.position.set(player.x, player.y, player.z);
    hero.root.rotation.y = hero.faceYaw;
    // contact shadow stays on the ground while jumping
    var gy = groundHeightAt(player.x, player.z);
    var airH = Math.max(0, player.y - gy);
    hero.blob.position.set(player.x, gy + 0.025, player.z);
    var blobS = clamp(1 - airH * 0.22, 0.45, 1);
    hero.blob.scale.set(blobS, blobS, 1);
    hero.blob.material.opacity = 0.44 * blobS;
    if (hero.sculptReady) {
      // sculpted ninja: clip state machine. City walk speed is 5.1 m/s (a jog),
      // far above the Walk cycle's ~1.1 m/s stride, so Walk covers slow/
      // partial-joystick movement and Run (stride-matched) covers full pace;
      // sprint (9.2 m/s) is Run played faster. Jump has no clip: the current
      // cycle keeps playing slowed, with a lean by vertical velocity.
      var sprintingS = (keys['shift'] || touchBtns.sprint) && speed > 6;
      if (hero.attackT >= 0) {
        hero.attackT += dt;
        if (hero.attackT >= 0.88) { hero.attackT = -1; hero.curAnim = ''; }
      } else if (!player.grounded) {
        if (hero.curAnim !== 'Walk' && hero.curAnim !== 'Run') playSculpt(speed > 3.4 ? 'Run' : 'Idle');
      } else if (speed < 0.35) playSculpt('Idle');
      else if (sprintingS || speed >= 3.4) playSculpt('Run');
      else playSculpt('Walk');
      if (hero.actions.Walk) hero.actions.Walk.timeScale = clamp(speed / 1.1, 0.55, 3.1);
      if (hero.actions.Run) hero.actions.Run.timeScale = clamp(speed / 6.6, 0.55, 1.45);
      hero.sculpt.rotation.x = player.grounded ? 0
        : clamp(-player.vy * 0.022, -0.16, 0.22);
      if (player.landSquash > 0.003) {
        var sqS = player.landSquash;
        hero.sculpt.scale.set(1 + sqS * 0.06, 1 - sqS * 0.12, 1 + sqS * 0.06);
        player.landSquash *= Math.exp(-dt * 9);
      } else hero.sculpt.scale.set(1, 1, 1);
      if (hero.mixer) hero.mixer.update(dt);
      return;
    }
    if (camMode !== 'third') return;

    hero.sprintAmt = lerp(hero.sprintAmt, sprinting ? clamp((speed - 6) / 3.2, 0, 1) : 0,
      1 - Math.exp(-dt * 6));
    var moveTarget = player.grounded ? clamp(speed / 5.1, 0, 1.45) : 0;
    hero.moveAmt = lerp(hero.moveAmt, moveTarget, 1 - Math.exp(-dt * 9));
    hero.airAmt = lerp(hero.airAmt, player.grounded ? 0 : 1, 1 - Math.exp(-dt * 10));
    if (player.grounded && speed > 0.4) hero.phase += dt * (2.4 + speed * 1.28);
    var ph = hero.phase, amt = hero.moveAmt, air = hero.airAmt;
    var swing = Math.sin(ph), swing2 = Math.sin(ph + Math.PI);
    var legAmp = (0.72 + hero.sprintAmt * 0.3) * Math.min(amt, 1.25);
    // legs + knees (knee bends most while that leg swings forward)
    hero.legL.hip.rotation.x = swing * legAmp - air * 0.85;
    hero.legR.hip.rotation.x = swing2 * legAmp + air * 0.55;
    hero.legL.knee.rotation.x = (0.14 + Math.max(0, -Math.cos(ph)) * 0.95) * amt + air * 1.15;
    hero.legR.knee.rotation.x = (0.14 + Math.max(0, Math.cos(ph)) * 0.95) * amt + air * 0.35;
    // arms counter-swing walking; ninja-run arms swept back sprinting; up in air
    var armAmp = 0.62 * Math.min(amt, 1.3) * (1 - hero.sprintAmt * 0.78);
    var armsBack = hero.sprintAmt * 0.92 * Math.min(amt, 1);
    hero.armL.shoulder.rotation.x = swing2 * armAmp + armsBack - air * 2.35;
    hero.armR.shoulder.rotation.x = swing * armAmp + armsBack * 0.82 - air * 2.05;
    hero.armL.shoulder.rotation.z = hero.armL.baseZ - air * 0.55 - amt * 0.06;
    hero.armR.shoulder.rotation.z = hero.armR.baseZ + air * 0.55 + amt * 0.06;
    var elbowBase = -0.34 - amt * 0.4 + hero.sprintAmt * 0.3;
    hero.armL.elbow.rotation.x = elbowBase + Math.max(0, swing) * 0.35 * amt - air * 0.3;
    hero.armR.elbow.rotation.x = elbowBase + Math.max(0, swing2) * 0.35 * amt - air * 0.3;
    // body: bob, forward lean, idle breathing, landing squash
    var bob = Math.abs(Math.cos(ph)) * 0.055 * amt;
    var breathe = Math.sin(t * 1.9) * 0.012 * (1 - Math.min(amt, 1));
    hero.body.position.y = bob + breathe - air * 0.03;
    hero.body.rotation.x = amt * (0.09 + hero.sprintAmt * 0.27) + air * 0.1;
    hero.body.rotation.z = Math.sin(ph) * 0.045 * amt;
    hero.body.rotation.y = Math.sin(ph) * 0.09 * amt;
    hero.torso.rotation.y = -Math.sin(ph) * 0.07 * amt;
    hero.headG.rotation.x = -amt * 0.07 + Math.sin(t * 0.7) * 0.03 * (1 - Math.min(amt, 1)) - air * 0.12;
    hero.headG.rotation.y = Math.sin(t * 0.45) * 0.14 * (1 - Math.min(amt, 1));
    hero.headG.rotation.x -= hero.sprintAmt * 0.16 * Math.min(amt, 1); // eyes up in the run
    hero.torsoMesh.scale.x = 1 + Math.sin(t * 1.8) * 0.01 * (1 - Math.min(amt, 1)); // breathing
    hero.updateScarf(t, speed, air);
    if (player.landSquash > 0.003) {
      var sq = player.landSquash;
      hero.body.scale.set(1 + sq * 0.07, 1 - sq * 0.13, 1 + sq * 0.07);
      player.landSquash *= Math.exp(-dt * 9);
    } else hero.body.scale.set(1, 1, 1);
  }

  /* ---------------- environment presets (day / sunset / night) ---------------- */
  function C(hex) { return new THREE.Color(hex); }
  var PRESETS = {
    day: {
      top: C(0x2f5fa8), mid: C(0x8fbde8), bot: C(0xdceef6), sunCol: C(0xfff2dc),
      sunDir: new THREE.Vector3(-0.45, 0.85, -0.3), sunI: 3.4, hemiI: 1.0, ambI: 0.5,
      fog: C(0xb9d2e6), fogNear: 140, fogFar: 560, exposure: 1.12,
      windows: 0.05, lamps: 0, beams: 0, shafts: 0.22, stars: 0, signs: 0.45, clouds: 0.8,
      cloudCol: C(0xffffff), night: 0, envI: 0.65
    },
    sunset: {
      top: C(0x2c4c94), mid: C(0xc9716b), bot: C(0xffa95e), sunCol: C(0xffbe78),
      sunDir: new THREE.Vector3(-0.82, 0.14, -0.34), sunI: 3.2, hemiI: 1.12, ambI: 0.66,
      fog: C(0x9a6d74), fogNear: 105, fogFar: 470, exposure: 1.32,
      windows: 0.55, lamps: 0.6, beams: 0.45, shafts: 1, stars: 0.1, signs: 1, clouds: 0.55,
      cloudCol: C(0xffc9a8), night: 0.55, envI: 0.62
    },
    night: {
      top: C(0x060b24), mid: C(0x14204a), bot: C(0x33255c), sunCol: C(0xaac4ff),
      sunDir: new THREE.Vector3(0.5, 0.72, -0.45), sunI: 0.75, hemiI: 0.5, ambI: 0.55,
      fog: C(0x121830), fogNear: 80, fogFar: 390, exposure: 1.3,
      windows: 1.15, lamps: 1, beams: 0.9, shafts: 0, stars: 0.95, signs: 1.3, clouds: 0.14,
      cloudCol: C(0x2c3558), night: 1, envI: 0.32
    }
  };
  var envCur = null, envTarget = PRESETS.sunset, envName = 'sunset', envManual = false;
  function clonePreset(p) {
    var o = {};
    Object.keys(p).forEach(function (k) {
      o[k] = (p[k] && p[k].isColor) ? p[k].clone()
        : (p[k] && p[k].isVector3) ? p[k].clone() : p[k];
    });
    return o;
  }
  envCur = clonePreset(PRESETS.sunset);
  function setTimeOfDay(name, manual) {
    if (!PRESETS[name]) return;
    envName = name;
    envTarget = PRESETS[name];
    if (manual) envManual = true;
    document.querySelectorAll('[data-time]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-time') === name);
    });
  }
  function applyEnv(dt) {
    var k = 1 - Math.exp(-dt * 0.55);
    ['top', 'mid', 'bot', 'sunCol', 'fog', 'cloudCol'].forEach(function (key) {
      envCur[key].lerp(envTarget[key], k);
    });
    envCur.sunDir.lerp(envTarget.sunDir, k).normalize();
    ['sunI', 'hemiI', 'ambI', 'fogNear', 'fogFar', 'exposure', 'windows', 'lamps', 'beams', 'shafts', 'stars', 'signs', 'clouds', 'night', 'envI']
      .forEach(function (key) { envCur[key] = lerp(envCur[key], envTarget[key], k); });
    skyU.topColor.value.copy(envCur.top);
    skyU.midColor.value.copy(envCur.mid);
    skyU.botColor.value.copy(envCur.bot);
    skyU.sunColor.value.copy(envCur.sunCol);
    skyU.sunDir.value.copy(envCur.sunDir);
    sun.color.copy(envCur.sunCol);
    sun.intensity = envCur.sunI;
    sun.position.copy(envCur.sunDir).multiplyScalar(240);
    hemi.intensity = envCur.hemiI;
    hemi.color.copy(envCur.mid).lerp(C(0xffffff), 0.35);
    hemi.groundColor.copy(envCur.fog).multiplyScalar(0.55);
    if ('environmentIntensity' in scene) scene.environmentIntensity = envCur.envI;
    amb.intensity = envCur.ambI;
    scene.fog.color.copy(envCur.fog);
    scene.fog.near = envCur.fogNear;
    scene.fog.far = envCur.fogFar;
    renderer.toneMappingExposure = envCur.exposure;
    starMat.opacity = envCur.stars;
    facadeMats.forEach(function (m) {
      m.emissiveIntensity = envCur.windows * (m.userData.emissiveScale || 1);
    });
    lampPoolMat.opacity = envCur.lamps * 0.3;
    lampPoolMat.visible = envCur.lamps > 0.04;
    if (lampPointsMat) lampPointsMat.opacity = envCur.lamps * 0.8;
    lampHeadMat.color.setHex(0x8a8f96).lerp(C(0xffd9a0), envCur.lamps);
    headlightMat.color.setHex(0xb8bcc2).lerp(C(0xfff2c8), 0.3 + envCur.night * 0.7);
    glowSpriteMats.forEach(function (m) {
      m.opacity = envCur.beams * 0.3;
      if (m.userData.mesh) m.userData.mesh.visible = envCur.beams > 0.04;
    });
    headGlowMats.forEach(function (m) { m.opacity = 0.1 + envCur.night * 0.72; });
    tailGlowMats.forEach(function (m) { m.opacity = 0.16 + envCur.night * 0.58; });
    signMats.forEach(function (m) { m.color.setScalar(0.52 + envCur.signs * 0.58); });
    signGlowMats.forEach(function (m) {
      if (m.userData.baseOpacity == null) m.userData.baseOpacity = m.opacity;
      m.opacity = m.userData.baseOpacity * (0.22 + envCur.signs * 0.78);
    });
    glowColorMats.forEach(function (e) {
      e.mat.color.copy(e.base).multiplyScalar(0.5 + envCur.signs * 0.62);
    });
    if (puddleMat) {
      puddleMat.opacity = 0.16 + envCur.night * 0.36;
      puddleMat.envMapIntensity = 1.35 + envCur.night * 1.15;
    }
    clouds.forEach(function (c) {
      c.material.opacity = envCur.clouds;
      c.material.color.copy(envCur.cloudCol);
    });
    if (fountainWater && fountainWater.material.emissiveIntensity != null) {
      fountainWater.material.emissiveIntensity = 0.15 + envCur.night * 0.8;
    }
    // 14 Words shared uniforms follow the preset
    fxU.uSunDirW.value.copy(envCur.sunDir);
    fxU.uSunColW.value.copy(envCur.sunCol);
    fxU.uSkyColW.value.copy(envCur.bot).lerp(envCur.mid, 0.35);
    fxU.uNight.value = envCur.night;
    fxU.uBeam.value = envCur.shafts;
    if (typeof mistMats !== 'undefined') {
      mistMats.forEach(function (m) {
        m.opacity = m.userData.base * (0.35 + envCur.shafts * 0.65 + envCur.night * 0.5);
      });
    }
  }

  /* ---------------- additions: mural wall + clock tower ---------------- */
  (function muralWall() {
    var tex = canvasTex(lowQ ? 512 : 1024, lowQ ? 256 : 512, function (g, W, H) {
      g.scale(W / 1024, H / 512); W = 1024; H = 512;
      var grad = g.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, '#1b2a6b'); grad.addColorStop(0.55, '#5b2ee5'); grad.addColorStop(1, '#ff2e88');
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
      // skyline silhouette
      g.fillStyle = 'rgba(8,10,26,0.92)';
      var bx = 0;
      while (bx < W) {
        var bw = 46 + rand() * 90, bh = 130 + rand() * 230;
        g.fillRect(bx, H - bh, bw, bh);
        g.fillStyle = 'rgba(255,214,140,0.95)';
        for (var wy = H - bh + 16; wy < H - 24; wy += 26)
          for (var wx = bx + 9; wx < bx + bw - 12; wx += 22)
            if (rand() > 0.45) g.fillRect(wx, wy, 10, 13);
        g.fillStyle = 'rgba(8,10,26,0.92)';
        bx += bw + 6 + rand() * 26;
      }
      // sun disc + birds
      var sunG = g.createRadialGradient(760, 150, 8, 760, 150, 130);
      sunG.addColorStop(0, 'rgba(255,236,180,1)'); sunG.addColorStop(0.35, 'rgba(255,170,80,0.9)');
      sunG.addColorStop(1, 'rgba(255,120,80,0)');
      g.fillStyle = sunG; g.beginPath(); g.arc(760, 150, 130, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(10,12,30,0.9)'; g.lineWidth = 5; g.lineCap = 'round';
      [[180, 110], [250, 84], [330, 126], [120, 160]].forEach(function (p) {
        g.beginPath();
        g.moveTo(p[0] - 22, p[1]); g.quadraticCurveTo(p[0] - 8, p[1] - 14, p[0], p[1]);
        g.quadraticCurveTo(p[0] + 8, p[1] - 14, p[0] + 22, p[1]);
        g.stroke();
      });
      g.fillStyle = '#ffffff'; g.textAlign = 'left';
      g.font = '900 92px Arial';
      g.shadowColor = 'rgba(0,0,0,0.55)'; g.shadowBlur = 10;
      g.fillText('NEON', 44, 118);
      g.fillText('DISTRICT', 44, 214);
      g.shadowBlur = 0;
      g.font = '700 34px Arial'; g.fillStyle = 'rgba(255,255,255,0.88)';
      g.fillText('painted by the city, for the city', 48, 268);
      // brick joints + grime
      g.strokeStyle = 'rgba(0,0,0,0.16)'; g.lineWidth = 2;
      for (var y = 0; y < H; y += 34) { g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); }
      var grime = g.createLinearGradient(0, H * 0.7, 0, H);
      grime.addColorStop(0, 'rgba(0,0,0,0)'); grime.addColorStop(1, 'rgba(0,0,0,0.42)');
      g.fillStyle = grime; g.fillRect(0, 0, W, H);
    });
    var wallMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.88, envMapIntensity: 0.3 });
    var backMat = new THREE.MeshStandardMaterial({ color: 0x6b5a52, roughness: 0.95 });
    var wall = new THREE.Mesh(boxGeo(0.5, 5.2, 13), [wallMat, backMat, backMat, backMat, backMat, backMat]);
    wall.position.set(-24.1, 2.82, -15);
    wall.castShadow = !lowQ; wall.receiveShadow = true;
    scene.add(wall);
    var cap = new THREE.Mesh(boxGeo(0.8, 0.24, 13.4), stoneMat);
    cap.position.set(-24.1, 5.54, -15);
    scene.add(cap);
    addCollider(-24.1, -15, 0.9, 13.2, 5.4);
  })();
  (function clockTower() {
    var cx = 24.2, cz = -24.2;
    var towerMat = new THREE.MeshStandardMaterial({ map: stoneTex, roughness: 0.75, envMapIntensity: 0.5 });
    var shaft = new THREE.Mesh(boxGeo(1.7, 9.5, 1.7), towerMat);
    shaft.position.set(cx, 4.97, cz);
    shaft.castShadow = !lowQ; shaft.receiveShadow = true;
    scene.add(shaft);
    var collar = new THREE.Mesh(boxGeo(2.15, 0.4, 2.15), stoneMat);
    collar.position.set(cx, 9.85, cz);
    scene.add(collar);
    var faceTex = canvasTex(256, 256, function (g, W, H) {
      g.fillStyle = '#f4ecd8'; g.beginPath(); g.arc(128, 128, 122, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#2c313a'; g.lineWidth = 10; g.stroke();
      for (var i = 0; i < 12; i++) {
        var a = i / 12 * Math.PI * 2;
        g.fillStyle = '#2c313a';
        g.save(); g.translate(128 + Math.sin(a) * 98, 128 - Math.cos(a) * 98); g.rotate(a);
        g.fillRect(-4, -13, 8, 26); g.restore();
      }
      g.strokeStyle = '#1c2028'; g.lineCap = 'round';
      g.lineWidth = 13; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + 52, 128 - 40); g.stroke();
      g.lineWidth = 9; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 - 18, 128 - 84); g.stroke();
      g.fillStyle = '#c9a24d'; g.beginPath(); g.arc(128, 128, 13, 0, Math.PI * 2); g.fill();
    });
    var faceMat = new THREE.MeshStandardMaterial({
      map: faceTex, emissiveMap: faceTex, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.5
    });
    faceMat.userData.emissiveScale = 0.55;
    facadeMats.push(faceMat);
    [[0, 0.88, 0], [0, -0.88, Math.PI], [0.88, 0, Math.PI / 2], [-0.88, 0, -Math.PI / 2]].forEach(function (f) {
      var face = new THREE.Mesh(new THREE.CircleGeometry(0.82, 28), faceMat);
      face.position.set(cx + f[0], 8.7, cz + f[1]);
      face.rotation.y = f[2];
      scene.add(face);
    });
    var roof = new THREE.Mesh(new THREE.ConeGeometry(1.65, 1.9, 4),
      new THREE.MeshStandardMaterial({ color: 0x37424e, roughness: 0.55, metalness: 0.35, envMapIntensity: 0.8 }));
    roof.rotation.y = Math.PI / 4;
    roof.position.set(cx, 11.0, cz);
    roof.castShadow = !lowQ;
    scene.add(roof);
    var finial = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xc9a24d, roughness: 0.3, metalness: 0.85, envMapIntensity: 1.4 }));
    finial.position.set(cx, 12.1, cz);
    scene.add(finial);
    addCollider(cx, cz, 1.9, 1.9, 10);
  })();

  /* ---------------- 14 Words: contact AO + volumetric light ----------------
     Word 5 (AO): one instanced soft-dark decal under every collider so
     buildings, trees, benches and stalls sit IN the ground instead of
     floating on it — plus a vertical gradient skirt at building bases.
     Word 12 (volumetric): merged additive sun-shaft quads in the street
     canyons (sunset), low mist sprites near fountain/plaza/streets. */
  var mistMats = [], mistSprites = [], contactAOCount = 0, shaftMesh = null;
  (function contactAO() {
    var spots = colliders.filter(function (c) {
      var w = c.maxX - c.minX, d = c.maxZ - c.minZ;
      return w < 22 && d < 22;
    });
    contactAOCount = spots.length;
    var aoTex = canvasTex(128, 128, function (g) {
      var grad = g.createRadialGradient(64, 64, 6, 64, 64, 63);
      grad.addColorStop(0, 'rgba(4,5,10,0.92)');
      grad.addColorStop(0.62, 'rgba(4,5,10,0.55)');
      grad.addColorStop(1, 'rgba(4,5,10,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    });
    var mat = new THREE.MeshBasicMaterial({
      map: aoTex, transparent: true, opacity: 0.5, depthWrite: false
    });
    var inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, spots.length);
    var dummy = new THREE.Object3D();
    spots.forEach(function (c, i) {
      var w = c.maxX - c.minX, d = c.maxZ - c.minZ;
      var grow = c.h > 7 ? 3.4 : 1.5;
      dummy.position.set((c.minX + c.maxX) / 2, 0.245, (c.minZ + c.maxZ) / 2);
      dummy.rotation.set(-Math.PI / 2, 0, 0);
      dummy.scale.set(w + grow, d + grow, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.renderOrder = 1;
    scene.add(inst);
  })();
  (function sunShafts() {
    if (lowQ) return;
    // merged quads: each is a slanted sheet of warm haze across a street,
    // aligned so light appears to pour between towers at sunset.
    var pos = [], uv = [], idx = [], vi = 0;
    var sunAz = Math.atan2(-0.82, -0.34); // sunset azimuth
    var spots = [];
    ROADS.forEach(function (c) {
      [-45, -15, 15, 45].forEach(function (d) {
        if (rand() > 0.42) spots.push([c, d + (rand() - 0.5) * 8]);
        if (rand() > 0.42) spots.push([d + (rand() - 0.5) * 8, c]);
      });
    });
    spots.forEach(function (p) {
      var w = 7 + rand() * 9;          // sheet width across street
      var top = 16 + rand() * 22;      // top height
      var lean = 9 + rand() * 7;       // horizontal slant toward sun
      var dx = Math.sin(sunAz), dz = Math.cos(sunAz);
      var px = -dz, pz = dx;           // perpendicular (sheet width dir)
      var cx = p[0], cz = p[1];
      // quad corners: bottom edge on street, top edge shifted sunward
      var corners = [
        [cx - px * w / 2, 0.3, cz - pz * w / 2, 0, 0],
        [cx + px * w / 2, 0.3, cz + pz * w / 2, 1, 0],
        [cx + px * w / 2 - dx * lean, top, cz + pz * w / 2 - dz * lean, 1, 1],
        [cx - px * w / 2 - dx * lean, top, cz - pz * w / 2 - dz * lean, 0, 1]
      ];
      corners.forEach(function (c) { pos.push(c[0], c[1], c[2]); uv.push(c[3], c[4]); });
      idx.push(vi, vi + 1, vi + 2, vi, vi + 2, vi + 3);
      vi += 4;
    });
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    var mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, fog: false,
      uniforms: { uBeam: fxU.uBeam, uSunColW: fxU.uSunColW, uTime: fxU.uTime },
      vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv;' +
        ' vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xyz;' +
        ' gl_Position = projectionMatrix * viewMatrix * wp; }',
      fragmentShader: [
        'uniform float uBeam; uniform vec3 uSunColW; uniform float uTime;',
        'varying vec2 vUv; varying vec3 vW;',
        'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }',
        'void main(){',
        ' float edge = sin(vUv.x * 3.14159);',
        ' float vert = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.45, 1.0, vUv.y));',
        ' float dist = length(cameraPosition - vW);',
        ' float fade = smoothstep(6.0, 26.0, dist) * (1.0 - smoothstep(120.0, 240.0, dist));',
        ' float shimmer = 0.85 + 0.15 * sin(uTime * 0.35 + vW.x * 0.14 + vW.z * 0.11);',
        ' float a = edge * edge * vert * fade * shimmer * uBeam * 0.24;',
        ' a += (hash(gl_FragCoord.xy) - 0.5) * 0.008;', // dither vs banding
        ' gl_FragColor = vec4(uSunColW, max(a, 0.0));',
        '}'
      ].join('\n')
    });
    shaftMesh = new THREE.Mesh(geo, mat);
    shaftMesh.renderOrder = 6;
    shaftMesh.frustumCulled = false;
    scene.add(shaftMesh);
  })();
  (function mist() {
    var n = lowQ ? 10 : 30;
    var centres = [[-15, -15], [15, 15], [45, -15], [-45, 15], [0, 0], [0, -30], [30, 0], [-30, 30]];
    for (var i = 0; i < n; i++) {
      var c = centres[i % centres.length];
      var m = new THREE.SpriteMaterial({
        map: softTex, color: 0xd8c4b8, transparent: true, opacity: 0.07,
        depthWrite: false
      });
      m.userData.base = 0.05 + rand() * 0.07;
      var sp = new THREE.Sprite(m);
      sp.position.set(c[0] + (rand() - 0.5) * 22, 1.1 + rand() * 2.2, c[1] + (rand() - 0.5) * 22);
      sp.scale.set(16 + rand() * 18, 4 + rand() * 3.5, 1);
      sp.userData.drift = 0.25 + rand() * 0.5;
      sp.renderOrder = 5;
      scene.add(sp);
      mistMats.push(m); mistSprites.push(sp);
    }
  })();

  /* ---------------- landmarks ---------------- */
  var LANDMARKS = [
    { name: 'Fountain Park', x: -15, z: -7.6, y: 0.22, desc: 'The old fountain still throws coins back as wishes.' },
    { name: 'Obelisk Plaza', x: 15, z: 21.2, y: 0.22, desc: 'Granite, gold and a ring of light — the district\'s compass.' },
    { name: 'Night Market', x: 45, z: -15, y: 0.22, desc: 'String lights, hot grills and the best dumplings after dark.' },
    { name: 'Aurora Spire', x: -15, z: 23.6, y: 0.22, desc: 'Its crown changes colour with the sky. Nobody admits who controls it.' },
    { name: 'Meridian Spire', x: 45, z: 53.6, y: 0.22, desc: 'The tallest address in the district — beacon blinking over the rooftops.' },
    { name: 'Harbor Spire', x: -45, z: -36.4, y: 0.22, desc: 'Built for sailors who never came. The neon stayed anyway.' },
    { name: 'Neon Line Crossing', x: 33.5, z: -41.5, y: 0.22, desc: 'Stand under the elevated line and feel the city hum overhead.' },
    { name: 'Neon District Bus Stop', x: 3.6, z: 44, y: 0, desc: '"Visit after dark," says the poster. You already are.' },
    { name: 'Sunset Parking Lot', x: -45, z: 15, y: 0.22, desc: 'Golden hour turns every windshield into a small sunset.' },
    { name: 'East Ramp Lookout', x: 75, z: 4.6, y: 2.25, desc: 'A stunt ramp by day, the district\'s cheapest rooftop by evening.' },
    { name: 'Mural Wall', x: -20.2, z: -15, y: 0.22, desc: 'Painted by the city, for the city. Fresh every spring.' },
    { name: 'Clock Tower Corner', x: 24.2, z: -20.8, y: 0.22, desc: 'It is always 6:55 here — five minutes before the lights come on.' }
  ];
  var markerGroup = new THREE.Group();
  scene.add(markerGroup);
  LANDMARKS.forEach(function (lm, i) {
    lm.found = false;
    var g = new THREE.Group();
    var ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd23e, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide
    });
    var ring = new THREE.Mesh(new THREE.RingGeometry(1.15, 1.42, 40), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.09;
    g.add(ring);
    var discMat = new THREE.MeshBasicMaterial({
      map: softTex, color: 0xffd23e, transparent: true, opacity: 0.4,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    var disc = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.07;
    g.add(disc);
    var beamMat = new THREE.MeshBasicMaterial({
      color: 0xffd23e, transparent: true, opacity: 0.07,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    });
    var beam = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 1.05, 26, 14, 1, true), beamMat);
    beam.position.y = 13;
    g.add(beam);
    var gemMat = new THREE.MeshStandardMaterial({
      color: 0xffd23e, emissive: 0xffa812, emissiveIntensity: 1.15,
      roughness: 0.25, metalness: 0.4, envMapIntensity: 1.2
    });
    var gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.42), gemMat);
    gem.position.y = 2.1;
    g.add(gem);
    var glowMat = new THREE.SpriteMaterial({
      map: softTex, color: 0xffd23e, transparent: true, opacity: 0.55,
      depthWrite: false, blending: THREE.AdditiveBlending
    });
    var glow = new THREE.Sprite(glowMat);
    glow.scale.set(3.4, 3.4, 1);
    glow.position.y = 2.1;
    g.add(glow);
    g.position.set(lm.x, lm.y, lm.z);
    markerGroup.add(g);
    lm.group = g; lm.ring = ring; lm.gem = gem; lm.beam = beam;
    lm.ringMat = ringMat; lm.discMat = discMat; lm.beamMat = beamMat;
    lm.gemMat = gemMat; lm.glowMat = glowMat; lm.phase = i * 1.37;
  });
  function setMarkerFound(lm) {
    lm.ringMat.color.setHex(0x37e08b);
    lm.discMat.color.setHex(0x37e08b); lm.discMat.opacity = 0.22;
    lm.beam.visible = false;
    lm.gemMat.color.setHex(0x37e08b); lm.gemMat.emissive.setHex(0x1d9e5f);
    lm.glowMat.color.setHex(0x37e08b); lm.glowMat.opacity = 0.3;
  }
  function resetMarkers() {
    LANDMARKS.forEach(function (lm) {
      lm.found = false;
      lm.ringMat.color.setHex(0xffd23e);
      lm.discMat.color.setHex(0xffd23e); lm.discMat.opacity = 0.4;
      lm.beam.visible = true;
      lm.gemMat.color.setHex(0xffd23e); lm.gemMat.emissive.setHex(0xffa812);
      lm.glowMat.color.setHex(0xffd23e); lm.glowMat.opacity = 0.55;
    });
  }

  /* ---------------- audio (all synthesized) ---------------- */
  var audio = { ctx: null, muted: false };
  function initAudio() {
    if (audio.ctx) { if (audio.ctx.state === 'suspended') audio.ctx.resume(); return; }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      var ctx = new AC();
      audio.ctx = ctx;
      audio.master = ctx.createGain();
      audio.master.gain.value = audio.muted ? 0 : 0.9;
      audio.master.connect(ctx.destination);
      var len = ctx.sampleRate * 2;
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var data = buf.getChannelData(0), last = 0;
      for (var i = 0; i < len; i++) {
        var white = Math.random() * 2 - 1;
        last = (last + 0.03 * white) / 1.03;
        data[i] = last * 3.2;
      }
      audio.noiseBuf = buf;
      var hum = ctx.createBufferSource(); hum.buffer = buf; hum.loop = true;
      var humFilter = ctx.createBiquadFilter(); humFilter.type = 'lowpass'; humFilter.frequency.value = 240;
      audio.humGain = ctx.createGain(); audio.humGain.gain.value = 0.05;
      hum.connect(humFilter); humFilter.connect(audio.humGain); audio.humGain.connect(audio.master);
      hum.start();
      // soft air / breeze layer
      var air = ctx.createBufferSource(); air.buffer = buf; air.loop = true; air.playbackRate.value = 0.6;
      var airFilter = ctx.createBiquadFilter(); airFilter.type = 'bandpass'; airFilter.frequency.value = 620; airFilter.Q.value = 0.45;
      audio.airGain = ctx.createGain(); audio.airGain.gain.value = 0.014;
      air.connect(airFilter); airFilter.connect(audio.airGain); audio.airGain.connect(audio.master);
      air.start();
    } catch (e) { audio.ctx = null; }
  }
  function blip(freq, dur, type, vol, slideTo) {
    if (!audio.ctx || audio.muted) return;
    var ctx = audio.ctx, t = ctx.currentTime;
    var osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = type || 'sine'; osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol || 0.16, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(audio.master);
    osc.start(t); osc.stop(t + dur + 0.02);
  }
  function noiseBurst(dur, freq, vol, type) {
    if (!audio.ctx || audio.muted) return;
    var ctx = audio.ctx, t = ctx.currentTime;
    var src = ctx.createBufferSource(); src.buffer = audio.noiseBuf;
    src.playbackRate.value = 1.4;
    var f = ctx.createBiquadFilter(); f.type = type || 'lowpass'; f.frequency.value = freq;
    var g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f); f.connect(g); g.connect(audio.master);
    src.start(t); src.stop(t + dur + 0.03);
  }
  function hornSound() { blip(392, 0.32, 'square', 0.045); blip(494, 0.32, 'square', 0.036); }
  function shutterSound() {
    noiseBurst(0.05, 5200, 0.22, 'highpass');
    setTimeout(function () { noiseBurst(0.07, 3600, 0.16, 'highpass'); }, 90);
  }
  function chimeSound() {
    [880, 1174.66, 1567.98].forEach(function (f, i) {
      setTimeout(function () { blip(f, 0.5, 'sine', 0.11); }, i * 110);
    });
  }
  function setMuted(m) {
    audio.muted = m;
    if (audio.master) audio.master.gain.value = m ? 0 : 0.9;
    document.getElementById('muteBtn').textContent = m ? '🔇' : '🔊';
  }

  /* ---------------- game state ---------------- */
  var BEST_KEY = 'city-explorer-best-v1';
  var best = null;
  try { best = JSON.parse(localStorage.getItem(BEST_KEY) || 'null'); } catch (e) { best = null; }
  var SPAWN = { x: 0, z: 38, yaw: 0 }; // central avenue, facing north (-z)
  var game = {
    state: 'menu', // menu | playing | paused | won
    time: 0, found: 0, freeRoam: false, shake: 0
  };
  var player = {
    x: SPAWN.x, z: SPAWN.z, y: 0, vy: 0, grounded: true,
    yaw: SPAWN.yaw, pitch: -0.08, vx: 0, vz: 0, bobPhase: 0, bobAmt: 0, stepSide: 1, landSquash: 0
  };

  /* ---------------- collision / ground ---------------- */
  function groundHeightAt(x, z) {
    var r = rampHeightAt(x, z);
    if (r > 0) return r;
    for (var i = 0; i < BLOCKS.length; i++) {
      for (var j = 0; j < BLOCKS.length; j++) {
        if (Math.abs(x - BLOCKS[i]) < 9.8 && Math.abs(z - BLOCKS[j]) < 9.8) return 0.22;
      }
    }
    return 0;
  }
  function collidePlayer(radius) {
    for (var i = 0; i < colliders.length; i++) {
      var c = colliders[i];
      if (player.x < c.minX - radius || player.x > c.maxX + radius ||
          player.z < c.minZ - radius || player.z > c.maxZ + radius) continue;
      var nx = clamp(player.x, c.minX, c.maxX);
      var nz = clamp(player.z, c.minZ, c.maxZ);
      var dx = player.x - nx, dz = player.z - nz;
      var d2 = dx * dx + dz * dz;
      if (d2 > radius * radius) continue;
      if (d2 < 0.0001) {
        var pl = player.x - c.minX, pr = c.maxX - player.x, pt = player.z - c.minZ, pb = c.maxZ - player.z;
        var m = Math.min(pl, pr, pt, pb);
        if (m === pl) player.x = c.minX - radius;
        else if (m === pr) player.x = c.maxX + radius;
        else if (m === pt) player.z = c.minZ - radius;
        else player.z = c.maxZ + radius;
      } else {
        var d = Math.sqrt(d2);
        player.x = nx + dx / d * radius;
        player.z = nz + dz / d * radius;
      }
    }
    player.x = clamp(player.x, -BOUND, BOUND);
    player.z = clamp(player.z, -BOUND, BOUND);
  }

  /* ---------------- HUD ---------------- */
  var el = {};
  ['hud', 'timer', 'count', 'objective', 'compass', 'feed', 'toast', 'flash',
   'minimap', 'checklist', 'checkItems', 'landmarkCard', 'lmName', 'lmDesc', 'lmCount'].forEach(function (id) {
    el[id] = document.getElementById(id);
  });
  var toastTimer = null;
  function toast(msg, ms) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.hidden = true; }, ms || 2300);
  }
  function feed(msg, hot) {
    var item = document.createElement('div');
    item.className = 'item' + (hot ? ' hot' : '');
    item.textContent = msg;
    el.feed.appendChild(item);
    while (el.feed.children.length > 4) el.feed.removeChild(el.feed.firstChild);
    setTimeout(function () {
      item.style.transition = 'opacity .5s';
      item.style.opacity = '0';
      setTimeout(function () { if (item.parentNode) item.parentNode.removeChild(item); }, 520);
    }, 3400);
  }
  function buildChecklist() {
    el.checkItems.innerHTML = '';
    LANDMARKS.forEach(function (lm) {
      var li = document.createElement('li');
      li.className = lm.found ? 'found' : '';
      li.innerHTML = '<span class="box">' + (lm.found ? '✓' : '') + '</span>' + lm.name;
      el.checkItems.appendChild(li);
    });
  }
  function nearestLandmark() {
    var bestLm = null, bestD = 1e9;
    LANDMARKS.forEach(function (lm) {
      if (lm.found) return;
      var d = Math.hypot(lm.x - player.x, lm.z - player.z);
      if (d < bestD) { bestD = d; bestLm = lm; }
    });
    return { lm: bestLm, dist: bestD };
  }
  function updateObjective() {
    var n = nearestLandmark();
    if (!n.lm) {
      el.objective.textContent = '✦ All 12 discovered — free roam';
      return;
    }
    var dx = n.lm.x - player.x, dz = n.lm.z - player.z;
    var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    var dot = (dx * fx + dz * fz) / (n.dist || 1);
    var cross = fx * dz - fz * dx;
    var arrow = dot > 0.72 ? '↑' : dot < -0.72 ? '↓' : (cross > 0 ? '→' : '←');
    el.objective.textContent = '📍 ' + n.lm.name + ' · ' + Math.round(n.dist) + 'm ' + arrow;
  }
  var COMPASS_POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  function updateCompass() {
    // yaw 0 faces north (-z); heading degrees clockwise from north
    var deg = ((-player.yaw) * 180 / Math.PI % 360 + 360) % 360;
    var idx = Math.round(deg / 45) % 8;
    el.compass.textContent = COMPASS_POINTS[idx] + ' ' + Math.round(deg) + '°';
  }
  function drawMinimap(t) {
    var cv = el.minimap, g = cv.getContext('2d');
    var S = cv.width, scale = S / (BOUND * 2 + 14);
    function mx(x) { return (x + BOUND + 7) * scale; }
    function mz(z) { return (z + BOUND + 7) * scale; }
    g.clearRect(0, 0, S, S);
    g.fillStyle = 'rgba(10,14,30,0.85)';
    g.fillRect(0, 0, S, S);
    // blocks
    g.fillStyle = 'rgba(90,110,160,0.35)';
    BLOCKS.forEach(function (bx) {
      BLOCKS.forEach(function (bz) {
        g.fillRect(mx(bx - 9.8), mz(bz - 9.8), 19.6 * scale, 19.6 * scale);
      });
    });
    // roads
    g.strokeStyle = 'rgba(190,205,240,0.5)';
    g.lineWidth = Math.max(2, ROAD_W * scale * 0.72);
    ROADS.forEach(function (c) {
      g.beginPath(); g.moveTo(mx(c), mz(-BOUND)); g.lineTo(mx(c), mz(BOUND)); g.stroke();
      g.beginPath(); g.moveTo(mx(-BOUND), mz(c)); g.lineTo(mx(BOUND), mz(c)); g.stroke();
    });
    // civilians
    g.fillStyle = 'rgba(220,228,245,0.75)';
    civilians.forEach(function (c) {
      g.beginPath(); g.arc(mx(c.x), mz(c.z), 1.6, 0, Math.PI * 2); g.fill();
    });
    // landmarks
    LANDMARKS.forEach(function (lm) {
      var pulse = lm.found ? 0 : Math.sin(t * 4 + lm.phase) * 0.9;
      g.fillStyle = lm.found ? '#37e08b' : '#ffd23e';
      g.beginPath(); g.arc(mx(lm.x), mz(lm.z), 3.1 + pulse, 0, Math.PI * 2); g.fill();
      if (!lm.found) {
        g.strokeStyle = 'rgba(255,210,62,0.65)';
        g.lineWidth = 1.4;
        g.beginPath(); g.arc(mx(lm.x), mz(lm.z), 5.6 + pulse * 1.6, 0, Math.PI * 2); g.stroke();
      }
    });
    // player arrow
    var px = mx(player.x), pz = mz(player.z);
    var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    var ang = Math.atan2(fz, fx);
    g.save();
    g.translate(px, pz); g.rotate(ang);
    g.fillStyle = '#ffffff';
    g.strokeStyle = 'rgba(0,0,0,0.65)'; g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(7, 0); g.lineTo(-4.5, 4.2); g.lineTo(-2.2, 0); g.lineTo(-4.5, -4.2);
    g.closePath(); g.fill(); g.stroke();
    g.restore();
    // north marker
    g.fillStyle = '#7df9ff';
    g.font = '900 11px Arial'; g.textAlign = 'center';
    g.fillText('N', S - 11, 15);
  }
  function showBest() {
    var startBest = document.getElementById('startBest');
    if (best && best.time) {
      startBest.hidden = false;
      startBest.textContent = '🏆 Best full tour: ' + fmtTime(best.time);
    } else startBest.hidden = true;
  }
  var lmCardTimer = null;
  function showLandmarkCard(lm) {
    el.lmName.textContent = '📸 ' + lm.name;
    el.lmDesc.textContent = lm.desc;
    el.lmCount.textContent = game.found + ' / ' + LANDMARKS.length + ' discovered';
    el.landmarkCard.hidden = false;
    el.landmarkCard.classList.remove('show');
    void el.landmarkCard.offsetWidth;
    el.landmarkCard.classList.add('show');
    clearTimeout(lmCardTimer);
    lmCardTimer = setTimeout(function () { el.landmarkCard.hidden = true; }, 4600);
  }

  /* ---------------- flow ---------------- */
  function resetRun() {
    game.time = 0; game.found = 0; game.freeRoam = false; game.shake = 0;
    player.x = SPAWN.x; player.z = SPAWN.z; player.y = groundHeightAt(SPAWN.x, SPAWN.z);
    player.vy = 0; player.vx = 0; player.vz = 0;
    player.yaw = SPAWN.yaw; player.pitch = -0.08; player.bobAmt = 0; player.landSquash = 0;
    hero.faceYaw = Math.PI; hero.attackT = -1; hero.phase = 0; hero.moveAmt = 0; hero.airAmt = 0; hero.sprintAmt = 0;
    camSnap = true;
    resetMarkers();
    buildChecklist();
    el.count.textContent = '📸 0/' + LANDMARKS.length;
    el.timer.textContent = '0:00';
    el.landmarkCard.hidden = true;
    updateObjective();
  }
  function lockPointer() {
    if (isTouch) return;
    var canvas = renderer.domElement;
    if (canvas.requestPointerLock) {
      var p = canvas.requestPointerLock();
      if (p && p.catch) p.catch(function () { /* drag-look still works */ });
    }
  }
  function startGame() {
    initAudio();
    resetRun();
    game.state = 'playing';
    document.getElementById('startScreen').hidden = true;
    document.getElementById('winScreen').hidden = true;
    document.getElementById('pauseScreen').hidden = true;
    el.hud.hidden = false;
    if (isTouch) document.getElementById('touch').hidden = false;
    lockPointer();
    toast('Find all 12 landmarks 📸', 2600);
    blip(659, 0.16, 'sine', 0.1);
    setTimeout(function () { blip(880, 0.22, 'sine', 0.1); }, 130);
  }
  function pauseGame() {
    if (game.state !== 'playing') return;
    game.state = 'paused';
    document.getElementById('pauseScreen').hidden = false;
    if (document.exitPointerLock) document.exitPointerLock();
  }
  function resumeGame() {
    if (game.state !== 'paused') return;
    game.state = 'playing';
    document.getElementById('pauseScreen').hidden = true;
    initAudio();
    lockPointer();
  }
  function winGame() {
    game.state = 'won';
    var isBest = !best || game.time < best.time;
    if (isBest) {
      best = { time: game.time };
      try { localStorage.setItem(BEST_KEY, JSON.stringify(best)); } catch (e) { /* private mode */ }
    }
    document.getElementById('statTime').textContent = fmtTime(game.time);
    document.getElementById('statFound').textContent = game.found + '/' + LANDMARKS.length;
    document.getElementById('winBest').textContent = isBest
      ? '🏆 New best tour time!'
      : '🏆 Best tour: ' + fmtTime(best.time);
    document.getElementById('winScreen').hidden = false;
    if (document.exitPointerLock) document.exitPointerLock();
    [523.25, 659.25, 783.99, 1046.5].forEach(function (f, i) {
      setTimeout(function () { blip(f, 0.55, 'sine', 0.12); }, i * 150);
    });
    showBest();
  }
  function keepExploring() {
    game.freeRoam = true;
    game.state = 'playing';
    document.getElementById('winScreen').hidden = true;
    initAudio();
    lockPointer();
    toast('Free roam — the city is yours ✦', 2400);
  }
  function discover(lm) {
    lm.found = true;
    game.found++;
    setMarkerFound(lm);
    buildChecklist();
    el.count.textContent = '📸 ' + game.found + '/' + LANDMARKS.length;
    // photo flash
    el.flash.style.transition = 'none';
    el.flash.style.opacity = '0.85';
    requestAnimationFrame(function () {
      el.flash.style.transition = 'opacity .45s';
      el.flash.style.opacity = '0';
    });
    shutterSound();
    setTimeout(chimeSound, 140);
    showLandmarkCard(lm);
    feed('📸 ' + lm.name + '  (' + game.found + '/' + LANDMARKS.length + ')', true);
    var left = LANDMARKS.length - game.found;
    if (left === 6) toast('Half the city discovered ✦', 2200);
    else if (left === 3) toast('Only 3 landmarks left!', 2200);
    else if (left === 1) toast('One last landmark…', 2200);
    updateObjective();
    if (game.found >= LANDMARKS.length && !game.freeRoam) {
      setTimeout(function () { if (game.state === 'playing') winGame(); }, 1500);
    }
  }

  /* ---------------- input ---------------- */
  var keys = {};
  window.addEventListener('keydown', function (e) {
    var k = e.key.toLowerCase();
    keys[k] = true;
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].indexOf(k) >= 0) e.preventDefault();
    if (k === 'm') { initAudio(); setMuted(!audio.muted); }
    if (k === 'v' && !e.repeat) toggleCamMode();
    if (k === 'f' && !e.repeat) hero.tryAttack();
    if (k === '1') setTimeOfDay('day', true);
    if (k === '2') setTimeOfDay('sunset', true);
    if (k === '3') setTimeOfDay('night', true);
    if (k === 'tab') { e.preventDefault(); el.checklist.hidden = !el.checklist.hidden; }
    if (k === 'escape' || k === 'p') {
      if (game.state === 'playing') pauseGame();
      else if (game.state === 'paused') resumeGame();
    }
    if (k === 'enter') {
      if (game.state === 'menu' || game.state === 'won') startGame();
      else if (game.state === 'paused') resumeGame();
    }
  });
  window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });

  var pointerLocked = false;
  document.addEventListener('pointerlockchange', function () {
    var was = pointerLocked;
    pointerLocked = document.pointerLockElement === renderer.domElement;
    if (was && !pointerLocked && game.state === 'playing' && !isTouch) pauseGame();
  });
  document.addEventListener('mousemove', function (e) {
    if (!pointerLocked || game.state !== 'playing') return;
    player.yaw -= e.movementX * 0.0021;
    player.pitch = clamp(player.pitch - e.movementY * 0.0021, -1.35, 1.35);
  });
  // drag-look fallback (mouse or touch on the right side)
  var dragLook = null;
  renderer.domElement.addEventListener('pointerdown', function (e) {
    if (game.state !== 'playing' || pointerLocked) return;
    if (e.pointerType === 'touch' && e.clientX < window.innerWidth * 0.42) return; // joystick zone
    dragLook = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointermove', function (e) {
    if (!dragLook || e.pointerId !== dragLook.id || game.state !== 'playing') return;
    player.yaw -= (e.clientX - dragLook.x) * 0.0042;
    player.pitch = clamp(player.pitch - (e.clientY - dragLook.y) * 0.0042, -1.35, 1.35);
    dragLook.x = e.clientX; dragLook.y = e.clientY;
  });
  window.addEventListener('pointerup', function (e) {
    if (dragLook && e.pointerId === dragLook.id) dragLook = null;
  });
  window.addEventListener('pointercancel', function () { dragLook = null; });

  // touch joystick + buttons
  var joy = { active: false, id: null, x: 0, y: 0, cx: 0, cy: 0 };
  var touchBtns = { sprint: false, jump: false };
  (function touchControls() {
    var base = document.getElementById('joyBase');
    var nub = document.getElementById('joyNub');
    var zone = document.getElementById('joyZone');
    function setNub(dx, dy) {
      nub.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    }
    zone.addEventListener('pointerdown', function (e) {
      e.preventDefault(); initAudio();
      joy.active = true; joy.id = e.pointerId;
      joy.cx = e.clientX; joy.cy = e.clientY; joy.x = 0; joy.y = 0;
      base.style.left = (e.clientX - 55) + 'px';
      base.style.top = (e.clientY - 55) + 'px';
      base.classList.add('on');
      setNub(0, 0);
    });
    window.addEventListener('pointermove', function (e) {
      if (!joy.active || e.pointerId !== joy.id) return;
      var dx = e.clientX - joy.cx, dy = e.clientY - joy.cy;
      var d = Math.hypot(dx, dy), max = 46;
      if (d > max) { dx = dx / d * max; dy = dy / d * max; }
      joy.x = dx / max; joy.y = dy / max;
      setNub(dx, dy);
    });
    function endJoy(e) {
      if (!joy.active || (e.pointerId != null && e.pointerId !== joy.id)) return;
      joy.active = false; joy.x = 0; joy.y = 0;
      base.classList.remove('on');
      setNub(0, 0);
    }
    window.addEventListener('pointerup', endJoy);
    window.addEventListener('pointercancel', endJoy);
    [['tSprint', 'sprint'], ['tJump', 'jump']].forEach(function (def) {
      var btn = document.getElementById(def[0]);
      btn.addEventListener('pointerdown', function (e) {
        e.preventDefault(); initAudio();
        touchBtns[def[1]] = true; btn.classList.add('on');
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) {
        btn.addEventListener(ev, function () {
          touchBtns[def[1]] = false; btn.classList.remove('on');
        });
      });
      btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    });
  })();

  document.querySelectorAll('[data-time]').forEach(function (b) {
    b.addEventListener('click', function () { setTimeOfDay(b.getAttribute('data-time'), true); });
  });
  document.getElementById('muteBtn').addEventListener('click', function () { initAudio(); setMuted(!audio.muted); });
  document.getElementById('pauseBtn').addEventListener('click', function () {
    if (game.state === 'playing') pauseGame();
  });
  document.getElementById('camBtn').addEventListener('click', function () { toggleCamMode(); });
  var tAttackBtn = document.getElementById('tAttack');
  if (tAttackBtn) tAttackBtn.addEventListener('pointerdown', function (e) {
    e.preventDefault(); initAudio(); hero.tryAttack();
  });
  document.getElementById('listBtn').addEventListener('click', function () {
    el.checklist.hidden = !el.checklist.hidden;
  });
  document.getElementById('startBtn').addEventListener('click', startGame);
  document.getElementById('againBtn').addEventListener('click', startGame);
  document.getElementById('roamBtn').addEventListener('click', keepExploring);
  document.getElementById('resumeBtn').addEventListener('click', resumeGame);
  document.getElementById('restartBtn').addEventListener('click', startGame);
  renderer.domElement.addEventListener('click', function () {
    if (game.state === 'playing' && !pointerLocked && !isTouch) lockPointer();
  });

  /* ---------------- player update ---------------- */
  function updatePlayer(dt) {
    var fwdIn = (keys['w'] || keys['arrowup'] ? 1 : 0) - (keys['s'] || keys['arrowdown'] ? 1 : 0);
    var strafeIn = (keys['d'] || keys['arrowright'] ? 1 : 0) - (keys['a'] || keys['arrowleft'] ? 1 : 0);
    if (joy.active) { fwdIn += -joy.y; strafeIn += joy.x; }
    var mag = Math.hypot(fwdIn, strafeIn);
    if (mag > 1) { fwdIn /= mag; strafeIn /= mag; mag = 1; }
    var sprint = keys['shift'] || touchBtns.sprint;
    var speed = sprint ? 9.2 : 5.1;
    var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    var rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    var wishX = (fx * fwdIn + rx * strafeIn) * speed;
    var wishZ = (fz * fwdIn + rz * strafeIn) * speed;
    var accelK = 1 - Math.exp(-dt * 11);
    player.vx = lerp(player.vx, wishX, accelK);
    player.vz = lerp(player.vz, wishZ, accelK);
    player.x += player.vx * dt;
    player.z += player.vz * dt;
    collidePlayer(0.45);

    // vertical: ground follow + jump
    var groundY = groundHeightAt(player.x, player.z);
    if ((keys[' '] || touchBtns.jump) && player.grounded) {
      player.vy = 5.4;
      player.grounded = false;
      noiseBurst(0.08, 700, 0.05);
    }
    if (!player.grounded || player.y > groundY + 0.02) {
      player.vy -= 15.5 * dt;
      player.y += player.vy * dt;
      if (player.y <= groundY) {
        player.y = groundY;
        player.vy = 0;
        if (!player.grounded) { noiseBurst(0.1, 500, 0.09); player.landSquash = 1; } // landing thud + squash
        player.grounded = true;
      }
    } else {
      // smooth step up/down curbs and ramps
      player.y = lerp(player.y, groundY, 1 - Math.exp(-dt * 16));
      if (Math.abs(player.y - groundY) < 0.01) player.y = groundY;
      player.grounded = true;
    }

    // head-bob + footsteps
    var moveSpeed = Math.hypot(player.vx, player.vz);
    var bobTarget = (player.grounded && moveSpeed > 0.6) ? clamp(moveSpeed / 9.2, 0.35, 1) : 0;
    player.bobAmt = lerp(player.bobAmt, bobTarget, 1 - Math.exp(-dt * 8));
    if (player.bobAmt > 0.02) {
      var prevSin = Math.sin(player.bobPhase);
      player.bobPhase += dt * (4.6 + moveSpeed * 0.85);
      var nowSin = Math.sin(player.bobPhase);
      if (prevSin > 0 && nowSin <= 0 || prevSin < 0 && nowSin >= 0) {
        player.stepSide *= -1;
        if (player.grounded && moveSpeed > 1.2) {
          noiseBurst(0.07, sprint ? 900 : 650, sprint ? 0.075 : 0.05);
        }
      }
    }

    // gentle push from civilian cars (never any damage)
    civilians.forEach(function (c) {
      var dx = player.x - c.x, dz = player.z - c.z;
      var d = Math.hypot(dx, dz);
      if (d < 1.9 && d > 0.01 && player.y < 1.4) {
        var push = 1.9 - d;
        player.x += dx / d * push;
        player.z += dz / d * push;
        player.vx += dx / d * 2.2;
        player.vz += dz / d * 2.2;
        game.shake = Math.min(0.5, game.shake + 0.22);
        noiseBurst(0.12, 420, 0.12);
        collidePlayer(0.45);
      }
    });

    // landmark discovery
    if (!game.freeRoam || game.found < LANDMARKS.length) {
      for (var i = 0; i < LANDMARKS.length; i++) {
        var lm = LANDMARKS[i];
        if (lm.found) continue;
        var dd = Math.hypot(lm.x - player.x, lm.z - player.z);
        if (dd < 3.3 && Math.abs(player.y - lm.y) < 3.2) { discover(lm); break; }
      }
    }
  }

  /* ---------------- ambient updates ---------------- */
  function updateCivilians(dt) {
    civilians.forEach(function (c) {
      var p = c.loop.at(c.d + 8);
      var aheadDist = Math.hypot(p.x - player.x, p.z - player.z);
      var directDist = Math.hypot(c.x - player.x, c.z - player.z);
      var target = c.baseSpeed;
      if (game.state === 'playing' && (aheadDist < 6.5 || directDist < 5.5)) target = 0;
      else if (game.state === 'playing' && aheadDist < 12) target = c.baseSpeed * 0.35;
      c.speed = lerp(c.speed, target, 1 - Math.exp(-dt * 2.6));
      c.d += c.speed * dt;
      var pos = c.loop.at(c.d);
      c.x = pos.x; c.z = pos.z; c.heading = pos.heading;
      c.mesh.position.set(pos.x, 0, pos.z);
      c.mesh.rotation.y = pos.heading;
      c.mesh.userData.wheels.forEach(function (w) { w.wheel.rotation.x += c.speed * dt / 0.36; });
      c.honkCooldown -= dt;
      if (game.state === 'playing' && aheadDist < 9 && c.speed > 2 && c.honkCooldown <= 0) {
        c.honkCooldown = 7 + rand() * 7;
        hornSound();
      }
    });
  }
  function updateAmbient(dt, t) {
    fxU.uTime.value = t;
    mistSprites.forEach(function (sp) {
      sp.position.x += sp.userData.drift * dt;
      if (sp.position.x > 86) sp.position.x = -86;
    });
    updateCivilians(dt);
    updateTraffic(t);
    train.d += train.speed * dt;
    train.cars.forEach(function (car, i) {
      var p = train.path.at(train.d - i * 11.8);
      car.position.set(p.x, 11.3, p.z);
      car.rotation.y = p.heading;
    });
    peds.forEach(function (ped) {
      ped.d += ped.speed * dt;
      var p = ped.loop.at(ped.d);
      var swing = Math.sin(t * 5.6 * ped.speed + ped.phase);
      ped.mesh.position.set(p.x, 0.22 + Math.abs(Math.cos(t * 5.6 * ped.speed + ped.phase)) * 0.045, p.z);
      ped.mesh.rotation.y = p.heading;
      ped.legL.rotation.x = swing * 0.62;
      ped.legR.rotation.x = -swing * 0.62;
      ped.armL.rotation.x = -swing * 0.5;
      ped.armR.rotation.x = swing * 0.5;
      ped.armL.rotation.z = 0.1; ped.armR.rotation.z = -0.1;
    });
    if (fountainSpray) {
      var pos = fountainSpray.geometry.attributes.position;
      var vel = fountainSpray.userData.vel;
      var cx = fountainSpray.userData.cx, cz = fountainSpray.userData.cz;
      for (var i = 0; i < vel.length; i++) {
        var v = vel[i];
        v.t += dt * 0.85;
        if (v.t > 1) v.t -= 1;
        var tt = v.t;
        pos.array[i * 3] = cx + v.x * tt * 1.5;
        pos.array[i * 3 + 1] = 3.55 + v.y * tt - 4.6 * tt * tt;
        pos.array[i * 3 + 2] = cz + v.z * tt * 1.5;
      }
      pos.needsUpdate = true;
      fountainWater.rotation.z = t * 0.12;
    }
    beacons.forEach(function (b) {
      var on = Math.sin(t * 2.4 + b.userData.phase) > 0.25;
      b.material.color.setHex(on ? 0xff2233 : 0x441016);
      if (b.userData.glow) b.userData.glow.material.opacity = on ? 0.16 + envCur.night * 0.55 : 0.03;
    });
    clouds.forEach(function (c) {
      c.position.x += c.userData.speed * dt;
      if (c.position.x > 360) c.position.x = -360;
    });
    // landmark markers breathe / spin
    LANDMARKS.forEach(function (lm) {
      var s = 1 + Math.sin(t * 2.6 + lm.phase) * 0.1;
      lm.ring.scale.set(s, s, 1);
      lm.gem.rotation.y = t * 1.6 + lm.phase;
      lm.gem.position.y = 2.1 + Math.sin(t * 2.1 + lm.phase) * 0.22;
      if (!lm.found) lm.beamMat.opacity = 0.045 + envCur.night * 0.09 + Math.sin(t * 2.6 + lm.phase) * 0.03;
    });
  }

  /* ---------------- camera ---------------- */
  var camPos = new THREE.Vector3(38, 24, 58);
  var camSnap = true;
  var camTarget = new THREE.Vector3();
  function sightBlockT(ax, ay, az, bx, by, bz) {
    var dx = bx - ax, dz = bz - az;
    var best = 1;
    for (var i = 0; i < colliders.length; i++) {
      var c = colliders[i];
      if (c.h < 4) continue;
      var pad = 0.55;
      var t0 = 0, t1 = 1, ok = true;
      if (Math.abs(dx) < 1e-6) { if (ax < c.minX - pad || ax > c.maxX + pad) ok = false; }
      else {
        var ta = (c.minX - pad - ax) / dx, tb = (c.maxX + pad - ax) / dx;
        t0 = Math.max(t0, Math.min(ta, tb)); t1 = Math.min(t1, Math.max(ta, tb));
      }
      if (ok) {
        if (Math.abs(dz) < 1e-6) { if (az < c.minZ - pad || az > c.maxZ + pad) ok = false; }
        else {
          var tc = (c.minZ - pad - az) / dz, td = (c.maxZ + pad - az) / dz;
          t0 = Math.max(t0, Math.min(tc, td)); t1 = Math.min(t1, Math.max(tc, td));
        }
      }
      if (!ok || t0 > t1 || t0 >= best || t0 <= 0.02) continue;
      var yAt = ay + (by - ay) * t0;
      if (yAt < c.h + 0.4) best = t0;
    }
    return best;
  }
  camera.rotation.order = 'YXZ';
  function updateCamera(dt, t) {
    if (game.state === 'menu' || game.state === 'won') {
      var a = t * 0.05 + 0.8;
      var cx = Math.cos(a) * 62;
      var cz = Math.sin(a) * 62;
      camPos.lerp(new THREE.Vector3(cx, 44 + Math.sin(t * 0.19) * 4, cz), 1 - Math.exp(-dt * 1.6));
      camTarget.lerp(new THREE.Vector3(0, 5, 0), 1 - Math.exp(-dt * 3));
      var mt = sightBlockT(camTarget.x, camTarget.y, camTarget.z, camPos.x, camPos.y, camPos.z);
      camera.position.copy(camTarget).lerp(camPos, Math.max(0.24, mt * 0.94));
      camera.lookAt(camTarget);
      camera.fov = lerp(camera.fov, 58, dt * 2);
      camera.updateProjectionMatrix();
      return;
    }
    if (camMode === 'third') {
      var effPitch = clamp(player.pitch, -1.05, 0.5);
      var cp = Math.cos(effPitch), sp = Math.sin(effPitch);
      var fwdX = -Math.sin(player.yaw) * cp, fwdY = sp, fwdZ = -Math.cos(player.yaw) * cp;
      var rightX = Math.cos(player.yaw), rightZ = -Math.sin(player.yaw);
      var tx = player.x + rightX * 0.45, ty = player.y + 1.52, tz = player.z + rightZ * 0.45;
      var dist = 5.4;
      var dxp = tx - fwdX * dist, dyp = ty - fwdY * dist, dzp = tz - fwdZ * dist;
      var floorY = groundHeightAt(dxp, dzp) + 0.4;
      if (dyp < floorY) dyp = floorY;
      var blockT = sightBlockT(tx, ty, tz, dxp, dyp, dzp);
      var useT = Math.max(0.2, Math.min(1, blockT * 0.92));
      var gx = tx + (dxp - tx) * useT, gy2 = ty + (dyp - ty) * useT, gz = tz + (dzp - tz) * useT;
      if (camSnap) { camera.position.set(gx, gy2, gz); camSnap = false; }
      else {
        var k = 1 - Math.exp(-dt * (blockT < 1 ? 26 : 15));
        camera.position.x = lerp(camera.position.x, gx, k);
        camera.position.y = lerp(camera.position.y, gy2, k);
        camera.position.z = lerp(camera.position.z, gz, k);
      }
      if (game.shake > 0.003) {
        camera.position.x += (Math.random() - 0.5) * game.shake * 0.24;
        camera.position.y += (Math.random() - 0.5) * game.shake * 0.18;
        game.shake *= Math.exp(-dt * 5.2);
      }
      camTarget.set(tx + fwdX * 1.6, ty + fwdY * 1.6 - 0.06, tz + fwdZ * 1.6);
      camera.lookAt(camTarget);
      var sprinting3 = (keys['shift'] || touchBtns.sprint) && Math.hypot(player.vx, player.vz) > 6;
      camera.fov = lerp(camera.fov, sprinting3 ? 71 : 66, 1 - Math.exp(-dt * 4));
      camera.updateProjectionMatrix();
      return;
    }
    var bobY = Math.sin(player.bobPhase * 2) * 0.045 * player.bobAmt;
    var swayX = Math.sin(player.bobPhase) * 0.03 * player.bobAmt;
    var rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    camera.position.set(
      player.x + rx * swayX,
      player.y + 1.7 + bobY,
      player.z + rz * swayX
    );
    if (game.shake > 0.003) {
      camera.position.x += (Math.random() - 0.5) * game.shake * 0.3;
      camera.position.y += (Math.random() - 0.5) * game.shake * 0.22;
      game.shake *= Math.exp(-dt * 5.2);
    }
    camera.rotation.set(player.pitch, player.yaw, Math.sin(player.bobPhase) * 0.006 * player.bobAmt);
    var sprinting = (keys['shift'] || touchBtns.sprint) && Math.hypot(player.vx, player.vz) > 6;
    camera.fov = lerp(camera.fov, sprinting ? 72 : 68, 1 - Math.exp(-dt * 4));
    camera.updateProjectionMatrix();
  }

  /* ---------------- post-processing (bloom, with black-frame fallback) ---------------- */
  var composer = null;
  if (wantBloom && THREE.EffectComposer && THREE.UnrealBloomPass && THREE.OutputPass) {
    try {
      composer = new THREE.EffectComposer(renderer);
      composer.addPass(new THREE.RenderPass(scene, camera));
      var bloom = new THREE.UnrealBloomPass(
        new THREE.Vector2(window.innerWidth, window.innerHeight), 0.42, 0.55, 0.85);
      composer.addPass(bloom);
      composer.addPass(new THREE.OutputPass());
    } catch (e) {
      composer = null;
    }
  }
  var bloomChecked = false;
  function checkBloomFrame() {
    if (bloomChecked || !composer) return;
    bloomChecked = true;
    try {
      var gl = renderer.getContext();
      var w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      var px = new Uint8Array(4);
      var total = 0, n = 0;
      for (var i = 1; i <= 4; i++) {
        for (var j = 1; j <= 4; j++) {
          gl.readPixels(Math.floor(w * i / 5), Math.floor(h * j / 5), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          total += px[0] + px[1] + px[2]; n++;
        }
      }
      if (n && total / n < 9) {
        composer = null;
        renderer.render(scene, camera);
      }
    } catch (e) { /* readback unsupported: leave composer as-is */ }
  }
  function onResize() {
    var w = window.innerWidth, h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    if (composer) composer.setSize(w, h);
  }
  window.addEventListener('resize', onResize);

  /* ---------------- main loop ---------------- */
  resetRun();
  setCamMode('third', true);
  showBest();
  applyEnv(10); // snap to sunset
  var startMs = performance.now(), lastMs = startMs;
  var firstFrame = true, lastRenderMs = 0;
  var hudTick = 0, birdTimer = 4;
  function tick() {
    requestAnimationFrame(tick);
    var nowMs = performance.now();
    if (lowQ && nowMs - lastRenderMs < 66) return; // ~15fps cap on software GPU
    lastRenderMs = nowMs;
    var dt = Math.min((nowMs - lastMs) / 1000, 0.12);
    lastMs = nowMs;
    var t = (nowMs - startMs) / 1000;

    if (game.state !== 'paused') {
      var steps = Math.max(1, Math.ceil(dt / 0.04));
      var stepDt = dt / steps;
      for (var stepI = 0; stepI < steps; stepI++) {
        applyEnv(stepDt);
        updateAmbient(stepDt, t);
        if (game.state === 'playing') {
          if (!game.freeRoam) game.time += stepDt;
          updatePlayer(stepDt);
        }
      }
      if (game.state === 'playing') {
        el.timer.textContent = fmtTime(game.time);
        updateCompass();
        hudTick += dt;
        if (hudTick > 0.12) {
          hudTick = 0;
          drawMinimap(t);
          updateObjective();
        }
        // occasional birdsong in daylight
        birdTimer -= dt;
        if (birdTimer <= 0) {
          birdTimer = 5 + rand() * 9;
          if (envCur.night < 0.45 && audio.ctx && !audio.muted) {
            var base = 2400 + rand() * 900;
            blip(base, 0.14, 'sine', 0.028, base * 1.25);
            setTimeout(function () { blip(base * 1.12, 0.12, 'sine', 0.024, base * 0.9); }, 170);
          }
        }
        if (audio.ctx && audio.humGain) {
          audio.humGain.gain.setTargetAtTime(0.042, audio.ctx.currentTime, 0.4);
        }
      }
      updateHero(Math.min(dt, 0.05), t);
      updateCamera(Math.min(dt, 0.05), t);
    }

    try {
      if (composer) { composer.render(); checkBloomFrame(); }
      else renderer.render(scene, camera);
    } catch (err) {
      if (composer) {
        composer = null;
        try { renderer.render(scene, camera); } catch (e2) { /* next frame */ }
      } else if (!tick.renderErrorShown) {
        tick.renderErrorShown = true;
        showError('The city hit a rendering problem: ' + err.message + ' — try reloading, or add ?quality=low to the link.');
      }
    }
    if (firstFrame) {
      firstFrame = false;
      window.__ceBooted = true;
      document.getElementById('loading').classList.add('done');
      var btn = document.getElementById('startBtn');
      btn.disabled = false;
      btn.textContent = '▶ Start exploring';
    }
  }
  tick();

  /* ---------------- debug / test hook ---------------- */
  window.CityExplorer = {
    game: game, player: player, landmarks: LANDMARKS, civilians: civilians,
    start: startGame, pause: pauseGame, resume: resumeGame, win: winGame,
    keepExploring: keepExploring, discover: discover,
    setTimeOfDay: function (name) { setTimeOfDay(name, true); applyEnv(10); },
    teleport: function (x, z, yaw, pitch) {
      player.x = x; player.z = z;
      player.y = groundHeightAt(x, z); player.vy = 0; player.vx = 0; player.vz = 0;
      player.grounded = true;
      if (yaw != null) player.yaw = yaw;
      if (pitch != null) player.pitch = pitch;
      hero.faceYaw = Math.atan2(-Math.sin(player.yaw), -Math.cos(player.yaw)); camSnap = true;
    },
    keys: keys, joy: joy, touchBtns: touchBtns, hero: hero,
    getCamMode: function () { return camMode; }, setCamMode: setCamMode, toggleCamMode: toggleCamMode,
    quality: { lowQ: lowQ, renderer: rendererName, isTouch: isTouch },
    isBloomOn: function () { return !!composer; },
    fx: {
      contactAO: contactAOCount, shafts: !!shaftMesh, mist: mistSprites.length,
      drawCalls: function () { return renderer.info.render.calls; },
      triangles: function () { return renderer.info.render.triangles; }
    },
    colliders: colliders.length
  };
}
window.addEventListener('DOMContentLoaded', function () { setTimeout(startCityExplorer, 40); });
