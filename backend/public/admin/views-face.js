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

  async function renderFaceAbsensi(root) {
    let activeTab = 'kiosk';
    let stopScanner = () => {};

    STA.activeCleanup = () => {
      stopScanner();
    };

    const sekolahId = STA.state.user?.sekolah_id || '';
    const kioskQuery = sekolahId ? `?sekolah_id=${encodeURIComponent(sekolahId)}` : '';
    const kioskHref = `absen${kioskQuery}`;

    root.innerHTML = `
      <div class="card">
        <div class="toolbar mb-sm">
          <div>
            <h3 class="card-title">Absensi Wajah (Face Recognition)</h3>
            <div class="hint">Deteksi wajah real-time di browser untuk Check-In &amp; Check-Out siswa, guru, dan staf.</div>
          </div>
          <div class="toolbar-actions">
            <a href="${esc(kioskHref)}" target="_blank" rel="noopener" class="btn btn-primary btn-sm">${icon('camera', 15)} Buka Mesin Absen ↗</a>
            <button id="btn-copy-kiosk-url" class="btn btn-outline btn-sm">${icon('copy', 15)} Salin Link Mesin Absen</button>
          </div>
        </div>
        ${!STA.face.isSecureCameraContext() ? `
          <div class="alert alert-info alert-block">
            <strong>Info Akses Kamera Browser:</strong> Browser modern memblokir kamera live pada HTTP non-localhost (<code>${esc(window.location.origin)}</code>).
            Gunakan <strong>HTTPS</strong> / <strong>localhost</strong> untuk kamera live otomatis, atau gunakan tombol <strong>Scan / Unggah Foto</strong> yang tetap berfungsi normal.
          </div>
        ` : ''}
        <div class="tabs mb-0">
          <button class="tab-btn active" data-face-tab="kiosk">Kiosk Scanner</button>
          <button class="tab-btn" data-face-tab="enroll">Pendaftaran Wajah</button>
          <button class="tab-btn" data-face-tab="logs">Log Kehadiran Hari Ini</button>
        </div>
      </div>
      <div id="face-tab-body" class="mt-md"></div>
    `;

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
    root.querySelector('#btn-copy-kiosk-url')?.addEventListener('click', async () => {
      const url = `${window.location.origin}/absen${kioskQuery}`;
      try {
        await navigator.clipboard.writeText(url);
        toast(`Link mesin absen disalin: ${url}`, 'success');
      } catch {
        window.prompt('Salin link mesin absen berikut untuk perangkat sekolah:', url);
      }
    });

    // ==================================================================
    // TAB 1: KIOSK SCANNER
    // ==================================================================
    async function renderKioskTab(box) {
      let running = false;
      let timerId = null;
      let busySubmit = false;
      let matcher = null;
      let enrolledMap = new Map();
      const recentScanAt = new Map();

      stopScanner = () => {
        running = false;
        if (timerId) {
          clearTimeout(timerId);
          timerId = null;
        }
        const vid = box.querySelector('#kiosk-video');
        const cvs = box.querySelector('#kiosk-overlay');
        STA.face.stopCamera(vid);
        STA.face.clearCanvas(cvs);
      };

      box.innerHTML = `
        <div class="face-kiosk-grid">
          <div class="card" id="kiosk-stage-card">
            <div class="toolbar">
              <div>
                <h3 class="card-title">Kamera Scanner Wajah</h3>
                <div class="hint" id="kiosk-model-status">Memuat data wajah terdaftar...</div>
              </div>
              <div class="toolbar-actions">
                <button id="kiosk-toggle-cam" class="btn btn-primary">${icon('camera', 16)} Mulai Kamera</button>
                <button id="kiosk-photo-btn" class="btn btn-outline">${icon('upload', 16)} Scan dari Foto</button>
                <input id="kiosk-photo-input" type="file" accept="image/*" capture="user" class="hidden" />
                <button id="kiosk-fullscreen" class="btn btn-outline btn-sm" title="Layar Penuh">${icon('fullscreen', 16)} Layar Penuh</button>
              </div>
            </div>

            <div class="face-controls-bar">
              <div class="form-group">
                <label>Mode Absensi</label>
                <select id="kiosk-mode">
                  <option value="auto">Otomatis (Masuk / Pulang)</option>
                  <option value="checkin">Hanya Check-In (Masuk)</option>
                  <option value="checkout">Hanya Check-Out (Pulang)</option>
                </select>
              </div>
              <div class="form-group">
                <label>Target Peserta</label>
                <select id="kiosk-target">
                  <option value="">Semua (Siswa, Guru &amp; Staf)</option>
                  <option value="siswa">Siswa Saja</option>
                  <option value="guru">Guru Saja</option>
                  <option value="admin">Admin / Staf Saja</option>
                </select>
              </div>
              <div class="form-group">
                <label>Batas Kemiripan (<span id="kiosk-th-label" class="text-mono">0.48</span>)</label>
                <input id="kiosk-threshold" type="range" min="0.38" max="0.58" step="0.02" value="0.48" />
              </div>
              <div class="form-group form-group-end">
                <label class="check-inline">
                  <input id="kiosk-sound" type="checkbox" checked />
                  <span>Suara Notifikasi</span>
                </label>
              </div>
            </div>

            <div class="face-video-wrap" id="kiosk-video-wrap">
              <video id="kiosk-video" autoplay muted playsinline></video>
              <canvas id="kiosk-overlay"></canvas>
              <div class="face-video-placeholder" id="kiosk-placeholder">
                ${icon('camera', 40)}
                <div>Klik <strong>Mulai Kamera</strong> untuk menjalankan scanner wajah, atau gunakan <strong>Scan dari Foto</strong>.</div>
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
              <button id="kiosk-refresh-today" class="btn btn-outline btn-sm">Segarkan</button>
            </div>
            <div id="kiosk-today-feed" class="face-feed-list">
              <div class="empty-state">Memuat log...</div>
            </div>
          </div>
        </div>
      `;

      const vid = box.querySelector('#kiosk-video');
      const cvs = box.querySelector('#kiosk-overlay');
      const placeholder = box.querySelector('#kiosk-placeholder');
      const statusEl = box.querySelector('#kiosk-model-status');
      const bannerEl = box.querySelector('#kiosk-result-banner');
      const thSlider = box.querySelector('#kiosk-threshold');
      const thLabel = box.querySelector('#kiosk-th-label');
      const targetSel = box.querySelector('#kiosk-target');

      function showBanner(type, title, detail) {
        bannerEl.className = `face-result-banner ${type}`;
        bannerEl.innerHTML = `<strong>${esc(title)}</strong><div>${esc(detail)}</div>`;
        bannerEl.classList.remove('hidden');
      }

      async function loadDescriptorsAndModels() {
        const targetType = targetSel.value;
        const q = targetType ? `?person_type=${encodeURIComponent(targetType)}` : '';
        const [descRes] = await Promise.all([
          apiFetch(`/face/admin/descriptors${q}`),
          STA.face.ensureLoaded((msg) => { statusEl.textContent = msg; }),
        ]);
        const list = descRes.data || [];
        enrolledMap = new Map(list.map((item) => [`${item.person_type}:${item.person_id}`, item]));
        matcher = STA.face.buildMatcher(list, Number(thSlider.value));
        statusEl.textContent = list.length
          ? `Siap memindai — ${list.length} wajah terdaftar aktif.`
          : 'Belum ada wajah terdaftar. Daftarkan di tab "Pendaftaran Wajah".';
      }

      async function loadTodayFeed() {
        try {
          const res = await apiFetch('/face/admin/today');
          const d = res.data || {};
          const r = d.ringkasan || {};
          box.querySelector('#kiosk-today-summary').textContent =
            `Siswa hadir: ${r.siswa_hadir ?? 0} • Guru hadir: ${r.guru_hadir ?? 0} • Total: ${r.total ?? 0}`;
          const logs = d.logs || [];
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

      async function submitMatch(person, descriptor, confidence) {
        if (busySubmit) return;
        const key = `${person.person_type}:${person.person_id}`;
        const lastMs = recentScanAt.get(key) || 0;
        if (Date.now() - lastMs < 12000) return;

        busySubmit = true;
        recentScanAt.set(key, Date.now());
        try {
          const pos = await STA.face.getOptionalPosition();
          const res = await apiFetch('/face/admin/attendance', {
            method: 'POST',
            body: {
              person_type: person.person_type,
              person_id: person.person_id,
              descriptor,
              mode: box.querySelector('#kiosk-mode').value,
              threshold: Number(thSlider.value) + 0.05,
              ...pos,
            },
          });
          const data = res.data || {};
          if (box.querySelector('#kiosk-sound').checked) STA.face.playChime(true);
          showBanner(
            data.skipped ? 'info' : 'success',
            `${person.nama} (${confidence}% cocok)`,
            res.message || data.message || 'Absensi tercatat'
          );
          await loadTodayFeed();
        } catch (err) {
          if (box.querySelector('#kiosk-sound').checked) STA.face.playChime(false);
          showBanner('error', `${person.nama}`, err.message || 'Gagal mencatat absensi');
        } finally {
          busySubmit = false;
        }
      }

      async function scanLoop() {
        if (!running) return;
        try {
          if (vid.readyState >= 2) {
            const detected = await STA.face.detectSingleDescriptor(vid, 320);
            if (!running) return;
            if (!detected) {
              STA.face.clearCanvas(cvs);
            } else if (!matcher) {
              STA.face.drawDetectionBox(cvs, vid, detected, { label: 'Belum ada wajah terdaftar', color: '#f59e0b' });
            } else {
              const match = matcher.findBestMatch(detected.rawDescriptor);
              if (match.label === 'unknown') {
                STA.face.drawDetectionBox(cvs, vid, detected, { label: 'Wajah tidak dikenali', color: '#ef4444' });
              } else {
                const person = enrolledMap.get(match.label);
                const conf = STA.face.distanceToConfidence(match.distance);
                STA.face.drawDetectionBox(cvs, vid, detected, {
                  label: `${person ? person.nama : match.label} (${conf}%)`,
                  color: '#16a34a',
                });
                if (person) {
                  await submitMatch(person, detected.descriptor, conf);
                }
              }
            }
          }
        } catch {
          // Lanjutkan loop frame berikutnya
        }
        if (running) {
          timerId = setTimeout(scanLoop, 380);
        }
      }

      const toggleBtn = box.querySelector('#kiosk-toggle-cam');
      toggleBtn.onclick = async () => {
        if (running) {
          stopScanner();
          placeholder.classList.remove('hidden');
          toggleBtn.innerHTML = `${icon('camera', 16)} Mulai Kamera`;
          toggleBtn.className = 'btn btn-primary';
          return;
        }
        try {
          toggleBtn.disabled = true;
          await loadDescriptorsAndModels();
          await STA.face.startCamera(vid);
          placeholder.classList.add('hidden');
          running = true;
          toggleBtn.innerHTML = `${icon('x', 16)} Hentikan Kamera`;
          toggleBtn.className = 'btn btn-danger';
          scanLoop();
        } catch (err) {
          toast(err.message, 'error');
          showBanner('error', 'Kamera Tidak Dapat Dibuka', err.message);
        } finally {
          toggleBtn.disabled = false;
        }
      };

      const photoInput = box.querySelector('#kiosk-photo-input');
      box.querySelector('#kiosk-photo-btn').onclick = () => photoInput.click();
      photoInput.onchange = async () => {
        const file = photoInput.files?.[0];
        photoInput.value = '';
        if (!file) return;
        try {
          await loadDescriptorsAndModels();
          if (!matcher) throw new Error('Belum ada wajah terdaftar untuk dicocokkan.');
          const detected = await STA.face.detectDescriptorFromFile(file);
          const match = matcher.findBestMatch(detected.rawDescriptor);
          if (match.label === 'unknown') {
            if (box.querySelector('#kiosk-sound').checked) STA.face.playChime(false);
            showBanner('error', 'Tidak Dikenali', 'Wajah pada foto tidak cocok dengan peserta terdaftar.');
            return;
          }
          const person = enrolledMap.get(match.label);
          const conf = STA.face.distanceToConfidence(match.distance);
          recentScanAt.delete(`${person.person_type}:${person.person_id}`);
          await submitMatch(person, detected.descriptor, conf);
        } catch (err) {
          toast(err.message, 'error');
        }
      };

      box.querySelector('#kiosk-fullscreen').onclick = () => {
        const card = box.querySelector('#kiosk-stage-card');
        if (!document.fullscreenElement) {
          card.requestFullscreen?.().catch(() => {});
        } else {
          document.exitFullscreen?.().catch(() => {});
        }
      };

      thSlider.oninput = () => {
        thLabel.textContent = Number(thSlider.value).toFixed(2);
        if (enrolledMap.size) {
          matcher = STA.face.buildMatcher(Array.from(enrolledMap.values()), Number(thSlider.value));
        }
      };
      targetSel.onchange = () => loadDescriptorsAndModels().catch((err) => toast(err.message, 'error'));
      box.querySelector('#kiosk-refresh-today').onclick = loadTodayFeed;

      await Promise.all([
        loadDescriptorsAndModels().catch((err) => { statusEl.textContent = err.message; }),
        loadTodayFeed(),
      ]);
    }

    // ==================================================================
    // TAB 2: PENDAFTARAN WAJAH (ENROLLMENT)
    // ==================================================================
    async function renderEnrollTab(box) {
      let typeFilter = '';
      let faceFilter = '';
      let searchQ = '';

      const res = await apiFetch('/face/admin/roster');
      const roster = res.data || [];

      box.innerHTML = `
        <div class="card">
          <div class="toolbar">
            <div>
              <h3 class="card-title">Daftar Wajah Peserta (${res.meta?.enrolled ?? 0} / ${roster.length} terdaftar)</h3>
              <div class="hint">Rekam 1–3 sampel wajah lewat kamera atau unggah foto agar dikenali Kiosk dan Portal Mandiri.</div>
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
                <option value="yes">Sudah Terdaftar</option>
                <option value="no">Belum Terdaftar</option>
              </select>
              <input id="en-search" type="text" class="input-search" placeholder="Cari nama, NIS/NIP, kelas..." />
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Nama</th><th>Peran &amp; Kelas</th><th>Status Wajah</th><th>Absensi Hari Ini</th><th>Aksi</th></tr></thead>
              <tbody id="en-tbody"></tbody>
            </table>
          </div>
        </div>
      `;

      function drawRows() {
        const q = searchQ.trim().toLowerCase();
        const filtered = roster.filter((r) => {
          if (typeFilter && r.person_type !== typeFilter) return false;
          if (faceFilter === 'yes' && !r.has_face) return false;
          if (faceFilter === 'no' && r.has_face) return false;
          if (!q) return true;
          return [r.nama, r.kode, r.sublabel].some((v) => String(v || '').toLowerCase().includes(q));
        });

        const tbody = box.querySelector('#en-tbody');
        tbody.innerHTML = filtered.length ? filtered.map((r) => `
          <tr>
            <td><strong>${esc(r.nama)}</strong><div class="hint text-mono">${esc(r.kode || '-')}</div></td>
            <td>${personTypeBadge(r.person_type)}<span class="ml-xs">${esc(r.sublabel || '')}</span></td>
            <td>${r.has_face
              ? `<span class="badge badge-green">Terdaftar (${esc(r.sample_count)} sampel)</span>`
              : '<span class="badge badge-gray">Belum Terdaftar</span>'}</td>
            <td>${r.jam_masuk ? `<span class="text-mono">${esc(formatTime(r.jam_masuk))}${r.jam_pulang ? ` – ${esc(formatTime(r.jam_pulang))}` : ''}</span>` : '<span class="hint">Belum absen</span>'}</td>
            <td>
              <div class="row-actions">
                <button class="btn btn-primary btn-sm" data-en-cam="${esc(r.person_type)}:${esc(r.person_id)}">${r.has_face ? 'Perbarui (Kamera)' : 'Rekam (Kamera)'}</button>
                <button class="btn btn-outline btn-sm" data-en-upload="${esc(r.person_type)}:${esc(r.person_id)}">Unggah Foto</button>
                ${r.has_face ? `<button class="btn btn-danger-soft btn-sm" data-en-del="${esc(r.person_type)}:${esc(r.person_id)}">Hapus</button>` : ''}
              </div>
            </td>
          </tr>
        `).join('') : '<tr><td colspan="5" class="empty-state">Tidak ada peserta yang cocok.</td></tr>';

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
                for (const f of files) {
                  const res = await STA.face.detectDescriptorFromFile(f);
                  vectors.push(res.descriptor);
                }
                const saved = await apiFetch('/face/admin/enroll', {
                  method: 'POST',
                  body: { person_type: person.person_type, person_id: person.person_id, descriptors: vectors },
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

      function openEnrollModal(person) {
        const samples = [];
        const wrap = document.createElement('div');
        wrap.className = 'form-stack';
        wrap.innerHTML = `
          <div class="hint">Ambil <strong>1 hingga 3 sampel wajah</strong> (hadap depan, sedikit ke kiri/kanan) untuk akurasi optimal.</div>
          <div class="face-video-wrap face-video-compact">
            <video id="en-modal-vid" autoplay muted playsinline></video>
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
        const stEl = wrap.querySelector('#en-modal-status');
        const capBtn = wrap.querySelector('#en-capture');
        const saveBtn = wrap.querySelector('#en-save');

        openModal(`Rekam Wajah — ${person.nama}`, wrap);

        const obs = new MutationObserver(() => {
          if (document.getElementById('modal-root').classList.contains('hidden')) {
            STA.face.stopCamera(vid);
            obs.disconnect();
          }
        });
        obs.observe(document.getElementById('modal-root'), { attributes: true, attributeFilter: ['class'] });

        Promise.all([
          STA.face.ensureLoaded((m) => { stEl.textContent = m; }),
          STA.face.startCamera(vid),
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
            STA.face.drawDetectionBox(cvs, vid, det, { label: `Sampel ${samples.length + 1} OK`, color: '#16a34a' });
            samples.push(det.descriptor);
            STA.face.playChime(true);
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
              body: { person_type: person.person_type, person_id: person.person_id, descriptors: samples },
            });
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
      box.querySelector('#en-status').onchange = (e) => { faceFilter = e.target.value; drawRows(); };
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

    setTab(activeTab);
  }

  // ====================================================================
  // SELF-SERVICE: FOTO WAJAH PEMBANDING SISWA / GURU / STAF DI PORTAL
  // ====================================================================
  async function renderSelfFaceAbsensi(root) {
    let running = false;
    let timerId = null;
    let reEnrollMode = false;
    let enrollSamples = [];

    function stopCam() {
      running = false;
      if (timerId) {
        clearTimeout(timerId);
        timerId = null;
      }
      const vid = root.querySelector('#self-video');
      const cvs = root.querySelector('#self-overlay');
      STA.face.stopCamera(vid);
      STA.face.clearCanvas(cvs);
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
      const showEnroll = !enrolled || reEnrollMode;

      const checkedIn = Boolean(today && today.jam_masuk);
      const checkedOut = Boolean(today && today.jam_pulang);
      const canViewHistory = ['siswa', 'guru'].includes(STA.state.user?.role);

      root.innerHTML = `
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
            <div class="stat-value-md">${enrolled ? `Terdaftar (${esc(d.sample_count)} sampel)` : 'Belum Terdaftar'}</div>
            <div class="hint">${enrolled ? 'Siap dikenali mesin absensi' : 'Rekam foto wajah terlebih dahulu'}</div>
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
                  <div class="hint">Data wajah pembanding digunakan oleh Mesin Absen Wajah sekolah saat Anda absen harian.</div>
                </div>
              </div>

              <div class="self-enrolled-box">
                <div class="self-enrolled-icon">${icon('check', 24)}</div>
                <div class="self-enrolled-content">
                  <h4 class="self-enrolled-title">Foto Wajah Sudah Terdaftar</h4>
                  <p class="self-enrolled-desc">
                    Data wajah pembanding Anda telah tersimpan dan siap dikenali secara otomatis oleh <strong>Mesin Absen Wajah Sekolah</strong> (<code>/absen</code>) tanpa perlu login kembali.
                  </p>
                  <div class="self-enrolled-meta">
                    <span class="badge badge-green">${esc(d.sample_count)} sampel tersimpan</span>
                    ${d.enrolled_at ? `<span class="hint">Diperbarui ${esc(formatDate(d.enrolled_at))}</span>` : ''}
                  </div>
                  <div class="flex-row flex-wrap gap-sm mt-md">
                    <button id="self-open-reenroll" type="button" class="btn btn-primary">${icon('camera', 16)} Perbarui / Rekam Ulang Foto Wajah</button>
                    ${canViewHistory ? `<button id="self-go-history" type="button" class="btn btn-outline">${icon('history', 16)} Lihat Riwayat Absensi</button>` : ''}
                  </div>
                </div>
              </div>
            ` : `
              <div class="toolbar">
                <div>
                  <h3 class="card-title">${reEnrollMode ? 'Perbarui Foto Wajah Pembanding' : 'Pendaftaran Foto Wajah Pembanding'}</h3>
                  <div class="hint" id="self-status-text">Ambil 1–3 sampel foto wajah Anda agar dikenali oleh mesin absensi sekolah.</div>
                </div>
                <div class="toolbar-actions">
                  <button id="self-toggle-cam" type="button" class="btn btn-primary">${icon('camera', 16)} Mulai Kamera</button>
                  ${reEnrollMode ? '<button id="self-cancel-reenroll" type="button" class="btn btn-outline btn-sm">Batal</button>' : ''}
                </div>
              </div>

              <div class="face-video-wrap">
                <video id="self-video" autoplay muted playsinline></video>
                <canvas id="self-overlay"></canvas>
                <div class="face-video-placeholder" id="self-placeholder">
                  ${icon('scan', 40)}
                  <div>Klik <strong>Mulai Kamera</strong> untuk mengambil sampel wajah, atau gunakan <strong>Unggah / Ambil Foto</strong> di bawah.</div>
                </div>
              </div>

              <div id="self-banner" class="face-result-banner hidden"></div>

              <div class="flex-row flex-wrap gap-sm mt-md">
                <button id="self-capture-sample" type="button" class="btn btn-primary" disabled>Ambil Sampel Wajah (0/3)</button>
                <button id="self-save-enroll" type="button" class="btn btn-outline" disabled>Simpan Foto Pembanding</button>
                <button id="self-upload-enroll-btn" type="button" class="btn btn-outline">${icon('upload', 16)} Unggah / Ambil Foto</button>
                <input id="self-upload-enroll-input" type="file" accept="image/*" capture="user" multiple class="hidden" />
              </div>
            `}
          </div>

          <div class="card">
            <h3 class="card-title mb-sm">Panduan Singkat</h3>
            <ol class="guide-list">
              <li>Portal ini khusus digunakan untuk mendaftarkan atau memperbarui <strong>Foto Wajah Pembanding</strong> Anda.</li>
              <li>Pastikan wajah terlihat jelas tanpa masker atau kacamata gelap dan pencahayaan cukup saat mengambil <strong>1–3 sampel foto</strong> (hadap lurus dan sedikit serong) lalu klik <strong>Simpan Foto Pembanding</strong>.</li>
              <li>Setelah foto wajah terdaftar, lakukan <strong>absensi Masuk &amp; Pulang harian</strong> secara langsung di <strong>Mesin Absen Wajah sekolah</strong> (<code>/absen</code>) tanpa perlu login kembali.</li>
            </ol>
          </div>
        </div>
      `;

      if (!showEnroll) {
        root.querySelector('#self-open-reenroll')?.addEventListener('click', () => {
          reEnrollMode = true;
          enrollSamples = [];
          loadAndRender();
        });
        root.querySelector('#self-go-history')?.addEventListener('click', () => {
          STA.navigate('face-history');
        });
        return;
      }

      const vid = root.querySelector('#self-video');
      const cvs = root.querySelector('#self-overlay');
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
            } else {
              STA.face.drawDetectionBox(cvs, vid, det, { label: 'Wajah Terdeteksi', color: '#2563EB' });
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
        loadAndRender();
      });

      capBtn.onclick = async () => {
        if (enrollSamples.length >= 3) return;
        capBtn.disabled = true;
        try {
          const det = await STA.face.detectSingleDescriptor(vid, 416);
          if (!det) {
            toast('Wajah belum terdeteksi jelas di kamera.', 'error');
            return;
          }
          enrollSamples.push(det.descriptor);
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
            body: { descriptors: enrollSamples },
          });
          toast(saved.message || 'Foto wajah pembanding berhasil disimpan', 'success');
          reEnrollMode = false;
          enrollSamples = [];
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
          for (const f of files) {
            const resDet = await STA.face.detectDescriptorFromFile(f);
            vectors.push(resDet.descriptor);
          }
          const saved = await apiFetch('/face/self/enroll', {
            method: 'POST',
            body: { descriptors: vectors },
          });
          STA.face.playChime(true);
          toast(saved.message || 'Foto wajah pembanding berhasil disimpan', 'success');
          reEnrollMode = false;
          enrollSamples = [];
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

  STA.viewsFace = {
    renderFaceAbsensi,
    renderSelfFaceAbsensi,
    renderSelfAbsensiHistory,
  };
})(window.STA);
