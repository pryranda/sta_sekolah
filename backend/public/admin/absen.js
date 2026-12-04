'use strict';

window.STA = window.STA || {};

(function (STA) {
  const { apiFetch, getApiUrl, setApiUrl } = STA.api;
  const { esc, formatTime, icon, toast, openModal, closeModal } = STA.ui;

  const KEY_SEKOLAH = 'sta_kiosk_sekolah_id';
  const KEY_DEVICE = 'sta_kiosk_device_name';
  const KEY_MODE = 'sta_kiosk_mode';
  const KEY_THRESHOLD = 'sta_kiosk_threshold';
  const KEY_SOUND = 'sta_kiosk_sound';

  const SCAN_INTERVAL_MS = 350;
  const FLASH_DURATION_MS = 2800;
  const PERSON_COOLDOWN_MS = 12000;
  const DESCRIPTOR_REFRESH_MS = 5 * 60 * 1000;
  const FEED_REFRESH_MS = 30 * 1000;

  const MODE_LABELS = {
    auto: 'Otomatis (Masuk / Pulang)',
    checkin: 'Hanya Masuk',
    checkout: 'Hanya Pulang',
  };

  const state = {
    schools: [],
    school: null,
    deviceName: localStorage.getItem(KEY_DEVICE) || 'Mesin 1',
    mode: ['auto', 'checkin', 'checkout'].includes(localStorage.getItem(KEY_MODE))
      ? localStorage.getItem(KEY_MODE)
      : 'auto',
    threshold: clampThreshold(localStorage.getItem(KEY_THRESHOLD)),
    sound: localStorage.getItem(KEY_SOUND) !== '0',

    running: false,
    busySubmit: false,
    pausedForFlash: false,
    scanTimer: null,
    flashTimer: null,
    descInterval: null,
    feedInterval: null,

    matcher: null,
    enrolledMap: new Map(),
    enrolledCount: 0,
    recentScanAt: new Map(),
  };

  const el = {
    schoolLogo: document.getElementById('kiosk-school-logo'),
    schoolLogoFallback: document.getElementById('kiosk-school-logo-fallback'),
    schoolName: document.getElementById('kiosk-school-name'),
    deviceBadge: document.getElementById('kiosk-device-badge'),
    scheduleBadge: document.getElementById('kiosk-schedule-badge'),
    clock: document.getElementById('kiosk-clock'),
    date: document.getElementById('kiosk-date'),

    btnSync: document.getElementById('btn-kiosk-sync'),
    btnFullscreen: document.getElementById('btn-kiosk-fullscreen'),
    btnSettings: document.getElementById('btn-kiosk-settings'),
    btnToggleCam: document.getElementById('btn-kiosk-toggle-cam'),
    btnPhoto: document.getElementById('btn-kiosk-photo'),
    photoInput: document.getElementById('kiosk-photo-input'),
    btnRefreshToday: document.getElementById('btn-kiosk-refresh-today'),

    bootState: document.getElementById('kiosk-boot-state'),
    bootMessage: document.getElementById('kiosk-boot-message'),
    pickerSection: document.getElementById('kiosk-school-picker'),
    pickerDeviceInput: document.getElementById('picker-device-name'),
    schoolList: document.getElementById('kiosk-school-list'),
    workspace: document.getElementById('kiosk-workspace'),
    httpAlert: document.getElementById('kiosk-http-alert'),

    statusPill: document.getElementById('kiosk-status-pill'),
    modeBadge: document.getElementById('kiosk-mode-badge'),
    video: document.getElementById('kiosk-video'),
    overlay: document.getElementById('kiosk-overlay'),
    placeholder: document.getElementById('kiosk-placeholder'),
    placeholderText: document.getElementById('kiosk-placeholder-text'),
    lastSync: document.getElementById('kiosk-last-sync'),

    flashOverlay: document.getElementById('kiosk-flash-overlay'),
    flashIcon: document.getElementById('kiosk-flash-icon'),
    flashAction: document.getElementById('kiosk-flash-action'),
    flashConf: document.getElementById('kiosk-flash-conf'),
    flashName: document.getElementById('kiosk-flash-name'),
    flashSub: document.getElementById('kiosk-flash-sub'),
    flashMeta: document.getElementById('kiosk-flash-meta'),

    kpiSiswa: document.getElementById('kpi-siswa-hadir'),
    kpiGuru: document.getElementById('kpi-guru-hadir'),
    kpiTotal: document.getElementById('kpi-total-hadir'),
    todayDateLabel: document.getElementById('kiosk-today-date-label'),
    todayFeed: document.getElementById('kiosk-today-feed'),
  };

  function clampThreshold(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0.48;
    return Math.min(0.58, Math.max(0.40, Math.round(n * 100) / 100));
  }

  function personTypeBadge(type) {
    if (type === 'siswa') return '<span class="badge badge-blue">Siswa</span>';
    if (type === 'guru') return '<span class="badge badge-green">Guru</span>';
    return '<span class="badge badge-gray">Staf</span>';
  }

  function formatSublabel(type, sublabel) {
    const clean = String(sublabel || '').trim();
    const role = type === 'siswa' ? 'Siswa' : (type === 'guru' ? 'Guru' : 'Staf');
    if (!clean || clean.toLowerCase() === role.toLowerCase()) return role;
    return `${role} - ${clean}`;
  }

  function setStatusPill(text, tone = 'loading') {
    el.statusPill.textContent = text;
    el.statusPill.className = `kiosk-status-pill is-${tone}`;
  }

  function updateHeaderBadges() {
    el.deviceBadge.textContent = state.deviceName || 'Mesin 1';
    el.modeBadge.textContent = `Mode: ${MODE_LABELS[state.mode] || MODE_LABELS.auto}`;
  }

  function updateSchoolHeader(school) {
    if (!school) return;
    el.schoolName.textContent = school.nama || 'Mesin Absen Wajah Sekolah';
    document.title = `Mesin Absen Wajah — ${school.nama || 'STA Sekolah'}`;

    if (school.logo_url) {
      el.schoolLogo.src = school.logo_url;
      el.schoolLogo.alt = school.nama || 'Logo Sekolah';
      el.schoolLogo.classList.remove('hidden');
      el.schoolLogoFallback.classList.add('hidden');
    } else {
      el.schoolLogo.classList.add('hidden');
      el.schoolLogoFallback.classList.remove('hidden');
    }

    if (school.jam_masuk || school.jam_pulang) {
      el.scheduleBadge.textContent = `Jam ${formatTime(school.jam_masuk || '07:00')} – ${formatTime(school.jam_pulang || '13:30')}`;
      el.scheduleBadge.classList.remove('hidden');
    } else {
      el.scheduleBadge.classList.add('hidden');
    }
    updateHeaderBadges();
  }

  function startClock() {
    const tick = () => {
      const now = new Date();
      const p = (n) => String(n).padStart(2, '0');
      el.clock.textContent = `${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
      el.date.textContent = now.toLocaleDateString('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    };
    tick();
    setInterval(tick, 1000);
  }

  function syncUrlParams(schoolId, deviceName) {
    try {
      const url = new URL(window.location.href);
      if (schoolId) url.searchParams.set('sekolah_id', schoolId);
      if (deviceName) url.searchParams.set('mesin', deviceName);
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Abaikan jika browser membatasi history API
    }
  }

  function stopCameraLoop() {
    state.running = false;
    if (state.scanTimer) {
      clearTimeout(state.scanTimer);
      state.scanTimer = null;
    }
    STA.face.stopCamera(el.video);
    STA.face.clearCanvas(el.overlay);
    el.btnToggleCam.className = 'btn btn-primary';
    el.btnToggleCam.innerHTML = `${icon('camera', 16)}<span>Mulai Kamera</span>`;
  }

  function hideFlashOverlay() {
    if (state.flashTimer) {
      clearTimeout(state.flashTimer);
      state.flashTimer = null;
    }
    state.pausedForFlash = false;
    el.flashOverlay.classList.add('hidden');
  }

  function showFlashOverlay({ tone, actionLabel, name, sublabel, confidence, row, message }) {
    if (state.flashTimer) clearTimeout(state.flashTimer);
    state.pausedForFlash = true;
    STA.face.clearCanvas(el.overlay);

    const iconName = tone === 'success' ? 'check' : (tone === 'error' ? 'x' : 'clock');
    const badgeClass = tone === 'success' ? 'badge-green' : (tone === 'error' ? 'badge-red' : 'badge-blue');

    el.flashOverlay.className = `kiosk-flash-overlay is-${tone}`;
    el.flashIcon.innerHTML = icon(iconName, 26);
    el.flashAction.className = `badge ${badgeClass}`;
    el.flashAction.textContent = actionLabel;
    el.flashConf.textContent = Number.isFinite(confidence) ? `${confidence}% cocok` : '';
    el.flashName.textContent = name || '-';
    el.flashSub.textContent = sublabel || '';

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
    el.flashMeta.innerHTML = metaParts.join('');

    state.flashTimer = setTimeout(() => {
      hideFlashOverlay();
    }, FLASH_DURATION_MS);
  }

  async function loadDescriptorsAndModels({ silent = false } = {}) {
    if (!state.school) return;
    if (!silent) setStatusPill('Memuat model AI...', 'loading');

    const [descRes] = await Promise.all([
      apiFetch(`/face/kiosk/descriptors?sekolah_id=${encodeURIComponent(state.school.id)}`, { skipAuthRedirect: true }),
      STA.face.ensureLoaded((msg) => {
        if (!silent) setStatusPill(msg, 'loading');
      }),
    ]);

    const payload = descRes.data || {};
    if (payload.sekolah) {
      state.school = payload.sekolah;
      updateSchoolHeader(state.school);
    }

    const list = Array.isArray(payload.descriptors) ? payload.descriptors : [];
    state.enrolledMap = new Map(list.map((item) => [`${item.person_type}:${item.person_id}`, item]));
    state.enrolledCount = list.length;
    state.matcher = STA.face.buildMatcher(list, state.threshold);

    const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    el.lastSync.textContent = `Sinkron wajah: ${nowStr} (${list.length} peserta)`;

    if (state.running) {
      setStatusPill(
        list.length
          ? `Siap Memindai · ${list.length} wajah terdaftar`
          : 'Belum ada wajah terdaftar',
        list.length ? 'ready' : 'warning'
      );
    } else if (!silent) {
      setStatusPill(
        list.length
          ? `Kamera Dijeda · ${list.length} wajah terdaftar`
          : 'Belum ada wajah terdaftar',
        'paused'
      );
    }
  }

  async function loadTodayFeed() {
    if (!state.school) return;
    try {
      const res = await apiFetch(
        `/face/kiosk/today?sekolah_id=${encodeURIComponent(state.school.id)}`,
        { skipAuthRedirect: true }
      );
      const d = res.data || {};
      const r = d.ringkasan || {};
      el.kpiSiswa.textContent = String(r.siswa_hadir ?? 0);
      el.kpiGuru.textContent = String(r.guru_hadir ?? 0);
      el.kpiTotal.textContent = String(r.total ?? 0);
      if (d.tanggal) {
        el.todayDateLabel.textContent = `Tanggal ${d.tanggal} · Batas masuk ${formatTime(d.batas_masuk || '07:00')}`;
      }

      const logs = Array.isArray(d.logs) ? d.logs : [];
      el.todayFeed.innerHTML = logs.length
        ? logs.map((item) => `
          <div class="face-feed-item">
            <div class="kiosk-feed-person">
              <div class="kiosk-feed-name">${esc(item.nama)}</div>
              <div class="kiosk-feed-sub">${personTypeBadge(item.person_type)}<span>${esc(item.sublabel || '')}</span></div>
            </div>
            <div class="text-right">
              <div class="text-mono text-strong">${esc(formatTime(item.jam_masuk))}${item.jam_pulang ? ` – ${esc(formatTime(item.jam_pulang))}` : ''}</div>
              <div class="hint">${item.is_terlambat ? '<span class="text-danger">Terlambat</span>' : '<span class="text-success">Tepat Waktu</span>'}</div>
            </div>
          </div>
        `).join('')
        : '<div class="empty-state">Belum ada absensi hari ini. Arahkan wajah ke kamera untuk mulai.</div>';
    } catch {
      // Abaikan gangguan refresh sementara agar scanner tetap berjalan
    }
  }

  async function submitKioskAttendance(person, descriptor, confidence, { bypassCooldown = false } = {}) {
    if (state.busySubmit || !state.school) return;
    const key = `${person.person_type}:${person.person_id}`;
    const lastMs = state.recentScanAt.get(key) || 0;
    if (!bypassCooldown && (Date.now() - lastMs) < PERSON_COOLDOWN_MS) return;

    state.busySubmit = true;
    state.recentScanAt.set(key, Date.now());

    try {
      const serverThreshold = Math.min(0.62, Math.round((state.threshold + 0.04) * 100) / 100);
      const res = await apiFetch('/face/kiosk/attendance', {
        method: 'POST',
        skipAuthRedirect: true,
        body: {
          sekolah_id: state.school.id,
          person_type: person.person_type,
          person_id: person.person_id,
          descriptor,
          mode: state.mode,
          threshold: serverThreshold,
          device_name: state.deviceName,
        },
      });
      const data = res.data || {};
      const resolvedPerson = data.person || person;

      if (state.sound) STA.face.playChime(true);

      let actionLabel = 'Absensi Tercatat';
      if (data.action === 'checkin') actionLabel = 'Check-In Tercatat';
      else if (data.action === 'checkout') actionLabel = 'Check-Out Tercatat';
      else if (data.action === 'already_checked_in') actionLabel = 'Sudah Check-In';
      else if (data.action === 'already_completed') actionLabel = 'Absensi Hari Ini Lengkap';

      showFlashOverlay({
        tone: data.skipped ? 'info' : 'success',
        actionLabel,
        name: resolvedPerson.nama,
        sublabel: formatSublabel(resolvedPerson.person_type, resolvedPerson.sublabel),
        confidence: data.confidence ?? confidence,
        row: data.row || null,
        message: res.message || data.message || '',
      });

      await loadTodayFeed();
    } catch (err) {
      if (state.sound) STA.face.playChime(false);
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
      state.busySubmit = false;
    }
  }

  async function scanLoop() {
    if (!state.running) return;
    try {
      if (!state.pausedForFlash && !state.busySubmit && el.video.readyState >= 2) {
        const detected = await STA.face.detectSingleDescriptor(el.video, 320);
        if (!state.running) return;
        if (!detected) {
          STA.face.clearCanvas(el.overlay);
        } else if (!state.matcher) {
          STA.face.drawDetectionBox(el.overlay, el.video, detected, {
            label: 'Belum ada wajah terdaftar',
            color: '#D97706',
          });
        } else {
          const match = state.matcher.findBestMatch(detected.rawDescriptor);
          if (match.label === 'unknown') {
            STA.face.drawDetectionBox(el.overlay, el.video, detected, {
              label: 'Wajah tidak dikenali',
              color: '#DC2626',
            });
          } else {
            const person = state.enrolledMap.get(match.label);
            const conf = STA.face.distanceToConfidence(match.distance);
            STA.face.drawDetectionBox(el.overlay, el.video, detected, {
              label: `${person ? person.nama : match.label} (${conf}%)`,
              color: '#16A34A',
            });
            if (person) {
              await submitKioskAttendance(person, detected.descriptor, conf);
            }
          }
        }
      }
    } catch {
      // Lanjutkan ke frame berikutnya
    }

    if (state.running) {
      state.scanTimer = setTimeout(scanLoop, SCAN_INTERVAL_MS);
    }
  }

  async function startCameraScanning({ auto = false } = {}) {
    if (state.running) return;
    el.btnToggleCam.disabled = true;
    try {
      await STA.face.startCamera(el.video);
      el.placeholder.classList.add('hidden');
      state.running = true;
      el.btnToggleCam.className = 'btn btn-danger';
      el.btnToggleCam.innerHTML = `${icon('x', 16)}<span>Jeda Kamera</span>`;
      setStatusPill(
        state.enrolledCount
          ? `Siap Memindai · ${state.enrolledCount} wajah terdaftar`
          : 'Belum ada wajah terdaftar',
        state.enrolledCount ? 'ready' : 'warning'
      );
      scanLoop();
    } catch (err) {
      el.placeholder.classList.remove('hidden');
      el.placeholderText.textContent = err.message || 'Kamera tidak dapat dibuka. Klik Mulai Kamera atau gunakan Scan dari Foto.';
      setStatusPill('Kamera belum aktif', 'paused');
      if (!auto) toast(err.message || 'Gagal membuka kamera', 'error');
    } finally {
      el.btnToggleCam.disabled = false;
    }
  }

  function startBackgroundTimers() {
    if (state.descInterval) clearInterval(state.descInterval);
    if (state.feedInterval) clearInterval(state.feedInterval);

    state.descInterval = setInterval(() => {
      loadDescriptorsAndModels({ silent: true }).catch(() => {});
    }, DESCRIPTOR_REFRESH_MS);

    state.feedInterval = setInterval(() => {
      loadTodayFeed();
    }, FEED_REFRESH_MS);
  }

  async function bootSchool(school) {
    stopCameraLoop();
    hideFlashOverlay();
    state.school = school;
    state.recentScanAt.clear();
    localStorage.setItem(KEY_SEKOLAH, school.id);
    localStorage.setItem(KEY_DEVICE, state.deviceName);
    syncUrlParams(school.id, state.deviceName);

    updateSchoolHeader(school);
    el.bootState.classList.add('hidden');
    el.pickerSection.classList.add('hidden');
    el.workspace.classList.remove('hidden');

    if (!STA.face.isSecureCameraContext()) {
      el.httpAlert.classList.remove('hidden');
    }

    el.placeholder.classList.remove('hidden');
    el.placeholderText.textContent = 'Memuat model deteksi wajah & menyalakan kamera...';

    try {
      await Promise.all([
        loadDescriptorsAndModels(),
        loadTodayFeed(),
      ]);
      await startCameraScanning({ auto: true });
      startBackgroundTimers();
    } catch (err) {
      setStatusPill('Gagal memuat data wajah', 'paused');
      el.placeholderText.textContent = err.message || 'Gagal menyiapkan mesin absen.';
      toast(err.message || 'Gagal memuat mesin absen', 'error');
    }
  }

  function renderSchoolPicker() {
    el.bootState.classList.add('hidden');
    el.workspace.classList.add('hidden');
    el.pickerSection.classList.remove('hidden');
    el.pickerDeviceInput.value = state.deviceName;

    el.schoolList.innerHTML = state.schools.map((s) => `
      <button type="button" class="kiosk-school-option" data-pick-school="${esc(s.id)}">
        <div class="kiosk-school-opt-avatar">
          ${s.logo_url
            ? `<img src="${esc(s.logo_url)}" alt="${esc(s.nama)}" />`
            : `<span>${esc(String(s.jenjang || s.nama || 'S').slice(0, 3).toUpperCase())}</span>`}
        </div>
        <div class="kiosk-school-opt-info">
          <div class="kiosk-school-opt-name">${esc(s.nama)}</div>
          <div class="hint">${esc(s.jenjang || 'Sekolah')} · Jam ${esc(formatTime(s.jam_masuk || '07:00'))} – ${esc(formatTime(s.jam_pulang || '13:30'))}</div>
        </div>
      </button>
    `).join('');

    el.schoolList.querySelectorAll('[data-pick-school]').forEach((btn) => {
      btn.onclick = () => {
        const picked = state.schools.find((s) => s.id === btn.dataset.pickSchool);
        if (!picked) return;
        const dev = el.pickerDeviceInput.value.trim();
        if (dev) state.deviceName = dev.slice(0, 40);
        bootSchool(picked);
      };
    });
  }

  function openSettingsModal() {
    const form = document.createElement('form');
    form.className = 'form-stack';

    const schoolOptions = state.schools.map((s) => `
      <option value="${esc(s.id)}" ${state.school && state.school.id === s.id ? 'selected' : ''}>
        ${esc(s.nama)}${s.jenjang ? ` (${esc(s.jenjang)})` : ''}
      </option>
    `).join('');

    form.innerHTML = `
      ${state.schools.length ? `
        <div class="form-group">
          <label for="set-school">Sekolah</label>
          <select id="set-school" name="sekolah_id">${schoolOptions}</select>
        </div>
      ` : ''}
      <div class="form-group">
        <label for="set-device">Nama Mesin</label>
        <input id="set-device" name="device_name" type="text" maxlength="40" value="${esc(state.deviceName)}" placeholder="Contoh: Mesin 1 - Gerbang" required />
      </div>
      <div class="form-group">
        <label for="set-mode">Mode Absensi</label>
        <select id="set-mode" name="mode">
          <option value="auto" ${state.mode === 'auto' ? 'selected' : ''}>Otomatis (Masuk / Pulang)</option>
          <option value="checkin" ${state.mode === 'checkin' ? 'selected' : ''}>Hanya Masuk (Check-In)</option>
          <option value="checkout" ${state.mode === 'checkout' ? 'selected' : ''}>Hanya Pulang (Check-Out)</option>
        </select>
      </div>
      <div class="form-group">
        <label for="set-threshold">Batas Kemiripan (<span id="set-th-val" class="text-mono">${state.threshold.toFixed(2)}</span>)</label>
        <input id="set-threshold" name="threshold" type="range" min="0.40" max="0.58" step="0.02" value="${state.threshold.toFixed(2)}" />
        <small class="hint">Nilai lebih kecil = verifikasi lebih ketat; nilai lebih besar = lebih toleran.</small>
      </div>
      <label class="check-inline">
        <input id="set-sound" name="sound" type="checkbox" ${state.sound ? 'checked' : ''} />
        <span>Aktifkan Suara Notifikasi</span>
      </label>
      <details class="api-settings">
        <summary>Pengaturan Server API</summary>
        <div class="form-group mt-sm">
          <label for="set-api-url">Base URL API</label>
          <input id="set-api-url" name="api_url" type="url" value="${esc(getApiUrl())}" placeholder="http://103.139.245.242:5001/api" />
        </div>
      </details>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="set-cancel">Batal</button>
        <button type="submit" class="btn btn-primary">Simpan Pengaturan</button>
      </div>
    `;

    const thInput = form.querySelector('#set-threshold');
    const thVal = form.querySelector('#set-th-val');
    thInput.oninput = () => {
      thVal.textContent = Number(thInput.value).toFixed(2);
    };
    form.querySelector('#set-cancel').onclick = closeModal;

    form.onsubmit = async (e) => {
      e.preventDefault();
      const prevApi = getApiUrl();
      const newApi = form.querySelector('#set-api-url').value.trim();
      const apiChanged = newApi !== prevApi;
      if (apiChanged) setApiUrl(newApi);

      state.deviceName = form.querySelector('#set-device').value.trim().slice(0, 40) || 'Mesin 1';
      state.mode = form.querySelector('#set-mode').value;
      state.threshold = clampThreshold(thInput.value);
      state.sound = form.querySelector('#set-sound').checked;

      localStorage.setItem(KEY_DEVICE, state.deviceName);
      localStorage.setItem(KEY_MODE, state.mode);
      localStorage.setItem(KEY_THRESHOLD, String(state.threshold));
      localStorage.setItem(KEY_SOUND, state.sound ? '1' : '0');

      const schoolSel = form.querySelector('#set-school');
      const selectedSchoolId = schoolSel ? schoolSel.value : (state.school && state.school.id);
      const schoolChanged = Boolean(selectedSchoolId && (!state.school || state.school.id !== selectedSchoolId));

      closeModal();

      if (apiChanged) {
        await initKiosk();
        return;
      }

      if (schoolChanged) {
        const nextSchool = state.schools.find((s) => s.id === selectedSchoolId);
        if (nextSchool) {
          await bootSchool(nextSchool);
          toast(`Mesin beralih ke ${nextSchool.nama}`, 'success');
          return;
        }
      }

      updateHeaderBadges();
      if (state.school) syncUrlParams(state.school.id, state.deviceName);
      if (state.enrolledMap.size) {
        state.matcher = STA.face.buildMatcher(Array.from(state.enrolledMap.values()), state.threshold);
      }
      toast('Pengaturan mesin disimpan', 'success');
    };

    openModal('Pengaturan Mesin Absen', form);
  }

  function bindEvents() {
    document.querySelectorAll('[data-icon]').forEach((node) => {
      node.innerHTML = icon(node.dataset.icon);
    });

    document.getElementById('modal-close').onclick = closeModal;
    document.getElementById('modal-root').onclick = (e) => {
      if (e.target.id === 'modal-root') closeModal();
    };

    el.btnSettings.onclick = openSettingsModal;

    el.btnFullscreen.onclick = () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    };

    el.btnSync.onclick = async () => {
      if (!state.school) return;
      el.btnSync.disabled = true;
      try {
        await loadDescriptorsAndModels();
        toast(`Data wajah disinkronkan (${state.enrolledCount} peserta)`, 'success');
      } catch (err) {
        toast(err.message || 'Gagal sinkronisasi wajah', 'error');
      } finally {
        el.btnSync.disabled = false;
      }
    };

    el.btnToggleCam.onclick = async () => {
      if (state.running) {
        stopCameraLoop();
        el.placeholder.classList.remove('hidden');
        el.placeholderText.textContent = 'Kamera dijeda. Klik Mulai Kamera untuk melanjutkan pemindaian.';
        setStatusPill(
          state.enrolledCount
            ? `Kamera Dijeda · ${state.enrolledCount} wajah terdaftar`
            : 'Kamera Dijeda',
          'paused'
        );
        return;
      }
      if (!state.enrolledMap.size) {
        await loadDescriptorsAndModels().catch(() => {});
      }
      await startCameraScanning({ auto: false });
    };

    el.btnPhoto.onclick = () => el.photoInput.click();
    el.photoInput.onchange = async () => {
      const file = el.photoInput.files?.[0];
      el.photoInput.value = '';
      if (!file || !state.school) return;
      try {
        if (!state.matcher) await loadDescriptorsAndModels();
        if (!state.matcher) throw new Error('Belum ada wajah terdaftar di sekolah ini.');
        const detected = await STA.face.detectDescriptorFromFile(file);
        const match = state.matcher.findBestMatch(detected.rawDescriptor);
        if (match.label === 'unknown') {
          if (state.sound) STA.face.playChime(false);
          showFlashOverlay({
            tone: 'error',
            actionLabel: 'Tidak Dikenali',
            name: 'Wajah Tidak Cocok',
            sublabel: 'Foto tidak cocok dengan peserta terdaftar',
            confidence: null,
            row: null,
            message: 'Pastikan foto wajah pembanding sudah terdaftar di Portal Web.',
          });
          return;
        }
        const person = state.enrolledMap.get(match.label);
        const conf = STA.face.distanceToConfidence(match.distance);
        await submitKioskAttendance(person, detected.descriptor, conf, { bypassCooldown: true });
      } catch (err) {
        if (state.sound) STA.face.playChime(false);
        toast(err.message || 'Gagal memindai foto', 'error');
      }
    };

    el.btnRefreshToday.onclick = () => loadTodayFeed();

    window.addEventListener('pagehide', stopCameraLoop);
    window.addEventListener('beforeunload', stopCameraLoop);
  }

  async function initKiosk() {
    const params = new URLSearchParams(window.location.search);
    const paramSchool = (params.get('sekolah_id') || '').trim();
    const paramDevice = (params.get('mesin') || '').trim();

    if (paramSchool) localStorage.setItem(KEY_SEKOLAH, paramSchool);
    if (paramDevice) {
      state.deviceName = paramDevice.slice(0, 40);
      localStorage.setItem(KEY_DEVICE, state.deviceName);
    }
    updateHeaderBadges();

    el.bootState.classList.remove('hidden');
    el.bootMessage.textContent = 'Menghubungkan ke server sekolah...';
    el.pickerSection.classList.add('hidden');
    el.workspace.classList.add('hidden');

    try {
      const res = await apiFetch('/face/kiosk/schools', { skipAuthRedirect: true });
      state.schools = Array.isArray(res.data) ? res.data : [];

      if (!state.schools.length) {
        el.bootMessage.textContent = 'Belum ada data sekolah terdaftar di sistem.';
        return;
      }

      const savedSchoolId = localStorage.getItem(KEY_SEKOLAH) || '';
      const matched = savedSchoolId
        ? state.schools.find((s) => s.id === savedSchoolId)
        : null;

      if (matched) {
        await bootSchool(matched);
      } else if (state.schools.length === 1) {
        await bootSchool(state.schools[0]);
      } else {
        renderSchoolPicker();
      }
    } catch (err) {
      el.bootMessage.innerHTML = `
        <div class="alert alert-error mb-md">Gagal terhubung ke server: ${esc(err.message || 'Kesalahan jaringan')}</div>
        <div class="flex-row gap-sm kiosk-center-actions">
          <button type="button" class="btn btn-primary" id="kiosk-retry-boot">Coba Lagi</button>
          <button type="button" class="btn btn-outline" id="kiosk-open-api-settings">Pengaturan Server API</button>
        </div>
      `;
      document.getElementById('kiosk-retry-boot')?.addEventListener('click', initKiosk);
      document.getElementById('kiosk-open-api-settings')?.addEventListener('click', openSettingsModal);
    }
  }

  bindEvents();
  startClock();
  initKiosk();
})(window.STA);
