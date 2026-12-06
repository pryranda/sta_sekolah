'use strict';

window.STA = window.STA || {};

(function (STA) {
  const { apiFetch, resolveAssetUrl } = STA.api;
  const {
    esc, formatRp, formatDate, formatTime, todayIso, schoolAvatarHtml, icon,
    toast, openModal, closeModal,
  } = STA.ui;

  // ====================================================================
  // YAYASAN — DASHBOARD GABUNGAN LINTAS JENJANG
  // ====================================================================
  async function renderYayasanDashboard(root) {
    const now = new Date();
    let bulan = now.getMonth() + 1;
    let tahun = now.getFullYear();
    let tanggal = todayIso();

    root.innerHTML = `
      <div class="card">
        <div class="toolbar mb-0">
          <div>
            <h3 class="card-title">Ringkasan Gabungan Yayasan</h3>
            <div class="hint" id="yay-dash-sub">Memuat data seluruh jenjang...</div>
          </div>
          <div class="toolbar-filters form-group-end">
            <select id="yay-dash-bulan">
              ${Array.from({ length: 12 }, (_, i) => i + 1).map((m) => `<option value="${m}" ${m === bulan ? 'selected' : ''}>Bulan ${m}</option>`).join('')}
            </select>
            <input id="yay-dash-tahun" type="number" min="2020" max="2099" class="input-year" value="${tahun}" />
            <input id="yay-dash-tgl" type="date" value="${tanggal}" />
          </div>
        </div>
      </div>
      <div id="yay-dash-body" class="mt-md"><div class="empty-state">Memuat ringkasan yayasan...</div></div>
    `;

    async function load() {
      bulan = Number(root.querySelector('#yay-dash-bulan').value);
      tahun = Number(root.querySelector('#yay-dash-tahun').value);
      tanggal = root.querySelector('#yay-dash-tgl').value || todayIso();

      const res = await apiFetch(`/yayasan/overview?bulan=${bulan}&tahun=${tahun}&tanggal=${encodeURIComponent(tanggal)}`);
      const d = res.data || {};
      const r = d.ringkasan || {};
      const units = d.units || [];

      if (STA.state.pendingCount !== (r.pembayaran_pending || 0)) {
        STA.state.pendingCount = r.pembayaran_pending || 0;
        STA.updateSidebarBadges();
      }

      root.querySelector('#yay-dash-sub').textContent =
        `${d.yayasan || STA.state.user?.yayasan || 'Yayasan'} — ${units.length} unit jenjang terdaftar`;

      const body = root.querySelector('#yay-dash-body');
      body.innerHTML = `
        <div class="stats-grid">
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Unit Jenjang</div>${icon('building', 20)}</div>
            <div class="stat-value">${esc(r.total_unit ?? 0)}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Total Siswa Aktif</div>${icon('graduation', 20)}</div>
            <div class="stat-value">${esc(r.total_siswa ?? 0)}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Total Guru Aktif</div>${icon('users', 20)}</div>
            <div class="stat-value">${esc(r.total_guru ?? 0)}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Total Kelas</div>${icon('layers', 20)}</div>
            <div class="stat-value">${esc(r.total_kelas ?? 0)}</div>
          </div>
          <div class="stat-card accent">
            <div class="kpi-head"><div class="stat-label">Terbayar (Bulan ${bulan}/${tahun})</div>${icon('wallet', 20)}</div>
            <div class="stat-value-md">${esc(formatRp(r.total_terbayar))}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Tunggakan (Bulan ${bulan}/${tahun})</div>${icon('clock', 20)}</div>
            <div class="stat-value-md">${esc(formatRp(r.tunggakan))}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">SPP Pending Verifikasi</div>${icon('history', 20)}</div>
            <div class="stat-value">${esc(r.pembayaran_pending ?? 0)}</div>
          </div>
          <div class="stat-card">
            <div class="kpi-head"><div class="stat-label">Siswa &amp; Guru Hadir (${esc(tanggal)})</div>${icon('check', 20)}</div>
            <div class="stat-value-md">${esc(r.absensi_siswa_hadir ?? 0)} / ${esc(r.absensi_guru_hadir ?? 0)}</div>
          </div>
        </div>

        <div class="card">
          <div class="toolbar">
            <h3 class="card-title">Perbandingan Per Unit Jenjang</h3>
            <div class="quick-actions">
              <button class="btn btn-outline btn-sm" id="yay-go-units">Kelola Unit</button>
              <button class="btn btn-primary btn-sm" id="yay-go-spp">Laporan &amp; Verifikasi SPP</button>
            </div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Unit Sekolah</th>
                  <th>Jenjang</th>
                  <th>Siswa / Guru / Kelas</th>
                  <th>Hadir (${esc(tanggal)})</th>
                  <th>Tagihan &amp; Terbayar</th>
                  <th>Tunggakan</th>
                  <th>Pending</th>
                </tr>
              </thead>
              <tbody>
                ${units.length ? units.map((u) => {
                  const k = u.keuangan || {};
                  const a = u.absensi || {};
                  return `
                    <tr>
                      <td>
                        <div class="flex-row gap-sm">
                          ${schoolAvatarHtml(u, 38)}
                          <div>
                            <strong>${esc(u.nama)}</strong>
                            <div class="hint">${u.npsn ? `<span class="text-mono">NPSN: ${esc(u.npsn)}</span>` : ''}${u.kepala_sekolah ? ` &bull; Kepsek: ${esc(u.kepala_sekolah)}` : ''}</div>
                          </div>
                        </div>
                      </td>
                      <td><span class="badge badge-blue">${esc(u.jenjang || '-')}</span></td>
                      <td>${esc(u.jumlah_siswa)} siswa &bull; ${esc(u.jumlah_guru)} guru &bull; ${esc(u.jumlah_kelas)} kelas</td>
                      <td>Siswa: <strong>${esc(a.siswa_hadir)}</strong> &bull; Guru: <strong>${esc(a.guru_hadir)}</strong></td>
                      <td>
                        <div><strong class="text-mono">${esc(formatRp(k.total_terbayar))}</strong></div>
                        <div class="hint">dari <span class="text-mono">${esc(formatRp(k.total_nominal))}</span></div>
                      </td>
                      <td><span class="text-mono">${esc(formatRp(k.tunggakan))}</span></td>
                      <td><span class="badge ${k.pending_count > 0 ? 'badge-yellow' : 'badge-gray'}">${esc(k.pending_count || 0)}</span></td>
                    </tr>
                  `;
                }).join('') : '<tr><td colspan="7" class="empty-state">Belum ada unit sekolah dengan nama Yayasan ini.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;

      body.querySelector('#yay-go-units').onclick = () => STA.navigate('yayasan-sekolah');
      body.querySelector('#yay-go-spp').onclick = () => STA.navigate('yayasan-keuangan');
    }

    root.querySelector('#yay-dash-bulan').onchange = load;
    root.querySelector('#yay-dash-tahun').onchange = load;
    root.querySelector('#yay-dash-tgl').onchange = load;
    await load();
  }

  // ====================================================================
  // YAYASAN — KELOLA UNIT SEKOLAH (SD / SMP / SMA / DST)
  // ====================================================================
  async function renderYayasanSekolah(root) {
    const res = await apiFetch('/yayasan/sekolah');
    const rows = res.data || [];
    const yayName = STA.state.user?.yayasan || '';

    root.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <div>
            <h3 class="card-title">Unit Sekolah di Bawah ${esc(yayName)} (${rows.length})</h3>
            <div class="hint">Kelola masing-masing jenjang (SD, SMP, SMA, dll.) beserta jam &amp; identitasnya.</div>
          </div>
          <button id="btn-yay-add-unit" class="btn btn-primary">+ Tambah Unit Jenjang</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Unit Sekolah</th><th>Jenjang &amp; Atribut</th><th>Jam Sekolah</th><th>Siswa</th><th>Guru</th><th>Kelas</th><th>Aksi</th></tr></thead>
            <tbody>
              ${rows.length ? rows.map((s) => {
                const meta = [
                  s.akreditasi ? `Akreditasi ${s.akreditasi}` : '',
                  s.status_sekolah || '',
                ].filter(Boolean);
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
                      <div>
                        <span class="badge badge-blue">${esc(s.jenjang || 'Umum')}</span>
                        ${s.npsn ? `<span class="text-mono ml-xs">NPSN: ${esc(s.npsn)}</span>` : ''}
                        ${meta.length ? `<span class="ml-xs">${esc(meta.join(' • '))}</span>` : ''}
                      </div>
                      ${s.kepala_sekolah ? `<div class="hint">Kepsek: ${esc(s.kepala_sekolah)}</div>` : ''}
                    </td>
                    <td><span class="text-mono">${esc(formatTime(s.jam_masuk || '07:00'))} – ${esc(formatTime(s.jam_pulang || '13:30'))}</span></td>
                    <td>${esc(s.jumlah_siswa)}</td>
                    <td>${esc(s.jumlah_guru)}</td>
                    <td>${esc(s.jumlah_kelas)}</td>
                    <td>
                      <button class="btn btn-outline btn-sm" data-yay-edit="${esc(s.id)}">Edit Profil</button>
                    </td>
                  </tr>
                `;
              }).join('') : '<tr><td colspan="7" class="empty-state">Belum ada unit sekolah terdaftar pada yayasan ini.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    function openUnitModal(existing = null) {
      const isEdit = Boolean(existing);
      const s = existing || { yayasan: yayName, status_sekolah: 'Swasta' };
      const wrap = document.createElement('form');
      wrap.className = 'form-stack';
      wrap.innerHTML = `
        <div class="form-grid">
          ${STA.viewsOps.renderSekolahCoreFields(s, { lockYayasan: true })}
          <div class="form-group full flex-between mt-xs">
            <strong>Lokasi &amp; Radius Absensi GPS</strong>
            <button type="button" id="yay-gps-now" class="btn btn-outline btn-sm">Ambil Lokasi Browser</button>
          </div>
          <div class="form-group"><label>Latitude</label><input id="yay-lat" name="latitude" type="text" value="${esc(s.latitude || '0')}" /></div>
          <div class="form-group"><label>Longitude</label><input id="yay-lng" name="longitude" type="text" value="${esc(s.longitude || '0')}" /></div>
          <div class="form-group"><label>Radius Maksimal (meter)</label><input name="radius_maksimal" type="number" value="${esc(s.radius_maksimal || 150)}" /></div>
          ${!isEdit ? `
            <div class="form-group full mt-xs"><strong>Akun Admin Unit Sekolah Pertama</strong></div>
            <div class="form-group full"><label>Nama Admin Unit</label><input name="admin_nama" type="text" placeholder="Opsional (default: Administrator Unit)" /></div>
            <div class="form-group"><label>Username Admin Unit *</label><input name="admin_username" type="text" placeholder="Contoh: admin.smp" required /></div>
            <div class="form-group"><label>Password Admin Unit *</label><input name="admin_password" type="password" minlength="6" required /></div>
          ` : ''}
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" id="yay-unit-cancel">Batal</button>
          <button type="submit" class="btn btn-primary">${isEdit ? 'Simpan Perubahan' : 'Tambah Unit Sekolah'}</button>
        </div>
      `;

      STA.viewsOps.bindSekolahLogoControls(wrap);
      wrap.querySelector('#yay-gps-now').onclick = () => {
        if (!navigator.geolocation) return toast('Browser tidak mendukung geolocation', 'error');
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            wrap.querySelector('#yay-lat').value = pos.coords.latitude.toFixed(7);
            wrap.querySelector('#yay-lng').value = pos.coords.longitude.toFixed(7);
            toast('Koordinat GPS diambil', 'success');
          },
          (err) => toast(`Gagal mengambil lokasi: ${err.message}`, 'error')
        );
      };
      wrap.querySelector('#yay-unit-cancel').onclick = closeModal;
      wrap.onsubmit = async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(wrap).entries());
        if (body.jam_masuk && body.jam_masuk.length === 5) body.jam_masuk += ':00';
        if (body.jam_pulang && body.jam_pulang.length === 5) body.jam_pulang += ':00';
        try {
          if (isEdit) {
            await apiFetch(`/yayasan/sekolah/${s.id}`, { method: 'PUT', body });
            toast('Profil unit diperbarui', 'success');
          } else {
            await apiFetch('/yayasan/sekolah', { method: 'POST', body });
            toast('Unit sekolah berhasil ditambahkan', 'success');
          }
          closeModal();
          renderYayasanSekolah(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      openModal(isEdit ? `Edit Unit — ${s.nama}` : 'Tambah Unit Jenjang Baru', wrap);
    }

    root.querySelector('#btn-yay-add-unit').onclick = () => openUnitModal(null);
    root.querySelectorAll('[data-yay-edit]').forEach((b) => {
      b.onclick = () => {
        const s = rows.find((x) => x.id === b.dataset.yayEdit);
        if (s) openUnitModal(s);
      };
    });
  }

  // ====================================================================
  // YAYASAN — KEUANGAN & SPP LINTAS JENJANG
  // ====================================================================
  async function renderYayasanKeuangan(root) {
    const now = new Date();
    let bulan = now.getMonth() + 1;
    let tahun = now.getFullYear();
    let sekolahId = '';

    const unitsRes = await apiFetch('/yayasan/sekolah');
    const units = unitsRes.data || [];

    root.innerHTML = `
      <div class="card">
        <div class="toolbar mb-0">
          <div>
            <h3 class="card-title">Laporan Keuangan &amp; SPP Yayasan</h3>
            <div class="hint">Pantau tagihan, pemasukan, tunggakan, dan verifikasi pembayaran lintas unit.</div>
          </div>
          <div class="toolbar-filters form-group-end">
            <select id="yk-unit">
              <option value="">Semua Unit (${units.length})</option>
              ${units.map((u) => `<option value="${esc(u.id)}">${esc(u.jenjang ? `[${u.jenjang}] ` : '')}${esc(u.nama)}</option>`).join('')}
            </select>
            <select id="yk-bulan">
              ${Array.from({ length: 12 }, (_, i) => i + 1).map((m) => `<option value="${m}" ${m === bulan ? 'selected' : ''}>Bulan ${m}</option>`).join('')}
            </select>
            <input id="yk-tahun" type="number" min="2020" max="2099" class="input-year" value="${tahun}" />
          </div>
        </div>
      </div>
      <div id="yk-body" class="mt-md"><div class="empty-state">Memuat laporan keuangan...</div></div>
    `;

    async function load() {
      sekolahId = root.querySelector('#yk-unit').value;
      bulan = Number(root.querySelector('#yk-bulan').value);
      tahun = Number(root.querySelector('#yk-tahun').value);

      const q = new URLSearchParams({ bulan: String(bulan), tahun: String(tahun) });
      if (sekolahId) q.set('sekolah_id', sekolahId);

      const res = await apiFetch(`/yayasan/keuangan?${q.toString()}`);
      const d = res.data || {};
      const r = d.ringkasan || {};
      const perUnit = d.per_unit || [];
      const pending = d.pending || [];
      const topTunggakan = d.top_tunggakan || [];

      if (!sekolahId && STA.state.pendingCount !== pending.length) {
        STA.state.pendingCount = pending.length;
        STA.updateSidebarBadges();
      }

      const body = root.querySelector('#yk-body');
      body.innerHTML = `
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
            <div class="kpi-head"><div class="stat-label">Realisasi &bull; Pending</div>${icon('history', 20)}</div>
            <div class="stat-value-md">${esc(r.persentase_pembayaran ?? 0)}% &bull; ${esc(pending.length)}</div>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Rincian Per Unit Sekolah</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Unit Sekolah</th><th>Jenjang</th><th>Tagihan</th><th>Terbayar</th><th>Tunggakan</th><th>Realisasi</th><th>Pending</th></tr></thead>
              <tbody>
                ${perUnit.length ? perUnit.map((u) => `
                  <tr>
                    <td><strong>${esc(u.nama)}</strong></td>
                    <td><span class="badge badge-blue">${esc(u.jenjang || '-')}</span></td>
                    <td><span class="text-mono">${esc(formatRp(u.total_nominal))}</span> <span class="hint">(${esc(u.total_tagihan)} item)</span></td>
                    <td><strong class="text-mono">${esc(formatRp(u.total_terbayar))}</strong></td>
                    <td><span class="text-mono">${esc(formatRp(u.tunggakan))}</span></td>
                    <td>${esc(u.persentase_pembayaran ?? 0)}%</td>
                    <td><span class="badge ${u.pending_count > 0 ? 'badge-yellow' : 'badge-gray'}">${esc(u.pending_count)}</span></td>
                  </tr>
                `).join('') : '<tr><td colspan="7" class="empty-state">Belum ada data unit.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Pembayaran Menunggu Verifikasi (${pending.length})</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Unit</th><th>Siswa</th><th>Jenis &amp; Periode</th><th>Nominal</th><th>Tanggal</th><th>Bukti</th><th>Aksi</th></tr></thead>
              <tbody>
                ${pending.length ? pending.map((p) => `
                  <tr>
                    <td><span class="badge badge-blue">${esc(p.jenjang || p.nama_sekolah)}</span><div class="hint">${esc(p.nama_sekolah)}</div></td>
                    <td><strong>${esc(p.nama_siswa)}</strong><div class="hint">${esc(p.nama_kelas || '-')} &bull; Ortu: ${esc(p.nama_orang_tua || '-')}</div></td>
                    <td>${esc(p.jenis_pembayaran)}<div class="hint">${esc(p.periode_bulan)}/${esc(p.periode_tahun)}</div></td>
                    <td><strong class="text-mono">${esc(formatRp(p.jumlah_bayar))}</strong><div class="hint">${esc(p.metode_bayar || '-')}</div></td>
                    <td>${esc(formatDate(p.tanggal_bayar))}</td>
                    <td>${p.bukti_transfer_url ? `<a href="${esc(resolveAssetUrl(p.bukti_transfer_url))}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">Lihat Bukti</a>` : '<span class="hint">-</span>'}</td>
                    <td>
                      <div class="row-actions">
                        <button class="btn btn-primary btn-sm" data-yk-approve="${esc(p.id)}">Setujui</button>
                        <button class="btn btn-danger-soft btn-sm" data-yk-reject="${esc(p.id)}">Tolak</button>
                      </div>
                    </td>
                  </tr>
                `).join('') : '<tr><td colspan="7" class="empty-state">Tidak ada pembayaran menunggu verifikasi.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Top Tunggakan Siswa Lintas Unit</h3></div>
          <div class="table-wrap">
            <table>
              <thead><tr><th>Unit</th><th>Siswa</th><th>Kelas</th><th>Jumlah Tagihan</th><th>Total Tunggakan</th></tr></thead>
              <tbody>
                ${topTunggakan.length ? topTunggakan.map((t) => `
                  <tr>
                    <td><span class="badge badge-blue">${esc(t.jenjang || t.nama_sekolah)}</span></td>
                    <td><strong>${esc(t.nama)}</strong> (<span class="text-mono">${esc(t.nis || '-')}</span>)</td>
                    <td>${esc(t.nama_kelas || '-')}</td>
                    <td>${esc(t.jumlah_tagihan)}</td>
                    <td><strong class="text-mono">${esc(formatRp(t.total_tunggakan))}</strong></td>
                  </tr>
                `).join('') : '<tr><td colspan="5" class="empty-state">Tidak ada tunggakan.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;

      body.querySelectorAll('[data-yk-approve]').forEach((b) => {
        b.onclick = async () => {
          try {
            await apiFetch(`/yayasan/pembayaran/${b.dataset.ykApprove}/verify`, {
              method: 'POST',
              body: { action: 'approved' },
            });
            toast('Pembayaran disetujui', 'success');
            await load();
          } catch (err) {
            toast(err.message, 'error');
          }
        };
      });

      body.querySelectorAll('[data-yk-reject]').forEach((b) => {
        b.onclick = async () => {
          const note = window.prompt('Alasan penolakan (opsional):') || '';
          try {
            await apiFetch(`/yayasan/pembayaran/${b.dataset.ykReject}/verify`, {
              method: 'POST',
              body: { action: 'rejected', note },
            });
            toast('Pembayaran ditolak', 'info');
            await load();
          } catch (err) {
            toast(err.message, 'error');
          }
        };
      });
    }

    root.querySelector('#yk-unit').onchange = load;
    root.querySelector('#yk-bulan').onchange = load;
    root.querySelector('#yk-tahun').onchange = load;
    await load();
  }

  // ====================================================================
  // YAYASAN — ABSENSI LINTAS JENJANG
  // ====================================================================
  async function renderYayasanAbsensi(root) {
    let tanggal = todayIso();
    let sekolahId = '';
    const unitsRes = await apiFetch('/yayasan/sekolah');
    const units = unitsRes.data || [];

    root.innerHTML = `
      <div class="card">
        <div class="toolbar mb-0">
          <div>
            <h3 class="card-title">Rekap Kehadiran Lintas Jenjang</h3>
            <div class="hint">Pantau absensi siswa dan guru per unit sekolah pada tanggal tertentu.</div>
          </div>
          <div class="toolbar-filters form-group-end">
            <select id="ya-unit">
              <option value="">Semua Unit (${units.length})</option>
              ${units.map((u) => `<option value="${esc(u.id)}">${esc(u.jenjang ? `[${u.jenjang}] ` : '')}${esc(u.nama)}</option>`).join('')}
            </select>
            <input id="ya-tgl" type="date" value="${tanggal}" />
          </div>
        </div>
      </div>
      <div id="ya-body" class="mt-md"><div class="empty-state">Memuat data absensi...</div></div>
    `;

    async function load() {
      sekolahId = root.querySelector('#ya-unit').value;
      tanggal = root.querySelector('#ya-tgl').value || todayIso();
      const q = new URLSearchParams({ tanggal });
      if (sekolahId) q.set('sekolah_id', sekolahId);

      const res = await apiFetch(`/yayasan/absensi?${q.toString()}`);
      const perUnit = res.data?.per_unit || [];

      root.querySelector('#ya-body').innerHTML = `
        <div class="card">
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Unit Sekolah</th>
                  <th>Jenjang</th>
                  <th>Siswa (Hadir / Terlambat / Izin / Sakit / Alpha)</th>
                  <th>Guru (Hadir / Izin / Sakit / Alpha)</th>
                </tr>
              </thead>
              <tbody>
                ${perUnit.length ? perUnit.map((u) => `
                  <tr>
                    <td><strong>${esc(u.nama)}</strong><div class="hint">Aktif: ${esc(u.total_siswa)} siswa, ${esc(u.total_guru)} guru</div></td>
                    <td><span class="badge badge-blue">${esc(u.jenjang || '-')}</span></td>
                    <td>
                      <span class="badge badge-green">Hadir ${esc(u.siswa.hadir)}</span>
                      <span class="badge badge-yellow">Terlambat ${esc(u.siswa.terlambat)}</span>
                      <span class="badge badge-blue">Izin ${esc(u.siswa.izin)}</span>
                      <span class="badge badge-gray">Sakit ${esc(u.siswa.sakit)}</span>
                      <span class="badge badge-red">Alpha ${esc(u.siswa.alpha)}</span>
                    </td>
                    <td>
                      <span class="badge badge-green">Hadir ${esc(u.guru.hadir)}</span>
                      <span class="badge badge-blue">Izin ${esc(u.guru.izin)}</span>
                      <span class="badge badge-gray">Sakit ${esc(u.guru.sakit)}</span>
                      <span class="badge badge-red">Alpha ${esc(u.guru.alpha)}</span>
                    </td>
                  </tr>
                `).join('') : '<tr><td colspan="4" class="empty-state">Belum ada unit sekolah.</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    root.querySelector('#ya-unit').onchange = load;
    root.querySelector('#ya-tgl').onchange = load;
    await load();
  }

  // ====================================================================
  // YAYASAN — KELOLA AKUN ADMIN & KEUANGAN TIAP UNIT
  // ====================================================================
  async function renderYayasanUsers(root) {
    const [usersRes, unitsRes] = await Promise.all([
      apiFetch('/yayasan/users'),
      apiFetch('/yayasan/sekolah'),
    ]);
    const rows = usersRes.data || [];
    const units = unitsRes.data || [];

    root.innerHTML = `
      <div class="card">
        <div class="toolbar">
          <div>
            <h3 class="card-title">Akun Admin &amp; Keuangan Unit (${rows.length})</h3>
            <div class="hint">Buat atau kelola akun Admin Sekolah dan Admin Keuangan untuk tiap jenjang di bawah yayasan Anda.</div>
          </div>
          <button id="btn-yu-add" class="btn btn-primary" ${units.length ? '' : 'disabled'}>+ Tambah Akun Unit</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Nama</th><th>Username</th><th>Unit Sekolah</th><th>Peran</th><th>Status</th><th>Aksi</th></tr></thead>
            <tbody>
              ${rows.length ? rows.map((u) => `
                <tr>
                  <td><strong>${esc(u.nama || u.username)}</strong><div class="hint">${esc(u.email || '-')}</div></td>
                  <td><code>${esc(u.username)}</code></td>
                  <td><span class="badge badge-blue">${esc(u.jenjang || '-')}</span> ${esc(u.nama_sekolah)}</td>
                  <td><span class="badge ${u.jabatan === 'keuangan' ? 'badge-yellow' : 'badge-green'}">${u.jabatan === 'keuangan' ? 'Admin Keuangan' : 'Admin Sekolah'}</span></td>
                  <td><span class="badge ${u.is_active ? 'badge-green' : 'badge-gray'}">${u.is_active ? 'Aktif' : 'Nonaktif'}</span></td>
                  <td>
                    <button class="btn btn-outline btn-sm" data-yu-toggle="${esc(u.id)}">${u.is_active ? 'Nonaktifkan' : 'Aktifkan'}</button>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="6" class="empty-state">Belum ada akun unit.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;

    root.querySelector('#btn-yu-add').onclick = () => {
      const wrap = document.createElement('form');
      wrap.className = 'form-stack';
      wrap.innerHTML = `
        <div class="form-grid">
          <div class="form-group full">
            <label>Unit Sekolah *</label>
            <select name="sekolah_id" required>
              ${units.map((u) => `<option value="${esc(u.id)}">${esc(u.jenjang ? `[${u.jenjang}] ` : '')}${esc(u.nama)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group full">
            <label>Jenis Akun *</label>
            <select name="jabatan" required>
              <option value="kepala_sekolah">Admin Sekolah (Semua modul unit)</option>
              <option value="keuangan">Admin Keuangan / Bendahara (Khusus SPP &amp; laporan)</option>
            </select>
          </div>
          <div class="form-group full"><label>Nama Lengkap *</label><input name="nama" type="text" required /></div>
          <div class="form-group"><label>Username *</label><input name="username" type="text" required /></div>
          <div class="form-group"><label>Password * (min. 6 karakter)</label><input name="password" type="password" minlength="6" required /></div>
          <div class="form-group full"><label>Email</label><input name="email" type="email" /></div>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" id="yu-cancel">Batal</button>
          <button type="submit" class="btn btn-primary">Buat Akun</button>
        </div>
      `;
      wrap.querySelector('#yu-cancel').onclick = closeModal;
      wrap.onsubmit = async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(wrap).entries());
        try {
          await apiFetch('/yayasan/users', { method: 'POST', body });
          toast('Akun unit berhasil ditambahkan', 'success');
          closeModal();
          renderYayasanUsers(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      openModal('Tambah Akun Admin / Keuangan Unit', wrap);
    };

    root.querySelectorAll('[data-yu-toggle]').forEach((b) => {
      b.onclick = async () => {
        try {
          const r = await apiFetch(`/yayasan/users/${b.dataset.yuToggle}/toggle`, { method: 'PUT' });
          toast(r.message || 'Status akun diperbarui', 'success');
          renderYayasanUsers(root);
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  }

  STA.viewsYayasan = {
    renderYayasanDashboard,
    renderYayasanSekolah,
    renderYayasanKeuangan,
    renderYayasanAbsensi,
    renderYayasanUsers,
  };
})(window.STA);
