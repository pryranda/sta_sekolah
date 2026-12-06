'use strict';

window.STA = window.STA || {};

(function (STA) {
  const { apiFetch, resolveAssetUrl } = STA.api;
  const { esc, formatRp, formatDate, formatTime, icon, schoolAvatarHtml, toast, openModal, closeModal, confirmDialog } = STA.ui;

  // ====================================================================
  // JADWAL PELAJARAN & HARI LIBUR
  // ====================================================================
  async function renderJadwal(root) {
    root.innerHTML = `
      <div class="tabs">
        <button class="tab-btn active" data-tab="jadwal">Jadwal Pelajaran</button>
        <button class="tab-btn" data-tab="libur">Hari Libur</button>
      </div>
      <div id="jadwal-tab-body"></div>
    `;

    let tab = 'jadwal';
    root.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.onclick = () => {
        root.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        tab = btn.dataset.tab;
        renderTab();
      };
    });

    async function renderTab() {
      const box = root.querySelector('#jadwal-tab-body');
      if (tab === 'libur') {
        await renderHolidaysTab(box);
        return;
      }

      const [kelasRes, mapelRes, guruRes] = await Promise.all([
        apiFetch('/admin/kelas'),
        apiFetch('/admin/mapel'),
        apiFetch('/admin/guru'),
      ]);
      const kelasList = kelasRes.data || [];
      const mapelList = mapelRes.data || [];
      const guruList = guruRes.data || [];

      box.innerHTML = `
        <div class="card">
          <div class="toolbar">
            <div class="toolbar-filters">
              <select id="jdw-kelas">
                ${kelasList.length
                  ? kelasList.map((k) => `<option value="${esc(k.id)}">${esc(k.nama_kelas)} (Tingkat ${esc(k.tingkat)})</option>`).join('')
                  : '<option value="">Belum ada kelas</option>'}
              </select>
              <select id="jdw-hari">
                <option value="">Semua Hari</option>
                ${['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'].map((h) => `<option value="${h}">${h}</option>`).join('')}
              </select>
            </div>
            <div class="toolbar-actions">
              <button id="btn-jdw-config" class="btn btn-outline btn-sm">Konfigurasi Jam</button>
              <button id="btn-jdw-clear" class="btn btn-danger-soft btn-sm">Kosongkan Kelas</button>
              <button id="btn-jdw-gen" class="btn btn-primary">Generate Jadwal Otomatis</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>Hari</th><th>Jam</th><th>Mata Pelajaran</th><th>Guru</th><th>Keterangan</th><th>Aksi</th></tr>
              </thead>
              <tbody id="jdw-tbody"><tr><td colspan="6" class="empty-state">Pilih kelas...</td></tr></tbody>
            </table>
          </div>
        </div>
      `;

      const kelasSel = box.querySelector('#jdw-kelas');
      const hariSel = box.querySelector('#jdw-hari');

      async function loadJadwal() {
        const kelasId = kelasSel.value;
        const tbody = box.querySelector('#jdw-tbody');
        if (!kelasId) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Belum ada kelas tersedia.</td></tr>';
          return;
        }
        const qs = hariSel.value ? `?hari=${encodeURIComponent(hariSel.value)}` : '';
        const rows = (await apiFetch(`/admin/schedule/kelas/${kelasId}${qs}`)).data || [];
        if (!rows.length) {
          tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Jadwal kelas masih kosong. Klik "Generate Jadwal Otomatis".</td></tr>';
          return;
        }
        tbody.innerHTML = rows.map((j) => `
          <tr>
            <td><strong>${esc(j.hari)}</strong></td>
            <td><code class="text-mono">${esc(formatTime(j.jam_mulai))} - ${esc(formatTime(j.jam_selesai))}</code></td>
            <td>${esc(j.nama_mapel || j.keterangan || '-')}</td>
            <td>${esc(j.guru_nama || '-')}</td>
            <td>${j.is_manual ? '<span class="badge badge-yellow">Manual</span>' : '<span class="badge badge-gray">Otomatis</span>'}</td>
            <td>
              <div class="row-actions">
                <button class="btn btn-outline btn-sm" data-edit="${esc(j.id)}">Edit</button>
                <button class="btn btn-danger-soft btn-sm" data-del="${esc(j.id)}">Hapus</button>
              </div>
            </td>
          </tr>
        `).join('');

        tbody.querySelectorAll('[data-edit]').forEach((b) => {
          b.onclick = () => openSlotModal(rows.find((x) => x.id === b.dataset.edit), mapelList, guruList, loadJadwal);
        });
        tbody.querySelectorAll('[data-del]').forEach((b) => {
          b.onclick = async () => {
            await apiFetch(`/admin/schedule/manual/${b.dataset.del}`, { method: 'DELETE' });
            toast('Slot jadwal dihapus', 'success');
            loadJadwal();
          };
        });
      }

      kelasSel.onchange = loadJadwal;
      hariSel.onchange = loadJadwal;
      box.querySelector('#btn-jdw-config').onclick = () => openScheduleConfigModal();
      box.querySelector('#btn-jdw-gen').onclick = () => openGenerateScheduleModal(kelasList, loadJadwal);
      box.querySelector('#btn-jdw-clear').onclick = async () => {
        if (!kelasSel.value) return;
        if (!(await confirmDialog('Kosongkan Jadwal', 'Hapus seluruh jadwal untuk kelas ini?'))) return;
        await apiFetch(`/admin/schedule/kelas/${kelasSel.value}`, { method: 'DELETE' });
        toast('Jadwal kelas dikosongkan', 'success');
        loadJadwal();
      };

      await loadJadwal();
    }

    await renderTab();
  }

  function openSlotModal(slot, mapelList, guruList, onSaved) {
    const wrap = document.createElement('form');
    wrap.className = 'form-stack';
    wrap.innerHTML = `
      <div class="form-grid">
        <div class="form-group">
          <label>Jam Mulai</label>
          <input name="jam_mulai" type="time" class="text-mono" value="${esc(formatTime(slot.jam_mulai))}" required />
        </div>
        <div class="form-group">
          <label>Jam Selesai</label>
          <input name="jam_selesai" type="time" class="text-mono" value="${esc(formatTime(slot.jam_selesai))}" required />
        </div>
        <div class="form-group">
          <label>Mata Pelajaran</label>
          <select name="mapel_id">
            <option value="">-- Kosong / Upacara --</option>
            ${mapelList.map((m) => `<option value="${esc(m.id)}" ${slot.mapel_id === m.id ? 'selected' : ''}>${esc(m.nama_mapel)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Guru Pengajar</label>
          <select name="guru_id">
            <option value="">-- Belum Terisi --</option>
            ${guruList.map((g) => `<option value="${esc(g.id)}" ${slot.guru_id === g.id ? 'selected' : ''}>${esc(g.nama)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="sl-cancel">Batal</button>
        <button type="submit" class="btn btn-primary">Simpan Slot</button>
      </div>
    `;
    wrap.querySelector('#sl-cancel').onclick = closeModal;
    wrap.onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(wrap).entries());
      try {
        await apiFetch(`/admin/schedule/${slot.id}`, { method: 'PUT', body });
        toast('Slot jadwal diperbarui', 'success');
        closeModal();
        onSaved();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    openModal(`Edit Jadwal (${slot.hari})`, wrap);
  }

  async function openScheduleConfigModal() {
    const res = await apiFetch('/admin/schedule/config');
    const cfg = res.data || {};
    const wrap = document.createElement('form');
    wrap.className = 'form-stack';
    wrap.innerHTML = `
      <div class="form-grid">
        <div class="form-group"><label>Jam Mulai</label><input name="startTime" type="time" value="${esc(cfg.startTime || '07:00')}" /></div>
        <div class="form-group"><label>Durasi per Jam Pelajaran (menit)</label><input name="lessonDuration" type="number" value="${esc(cfg.lessonDuration ?? 30)}" /></div>
        <div class="form-group"><label>Jam Pulang Kelas 1-3</label><input name="endTimeLower" type="time" value="${esc(cfg.endTimeLower || '13:30')}" /></div>
        <div class="form-group"><label>Jam Pulang Kelas 4+</label><input name="endTimeUpper" type="time" value="${esc(cfg.endTimeUpper || '14:30')}" /></div>
        <div class="form-group"><label>Hari Upacara</label><input name="upacaraDay" type="text" value="${esc(cfg.upacaraDay || 'Senin')}" /></div>
        <div class="form-group"><label>Durasi Upacara (menit)</label><input name="upacaraDuration" type="number" value="${esc(cfg.upacaraDuration ?? 60)}" /></div>
        <div class="form-group full">
          <label>Jam Istirahat (JSON array)</label>
          <textarea name="breaks">${esc(JSON.stringify(cfg.breaks || []))}</textarea>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="sc-cancel">Batal</button>
        <button type="submit" class="btn btn-primary">Simpan Konfigurasi</button>
      </div>
    `;
    wrap.querySelector('#sc-cancel').onclick = closeModal;
    wrap.onsubmit = async (e) => {
      e.preventDefault();
      const raw = Object.fromEntries(new FormData(wrap).entries());
      try {
        const body = {
          startTime: raw.startTime,
          lessonDuration: Number(raw.lessonDuration || 30),
          endTimeLower: raw.endTimeLower,
          endTimeUpper: raw.endTimeUpper,
          upacaraDay: raw.upacaraDay,
          upacaraDuration: Number(raw.upacaraDuration || 60),
          breaks: JSON.parse(raw.breaks || '[]'),
        };
        await apiFetch('/admin/schedule/config', { method: 'PUT', body });
        toast('Konfigurasi jadwal disimpan', 'success');
        closeModal();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    openModal('Konfigurasi Jam Pelajaran', wrap);
  }

  function openGenerateScheduleModal(kelasList, onDone) {
    const wrap = document.createElement('form');
    wrap.className = 'form-stack';
    wrap.innerHTML = `
      <div class="form-group">
        <label>Pilih Kelas yang Akan Digenerate (tahan Ctrl/Cmd untuk pilih banyak)</label>
        <select name="kelas_ids" multiple size="5" required>
          ${kelasList.map((k) => `<option value="${esc(k.id)}" selected>${esc(k.nama_kelas)}</option>`).join('')}
        </select>
      </div>
      <div class="form-grid">
        <div class="form-group"><label>Tahun Ajaran</label><input name="tahun_ajaran" type="text" value="2026/2027" /></div>
        <div class="form-group"><label>Semester</label><select name="semester"><option value="1">1 (Ganjil)</option><option value="2">2 (Genap)</option></select></div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="gs-cancel">Batal</button>
        <button type="submit" class="btn btn-primary">Generate Jadwal</button>
      </div>
    `;
    wrap.querySelector('#gs-cancel').onclick = closeModal;
    wrap.onsubmit = async (e) => {
      e.preventDefault();
      const kelas_ids = Array.from(wrap.querySelector('[name="kelas_ids"]').selectedOptions).map((o) => o.value);
      const tahun_ajaran = wrap.querySelector('[name="tahun_ajaran"]').value.trim();
      const semester = Number(wrap.querySelector('[name="semester"]').value);
      try {
        const res = await apiFetch('/admin/schedule/generate', {
          method: 'POST',
          body: { kelas_ids, tahun_ajaran, semester },
        });
        toast(res.message || 'Jadwal berhasil dibuat', 'success');
        closeModal();
        onDone();
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    openModal('Generate Jadwal Otomatis', wrap);
  }

  async function renderHolidaysTab(box) {
    const rows = (await apiFetch('/admin/holidays')).data || [];
    box.innerHTML = `
      <div class="card">
        <div class="card-header"><h3 class="card-title">Tambah Hari Libur</h3></div>
        <form id="hol-form" class="toolbar mb-0">
          <div class="toolbar-filters">
            <input name="tanggal" type="date" required />
            <input name="keterangan" type="text" class="input-search" placeholder="Keterangan hari libur..." required />
          </div>
          <button type="submit" class="btn btn-primary">+ Tambah</button>
        </form>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Tanggal</th><th>Keterangan</th><th>Aksi</th></tr></thead>
            <tbody>
              ${rows.length ? rows.map((h) => `
                <tr>
                  <td><strong>${esc(formatDate(h.tanggal))}</strong></td>
                  <td>${esc(h.keterangan || '-')}</td>
                  <td><button class="btn btn-danger-soft btn-sm" data-del-hol="${esc(h.id)}">Hapus</button></td>
                </tr>
              `).join('') : '<tr><td colspan="3" class="empty-state">Belum ada hari libur terdaftar.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
    box.querySelector('#hol-form').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await apiFetch('/admin/holidays', { method: 'POST', body });
        toast('Hari libur ditambahkan', 'success');
        renderHolidaysTab(box);
      } catch (err) {
        toast(err.message, 'error');
      }
    };
    box.querySelectorAll('[data-del-hol]').forEach((b) => {
      b.onclick = async () => {
        await apiFetch(`/admin/holidays/${b.dataset.delHol}`, { method: 'DELETE' });
        toast('Hari libur dihapus', 'success');
        renderHolidaysTab(box);
      };
    });
  }

  // ====================================================================
  // PENGUMUMAN
  // ====================================================================
  async function renderPengumuman(root) {
    root.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <h3 class="card-title">Pengumuman Sekolah</h3>
          <button id="btn-ann-add" class="btn btn-primary">+ Buat Pengumuman</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Judul</th><th>Kategori</th><th>Prioritas</th><th>Target</th><th>Dibaca</th><th>Tanggal</th><th>Aksi</th></tr></thead>
            <tbody id="ann-tbody"><tr><td colspan="7" class="empty-state">Memuat pengumuman...</td></tr></tbody>
          </table>
        </div>
      </div>
    `;

    async function load() {
      const rows = (await apiFetch('/admin/pengumuman')).data || [];
      const tbody = root.querySelector('#ann-tbody');
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-state">Belum ada pengumuman.</td></tr>';
        return;
      }
      tbody.innerHTML = rows.map((p) => `
        <tr>
          <td><strong>${esc(p.judul)}</strong><div class="hint">${esc(String(p.isi || '').slice(0, 90))}</div></td>
          <td>${esc(p.kategori || 'umum')}</td>
          <td><span class="badge ${p.prioritas === 'tinggi' ? 'badge-red' : 'badge-blue'}">${esc(p.prioritas)}</span></td>
          <td>${esc(p.target_role || 'semua')}</td>
          <td>${esc(p.dibaca_oleh ?? 0)}</td>
          <td>${esc(formatDate(p.created_at))}</td>
          <td><button class="btn btn-danger-soft btn-sm" data-del="${esc(p.id)}">Hapus</button></td>
        </tr>
      `).join('');
      tbody.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
          if (!(await confirmDialog('Hapus Pengumuman', 'Hapus pengumuman ini?'))) return;
          await apiFetch(`/admin/pengumuman/${b.dataset.del}`, { method: 'DELETE' });
          toast('Pengumuman dihapus', 'success');
          load();
        };
      });
    }

    root.querySelector('#btn-ann-add').onclick = () => {
      const wrap = document.createElement('form');
      wrap.className = 'form-stack';
      wrap.innerHTML = `
        <div class="form-grid">
          <div class="form-group full"><label>Judul *</label><input name="judul" type="text" required /></div>
          <div class="form-group"><label>Kategori</label><input name="kategori" type="text" value="umum" /></div>
          <div class="form-group">
            <label>Prioritas</label>
            <select name="prioritas"><option value="normal">normal</option><option value="tinggi">tinggi</option><option value="rendah">rendah</option></select>
          </div>
          <div class="form-group full">
            <label>Target Role</label>
            <select name="target_role"><option value="semua">semua</option><option value="siswa">siswa</option><option value="orang_tua">orang_tua</option><option value="guru">guru</option></select>
          </div>
          <div class="form-group full"><label>Isi Pengumuman</label><textarea name="isi" rows="4"></textarea></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" id="an-cancel">Batal</button>
          <button type="submit" class="btn btn-primary">Publikasikan</button>
        </div>
      `;
      wrap.querySelector('#an-cancel').onclick = closeModal;
      wrap.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await apiFetch('/admin/pengumuman', { method: 'POST', body: Object.fromEntries(new FormData(wrap).entries()) });
          toast('Pengumuman dipublikasikan', 'success');
          closeModal();
          load();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      openModal('Buat Pengumuman Baru', wrap);
    };

    await load();
  }

  // ====================================================================
  // KEUANGAN / SPP
  // ====================================================================
  async function renderSpp(root) {
    root.innerHTML = `
      <div class="tabs">
        <button class="tab-btn active" data-tab="pending">Verifikasi Pending</button>
        <button class="tab-btn" data-tab="tagihan">Daftar Tagihan</button>
        <button class="tab-btn" data-tab="generate">Generate Tagihan</button>
        <button class="tab-btn" data-tab="jenis">Jenis Pembayaran</button>
        <button class="tab-btn" data-tab="laporan">Laporan Keuangan</button>
      </div>
      <div id="spp-tab-body"></div>
    `;

    let tab = 'pending';
    root.querySelectorAll('.tab-btn').forEach((b) => {
      b.onclick = () => {
        root.querySelectorAll('.tab-btn').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        tab = b.dataset.tab;
        renderTab();
      };
    });

    async function renderTab() {
      const box = root.querySelector('#spp-tab-body');
      if (tab === 'pending') await renderSppPending(box);
      else if (tab === 'tagihan') await renderSppTagihan(box);
      else if (tab === 'generate') await renderSppGenerate(box);
      else if (tab === 'jenis') await renderSppJenis(box);
      else await renderSppLaporan(box);
    }

    await renderTab();
  }

  async function renderSppPending(box) {
    const rows = (await apiFetch('/spp/admin/pembayaran/pending')).data || [];
    STA.state.pendingCount = rows.length;
    STA.updateSidebarBadges();

    box.innerHTML = `
      <div class="card">
        <div class="card-header"><h3 class="card-title">Pembayaran Menunggu Verifikasi (${rows.length})</h3></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Siswa</th><th>Tagihan</th><th>Jumlah Bayar</th><th>Orang Tua</th><th>Bukti</th><th>Aksi</th></tr></thead>
            <tbody>
              ${rows.length ? rows.map((p) => `
                <tr>
                  <td><strong>${esc(p.nama_siswa)}</strong><div class="hint">NIS <span class="text-mono">${esc(p.nis || '-')}</span> · ${esc(p.nama_kelas || '-')}</div></td>
                  <td>${esc(p.jenis_pembayaran)}<div class="hint">${esc(p.periode_bulan)}/${esc(p.periode_tahun)}</div></td>
                  <td><strong>${esc(formatRp(p.jumlah_bayar))}</strong><div class="hint">${esc(p.metode_bayar)}</div></td>
                  <td>${esc(p.nama_orang_tua || '-')}</td>
                  <td>${p.bukti_transfer_url ? `<a class="btn btn-outline btn-sm" href="${esc(resolveAssetUrl(p.bukti_transfer_url))}" target="_blank" rel="noopener">Lihat Bukti</a>` : '<span class="hint">-</span>'}</td>
                  <td>
                    <div class="row-actions">
                      <button class="btn btn-primary btn-sm" data-verify="approved" data-id="${esc(p.id)}">Setujui</button>
                      <button class="btn btn-danger-soft btn-sm" data-verify="rejected" data-id="${esc(p.id)}">Tolak</button>
                    </div>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="6" class="empty-state">Tidak ada pembayaran yang menunggu verifikasi.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    box.querySelectorAll('[data-verify]').forEach((btn) => {
      btn.onclick = async () => {
        const action = btn.dataset.verify;
        const note = window.prompt(action === 'approved' ? 'Catatan persetujuan (opsional):' : 'Alasan penolakan (opsional):', '') ?? null;
        if (note === null) return;
        try {
          const res = await apiFetch(`/spp/admin/pembayaran/${btn.dataset.id}/verify`, {
            method: 'POST',
            body: { action, note },
          });
          toast(res.message || 'Berhasil diverifikasi', 'success');
          renderSppPending(box);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  async function renderSppTagihan(box) {
    const kelasList = (await apiFetch('/admin/kelas')).data || [];
    const now = new Date();
    box.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <div class="toolbar-filters">
            <input id="tg-tahun" type="number" class="input-year" value="${now.getFullYear()}" />
            <select id="tg-bulan"><option value="">Semua Bulan</option>${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">Bulan ${i + 1}</option>`).join('')}</select>
            <select id="tg-status">
              <option value="">Semua Status</option>
              <option value="belum_bayar">belum_bayar</option>
              <option value="menunggu_verifikasi">menunggu_verifikasi</option>
              <option value="lunas">lunas</option>
            </select>
            <select id="tg-kelas"><option value="">Semua Kelas</option>${kelasList.map((k) => `<option value="${esc(k.id)}">${esc(k.nama_kelas)}</option>`).join('')}</select>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Siswa</th><th>Kelas</th><th>Jenis</th><th>Periode</th><th>Nominal</th><th>Status</th></tr></thead>
            <tbody id="tg-tbody"><tr><td colspan="6" class="empty-state">Memuat tagihan...</td></tr></tbody>
          </table>
        </div>
      </div>
    `;

    async function load() {
      const qs = new URLSearchParams();
      const t = box.querySelector('#tg-tahun').value;
      const b = box.querySelector('#tg-bulan').value;
      const s = box.querySelector('#tg-status').value;
      const k = box.querySelector('#tg-kelas').value;
      if (t) qs.set('tahun', t);
      if (b) qs.set('bulan', b);
      if (s) qs.set('status', s);
      if (k) qs.set('kelas_id', k);
      const rows = (await apiFetch(`/spp/admin/tagihan?${qs}`)).data || [];
      const tbody = box.querySelector('#tg-tbody');
      tbody.innerHTML = rows.length ? rows.map((r) => `
        <tr>
          <td><strong>${esc(r.nama_siswa)}</strong><div class="hint">NIS <span class="text-mono">${esc(r.nis || '-')}</span></div></td>
          <td>${esc(r.nama_kelas || '-')}</td>
          <td>${esc(r.jenis_pembayaran)}</td>
          <td>${esc(r.periode_bulan)}/${esc(r.periode_tahun)}</td>
          <td>${esc(formatRp(r.nominal_akhir))}</td>
          <td><span class="badge ${r.status === 'lunas' ? 'badge-green' : r.status === 'menunggu_verifikasi' ? 'badge-yellow' : 'badge-red'}">${esc(r.status)}</span></td>
        </tr>
      `).join('') : '<tr><td colspan="6" class="empty-state">Tidak ada tagihan.</td></tr>';
    }

    ['#tg-tahun', '#tg-bulan', '#tg-status', '#tg-kelas'].forEach((sel) => {
      box.querySelector(sel).onchange = load;
    });
    await load();
  }

  async function renderSppGenerate(box) {
    const [jenisRes, kelasRes] = await Promise.all([
      apiFetch('/spp/admin/jenis-pembayaran'),
      apiFetch('/admin/kelas'),
    ]);
    const jenisList = jenisRes.data || [];
    const kelasList = kelasRes.data || [];
    const year = new Date().getFullYear();

    box.innerHTML = `
      <div class="card">
        <div class="card-header"><h3 class="card-title">Generate Tagihan Massal (Satu Jenis Pembayaran)</h3></div>
        <form id="gen1-form" class="form-stack">
          <div class="form-grid">
            <div class="form-group">
              <label>Jenis Pembayaran *</label>
              <select name="jenis_pembayaran_id" required>
                ${jenisList.map((j) => `<option value="${esc(j.id)}">${esc(j.nama)} (${esc(formatRp(j.nominal_default))})</option>`).join('')}
              </select>
            </div>
            <div class="form-group">
              <label>Kelas (opsional, kosong = semua)</label>
              <select name="kelas_id">
                <option value="">Semua Kelas</option>
                ${kelasList.map((k) => `<option value="${esc(k.id)}">${esc(k.nama_kelas)}</option>`).join('')}
              </select>
            </div>
            <div class="form-group"><label>Tahun</label><input name="tahun" type="number" value="${year}" required /></div>
            <div class="form-group"><label>Nominal Override (opsional)</label><input name="nominal_override" type="number" placeholder="Kosong = nominal default" /></div>
            <div class="form-group"><label>Bulan Mulai</label><input name="bulan_mulai" type="number" min="1" max="12" value="1" required /></div>
            <div class="form-group"><label>Bulan Selesai</label><input name="bulan_selesai" type="number" min="1" max="12" value="12" required /></div>
          </div>
          <div><button type="submit" class="btn btn-primary" ${!jenisList.length ? 'disabled' : ''}>Generate Tagihan</button></div>
        </form>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Generate Semua Jenis Pembayaran Sekaligus</h3></div>
        <form id="genall-form" class="form-grid">
          <div class="form-group"><label>Tahun</label><input name="tahun" type="number" value="${year}" required /></div>
          <div class="form-group"><label>Bulan Mulai</label><input name="bulan_mulai" type="number" min="1" max="12" value="1" required /></div>
          <div class="form-group"><label>Bulan Selesai</label><input name="bulan_selesai" type="number" min="1" max="12" value="12" required /></div>
          <div class="form-group form-group-end"><button type="submit" class="btn btn-soft" ${!jenisList.length ? 'disabled' : ''}>Generate Semua Jenis</button></div>
        </form>
      </div>
    `;

    box.querySelector('#gen1-form').onsubmit = async (e) => {
      e.preventDefault();
      const raw = Object.fromEntries(new FormData(e.target).entries());
      const body = {
        jenis_pembayaran_id: raw.jenis_pembayaran_id,
        tahun: Number(raw.tahun),
        bulan_mulai: Number(raw.bulan_mulai),
        bulan_selesai: Number(raw.bulan_selesai),
      };
      if (raw.kelas_id) body.kelas_id = raw.kelas_id;
      if (raw.nominal_override !== '') body.nominal_override = Number(raw.nominal_override);
      try {
        const res = await apiFetch('/spp/admin/tagihan/generate-massal', { method: 'POST', body });
        toast(res.message || 'Tagihan berhasil dibuat', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    box.querySelector('#genall-form').onsubmit = async (e) => {
      e.preventDefault();
      const raw = Object.fromEntries(new FormData(e.target).entries());
      try {
        const res = await apiFetch('/spp/admin/tagihan/generate-all', {
          method: 'POST',
          body: { tahun: Number(raw.tahun), bulan_mulai: Number(raw.bulan_mulai), bulan_selesai: Number(raw.bulan_selesai) },
        });
        toast(res.message || 'Semua tagihan dibuat', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  async function renderSppJenis(box) {
    const rows = (await apiFetch('/spp/admin/jenis-pembayaran')).data || [];
    box.innerHTML = `
      <div class="card">
        <div class="card-header"><h3 class="card-title">Tambah Jenis Pembayaran</h3></div>
        <form id="jp-form" class="toolbar mb-0">
          <div class="toolbar-filters">
            <input name="nama" type="text" placeholder="Nama (mis. SPP Bulanan)" required />
            <input name="kode" type="text" class="input-code" placeholder="Kode (SPP)" />
            <input name="nominal_default" type="number" placeholder="Nominal Default" required />
            <select name="tipe"><option value="bulanan">bulanan</option><option value="tahunan">tahunan</option><option value="sekali">sekali</option></select>
          </div>
          <button type="submit" class="btn btn-primary">+ Tambah</button>
        </form>
      </div>
      <div class="card">
        <div class="table-wrap">
          <table>
            <thead><tr><th>Nama</th><th>Kode</th><th>Nominal Default</th><th>Tipe</th></tr></thead>
            <tbody>
              ${rows.length ? rows.map((j) => `
                <tr><td><strong>${esc(j.nama)}</strong></td><td><code>${esc(j.kode || '-')}</code></td><td>${esc(formatRp(j.nominal_default))}</td><td>${esc(j.tipe)}</td></tr>
              `).join('') : '<tr><td colspan="4" class="empty-state">Belum ada jenis pembayaran.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
    box.querySelector('#jp-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/spp/admin/jenis-pembayaran', { method: 'POST', body: Object.fromEntries(new FormData(e.target).entries()) });
        toast('Jenis pembayaran ditambahkan', 'success');
        renderSppJenis(box);
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  async function renderSppLaporan(box) {
    const now = new Date();
    box.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <div class="toolbar-filters">
            <select id="lap-bulan">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${i + 1 === now.getMonth() + 1 ? 'selected' : ''}>Bulan ${i + 1}</option>`).join('')}</select>
            <input id="lap-tahun" type="number" class="input-year" value="${now.getFullYear()}" />
          </div>
        </div>
        <div id="lap-body"></div>
      </div>
    `;
    async function load() {
      const b = box.querySelector('#lap-bulan').value;
      const t = box.querySelector('#lap-tahun').value;
      const d = (await apiFetch(`/spp/admin/laporan?bulan=${b}&tahun=${t}`)).data || {};
      const r = d.ringkasan || {};
      box.querySelector('#lap-body').innerHTML = `
        <div class="stats-grid">
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Total Tagihan</div>${icon('wallet', 20)}</div>
            <div class="stat-value-md">${esc(formatRp(r.total_nominal))}</div>
          </div>
          <div class="stat-card accent">
            <div class="kpi-head"><div class="stat-label">Total Terbayar</div>${icon('check', 20)}</div>
            <div class="stat-value-md">${esc(formatRp(r.total_terbayar))}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Tunggakan</div>${icon('clock', 20)}</div>
            <div class="stat-value-md">${esc(formatRp(r.tunggakan))}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Realisasi</div>${icon('dashboard', 20)}</div>
            <div class="stat-value">${esc(r.persentase_pembayaran ?? 0)}%</div>
          </div>
        </div>
        <h4 class="mt-md mb-sm">Top Tunggakan Siswa</h4>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Siswa</th><th>Kelas</th><th>Jumlah Tagihan</th><th>Total Tunggakan</th></tr></thead>
            <tbody>
              ${(d.top_tunggakan || []).length ? d.top_tunggakan.map((x) => `
                <tr><td><strong>${esc(x.nama)}</strong> (<span class="text-mono">${esc(x.nis)}</span>)</td><td>${esc(x.nama_kelas || '-')}</td><td>${esc(x.jumlah_tagihan)}</td><td>${esc(formatRp(x.total_tunggakan))}</td></tr>
              `).join('') : '<tr><td colspan="4" class="empty-state">Tidak ada tunggakan.</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    }
    box.querySelector('#lap-bulan').onchange = load;
    box.querySelector('#lap-tahun').onchange = load;
    await load();
  }

  // ====================================================================
  // HELPER FORM ATRIBUT SEKOLAH (dipakai Admin Sekolah & Superadmin)
  // ====================================================================
  const JENJANG_OPTS = ['PAUD', 'TK', 'SD', 'SMP', 'SMA', 'SMK', 'MI', 'MTs', 'MA', 'SLB'];
  const STATUS_OPTS = ['Negeri', 'Swasta'];
  const AKREDITASI_OPTS = ['A', 'B', 'C', 'Belum Terakreditasi'];

  function renderSelectOptions(options, current) {
    const cur = String(current || '').trim();
    const list = cur && !options.includes(cur) ? [cur, ...options] : options;
    return [
      '<option value="">-- Pilih --</option>',
      ...list.map((opt) => `<option value="${esc(opt)}" ${opt === cur ? 'selected' : ''}>${esc(opt)}</option>`),
    ].join('');
  }

  function renderSekolahCoreFields(s = {}, opts = {}) {
    const yayasanInput = opts.lockYayasan
      ? `<input name="yayasan" type="text" class="input-readonly" value="${esc(s.yayasan || '')}" readonly /><small class="hint">Otomatis terikat pada Yayasan Anda.</small>`
      : `<input name="yayasan" type="text" list="yayasan-suggest-list" placeholder="Kosongkan jika sekolah mandiri / tanpa yayasan" value="${esc(s.yayasan || '')}" />`;
    return `
      <div class="form-group full">
        <label>Logo Sekolah</label>
        <div class="logo-uploader">
          <img id="sch-logo-preview" class="logo-preview-img${s.logo_url ? '' : ' hidden'}" src="${esc(resolveAssetUrl(s.logo_url || ''))}" alt="Logo" />
          <div class="form-group">
            <input id="sch-logo-file" type="file" accept="image/png,image/jpeg,image/webp" class="hidden" />
            <input id="sch-logo-url" name="logo_url" type="hidden" value="${esc(s.logo_url || '')}" />
            <div class="flex-row flex-wrap gap-sm mb-xs">
              <button type="button" id="btn-sch-upload-logo" class="btn btn-soft btn-sm">${s.logo_url ? 'Ganti Logo (PNG/JPG/WEBP)' : 'Unggah Logo (PNG/JPG/WEBP)'}</button>
              <button type="button" id="btn-sch-clear-logo" class="btn btn-outline btn-sm${s.logo_url ? '' : ' hidden'}">Hapus Logo</button>
            </div>
            <div id="sch-logo-status" class="hint">${s.logo_url ? 'Logo aktif. Klik Simpan untuk menerapkan perubahan jika baru diunggah.' : 'Format PNG, JPG, atau WEBP (maks. 10 MB).'}</div>
          </div>
        </div>
      </div>
      <div class="form-group full"><label>Nama Sekolah *</label><input name="nama" type="text" value="${esc(s.nama || '')}" required /></div>
      <div class="form-group"><label>NPSN</label><input name="npsn" type="text" class="text-mono" placeholder="Contoh: 20224105" value="${esc(s.npsn || '')}" /></div>
      <div class="form-group"><label>Gugus Sekolah</label><input name="gugus_sekolah" type="text" placeholder="Contoh: Gugus I / Gugus Melati" value="${esc(s.gugus_sekolah || '')}" /></div>
      <div class="form-group"><label>Jenjang Pendidikan</label><select name="jenjang">${renderSelectOptions(JENJANG_OPTS, s.jenjang)}</select></div>
      <div class="form-group"><label>Status Sekolah</label><select name="status_sekolah">${renderSelectOptions(STATUS_OPTS, s.status_sekolah)}</select></div>
      <div class="form-group"><label>Akreditasi</label><select name="akreditasi">${renderSelectOptions(AKREDITASI_OPTS, s.akreditasi)}</select></div>
      <div class="form-group"><label>Yayasan / Penyelenggara</label>${yayasanInput}</div>
      <div class="form-group"><label>Kepala Sekolah</label><input name="kepala_sekolah" type="text" value="${esc(s.kepala_sekolah || '')}" /></div>
      <div class="form-group"><label>NIP Kepala Sekolah</label><input name="nip_kepala_sekolah" type="text" class="text-mono" value="${esc(s.nip_kepala_sekolah || '')}" /></div>
      <div class="form-group"><label>Telepon</label><input name="telepon" type="text" value="${esc(s.telepon || '')}" /></div>
      <div class="form-group"><label>Email</label><input name="email" type="email" value="${esc(s.email || '')}" /></div>
      <div class="form-group"><label>Website</label><input name="website" type="text" placeholder="https://sekolah.sch.id" value="${esc(s.website || '')}" /></div>
      <div class="form-group"><label>Kecamatan</label><input name="kecamatan" type="text" value="${esc(s.kecamatan || '')}" /></div>
      <div class="form-group"><label>Kabupaten / Kota</label><input name="kabupaten_kota" type="text" value="${esc(s.kabupaten_kota || '')}" /></div>
      <div class="form-group"><label>Provinsi</label><input name="provinsi" type="text" value="${esc(s.provinsi || '')}" /></div>
      <div class="form-group"><label>Jam Masuk</label><input name="jam_masuk" type="time" class="text-mono" value="${esc(formatTime(s.jam_masuk || '07:00'))}" /></div>
      <div class="form-group"><label>Jam Pulang</label><input name="jam_pulang" type="time" class="text-mono" value="${esc(formatTime(s.jam_pulang || '13:30'))}" /></div>
      <div class="form-group full"><label>Alamat Lengkap</label><textarea name="alamat">${esc(s.alamat || '')}</textarea></div>
    `;
  }

  function bindSekolahLogoControls(container, callbacks) {
    const onUploaded = typeof callbacks === 'function' ? callbacks : callbacks?.onUploaded;
    const onCleared = typeof callbacks === 'object' ? callbacks?.onCleared : null;
    const fileInput = container.querySelector('#sch-logo-file');
    const urlInput = container.querySelector('#sch-logo-url');
    const preview = container.querySelector('#sch-logo-preview');
    const uploadBtn = container.querySelector('#btn-sch-upload-logo');
    const clearBtn = container.querySelector('#btn-sch-clear-logo');
    const statusEl = container.querySelector('#sch-logo-status');

    const syncPreview = (url, customStatus) => {
      if (url) {
        preview.src = resolveAssetUrl(url);
        preview.classList.remove('hidden');
        clearBtn.classList.remove('hidden');
        uploadBtn.textContent = 'Ganti Logo (PNG/JPG/WEBP)';
        if (statusEl) statusEl.textContent = customStatus || 'Logo siap. Klik Simpan untuk menyimpan perubahan profil sekolah.';
      } else {
        preview.removeAttribute('src');
        preview.classList.add('hidden');
        clearBtn.classList.add('hidden');
        uploadBtn.textContent = 'Unggah Logo (PNG/JPG/WEBP)';
        if (statusEl) statusEl.textContent = customStatus || 'Format PNG, JPG, atau WEBP (maks. 10 MB).';
      }
    };

    uploadBtn.onclick = () => fileInput.click();
    clearBtn.onclick = async () => {
      urlInput.value = '';
      fileInput.value = '';
      syncPreview('');
      if (onCleared) {
        try {
          await onCleared();
          syncPreview('', 'Logo dihapus. Kembali memakai logo default.');
        } catch (err) {
          toast(err.message, 'error');
        }
      }
    };

    fileInput.onchange = async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('logo', file);
      try {
        const up = await apiFetch('/sekolah/upload-logo', { method: 'POST', body: fd });
        const url = up.data?.url || '';
        urlInput.value = url;
        syncPreview(url);
        if (onUploaded) {
          await onUploaded(url);
          syncPreview(url, 'Logo aktif dan langsung diterapkan menggantikan logo default.');
        } else {
          toast('Logo berhasil diunggah', 'success');
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        fileInput.value = '';
      }
    };
  }

  // ====================================================================
  // PENGATURAN SEKOLAH
  // ====================================================================
  async function renderSekolahSettings(root) {
    const res = await apiFetch(`/sekolah/info?sekolah_id=${encodeURIComponent(STA.state.user.sekolah_id || '')}`);
    const s = res.data || {};
    root.innerHTML = `
      <div class="card">
        <div class="card-header"><h3 class="card-title">Logo, Identitas & Atribut Sekolah</h3></div>
        <form id="set-info-form" class="form-stack">
          <div class="form-grid">
            ${renderSekolahCoreFields(s)}
          </div>
          <div><button type="submit" class="btn btn-primary">Simpan Profil Sekolah</button></div>
        </form>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Lokasi & Radius Absensi GPS</h3>
          <button type="button" id="btn-gps-now" class="btn btn-outline btn-sm">Ambil Lokasi Browser</button>
        </div>
        <form id="set-loc-form" class="form-stack">
          <div class="form-grid">
            <div class="form-group"><label>Latitude</label><input id="set-lat" name="latitude" type="text" class="text-mono" value="${esc(s.latitude || '0')}" /></div>
            <div class="form-group"><label>Longitude</label><input id="set-lng" name="longitude" type="text" class="text-mono" value="${esc(s.longitude || '0')}" /></div>
            <div class="form-group"><label>Radius Maksimal (meter)</label><input name="radius_maksimal" type="number" value="${esc(s.radius_maksimal || 150)}" /></div>
          </div>
          <div><button type="submit" class="btn btn-primary">Simpan Lokasi GPS</button></div>
        </form>
      </div>
    `;

    bindSekolahLogoControls(root, {
      onUploaded: async (url) => {
        await apiFetch('/sekolah/info', { method: 'PUT', body: { logo_url: url } });
        await STA.loadSchoolHeader();
        toast('Logo sekolah berhasil diunggah dan langsung diterapkan', 'success');
      },
      onCleared: async () => {
        await apiFetch('/sekolah/info', { method: 'PUT', body: { logo_url: '' } });
        await STA.loadSchoolHeader();
        toast('Logo sekolah dihapus (kembali ke logo default)', 'info');
      },
    });

    root.querySelector('#set-info-form').onsubmit = async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      if (body.jam_masuk && body.jam_masuk.length === 5) body.jam_masuk += ':00';
      if (body.jam_pulang && body.jam_pulang.length === 5) body.jam_pulang += ':00';
      try {
        await apiFetch('/sekolah/info', { method: 'PUT', body });
        toast('Profil sekolah disimpan', 'success');
        STA.loadSchoolHeader();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    root.querySelector('#btn-gps-now').onclick = () => {
      if (!navigator.geolocation) return toast('Browser tidak mendukung geolocation', 'error');
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          root.querySelector('#set-lat').value = pos.coords.latitude.toFixed(7);
          root.querySelector('#set-lng').value = pos.coords.longitude.toFixed(7);
          toast('Koordinat GPS diambil', 'success');
        },
        (err) => toast(`Gagal mengambil lokasi: ${err.message}`, 'error')
      );
    };

    root.querySelector('#set-loc-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        await apiFetch('/sekolah/lokasi', { method: 'PUT', body: Object.fromEntries(new FormData(e.target).entries()) });
        toast('Lokasi absensi diperbarui', 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    };
  }

  // ====================================================================
  // SUPERADMIN — KELOLA SEKOLAH & YAYASAN
  // ====================================================================
  async function renderSuperadminSekolah(root) {
    const [schRes, verRes, yayRes] = await Promise.all([
      apiFetch('/sekolah'),
      apiFetch('/app/version').catch(() => ({ data: {} })),
      apiFetch('/sekolah/yayasan/users').catch(() => ({ data: { users: [], yayasan_groups: [], sekolah_mandiri_count: 0 } })),
    ]);
    const rows = schRes.data || [];
    const ver = verRes.data || {};
    const yayData = yayRes.data || {};
    const yayUsers = yayData.users || [];
    const yayGroups = yayData.yayasan_groups || [];
    const mandiriCount = rows.filter((s) => !(s.yayasan || '').trim()).length;

    let filterGroup = '__all__';
    let searchTerm = '';

    root.innerHTML = `
      <datalist id="yayasan-suggest-list">
        ${yayGroups.map((g) => `<option value="${esc(g.yayasan)}"></option>`).join('')}
      </datalist>

      <div class="card">
        <div class="toolbar">
          <div>
            <h3 class="card-title">Daftar Sekolah Terdaftar (${rows.length})</h3>
            <div class="hint">${yayGroups.length} yayasan &bull; ${mandiriCount} sekolah mandiri (tanpa yayasan)</div>
          </div>
          <button id="btn-sa-add" class="btn btn-primary">+ Daftarkan Sekolah Baru</button>
        </div>
        <div class="toolbar mt-0">
          <div class="toolbar-filters">
            <select id="sa-filter-group">
              <option value="__all__">Semua Sekolah (${rows.length})</option>
              <option value="__mandiri__">Tanpa Yayasan / Mandiri (${mandiriCount})</option>
              ${yayGroups.map((g) => `<option value="${esc(g.yayasan)}">Yayasan: ${esc(g.yayasan)} (${esc(g.jumlah_unit)} unit)</option>`).join('')}
            </select>
            <input id="sa-filter-search" type="search" placeholder="Cari nama sekolah, NPSN, jenjang..." />
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Sekolah</th><th>Yayasan &amp; Atribut</th><th>Siswa</th><th>Guru</th><th>Kelas</th><th>Admin</th><th>Aksi</th></tr></thead>
            <tbody id="sa-school-tbody"></tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div>
            <h3 class="card-title">Akun Admin Yayasan (${yayUsers.length})</h3>
            <div class="hint">Opsional — akun untuk memantau gabungan beberapa jenjang (mis. SD, SMP, SMA) dalam satu yayasan. Sekolah tanpa yayasan tetap berjalan normal tanpa akun ini.</div>
          </div>
          <button id="btn-sa-add-yay" class="btn btn-primary">+ Tambah Admin Yayasan</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Nama</th><th>Username</th><th>Yayasan</th><th>Email</th><th>Status</th><th>Aksi</th></tr></thead>
            <tbody>
              ${yayUsers.length ? yayUsers.map((u) => `
                <tr>
                  <td><strong>${esc(u.nama || u.username)}</strong></td>
                  <td><code>${esc(u.username)}</code></td>
                  <td><span class="badge badge-blue">${esc(u.yayasan)}</span></td>
                  <td>${esc(u.email || '-')}</td>
                  <td><span class="badge ${u.is_active ? 'badge-green' : 'badge-gray'}">${u.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                  <td>
                    <div class="row-actions">
                      <button class="btn btn-outline btn-sm" data-edit-yay="${esc(u.id)}">Edit</button>
                      <button class="btn btn-danger-soft btn-sm" data-del-yay="${esc(u.id)}">Hapus</button>
                    </div>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="6" class="empty-state">Belum ada akun Admin Yayasan. Klik "+ Tambah Admin Yayasan" bila ada yayasan multi-jenjang.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Notifikasi Update Aplikasi Mobile</h3>
        </div>
        <form id="sa-ver-form" class="form-stack">
          <div class="form-grid">
            <div class="form-group"><label>Versi Terbaru (latest_version)</label><input name="latest_version" type="text" value="${esc(ver.latest_version || '1.0.0')}" required /></div>
            <div class="form-group"><label>Build Terbaru (latest_build)</label><input name="latest_build" type="number" min="1" value="${esc(ver.latest_build ?? 1)}" required /></div>
            <div class="form-group"><label>Versi Minimum (min_version)</label><input name="min_version" type="text" value="${esc(ver.min_version || '1.0.0')}" required /></div>
            <div class="form-group"><label>Build Minimum (min_build)</label><input name="min_build" type="number" min="1" value="${esc(ver.min_build ?? 1)}" required /></div>
            <div class="form-group full"><label>URL Play Store (Android)</label><input name="android_url" type="url" value="${esc(ver.android_url || '')}" /></div>
            <div class="form-group full"><label>URL App Store (iOS, opsional)</label><input name="ios_url" type="url" value="${esc(ver.ios_url || '')}" /></div>
            <div class="form-group full"><label>Catatan Update (release_notes)</label><textarea name="release_notes" placeholder="Perbaikan bug &amp; peningkatan performa...">${esc(ver.release_notes || '')}</textarea></div>
            <div class="form-group full">
              <label class="check-inline">
                <input name="force_update" type="checkbox" ${ver.force_update ? 'checked' : ''} />
                <span>Wajib Update (pengguna versi lama tidak bisa menutup dialog update)</span>
              </label>
            </div>
          </div>
          <div><button type="submit" class="btn btn-primary">Simpan Pengaturan Update</button></div>
        </form>
      </div>
    `;

    function renderSchoolTable() {
      const q = searchTerm.trim().toLowerCase();
      const filtered = rows.filter((s) => {
        const yName = (s.yayasan || '').trim();
        if (filterGroup === '__mandiri__' && yName) return false;
        if (filterGroup !== '__all__' && filterGroup !== '__mandiri__' && yName.toLowerCase() !== filterGroup.toLowerCase()) {
          return false;
        }
        if (!q) return true;
        return [s.nama, s.npsn, s.jenjang, s.yayasan, s.alamat, s.kepala_sekolah]
          .some((v) => String(v || '').toLowerCase().includes(q));
      });

      const tbody = root.querySelector('#sa-school-tbody');
      tbody.innerHTML = filtered.length ? filtered.map((s) => {
        const metaParts = [
          s.npsn ? `<span class="text-mono">NPSN: ${esc(s.npsn)}</span>` : '',
          esc(s.gugus_sekolah || ''),
          esc(s.jenjang || ''),
          s.akreditasi ? `Akreditasi ${esc(s.akreditasi)}` : '',
        ].filter(Boolean);
        const yName = (s.yayasan || '').trim();
        const yayBadge = yName
          ? `<span class="badge badge-blue mb-xs">Yayasan: ${esc(yName)}</span>`
          : `<span class="badge badge-gray mb-xs">Mandiri (Tanpa Yayasan)</span>`;
        return `
          <tr>
            <td>
              <div class="flex-row gap-sm">
                ${schoolAvatarHtml(s, 40)}
                <div>
                  <strong>${esc(s.nama)}</strong>
                  <div class="hint">${esc(s.alamat || '-')}</div>
                </div>
              </div>
            </td>
            <td>
              <div>${yayBadge}</div>
              <div>${metaParts.join(' • ') || '-'}</div>
              ${s.kepala_sekolah ? `<div class="hint">Kepsek: ${esc(s.kepala_sekolah)}</div>` : ''}
            </td>
            <td>${esc(s.jumlah_siswa)}</td>
            <td>${esc(s.jumlah_guru)}</td>
            <td>${esc(s.jumlah_kelas)}</td>
            <td>${esc(s.jumlah_admin)}</td>
            <td>
              <div class="row-actions">
                <button class="btn btn-outline btn-sm" data-edit-sch="${esc(s.id)}">Edit</button>
                <button class="btn btn-danger-soft btn-sm" data-del-sch="${esc(s.id)}">Hapus</button>
              </div>
            </td>
          </tr>
        `;
      }).join('') : '<tr><td colspan="7" class="empty-state">Tidak ada sekolah yang cocok dengan filter.</td></tr>';

      tbody.querySelectorAll('[data-edit-sch]').forEach((b) => {
        b.onclick = () => {
          const s = rows.find((x) => x.id === b.dataset.editSch);
          if (s) openSekolahModal(s);
        };
      });

      tbody.querySelectorAll('[data-del-sch]').forEach((b) => {
        b.onclick = async () => {
          const s = rows.find((x) => x.id === b.dataset.delSch);
          if (!s) return;
          const typed = window.prompt(`Ketik nama sekolah persis "${s.nama}" untuk menghapus seluruh datanya:`);
          if (typed !== s.nama) return;
          try {
            await apiFetch(`/sekolah/${s.id}`, { method: 'DELETE', body: { konfirmasi: typed } });
            toast('Sekolah dihapus', 'success');
            renderSuperadminSekolah(root);
          } catch (err) {
            toast(err.message, 'error');
          }
        };
      });
    }

    root.querySelector('#sa-filter-group').onchange = (e) => {
      filterGroup = e.target.value;
      renderSchoolTable();
    };
    root.querySelector('#sa-filter-search').oninput = (e) => {
      searchTerm = e.target.value;
      renderSchoolTable();
    };
    renderSchoolTable();

    function openYayasanUserModal(existing = null) {
      const isEdit = Boolean(existing);
      const u = existing || {};
      const wrap = document.createElement('form');
      wrap.className = 'form-stack';
      wrap.innerHTML = `
        <div class="form-grid">
          <div class="form-group full">
            <label>Nama Yayasan *</label>
            <input name="yayasan" type="text" list="yayasan-suggest-list" placeholder="Harus sama dengan kolom Yayasan di Pengaturan Sekolah" value="${esc(u.yayasan || '')}" required />
            <small class="hint">Akun ini otomatis memantau seluruh unit sekolah yang memiliki nama Yayasan yang sama.</small>
          </div>
          <div class="form-group full"><label>Nama Lengkap</label><input name="nama" type="text" placeholder="Contoh: Ketua Yayasan A" value="${esc(u.nama || '')}" /></div>
          ${!isEdit ? `<div class="form-group"><label>Username Login *</label><input name="username" type="text" placeholder="Contoh: yayasan.a" required /></div>` : ''}
          <div class="form-group ${isEdit ? 'full' : ''}"><label>${isEdit ? 'Password Baru (kosongkan jika tidak ubah)' : 'Password * (min. 6 karakter)'}</label><input name="password" type="password" ${isEdit ? '' : 'required'} minlength="6" /></div>
          <div class="form-group full"><label>Email</label><input name="email" type="email" value="${esc(u.email || '')}" /></div>
          ${isEdit ? `
            <div class="form-group full">
              <label class="check-inline">
                <input name="is_active" type="checkbox" ${u.is_active ? 'checked' : ''} />
                <span>Akun Aktif</span>
              </label>
            </div>
          ` : ''}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" id="yay-cancel">Batal</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Simpan Perubahan' : 'Buat Akun Yayasan'}</button>
        </div>
      `;
      wrap.querySelector('#yay-cancel').onclick = closeModal;
      wrap.onsubmit = async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(wrap).entries());
        if (isEdit) {
          body.is_active = Boolean(wrap.querySelector('[name="is_active"]').checked);
          if (!body.password) delete body.password;
        }
        try {
          if (isEdit) {
            await apiFetch(`/sekolah/yayasan/users/${u.id}`, { method: 'PUT', body });
            toast('Akun Admin Yayasan diperbarui', 'success');
          } else {
            await apiFetch('/sekolah/yayasan/users', { method: 'POST', body });
            toast('Akun Admin Yayasan berhasil dibuat', 'success');
          }
          closeModal();
          renderSuperadminSekolah(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      openModal(isEdit ? `Edit Admin Yayasan — ${u.username}` : 'Tambah Akun Admin Yayasan', wrap);
    }

    root.querySelector('#btn-sa-add-yay').onclick = () => openYayasanUserModal(null);
    root.querySelectorAll('[data-edit-yay]').forEach((b) => {
      b.onclick = () => {
        const u = yayUsers.find((x) => x.id === b.dataset.editYay);
        if (u) openYayasanUserModal(u);
      };
    });
    root.querySelectorAll('[data-del-yay]').forEach((b) => {
      b.onclick = async () => {
        const u = yayUsers.find((x) => x.id === b.dataset.delYay);
        if (!u) return;
        if (!window.confirm(`Hapus akun Admin Yayasan "${u.username}" (${u.yayasan})?`)) return;
        try {
          await apiFetch(`/sekolah/yayasan/users/${u.id}`, { method: 'DELETE' });
          toast('Akun Admin Yayasan dihapus', 'success');
          renderSuperadminSekolah(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });

    const verForm = root.querySelector('#sa-ver-form');
    if (verForm) {
      verForm.onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(verForm);
        const body = {
          latest_version: String(fd.get('latest_version') || '').trim(),
          latest_build: Number(fd.get('latest_build') || 1),
          min_version: String(fd.get('min_version') || '').trim(),
          min_build: Number(fd.get('min_build') || 1),
          android_url: String(fd.get('android_url') || '').trim(),
          ios_url: String(fd.get('ios_url') || '').trim(),
          release_notes: String(fd.get('release_notes') || ''),
          force_update: Boolean(verForm.querySelector('[name="force_update"]').checked),
        };
        try {
          await apiFetch('/app/version', { method: 'PUT', body });
          toast('Pengaturan versi aplikasi disimpan', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    }

    function openSekolahModal(existing = null) {
      const isEdit = Boolean(existing);
      const s = existing || {};
      const wrap = document.createElement('form');
      wrap.className = 'form-stack';
      wrap.innerHTML = `
        <div class="form-grid">
          ${renderSekolahCoreFields(s)}
          <div class="form-group full mt-xs">
            <div class="flex-between flex-wrap gap-sm">
              <strong>Lokasi & Radius Absensi GPS</strong>
              <button type="button" id="sa-gps-now" class="btn btn-outline btn-sm">Ambil Lokasi Browser</button>
            </div>
          </div>
          <div class="form-group"><label>Latitude</label><input id="sa-lat" name="latitude" type="text" class="text-mono" value="${esc(s.latitude || '0')}" /></div>
          <div class="form-group"><label>Longitude</label><input id="sa-lng" name="longitude" type="text" class="text-mono" value="${esc(s.longitude || '0')}" /></div>
          <div class="form-group"><label>Radius Maksimal (meter)</label><input name="radius_maksimal" type="number" value="${esc(s.radius_maksimal || 150)}" /></div>
          ${!isEdit ? `
            <div class="form-group full mt-sm"><strong>Akun Admin Sekolah Pertama</strong></div>
            <div class="form-group full"><label>Nama Admin Sekolah</label><input name="admin_nama" type="text" placeholder="Opsional (default: Administrator Sekolah)" /></div>
            <div class="form-group"><label>Username Admin Pertama *</label><input name="admin_username" type="text" required /></div>
            <div class="form-group"><label>Password Admin *</label><input name="admin_password" type="password" minlength="6" required /></div>
          ` : ''}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" id="sa-cancel">Batal</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Simpan Perubahan' : 'Daftarkan Sekolah'}</button>
        </div>
      `;

      bindSekolahLogoControls(wrap);
      wrap.querySelector('#sa-gps-now').onclick = () => {
        if (!navigator.geolocation) return toast('Browser tidak mendukung geolocation', 'error');
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            wrap.querySelector('#sa-lat').value = pos.coords.latitude.toFixed(7);
            wrap.querySelector('#sa-lng').value = pos.coords.longitude.toFixed(7);
            toast('Koordinat GPS diambil', 'success');
          },
          (err) => toast(`Gagal mengambil lokasi: ${err.message}`, 'error')
        );
      };
      wrap.querySelector('#sa-cancel').onclick = closeModal;
      wrap.onsubmit = async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(wrap).entries());
        if (body.jam_masuk && body.jam_masuk.length === 5) body.jam_masuk += ':00';
        if (body.jam_pulang && body.jam_pulang.length === 5) body.jam_pulang += ':00';
        try {
          if (isEdit) {
            await apiFetch(`/sekolah/${s.id}`, { method: 'PUT', body });
            toast('Data sekolah diperbarui', 'success');
          } else {
            await apiFetch('/sekolah', { method: 'POST', body });
            toast('Sekolah berhasil didaftarkan', 'success');
          }
          closeModal();
          renderSuperadminSekolah(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      openModal(isEdit ? `Edit Sekolah — ${s.nama}` : 'Daftarkan Sekolah Baru', wrap);
    }

    root.querySelector('#btn-sa-add').onclick = () => openSekolahModal(null);
  }

  STA.viewsOps = {
    renderJadwal,
    renderPengumuman,
    renderSpp,
    renderSekolahSettings,
    renderSuperadminSekolah,
    renderSekolahCoreFields,
    bindSekolahLogoControls,
  };
})(window.STA);
