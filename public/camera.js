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
  function frame(run, video, canvas, t) {
    const vw = video.videoWidth, vh = video.videoHeight; if (!vw) return;
    const W = PROC_W, H = Math.round(PROC_W * vh / vw);
    if (proc.width !== W || proc.height !== H) { proc.width = W; proc.height = H; }
    pctx.drawImage(video, 0, 0, W, H); run.frames++;
    const rects = roiRects(run);
    if (rects && t >= 0) { const c = meanRGB(rects, W, H); if (c) run.samples.push({ t, r: c[0], g: c[1], b: c[2] }); }
    if (run.busy) return;
    run.busy = true;
    run.mean = brightness(W, H);
    const src = detectorFrame(W, H, run.mean), size = SIZES[run.sizeIx];
    faceapi.detectSingleFace(src, new faceapi.TinyFaceDetectorOptions({ inputSize: size, scoreThreshold: THRESHOLD })).withFaceLandmarks().then((res) => {
      if (run.stop) return;
      if (res) {
        run.lost = 0; run.lm = res.landmarks.positions; run.box = res.detection.box; run.small = run.box.width < 0.2 * W;
        if (run.firstFace === null) run.firstFace = performance.now();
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
  function capture(video, canvas, mode, secs, onProgress) {
    const run = { mode, samples: [], ears: [], lm: null, box: null, busy: false, lost: 0, frames: 0, stop: false,
      sizeIx: 0, firstFace: null, mean: 128, small: false };
    st.run = run;
    return new Promise((resolve, reject) => {
      const start = performance.now(); let done = false;
      const finish = () => { if (done) return; done = true; resolve(run.stop ? null : { samples: run.samples, ears: run.ears, frames: run.frames, mode }); };
      const tick = (now, meta) => {
        if (run.stop) { finish(); return; }
        if (done) return;
        let t;
        if (mode === "file") t = meta && meta.mediaTime != null ? meta.mediaTime : video.currentTime;
        else t = run.firstFace === null ? -1 : (performance.now() - run.firstFace) / 1000;
        frame(run, video, canvas, t);
        if (mode !== "file" && run.firstFace === null && performance.now() - start > NO_FACE_SECS * 1000) {
          done = true;
          const e = new Error("No face was found. Hold the phone at arm's length with the face filling the oval, facing a light, and try again.");
          e.code = "noface"; reject(e); return;
        }
        onProgress(Math.max(0, Math.min(1, t / secs)), !!run.lm, Math.max(0, Math.ceil(secs - Math.max(0, t))), hintOf(run));
        if (t >= secs || video.ended) { finish(); return; }
        sched();
      };
      const sched = () => { if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(tick); else requestAnimationFrame((n) => tick(n, null)); };
      if (mode === "file") video.onended = finish;
      sched();
    });
  }

  async function startLive(video, canvas, secs, onProgress) {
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
    return capture(video, canvas, "live", secs, onProgress);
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

  return { init, startLive, startFile, stop, canLive: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.isSecureContext };
})();
