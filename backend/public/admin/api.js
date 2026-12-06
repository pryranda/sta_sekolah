'use strict';

window.STA = window.STA || {};

(function (STA) {
  const DEFAULT_API_FALLBACK = 'http://103.139.245.242:5001/api';
  const STORAGE_API = 'sta_admin_api_url';
  const STORAGE_TOKEN = 'sta_admin_token';
  const STORAGE_USER = 'sta_admin_user';

  function getDefaultApiUrl() {
    const loc = window.location;
    if (loc.protocol.startsWith('http') && loc.origin && loc.origin !== 'null') {
      return `${loc.origin}/api`;
    }
    return DEFAULT_API_FALLBACK;
  }

  function getApiUrl() {
    const fallback = getDefaultApiUrl();
    const saved = (localStorage.getItem(STORAGE_API) || '').trim().replace(/\/+$/, '');
    if (!saved) return fallback;
    // Otomatis perbaiki URL lama (:5001 atau http:// di halaman https://) yang gagal di balik HAProxy/reverse proxy
    if (window.location.protocol === 'https:') {
      const brokenSameHostPort = `https://${window.location.hostname}:5001/api`;
      if (saved === brokenSameHostPort || saved.startsWith('http://')) {
        localStorage.removeItem(STORAGE_API);
        return fallback;
      }
    }
    return saved;
  }

  function setApiUrl(url) {
    const clean = String(url || '').trim().replace(/\/+$/, '');
    const def = getDefaultApiUrl();
    if (clean && clean !== def) localStorage.setItem(STORAGE_API, clean);
    else localStorage.removeItem(STORAGE_API);
  }

  /** Ubah URL /uploads/... (termasuk http://IP:5001/uploads/...) agar same-origin (bebas mixed-content di HTTPS). */
  function resolveAssetUrl(raw) {
    const val = String(raw || '').trim();
    if (!val) return '';
    if (val.startsWith('data:')) return val;
    if (window.location.protocol.startsWith('http') && window.location.origin && window.location.origin !== 'null') {
      if (val.startsWith('/uploads/')) return `${window.location.origin}${val}`;
      const m = /^https?:\/\/[^/]+(\/uploads\/.+)$/i.exec(val);
      if (m) return `${window.location.origin}${m[1]}`;
    }
    return val;
  }

  function getToken() {
    return localStorage.getItem(STORAGE_TOKEN) || '';
  }

  function getUser() {
    try {
      const raw = localStorage.getItem(STORAGE_USER);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function setSession(token, user) {
    localStorage.setItem(STORAGE_TOKEN, token);
    localStorage.setItem(STORAGE_USER, JSON.stringify(user));
  }

  function clearSession() {
    localStorage.removeItem(STORAGE_TOKEN);
    localStorage.removeItem(STORAGE_USER);
  }

  async function apiFetch(path, options = {}) {
    const base = getApiUrl();
    const url = path.startsWith('http') ? path : `${base}${path.startsWith('/') ? '' : '/'}${path}`;
    const headers = new Headers(options.headers || {});
    const token = getToken();
    if (token) headers.set('Authorization', `Bearer ${token}`);

    let body = options.body;
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    if (body && typeof body === 'object' && !isForm) {
      headers.set('Content-Type', 'application/json');
      body = JSON.stringify(body);
    }

    const res = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body,
    });

    let json = null;
    const text = await res.text();
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }

    if (res.status === 401 && !options.skipAuthRedirect) {
      clearSession();
      if (typeof STA.onUnauthorized === 'function') STA.onUnauthorized();
    }

    if (!res.ok || (json && json.success === false)) {
      const err = new Error((json && json.message) || `HTTP ${res.status}`);
      err.status = res.status;
      err.payload = json;
      throw err;
    }

    return json || { success: true, data: null };
  }

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatRp(num) {
    const n = Number(num || 0);
    return 'Rp ' + n.toLocaleString('id-ID');
  }

  function formatDate(str) {
    if (!str) return '-';
    return String(str).slice(0, 10);
  }

  // Single source of truth for UI icons (Lucide-style 24px outline paths).
  const ICONS = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    userCheck: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M16 11l2 2 4-4"/>',
    graduation: '<path d="M21.42 10.92a1 1 0 0 0-.02-1.84L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.84l8.57 3.91a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
    layers: '<path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="m2 12 10 5 10-5"/><path d="m2 17 10 5 10-5"/>',
    book: '<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/>',
    heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01"/><path d="M15 9h.01"/>',
    calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M3 10h18"/>',
    megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
    wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4"/><path d="M8 6h.01"/><path d="M16 6h.01"/><path d="M8 10h.01"/><path d="M16 10h.01"/><path d="M8 14h.01"/><path d="M16 14h.01"/><path d="M12 6h.01"/><path d="M12 10h.01"/><path d="M12 14h.01"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    clock: '<path d="M12 6v6l4 2"/><circle cx="12" cy="12" r="10"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    eye: '<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M10.73 5.08a10.74 10.74 0 0 1 11.2 6.57 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-1.44 2.49"/><path d="M14.08 14.16a3 3 0 0 1-4.24-4.24"/><path d="M17.48 17.5a10.75 10.75 0 0 1-15.42-5.15 1 1 0 0 1 0-.7 10.75 10.75 0 0 1 4.45-5.14"/><path d="m2 2 20 20"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    copy: '<rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    sparkle: '<path d="M9.94 15.5a2 2 0 0 0-1.44-1.44l-6.14-1.58a.5.5 0 0 1 0-.96l6.14-1.59A2 2 0 0 0 9.94 8.5l1.58-6.14a.5.5 0 0 1 .96 0l1.59 6.14a2 2 0 0 0 1.43 1.43l6.14 1.58a.5.5 0 0 1 0 .96l-6.14 1.59a2 2 0 0 0-1.43 1.43l-1.59 6.14a.5.5 0 0 1-.96 0z"/><path d="M19 2v4"/><path d="M22 5h-4"/><path d="M4.5 20.5v-2"/><path d="M6 19.5H4.5"/>',
    menu: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  };

  function icon(name, size = 18) {
    const body = ICONS[name];
    if (!body) return '';
    const s = Number(size) || 18;
    return `<svg class="ui-icon" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  }

  // "07:00:00" or "2026-12-04T07:00:00" -> "07:00"
  function formatTime(str) {
    const m = /(\d{1,2}):(\d{2})/.exec(String(str ?? ''));
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '-';
  }

  function todayIso() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function schoolAvatarHtml(school, size = 40) {
    const s = Number(size) || 40;
    const logo = resolveAssetUrl(school && school.logo_url);
    const name = String((school && school.nama) || 'Sekolah');
    const el = document.createElement(logo ? 'img' : 'div');
    el.className = logo ? 'school-avatar' : 'school-avatar school-avatar-fallback';
    el.style.setProperty('--avatar-size', `${s}px`);
    if (logo) {
      el.src = logo;
      el.alt = name;
    } else {
      el.textContent = String((school && (school.jenjang || school.nama)) || 'S').slice(0, 3).toUpperCase();
      el.title = name;
    }
    return el.outerHTML;
  }

  function toast(message, type = 'info') {
    const root = document.getElementById('toast-root');
    if (!root) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => el.remove(), 3800);
  }

  function openModal(title, htmlOrNode, { large = false } = {}) {
    const root = document.getElementById('modal-root');
    const box = document.getElementById('modal-box');
    const titleEl = document.getElementById('modal-title');
    const bodyEl = document.getElementById('modal-body');

    box.classList.toggle('modal-lg', Boolean(large));
    titleEl.textContent = title;
    if (typeof htmlOrNode === 'string') {
      bodyEl.innerHTML = htmlOrNode;
    } else {
      bodyEl.innerHTML = '';
      bodyEl.appendChild(htmlOrNode);
    }
    root.classList.remove('hidden');
    return bodyEl;
  }

  function closeModal() {
    const root = document.getElementById('modal-root');
    root.classList.add('hidden');
    document.getElementById('modal-body').innerHTML = '';
  }

  function confirmDialog(title, message, confirmLabel = 'Ya, Lanjutkan', danger = true) {
    return new Promise((resolve) => {
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <p class="mt-0 mb-md">${esc(message)}</p>
        <div class="modal-footer">
          <button type="button" class="btn btn-outline" data-act="cancel">Batal</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok">${esc(confirmLabel)}</button>
        </div>
      `;
      wrap.querySelector('[data-act="cancel"]').onclick = () => {
        closeModal();
        resolve(false);
      };
      wrap.querySelector('[data-act="ok"]').onclick = () => {
        closeModal();
        resolve(true);
      };
      openModal(title, wrap);
    });
  }

  STA.api = {
    getDefaultApiUrl,
    getApiUrl,
    setApiUrl,
    resolveAssetUrl,
    getToken,
    getUser,
    setSession,
    clearSession,
    apiFetch,
  };
  STA.ui = {
    esc,
    formatRp,
    formatDate,
    toast,
    openModal,
    closeModal,
    confirmDialog,
    icon,
    formatTime,
    todayIso,
    schoolAvatarHtml,
  };
})(window.STA);
