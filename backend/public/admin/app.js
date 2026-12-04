'use strict';

window.STA = window.STA || {};

(function (STA) {
  const { getApiUrl, setApiUrl, getToken, getUser, setSession, clearSession, apiFetch } = STA.api;
  const { esc, toast, openModal, closeModal, icon } = STA.ui;

  STA.state = {
    user: null,
    activeRoute: 'dashboard',
    pendingCount: 0,
  };

  const ADMIN_NAV = [
    { section: 'Utama' },
    { icon: 'dashboard', id: 'dashboard', title: 'Dashboard', subtitle: 'Ringkasan data & aksi cepat', render: () => STA.viewsData.renderDashboard },
    { section: 'Data Master' },
    { icon: 'graduation', id: 'siswa', title: 'Data Siswa', subtitle: 'Kelola & upload massal data siswa', render: () => STA.viewsData.renderSiswa },
    { icon: 'users', id: 'guru', title: 'Data Guru', subtitle: 'Kelola & upload massal data guru', render: () => STA.viewsData.renderGuru },
    { icon: 'layers', id: 'kelas', title: 'Data Kelas', subtitle: 'Daftar kelas & wali kelas', render: () => STA.viewsData.renderKelas },
    { icon: 'book', id: 'mapel', title: 'Mapel & Pengampu', subtitle: 'Mata pelajaran dan mapping guru', render: () => STA.viewsData.renderMapel },
    { icon: 'heart', id: 'ortu', title: 'Orang Tua', subtitle: 'Akun orang tua & penautan anak', render: () => STA.viewsData.renderOrtu },
    { section: 'Akademik & Keuangan' },
    { icon: 'scan', id: 'face-absensi', title: 'Absensi Wajah', subtitle: 'Kiosk face recognition & pendaftaran wajah', render: () => STA.viewsFace.renderFaceAbsensi },
    { icon: 'calendar', id: 'jadwal', title: 'Jadwal & Libur', subtitle: 'Generator jadwal otomatis & hari libur', render: () => STA.viewsOps.renderJadwal },
    { icon: 'megaphone', id: 'pengumuman', title: 'Pengumuman', subtitle: 'Publikasi pengumuman sekolah', render: () => STA.viewsOps.renderPengumuman },
    { icon: 'wallet', id: 'spp', title: 'Keuangan & SPP', subtitle: 'Verifikasi bukti bayar, tagihan & laporan', badgeKey: 'pending', render: () => STA.viewsOps.renderSpp },
    { section: 'Sistem' },
    { icon: 'settings', id: 'sekolah', title: 'Pengaturan Sekolah', subtitle: 'Identitas, logo, jam & lokasi GPS', render: () => STA.viewsOps.renderSekolahSettings },
  ];

  const SUPERADMIN_NAV = [
    { section: 'Admin Aplikasi' },
    { icon: 'building', id: 'superadmin-sekolah', title: 'Daftar Sekolah', subtitle: 'Kelola multi-sekolah & akun admin', render: () => STA.viewsOps.renderSuperadminSekolah },
  ];

  const KEUANGAN_NAV = [
    { section: 'Bendahara & Keuangan' },
    { icon: 'wallet', id: 'dashboard', title: 'Ringkasan Keuangan', subtitle: 'Statistik tagihan & verifikasi SPP', render: () => STA.viewsData.renderDashboard },
    { icon: 'wallet', id: 'spp', title: 'Keuangan & SPP', subtitle: 'Verifikasi bukti bayar, tagihan & laporan', badgeKey: 'pending', render: () => STA.viewsOps.renderSpp },
    { icon: 'scan', id: 'face-self', title: 'Foto Wajah Saya', subtitle: 'Rekam atau perbarui foto wajah pembanding', render: () => STA.viewsFace.renderSelfFaceAbsensi },
  ];

  const SELF_FACE_NAV = [
    { section: 'Absensi Wajah' },
    { icon: 'scan', id: 'face-self', title: 'Foto Wajah Pembanding', subtitle: 'Rekam atau perbarui foto wajah untuk mesin absensi', render: () => STA.viewsFace.renderSelfFaceAbsensi },
    { icon: 'history', id: 'face-history', title: 'Riwayat Absensi', subtitle: 'Rekap kehadiran & riwayat hasil scan mesin absensi', render: () => STA.viewsFace.renderSelfAbsensiHistory },
  ];

  const YAYASAN_NAV = [
    { section: 'Manajemen Yayasan' },
    { icon: 'dashboard', id: 'yayasan-dashboard', title: 'Dashboard Yayasan', subtitle: 'Ringkasan gabungan lintas jenjang', render: () => STA.viewsYayasan.renderYayasanDashboard },
    { icon: 'building', id: 'yayasan-sekolah', title: 'Unit Sekolah', subtitle: 'Kelola jenjang SD, SMP, SMA di bawah yayasan', render: () => STA.viewsYayasan.renderYayasanSekolah },
    { icon: 'wallet', id: 'yayasan-keuangan', title: 'Keuangan & SPP', subtitle: 'Laporan gabungan & verifikasi pembayaran unit', badgeKey: 'pending', render: () => STA.viewsYayasan.renderYayasanKeuangan },
    { icon: 'clock', id: 'yayasan-absensi', title: 'Absensi Lintas Unit', subtitle: 'Rekap kehadiran siswa & guru per jenjang', render: () => STA.viewsYayasan.renderYayasanAbsensi },
    { icon: 'shield', id: 'yayasan-akun', title: 'Akun Admin Unit', subtitle: 'Kelola akun Admin Sekolah & Keuangan tiap jenjang', render: () => STA.viewsYayasan.renderYayasanUsers },
  ];

  function isKeuanganUser(user = STA.state.user) {
    return Boolean(user && user.role === 'admin' && user.jabatan === 'keuangan');
  }

  function isYayasanUser(user = STA.state.user) {
    return Boolean(user && user.role === 'admin' && user.jabatan === 'yayasan');
  }

  function isSelfPortalUser(user = STA.state.user) {
    return Boolean(user && ['siswa', 'guru'].includes(user.role));
  }

  function getNavList() {
    if (STA.state.user?.role === 'superadmin') return SUPERADMIN_NAV;
    if (isSelfPortalUser()) return SELF_FACE_NAV;
    if (isYayasanUser()) return YAYASAN_NAV;
    if (isKeuanganUser()) return KEUANGAN_NAV;
    return ADMIN_NAV;
  }

  function buildSidebar() {
    const navEl = document.getElementById('sidebar-nav');
    const items = getNavList();
    navEl.innerHTML = items.map((item) => {
      if (item.section) return `<div class="nav-section">${esc(item.section)}</div>`;
      const itemIcon = item.icon ? icon(item.icon) : '';
      const active = item.id === STA.state.activeRoute ? 'active' : '';
      const badge = item.badgeKey === 'pending' && STA.state.pendingCount > 0
        ? `<span class="nav-pill" id="nav-pill-pending">${STA.state.pendingCount}</span>`
        : '';
      return `<button class="nav-item ${active}" data-route="${esc(item.id)}"${active ? ' aria-current="page"' : ''}><span class="nav-link">${itemIcon}<span class="nav-label">${esc(item.title)}</span></span>${badge}</button>`;
    }).join('');

    navEl.querySelectorAll('[data-route]').forEach((btn) => {
      btn.onclick = () => {
        closeMobileSidebar();
        STA.navigate(btn.dataset.route);
      };
    });
  }

  STA.updateSidebarBadges = function () {
    buildSidebar();
  };

  STA.loadSchoolHeader = async function () {
    const user = STA.state.user;
    if (!user || user.role === 'superadmin') return;
    if (isYayasanUser(user)) {
      document.getElementById('sidebar-school-name').textContent = user.yayasan || 'Yayasan';
      const logoImg = document.getElementById('sidebar-logo');
      const fallback = document.getElementById('sidebar-logo-fallback');
      if (user.sekolah_logo) {
        logoImg.src = user.sekolah_logo;
        logoImg.classList.remove('hidden');
        fallback.classList.add('hidden');
      } else {
        logoImg.classList.add('hidden');
        fallback.classList.remove('hidden');
      }
      return;
    }
    try {
      const res = await apiFetch(`/sekolah/info?sekolah_id=${encodeURIComponent(user.sekolah_id || '')}`);
      const s = res.data;
      if (!s) return;
      document.getElementById('sidebar-school-name').textContent = s.nama || 'STA Sekolah';
      const logoImg = document.getElementById('sidebar-logo');
      const fallback = document.getElementById('sidebar-logo-fallback');
      if (s.logo_url) {
        logoImg.src = s.logo_url;
        logoImg.classList.remove('hidden');
        fallback.classList.add('hidden');
      } else {
        logoImg.classList.add('hidden');
        fallback.classList.remove('hidden');
      }
    } catch {
      // Abaikan jika gagal memuat info header sekolah
    }
  };

  STA.navigate = async function (routeId) {
    if (typeof STA.activeCleanup === 'function') {
      try { STA.activeCleanup(); } catch { /* ignore */ }
      STA.activeCleanup = null;
    }
    const items = getNavList().filter((x) => x.id);
    const target = items.find((x) => x.id === routeId) || items[0];
    if (!target) return;

    STA.state.activeRoute = target.id;
    buildSidebar();
    document.getElementById('page-title').textContent = target.title;
    document.getElementById('page-subtitle').textContent = target.subtitle;

    const main = document.getElementById('main-content');
    main.innerHTML = '<div class="empty-state">Memuat halaman...</div>';
    try {
      const renderer = target.render();
      await renderer(main);
    } catch (err) {
      main.innerHTML = `<div class="alert alert-error">Gagal memuat halaman: ${esc(err.message)}</div>`;
    }
  };

  function showLogin(msg = '') {
    document.getElementById('app-shell').classList.add('hidden');
    document.getElementById('login-view').classList.remove('hidden');
    document.getElementById('login-api-url').value = getApiUrl();
    const errEl = document.getElementById('login-error');
    if (msg) {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
  }

  function showApp(user) {
    STA.state.user = user;
    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-shell').classList.remove('hidden');

    document.getElementById('user-name').textContent = user.nama || user.username;
    document.getElementById('user-username').textContent = `@${user.username}`;
    document.getElementById('user-avatar').textContent = (user.nama || user.username || 'A')[0].toUpperCase();
    document.getElementById('sidebar-user-role').textContent =
      user.role === 'superadmin'
        ? 'Admin Aplikasi'
        : user.role === 'siswa'
          ? (user.nama_kelas ? `Siswa • ${user.nama_kelas}` : 'Siswa')
          : user.role === 'guru'
            ? 'Guru'
            : (isYayasanUser(user)
                ? 'Admin Yayasan'
                : (isKeuanganUser(user) ? 'Admin Keuangan' : 'Admin Sekolah'));
    document.getElementById('api-badge').textContent = `API: ${getApiUrl().replace(/^https?:\/\//, '')}`;

    if (user.role === 'superadmin') {
      document.getElementById('sidebar-school-name').textContent = 'Multi-Sekolah';
      STA.navigate('superadmin-sekolah');
    } else if (isSelfPortalUser(user)) {
      STA.loadSchoolHeader();
      STA.navigate('face-self');
    } else if (isYayasanUser(user)) {
      STA.loadSchoolHeader();
      STA.navigate('yayasan-dashboard');
    } else {
      STA.loadSchoolHeader();
      STA.navigate(isKeuanganUser(user) ? 'spp' : 'dashboard');
    }
  }

  STA.onUnauthorized = () => {
    showLogin('Sesi berakhir. Silakan login kembali.');
  };

  function closeMobileSidebar() {
    document.getElementById('sidebar').classList.remove('open');
    document.getElementById('sidebar-backdrop').classList.add('hidden');
  }

  function bindGlobalEvents() {
    // Static placeholders (data-icon) share the same icon set as JS-rendered markup.
    document.querySelectorAll('[data-icon]').forEach((el) => {
      el.innerHTML = icon(el.dataset.icon);
    });

    document.getElementById('topbar-date').textContent =
      new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    document.getElementById('modal-close').onclick = closeModal;
    document.getElementById('modal-root').onclick = (e) => {
      if (e.target.id === 'modal-root') closeModal();
    };
    document.getElementById('sidebar-open').onclick = () => {
      document.getElementById('sidebar').classList.add('open');
      document.getElementById('sidebar-backdrop').classList.remove('hidden');
    };
    document.getElementById('sidebar-close').onclick = closeMobileSidebar;
    document.getElementById('sidebar-backdrop').onclick = closeMobileSidebar;

    document.getElementById('btn-logout').onclick = () => {
      if (typeof STA.activeCleanup === 'function') {
        try { STA.activeCleanup(); } catch { /* ignore */ }
        STA.activeCleanup = null;
      }
      clearSession();
      showLogin();
    };

    document.getElementById('btn-change-pw').onclick = () => {
      const wrap = document.createElement('form');
      wrap.className = 'form-stack';
      wrap.innerHTML = `
        <div class="form-group"><label>Password Lama *</label><input name="currentPassword" type="password" required /></div>
        <div class="form-group"><label>Password Baru * (min. 6 karakter)</label><input name="newPassword" type="password" required minlength="6" /></div>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" id="cp-cancel">Batal</button>
          <button type="submit" class="btn btn-primary">Simpan Password</button>
        </div>
      `;
      wrap.querySelector('#cp-cancel').onclick = closeModal;
      wrap.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await apiFetch('/auth/change-password', { method: 'PUT', body: Object.fromEntries(new FormData(wrap).entries()) });
          toast('Password berhasil diubah', 'success');
          closeModal();
        } catch (err) {
          toast(err.message, 'error');
        }
      };
      openModal('Ubah Password', wrap);
    };

    const pwToggle = document.getElementById('login-toggle-pw');
    const pwInput = document.getElementById('login-password');
    if (pwToggle && pwInput) {
      pwToggle.onclick = () => {
        const hidden = pwInput.type === 'password';
        pwInput.type = hidden ? 'text' : 'password';
        pwToggle.innerHTML = icon(hidden ? 'eyeOff' : 'eye');
        pwToggle.setAttribute('aria-pressed', String(hidden));
        pwToggle.setAttribute('aria-label', hidden ? 'Sembunyikan password' : 'Tampilkan password');
      };
    }

    document.getElementById('login-form').onsubmit = async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('login-error');
      errEl.classList.add('hidden');
      const btn = document.getElementById('login-submit');
      btn.disabled = true;

      const apiUrlInput = document.getElementById('login-api-url').value.trim();
      setApiUrl(apiUrlInput);

      try {
        const res = await apiFetch('/auth/login', {
          method: 'POST',
          skipAuthRedirect: true,
          body: {
            username: document.getElementById('login-username').value.trim(),
            password: document.getElementById('login-password').value,
          },
        });
        const { token, user } = res.data || {};
        if (!user || !['siswa', 'guru', 'admin', 'superadmin'].includes(user.role)) {
          throw new Error('Akun orang tua silakan gunakan aplikasi mobile.');
        }
        setSession(token, user);
        showApp(user);
      } catch (err) {
        errEl.textContent = err.message || 'Gagal login';
        errEl.classList.remove('hidden');
      } finally {
        btn.disabled = false;
      }
    };
  }

  async function boot() {
    bindGlobalEvents();
    const token = getToken();
    const cachedUser = getUser();
    if (!token || !cachedUser) {
      showLogin();
      return;
    }
    try {
      const profile = await apiFetch('/auth/profile');
      const user = profile.data || cachedUser;
      if (!['siswa', 'guru', 'admin', 'superadmin'].includes(user.role)) {
        clearSession();
        showLogin('Akun ini hanya tersedia di aplikasi mobile.');
        return;
      }
      setSession(token, user);
      showApp(user);
    } catch {
      clearSession();
      showLogin();
    }
  }

  boot();
})(window.STA);
