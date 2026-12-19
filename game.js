/* =========================================================
   GESTURE ARENA: BURU ORB
   Skrip berdiri sendiri (IIFE sendiri). Letak dalam <script> baharu
   selepas <script> utama, dan buang semua kod game lama.
   ========================================================= */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const canvas = $('gameCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const video = $('gameVideo');
  const overlay = $('gameOverlay');
  const gameNote = $('gameNote');
  const startBtn = $('startGameBtn');
  const startMouseBtn = $('startMouseBtn');
  const stopBtn = $('stopGameBtn');
  const muteBtn = $('muteBtn');
  const pill = {
    score: $('stScore'), combo: $('stCombo'), lives: $('stLives'),
    time: $('stTime'), mode: $('stMode')
  };
  const bestEl = $('gameBest');

  /* ---------- konfigurasi ---------- */
  const ROUND_TIME = 60;
  const MAX_LIVES = 3;
  const CATCH_R = 34;      // jejari tangkapan hujung jari
  const FIRE_R = 100;      // jejari letupan api
  const CHAIN_MAX = 6;
  const CHAIN_RANGE = 320;
  const DARK_DRAIN = 28;   // tenaga/saat
  const DARK_REGEN = 10;

  /* ---------- keadaan ---------- */
  let mode = null;                 // 'cam' | 'mouse' | null
  let phase = 'idle';              // 'idle' | 'playing' | 'over'
  let rafId = null, lastTs = 0, clock = 0;
  let stream = null, handLandmarker = null, faceLandmarker = null, lastVideoTime = -1;
  let handsState = [], mouthOpen = false, faceLm = null;
  let busy = false;

  let orbs = [], parts = [], bolts = [], floaters = [];
  let score = 0, combo = 0, comboT = 0, lives = MAX_LIVES, timeLeft = ROUND_TIME;
  let level = 1, spawnT = 0, shake = 0, sparkCD = 0;
  let energy = 100, dark = false, darkLock = false;
  let best = 0;
  try { best = parseInt(localStorage.getItem('mnGameBest') || '0', 10) || 0; } catch (e) {}
  bestEl.textContent = best;

  const mouse = { x: W / 2, y: H / 2, down: false, active: false };
  let keyDark = false, keySpark = false;

  /* ---------- bunyi ---------- */
  let ac = null, muted = false;
  function beep(freq, dur = 0.09, type = 'sine', vol = 0.05, slide = 0) {
    if (muted) return;
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      if (ac.state === 'suspended') ac.resume();
      const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ac.destination);
      o.start(t); o.stop(t + dur);
    } catch (e) { /* audio tidak kritikal */ }
  }
  const sfx = {
    cyan: (c) => beep(520 + Math.min(c, 16) * 40, 0.09, 'sine', 0.05),
    gold: () => { beep(880, 0.08, 'triangle', 0.06); setTimeout(() => beep(1320, 0.12, 'triangle', 0.05), 70); },
    fire: () => beep(160, 0.22, 'sawtooth', 0.04, -80),
    bomb: () => beep(120, 0.35, 'square', 0.07, -80),
    zap: () => beep(1400, 0.15, 'sawtooth', 0.04, -900),
    level: () => { beep(440, 0.1, 'triangle'); setTimeout(() => beep(660, 0.1, 'triangle'), 90); setTimeout(() => beep(880, 0.18, 'triangle'), 180); },
    over: () => { beep(300, 0.25, 'sawtooth', 0.05, -150); setTimeout(() => beep(200, 0.4, 'sawtooth', 0.05, -100), 200); }
  };
  muteBtn.addEventListener('click', () => {
    muted = !muted;
    muteBtn.textContent = 'Bunyi: ' + (muted ? 'OFF' : 'ON');
  });

  /* ---------- overlay ---------- */
  function showOverlay(html, buttons) {
    overlay.innerHTML = html + '<div class="ov-actions">' +
      buttons.map(b => `<button class="btn${b.primary ? ' primary' : ''}" type="button" data-act="${b.act}">${b.label}</button>`).join('') +
      '</div>';
    overlay.style.display = 'flex';
  }
  function hideOverlay() { overlay.style.display = 'none'; }
  function introOverlay() {
    showOverlay(
      '<h3>Gesture Arena</h3><p>Tangkap orb, bakar bom, kejar kombo. Pilih cara main.</p>',
      [{ label: 'Kamera', act: 'startCam', primary: true }, { label: 'Tanpa kamera', act: 'startMouse' }]
    );
  }

  /* ---------- MediaPipe ---------- */
  async function initVision() {
    if (handLandmarker && faceLandmarker) return;
    gameNote.textContent = 'Memuat model pengesanan (sekali sahaja, perlukan internet)...';
    let vision;
    try {
      vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs');
    } catch (e) {
      console.error('MediaPipe import error', e);
      throw new Error('Tidak dapat memuat model MediaPipe. Pastikan internet OK, refresh dan cuba lagi.');
    }
    const { FilesetResolver, HandLandmarker, FaceLandmarker } = vision;
    const fileset = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
    const handModel = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
    const faceModel = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
    // Cuba GPU dahulu, jatuh ke CPU jika tidak disokong.
    const make = async (delegate) => {
      const h = await HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: handModel, delegate }, runningMode: 'VIDEO', numHands: 2
      });
      const f = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: faceModel, delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true
      });
      return [h, f];
    };
    try { [handLandmarker, faceLandmarker] = await make('GPU'); }
    catch (e) { console.warn('GPU delegate gagal, guna CPU', e); [handLandmarker, faceLandmarker] = await make('CPU'); }
  }

  /* ---------- helper gesture ---------- */
  const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
  function isThumbOpen(lm) { return dist3(lm[4], lm[17]) > dist3(lm[3], lm[17]) + 0.02; }
  function handOpenness(lm) {
    const tips = [8, 12, 16, 20], pips = [6, 10, 14, 18];
    let open = 0;
    for (let i = 0; i < 4; i++) if (lm[tips[i]].y < lm[pips[i]].y - 0.015) open++;
    if (isThumbOpen(lm)) open++;
    return open;
  }
  function isPeace(lm) {
    return lm[8].y < lm[6].y - 0.02 && lm[12].y < lm[10].y - 0.02 &&
           lm[16].y > lm[14].y - 0.01 && lm[20].y > lm[18].y - 0.01;
  }
  function analyzeHands(result) {
    handsState = [];
    if (!result || !result.landmarks) return;
    for (const lm of result.landmarks) {
      const open = handOpenness(lm);
      const px = (lm[0].x + lm[5].x + lm[17].x) / 3;
      const py = (lm[0].y + lm[5].y + lm[17].y) / 3;
      handsState.push({
        x: (1 - lm[8].x) * W, y: lm[8].y * H,      // hujung telunjuk (cermin)
        px: (1 - px) * W, py: py * H,               // tengah tapak tangan
        fire: open >= 4, peace: isPeace(lm), open
      });
    }
  }
  function analyzeFace(result) {
    mouthOpen = false; faceLm = null;
    if (!result) return;
    if (result.faceLandmarks && result.faceLandmarks.length) faceLm = result.faceLandmarks[0];
    if (result.faceBlendshapes && result.faceBlendshapes.length) {
      const cats = result.faceBlendshapes[0].categories || [];
      const get = (n) => { const c = cats.find(k => k.categoryName === n); return c ? c.score : 0; };
      const jaw = get('jawOpen');
      const upper = get('mouthUpperUpLeft') + get('mouthUpperUpRight');
      mouthOpen = jaw > 0.28 || get('mouthFunnel') > 0.35 || (upper > 0.4 && jaw > 0.15);
      return;
    }
    if (faceLm) {
      const top = faceLm[13], bot = faceLm[14], fh = faceLm[10], chin = faceLm[152];
      if (top && bot && fh && chin) {
        mouthOpen = Math.hypot(top.x - bot.x, top.y - bot.y) / (Math.hypot(fh.x - chin.x, fh.y - chin.y) || 1) > 0.06;
      }
    }
  }

  /* ---------- sesi (kamera / tetikus) ---------- */
  async function openSession(m) {
    if (busy) return;
    busy = true;
    try {
      closeSession(true);
      if (m === 'cam') {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error('Pelayar ini tidak menyokong kamera (perlu HTTPS / localhost)');
        }
        showOverlay('<h3>Menyediakan kamera...</h3><p>Benarkan akses kamera bila diminta.</p>', []);
        gameNote.textContent = 'Minta akses kamera...';
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } }, audio: false });
        video.srcObject = stream;
        await video.play();
        await initVision();
      }
      mode = m;
      canvas.style.touchAction = m === 'mouse' ? 'none' : '';
      stopBtn.style.display = 'inline-flex';
      startBtn.style.display = 'none';
      startMouseBtn.style.display = 'none';
      gameNote.textContent = m === 'cam'
        ? 'Kamera aktif. Tunjuk tangan ke kamera. '
        : 'Tetikus: klik tahan = api, Space = kilat, D = mod gelap. ';
      startRound();
      lastTs = performance.now();
      rafId = requestAnimationFrame(loop);
    } catch (err) {
      console.error(err);
      closeSession(true);
      introOverlay();
      gameNote.textContent = 'Ralat: ' + (err && err.message ? err.message : err) + '. ';
    } finally { busy = false; }
  }

  function closeSession(silent) {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    video.srcObject = null;
    mode = null; phase = 'idle';
    handsState = []; mouthOpen = false; faceLm = null;
    orbs = []; parts = []; bolts = []; floaters = [];
    score = 0; combo = 0; lives = MAX_LIVES; timeLeft = ROUND_TIME; energy = 100; dark = false;
    canvas.style.touchAction = '';
    stopBtn.style.display = 'none';
    startBtn.style.display = 'inline-flex';
    startMouseBtn.style.display = 'inline-flex';
    setPills();
    drawIdle();
    if (!silent) { introOverlay(); gameNote.textContent = 'Game dihentikan. '; }
  }

  function startRound() {
    orbs = []; parts = []; bolts = []; floaters = [];
    score = 0; combo = 0; comboT = 0; lives = MAX_LIVES; timeLeft = ROUND_TIME;
    level = 1; spawnT = 0.4; shake = 0; sparkCD = 0; energy = 100; dark = false; darkLock = false;
    phase = 'playing';
    hideOverlay();
    banner('LEVEL 1', '#7EF0FF');
  }

  function endRound() {
    phase = 'over';
    sfx.over();
    const record = score > best;
    if (record) {
      best = score; bestEl.textContent = best;
      try { localStorage.setItem('mnGameBest', String(best)); } catch (e) {}
    }
    const why = lives <= 0 ? 'Nyawa habis.' : 'Masa tamat.';
    showOverlay(
      `<h3>${why}</h3><div class="big">${score}</div><p>${record ? 'Rekod baharu! ' : 'Rekod terbaik: ' + best + '. '}</p>`,
      [{ label: 'Main lagi', act: 'again', primary: true }, { label: 'Berhenti', act: 'stop' }]
    );
  }

  /* ---------- permainan ---------- */
  function banner(text, color) {
    floaters.push({ x: W / 2, y: H * 0.3, text, life: 1.4, max: 1.4, color, size: 44, vy: -14 });
  }
  function spawnOrb() {
    const r = Math.random();
    const bombChance = Math.min(0.28, 0.14 + level * 0.02);
    const type = r < bombChance ? 'bomb' : r < bombChance + 0.1 ? 'gold' : 'cyan';
    orbs.push({
      x: 60 + Math.random() * (W - 120), y: -30,
      vx: (Math.random() - 0.5) * (40 + level * 14),
      vy: 90 + level * 22 + Math.random() * 70,
      r: type === 'gold' ? 20 : type === 'bomb' ? 27 : 24,
      type, ph: Math.random() * 6.28
    });
  }

  function burst(x, y, n, hue, speed = 4, kind = 'spark') {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = (0.3 + Math.random()) * speed;
      parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, decay: 0.02 + Math.random() * 0.03, size: 2 + Math.random() * 4, hue, kind });
    }
  }
  function floater(x, y, text, color) { floaters.push({ x, y, text, life: 0.9, max: 0.9, color, size: 22, vy: -50 }); }

  const multiplier = () => Math.min(8, 1 + Math.floor(combo / 4));

  function collect(o, bonusText) {
    combo++; comboT = 2.4;
    const base = o.type === 'gold' ? 50 : 10;
    const pts = base * multiplier() * (dark ? 2 : 1);
    score += pts;
    if (o.type === 'gold') sfx.gold(); else sfx.cyan(combo);
    burst(o.x, o.y, o.type === 'gold' ? 22 : 12, o.type === 'gold' ? 45 : 185);
    floater(o.x, o.y, '+' + pts + (bonusText || ''), o.type === 'gold' ? '#FFD36A' : '#7EF0FF');
  }
  function hitBomb(o) {
    lives--; combo = 0; comboT = 0; shake = reduce ? 0 : 22;
    sfx.bomb();
    burst(o.x, o.y, 40, 0, 7);
    floater(o.x, o.y, 'BOM!', '#ff5a6e');
    if (lives <= 0) endRound();
  }
  function defuse(o) {
    score += 5; sfx.fire();
    burst(o.x, o.y, 16, 30, 5, 'fire');
    floater(o.x, o.y, 'padam +5', '#ffb36a');
  }

  function pointers() {
    if (mode === 'mouse') {
      return mouse.active ? [{ x: mouse.x, y: mouse.y, px: mouse.x, py: mouse.y, fire: mouse.down, peace: keySpark }] : [];
    }
    return handsState;
  }

  function update(dt) {
    clock += dt;
    // mod gelap
    const want = mode === 'cam' ? mouthOpen : keyDark;
    dark = want && energy > 0 && !darkLock;
    if (dark) { energy -= DARK_DRAIN * dt; if (energy <= 0) { energy = 0; darkLock = true; } }
    else energy = Math.min(100, energy + DARK_REGEN * dt);
    if (darkLock && energy > 25) darkLock = false;
    const ts = dark ? 0.4 : 1;

    timeLeft -= dt;
    if (timeLeft <= 0) { timeLeft = 0; endRound(); return; }
    const newLevel = 1 + Math.floor((ROUND_TIME - timeLeft) / 15);
    if (newLevel > level) { level = newLevel; banner('LEVEL ' + level, '#8B7CFF'); sfx.level(); }

    spawnT -= dt * ts;
    if (spawnT <= 0) { spawnOrb(); spawnT = Math.max(0.28, 0.85 - level * 0.1) * (0.7 + Math.random() * 0.6); }

    if (comboT > 0) { comboT -= dt; if (comboT <= 0) combo = 0; }
    sparkCD -= dt;
    shake = Math.max(0, shake - 60 * dt);

    const ptrs = pointers();
    // api: partikel
    for (const p of ptrs) {
      if (p.fire) for (let i = 0; i < 3; i++) {
        const a = Math.random() * Math.PI * 2, rr = Math.random() * FIRE_R * 0.6;
        parts.push({ x: p.px + Math.cos(a) * rr, y: p.py + Math.sin(a) * rr * 0.6, vx: (Math.random() - 0.5) * 1.4, vy: -(1.5 + Math.random() * 3), life: 1, decay: 0.03 + Math.random() * 0.03, size: 10 + Math.random() * 14, hue: 15 + Math.random() * 35, kind: 'fire' });
      }
    }
    // kilat berantai
    for (const p of ptrs) {
      if (p.peace && sparkCD <= 0) {
        const targets = orbs
          .filter(o => o.type !== 'bomb' && Math.hypot(o.x - p.x, o.y - p.y) < CHAIN_RANGE)
          .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))
          .slice(0, CHAIN_MAX);
        if (targets.length) {
          const path = [{ x: p.x, y: p.y }];
          targets.forEach(o => { path.push({ x: o.x, y: o.y }); collect(o); orbs.splice(orbs.indexOf(o), 1); });
          bolts.push({ path, life: 0.28 });
          sfx.zap();
          if (targets.length >= 4) { score += targets.length * 5; floater(p.x, p.y - 30, `KILAT x${targets.length}`, '#B9A8FF'); }
          sparkCD = 0.5;
        }
      }
    }
    // gerakan orb dan perlanggaran
    for (let i = orbs.length - 1; i >= 0; i--) {
      const o = orbs[i];
      o.x += o.vx * dt * ts; o.y += o.vy * dt * ts; o.ph += dt * 5;
      if (o.x < o.r || o.x > W - o.r) o.vx *= -1;
      let gone = false;
      for (const p of ptrs) {
        if (p.fire && Math.hypot(o.x - p.px, o.y - p.py) < FIRE_R + o.r) {
          if (o.type === 'bomb') defuse(o); else collect(o, ' 🔥');
          gone = true; break;
        }
        if (Math.hypot(o.x - p.x, o.y - p.y) < CATCH_R + o.r) {
          if (o.type === 'bomb') hitBomb(o); else collect(o);
          gone = true; break;
        }
      }
      if (phase !== 'playing') return; // nyawa habis semasa gelung
      if (gone) { orbs.splice(i, 1); continue; }
      if (o.y > H + 40) {
        if (o.type !== 'bomb' && combo > 0) { combo = 0; comboT = 0; floater(clamp(o.x, 60, W - 60), H - 40, 'kombo putus', '#9AA8C2'); }
        orbs.splice(i, 1);
      }
    }
    // partikel / bolt / floater
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      q.x += q.vx; q.y += q.vy; q.life -= q.decay;
      if (q.kind === 'fire') q.vy *= 0.98;
      if (q.life <= 0) parts.splice(i, 1);
    }
    if (parts.length > 700) parts.splice(0, parts.length - 700);
    for (let i = bolts.length - 1; i >= 0; i--) { bolts[i].life -= dt; if (bolts[i].life <= 0) bolts.splice(i, 1); }
    for (let i = floaters.length - 1; i >= 0; i--) {
      const f = floaters[i]; f.life -= dt; f.y += f.vy * dt;
      if (f.life <= 0) floaters.splice(i, 1);
    }
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------- lukisan ---------- */
  function drawIdle() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#070C16'; ctx.fillRect(0, 0, W, H);
    drawGrid(0, false);
  }
  function drawGrid(t, isDark) {
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(255,60,60,0.08)' : 'rgba(94,235,255,0.07)';
    ctx.lineWidth = 1;
    const off = (t * 30) % 60;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 60) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let y = -60 + off; y <= H; y += 60) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    ctx.restore();
  }

  function drawBackground() {
    if (mode === 'cam' && video.readyState >= 2) {
      ctx.save();
      ctx.translate(W, 0); ctx.scale(-1, 1);
      ctx.globalAlpha = dark ? 0.22 : 0.85;
      ctx.drawImage(video, 0, 0, W, H);
      ctx.restore();
      ctx.fillStyle = dark ? 'rgba(5,2,8,0.75)' : 'rgba(5,10,20,0.35)';
      ctx.fillRect(0, 0, W, H);
    } else {
      ctx.fillStyle = dark ? '#0a0307' : '#070C16';
      ctx.fillRect(0, 0, W, H);
    }
    drawGrid(clock, dark);
    if (dark) {
      const vg = ctx.createRadialGradient(W / 2, H * 0.5, 80, W / 2, H * 0.5, Math.max(W, H) * 0.7);
      vg.addColorStop(0, 'rgba(70,0,0,0.1)'); vg.addColorStop(1, 'rgba(0,0,0,0.7)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
    }
  }

  function drawRedEyes() {
    let eyes;
    // iris kiri/kanan (478 titik jika model menyokong), jatuh ke kedudukan tetap
    if (faceLm && faceLm.length > 473) {
      eyes = [faceLm[468], faceLm[473]].map(p => ({ x: (1 - p.x) * W, y: p.y * H }));
    } else {
      eyes = [{ x: W / 2 - W * 0.07, y: H * 0.38 }, { x: W / 2 + W * 0.07, y: H * 0.38 }];
    }
    const r = Math.max(8, W * 0.014);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const e of eyes) {
      const g = ctx.createRadialGradient(e.x, e.y, 1, e.x, e.y, r * 5);
      g.addColorStop(0, 'rgba(255,40,40,0.95)'); g.addColorStop(0.3, 'rgba(255,0,0,0.5)'); g.addColorStop(1, 'rgba(255,0,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(e.x, e.y, r * 5, 0, 6.2832); ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = '#ff2a2a';
    for (const e of eyes) { ctx.beginPath(); ctx.ellipse(e.x, e.y, r * 1.2, r * 0.6, 0, 0, 6.2832); ctx.fill(); }
  }

  const ORB_COL = {
    cyan: ['126,240,255', '94,120,255'],
    gold: ['255,214,106', '245,158,44'],
    bomb: ['255,90,100', '150,0,40']
  };
  function drawOrb(o) {
    const [c1, c2] = ORB_COL[o.type];
    const r = o.r * (1 + Math.sin(o.ph) * 0.07);
    const glow = ctx.createRadialGradient(o.x, o.y, r * 0.3, o.x, o.y, r * 2.6);
    glow.addColorStop(0, `rgba(${c1},0.5)`); glow.addColorStop(1, `rgba(${c1},0)`);
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(o.x, o.y, r * 2.6, 0, 6.2832); ctx.fill();
    const core = ctx.createRadialGradient(o.x - r * 0.3, o.y - r * 0.3, r * 0.1, o.x, o.y, r);
    core.addColorStop(0, '#fff'); core.addColorStop(0.35, `rgb(${c1})`); core.addColorStop(1, `rgb(${c2})`);
    ctx.fillStyle = core; ctx.beginPath(); ctx.arc(o.x, o.y, r, 0, 6.2832); ctx.fill();
    if (o.type === 'bomb') {
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3.5; ctx.lineCap = 'round';
      const k = r * 0.4;
      ctx.beginPath(); ctx.moveTo(o.x - k, o.y - k); ctx.lineTo(o.x + k, o.y + k); ctx.moveTo(o.x + k, o.y - k); ctx.lineTo(o.x - k, o.y + k); ctx.stroke();
    }
  }

  function drawParticles() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const q of parts) {
      ctx.globalAlpha = Math.max(0, q.life);
      if (q.kind === 'fire') {
        const g = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, q.size);
        g.addColorStop(0, `hsla(${q.hue + 20},100%,70%,1)`); g.addColorStop(0.45, `hsla(${q.hue},100%,50%,.8)`); g.addColorStop(1, `hsla(${q.hue},100%,40%,0)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(q.x, q.y, q.size, 0, 6.2832); ctx.fill();
      } else {
        ctx.fillStyle = `hsl(${q.hue},100%,65%)`;
        ctx.fillRect(q.x, q.y, q.size, q.size);
      }
    }
    ctx.restore();
  }

  function drawBolts() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const b of bolts) {
      const a = Math.max(0, b.life / 0.28);
      for (const [w, col] of [[9, `rgba(139,124,255,${a * 0.35})`], [3, `rgba(220,215,255,${a})`]]) {
        ctx.strokeStyle = col; ctx.lineWidth = w;
        ctx.beginPath();
        b.path.forEach((p, i) => {
          if (i === 0) { ctx.moveTo(p.x, p.y); return; }
          const q = b.path[i - 1], mx = (p.x + q.x) / 2 + (Math.random() - 0.5) * 30, my = (p.y + q.y) / 2 + (Math.random() - 0.5) * 30;
          ctx.lineTo(mx, my); ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawPointers() {
    for (const p of pointers()) {
      if (p.fire) {
        const g = ctx.createRadialGradient(p.px, p.py, 10, p.px, p.py, FIRE_R);
        g.addColorStop(0, 'rgba(255,170,60,0.35)'); g.addColorStop(1, 'rgba(255,90,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.px, p.py, FIRE_R, 0, 6.2832); ctx.fill();
        ctx.strokeStyle = 'rgba(255,170,60,0.7)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.px, p.py, FIRE_R, 0, 6.2832); ctx.stroke();
      }
      ctx.strokeStyle = dark ? 'rgba(255,90,90,0.95)' : p.peace ? 'rgba(185,168,255,0.95)' : 'rgba(126,240,255,0.95)';
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(p.x, p.y, CATCH_R, 0, 6.2832); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, 6.2832); ctx.fill();
    }
  }

  function drawFloaters() {
    ctx.save();
    ctx.textAlign = 'center';
    for (const f of floaters) {
      ctx.globalAlpha = clamp(f.life / (f.max * 0.5), 0, 1);
      ctx.font = `800 ${f.size}px Sora, sans-serif`;
      ctx.fillStyle = f.color;
      ctx.shadowColor = f.color; ctx.shadowBlur = 12;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  function drawHud() {
    // bar masa (atas)
    ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fillRect(0, 0, W, 6);
    const tr = timeLeft / ROUND_TIME;
    ctx.fillStyle = tr < 0.2 ? '#ff5a6e' : '#5EEBFF';
    ctx.fillRect(0, 0, W * tr, 6);
    // bar tenaga gelap (bawah kiri)
    const bw = 220, bx = 18, by = H - 26;
    ctx.fillStyle = 'rgba(0,0,0,0.5)'; ctx.fillRect(bx, by, bw, 10);
    ctx.fillStyle = darkLock ? '#7a2a2a' : (dark ? '#ff3b52' : '#8B7CFF');
    ctx.fillRect(bx, by, bw * energy / 100, 10);
    ctx.font = '700 11px Sora, sans-serif'; ctx.fillStyle = '#9AA8C2'; ctx.textAlign = 'left';
    ctx.fillText(darkLock ? 'TENAGA GELAP (mengecas...)' : 'TENAGA GELAP', bx, by - 6);
    // bar tamat kombo
    if (combo > 1) {
      ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(W - 238, H - 26, 220, 6);
      ctx.fillStyle = '#FFD36A'; ctx.fillRect(W - 238, H - 26, 220 * clamp(comboT / 2.4, 0, 1), 6);
    }
    // hint
    if (mode === 'cam' && handsState.length === 0 && phase === 'playing') {
      ctx.textAlign = 'center'; ctx.font = '600 18px Sora, sans-serif'; ctx.fillStyle = 'rgba(220,232,248,0.7)';
      ctx.fillText('Tunjuk tangan kau ke kamera', W / 2, H - 60);
    }
  }

  function render() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (shake > 0) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    drawBackground();
    for (const o of orbs) drawOrb(o);
    drawBolts();
    drawParticles();
    drawPointers();
    if (dark && mode === 'cam') drawRedEyes();
    drawFloaters();
    ctx.restore();
    drawHud();
    setPills();
  }

  /* ---------- pill status (hanya kemas kini bila berubah) ---------- */
  const lastPill = {};
  function setPill(key, text, cls) {
    const k = text + '|' + cls;
    if (lastPill[key] === k) return;
    lastPill[key] = k;
    pill[key].textContent = text;
    pill[key].className = 'gs-pill' + (cls ? ' ' + cls : '');
  }
  function setPills() {
    const playing = phase === 'playing';
    setPill('score', 'SKOR ' + score, score > 0 ? 'on' : '');
    setPill('combo', 'KOMBO x' + (playing ? multiplier() : 1), combo >= 4 ? 'on' : '');
    setPill('lives', 'NYAWA ' + '♥'.repeat(Math.max(0, lives)) + (lives <= 0 ? '0' : ''), lives === 1 ? 'warn' : '');
    setPill('time', 'MASA ' + Math.ceil(timeLeft), timeLeft <= 10 && playing ? 'warn' : '');
    let m = 'STANDBY', cls = '';
    if (playing) {
      const ptrs = pointers();
      if (dark) { m = 'GELAP x2'; cls = 'warn'; }
      else if (ptrs.some(p => p.fire)) { m = 'API'; cls = 'on'; }
      else if (ptrs.some(p => p.peace)) { m = 'KILAT'; cls = 'on'; }
      else m = 'LEVEL ' + level;
    }
    setPill('mode', m, cls);
  }

  /* ---------- gelung utama ---------- */
  function loop(ts) {
    if (!mode) return;
    const dt = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    try {
      if (mode === 'cam' && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
        lastVideoTime = video.currentTime;
        const now = performance.now();
        if (handLandmarker) analyzeHands(handLandmarker.detectForVideo(video, now));
        if (faceLandmarker) analyzeFace(faceLandmarker.detectForVideo(video, now));
      }
      if (phase === 'playing') update(dt);
      else { clock += dt; for (let i = parts.length - 1; i >= 0; i--) { const q = parts[i]; q.x += q.vx; q.y += q.vy; q.life -= q.decay; if (q.life <= 0) parts.splice(i, 1); } }
      render();
    } catch (err) {
      console.error('loop err', err); // satu frame ralat tidak patut matikan permainan
    }
    rafId = requestAnimationFrame(loop);
  }

  /* ---------- input ---------- */
  function toCanvas(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H };
  }
  canvas.addEventListener('pointermove', (e) => {
    if (mode !== 'mouse') return;
    const p = toCanvas(e); mouse.x = p.x; mouse.y = p.y; mouse.active = true;
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'mouse') return;
    const p = toCanvas(e); mouse.x = p.x; mouse.y = p.y; mouse.active = true; mouse.down = true;
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
  });
  const release = () => { mouse.down = false; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { if (!mouse.down) mouse.active = false; });

  window.addEventListener('keydown', (e) => {
    if (mode !== 'mouse' || phase !== 'playing') return;
    if (e.code === 'Space') { keySpark = true; e.preventDefault(); }
    else if (e.code === 'KeyD') keyDark = true;
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') keySpark = false;
    else if (e.code === 'KeyD') keyDark = false;
  });
  window.addEventListener('blur', () => { keySpark = keyDark = mouse.down = false; });

  // elak lonjakan dt selepas tab kembali aktif
  document.addEventListener('visibilitychange', () => { lastTs = performance.now(); });

  function act(name) {
    if (name === 'startCam') openSession('cam');
    else if (name === 'startMouse') openSession('mouse');
    else if (name === 'again') startRound();
    else if (name === 'stop') closeSession(false);
  }
  document.getElementById('game').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b) act(b.dataset.act);
  });

  window.addEventListener('pagehide', () => closeSession(true));

  introOverlay();
  drawIdle();
})();
