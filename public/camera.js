/* ShiftReady camera capture: face tracking and skin-colour sampling in the browser.
   Video stays on the device; only the colour trace and eye measurements leave this module.
   Needs face-api.js and models.js (window.SR_MODELS) loaded first. */
window.SRCamera = (function () {
  "use strict";
  const st = { loading: null, stream: null, run: null, url: null };
  const proc = document.createElement("canvas");                 // the frame the skin colour is read from (never altered)
  const pctx = proc.getContext("2d", { willReadFrequently: true });
  const dcv = document.createElement("canvas");                  // a copy for the face detector, brightened when dark
  const dctx = dcv.getContext("2d", { willReadFrequently: true });
  const PROC_W = 480, SIZES = [320, 416], THRESHOLD = 0.3, NO_FACE_SECS = 20;

  function b64buf(s) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; }

  function init() {
    if (st.loading) return st.loading;
    st.loading = (async () => {
      if (!window.faceapi || !window.SR_MODELS) throw new Error("the face model files did not load");
      const tf = faceapi.tf;
      let ok = false;
      try { ok = await tf.setBackend("webgl"); await tf.ready(); } catch (e) { ok = false; }
      if (!ok) { await tf.setBackend("cpu"); await tf.ready(); }
      const M = window.SR_MODELS;
      [[faceapi.nets.tinyFaceDetector, M.det], [faceapi.nets.faceLandmark68Net, M.lm]]
        .forEach(([net, m]) => net.loadFromWeightMap(tf.io.decodeWeights(b64buf(m.b64), m.specs)));
      // Warm up: the first detection on a phone compiles the GPU programs and can take seconds.
      const w = document.createElement("canvas"); w.width = 160; w.height = 120;
      const wx = w.getContext("2d"); wx.fillStyle = "#777"; wx.fillRect(0, 0, 160, 120);
      for (const size of SIZES) { try { await faceapi.detectSingleFace(w, new faceapi.TinyFaceDetectorOptions({ inputSize: size, scoreThreshold: THRESHOLD })).withFaceLandmarks(); } catch (e) { /* ignore */ } }
    })();
    st.loading.catch(() => { st.loading = null; });
    return st.loading;
  }

  function stop(video) {
    if (st.run) st.run.stop = true;
    st.run = null;
    if (st.stream) { st.stream.getTracks().forEach((t) => t.stop()); st.stream = null; }
    if (video) { try { video.pause(); } catch (e) { /* ignore */ } video.onended = null; video.srcObject = null; }
    if (st.url) { URL.revokeObjectURL(st.url); st.url = null; if (video) video.removeAttribute("src"); }
  }

  const pd = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function earOf(p) { const e = (a) => (pd(p[a + 1], p[a + 5]) + pd(p[a + 2], p[a + 4])) / (2 * pd(p[a], p[a + 3])); return (e(36) + e(42)) / 2; }
  function roiRects(run) {
    const p = run.lm; if (!p) return null;
    const browY = Math.min(p[19].y, p[24].y), fh = p[30].y - browY, y0 = p[29].y, h = p[33].y - p[29].y;
    const lx = p[2].x + (p[31].x - p[2].x) * 0.25, lw = (p[31].x - p[2].x) * 0.55, rx = p[35].x + (p[14].x - p[35].x) * 0.2, rw = (p[14].x - p[35].x) * 0.55;
    return [[p[19].x, browY - 0.55 * fh, p[24].x - p[19].x, 0.4 * fh], [lx, y0, lw, h], [rx, y0, rw, h]];
  }
  function meanRGB(rects, W, H) {
    let R = 0, G = 0, B = 0, n = 0;
    rects.forEach(([x, y, w, h]) => {
      x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y)); w = Math.min(W - x, Math.round(w)); h = Math.min(H - y, Math.round(h));
      if (w < 2 || h < 2) return;
      const d = pctx.getImageData(x, y, w, h).data;
      for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; }
      n += d.length / 4;
    });
    return n > 20 ? [R / n, G / n, B / n] : null;
  }
  function drawOverlay(canvas, run, W, H) {
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const x = canvas.getContext("2d"); x.clearRect(0, 0, W, H);
    if (!run.box) return;
    x.lineWidth = 2; x.strokeStyle = "#b5b8ff"; x.strokeRect(run.box.x, run.box.y, run.box.width, run.box.height);
    const r = roiRects(run);
    if (r) { x.lineWidth = 1; x.strokeStyle = "rgba(255,255,255,.8)"; r.forEach((q) => x.strokeRect(q[0], q[1], q[2], q[3])); }
  }
  /** Average brightness (0-255) of the frame, from a coarse grid of pixels. */
  function brightness(W, H) {
    const d = pctx.getImageData(0, 0, W, H).data, step = 4 * 37; let s = 0, n = 0;
    for (let i = 0; i < d.length; i += step) { s += d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11; n++; }
    return n ? s / n : 0;
  }
  /** Copy the frame for the detector, brightened when it is dark. */
  function detectorFrame(W, H, mean) {
    if (dcv.width !== W || dcv.height !== H) { dcv.width = W; dcv.height = H; }
    dctx.drawImage(proc, 0, 0);
    if (mean < 90) {
      const gain = Math.min(3, 110 / Math.max(mean, 10)), img = dctx.getImageData(0, 0, W, H), p = img.data;
      for (let i = 0; i < p.length; i += 4) { p[i] = Math.min(255, p[i] * gain); p[i + 1] = Math.min(255, p[i + 1] * gain); p[i + 2] = Math.min(255, p[i + 2] * gain); }
      dctx.putImageData(img, 0, 0);
    }
    return dcv;
  }
  function frame(run, video, canvas, t, ts) {
    const vw = video.videoWidth, vh = video.videoHeight; if (!vw) return;
    const W = PROC_W, H = Math.round(PROC_W * vh / vw);
    if (proc.width !== W || proc.height !== H) { proc.width = W; proc.height = H; }
    pctx.drawImage(video, 0, 0, W, H); run.frames++;
    const rects = roiRects(run);
    if (rects && t >= 0) { const c = meanRGB(rects, W, H); if (c) run.samples.push({ t, r: c[0], g: c[1], b: c[2] }); }
    if (run.busy) return;
    // Once the face is found it barely moves: detect about 4 times a second and leave the processor free to read every frame.
    const nowMs = performance.now();
    if (run.lm && nowMs - run.lastDet < 250) return;
    run.busy = true; run.lastDet = nowMs;
    run.mean = brightness(W, H);
    const src = detectorFrame(W, H, run.mean), size = SIZES[run.sizeIx], detTs = ts;
    faceapi.detectSingleFace(src, new faceapi.TinyFaceDetectorOptions({ inputSize: size, scoreThreshold: THRESHOLD })).withFaceLandmarks().then((res) => {
      if (run.stop) return;
      if (res) {
        run.lost = 0; run.lm = res.landmarks.positions; run.box = res.detection.box; run.small = run.box.width < 0.2 * W;
        if (run.firstFace === null) { run.firstFace = performance.now(); run.t0 = detTs; }
        if (t >= 0) run.ears.push({ t, e: earOf(run.lm) });
      } else {
        run.sizeIx = (run.sizeIx + 1) % SIZES.length;          // not found: try the other detection size next time
        if (++run.lost > 8) { run.lm = null; run.box = null; }
      }
      drawOverlay(canvas, run, W, H);
    }).catch(() => {}).finally(() => { run.busy = false; });
  }
  /** What to tell the person: "dark", "far" or "". */
  function hintOf(run) { return run.mean < 45 ? "dark" : run.lm && run.small ? "far" : !run.lm && run.mean < 55 ? "dark" : ""; }

  /** Track the face for `secs` seconds. Live: the clock starts when the face is first found.
   *  Resolves with { samples, ears, frames, mode } or null if stopped; rejects when no face appears. */
  function capture(video, canvas, mode, secs, onProgress, opts) {
    opts = opts || {};
    const maxSecs = Math.max(secs, opts.maxSecs || secs), judge = opts.judge || null;
    const run = { mode, samples: [], ears: [], lm: null, box: null, busy: false, lost: 0, frames: 0, stop: false,
      sizeIx: 0, firstFace: null, t0: null, lastTs: null, mean: 128, small: false, lastDet: 0, extending: false, lastJudge: 0 };
    st.run = run;
    return new Promise((resolve, reject) => {
      const start = performance.now(); let done = false;
      const finish = () => { if (done) return; done = true; resolve(run.stop ? null : { samples: run.samples, ears: run.ears, frames: run.frames, mode }); };
      const tick = (now, meta) => {
        if (run.stop) { finish(); return; }
        if (done) return;
        // Time each frame by when the camera captured it (mediaTime), not when this code got to it:
        // on a slow phone the difference would stretch the timeline and shift the pulse.
        const ts = meta && meta.mediaTime != null ? meta.mediaTime : mode === "file" ? video.currentTime : performance.now() / 1000;
        if (ts === run.lastTs) { sched(); return; }               // the same frame again: skip it
        run.lastTs = ts;
        const t = mode === "file" ? ts : run.t0 === null ? -1 : ts - run.t0;
        frame(run, video, canvas, t, ts);
        if (mode !== "file" && run.firstFace === null && performance.now() - start > NO_FACE_SECS * 1000) {
          done = true;
          const e = new Error("No face was found. Hold the phone at arm's length with the face filling the oval, facing a light, and try again.");
          e.code = "noface"; reject(e); return;
        }
        if (video.ended) { finish(); return; }
        if (t >= secs) {
          // Scan length reached: stop if the reading is good, otherwise keep going up to maxSecs.
          if (t >= maxSecs || !judge) { finish(); return; }
          if (!run.extending || performance.now() - run.lastJudge > 1000) {
            run.lastJudge = performance.now();
            let good = false; try { good = judge(run.samples); } catch (e) { good = true; }
            if (good) { finish(); return; }
            run.extending = true;
          }
        }
        const target = run.extending ? maxSecs : secs;
        onProgress(Math.max(0, Math.min(1, t / target)), !!run.lm, Math.max(0, Math.ceil(target - Math.max(0, t))), run.extending ? "longer" : hintOf(run));
        sched();
      };
      const sched = () => { if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(tick); else requestAnimationFrame((n) => tick(n, null)); };
      if (mode === "file") video.onended = finish;
      sched();
    });
  }

  async function startLive(video, canvas, secs, onProgress, opts) {
    stop(video);
    await init();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("This browser cannot open the camera here. It needs an HTTPS address.");
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false });
    } catch (e) {
      throw new Error(e && e.name === "NotAllowedError" ? "Camera permission was refused. Allow the camera for this site and try again."
        : "The camera could not be opened. Close other apps using it, or record a clip instead.");
    }
    st.stream = stream;
    video.srcObject = stream; video.classList.add("mirror"); canvas.classList.add("mirror");
    try { await video.play(); } catch (e) { /* autoplay may need a tap; frames still arrive */ }
    return capture(video, canvas, "live", secs, onProgress, opts);
  }

  async function startFile(file, video, canvas, onProgress) {
    stop(video);
    await init();
    st.url = URL.createObjectURL(file);
    video.classList.remove("mirror"); canvas.classList.remove("mirror");
    video.src = st.url;
    await new Promise((ok, no) => { video.onloadedmetadata = ok; video.onerror = () => no(new Error("That file could not be read as a video. Record a new clip.")); });
    if (isFinite(video.duration) && video.duration < 9) throw new Error("That clip is too short. Record at least 10 seconds of the face.");
    const secs = isFinite(video.duration) ? Math.min(video.duration - 0.2, 45) : 30;
    try { await video.play(); } catch (e) { throw new Error("The clip could not be played on this device."); }
    return capture(video, canvas, "file", secs, onProgress);
  }

  /* --------------------------------------------------- finger on the camera */
  const fcv = document.createElement("canvas"), fctx = fcv.getContext("2d", { willReadFrequently: true });
  const FINGER_WAIT_SECS = 25;
  /** Mean colour of the middle of the frame. */
  function centreRGB(video) {
    const vw = video.videoWidth, vh = video.videoHeight; if (!vw) return null;
    const W = 96, H = Math.max(1, Math.round(96 * vh / vw));
    if (fcv.width !== W || fcv.height !== H) { fcv.width = W; fcv.height = H; }
    fctx.drawImage(video, 0, 0, W, H);
    const d = fctx.getImageData(Math.round(W * 0.2), Math.round(H * 0.2), Math.round(W * 0.6), Math.round(H * 0.6)).data;
    let r = 0, g = 0, b = 0; const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    return [r / n, g / n, b / n];
  }
  /** Sample the fingertip for `secs` seconds once it covers the lens; a weak reading continues to opts.maxSecs.
   *  Lifting the finger for more than a second starts the count again. */
  function captureFinger(video, mode, secs, onProgress, opts) {
    opts = opts || {};
    const maxSecs = Math.max(secs, opts.maxSecs || secs), judge = opts.judge || null, covered = opts.covered;
    const run = { samples: [], frames: 0, stop: false, t0: null, lastTs: null, offSince: null, extending: false, lastJudge: 0 };
    st.run = run;
    return new Promise((resolve, reject) => {
      const start = performance.now(); let done = false;
      const finish = () => { if (done) return; done = true; resolve(run.stop ? null : { samples: run.samples, frames: run.frames, mode: "finger" }); };
      const tick = (now, meta) => {
        if (run.stop) { finish(); return; }
        if (done) return;
        const ts = meta && meta.mediaTime != null ? meta.mediaTime : mode === "file" ? video.currentTime : performance.now() / 1000;
        if (ts === run.lastTs) { sched(); return; }
        run.lastTs = ts; run.frames++;
        const c = centreRGB(video);
        const on = !!c && covered(c[0], c[1], c[2]);
        if (on) {
          run.offSince = null;
          if (run.t0 === null) run.t0 = ts;
          run.samples.push({ t: ts - run.t0, r: c[0], g: c[1], b: c[2] });
        } else if (run.t0 !== null) {
          if (run.offSince === null) run.offSince = ts;
          else if (ts - run.offSince > 1) { run.t0 = null; run.samples = []; run.extending = false; }   // finger lifted: start again
        }
        const t = run.t0 === null ? 0 : ts - run.t0;
        if (mode !== "file" && run.t0 === null && performance.now() - start > FINGER_WAIT_SECS * 1000) {
          done = true; const e = new Error("The fingertip was not detected on the camera."); e.code = "nofinger"; reject(e); return;
        }
        if (video.ended) { finish(); return; }
        if (run.t0 !== null && t >= secs) {
          if (t >= maxSecs || !judge) { finish(); return; }
          if (!run.extending || performance.now() - run.lastJudge > 1000) {
            run.lastJudge = performance.now();
            let good = false; try { good = judge(run.samples); } catch (x) { good = true; }
            if (good) { finish(); return; }
            run.extending = true;
          }
        }
        const target = run.extending ? maxSecs : secs;
        onProgress(run.t0 === null ? 0 : Math.min(1, t / target), on, Math.max(0, Math.ceil(target - t)), run.t0 === null ? "nofinger" : run.extending ? "longer" : "");
        sched();
      };
      const sched = () => { if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(tick); else requestAnimationFrame((n) => tick(n, null)); };
      if (mode === "file") video.onended = finish;
      sched();
    });
  }
  /** Back camera with the torch on, if the phone allows it. Resolves with { samples, frames, mode, torch } or null. */
  async function startFinger(video, secs, onProgress, opts) {
    stop(video);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error("This browser cannot open the camera here. It needs an HTTPS address.");
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } }, audio: false });
    } catch (e) {
      throw new Error(e && e.name === "NotAllowedError" ? "Camera permission was refused. Allow the camera for this site and try again."
        : "The camera could not be opened. Close other apps using it and try again.");
    }
    st.stream = stream;
    video.srcObject = stream; video.classList.remove("mirror");
    try { await video.play(); } catch (e) { /* frames still arrive */ }
    let torch = false;
    const track = stream.getVideoTracks()[0];
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      if (caps.torch) { await track.applyConstraints({ advanced: [{ torch: true }] }); torch = true; }
    } catch (e) { torch = false; }
    if (opts && opts.onTorch) opts.onTorch(torch);
    const r = await captureFinger(video, "live", secs, onProgress, opts);
    return r ? Object.assign(r, { torch }) : r;
  }
  /** A recorded clip of the fingertip over the lens (for browsers without the live camera). */
  async function startFingerFile(file, video, onProgress, opts) {
    stop(video);
    st.url = URL.createObjectURL(file);
    video.classList.remove("mirror"); video.src = st.url;
    await new Promise((ok, no) => { video.onloadedmetadata = ok; video.onerror = () => no(new Error("That file could not be read as a video. Record a new clip.")); });
    if (isFinite(video.duration) && video.duration < 9) throw new Error("That clip is too short. Record at least 10 seconds.");
    try { await video.play(); } catch (e) { throw new Error("The clip could not be played on this device."); }
    const secs = isFinite(video.duration) ? Math.min(video.duration - 0.2, 45) : 30;
    return captureFinger(video, "file", secs, onProgress, Object.assign({}, opts, { maxSecs: secs, judge: null }));
  }

  return { init, startLive, startFile, startFinger, startFingerFile, stop, canLive: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext };
})();
