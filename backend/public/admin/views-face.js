'use strict';

window.STA = window.STA || {};

(function (STA) {
  const { apiFetch } = STA.api;
  const { esc, formatDate, formatTime, todayIso, icon, toast, openModal, closeModal } = STA.ui;

  function personTypeBadge(type) {
    if (type === 'siswa') return '<span class="badge badge-blue">Siswa</span>';
    if (type === 'guru') return '<span class="badge badge-green">Guru</span>';
    return '<span class="badge badge-gray">Admin</span>';
  }

  function formatSublabel(type, sublabel) {
    const clean = String(sublabel || '').trim();
    const role = type === 'siswa' ? 'Siswa' : (type === 'guru' ? 'Guru' : 'Staf');
    if (!clean || clean.toLowerCase() === role.toLowerCase()) return role;
    return `${role} - ${clean}`;
  }

  function faceGuideHtml(id, hintText = 'Posisikan wajah di dalam bingkai') {
    const safeId = esc(id);
    const maskId = `mask-${safeId}`;
    return `
      <div id="${safeId}" class="face-guide-overlay hidden" aria-hidden="true">
        <svg class="face-guide-svg" viewBox="0 0 320 240" preserveAspectRatio="xMidYMid meet" focusable="false">
          <defs>
            <mask id="${maskId}" maskUnits="userSpaceOnUse" x="-320" y="-240" width="960" height="720">
              <rect x="-320" y="-240" width="960" height="720" fill="white"></rect>
              <rect x="72" y="20" width="176" height="186" rx="22" fill="black"></rect>
            </mask>
          </defs>
          <rect class="face-guide-vignette" x="-320" y="-240" width="960" height="720" mask="url(#${maskId})"></rect>
          <g class="face-guide-shape">
            <ellipse cx="160" cy="86" rx="40" ry="50"></ellipse>
            <path d="M 92 194 C 96 163 122 150 160 150 C 198 150 224 163 228 194"></path>
          </g>
          <g class="face-guide-corners">
            <path d="M 72 44 L 72 28 Q 72 20 80 20 L 96 20"></path>
            <path d="M 224 20 L 240 20 Q 248 20 248 28 L 248 44"></path>
            <path d="M 72 182 L 72 198 Q 72 206 80 206 L 96 206"></path>
            <path d="M 224 206 L 240 206 Q 248 206 248 198 L 248 182"></path>
          </g>
        </svg>
        <div class="face-guide-pill" data-guide-hint>${esc(hintText)}</div>
      </div>
    `;
  }

  function setFaceGuideState(el, state, hintText) {
    if (!el) return;
    el.classList.toggle('is-matched', state === 'matched');
    el.classList.toggle('is-unknown', state === 'unknown');
    el.classList.toggle('is-align', state === 'align');
    if (hintText !== undefined) {
      const hintEl = el.querySelector('[data-guide-hint]');
      if (hintEl && hintEl.textContent !== hintText) hintEl.textContent = hintText;
    }
  }

  /**
   * Validasi apakah wajah berada tepat di dalam oval panduan dan pada jarak
   * yang sesuai (tidak terlalu jauh / terlalu dekat).
   * Koordinat diselaraskan dengan SVG viewBox="0 0 320 240" (preserveAspectRatio="xMidYMid meet")
   * dan video object-fit: cover.
   */
  function evaluateFaceFrameFit(mediaEl, detection) {
    if (!mediaEl || !detection || !detection.box) {
      return {
        ok: false,
        reason: 'none',
        boxLabel: 'Wajah tidak terdeteksi',
        hint: 'Posisikan wajah di dalam bingkai oval',
      };
    }

    const W = mediaEl.clientWidth || mediaEl.videoWidth || 640;
    const H = mediaEl.clientHeight || mediaEl.videoHeight || 480;
    const srcW = mediaEl.videoWidth || mediaEl.naturalWidth || W;
    const srcH = mediaEl.videoHeight || mediaEl.naturalHeight || H;
    if (!W || !H || !srcW || !srcH) return { ok: true, reason: 'ok', boxLabel: '', hint: '' };

    // Proyeksi video (object-fit: cover) ke koordinat tampilan container
    const vidScale = Math.max(W / srcW, H / srcH);
    const vidOffX = (W - srcW * vidScale) / 2;
    const vidOffY = (H - srcH * vidScale) / 2;

    const bx = detection.box;
    const fx = vidOffX + bx.x * vidScale;
    const fy = vidOffY + bx.y * vidScale;
    const fw = bx.width * vidScale;
    const fh = bx.height * vidScale;
    const faceCx = fx + fw / 2;
    const faceCy = fy + fh / 2;

    // Proyeksi oval SVG (cx=160, cy=86, rx=40, ry=50 pada viewBox 320x240)
    const svgScale = Math.min(W / 320, H / 240);
    const svgOffX = (W - 320 * svgScale) / 2;
    const svgOffY = (H - 240 * svgScale) / 2;
    const ovalCx = svgOffX + 160 * svgScale;
    const ovalCy = svgOffY + 86 * svgScale;
    const ovalRx = 40 * svgScale;
    const ovalRy = 50 * svgScale;
    const ovalW = ovalRx * 2;
    const ovalH = ovalRy * 2;

    // 1. Cek jarak (ukuran wajah relatif terhadap oval)
    const sizeRatio = Math.max(fw / ovalW, fh / ovalH);
    if (sizeRatio < 0.72) {
      return {
        ok: false,
        reason: 'too_far',
        boxLabel: 'Terlalu jauh — mendekat ke bingkai',
        hint: 'Mendekat ke kamera agar wajah memenuhi bingkai oval',
      };
    }
    if (sizeRatio > 1.48) {
      return {
        ok: false,
        reason: 'too_close',
        boxLabel: 'Terlalu dekat — mundur sedikit',
        hint: 'Mundur sedikit agar wajah pas di dalam bingkai oval',
      };
    }

    // 2. Cek keselarasan pusat wajah terhadap pusat oval
    const targetCy = ovalCy + 0.08 * ovalRy;
    const dx = (faceCx - ovalCx) / ovalRx;
    const dy = (faceCy - targetCy) / ovalRy;
    const tol = 0.55;
    const normDistSq = (dx / tol) * (dx / tol) + (dy / tol) * (dy / tol);

    // Pastikan juga wajah berada di dalam area jendela bingkai terang (72..248, 20..206)
    const frameLeft = svgOffX + 72 * svgScale;
    const frameRight = svgOffX + 248 * svgScale;
    const frameTop = svgOffY + 20 * svgScale;
    const frameBottom = svgOffY + 206 * svgScale;
    const outOfWindow =
      fx < frameLeft - 8 ||
      (fx + fw) > frameRight + 8 ||
      fy < frameTop - 8 ||
      (fy + fh) > frameBottom + 8;

    if (normDistSq > 1 || outOfWindow) {
      let hint = 'Posisikan wajah tepat di dalam bingkai oval';
      if (Math.abs(dy) > Math.abs(dx) && dy > tol) {
        hint = 'Angkat wajah / posisi sedikit ke atas agar pas di oval';
      } else if (Math.abs(dy) > Math.abs(dx) && dy < -tol) {
        hint = 'Turunkan wajah sedikit agar pas di dalam bingkai oval';
      }
      return {
        ok: false,
        reason: 'off_frame',
        boxLabel: 'Posisikan wajah di dalam bingkai',
        hint,
      };
    }

    return { ok: true, reason: 'ok', boxLabel: '', hint: '' };
  }

  /** Buat data URL JPEG kecil (~15-25 KB) dari video/gambar untuk pratinjau foto sampel wajah. */
  function drawFaceThumbDataUrl(sourceEl, srcW, srcH, box) {
    if (!sourceEl || !srcW || !srcH) return null;
    const size = 220;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');

    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (box && box.width > 0 && box.height > 0) {
      const side = Math.max(box.width, box.height) * 1.9;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      const clampedSide = Math.min(side, srcW, srcH);
      sx = Math.max(0, Math.min(srcW - clampedSide, cx - clampedSide / 2));
      sy = Math.max(0, Math.min(srcH - clampedSide, cy - clampedSide / 2));
      sw = clampedSide;
      sh = clampedSide;
    } else {
      const clampedSide = Math.min(srcW, srcH);
      sx = (srcW - clampedSide) / 2;
      sy = (srcH - clampedSide) / 2;
      sw = clampedSide;
      sh = clampedSide;
    }

    ctx.drawImage(sourceEl, sx, sy, sw, sh, 0, 0, size, size);
    return c.toDataURL('image/jpeg', 0.8);
  }

  function captureVideoPreviewDataUrl(videoEl, box) {
    try {
      const w = videoEl?.videoWidth || 0;
      const h = videoEl?.videoHeight || 0;
      if (!w || !h) return null;
      return drawFaceThumbDataUrl(videoEl, w, h, box);
    } catch {
      return null;
    }
  }

  function captureFilePreviewDataUrl(file, box) {
    return new Promise((resolve) => {
      if (!file) return resolve(null);
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          resolve(drawFaceThumbDataUrl(img, img.naturalWidth, img.naturalHeight, box));
        } catch {
          resolve(null);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  }

  function faceStatusBadgeHtml(status, sampleCount) {
    if (status === 'pending') {
      return `<span class="badge badge-yellow">Menunggu Persetujuan (${esc(sampleCount || 1)} sampel)</span>`;
    }
    if (status === 'rejected') {
      return '<span class="badge badge-red">Ditolak Admin</span>';
    }
    if (status === 'approved') {
      return `<span class="badge badge-green">Disetujui (${esc(sampleCount || 1)} sampel)</span>`;
    }
    return '<span class="badge badge-gray">Belum Terdaftar</span>';
  }

  function openFacePhotoModal({
    nama,
    sublabel,
    kode,
    previewData,
    approvalStatus,
    sampleCount,
    rejectNote,
    canReview = false,
    onReview = null,
  }) {
    const wrap = document.createElement('div');
    wrap.className = 'form-stack';
    wrap.innerHTML = `
      <div class="face-preview-modal-wrap">
        ${previewData
          ? `<img class="face-preview-modal-img" src="${esc(previewData)}" alt="Foto wajah ${esc(nama)}" />`
          : `<div class="face-preview-modal-empty">${icon('user', 40)}<span>Pratinjau foto belum tersimpan (rekam ulang untuk menyimpan foto).</span></div>`}
      </div>
      <div class="face-preview-modal-meta">
        <div><strong>${esc(nama || '-')}</strong>${kode ? ` <span class="hint text-mono">(${esc(kode)})</span>` : ''}</div>
        ${sublabel ? `<div class="hint">${esc(sublabel)}</div>` : ''}
        <div class="mt-xs">${faceStatusBadgeHtml(approvalStatus, sampleCount)}</div>
        ${approvalStatus === 'rejected' && rejectNote ? `<div class="alert alert-error mt-sm">${esc(rejectNote)}</div>` : ''}
      </div>
      ${canReview && approvalStatus === 'pending' ? `
        <div class="form-group">
          <label for="face-review-note">Catatan Penolakan (opsional jika ditolak)</label>
          <input id="face-review-note" type="text" maxlength="200" placeholder="Contoh: Foto buram / bukan foto siswa bersangkutan" />
        </div>
      ` : ''}
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="fp-close">Tutup</button>
        ${canReview && approvalStatus === 'pending' ? `
          <button type="button" class="btn btn-danger-soft" id="fp-reject">Tolak Foto</button>
          <button type="button" class="btn btn-primary" id="fp-approve">Setujui Foto</button>
        ` : ''}
      </div>
    `;

    wrap.querySelector('#fp-close').onclick = closeModal;
    const approveBtn = wrap.querySelector('#fp-approve');
    const rejectBtn = wrap.querySelector('#fp-reject');
    if (approveBtn && onReview) {
      approveBtn.onclick = async () => {
        approveBtn.disabled = true;
        if (rejectBtn) rejectBtn.disabled = true;
        try {
          await onReview('approve', '');
          closeModal();
        } catch (err) {
          toast(err.message, 'error');
          approveBtn.disabled = false;
          if (rejectBtn) rejectBtn.disabled = false;
        }
      };
    }
    if (rejectBtn && onReview) {
      rejectBtn.onclick = async () => {
        const note = wrap.querySelector('#face-review-note')?.value.trim() || '';
        rejectBtn.disabled = true;
        if (approveBtn) approveBtn.disabled = true;
        try {
          await onReview('reject', note);
          closeModal();
        } catch (err) {
          toast(err.message, 'error');
          rejectBtn.disabled = false;
          if (approveBtn) approveBtn.disabled = false;
        }
      };
    }

    openModal(`Foto Sampel Wajah — ${nama || 'Peserta'}`, wrap);
  }

  async function renderFaceAbsensi(root) {
    let activeTab = 'kiosk';
    let stopScanner = () => {};

    STA.activeCleanup = () => {
      stopScanner();
    };

    root.innerHTML = `
      <div class="card">
        <div class="toolbar mb-sm">
          <div>
            <h3 class="card-title">Absensi Wajah (Face Recognition)</h3>
            <div class="hint">Deteksi wajah real-time di browser untuk Check-In &amp; Check-Out siswa, guru, dan staf.</div>
          </div>
          <span class="kiosk-security-badge">${icon('shield', 14)}<span>Terkunci ke Sekolah Anda</span></span>
        </div>
        ${!STA.face.isSecureCameraContext() ? `
          <div class="alert alert-info alert-block">
            <strong>Info Akses Kamera Browser:</strong> Browser modern memblokir kamera live pada HTTP non-localhost (<code>${esc(window.location.origin)}</code>).
            Gunakan <strong>HTTPS</strong> / <strong>localhost</strong> untuk kamera live otomatis, atau gunakan tombol <strong>Scan dari Foto</strong> yang tetap berfungsi normal.
          </div>
        ` : ''}
        <div class="tabs mb-0">
          <button class="tab-btn active" data-face-tab="kiosk">Kiosk Scanner</button>
          <button class="tab-btn" data-face-tab="enroll">Pendaftaran Wajah <span id="face-pending-tab-badge" class="badge badge-yellow ml-xs hidden">0</span></button>
          <button class="tab-btn" data-face-tab="logs">Log Kehadiran Hari Ini</button>
        </div>
      </div>
      <div id="face-tab-body" class="mt-md"></div>
    `;

    function updatePendingTabBadge(count) {
      const n = Number(count || 0);
      STA.state.facePendingCount = n;
      STA.updateSidebarBadges();
      const el = root.querySelector('#face-pending-tab-badge');
      if (!el) return;
      if (n > 0) {
        el.textContent = `${n} menunggu`;
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    }

    apiFetch('/face/admin/roster')
      .then((r) => updatePendingTabBadge(r.pending ?? r.meta?.pending ?? 0))
      .catch(() => {});

    function setTab(tab) {
      stopScanner();
      activeTab = tab;
      root.querySelectorAll('[data-face-tab]').forEach((b) => {
        b.classList.toggle('active', b.dataset.faceTab === tab);
      });
      const body = root.querySelector('#face-tab-body');
      if (tab === 'kiosk') renderKioskTab(body);
      else if (tab === 'enroll') renderEnrollTab(body);
      else renderLogsTab(body);
    }

    root.querySelectorAll('[data-face-tab]').forEach((b) => {
      b.onclick = () => setTab(b.dataset.faceTab);
    });

    // ==================================================================
    // TAB 1: KIOSK SCANNER
    // ==================================================================
    async function renderKioskTab(box) {
      const KEY_DEVICE = 'sta_admin_kiosk_device';
      const FLASH_DURATION_MS = 3500;
      const SYNC_INTERVAL_MS = 5 * 60 * 1000;
      const GUIDE_IDLE_HINT = 'Posisikan wajah di dalam bingkai';

      let disposed = false;
      let running = false;
      let timerId = null;
      let flashTimer = null;
      let clockInterval = null;
      let syncInterval = null;
      let onFullscreenChange = null;
      let pausedForFlash = false;
      let busySubmit = false;
      let hasLastNotif = false;
      let matcher = null;
      let enrolledMap = new Map();
      let enrolledCount = 0;
      let todayStatusMap = new Map();
      const recentScanAt = new Map();
      const KEY_MIN_SIM = 'sta_kiosk_min_similarity';
      const initialDevice = (localStorage.getItem(KEY_DEVICE) || 'Mesin 1').trim().slice(0, 40) || 'Mesin 1';
      const rawSavedSim = parseInt(localStorage.getItem(KEY_MIN_SIM) || '55', 10);
      const savedMinSim = Number.isFinite(rawSavedSim) ? Math.min(90, Math.max(40, rawSavedSim)) : 55;

      function hideFlashOverlay() {
        if (flashTimer) {
          clearTimeout(flashTimer);
          flashTimer = null;
        }
        pausedForFlash = false;
        const overlay = box.querySelector('#kiosk-flash-overlay');
        if (overlay) overlay.classList.add('hidden');
        const lastNotif = box.querySelector('#kiosk-last-notif');
        if (lastNotif && hasLastNotif) {
          lastNotif.classList.remove('hidden');
        }
        const guide = box.querySelector('#kiosk-face-guide');
        if (guide && running) {
          setFaceGuideState(guide, '', GUIDE_IDLE_HINT);
          guide.classList.remove('hidden');
        }
      }

      function stopCameraStream() {
        running = false;
        hasLastNotif = false;
        if (timerId) {
          clearTimeout(timerId);
          timerId = null;
        }
        hideFlashOverlay();
        const vid = box.querySelector('#kiosk-video');
        const cvs = box.querySelector('#kiosk-overlay');
        const guide = box.querySelector('#kiosk-face-guide');
        const lastNotif = box.querySelector('#kiosk-last-notif');
        STA.face.stopCamera(vid);
        STA.face.clearCanvas(cvs);
        if (lastNotif) lastNotif.classList.add('hidden');
        if (guide) {
          guide.classList.add('hidden');
          setFaceGuideState(guide, '', GUIDE_IDLE_HINT);
        }
      }

      stopScanner = () => {
        disposed = true;
        stopCameraStream();
        if (clockInterval) {
          clearInterval(clockInterval);
          clockInterval = null;
        }
        if (syncInterval) {
          clearInterval(syncInterval);
          syncInterval = null;
        }
        if (onFullscreenChange) {
          document.removeEventListener('fullscreenchange', onFullscreenChange);
          onFullscreenChange = null;
        }
      };

      box.innerHTML = `
        <div class="face-kiosk-grid">
          <div class="card" id="kiosk-stage-card">
            <div class="toolbar">
              <div>
                <h3 class="card-title">Kamera Scanner Wajah</h3>
                <div class="hint" id="kiosk-last-sync">Memuat data wajah terdaftar...</div>
              </div>
              <div class="toolbar-actions">
                <button id="kiosk-toggle-cam" type="button" class="btn btn-primary">${icon('camera', 16)} Mulai Kamera</button>
                <button id="kiosk-photo-btn" type="button" class="btn btn-outline">${icon('upload', 16)} Scan dari Foto</button>
                <input id="kiosk-photo-input" type="file" accept="image/*" capture="user" class="hidden" />
                <button id="kiosk-sync-btn" type="button" class="btn btn-outline btn-sm" title="Sinkronkan daftar wajah terbaru">${icon('history', 15)} Sinkron Wajah</button>
                <button id="kiosk-fullscreen" type="button" class="btn btn-outline btn-sm" title="Layar Penuh">${icon('fullscreen', 15)} Layar Penuh</button>
              </div>
            </div>

            <div class="face-controls-bar">
              <div class="form-group">
                <label for="kiosk-device-name">Nama Mesin</label>
                <input id="kiosk-device-name" type="text" maxlength="40" value="${esc(initialDevice)}" placeholder="Contoh: Mesin 1 - Gerbang" />
              </div>
              <div class="form-group">
                <label for="kiosk-mode">Mode Absensi</label>
                <select id="kiosk-mode">
                  <option value="auto">Otomatis (Masuk / Pulang)</option>
                  <option value="checkin">Hanya Check-In (Masuk)</option>
                  <option value="checkout">Hanya Check-Out (Pulang)</option>
                </select>
              </div>
              <div class="form-group">
                <label for="kiosk-target">Target Peserta</label>
                <select id="kiosk-target">
                  <option value="">Semua (Siswa, Guru &amp; Staf)</option>
                  <option value="siswa">Siswa Saja</option>
                  <option value="guru">Guru Saja</option>
                  <option value="admin">Admin / Staf Saja</option>
                </select>
              </div>
              <div class="form-group">
                <label for="kiosk-threshold">Minimal Kemiripan (<span id="kiosk-th-label" class="text-mono">${savedMinSim}%</span>)</label>
                <input id="kiosk-threshold" type="range" min="40" max="90" step="1" value="${savedMinSim}" />
              </div>
              <div class="form-group form-group-end">
                <label class="check-inline">
                  <input id="kiosk-sound" type="checkbox" checked />
                  <span>Suara Notifikasi</span>
                </label>
              </div>
            </div>

            <div class="kiosk-stage-top">
              <div id="kiosk-status-pill" class="kiosk-status-pill is-loading">Memuat model AI...</div>
              <div class="kiosk-stage-meta">
                <div id="kiosk-stage-summary" class="kiosk-stage-summary" aria-live="polite">Hadir: 0 Siswa · 0 Guru</div>
                <div id="kiosk-live-clock" class="kiosk-live-clock" aria-live="off">--:--:--</div>
              </div>
            </div>

            <div class="face-video-wrap" id="kiosk-video-wrap">
              <video id="kiosk-video" autoplay muted playsinline></video>
              ${faceGuideHtml('kiosk-face-guide', GUIDE_IDLE_HINT)}
              <canvas id="kiosk-overlay"></canvas>
              <div class="face-video-placeholder" id="kiosk-placeholder">
                ${icon('camera', 40)}
                <div>Klik <strong>Mulai Kamera</strong> untuk menjalankan scanner wajah kontinu, atau gunakan <strong>Scan dari Foto</strong>.</div>
              </div>
              <div id="kiosk-last-notif" class="kiosk-last-notif hidden" role="status" aria-live="polite"></div>
              <div id="kiosk-flash-overlay" class="kiosk-flash-overlay hidden" role="status" aria-live="polite">
                <div id="kiosk-flash-icon" class="kiosk-flash-icon"></div>
                <div class="kiosk-flash-body">
                  <div class="kiosk-flash-top">
                    <span id="kiosk-flash-action" class="badge badge-green">Check-In Tercatat</span>
                    <span id="kiosk-flash-conf" class="kiosk-flash-conf text-mono"></span>
                  </div>
                  <div id="kiosk-flash-name" class="kiosk-flash-name">-</div>
                  <div id="kiosk-flash-sub" class="kiosk-flash-sub">-</div>
                  <div id="kiosk-flash-meta" class="kiosk-flash-meta"></div>
                </div>
              </div>
            </div>

            <div id="kiosk-result-banner" class="face-result-banner hidden"></div>
          </div>

          <div class="card">
            <div class="toolbar">
              <div>
                <h3 class="card-title">Aktivitas Hari Ini</h3>
                <div class="hint" id="kiosk-today-summary">Memuat...</div>
              </div>
              <button id="kiosk-refresh-today" type="button" class="btn btn-outline btn-sm">Segarkan</button>
            </div>
            <div id="kiosk-today-feed" class="face-feed-list">
              <div class="empty-state">Memuat log...</div>
            </div>
          </div>
        </div>
      `;

      const stageCardEl = box.querySelector('#kiosk-stage-card');
      const vid = box.querySelector('#kiosk-video');
      const cvs = box.querySelector('#kiosk-overlay');
      const guideEl = box.querySelector('#kiosk-face-guide');
      const placeholder = box.querySelector('#kiosk-placeholder');
      const lastSyncEl = box.querySelector('#kiosk-last-sync');
      const statusPillEl = box.querySelector('#kiosk-status-pill');
      const stageSummaryEl = box.querySelector('#kiosk-stage-summary');
      const clockEl = box.querySelector('#kiosk-live-clock');
      const bannerEl = box.querySelector('#kiosk-result-banner');
      const thSlider = box.querySelector('#kiosk-threshold');
      const thLabel = box.querySelector('#kiosk-th-label');
      const targetSel = box.querySelector('#kiosk-target');
      const deviceInput = box.querySelector('#kiosk-device-name');
      const syncBtn = box.querySelector('#kiosk-sync-btn');
      const fullscreenBtn = box.querySelector('#kiosk-fullscreen');
      const lastNotifEl = box.querySelector('#kiosk-last-notif');
      const flashOverlayEl = box.querySelector('#kiosk-flash-overlay');
      const flashIconEl = box.querySelector('#kiosk-flash-icon');
      const flashActionEl = box.querySelector('#kiosk-flash-action');
      const flashConfEl = box.querySelector('#kiosk-flash-conf');
      const flashNameEl = box.querySelector('#kiosk-flash-name');
      const flashSubEl = box.querySelector('#kiosk-flash-sub');
      const flashMetaEl = box.querySelector('#kiosk-flash-meta');

      function getDeviceName() {
        return deviceInput.value.trim().slice(0, 40) || 'Mesin 1';
      }

      function setStatusPill(text, tone = 'loading') {
        statusPillEl.textContent = text;
        statusPillEl.className = `kiosk-status-pill is-${tone}`;
      }

      function refreshStatusPill() {
        if (running) {
          setStatusPill(
            enrolledCount
              ? `Siap Memindai · ${enrolledCount} wajah terdaftar`
              : 'Belum ada wajah terdaftar',
            enrolledCount ? 'ready' : 'warning'
          );
        } else {
          setStatusPill(
            enrolledCount
              ? `Kamera Dijeda · ${enrolledCount} wajah terdaftar`
              : 'Belum ada wajah terdaftar',
            enrolledCount ? 'paused' : 'warning'
          );
        }
      }

      function showBanner(type, title, detail) {
        bannerEl.className = `face-result-banner ${type}`;
        bannerEl.innerHTML = `<strong>${esc(title)}</strong><div>${esc(detail)}</div>`;
        bannerEl.classList.remove('hidden');
      }

      function showFlashOverlay({ tone, actionLabel, name, sublabel, confidence, row, message }) {
        if (disposed) return;
        if (flashTimer) clearTimeout(flashTimer);
        pausedForFlash = true;
        STA.face.clearCanvas(cvs);
        guideEl.classList.add('hidden');
        bannerEl.classList.add('hidden');

        const iconName = tone === 'success' ? 'check' : (tone === 'error' ? 'x' : 'clock');
        const badgeClass = tone === 'success' ? 'badge-green' : (tone === 'error' ? 'badge-red' : 'badge-blue');

        flashOverlayEl.className = `kiosk-flash-overlay is-${tone}`;
        flashIconEl.innerHTML = icon(iconName, 26);
        flashActionEl.className = `badge ${badgeClass}`;
        flashActionEl.textContent = actionLabel;
        flashConfEl.textContent = Number.isFinite(confidence) ? `${confidence}% cocok` : '';
        flashNameEl.textContent = name || '-';
        flashSubEl.textContent = sublabel || '';

        const metaParts = [];
        if (row && row.jam_masuk) {
          metaParts.push(`<span class="kiosk-flash-chip text-mono">Masuk ${esc(formatTime(row.jam_masuk))}</span>`);
        }
        if (row && row.jam_pulang) {
          metaParts.push(`<span class="kiosk-flash-chip text-mono">Pulang ${esc(formatTime(row.jam_pulang))}</span>`);
        }
        if (row && row.jam_masuk) {
          metaParts.push(row.is_terlambat
            ? '<span class="badge badge-yellow">Terlambat</span>'
            : '<span class="badge badge-green">Tepat Waktu</span>');
        }
        if (message && (!row || tone !== 'success')) {
          metaParts.push(`<span class="kiosk-flash-msg">${esc(message)}</span>`);
        }
        flashMetaEl.innerHTML = metaParts.join('');

        let notifDetail = actionLabel;
        if (tone === 'error') {
          notifDetail = message || actionLabel;
        } else if (row && row.jam_masuk && row.jam_pulang) {
          notifDetail = `Sudah berhasil Absen Pulang ${formatTime(row.jam_pulang)}`;
        } else if (row && row.jam_masuk) {
          notifDetail = `Sudah berhasil Absen Masuk ${formatTime(row.jam_masuk)}`;
        } else if (message) {
          notifDetail = message;
        }

        if (lastNotifEl) {
          lastNotifEl.className = `kiosk-last-notif is-${tone} hidden`;
          lastNotifEl.innerHTML = `
            <span class="kiosk-last-notif-icon" aria-hidden="true">${icon(iconName, 16)}</span>
            <span class="kiosk-last-notif-body">
              <strong class="kiosk-last-notif-name">${esc(name || '-')}</strong>
              <span class="kiosk-last-notif-status">${esc(notifDetail)}</span>
            </span>
          `;
          hasLastNotif = true;
        }

        flashTimer = setTimeout(() => {
          hideFlashOverlay();
        }, FLASH_DURATION_MS);
      }

      function startClock() {
        const tick = () => {
          const now = new Date();
          const p = (n) => String(n).padStart(2, '0');
          clockEl.textContent = `${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
        };
        tick();
        clockInterval = setInterval(tick, 1000);
      }

      async function loadDescriptorsAndModels({ silent = false } = {}) {
        if (!silent) setStatusPill('Memuat model AI...', 'loading');
        const targetType = targetSel.value;
        const q = targetType ? `?person_type=${encodeURIComponent(targetType)}` : '';
        const [descRes] = await Promise.all([
          apiFetch(`/face/admin/descriptors${q}`),
          STA.face.ensureLoaded((msg) => {
            if (!silent && !disposed) setStatusPill(msg, 'loading');
          }),
        ]);
        if (disposed) return;

        const list = descRes.data || [];
        enrolledMap = new Map(list.map((item) => [`${item.person_type}:${item.person_id}`, item]));
        enrolledCount = list.length;
        // Bangun matcher dengan batas kandidat 0.62 (38%) lalu terapkan batas minimal % admin
        matcher = STA.face.buildMatcher(list, 0.62);

        const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
        lastSyncEl.textContent = list.length
          ? `Sinkron wajah: ${nowStr} (${list.length} peserta aktif)`
          : 'Belum ada wajah terdaftar. Daftarkan di tab "Pendaftaran Wajah".';
        refreshStatusPill();
      }

      async function loadTodayFeed() {
        try {
          const res = await apiFetch('/face/admin/today');
          if (disposed) return;
          const d = res.data || {};
          const r = d.ringkasan || {};
          const siswaHadir = r.siswa_hadir ?? 0;
          const guruHadir = r.guru_hadir ?? 0;
          box.querySelector('#kiosk-today-summary').textContent =
            `Siswa hadir: ${siswaHadir} • Guru hadir: ${guruHadir} • Total: ${r.total ?? 0}`;
          if (stageSummaryEl) {
            stageSummaryEl.textContent = `Hadir: ${siswaHadir} Siswa · ${guruHadir} Guru`;
          }
          const logs = d.logs || [];
          todayStatusMap = new Map();
          for (const item of logs) {
            if (item.person_type && item.person_id != null) {
              todayStatusMap.set(`${item.person_type}:${item.person_id}`, {
                jam_masuk: item.jam_masuk || null,
                jam_pulang: item.jam_pulang || null,
                is_terlambat: Boolean(item.is_terlambat),
                status: item.status || null,
              });
            }
          }
          const feed = box.querySelector('#kiosk-today-feed');
          feed.innerHTML = logs.length ? logs.slice(0, 20).map((item) => `
            <div class="face-feed-item">
              <div>
                <strong>${esc(item.nama)}</strong>
                <div class="hint">${personTypeBadge(item.person_type)}<span class="ml-xs">${esc(item.sublabel || '')}</span></div>
              </div>
              <div class="text-right">
                <div class="text-mono text-strong">${esc(formatTime(item.jam_masuk))}${item.jam_pulang ? ` – ${esc(formatTime(item.jam_pulang))}` : ''}</div>
                <div class="hint">${item.is_terlambat ? '<span class="text-danger">Terlambat</span>' : '<span class="text-success">Tepat Waktu</span>'}</div>
              </div>
            </div>
          `).join('') : '<div class="empty-state">Belum ada absensi hari ini.</div>';
        } catch {
          // Abaikan refresh error sementara
        }
      }

      function getMinSimilarityPct() {
        const v = parseInt(thSlider.value, 10);
        return Number.isFinite(v) ? Math.min(90, Math.max(40, v)) : 55;
      }

      function similarityToMaxDistance(pct) {
        return Number((((100 - pct) / 100) + 0.0049).toFixed(4));
      }

      async function submitMatch(person, descriptor, confidence, { bypassCooldown = false } = {}) {
        if (busySubmit || disposed) return;
        const key = `${person.person_type}:${person.person_id}`;
        const lastMs = recentScanAt.get(key) || 0;
        if (!bypassCooldown && Date.now() - lastMs < 12000) return;

        busySubmit = true;
        recentScanAt.set(key, Date.now());
        try {
          const pos = await STA.face.getOptionalPosition();
          if (disposed) return;
          const minSimPct = getMinSimilarityPct();
          const res = await apiFetch('/face/admin/attendance', {
            method: 'POST',
            body: {
              person_type: person.person_type,
              person_id: person.person_id,
              descriptor,
              mode: box.querySelector('#kiosk-mode').value,
              min_similarity: minSimPct,
              threshold: similarityToMaxDistance(minSimPct),
              device_name: getDeviceName(),
              ...pos,
            },
          });
          if (disposed) return;
          const data = res.data || {};
          const resolvedPerson = data.person || person;
          if (data.row) {
            todayStatusMap.set(key, {
              jam_masuk: data.row.jam_masuk || null,
              jam_pulang: data.row.jam_pulang || null,
              is_terlambat: Boolean(data.row.is_terlambat),
              status: data.row.status || null,
            });
          }
          if (box.querySelector('#kiosk-sound').checked) STA.face.playChime(true);

          let actionLabel = 'Absensi Tercatat';
          if (data.action === 'checkin') actionLabel = 'Berhasil Absen Masuk';
          else if (data.action === 'checkout') actionLabel = 'Berhasil Absen Pulang';
          else if (data.action === 'already_checked_in') actionLabel = 'Sudah berhasil Absen Masuk';
          else if (data.action === 'already_completed') actionLabel = 'Absensi Hari Ini Lengkap';

          showFlashOverlay({
            tone: data.skipped ? 'info' : 'success',
            actionLabel,
            name: resolvedPerson.nama,
            sublabel: formatSublabel(resolvedPerson.person_type, resolvedPerson.sublabel),
            confidence: data.confidence ?? confidence,
            row: data.row || null,
            message: res.message || data.message || 'Absensi tercatat',
          });
          await loadTodayFeed();
        } catch (err) {
          if (disposed) return;
          if (box.querySelector('#kiosk-sound').checked) STA.face.playChime(false);
          showFlashOverlay({
            tone: 'error',
            actionLabel: 'Absensi Ditolak',
            name: person.nama,
            sublabel: formatSublabel(person.person_type, person.sublabel),
            confidence,
            row: null,
            message: err.message || 'Gagal mencatat absensi',
          });
        } finally {
          busySubmit = false;
        }
      }

      async function scanLoop() {
        if (!running || disposed) return;
        try {
          if (!pausedForFlash && !busySubmit && vid.readyState >= 2) {
            const detected = await STA.face.detectSingleDescriptor(vid, 320);
            if (!running || disposed) return;
            if (!detected) {
              STA.face.clearCanvas(cvs);
              setFaceGuideState(guideEl, '', GUIDE_IDLE_HINT);
            } else {
              const fit = evaluateFaceFrameFit(vid, detected);
              if (!fit.ok) {
                STA.face.drawDetectionBox(cvs, vid, detected, { label: fit.boxLabel, color: '#D97706' });
                setFaceGuideState(guideEl, 'align', fit.hint);
              } else if (!matcher) {
                STA.face.drawDetectionBox(cvs, vid, detected, { label: 'Belum ada wajah terdaftar', color: '#D97706' });
                setFaceGuideState(guideEl, 'align', 'Belum ada wajah terdaftar');
              } else {
                const match = matcher.findBestMatch(detected.rawDescriptor);
                const minPct = getMinSimilarityPct();
                if (match.label === 'unknown') {
                  STA.face.drawDetectionBox(cvs, vid, detected, { label: 'Wajah tidak dikenali', color: '#DC2626' });
                  setFaceGuideState(guideEl, 'unknown', 'Wajah belum terdaftar');
                } else {
                  const person = enrolledMap.get(match.label);
                  const conf = STA.face.distanceToConfidence(match.distance);
                  if (conf < minPct) {
                    STA.face.drawDetectionBox(cvs, vid, detected, {
                      label: `Kemiripan ${conf}% (minimal ${minPct}%)`,
                      color: '#D97706',
                    });
                    setFaceGuideState(
                      guideEl,
                      'align',
                      `Kemiripan ${conf}% < minimal ${minPct}% — hadap lurus & pastikan cahaya cukup`
                    );
                  } else {
                    const rec = todayStatusMap.get(match.label);
                    const inCooldown = (Date.now() - (recentScanAt.get(match.label) || 0)) < 12000;
                    const displayName = person ? person.nama : match.label;
                    let boxLabel = `${displayName} (${conf}%)`;
                    let guideHint = inCooldown
                      ? `${displayName} — tunggu sebentar sebelum pindai ulang`
                      : 'Wajah dikenali — mencatat absensi...';
                    let boxColor = '#16A34A';

                    if (rec && rec.jam_masuk && rec.jam_pulang) {
                      boxLabel = `${displayName} · Sudah berhasil Absen Pulang ${formatTime(rec.jam_pulang)}`;
                      guideHint = `${displayName} · Sudah berhasil Absen Pulang ${formatTime(rec.jam_pulang)}`;
                      boxColor = '#16A34A';
                    } else if (rec && rec.jam_masuk) {
                      boxLabel = `${displayName} · Sudah berhasil Absen Masuk ${formatTime(rec.jam_masuk)}`;
                      guideHint = `${displayName} · Sudah berhasil Absen Masuk ${formatTime(rec.jam_masuk)}`;
                      boxColor = '#16A34A';
                    }

                    setFaceGuideState(guideEl, 'matched', guideHint);
                    STA.face.drawDetectionBox(cvs, vid, detected, {
                      label: boxLabel,
                      color: boxColor,
                    });
                    if (person && !inCooldown) {
                      await submitMatch(person, detected.descriptor, conf);
                    }
                  }
                }
              }
            }
          }
        } catch {
          // Lanjutkan loop frame berikutnya
        }
        if (running && !disposed) {
          timerId = setTimeout(scanLoop, 380);
        }
      }

      const toggleBtn = box.querySelector('#kiosk-toggle-cam');
      toggleBtn.onclick = async () => {
        if (running) {
          stopCameraStream();
          placeholder.classList.remove('hidden');
          toggleBtn.innerHTML = `${icon('camera', 16)} Mulai Kamera`;
          toggleBtn.className = 'btn btn-primary';
          refreshStatusPill();
          return;
        }
        try {
          toggleBtn.disabled = true;
          bannerEl.classList.add('hidden');
          if (!enrolledMap.size) await loadDescriptorsAndModels();
          if (disposed) return;
          await STA.face.startCamera(vid);
          if (disposed) {
            STA.face.stopCamera(vid);
            return;
          }
          placeholder.classList.add('hidden');
          setFaceGuideState(guideEl, '', GUIDE_IDLE_HINT);
          guideEl.classList.remove('hidden');
          running = true;
          toggleBtn.innerHTML = `${icon('x', 16)} Hentikan Kamera`;
          toggleBtn.className = 'btn btn-danger';
          refreshStatusPill();
          scanLoop();
        } catch (err) {
          if (disposed) return;
          toast(err.message, 'error');
          showBanner('error', 'Kamera Tidak Dapat Dibuka', err.message);
          setStatusPill('Kamera belum aktif', 'paused');
        } finally {
          if (!disposed) toggleBtn.disabled = false;
        }
      };

      const photoInput = box.querySelector('#kiosk-photo-input');
      box.querySelector('#kiosk-photo-btn').onclick = () => photoInput.click();
      photoInput.onchange = async () => {
        const file = photoInput.files?.[0];
        photoInput.value = '';
        if (!file) return;
        try {
          if (!matcher) await loadDescriptorsAndModels();
          if (disposed) return;
          if (!matcher) throw new Error('Belum ada wajah terdaftar untuk dicocokkan.');
          const detected = await STA.face.detectDescriptorFromFile(file);
          const match = matcher.findBestMatch(detected.rawDescriptor);
          if (match.label === 'unknown') {
            if (box.querySelector('#kiosk-sound').checked) STA.face.playChime(false);
            showFlashOverlay({
              tone: 'error',
              actionLabel: 'Tidak Dikenali',
              name: 'Wajah Tidak Cocok',
              sublabel: 'Foto tidak cocok dengan peserta terdaftar',
              confidence: null,
              row: null,
              message: 'Pastikan wajah peserta sudah terdaftar di tab Pendaftaran Wajah.',
            });
            return;
          }
          const person = enrolledMap.get(match.label);
          const conf = STA.face.distanceToConfidence(match.distance);
          const minPct = getMinSimilarityPct();
          if (conf < minPct) {
            if (box.querySelector('#kiosk-sound').checked) STA.face.playChime(false);
            showFlashOverlay({
              tone: 'error',
              actionLabel: 'Kemiripan Kurang',
              name: person ? person.nama : 'Wajah Tidak Memenuhi Batas',
              sublabel: `Kemiripan ${conf}% (minimal ${minPct}%)`,
              confidence: conf,
              row: null,
              message: `Nilai kemiripan ${conf}% belum mencapai batas minimal ${minPct}%.`,
            });
            return;
          }
          await submitMatch(person, detected.descriptor, conf, { bypassCooldown: true });
        } catch (err) {
          toast(err.message, 'error');
        }
      };

      syncBtn.onclick = async () => {
        syncBtn.disabled = true;
        try {
          await loadDescriptorsAndModels();
          if (!disposed) toast(`Data wajah disinkronkan (${enrolledCount} peserta)`, 'success');
        } catch (err) {
          if (!disposed) toast(err.message || 'Gagal sinkronisasi wajah', 'error');
        } finally {
          if (!disposed) syncBtn.disabled = false;
        }
      };

      onFullscreenChange = () => {
        if (disposed) return;
        const isFs = document.fullscreenElement === stageCardEl;
        const label = isFs ? 'Keluar Layar Penuh' : 'Layar Penuh';
        fullscreenBtn.innerHTML = `${icon('fullscreen', 15)} ${label}`;
        fullscreenBtn.title = label;
      };
      document.addEventListener('fullscreenchange', onFullscreenChange);

      fullscreenBtn.onclick = () => {
        if (!document.fullscreenElement) {
          stageCardEl.requestFullscreen?.().catch(() => {});
        } else {
          document.exitFullscreen?.().catch(() => {});
        }
      };

      deviceInput.oninput = () => {
        localStorage.setItem(KEY_DEVICE, getDeviceName());
      };
      deviceInput.onchange = () => {
        const val = getDeviceName();
        deviceInput.value = val;
        localStorage.setItem(KEY_DEVICE, val);
      };

      thSlider.oninput = () => {
        const pct = getMinSimilarityPct();
        thLabel.textContent = `${pct}%`;
        localStorage.setItem(KEY_MIN_SIM, String(pct));
      };
      targetSel.onchange = () => loadDescriptorsAndModels().catch((err) => toast(err.message, 'error'));
      box.querySelector('#kiosk-refresh-today').onclick = loadTodayFeed;

      startClock();
      syncInterval = setInterval(() => {
        if (!disposed) loadDescriptorsAndModels({ silent: true }).catch(() => {});
      }, SYNC_INTERVAL_MS);

      await Promise.all([
        loadDescriptorsAndModels().catch((err) => {
          if (!disposed) {
            lastSyncEl.textContent = err.message;
            setStatusPill('Gagal memuat data wajah', 'warning');
          }
        }),
        loadTodayFeed(),
      ]);
    }

    // ==================================================================
    // TAB 2: PENDAFTARAN WAJAH (ENROLLMENT)
    // ==================================================================
    async function renderEnrollTab(box) {
      let typeFilter = '';
      let faceFilter = STA.faceInitialFilter || '';
      STA.faceInitialFilter = '';
      let searchQ = '';

      const res = await apiFetch('/face/admin/roster');
      const roster = res.data || [];
      const pendingCount = Number(res.pending ?? res.meta?.pending ?? roster.filter((x) => x.approval_status === 'pending').length);
      const enrolledCount = Number(res.enrolled ?? res.meta?.enrolled ?? roster.filter((x) => x.approval_status === 'approved').length);
      updatePendingTabBadge(pendingCount);

      box.innerHTML = `
        ${pendingCount > 0 ? `
          <div class="alert alert-warning face-pending-banner">
            <div>
              <strong>${pendingCount} foto wajah siswa menunggu persetujuan Admin Sekolah.</strong>
              <div class="hint">Siswa baru dapat melakukan absen di Mesin Wajah setelah foto pembandingnya disetujui.</div>
            </div>
            <button type="button" id="en-filter-pending" class="btn btn-primary btn-sm">Tampilkan Menunggu Persetujuan</button>
          </div>
        ` : ''}
        <div class="card">
          <div class="toolbar">
            <div>
              <h3 class="card-title">Daftar Wajah Peserta (${enrolledCount} / ${roster.length} aktif)</h3>
              <div class="hint">Tinjau &amp; setujui foto sampel siswa atau rekam langsung 1–3 sampel wajah lewat kamera / unggah foto.</div>
            </div>
            <div class="toolbar-filters">
              <select id="en-type">
                <option value="">Semua Peran</option>
                <option value="siswa">Siswa</option>
                <option value="guru">Guru</option>
                <option value="admin">Admin / Staf</option>
              </select>
              <select id="en-status">
                <option value="">Semua Status Wajah</option>
                <option value="pending">Menunggu Persetujuan</option>
                <option value="approved">Disetujui / Aktif</option>
                <option value="rejected">Ditolak</option>
                <option value="no">Belum Terdaftar</option>
              </select>
              <input id="en-search" type="text" class="input-search" placeholder="Cari nama, NIS/NIP, kelas..." />
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Nama</th><th>Peran &amp; Kelas</th><th>Foto &amp; Status Wajah</th><th>Absensi Hari Ini</th><th>Aksi</th></tr></thead>
              <tbody id="en-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      async function reviewPersonFace(person, action, note = '') {
        const resp = await apiFetch(`/face/admin/enroll/${person.person_type}/${person.person_id}/review`, {
          method: 'POST',
          body: { action, note },
        });
        toast(resp.message || (action === 'approve' ? 'Foto wajah disetujui' : 'Foto wajah ditolak'), action === 'approve' ? 'success' : 'info');
        await renderEnrollTab(box);
      }

      function openRejectModal(person) {
        const wrap = document.createElement('form');
        wrap.className = 'form-stack';
        wrap.innerHTML = `
          <div class="hint">Tolak foto wajah milik <strong>${esc(person.nama)}</strong>? Siswa akan diminta mengunggah/merekam ulang foto wajahnya.</div>
          <div class="form-group">
            <label for="reject-face-note">Alasan Penolakan (opsional)</label>
            <input id="reject-face-note" name="note" type="text" maxlength="200" placeholder="Contoh: Foto kurang jelas / wajah tertutup" />
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="rf-cancel">Batal</button>
            <button type="submit" class="btn btn-danger">Tolak Foto</button>
          </div>
        `;
        wrap.querySelector('#rf-cancel').onclick = closeModal;
        wrap.onsubmit = async (e) => {
          e.preventDefault();
          const note = wrap.querySelector('#reject-face-note').value.trim();
          try {
            await reviewPersonFace(person, 'reject', note);
            closeModal();
          } catch (err) {
            toast(err.message, 'error');
          }
        };
        openModal(`Tolak Foto Wajah — ${person.nama}`, wrap);
      }

      function drawRows() {
        const q = searchQ.trim().toLowerCase();
        const filtered = roster.filter((r) => {
          if (typeFilter && r.person_type !== typeFilter) return false;
          if (faceFilter === 'pending' && r.approval_status !== 'pending') return false;
          if (faceFilter === 'approved' && r.approval_status !== 'approved') return false;
          if (faceFilter === 'rejected' && r.approval_status !== 'rejected') return false;
          if (faceFilter === 'no' && r.has_face) return false;
          if (!q) return true;
          return [r.nama, r.kode, r.sublabel].some((v) => String(v || '').toLowerCase().includes(q));
        });

        const tbody = box.querySelector('#en-tbody');
        tbody.innerHTML = filtered.length ? filtered.map((r) => `
          <tr>
            <td><strong>${esc(r.nama)}</strong><div class="hint text-mono">${esc(r.kode || '-')}</div></td>
            <td>${personTypeBadge(r.person_type)}<span class="ml-xs">${esc(r.sublabel || '')}</span></td>
            <td>
              <div class="face-status-cell">
                ${r.preview_data ? `
                  <button type="button" class="face-sample-thumb-btn" data-en-preview="${esc(r.person_type)}:${esc(r.person_id)}" title="Lihat foto sampel wajah">
                    <img class="face-sample-thumb" src="${esc(r.preview_data)}" alt="Foto ${esc(r.nama)}" />
                  </button>
                ` : ''}
                <div>
                  ${faceStatusBadgeHtml(r.approval_status, r.sample_count)}
                  ${r.approval_status === 'rejected' && r.reject_note ? `<div class="hint mt-xs">${esc(r.reject_note)}</div>` : ''}
                </div>
              </div>
            </td>
            <td>${r.jam_masuk ? `<span class="text-mono">${esc(formatTime(r.jam_masuk))}${r.jam_pulang ? ` – ${esc(formatTime(r.jam_pulang))}` : ''}</span>` : '<span class="hint">Belum absen</span>'}</td>
            <td>
              <div class="row-actions">
                ${r.approval_status === 'pending' ? `
                  <button class="btn btn-primary btn-sm" data-en-approve="${esc(r.person_type)}:${esc(r.person_id)}">Setujui</button>
                  <button class="btn btn-danger-soft btn-sm" data-en-reject="${esc(r.person_type)}:${esc(r.person_id)}">Tolak</button>
                ` : ''}
                <button class="btn ${r.approval_status === 'pending' ? 'btn-outline' : 'btn-primary'} btn-sm" data-en-cam="${esc(r.person_type)}:${esc(r.person_id)}">${r.has_face ? 'Perbarui (Kamera)' : 'Rekam (Kamera)'}</button>
                <button class="btn btn-outline btn-sm" data-en-upload="${esc(r.person_type)}:${esc(r.person_id)}">Unggah Foto</button>
                ${r.has_face ? `<button class="btn btn-danger-soft btn-sm" data-en-del="${esc(r.person_type)}:${esc(r.person_id)}">Hapus</button>` : ''}
              </div>
            </td>
          </tr>
        `).join('') : '<tr><td colspan="5" class="empty-state">Tidak ada peserta yang cocok.</td></tr>';

        tbody.querySelectorAll('[data-en-preview]').forEach((b) => {
          b.onclick = () => {
            const [t, id] = b.dataset.enPreview.split(':');
            const person = roster.find((x) => x.person_type === t && x.person_id === id);
            if (!person) return;
            openFacePhotoModal({
              nama: person.nama,
              sublabel: formatSublabel(person.person_type, person.sublabel),
              kode: person.kode,
              previewData: person.preview_data,
              approvalStatus: person.approval_status,
              sampleCount: person.sample_count,
              rejectNote: person.reject_note,
              canReview: true,
              onReview: (action, note) => reviewPersonFace(person, action, note),
            });
          };
        });

        tbody.querySelectorAll('[data-en-approve]').forEach((b) => {
          b.onclick = async () => {
            const [t, id] = b.dataset.enApprove.split(':');
            const person = roster.find((x) => x.person_type === t && x.person_id === id);
            if (!person) return;
            b.disabled = true;
            try {
              await reviewPersonFace(person, 'approve', '');
            } catch (err) {
              toast(err.message, 'error');
              b.disabled = false;
            }
          };
        });

        tbody.querySelectorAll('[data-en-reject]').forEach((b) => {
          b.onclick = () => {
            const [t, id] = b.dataset.enReject.split(':');
            const person = roster.find((x) => x.person_type === t && x.person_id === id);
            if (person) openRejectModal(person);
          };
        });

        tbody.querySelectorAll('[data-en-cam]').forEach((b) => {
          b.onclick = () => {
            const [t, id] = b.dataset.enCam.split(':');
            const person = roster.find((x) => x.person_type === t && x.person_id === id);
            if (person) openEnrollModal(person);
          };
        });

        tbody.querySelectorAll('[data-en-upload]').forEach((b) => {
          b.onclick = () => {
            const [t, id] = b.dataset.enUpload.split(':');
            const person = roster.find((x) => x.person_type === t && x.person_id === id);
            if (!person) return;
            const inp = document.createElement('input');
            inp.type = 'file';
            inp.accept = 'image/*';
            inp.multiple = true;
            inp.onchange = async () => {
              const files = Array.from(inp.files || []).slice(0, 5);
              if (!files.length) return;
              try {
                toast('Mendeteksi wajah dari foto...', 'info');
                const vectors = [];
                let previewData = null;
                for (const f of files) {
                  const detRes = await STA.face.detectDescriptorFromFile(f);
                  vectors.push(detRes.descriptor);
                  if (!previewData) {
                    previewData = await captureFilePreviewDataUrl(f, detRes.box);
                  }
                }
                const saved = await apiFetch('/face/admin/enroll', {
                  method: 'POST',
                  body: {
                    person_type: person.person_type,
                    person_id: person.person_id,
                    descriptors: vectors,
                    preview_data: previewData,
                  },
                });
                toast(saved.message || 'Wajah berhasil didaftarkan', 'success');
                renderEnrollTab(box);
              } catch (err) {
                toast(err.message, 'error');
              }
            };
            inp.click();
          };
        });

        tbody.querySelectorAll('[data-en-del]').forEach((b) => {
          b.onclick = async () => {
            const [t, id] = b.dataset.enDel.split(':');
            const person = roster.find((x) => x.person_type === t && x.person_id === id);
            if (!person || !window.confirm(`Hapus data wajah milik ${person.nama}?`)) return;
            try {
              await apiFetch(`/face/admin/enroll/${t}/${id}`, { method: 'DELETE' });
              toast('Data wajah dihapus', 'success');
              renderEnrollTab(box);
            } catch (err) {
              toast(err.message, 'error');
            }
          };
        });
      }

      box.querySelector('#en-filter-pending')?.addEventListener('click', () => {
        faceFilter = 'pending';
        const sel = box.querySelector('#en-status');
        if (sel) sel.value = 'pending';
        drawRows();
      });

      function openEnrollModal(person) {
        const GUIDE_IDLE_HINT = 'Posisikan wajah lurus di dalam bingkai';
        const samples = [];
        let capturedPreview = null;
        let guidePulseTimer = null;
        const wrap = document.createElement('div');
        wrap.className = 'form-stack';
        wrap.innerHTML = `
          <div class="hint">Ambil <strong>1 hingga 3 sampel wajah</strong> (hadap depan, sedikit ke kiri/kanan) untuk akurasi optimal.</div>
          <div class="face-video-wrap face-video-compact">
            <video id="en-modal-vid" autoplay muted playsinline></video>
            ${faceGuideHtml('en-modal-face-guide', GUIDE_IDLE_HINT)}
            <canvas id="en-modal-cvs"></canvas>
          </div>
          <div id="en-modal-status" class="hint">Menyalakan kamera...</div>
          <div class="flex-row flex-wrap gap-sm">
            <button type="button" id="en-capture" class="btn btn-primary" disabled>Ambil Sampel Wajah (0/3)</button>
            <button type="button" id="en-save" class="btn btn-outline" disabled>Simpan Data Wajah</button>
          </div>
        `;

        const vid = wrap.querySelector('#en-modal-vid');
        const cvs = wrap.querySelector('#en-modal-cvs');
        const guideEl = wrap.querySelector('#en-modal-face-guide');
        const stEl = wrap.querySelector('#en-modal-status');
        const capBtn = wrap.querySelector('#en-capture');
        const saveBtn = wrap.querySelector('#en-save');

        openModal(`Rekam Wajah — ${person.nama}`, wrap);

        const obs = new MutationObserver(() => {
          if (document.getElementById('modal-root').classList.contains('hidden')) {
            if (guidePulseTimer) {
              clearTimeout(guidePulseTimer);
              guidePulseTimer = null;
            }
            STA.face.stopCamera(vid);
            obs.disconnect();
          }
        });
        obs.observe(document.getElementById('modal-root'), { attributes: true, attributeFilter: ['class'] });

        Promise.all([
          STA.face.ensureLoaded((m) => { stEl.textContent = m; }),
          STA.face.startCamera(vid).then(() => {
            guideEl.classList.remove('hidden');
          }),
        ]).then(() => {
          stEl.textContent = 'Kamera siap. Posisikan wajah di tengah frame lalu klik Ambil Sampel.';
          capBtn.disabled = false;
        }).catch((err) => {
          stEl.textContent = err.message;
        });

        capBtn.onclick = async () => {
          if (samples.length >= 3) return;
          capBtn.disabled = true;
          try {
            const det = await STA.face.detectSingleDescriptor(vid, 416);
            if (!det) {
              toast('Wajah tidak terlihat jelas. Coba dekatkan & pastikan cukup cahaya.', 'error');
              return;
            }
            const fit = evaluateFaceFrameFit(vid, det);
            if (!fit.ok) {
              STA.face.drawDetectionBox(cvs, vid, det, { label: fit.boxLabel, color: '#D97706' });
              setFaceGuideState(guideEl, 'align', fit.hint);
              toast(fit.hint, 'error');
              return;
            }
            STA.face.drawDetectionBox(cvs, vid, det, { label: `Sampel ${samples.length + 1} OK`, color: '#16a34a' });
            samples.push(det.descriptor);
            if (!capturedPreview) {
              capturedPreview = captureVideoPreviewDataUrl(vid, det.box);
            }
            STA.face.playChime(true);
            if (guidePulseTimer) clearTimeout(guidePulseTimer);
            setFaceGuideState(guideEl, 'matched', `Sampel ${samples.length}/3 terekam`);
            guidePulseTimer = setTimeout(() => {
              setFaceGuideState(guideEl, '', GUIDE_IDLE_HINT);
              guidePulseTimer = null;
            }, 1200);
            capBtn.textContent = `Ambil Sampel Wajah (${samples.length}/3)`;
            saveBtn.disabled = false;
            stEl.textContent = `${samples.length} sampel terekam. ${samples.length < 3 ? 'Bisa ambil lagi atau langsung Simpan.' : 'Maksimal 3 sampel tercapai, silakan Simpan.'}`;
          } finally {
            capBtn.disabled = samples.length >= 3;
          }
        };

        saveBtn.onclick = async () => {
          if (!samples.length) return;
          saveBtn.disabled = true;
          try {
            const saved = await apiFetch('/face/admin/enroll', {
              method: 'POST',
              body: {
                person_type: person.person_type,
                person_id: person.person_id,
                descriptors: samples,
                preview_data: capturedPreview,
              },
            });
            if (guidePulseTimer) {
              clearTimeout(guidePulseTimer);
              guidePulseTimer = null;
            }
            STA.face.stopCamera(vid);
            closeModal();
            toast(saved.message || 'Wajah berhasil disimpan', 'success');
            renderEnrollTab(box);
          } catch (err) {
            toast(err.message, 'error');
            saveBtn.disabled = false;
          }
        };
      }

      box.querySelector('#en-type').onchange = (e) => { typeFilter = e.target.value; drawRows(); };
      const statusSel = box.querySelector('#en-status');
      if (statusSel && faceFilter) statusSel.value = faceFilter;
      statusSel.onchange = (e) => { faceFilter = e.target.value; drawRows(); };
      box.querySelector('#en-search').oninput = (e) => { searchQ = e.target.value; drawRows(); };
      drawRows();
    }

    // ==================================================================
    // TAB 3: LOG KEHADIRAN HARI INI
    // ==================================================================
    async function renderLogsTab(box) {
      const today = todayIso();
      box.innerHTML = `
        <div class="card">
          <div class="toolbar">
            <div>
              <h3 class="card-title">Log Kehadiran Harian</h3>
              <div class="hint" id="fl-summary">Memuat...</div>
            </div>
            <div class="toolbar-filters form-group-end">
              <input id="fl-date" type="date" value="${today}" />
              <button id="fl-refresh" class="btn btn-outline btn-sm">Segarkan</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Nama</th><th>Peran &amp; Kelas</th><th>Masuk</th><th>Pulang</th><th>Status</th><th>Perangkat</th></tr></thead>
              <tbody id="fl-tbody"><tr><td colspan="6" class="empty-state">Memuat...</td></tr></tbody>
            </table>
          </div>
        </div>
      `;

      async function load() {
        const tgl = box.querySelector('#fl-date').value || today;
        const res = await apiFetch(`/face/admin/today?tanggal=${encodeURIComponent(tgl)}`);
        const d = res.data || {};
        const r = d.ringkasan || {};
        box.querySelector('#fl-summary').textContent =
          `Tanggal ${d.tanggal} • Siswa hadir: ${r.siswa_hadir ?? 0} • Guru hadir: ${r.guru_hadir ?? 0} • Staf: ${r.admin_hadir ?? 0}`;
        const logs = d.logs || [];
        box.querySelector('#fl-tbody').innerHTML = logs.length ? logs.map((x) => `
          <tr>
            <td><strong>${esc(x.nama)}</strong><div class="hint text-mono">${esc(x.kode || '-')}</div></td>
            <td>${personTypeBadge(x.person_type)}<span class="ml-xs">${esc(x.sublabel || '')}</span></td>
            <td><strong class="text-mono">${esc(formatTime(x.jam_masuk))}</strong></td>
            <td><span class="text-mono">${esc(formatTime(x.jam_pulang))}</span></td>
            <td>${x.is_terlambat ? '<span class="badge badge-yellow">Terlambat</span>' : `<span class="badge badge-green">${esc(x.status || 'hadir')}</span>`}</td>
            <td><span class="hint">${esc(x.device || '-')}</span></td>
          </tr>
        `).join('') : '<tr><td colspan="6" class="empty-state">Belum ada log kehadiran pada tanggal ini.</td></tr>';
      }

      box.querySelector('#fl-date').onchange = load;
      box.querySelector('#fl-refresh').onclick = load;
      await load();
    }

    const initialTab = STA.faceInitialTab || activeTab;
    STA.faceInitialTab = '';
    setTab(initialTab);
  }

  // ====================================================================
  // SELF-SERVICE: FOTO WAJAH PEMBANDING SISWA / GURU / STAF DI PORTAL
  // ====================================================================
  async function renderSelfFaceAbsensi(root) {
    const SELF_GUIDE_IDLE_HINT = 'Posisikan wajah lurus di dalam bingkai';
    let running = false;
    let timerId = null;
    let reEnrollMode = false;
    let enrollSamples = [];
    let enrollPreviewData = null;

    function stopCam() {
      running = false;
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      const vid = root.querySelector('#self-video');
      const cvs = root.querySelector('#self-overlay');
      const guide = root.querySelector('#self-face-guide');
      STA.face.stopCamera(vid);
      STA.face.clearCanvas(cvs);
      if (guide) {
        guide.classList.add('hidden');
        setFaceGuideState(guide, '', SELF_GUIDE_IDLE_HINT);
      }
    }

    STA.activeCleanup = stopCam;

    async function loadAndRender() {
      stopCam();
      const res = await apiFetch('/face/self/status');
      const d = res.data || {};
      const person = d.person || {};
      const sekolah = d.sekolah || {};
      const today = d.today || null;
      const enrolled = Boolean(d.enrolled);
      const approvalStatus = d.approval_status || (enrolled ? 'approved' : null);
      const isPending = enrolled && approvalStatus === 'pending';
      const isRejected = enrolled && approvalStatus === 'rejected';
      const isApproved = enrolled && approvalStatus === 'approved';
      const previewData = d.preview_data || '';
      const rejectNote = d.reject_note || '';
      const showEnroll = !enrolled || reEnrollMode;

      const checkedIn = Boolean(today && today.jam_masuk);
      const checkedOut = Boolean(today && today.jam_pulang);
      const canViewHistory = ['siswa', 'guru'].includes(STA.state.user?.role);

      let statusCardValue = 'Belum Terdaftar';
      let statusCardHint = 'Rekam foto wajah terlebih dahulu';
      let statusValueClass = '';
      if (isPending) {
        statusCardValue = 'Menunggu Persetujuan';
        statusCardHint = 'Menunggu persetujuan Wali Kelas atau Admin Sekolah';
        statusValueClass = ' text-warning';
      } else if (isRejected) {
        statusCardValue = 'Ditolak';
        statusCardHint = 'Rekam ulang foto wajah yang jelas';
        statusValueClass = ' text-danger';
      } else if (isApproved) {
        statusCardValue = `Disetujui (${esc(d.sample_count)} sampel)`;
        statusCardHint = 'Siap dikenali mesin absensi';
        statusValueClass = ' text-success';
      }

      const enrolledToneClass = isPending ? ' is-pending' : (isRejected ? ' is-rejected' : '');
      const enrolledTitle = isPending
        ? 'Foto Wajah Menunggu Persetujuan'
        : (isRejected ? 'Foto Wajah Ditolak' : 'Foto Wajah Disetujui & Aktif');
      const enrolledDesc = isPending
        ? 'Foto wajah pembanding Anda telah dikirim. Anda baru dapat melakukan absensi di <strong>Mesin Absen Wajah Sekolah</strong> setelah disetujui oleh <strong>Wali Kelas</strong> atau <strong>Admin Sekolah</strong>.'
        : (isRejected
            ? `Pengajuan foto wajah Anda ditolak.${rejectNote ? ` Catatan: <strong>${esc(rejectNote)}</strong>` : ''} Silakan rekam atau unggah ulang foto wajah yang jelas.`
            : 'Data wajah pembanding Anda telah disetujui dan siap dikenali secara otomatis oleh <strong>Mesin Absen Wajah Sekolah</strong>.');

      const showWaliBanner = STA.state.user?.role === 'guru' && STA.state.isWaliKelas && STA.state.waliPendingCount > 0;

      root.innerHTML = `
        ${showWaliBanner ? `
          <div class="alert alert-warning face-pending-banner">
            <div>
              <strong>Notifikasi Wali Kelas (${esc(STA.state.waliKelasLabel || 'Kelas Perwalian')}): ${STA.state.waliPendingCount} siswa menunggu persetujuan foto wajah.</strong>
              <div class="hint">Tinjau foto sampel siswa kelas perwalian Anda lalu klik Setujui agar siswa dapat absen.</div>
            </div>
            <button type="button" id="self-go-wali-approval" class="btn btn-primary btn-sm">Tinjau &amp; Setujui Foto</button>
          </div>
        ` : ''}
        <div class="stats-grid">
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Peserta</div>${icon('user', 20)}</div>
            <div class="stat-value-md">${esc(person.nama || STA.state.user?.nama || '-')}</div>
            <div class="hint">${esc(person.sublabel || '-')}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Jadwal Sekolah</div>${icon('clock', 20)}</div>
            <div class="stat-value-md">${esc(formatTime(sekolah.jam_masuk || '07:00'))} – ${esc(formatTime(sekolah.jam_pulang || '13:30'))}</div>
            <div class="hint">${esc(sekolah.nama || '-')}</div>
          </div>
          <div class="stat-card ${checkedIn ? 'accent' : ''}">
            <div class="kpi-head"><div class="stat-label">Status Kehadiran Hari Ini</div>${icon(checkedIn ? 'check' : 'calendar', 20)}</div>
            <div class="stat-value-md">
              ${checkedIn ? `Masuk ${esc(formatTime(today.jam_masuk))}${checkedOut ? ` – Pulang ${esc(formatTime(today.jam_pulang))}` : ''}` : 'Belum Tercatat'}
            </div>
            <div class="hint">${checkedIn ? (today.is_terlambat ? '<span class="text-danger">Terlambat</span>' : '<span class="text-success">Tepat Waktu</span>') : 'Scan wajah di mesin absensi sekolah'}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Status Foto Pembanding</div>${icon('scan', 20)}</div>
            <div class="stat-value-md${statusValueClass}">${statusCardValue}</div>
            <div class="hint">${statusCardHint}</div>
          </div>
        </div>

        ${showEnroll && !STA.face.isSecureCameraContext() ? `
          <div class="alert alert-info alert-block">
            <strong>Catatan Browser:</strong> Kamera live otomatis membutuhkan <strong>HTTPS</strong> atau <strong>localhost</strong>.
            Pada koneksi HTTP saat ini, Anda tetap dapat memakai tombol <strong>Unggah / Ambil Foto</strong> di bawah.
          </div>
        ` : ''}

        <div class="face-kiosk-grid">
          <div class="card">
            ${!showEnroll ? `
              <div class="toolbar mb-md">
                <div>
                  <h3 class="card-title">Foto Wajah Pembanding</h3>
                  <div class="hint">Foto sampel pembanding Anda yang digunakan oleh Mesin Absen Wajah sekolah.</div>
                </div>
              </div>

              <div class="self-enrolled-box${enrolledToneClass}">
                ${previewData ? `
                  <button type="button" id="self-view-photo" class="self-face-photo-btn" title="Klik untuk memperbesar foto sampel">
                    <img class="self-face-photo-img" src="${esc(previewData)}" alt="Foto pembanding ${esc(person.nama || '')}" />
                    <span class="self-face-photo-caption">Lihat Foto</span>
                  </button>
                ` : `
                  <div class="self-enrolled-icon">${icon(isPending ? 'clock' : (isRejected ? 'x' : 'check'), 24)}</div>
                `}
                <div class="self-enrolled-content">
                  <h4 class="self-enrolled-title">${enrolledTitle}</h4>
                  <p class="self-enrolled-desc">${enrolledDesc}</p>
                  <div class="self-enrolled-meta">
                    ${faceStatusBadgeHtml(approvalStatus, d.sample_count)}
                    ${d.enrolled_at ? `<span class="hint">Diperbarui ${esc(formatDate(d.enrolled_at))}</span>` : ''}
                  </div>
                  ${!previewData ? '<div class="hint mt-xs">Pratinjau foto belum tersimpan pada data lama. Klik Perbarui Foto Wajah agar foto tampil di sini.</div>' : ''}
                  <div class="flex-row flex-wrap gap-sm mt-md">
                    <button id="self-open-reenroll" type="button" class="btn btn-primary">${icon('camera', 16)} ${isRejected ? 'Rekam / Unggah Ulang Foto' : 'Perbarui / Rekam Ulang Foto Wajah'}</button>
                    ${canViewHistory ? `<button id="self-go-history" type="button" class="btn btn-outline">${icon('history', 16)} Lihat Riwayat Absensi</button>` : ''}
                  </div>
                </div>
              </div>
            ` : `
              <div class="toolbar">
                <div>
                  <h3 class="card-title">${reEnrollMode ? 'Perbarui Foto Wajah Pembanding' : 'Pendaftaran Foto Wajah Pembanding'}</h3>
                  <div class="hint" id="self-status-text">Ambil 1–3 sampel foto wajah Anda${STA.state.user?.role === 'siswa' ? ' (perlu persetujuan Admin Sekolah sebelum bisa absen)' : ''}.</div>
                </div>
                <div class="toolbar-actions">
                  <button id="self-toggle-cam" type="button" class="btn btn-primary">${icon('camera', 16)} Mulai Kamera</button>
                  ${reEnrollMode ? '<button id="self-cancel-reenroll" type="button" class="btn btn-outline btn-sm">Batal</button>' : ''}
                </div>
              </div>

              <div class="face-video-wrap">
                <video id="self-video" autoplay muted playsinline></video>
                ${faceGuideHtml('self-face-guide', SELF_GUIDE_IDLE_HINT)}
                <canvas id="self-overlay"></canvas>
                <div class="face-video-placeholder" id="self-placeholder">
                  ${icon('scan', 40)}
                  <div>Klik <strong>Mulai Kamera</strong> untuk mengambil sampel wajah, atau gunakan <strong>Unggah / Ambil Foto</strong> di bawah.</div>
                </div>
              </div>

              <div id="self-banner" class="face-result-banner hidden"></div>
              <div id="self-captured-preview" class="self-captured-strip hidden"></div>

              <div class="flex-row flex-wrap gap-sm mt-md">
                <button id="self-capture-sample" type="button" class="btn btn-primary" disabled>Ambil Sampel Wajah (0/3)</button>
                <button id="self-save-enroll" type="button" class="btn btn-outline" disabled>Simpan Foto Pembanding</button>
                <button id="self-upload-enroll-btn" type="button" class="btn btn-outline">${icon('upload', 16)} Unggah / Ambil Foto</button>
                <input id="self-upload-enroll-input" type="file" accept="image/*" capture="user" multiple class="hidden" />
              </div>
            `}
          </div>

          <div class="card">
            ${showEnroll && previewData ? `
              <div class="mb-md">
                <h3 class="card-title mb-xs">Foto Pembanding Saat Ini</h3>
                <div class="self-current-photo-row">
                  <button type="button" id="self-view-current-photo" class="self-face-photo-btn self-face-photo-sm" title="Klik untuk memperbesar">
                    <img class="self-face-photo-img" src="${esc(previewData)}" alt="Foto pembanding saat ini" />
                  </button>
                  <div>
                    ${faceStatusBadgeHtml(approvalStatus, d.sample_count)}
                    <div class="hint mt-xs">Mengirim foto baru akan menggantikan foto pembanding ini${STA.state.user?.role === 'siswa' ? ' dan menunggu persetujuan Admin Sekolah kembali' : ''}.</div>
                  </div>
                </div>
              </div>
            ` : ''}
            <h3 class="card-title mb-sm">Panduan Singkat</h3>
            <ol class="guide-list">
              <li>Portal ini digunakan untuk mendaftarkan, melihat, atau memperbarui <strong>Foto Wajah Pembanding</strong> Anda.</li>
              <li>Pastikan wajah terlihat jelas tanpa masker atau kacamata gelap dan pencahayaan cukup saat mengambil <strong>1–3 sampel foto</strong> lalu klik <strong>Simpan Foto Pembanding</strong>.</li>
              <li>${STA.state.user?.role === 'siswa'
                ? 'Khusus siswa, foto wajah pembanding <strong>harus disetujui oleh Wali Kelas atau Admin Sekolah</strong> terlebih dahulu sebelum Anda dapat absen di <strong>Mesin Absen Wajah Sekolah</strong>.'
                : 'Setelah foto wajah terdaftar, lakukan <strong>absensi Masuk &amp; Pulang harian</strong> secara langsung di <strong>Mesin Absen Wajah Sekolah</strong>.'}</li>
            </ol>
          </div>
        </div>
      `;

      root.querySelector('#self-go-wali-approval')?.addEventListener('click', () => {
        STA.navigate('face-wali-approval');
      });

      const bindPhotoModal = (btnId) => {
        root.querySelector(btnId)?.addEventListener('click', () => {
          openFacePhotoModal({
            nama: person.nama || STA.state.user?.nama || '-',
            sublabel: person.sublabel || '',
            kode: person.kode || '',
            previewData,
            approvalStatus,
            sampleCount: d.sample_count,
            rejectNote,
          });
        });
      };

      if (!showEnroll) {
        bindPhotoModal('#self-view-photo');
        root.querySelector('#self-open-reenroll')?.addEventListener('click', () => {
          reEnrollMode = true;
          enrollSamples = [];
          enrollPreviewData = null;
          loadAndRender();
        });
        root.querySelector('#self-go-history')?.addEventListener('click', () => {
          STA.navigate('face-history');
        });
        return;
      }

      bindPhotoModal('#self-view-current-photo');

      const vid = root.querySelector('#self-video');
      const cvs = root.querySelector('#self-overlay');
      const guideEl = root.querySelector('#self-face-guide');
      const placeholder = root.querySelector('#self-placeholder');
      const statusText = root.querySelector('#self-status-text');
      const banner = root.querySelector('#self-banner');
      const toggleCamBtn = root.querySelector('#self-toggle-cam');
      const capBtn = root.querySelector('#self-capture-sample');
      const saveBtn = root.querySelector('#self-save-enroll');
      const upBtn = root.querySelector('#self-upload-enroll-btn');
      const upInp = root.querySelector('#self-upload-enroll-input');

      function showSelfBanner(type, title, detail) {
        banner.className = `face-result-banner ${type}`;
        banner.innerHTML = `<strong>${esc(title)}</strong><div>${esc(detail)}</div>`;
        banner.classList.remove('hidden');
      }

      async function selfLoop() {
        if (!running) return;
        try {
          if (vid.readyState >= 2) {
            const det = await STA.face.detectSingleDescriptor(vid, 320);
            if (!running) return;
            if (!det) {
              STA.face.clearCanvas(cvs);
              setFaceGuideState(guideEl, '', SELF_GUIDE_IDLE_HINT);
            } else {
              const fit = evaluateFaceFrameFit(vid, det);
              if (!fit.ok) {
                STA.face.drawDetectionBox(cvs, vid, det, { label: fit.boxLabel, color: '#D97706' });
                setFaceGuideState(guideEl, 'align', fit.hint);
              } else {
                STA.face.drawDetectionBox(cvs, vid, det, { label: 'Wajah Pas di Bingkai', color: '#16A34A' });
                setFaceGuideState(guideEl, 'matched', 'Wajah pas — klik Ambil Sampel Wajah');
              }
            }
          }
        } catch {
          // Lanjutkan loop
        }
        if (running) timerId = setTimeout(selfLoop, 360);
      }

      toggleCamBtn.onclick = async () => {
        if (running) {
          stopCam();
          placeholder.classList.remove('hidden');
          toggleCamBtn.innerHTML = `${icon('camera', 16)} Mulai Kamera`;
          toggleCamBtn.className = 'btn btn-primary';
          capBtn.disabled = true;
          return;
        }
        try {
          toggleCamBtn.disabled = true;
          await STA.face.ensureLoaded((m) => { statusText.textContent = m; });
          await STA.face.startCamera(vid);
          placeholder.classList.add('hidden');
          setFaceGuideState(guideEl, '', SELF_GUIDE_IDLE_HINT);
          guideEl.classList.remove('hidden');
          running = true;
          toggleCamBtn.innerHTML = `${icon('x', 16)} Hentikan Kamera`;
          toggleCamBtn.className = 'btn btn-danger';
          statusText.textContent = 'Kamera aktif. Klik Ambil Sampel Wajah (1–3 kali) lalu Simpan Foto Pembanding.';
          capBtn.disabled = enrollSamples.length >= 3;
          selfLoop();
        } catch (err) {
          toast(err.message, 'error');
          showSelfBanner('error', 'Kamera Tidak Dapat Dibuka', err.message);
        } finally {
          toggleCamBtn.disabled = false;
        }
      };

      root.querySelector('#self-cancel-reenroll')?.addEventListener('click', () => {
        reEnrollMode = false;
        enrollSamples = [];
        enrollPreviewData = null;
        loadAndRender();
      });

      const capturedStrip = root.querySelector('#self-captured-preview');

      capBtn.onclick = async () => {
        if (enrollSamples.length >= 3) return;
        capBtn.disabled = true;
        try {
          const det = await STA.face.detectSingleDescriptor(vid, 416);
          if (!det) {
            toast('Wajah belum terdeteksi jelas di kamera.', 'error');
            return;
          }
          const fit = evaluateFaceFrameFit(vid, det);
          if (!fit.ok) {
            setFaceGuideState(guideEl, 'align', fit.hint);
            toast(fit.hint, 'error');
            return;
          }
          enrollSamples.push(det.descriptor);
          const thumb = captureVideoPreviewDataUrl(vid, det.box);
          if (thumb) {
            if (!enrollPreviewData) enrollPreviewData = thumb;
            if (capturedStrip) {
              capturedStrip.classList.remove('hidden');
              const imgEl = document.createElement('img');
              imgEl.className = 'face-sample-thumb';
              imgEl.src = thumb;
              imgEl.alt = `Sampel ${enrollSamples.length}`;
              capturedStrip.appendChild(imgEl);
            }
          }
          STA.face.playChime(true);
          capBtn.textContent = `Ambil Sampel Wajah (${enrollSamples.length}/3)`;
          saveBtn.disabled = false;
          showSelfBanner('info', `Sampel ${enrollSamples.length} Tersimpan`, 'Klik Simpan Foto Pembanding atau ambil hingga 3 sampel.');
        } finally {
          capBtn.disabled = enrollSamples.length >= 3;
        }
      };

      saveBtn.onclick = async () => {
        if (!enrollSamples.length) return;
        saveBtn.disabled = true;
        try {
          const saved = await apiFetch('/face/self/enroll', {
            method: 'POST',
            body: { descriptors: enrollSamples, preview_data: enrollPreviewData },
          });
          toast(saved.message || 'Foto wajah pembanding berhasil disimpan', 'success');
          reEnrollMode = false;
          enrollSamples = [];
          enrollPreviewData = null;
          await loadAndRender();
        } catch (err) {
          toast(err.message, 'error');
          saveBtn.disabled = false;
        }
      };

      upBtn.onclick = () => upInp.click();
      upInp.onchange = async () => {
        const files = Array.from(upInp.files || []).slice(0, 3);
        upInp.value = '';
        if (!files.length) return;
        try {
          statusText.textContent = 'Memproses foto wajah...';
          const vectors = [];
          let uploadedPreview = null;
          for (const f of files) {
            const resDet = await STA.face.detectDescriptorFromFile(f);
            vectors.push(resDet.descriptor);
            if (!uploadedPreview) {
              uploadedPreview = await captureFilePreviewDataUrl(f, resDet.box);
            }
          }
          const saved = await apiFetch('/face/self/enroll', {
            method: 'POST',
            body: { descriptors: vectors, preview_data: uploadedPreview },
          });
          STA.face.playChime(true);
          toast(saved.message || 'Foto wajah pembanding berhasil disimpan', 'success');
          reEnrollMode = false;
          enrollSamples = [];
          enrollPreviewData = null;
          await loadAndRender();
        } catch (err) {
          toast(err.message, 'error');
          showSelfBanner('error', 'Gagal Memproses Foto', err.message);
        }
      };
    }

    await loadAndRender();
  }

  // ====================================================================
  // SELF-SERVICE: RIWAYAT ABSENSI SISWA / GURU
  // ====================================================================
  async function renderSelfAbsensiHistory(root) {
    const role = STA.state.user?.role;
    const endpoint = role === 'siswa'
      ? '/student/absensi'
      : (role === 'guru' ? '/teacher/absensi' : '/admin/absensi');
    const res = await apiFetch(endpoint);
    const d = res.data || {};
    const r = d.rekap || {};
    const list = d.absensi || [];

    root.innerHTML = `
      <div class="stats-grid">
        <div class="stat-card accent">
          <div class="kpi-head"><div class="stat-label">Hadir</div>${icon('check', 20)}</div>
          <div class="stat-value">${esc(r.hadir ?? 0)}</div>
        </div>
        <div class="stat-card">
          <div class="kpi-head"><div class="stat-label">Izin</div>${icon('calendar', 20)}</div>
          <div class="stat-value">${esc(r.izin ?? 0)}</div>
        </div>
        <div class="stat-card">
          <div class="kpi-head"><div class="stat-label">Sakit</div>${icon('heart', 20)}</div>
          <div class="stat-value">${esc(r.sakit ?? 0)}</div>
        </div>
        <div class="stat-card">
          <div class="kpi-head"><div class="stat-label">Alpha</div>${icon('history', 20)}</div>
          <div class="stat-value">${esc(r.alpha ?? 0)}</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Riwayat Kehadiran (${list.length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Tanggal</th><th>Status</th><th>Jam Masuk</th><th>Jam Pulang</th><th>Keterangan</th></tr></thead>
            <tbody>
              ${list.length ? list.map((x) => `
                <tr>
                  <td><strong class="text-mono">${esc(formatDate(x.tanggal))}</strong></td>
                  <td>
                    <span class="badge ${x.status === 'hadir' || x.status === 'terlambat' ? (x.is_terlambat ? 'badge-yellow' : 'badge-green') : 'badge-gray'}">
                      ${esc(x.is_terlambat ? 'Hadir (Terlambat)' : (x.status || '-'))}
                    </span>
                  </td>
                  <td><span class="text-mono">${esc(formatTime(x.jam_masuk))}</span></td>
                  <td><span class="text-mono">${esc(formatTime(x.jam_pulang || x.jam_keluar))}</span></td>
                  <td><span class="hint">${esc(x.keterangan || '-')}</span></td>
                </tr>
              `).join('') : '<tr><td colspan="5" class="empty-state">Belum ada riwayat absensi.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ====================================================================
  // WALI KELAS: PERSETUJUAN FOTO WAJAH SISWA KELAS PERWALIAN
  // ====================================================================
  async function renderWaliKelasFaceApproval(root) {
    let statusFilter = '';
    let searchQ = '';

    async function load() {
      const res = await apiFetch('/face/wali-kelas/roster');
      const d = res.data || {};
      const kelasList = d.kelas || [];
      const siswaList = d.siswa || [];
      const kelasNames = kelasList.map((k) => k.nama_kelas).join(', ') || '-';
      const pendingCount = Number(res.pending ?? siswaList.filter((x) => x.approval_status === 'pending').length);
      const approvedCount = Number(res.enrolled ?? siswaList.filter((x) => x.approval_status === 'approved').length);

      STA.state.isWaliKelas = Boolean(d.is_wali_kelas);
      STA.state.waliKelasLabel = kelasNames;
      STA.state.waliPendingCount = pendingCount;
      STA.updateSidebarBadges();

      if (!d.is_wali_kelas) {
        root.innerHTML = '<div class="card"><div class="empty-state">Akun guru Anda belum ditugaskan sebagai Wali Kelas.</div></div>';
        return;
      }

      root.innerHTML = `
        <div class="stats-grid">
          <div class="stat-card accent">
            <div class="kpi-head"><div class="stat-label">Kelas Perwalian</div>${icon('layers', 20)}</div>
            <div class="stat-value-md">${esc(kelasNames)}</div>
            <div class="hint">Hanya menampilkan siswa di kelas perwalian Anda</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Total Siswa</div>${icon('graduation', 20)}</div>
            <div class="stat-value">${esc(siswaList.length)}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Menunggu Persetujuan</div>${icon('clock', 20)}</div>
            <div class="stat-value${pendingCount > 0 ? ' text-warning' : ''}">${esc(pendingCount)}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Foto Disetujui / Aktif</div>${icon('check', 20)}</div>
            <div class="stat-value text-success">${esc(approvedCount)}</div>
          </div>
        </div>

        ${pendingCount > 0 ? `
          <div class="alert alert-warning face-pending-banner">
            <div>
              <strong>${pendingCount} siswa kelas ${esc(kelasNames)} menunggu persetujuan foto wajah.</strong>
              <div class="hint">Klik foto untuk memperbesar, lalu klik Setujui agar siswa bisa absen di Mesin Wajah.</div>
            </div>
            <button type="button" id="wk-filter-pending" class="btn btn-primary btn-sm">Tampilkan Menunggu Persetujuan</button>
          </div>
        ` : ''}

        <div class="card">
          <div class="toolbar">
            <div>
              <h3 class="card-title">Daftar Foto Wajah Siswa (${approvedCount} / ${siswaList.length} disetujui)</h3>
              <div class="hint">Persetujuan bersifat Hybrid: dapat dilakukan oleh Wali Kelas maupun Admin Sekolah.</div>
            </div>
            <div class="toolbar-filters">
              <select id="wk-status">
                <option value="">Semua Status</option>
                <option value="pending">Menunggu Persetujuan</option>
                <option value="approved">Disetujui / Aktif</option>
                <option value="rejected">Ditolak</option>
                <option value="no">Belum Mengirim Foto</option>
              </select>
              <input id="wk-search" type="text" class="input-search" placeholder="Cari nama atau NIS siswa..." />
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Nama Siswa</th><th>Kelas</th><th>Foto &amp; Status Wajah</th><th>Absensi Hari Ini</th><th>Aksi</th></tr></thead>
              <tbody id="wk-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      async function reviewStudent(siswa, action, note = '') {
        const resp = await apiFetch(`/face/wali-kelas/siswa/${siswa.person_id}/review`, {
          method: 'POST',
          body: { action, note },
        });
        toast(resp.message || (action === 'approve' ? 'Foto wajah disetujui' : 'Foto wajah ditolak'), action === 'approve' ? 'success' : 'info');
        await load();
      }

      function openRejectDialog(siswa) {
        const wrap = document.createElement('form');
        wrap.className = 'form-stack';
        wrap.innerHTML = `
          <div class="hint">Tolak foto wajah milik <strong>${esc(siswa.nama)}</strong> (${esc(siswa.sublabel)})? Siswa akan diminta mengunggah/merekam ulang foto wajahnya.</div>
          <div class="form-group">
            <label for="wk-reject-note">Alasan Penolakan (opsional)</label>
            <input id="wk-reject-note" name="note" type="text" maxlength="200" placeholder="Contoh: Foto buram / bukan foto siswa bersangkutan" />
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline" id="wk-rf-cancel">Batal</button>
            <button type="submit" class="btn btn-danger">Tolak Foto</button>
          </div>
        `;
        wrap.querySelector('#wk-rf-cancel').onclick = closeModal;
        wrap.onsubmit = async (e) => {
          e.preventDefault();
          const note = wrap.querySelector('#wk-reject-note').value.trim();
          try {
            await reviewStudent(siswa, 'reject', note);
            closeModal();
          } catch (err) {
            toast(err.message, 'error');
          }
        };
        openModal(`Tolak Foto Wajah — ${siswa.nama}`, wrap);
      }

      function draw() {
        const q = searchQ.trim().toLowerCase();
        const filtered = siswaList.filter((r) => {
          if (statusFilter === 'pending' && r.approval_status !== 'pending') return false;
          if (statusFilter === 'approved' && r.approval_status !== 'approved') return false;
          if (statusFilter === 'rejected' && r.approval_status !== 'rejected') return false;
          if (statusFilter === 'no' && r.has_face) return false;
          if (!q) return true;
          return [r.nama, r.kode, r.sublabel].some((v) => String(v || '').toLowerCase().includes(q));
        });

        const tbody = root.querySelector('#wk-tbody');
        tbody.innerHTML = filtered.length ? filtered.map((r) => `
          <tr>
            <td><strong>${esc(r.nama)}</strong><div class="hint text-mono">${esc(r.kode || '-')}</div></td>
            <td><span class="badge badge-blue">${esc(r.sublabel || '-')}</span></td>
            <td>
              <div class="face-status-cell">
                ${r.preview_data ? `
                  <button type="button" class="face-sample-thumb-btn" data-wk-preview="${esc(r.person_id)}" title="Lihat foto sampel wajah">
                    <img class="face-sample-thumb" src="${esc(r.preview_data)}" alt="Foto ${esc(r.nama)}" />
                  </button>
                ` : ''}
                <div>
                  ${faceStatusBadgeHtml(r.approval_status, r.sample_count)}
                  ${r.approval_status === 'rejected' && r.reject_note ? `<div class="hint mt-xs">${esc(r.reject_note)}</div>` : ''}
                </div>
              </div>
            </td>
            <td>${r.jam_masuk ? `<span class="text-mono">${esc(formatTime(r.jam_masuk))}${r.jam_pulang ? ` – ${esc(formatTime(r.jam_pulang))}` : ''}</span>` : '<span class="hint">Belum absen</span>'}</td>
            <td>
              <div class="row-actions">
                ${r.approval_status === 'pending' ? `
                  <button type="button" class="btn btn-primary btn-sm" data-wk-approve="${esc(r.person_id)}">Setujui</button>
                  <button type="button" class="btn btn-danger-soft btn-sm" data-wk-reject="${esc(r.person_id)}">Tolak</button>
                ` : (r.approval_status === 'approved' ? `
                  <button type="button" class="btn btn-outline btn-sm" data-wk-reject="${esc(r.person_id)}">Tolak / Minta Ulang</button>
                ` : (r.approval_status === 'rejected' ? `
                  <button type="button" class="btn btn-soft btn-sm" data-wk-approve="${esc(r.person_id)}">Setujui</button>
                ` : '<span class="hint">Belum ada foto</span>'))}
              </div>
            </td>
          </tr>
        `).join('') : '<tr><td colspan="5" class="empty-state">Tidak ada siswa yang cocok dengan filter.</td></tr>';

        tbody.querySelectorAll('[data-wk-preview]').forEach((b) => {
          b.onclick = () => {
            const siswa = siswaList.find((x) => x.person_id === b.dataset.wkPreview);
            if (!siswa) return;
            openFacePhotoModal({
              nama: siswa.nama,
              sublabel: `Siswa - ${siswa.sublabel}`,
              kode: siswa.kode,
              previewData: siswa.preview_data,
              approvalStatus: siswa.approval_status,
              sampleCount: siswa.sample_count,
              rejectNote: siswa.reject_note,
              canReview: true,
              onReview: (action, note) => reviewStudent(siswa, action, note),
            });
          };
        });

        tbody.querySelectorAll('[data-wk-approve]').forEach((b) => {
          b.onclick = async () => {
            const siswa = siswaList.find((x) => x.person_id === b.dataset.wkApprove);
            if (!siswa) return;
            b.disabled = true;
            try {
              await reviewStudent(siswa, 'approve', '');
            } catch (err) {
              toast(err.message, 'error');
              b.disabled = false;
            }
          };
        });

        tbody.querySelectorAll('[data-wk-reject]').forEach((b) => {
          b.onclick = () => {
            const siswa = siswaList.find((x) => x.person_id === b.dataset.wkReject);
            if (siswa) openRejectDialog(siswa);
          };
        });
      }

      const stSel = root.querySelector('#wk-status');
      const srInp = root.querySelector('#wk-search');
      if (stSel) {
        stSel.value = statusFilter;
        stSel.onchange = (e) => { statusFilter = e.target.value; draw(); };
      }
      if (srInp) {
        srInp.value = searchQ;
        srInp.oninput = (e) => { searchQ = e.target.value; draw(); };
      }
      root.querySelector('#wk-filter-pending')?.addEventListener('click', () => {
        statusFilter = 'pending';
        if (stSel) stSel.value = 'pending';
        draw();
      });

      draw();
    }

    await load();
  }

  STA.viewsFace = {
    renderFaceAbsensi,
    renderSelfFaceAbsensi,
    renderSelfAbsensiHistory,
    renderWaliKelasFaceApproval,
  };
})(window.STA);
