'use strict';

window.STA = window.STA || {};

(function (STA) {
  const { getApiUrl, setApiUrl, resolveAssetUrl, getToken, getUser, setSession, clearSession, apiFetch } = STA.api;
  const { esc, toast, openModal, closeModal, icon } = STA.ui;

  STA.state = {
    user: null,
    activeRoute: 'dashboard',
    pendingCount: 0,
    facePendingCount: 0,
    isWaliKelas: false,
    waliKelasLabel: '',
    waliPendingCount: 0,
  };

  const ADMIN_NAV = [
    { section: 'Utama' },
    { icon: 'dashboard', id: 'dashboard', title: 'Dashboard', subtitle: 'Ringkasan data & aksi cepat', render: () => STA.viewsData.renderDashboard },
    { section: 'Data Master' },
    { icon: 'graduation', id: 'siswa', title: 'Data Siswa', subtitle: 'Kelola & upload massal data siswa', render: () => STA.viewsData.renderSiswa },
    { icon: 'users', id: 'guru', title: 'Data Guru', subtitle: 'Kelola & upload massal data guru', render: () => STA.viewsData.renderGuru },
    { icon: 'layers', id: 'kelas', title: 'Data Kelas', subtitle: 'Daftar kelas & wali kelas', render: () => STA.viewsData.renderKelas },
    { icon: 'book', id: 'mapel', title: 'Mapel & Pengajar', subtitle: 'Mata pelajaran dan mapping guru', render: () => STA.viewsData.renderMapel },
    { icon: 'heart', id: 'ortu', title: 'Orang Tua', subtitle: 'Akun orang tua & penautan anak', render: () => STA.viewsData.renderOrtu },
    { section: 'Akademik & Operasional' },
    { icon: 'scan', id: 'face-absensi', title: 'Absensi Wajah', subtitle: 'Kiosk face recognition & pendaftaran wajah', badgeKey: 'facePending', render: () => STA.viewsFace.renderFaceAbsensi },
    { icon: 'calendar', id: 'jadwal', title: 'Jadwal & Libur', subtitle: 'Generator jadwal otomatis & hari libur', render: () => STA.viewsOps.renderJadwal },
    { icon: 'megaphone', id: 'pengumuman', title: 'Pengumuman', subtitle: 'Publikasi pengumuman sekolah', render: () => STA.viewsOps.renderPengumuman },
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

  const WALI_KELAS_EXTRA_NAV = [
    { section: 'Wali Kelas' },
    { icon: 'check', id: 'face-wali-approval', title: 'Persetujuan Foto Siswa', subtitle: 'Tinjau & setujui foto wajah siswa kelas perwalian', badgeKey: 'waliPending', render: () => STA.viewsFace.renderWaliKelasFaceApproval },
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
    if (isSelfPortalUser()) {
      if (STA.state.user?.role === 'guru' && STA.state.isWaliKelas) {
        return [...WALI_KELAS_EXTRA_NAV, ...SELF_FACE_NAV];
      }
      return SELF_FACE_NAV;
    }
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
        : (item.badgeKey === 'facePending' && STA.state.facePendingCount > 0
            ? `<span class="nav-pill" id="nav-pill-face-pending">${STA.state.facePendingCount}</span>`
            : (item.badgeKey === 'waliPending' && STA.state.waliPendingCount > 0
                ? `<span class="nav-pill" id="nav-pill-wali-pending">${STA.state.waliPendingCount}</span>`
                : ''));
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

  const BRAND_KEY = 'sta_school_brand';
  const DEFAULT_LOGIN_LOGO = 'sta-logo.png';
  const DEFAULT_FAVICON = 'favicon.png';
  const DEFAULT_TITLE = 'STA Sekolah — Portal Web & Absensi Wajah';

  function getSavedBrand() {
    try {
      const raw = localStorage.getItem(BRAND_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveBrand(brand) {
    if (!brand || !brand.sekolah_id) return;
    try {
      localStorage.setItem(BRAND_KEY, JSON.stringify({
        sekolah_id: String(brand.sekolah_id),
        nama: String(brand.nama || ''),
        logo_url: String(brand.logo_url || ''),
      }));
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }

  function applyFavicon(url) {
    const fav = document.getElementById('app-favicon') || document.querySelector('link[rel="icon"]');
    if (!fav) return;
    fav.href = url || DEFAULT_FAVICON;
  }

  function applyBrandVisuals(brand) {
    const logoUrl = brand && brand.logo_url ? resolveAssetUrl(brand.logo_url) : '';
    const schoolName = brand && brand.nama ? String(brand.nama).trim() : '';

    const heroLogo = document.getElementById('login-hero-logo');
    if (heroLogo) {
      heroLogo.onerror = () => {
        heroLogo.onerror = null;
        heroLogo.src = DEFAULT_LOGIN_LOGO;
      };
      heroLogo.src = logoUrl || DEFAULT_LOGIN_LOGO;
      heroLogo.alt = schoolName ? `Logo ${schoolName}` : 'Logo Sekolah';
    }

    const heroTitle = document.getElementById('login-hero-title');
    if (heroTitle) {
      heroTitle.textContent = schoolName || 'System Informasi Sekolah';
    }

    applyFavicon(logoUrl);
    document.title = schoolName ? `${schoolName} — Portal Web & Absensi Wajah` : DEFAULT_TITLE;
  }

  function setSidebarLogo(url, altText) {
    const logoImg = document.getElementById('sidebar-logo');
    const fallback = document.getElementById('sidebar-logo-fallback');
    if (!logoImg || !fallback) return;
    const resolved = resolveAssetUrl(url);
    if (resolved) {
      logoImg.onerror = () => {
        logoImg.onerror = null;
        logoImg.classList.add('hidden');
        fallback.classList.remove('hidden');
      };
      logoImg.src = resolved;
      logoImg.alt = altText || 'Logo Sekolah';
      logoImg.classList.remove('hidden');
      fallback.classList.add('hidden');
    } else {
      logoImg.removeAttribute('src');
      logoImg.classList.add('hidden');
      fallback.classList.remove('hidden');
    }
  }

  async function refreshLoginBrand() {
    const params = new URLSearchParams(window.location.search);
    const paramSchoolId = (params.get('sekolah') || params.get('sekolah_id') || '').trim();
    const cached = getSavedBrand();
    const targetSchoolId = paramSchoolId || cached?.sekolah_id || '';

    if (cached && (!paramSchoolId || cached.sekolah_id === paramSchoolId)) {
      applyBrandVisuals(cached);
    } else {
      applyBrandVisuals(null);
    }

    if (!targetSchoolId) return;
    try {
      const res = await apiFetch(`/sekolah/info?sekolah_id=${encodeURIComponent(targetSchoolId)}`, {
        skipAuthRedirect: true,
      });
      const s = res.data;
      if (!s) return;
      const fresh = {
        sekolah_id: s.id || targetSchoolId,
        nama: s.nama || '',
        logo_url: s.logo_url || '',
      };
      saveBrand(fresh);
      applyBrandVisuals(fresh);
    } catch {
      // Tetap gunakan cache lokal / logo default jika server belum terjangkau
    }
  }

  STA.loadSchoolHeader = async function () {
    const user = STA.state.user;
    if (!user || user.role === 'superadmin') {
      setSidebarLogo('');
      applyFavicon('');
      document.title = DEFAULT_TITLE;
      return;
    }
    if (isYayasanUser(user)) {
      document.getElementById('sidebar-school-name').textContent = user.yayasan || 'Yayasan';
      setSidebarLogo(user.sekolah_logo || '', user.yayasan || 'Logo Yayasan');
      applyFavicon(user.sekolah_logo || '');
      document.title = user.yayasan ? `${user.yayasan} — Portal Web` : DEFAULT_TITLE;
      return;
    }
    try {
      const res = await apiFetch(`/sekolah/info?sekolah_id=${encodeURIComponent(user.sekolah_id || '')}`);
      const s = res.data;
      if (!s) return;
      document.getElementById('sidebar-school-name').textContent = s.nama || 'STA Sekolah';
      setSidebarLogo(s.logo_url || '', s.nama || 'Logo Sekolah');
      const brand = {
        sekolah_id: s.id || user.sekolah_id,
        nama: s.nama || '',
        logo_url: s.logo_url || '',
      };
      saveBrand(brand);
      applyBrandVisuals(brand);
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
    refreshLoginBrand();
    const errEl = document.getElementById('login-error');
    if (msg) {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
  }

  async function showApp(user) {
    STA.state.user = user;
    STA.state.isWaliKelas = false;
    STA.state.waliKelasLabel = '';
    STA.state.waliPendingCount = 0;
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
      STA.loadSchoolHeader();
      STA.navigate('superadmin-sekolah');
    } else if (isSelfPortalUser(user)) {
      STA.loadSchoolHeader();
      if (user.role === 'guru') {
        try {
          const wkRes = await apiFetch('/face/wali-kelas/roster');
          const wk = wkRes.data || {};
          if (wk.is_wali_kelas) {
            const label = (wk.kelas || []).map((k) => k.nama_kelas).filter(Boolean).join(', ');
            STA.state.isWaliKelas = true;
            STA.state.waliKelasLabel = label;
            STA.state.waliPendingCount = Number(wkRes.pending ?? 0);
            document.getElementById('sidebar-user-role').textContent = label ? `Wali Kelas • ${label}` : 'Wali Kelas';
            STA.updateSidebarBadges();
          }
        } catch {
          // Abaikan jika gagal memuat status wali kelas
        }
        STA.navigate(STA.state.isWaliKelas && STA.state.waliPendingCount > 0 ? 'face-wali-approval' : 'face-self');
      } else {
        STA.navigate('face-self');
      }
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
