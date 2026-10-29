// ---------- PureVox journey ----------
// Story follows docs.html "How PureVox works". Colors: red = the music, gold = the voice,
// blue = clean. Music is drawn as a second (red) waveform between the gold bars, plus floating notes. The hero word starts red and comes back blue at the end of the process.
// Layout is static by default; the pinned journey is switched on by the "jr" class on <html>
// (set in <head>, removed here if GSAP, three.js or WebGL are not available).
(function () {
  const root = document.documentElement;
  const journey = document.getElementById('journey');

  function hasWebGL() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl') || c.getContext('experimental-webgl')));
    } catch (e) { return false; }
  }
  function bail() { root.classList.remove('jr'); }

  if (!journey) return bail();
  if (typeof gsap === 'undefined' || typeof ScrollTrigger === 'undefined' || typeof THREE === 'undefined') return bail();
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return bail();
  const canvas = document.getElementById('journey-canvas');
  if (!canvas || !hasWebGL()) return bail();

  root.classList.add('jr');
  window.__journeyReady = true;
  gsap.registerPlugin(ScrollTrigger);

  // Hardware tier, same rules as docs.html. Browsers report RAM only (capped at 8 GB,
  // missing in Safari/Firefox) and cannot see the GPU.
  const mem = navigator.deviceMemory;
  const TIER = (typeof mem === 'number' && mem < 4) ? { ram: 'under 4 GB RAM', model: 'hdemucs_mmi', min: 3 }
    : (typeof mem === 'number' && mem < 8) ? { ram: '4 GB RAM', model: 'hdemucs_mmi', min: 5 }
    : { ram: typeof mem === 'number' ? '8 GB+ RAM' : 'RAM not reported', model: 'htdemucs', min: 15 };
  const DEMO_MIN = 60;
  const NC = Math.round(DEMO_MIN / TIER.min);   // 4, 12 or 20 chunks
  const NB = 120;                               // audio bars
  const SW = 10, DX = SW / NB;
  const GAPMAX = 3 / (NC - 1);

  const chapters = gsap.utils.toArray('.chapter', journey);
  const progressEl = journey.querySelector('.journey-progress');
  const counterEl = document.getElementById('journey-counter');

  const S = { wordOut: 0, wordBlue: 0, stage: 0, spread: 0, focus: 0, chunk: 0, cleanT: 0, gather: 0, final: 0, camZ: 9 };
  let curT = 0;

  const RED = 0xE5484D, BLUE = 0x4DA3FF, GOLD = 0xE8B85C, SLATE = 0x445059;
  const clamp = function (v, a, b) { return Math.max(a, Math.min(b, v)); };
  const lerp = function (a, b, t) { return a + (b - a) * t; };
  const pad = function (n) { return n < 10 ? '0' + n : String(n); };

  let renderer, camera, scene, wordGrp, stageGrp;
  let wMesh, wMat, wBase, wSeed, wDir;
  const dummy = new THREE.Object3D(), cBase = new THREE.Color(), cTmp = new THREE.Color();
  const cRed = new THREE.Color(RED), cBlue = new THREE.Color(BLUE), cHi = new THREE.Color(0xFFE2DC), cGold = new THREE.Color(GOLD);
  const voiceBars = [], musicBars = [], chunkFrames = [], notes = [], videoFrames = [], links = [];
  let voiceMat, musicMat, noteMat, beam, playV, playA, frameLine;
  const CELL = 9 / 150;                          // voxel size of the hero word
  const mouse = { x: 0, y: 0 };
  let rotX = 0, rotY = 0;

  // ---- Hero word: PUREVOX built from 3D blocks. Red at the start, blue at the end. ----
  function sampleWord() {
    const W = 1500, H = 400, step = 9;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.font = '800 330px "JetBrains Mono", monospace';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('PUREVOX', W / 2, H / 2 + 10);
    const d = g.getImageData(0, 0, W, H).data, pts = [];
    for (let y = 0; y < H; y += step)
      for (let x = 0; x < W; x += step)
        if (d[(y * W + x) * 4 + 3] > 128) pts.push([(x - W / 2) / 150, -(y - H / 2) / 150]);
    return pts;
  }

  function buildWord() {
    const pts = sampleWord(), n = pts.length;
    wBase = new Float32Array(n * 2); wSeed = new Float32Array(n); wDir = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      wBase[i * 2] = pts[i][0]; wBase[i * 2 + 1] = pts[i][1]; wSeed[i] = Math.random();
      wDir[i * 3] = (Math.random() - 0.5) * 9; wDir[i * 3 + 1] = (Math.random() - 0.3) * 6; wDir[i * 3 + 2] = Math.random() * 3;
    }
    wMat = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.2, transparent: true });
    wMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), wMat, n);
    wMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    wMesh.setColorAt(0, cRed);
    wMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    wMesh.frustumCulled = false;
    wordGrp.add(wMesh);
  }

  function updateWord(t) {
    if (!wMesh) return;
    wMesh.visible = S.wordOut < 0.999;
    if (!wMesh.visible) return;
    wMat.opacity = 1 - clamp((S.wordOut - 0.35) / 0.65, 0, 1);
    cBase.copy(cRed).lerp(cBlue, S.wordBlue);
    const so = S.wordOut, calm = 1 - 0.55 * S.wordBlue, sweep = ((t * 0.35) % 1.5 - 0.25) * 10 - 5;
    for (let i = 0, n = wSeed.length; i < n; i++) {
      const bx = wBase[i * 2], by = wBase[i * 2 + 1], r = wSeed[i];
      const wave = Math.sin(t * 2.2 + bx * 2.4 + r * 6.28);
      const glitch = (1 - S.wordBlue) * (Math.random() < 0.012 ? 1 : 0);
      dummy.position.set(bx + wDir[i * 3] * so + glitch * (Math.random() - 0.5) * 0.14,
                         by + wave * 0.03 * calm + wDir[i * 3 + 1] * so,
                         wDir[i * 3 + 2] * so);
      dummy.rotation.set(so * r * 7, so * r * 5, 0);
      dummy.scale.set(CELL * 0.9, CELL * 0.9, (0.14 + 0.13 * (0.5 + 0.5 * wave)) * calm);
      dummy.updateMatrix();
      wMesh.setMatrixAt(i, dummy.matrix);
      const band = Math.max(0, 1 - Math.abs(bx - sweep) / 0.8) * 0.45 + glitch * 0.55;
      cTmp.copy(cBase).lerp(cHi, band);
      wMesh.setColorAt(i, cTmp);
    }
    wMesh.instanceMatrix.needsUpdate = true;
    wMesh.instanceColor.needsUpdate = true;
  }

  // ---- Stage: video lane above, audio lane below (they stay connected) ----
  const barX = function (j) { return (j + 0.5) * DX - SW / 2; };
  const chunkOf = function (j) { return Math.floor(j * NC / NB); };
  const VY = 0.62, AY = -0.35;

  function buildStage() {
    const box = new THREE.BoxGeometry(1, 1, 1);
    voiceMat = new THREE.MeshStandardMaterial({ color: GOLD, roughness: 0.35, metalness: 0.1, transparent: true });
    musicMat = new THREE.MeshStandardMaterial({ color: RED, roughness: 0.45, metalness: 0.1, transparent: true });
    for (let j = 0; j < NB; j++) {
      const v = new THREE.Mesh(box, voiceMat); v.scale.x = 0.045; v.scale.z = 0.05; stageGrp.add(v);
      const m = new THREE.Mesh(box, musicMat); m.scale.x = 0.028; m.scale.z = 0.05; stageGrp.add(m);
      voiceBars.push(v); musicBars.push(m);
    }
    const fw = SW / 12 * 0.9, planeGeo = new THREE.PlaneGeometry(fw, 0.46), edgeGeo = new THREE.EdgesGeometry(planeGeo);
    frameLine = new THREE.LineBasicMaterial({ color: SLATE, transparent: true });
    for (let i = 0; i < 12; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0x16221F, transparent: true });
      const p = new THREE.Mesh(planeGeo, m); p.position.x = (i + 0.5) * SW / 12 - SW / 2;
      p.add(new THREE.LineSegments(edgeGeo, frameLine));
      stageGrp.add(p); videoFrames.push(p);
      const l = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: SLATE, transparent: true }));
      l.scale.x = l.scale.z = 0.012; l.position.x = p.position.x; stageGrp.add(l); links.push(l);
    }
    const phm = new THREE.MeshBasicMaterial({ color: GOLD, transparent: true });
    playV = new THREE.Mesh(box, phm); playV.scale.set(0.02, 0.6, 0.02);
    playA = new THREE.Mesh(box, phm); playA.scale.set(0.02, 1.5, 0.02);
    stageGrp.add(playV, playA);
    const cw = SW / NC * 0.97, cGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(cw, 1.7, 0.02));
    for (let k = 0; k < NC; k++) {
      const f = new THREE.LineSegments(cGeo, new THREE.LineBasicMaterial({ color: SLATE, transparent: true, opacity: 0 }));
      stageGrp.add(f); chunkFrames.push(f);
    }
    beam = new THREE.Mesh(new THREE.PlaneGeometry(cw, 1.7),
      new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, opacity: 0, depthWrite: false }));
    stageGrp.add(beam);
    // floating music notes (red, 3D)
    noteMat = new THREE.MeshStandardMaterial({ color: RED, roughness: 0.4, metalness: 0.15, emissive: 0x3A0D10 });
    const head = new THREE.SphereGeometry(0.32, 14, 10), stem = new THREE.BoxGeometry(0.09, 1.7, 0.09);
    const flag = new THREE.BoxGeometry(0.55, 0.1, 0.09), beamG = new THREE.BoxGeometry(1.2, 0.2, 0.09);
    function makeNote(double) {
      const inner = new THREE.Group();
      const addHead = function (x) {
        const h = new THREE.Mesh(head, noteMat); h.scale.set(1.25, 0.85, 0.8); h.rotation.z = 0.45; h.position.set(x, 0, 0);
        const s = new THREE.Mesh(stem, noteMat); s.position.set(x + 0.36, 0.85, 0);
        inner.add(h, s);
      };
      addHead(0);
      if (double) {
        addHead(1.1);
        const bm = new THREE.Mesh(beamG, noteMat); bm.position.set(0.91, 1.7, 0); bm.rotation.z = -0.08; inner.add(bm);
        inner.position.set(-0.55, -0.85, 0);
      } else {
        const f = new THREE.Mesh(flag, noteMat); f.position.set(0.62, 1.55, 0); f.rotation.z = -0.7; inner.add(f);
        inner.position.set(-0.3, -0.85, 0);
      }
      const g = new THREE.Group(); g.add(inner); return g;
    }
    for (let s = 0; s < 16; s++) {
      const g = makeNote(s % 2 === 1);
      stageGrp.add(g);
      notes.push({ g: g, j: Math.floor(Math.random() * NB), ky: -0.8 + Math.random() * 1.35,
                   size: 0.12 + Math.random() * 0.05, ph: Math.random() * 6.28 });
    }
  }

  function updateStage(t, visibleW) {
    stageGrp.visible = S.stage > 0.01;
    if (!stageGrp.visible) return;
    const gap = S.chunk * (1 - S.gather) * GAPMAX;
    stageGrp.scale.setScalar(Math.min(1, visibleW * 0.9 / (SW + (NC - 1) * gap)));
    const cOff = function (k) { return (k - (NC - 1) / 2) * gap; };
    const clean = function (k) { return clamp(S.cleanT - k, 0, 1); };
    const seeds = [-3.4, 0.4, 3.5], spreadR = S.spread * 6.5;
    const spreadAt = function (x) {
      const d = Math.min(Math.abs(x - seeds[0]), Math.abs(x - seeds[1]), Math.abs(x - seeds[2]));
      return clamp((spreadR - d) / 1.2, 0, 1);
    };
    voiceMat.opacity = S.stage;
    voiceMat.color.copy(cGold).lerp(cBlue, S.final);

    musicMat.opacity = 0.9 * S.stage;
    noteMat.opacity = 1;
    for (let j = 0; j < NB; j++) {
      const k = chunkOf(j), x = barX(j), env = 0.55 + 0.45 * Math.pow(Math.sin(j * 0.11 + 0.6), 2);
      const hv = 0.12 + 0.55 * env * (0.5 + 0.5 * Math.sin(t * 1.6 + j * 0.37));
      const v = voiceBars[j], m = musicBars[j];
      v.position.set(x + cOff(k), AY, 0); v.scale.y = hv;
      // music: its own rhythm, steadier and fuller than speech; grows in as it spreads, flattens when its chunk is cleaned
      const live = spreadAt(x) * (1 - clean(k));
      const hm = (0.2 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2.1 + j * 0.23)) * (0.75 + 0.25 * Math.sin(j * 0.05))) * (1 + 0.2 * S.focus * Math.sin(t * 4 + j));
      m.position.set(x + DX / 2 + cOff(k), AY, 0); m.scale.y = Math.max(hm * live, 0.001);
      m.visible = live > 0.01;
    }
    for (let i = 0; i < videoFrames.length; i++) {
      const p = videoFrames[i], s = 0.5 + 0.5 * Math.sin(t * 1.1 + i * 0.9);
      p.position.y = VY; p.material.opacity = S.stage;
      p.material.color.setRGB(0.09 + 0.08 * s, 0.14 + 0.1 * s, 0.13 + 0.09 * s);
      const l = links[i];
      l.position.y = (VY + AY) / 2 + 0.05; l.scale.y = VY - AY - 0.9; l.material.opacity = S.stage * 0.5;
    }
    frameLine.opacity = S.stage * 0.8;
    const px = ((t * 0.12) % 1 - 0.5) * SW;
    playV.position.set(px, VY, 0.05);
    playA.position.set(px + cOff(Math.min(NC - 1, Math.floor((px / SW + 0.5) * NC))), AY, 0.05);
    playV.material.opacity = S.stage * 0.7;
    const active = Math.min(NC - 1, Math.floor(S.cleanT)), cleaning = S.cleanT > 0.01 && S.cleanT < NC - 0.01;
    for (let k = 0; k < NC; k++) {
      const f = chunkFrames[k], done = S.cleanT >= k + 1;
      f.position.set((k + 0.5) * SW / NC - SW / 2 + cOff(k), AY, 0);
      f.material.color.setHex(done ? BLUE : (cleaning && k === active ? GOLD : SLATE));
      f.material.opacity = S.chunk * (1 - S.gather) * (cleaning && k === active ? 1 : 0.75) * S.stage;
    }
    beam.visible = cleaning;
    beam.position.set((active + 0.5) * SW / NC - SW / 2 + cOff(active), AY, 0.02);
    beam.material.opacity = 0.16 + 0.1 * Math.sin(t * 8);
    for (let s = 0; s < notes.length; s++) {
      const n = notes[s], k = chunkOf(n.j), x = barX(n.j), c = clean(k);
      const size = n.size * spreadAt(x) * (1 - c) * S.stage * (1 + 0.2 * S.focus);
      n.g.visible = size > 0.004;
      n.g.scale.setScalar(Math.max(size, 0.001));
      n.g.position.set(x + cOff(k) + 0.25 * Math.sin(t * 0.7 + n.ph), AY + n.ky + 0.1 * Math.sin(t * 1.4 + n.ph), 0.45 + c * 5);
      n.g.rotation.set(0, t * 0.9 + n.ph, 0.2 * Math.sin(t * 1.1 + n.ph));
    }
  }

  function setup3D() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
    scene.add(new THREE.AmbientLight(0xffffff, 0.6));
    const key = new THREE.DirectionalLight(0xffffff, 0.95); key.position.set(3, 5, 6); scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 0.5); rim.position.set(-5, 1, 4); scene.add(rim);
    wordGrp = new THREE.Group(); stageGrp = new THREE.Group();
    stageGrp.position.y = 1.15;
    scene.add(wordGrp, stageGrp);
    buildStage();
    // The word needs the display font; wait briefly, then use whatever font is there.
    let built = false;
    const go = function () { if (!built) { built = true; try { buildWord(); } catch (e) {} } };
    setTimeout(go, 1200);
    if (document.fonts && document.fonts.load) document.fonts.load('800 80px "JetBrains Mono"', 'PUREVOX').then(go, go); else go();
  }

  function resize() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }

  let lastText = null;
  function readout() {
    if (!counterEl) return;
    let txt = '';
    if (curT >= 0.9 && curT < 1.5) txt = 'music in the sound \u00B7 ' + Math.round(S.spread * 100) + '%';
    else if (curT >= 1.5 && curT < 2.5) txt = 'video \u00B7 audio';
    else if (curT >= 2.5 && curT < 3.5) txt = 'voice \u00B7 music \u00B7 effects';
    else if (curT >= 3.5 && curT < 4.5) txt = TIER.ram + ' \u2192 ' + TIER.model + ' \u2192 ~' + TIER.min + ' min chunks';
    else if (curT >= 4.5 && curT < 5.5) txt = 'chunk ' + pad(Math.min(NC, Math.floor(S.cleanT) + 1)) + ' / ' + pad(NC) + ' \u00B7 cleaning';
    else if (curT >= 5.5 && curT < 6.5) txt = pad(NC) + ' / ' + pad(NC) + ' clean \u00B7 joining';
    if (txt !== lastText) { lastText = txt; counterEl.textContent = txt; }
  }

  function frame() {
    const t = performance.now() / 1000;
    camera.position.set(0, 0, S.camZ); camera.lookAt(0, 0, 0);
    const visibleW = 2 * S.camZ * Math.tan(22.5 * Math.PI / 180) * camera.aspect;
    wordGrp.scale.setScalar(Math.min(1, visibleW * 0.88 / 10));
    wordGrp.position.y = camera.aspect < 0.8 ? 2.3 : 1.8;
    rotY += ((mouse.x * 0.7 + Math.sin(t * 0.5) * 0.14) - rotY) * 0.06;
    rotX += ((mouse.y * 0.25 + 0.05) - rotX) * 0.06;
    wordGrp.rotation.set(rotX, rotY, 0);
    updateWord(t);
    updateStage(t, visibleW);
    readout();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }

  setup3D();
  window.addEventListener('resize', resize);
  window.addEventListener('pointermove', function (e) {
    mouse.x = e.clientX / window.innerWidth - 0.5; mouse.y = e.clientY / window.innerHeight - 0.5;
  });
  requestAnimationFrame(frame);

  // ---- Scroll timeline. Chapter i is centred on time i. ----
  gsap.set(chapters, { autoAlpha: 0, y: 40 });
  gsap.set(chapters[0], { autoAlpha: 1, y: 0 });

  const tl = gsap.timeline({
    defaults: { ease: 'power2.inOut' },
    scrollTrigger: {
      trigger: journey, start: 'top top', end: 'bottom bottom', scrub: 0.6,
      onUpdate: function (self) {
        curT = self.progress * tl.duration();
        if (progressEl) progressEl.style.setProperty('--p', self.progress.toFixed(3));
      }
    }
  });
  // Hero text and buttons are fully gone before the journey scene appears.
  tl.to(chapters[0], { autoAlpha: 0, y: -40, duration: 0.3 }, 0.4);
  tl.fromTo(chapters[1], { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 0.3 }, 0.9);
  for (let i = 2; i < chapters.length; i++) {
    tl.to(chapters[i - 1], { autoAlpha: 0, y: -40, duration: 0.3 }, i - 0.3);
    tl.fromTo(chapters[i], { autoAlpha: 0, y: 40 }, { autoAlpha: 1, y: 0, duration: 0.3 }, i - 0.1);
  }

  const back = { immediateRender: false };
  tl.to(S, { wordOut: 1, duration: 0.5 }, 0.45);                  // hero word breaks apart
  tl.to(S, { stage: 1, duration: 0.35 }, 0.85);                    // 1 one connected file
  tl.to(S, { spread: 1, duration: 0.8 }, 1.15);                   //   music spreads through the audio
  tl.to(S, { focus: 1, duration: 0.5 }, 2.8);                     // 3 music is the part removed
  tl.to(S, { chunk: 1, camZ: 8.4, duration: 0.6 }, 3.8);          // 4 chunks sized to hardware
  tl.to(S, { cleanT: NC, duration: 0.9, ease: 'none' }, 4.6);     // 5 each chunk is cleaned
  tl.to(S, { gather: 1, duration: 0.4 }, 5.7);                    // 6 gather and rejoin
  tl.to(S, { final: 1, duration: 0.4 }, 6.0);                     //   everything turns blue
  tl.fromTo(S, { camZ: 8.4 }, Object.assign({ camZ: 9, duration: 0.5 }, back), 6.2);
  tl.fromTo(S, { stage: 1 }, Object.assign({ stage: 0, duration: 0.4 }, back), 6.5);   // scene leaves...
  tl.to(S, { wordBlue: 1, duration: 0.1 }, 6.5);
  tl.fromTo(S, { wordOut: 1 }, Object.assign({ wordOut: 0, duration: 0.5 }, back), 6.55);  // ...word returns, blue
  tl.to({}, { duration: 0.3 }, 7.0);

  window.addEventListener('load', function () { ScrollTrigger.refresh(); });
})();
