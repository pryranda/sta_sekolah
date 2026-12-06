'use strict';

window.STA = window.STA || {};

(function (STA) {
  const MODEL_URL = './vendor/face-api/models';
  const SCRIPT_URL = './vendor/face-api/face-api.js';
  let loadPromise = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (window.faceapi) return resolve();
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve());
        existing.addEventListener('error', () => reject(new Error('Gagal memuat face-api.js')));
        return;
      }
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Gagal memuat pustaka face-api.js'));
      document.head.appendChild(s);
    });
  }

  async function ensureLoaded(onStatus) {
    if (!loadPromise) {
      loadPromise = (async () => {
        if (onStatus) onStatus('Memuat mesin Face Recognition...');
        await loadScript(SCRIPT_URL);
        if (!window.faceapi) throw new Error('faceapi tidak tersedia setelah skrip dimuat');
        const fa = window.faceapi;
        if (onStatus) onStatus('Memuat model deteksi wajah...');
        await Promise.all([
          fa.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
          fa.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL),
          fa.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
        ]);
        return fa;
      })().catch((err) => {
        loadPromise = null;
        throw err;
      });
    }
    return loadPromise;
  }

  function isSecureCameraContext() {
    if (window.isSecureContext) return true;
    const h = window.location.hostname;
    return h === 'localhost' || h === '127.0.0.1';
  }

  function isCameraSupported() {
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
  }

  async function startCamera(videoEl, facingMode = 'user') {
    if (!isCameraSupported()) {
      throw new Error(
        isSecureCameraContext()
          ? 'Browser ini tidak mendukung akses kamera.'
          : 'Akses kamera diblokir browser pada koneksi HTTP non-localhost. Gunakan HTTPS atau fitur Unggah/Ambil Foto di bawah.'
      );
    }
    stopCamera(videoEl);
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode,
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
    });
    videoEl.srcObject = stream;
    await videoEl.play();
    return stream;
  }

  function stopCamera(videoEl) {
    const stream = videoEl && videoEl.srcObject;
    if (stream && typeof stream.getTracks === 'function') {
      stream.getTracks().forEach((t) => t.stop());
    }
    if (videoEl) videoEl.srcObject = null;
  }

  async function detectSingleDescriptor(inputEl, inputSize = 320) {
    const fa = await ensureLoaded();
    const opts = new fa.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.45 });
    const res = await fa
      .detectSingleFace(inputEl, opts)
      .withFaceLandmarks(true)
      .withFaceDescriptor();
    if (!res) return null;
    return {
      descriptor: Array.from(res.descriptor),
      rawDescriptor: res.descriptor,
      box: res.detection.box,
      score: res.detection.score,
    };
  }

  function fileToImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Gagal membaca file gambar'));
      };
      img.src = url;
    });
  }

  async function detectDescriptorFromFile(file) {
    const img = await fileToImage(file);
    const res = await detectSingleDescriptor(img, 416);
    if (!res) {
      throw new Error('Wajah tidak terdeteksi pada foto tersebut. Pastikan wajah menghadap kamera dengan pencahayaan cukup.');
    }
    return res;
  }

  function drawDetectionBox(canvasEl, mediaEl, detection, { label = '', color = '#22c55e' } = {}) {
    if (!canvasEl || !mediaEl) return;
    const w = mediaEl.clientWidth || mediaEl.videoWidth || mediaEl.width || 640;
    const h = mediaEl.clientHeight || mediaEl.videoHeight || mediaEl.height || 480;
    if (!w || !h) return;

    if (canvasEl.width !== w) canvasEl.width = w;
    if (canvasEl.height !== h) canvasEl.height = h;

    const ctx = canvasEl.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    if (!detection || !detection.box) return;

    const srcW = mediaEl.videoWidth || mediaEl.naturalWidth || w;
    const srcH = mediaEl.videoHeight || mediaEl.naturalHeight || h;
    const scale = Math.max(w / srcW, h / srcH);
    const offX = (w - srcW * scale) / 2;
    const offY = (h - srcH * scale) / 2;

    const bx = detection.box;
    const x = offX + bx.x * scale;
    const y = offY + bx.y * scale;
    const bw = bx.width * scale;
    const bh = bx.height * scale;

    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, bw, bh, 10);
    } else {
      ctx.rect(x, y, bw, bh);
    }
    ctx.stroke();

    if (label) {
      ctx.font = '600 13px Inter, system-ui, sans-serif';
      const padX = 8;
      const textW = ctx.measureText(label).width;
      const boxH = 24;
      const boxY = Math.max(0, y - boxH - 4);
      ctx.fillStyle = color;
      ctx.fillRect(x, boxY, textW + padX * 2, boxH);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, x + padX, boxY + 16);
    }
  }

  function clearCanvas(canvasEl) {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    ctx.clearRect(0, 0, canvasEl.width || 0, canvasEl.height || 0);
  }

  function buildMatcher(enrolledList, threshold = 0.48) {
    const fa = window.faceapi;
    if (!fa || !enrolledList || !enrolledList.length) return null;
    const labeled = enrolledList
      .filter((item) => Array.isArray(item.descriptors) && item.descriptors.length)
      .map((item) => new fa.LabeledFaceDescriptors(
        `${item.person_type}:${item.person_id}`,
        item.descriptors.map((d) => new Float32Array(d))
      ));
    if (!labeled.length) return null;
    return new fa.FaceMatcher(labeled, threshold);
  }

  function distanceToConfidence(distance) {
    if (!Number.isFinite(distance)) return 0;
    return Math.max(0, Math.min(100, Math.round((1 - distance) * 100)));
  }

  function getOptionalPosition() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve({});
      let done = false;
      const finish = (val) => {
        if (!done) {
          done = true;
          resolve(val);
        }
      };
      const timer = setTimeout(() => finish({}), 2200);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          finish({
            latitude: Number(pos.coords.latitude.toFixed(7)),
            longitude: Number(pos.coords.longitude.toFixed(7)),
          });
        },
        () => {
          clearTimeout(timer);
          finish({});
        },
        { enableHighAccuracy: false, timeout: 2000, maximumAge: 60000 }
      );
    });
  }

  function playChime(success = true) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(success ? 880 : 320, ctx.currentTime);
      if (success) {
        osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.12);
      }
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.26);
      setTimeout(() => ctx.close().catch(() => {}), 350);
    } catch {
      // Abaikan jika browser membatasi AudioContext
    }
  }

  STA.face = {
    ensureLoaded,
    isSecureCameraContext,
    isCameraSupported,
    startCamera,
    stopCamera,
    detectSingleDescriptor,
    detectDescriptorFromFile,
    drawDetectionBox,
    clearCanvas,
    buildMatcher,
    distanceToConfidence,
    getOptionalPosition,
    playChime,
  };
})(window.STA);
