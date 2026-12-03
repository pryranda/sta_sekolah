'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');

const config = require('../config');
const { query, queryOne, withTransaction } = require('../db');
const { ok, fail, asyncHandler, uuid, toNum } = require('../utils/helpers');
const { authenticate, requireRole, forbidKeuangan, forbidYayasan } = require('../middleware/auth');
const { uploadLogo } = require('../middleware/upload');
const { requireScoped } = require('../utils/tenant');
const { ensureYayasanSchema, normalizeYayasan } = require('../utils/yayasan');

const router = express.Router();

const onlySuperadmin = requireRole('superadmin');

const STRING_ATTRS = [
  'nama', 'npsn', 'gugus_sekolah', 'jenjang', 'status_sekolah', 'akreditasi',
  'yayasan', 'kepala_sekolah', 'nip_kepala_sekolah',
  'alamat', 'kecamatan', 'kabupaten_kota', 'provinsi',
  'telepon', 'email', 'website', 'logo_url',
  'jam_masuk', 'jam_pulang',
];

let _schemaReadyPromise = null;

/**
 * Memastikan kolom atribut sekolah (NPSN, gugus_sekolah, jenjang, akreditasi,
 * kepala sekolah, wilayah) tersedia di tabel `sekolah`.
 */
async function ensureSekolahAttributesSchema() {
  if (_schemaReadyPromise) return _schemaReadyPromise;

  _schemaReadyPromise = (async () => {
    const cols = await query(
      `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sekolah'`
    );
    const existing = new Set(cols.map((c) => c.COLUMN_NAME));
    const specs = [
      ['npsn', 'VARCHAR(20) DEFAULT NULL'],
      ['gugus_sekolah', 'VARCHAR(100) DEFAULT NULL'],
      ['jenjang', 'VARCHAR(30) DEFAULT NULL'],
      ['status_sekolah', 'VARCHAR(20) DEFAULT NULL'],
      ['akreditasi', 'VARCHAR(15) DEFAULT NULL'],
      ['yayasan', 'VARCHAR(150) DEFAULT NULL'],
      ['kepala_sekolah', 'VARCHAR(150) DEFAULT NULL'],
      ['nip_kepala_sekolah', 'VARCHAR(40) DEFAULT NULL'],
      ['kecamatan', 'VARCHAR(100) DEFAULT NULL'],
      ['kabupaten_kota', 'VARCHAR(100) DEFAULT NULL'],
      ['provinsi', 'VARCHAR(100) DEFAULT NULL'],
    ];
    const missing = specs.filter(([name]) => !existing.has(name));
    if (missing.length) {
      await query(
        `ALTER TABLE sekolah ${missing.map(([n, d]) => `ADD COLUMN ${n} ${d}`).join(', ')}`
      );
    }
  })().catch((err) => {
    _schemaReadyPromise = null;
    throw err;
  });

  return _schemaReadyPromise;
}

function mapSekolah(row) {
  return {
    id: row.id,
    nama: row.nama || '',
    npsn: row.npsn || '',
    gugus_sekolah: row.gugus_sekolah || '',
    jenjang: row.jenjang || '',
    status_sekolah: row.status_sekolah || '',
    akreditasi: row.akreditasi || '',
    yayasan: row.yayasan || '',
    kepala_sekolah: row.kepala_sekolah || '',
    nip_kepala_sekolah: row.nip_kepala_sekolah || '',
    alamat: row.alamat || '',
    kecamatan: row.kecamatan || '',
    kabupaten_kota: row.kabupaten_kota || '',
    provinsi: row.provinsi || '',
    telepon: row.telepon || '',
    email: row.email || '',
    website: row.website || '',
    logo_url: row.logo_url || '',
    latitude: row.latitude !== null ? String(row.latitude) : '0',
    longitude: row.longitude !== null ? String(row.longitude) : '0',
    radius_maksimal: row.radius_maksimal !== null ? String(row.radius_maksimal) : '0',
    jam_masuk: row.jam_masuk || null,
    jam_pulang: row.jam_pulang || null,
  };
}

// ====================================================================
// GET /api/sekolah/info?sekolah_id=...
// Publik (dipanggil sebelum login). Harus didefinisikan sebelum '/:id'.
// ====================================================================
router.get('/info', asyncHandler(async (req, res) => {
  await ensureSekolahAttributesSchema();
  const sekolahId = (req.query.sekolah_id || '').trim();

  if (sekolahId) {
    const row = await queryOne(`SELECT * FROM sekolah WHERE id = ? LIMIT 1`, [sekolahId]);
    if (!row) return fail(res, 'Sekolah tidak ditemukan', 404);
    return ok(res, mapSekolah(row), 'Data sekolah berhasil dimuat');
  }

  const rows = await query(`SELECT * FROM sekolah ORDER BY created_at ASC LIMIT 2`);
  if (!rows.length) return fail(res, 'Data sekolah belum tersedia', 404);
  if (rows.length > 1) {
    return fail(res, 'Parameter sekolah_id wajib diisi karena terdapat lebih dari satu sekolah', 400);
  }

  return ok(res, mapSekolah(rows[0]), 'Data sekolah berhasil dimuat');
}));

// ====================================================================
// PUT /api/sekolah/lokasi  (admin sekolah sendiri)
// ====================================================================
router.put('/lokasi', authenticate, requireRole('admin', 'superadmin'), forbidKeuangan, forbidYayasan,
  asyncHandler(async (req, res) => {
    await ensureSekolahAttributesSchema();
    const b = req.body || {};
    const sekolahId = req.user.role === 'superadmin' && b.sekolah_id
      ? b.sekolah_id
      : req.user.sekolah_id;

    const row = await requireScoped(req, res, 'sekolah', sekolahId, 'Sekolah');
    if (!row) return;

    await query(
      `UPDATE sekolah SET latitude = ?, longitude = ?, radius_maksimal = ? WHERE id = ?`,
      [
        b.latitude !== undefined ? toNum(b.latitude, row.latitude) : row.latitude,
        b.longitude !== undefined ? toNum(b.longitude, row.longitude) : row.longitude,
        b.radius_maksimal !== undefined
          ? toNum(b.radius_maksimal, row.radius_maksimal) : row.radius_maksimal,
        sekolahId,
      ]
    );

    const updated = await queryOne(`SELECT * FROM sekolah WHERE id = ?`, [sekolahId]);
    return ok(res, mapSekolah(updated), 'Lokasi sekolah berhasil diperbarui');
  })
);

// ====================================================================
// PUT /api/sekolah/info  (admin sekolah sendiri)
// ====================================================================
router.put('/info', authenticate, requireRole('admin', 'superadmin'), forbidKeuangan, forbidYayasan,
  asyncHandler(async (req, res) => {
    await ensureSekolahAttributesSchema();
    const b = req.body || {};
    const sekolahId = req.user.role === 'superadmin' && b.sekolah_id
      ? b.sekolah_id
      : req.user.sekolah_id;

    const row = await requireScoped(req, res, 'sekolah', sekolahId, 'Sekolah');
    if (!row) return;

    const sets = []; const vals = [];
    for (const f of STRING_ATTRS) {
      if (b[f] !== undefined) {
        sets.push(`${f} = ?`);
        vals.push(b[f] ? String(b[f]).trim() : null);
      }
    }
    if (!sets.length) return fail(res, 'Tidak ada data yang diubah', 400);

    vals.push(sekolahId);
    await query(`UPDATE sekolah SET ${sets.join(', ')} WHERE id = ?`, vals);

    const updated = await queryOne(`SELECT * FROM sekolah WHERE id = ?`, [sekolahId]);
    return ok(res, mapSekolah(updated), 'Profil sekolah berhasil diperbarui');
  })
);

// ====================================================================
// POST /api/sekolah/upload-logo   (multipart field: logo / file)
// ====================================================================
router.post('/upload-logo',
  authenticate,
  requireRole('admin', 'superadmin'),
  forbidKeuangan,
  uploadLogo.fields([{ name: 'logo', maxCount: 1 }, { name: 'file', maxCount: 1 }]),
  asyncHandler(async (req, res) => {
    const f = (req.files?.logo?.[0]) || (req.files?.file?.[0]);
    if (!f) return fail(res, 'File logo tidak ditemukan pada request', 400);

    const url = `${config.baseUrl}/uploads/logo/${f.filename}`;
    return ok(res, {
      url,
      path: `/uploads/logo/${f.filename}`,
      filename: f.filename,
      original_name: f.originalname,
      size: f.size,
    }, 'Logo sekolah berhasil diunggah');
  })
);

// ====================================================================
// ADMIN APLIKASI (superadmin) — kelola daftar sekolah
// ====================================================================

/** GET /api/sekolah — daftar seluruh sekolah beserta ringkasan isinya. */
router.get('/', authenticate, onlySuperadmin, asyncHandler(async (req, res) => {
  await ensureSekolahAttributesSchema();
  const rows = await query(
    `SELECT s.*,
            (SELECT COUNT(*) FROM siswa x WHERE x.sekolah_id = s.id AND x.status = 'aktif') AS jumlah_siswa,
            (SELECT COUNT(*) FROM guru  x WHERE x.sekolah_id = s.id AND x.status = 'aktif') AS jumlah_guru,
            (SELECT COUNT(*) FROM kelas x WHERE x.sekolah_id = s.id) AS jumlah_kelas,
            (SELECT COUNT(*) FROM users x WHERE x.sekolah_id = s.id AND x.role = 'admin') AS jumlah_admin
       FROM sekolah s
      ORDER BY s.nama`
  );

  const data = rows.map((r) => ({
    ...mapSekolah(r),
    jumlah_siswa: toNum(r.jumlah_siswa),
    jumlah_guru: toNum(r.jumlah_guru),
    jumlah_kelas: toNum(r.jumlah_kelas),
    jumlah_admin: toNum(r.jumlah_admin),
    created_at: r.created_at,
  }));

  return ok(res, data, 'Daftar sekolah berhasil dimuat', { count: data.length });
}));

/**
 * POST /api/sekolah — daftarkan sekolah baru sekaligus akun admin pertamanya.
 */
router.post('/', authenticate, onlySuperadmin, asyncHandler(async (req, res) => {
  await ensureSekolahAttributesSchema();
  const b = req.body || {};

  if (!b.nama || !String(b.nama).trim()) return fail(res, 'Nama sekolah wajib diisi', 400);

  const adminUsername = (b.admin_username || '').toString().trim();
  const adminPassword = String(b.admin_password || '');
  if (!adminUsername) return fail(res, 'Username admin sekolah wajib diisi', 400);
  if (adminPassword.length < 6) return fail(res, 'Password admin minimal 6 karakter', 400);

  const dupNama = await queryOne(`SELECT id FROM sekolah WHERE nama = ?`, [String(b.nama).trim()]);
  if (dupNama) return fail(res, `Sekolah "${String(b.nama).trim()}" sudah terdaftar`, 409);

  const dupUser = await queryOne(`SELECT id FROM users WHERE username = ?`, [adminUsername]);
  if (dupUser) return fail(res, `Username "${adminUsername}" sudah dipakai`, 409);

  const sekolahId = uuid();
  const userId = uuid();
  const hash = await bcrypt.hash(adminPassword, 10);
  const cleanStr = (v) => (v && String(v).trim() ? String(v).trim() : null);

  await withTransaction(async (conn) => {
    await conn.execute(
      `INSERT INTO sekolah
         (id, nama, npsn, gugus_sekolah, jenjang, status_sekolah, akreditasi,
          yayasan, kepala_sekolah, nip_kepala_sekolah,
          alamat, kecamatan, kabupaten_kota, provinsi,
          telepon, email, website, logo_url,
          latitude, longitude, radius_maksimal, jam_masuk, jam_pulang)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        sekolahId, String(b.nama).trim(),
        cleanStr(b.npsn), cleanStr(b.gugus_sekolah), cleanStr(b.jenjang),
        cleanStr(b.status_sekolah), cleanStr(b.akreditasi), cleanStr(b.yayasan),
        cleanStr(b.kepala_sekolah), cleanStr(b.nip_kepala_sekolah),
        cleanStr(b.alamat), cleanStr(b.kecamatan), cleanStr(b.kabupaten_kota),
        cleanStr(b.provinsi), cleanStr(b.telepon), cleanStr(b.email),
        cleanStr(b.website), cleanStr(b.logo_url),
        toNum(b.latitude), toNum(b.longitude), toNum(b.radius_maksimal, 150),
        cleanStr(b.jam_masuk) || '07:00:00', cleanStr(b.jam_pulang) || '13:30:00',
      ]
    );
    await conn.execute(
      `INSERT INTO users (id, sekolah_id, username, password, role, role_name, nama, email, jabatan)
       VALUES (?,?,?,?, 'admin', 'Administrator', ?, ?, 'kepala_sekolah')`,
      [userId, sekolahId, adminUsername, hash,
       cleanStr(b.admin_nama) || `Administrator ${String(b.nama).trim()}`, cleanStr(b.email)]
    );
  });

  const row = await queryOne(`SELECT * FROM sekolah WHERE id = ?`, [sekolahId]);
  return ok(res, {
    ...mapSekolah(row),
    admin: { id: userId, username: adminUsername, role: 'admin' },
  }, `Sekolah ${row.nama} berhasil didaftarkan dengan admin "${adminUsername}"`);
}));

// ====================================================================
// ADMIN APLIKASI (superadmin) — kelola akun Admin Yayasan
// Harus didefinisikan sebelum '/:id'.
// ====================================================================

/** GET /api/sekolah/yayasan/users — daftar akun Admin Yayasan & ringkasan grup yayasan. */
router.get('/yayasan/users', authenticate, onlySuperadmin, asyncHandler(async (_req, res) => {
  await Promise.all([ensureSekolahAttributesSchema(), ensureYayasanSchema()]);

  const [users, yayasanGroups, mandiri] = await Promise.all([
    query(
      `SELECT id, username, nama, email, yayasan, is_active, created_at
         FROM users
        WHERE role = 'admin' AND jabatan = 'yayasan'
        ORDER BY COALESCE(yayasan, ''), nama, username`
    ),
    query(
      `SELECT TRIM(yayasan) AS yayasan,
              COUNT(*) AS jumlah_unit,
              GROUP_CONCAT(DISTINCT NULLIF(TRIM(jenjang), '') ORDER BY jenjang SEPARATOR ', ') AS daftar_jenjang
         FROM sekolah
        WHERE yayasan IS NOT NULL AND TRIM(yayasan) <> ''
        GROUP BY TRIM(yayasan)
        ORDER BY yayasan`
    ),
    queryOne(
      `SELECT COUNT(*) AS c FROM sekolah WHERE yayasan IS NULL OR TRIM(yayasan) = ''`
    ),
  ]);

  return ok(res, {
    users,
    yayasan_groups: yayasanGroups.map((g) => ({
      yayasan: g.yayasan,
      jumlah_unit: toNum(g.jumlah_unit),
      daftar_jenjang: g.daftar_jenjang || '',
    })),
    sekolah_mandiri_count: toNum(mandiri?.c),
  }, 'Data admin yayasan berhasil dimuat');
}));

/** POST /api/sekolah/yayasan/users — buat akun Admin Yayasan baru. */
router.post('/yayasan/users', authenticate, onlySuperadmin, asyncHandler(async (req, res) => {
  await Promise.all([ensureSekolahAttributesSchema(), ensureYayasanSchema()]);
  const b = req.body || {};

  const yayasan = normalizeYayasan(b.yayasan);
  if (!yayasan) return fail(res, 'Nama Yayasan wajib diisi', 400);

  const username = String(b.username || '').trim();
  const password = String(b.password || '');
  if (!username) return fail(res, 'Username wajib diisi', 400);
  if (password.length < 6) return fail(res, 'Password minimal 6 karakter', 400);

  const dup = await queryOne(`SELECT id FROM users WHERE username = ? LIMIT 1`, [username]);
  if (dup) return fail(res, `Username "${username}" sudah dipakai`, 409);

  const id = uuid();
  const hash = await bcrypt.hash(password, 10);
  const nama = String(b.nama || '').trim() || `Admin ${yayasan}`;
  const email = normalizeYayasan(b.email);

  await query(
    `INSERT INTO users (id, sekolah_id, username, password, role, role_name, nama, email, jabatan, yayasan)
     VALUES (?, NULL, ?, ?, 'admin', 'Admin Yayasan', ?, ?, 'yayasan', ?)`,
    [id, username, hash, nama, email, yayasan]
  );

  const row = await queryOne(
    `SELECT id, username, nama, email, yayasan, is_active, created_at FROM users WHERE id = ?`,
    [id]
  );
  return ok(res, row, `Akun Admin Yayasan "${username}" berhasil dibuat untuk ${yayasan}`);
}));

/** PUT /api/sekolah/yayasan/users/:id — perbarui data/status/password Admin Yayasan. */
router.put('/yayasan/users/:id', authenticate, onlySuperadmin, asyncHandler(async (req, res) => {
  await ensureYayasanSchema();
  const row = await queryOne(
    `SELECT * FROM users WHERE id = ? AND role = 'admin' AND jabatan = 'yayasan' LIMIT 1`,
    [req.params.id]
  );
  if (!row) return fail(res, 'Akun Admin Yayasan tidak ditemukan', 404);

  const b = req.body || {};
  const sets = [];
  const vals = [];

  if (b.nama !== undefined) { sets.push('nama = ?'); vals.push(normalizeYayasan(b.nama) || row.nama); }
  if (b.email !== undefined) { sets.push('email = ?'); vals.push(normalizeYayasan(b.email)); }
  if (b.yayasan !== undefined) {
    const yayasan = normalizeYayasan(b.yayasan);
    if (!yayasan) return fail(res, 'Nama Yayasan tidak boleh kosong', 400);
    sets.push('yayasan = ?');
    vals.push(yayasan);
  }
  if (b.is_active !== undefined) {
    sets.push('is_active = ?');
    vals.push(b.is_active ? 1 : 0);
  }
  if (b.password && String(b.password).length >= 6) {
    const hash = await bcrypt.hash(String(b.password), 10);
    sets.push('password = ?');
    vals.push(hash);
  } else if (b.password) {
    return fail(res, 'Password baru minimal 6 karakter', 400);
  }

  if (!sets.length) return fail(res, 'Tidak ada data yang diubah', 400);

  vals.push(row.id);
  await query(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, vals);

  const updated = await queryOne(
    `SELECT id, username, nama, email, yayasan, is_active, created_at FROM users WHERE id = ?`,
    [row.id]
  );
  return ok(res, updated, 'Akun Admin Yayasan berhasil diperbarui');
}));

/** DELETE /api/sekolah/yayasan/users/:id — hapus akun Admin Yayasan. */
router.delete('/yayasan/users/:id', authenticate, onlySuperadmin, asyncHandler(async (req, res) => {
  await ensureYayasanSchema();
  const row = await queryOne(
    `SELECT id, username FROM users WHERE id = ? AND role = 'admin' AND jabatan = 'yayasan' LIMIT 1`,
    [req.params.id]
  );
  if (!row) return fail(res, 'Akun Admin Yayasan tidak ditemukan', 404);

  await query(`DELETE FROM users WHERE id = ?`, [row.id]);
  return ok(res, null, `Akun Admin Yayasan "${row.username}" berhasil dihapus`);
}));

/** GET /api/sekolah/:id */
router.get('/:id', authenticate, onlySuperadmin, asyncHandler(async (req, res) => {
  await ensureSekolahAttributesSchema();
  const row = await queryOne(`SELECT * FROM sekolah WHERE id = ?`, [req.params.id]);
  if (!row) return fail(res, 'Sekolah tidak ditemukan', 404);

  const admins = await query(
    `SELECT id, username, nama, email, jabatan, is_active
       FROM users WHERE sekolah_id = ? AND role = 'admin' ORDER BY username`,
    [row.id]
  );

  return ok(res, { ...mapSekolah(row), admin: admins }, 'Detail sekolah berhasil dimuat');
}));

/** PUT /api/sekolah/:id */
router.put('/:id', authenticate, onlySuperadmin, asyncHandler(async (req, res) => {
  await ensureSekolahAttributesSchema();
  const b = req.body || {};
  const row = await queryOne(`SELECT * FROM sekolah WHERE id = ?`, [req.params.id]);
  if (!row) return fail(res, 'Sekolah tidak ditemukan', 404);

  const sets = []; const vals = [];
  for (const f of STRING_ATTRS) {
    if (b[f] !== undefined) {
      sets.push(`${f} = ?`);
      vals.push(b[f] ? String(b[f]).trim() : null);
    }
  }
  for (const f of ['latitude', 'longitude', 'radius_maksimal']) {
    if (b[f] !== undefined) { sets.push(`${f} = ?`); vals.push(toNum(b[f])); }
  }
  if (!sets.length) return fail(res, 'Tidak ada data yang diubah', 400);

  vals.push(row.id);
  await query(`UPDATE sekolah SET ${sets.join(', ')} WHERE id = ?`, vals);

  const updated = await queryOne(`SELECT * FROM sekolah WHERE id = ?`, [row.id]);
  return ok(res, mapSekolah(updated), 'Sekolah berhasil diperbarui');
}));

/**
 * DELETE /api/sekolah/:id
 */
router.delete('/:id', authenticate, onlySuperadmin, asyncHandler(async (req, res) => {
  const row = await queryOne(`SELECT * FROM sekolah WHERE id = ?`, [req.params.id]);
  if (!row) return fail(res, 'Sekolah tidak ditemukan', 404);

  const konfirmasi = (req.body && req.body.konfirmasi) || '';
  if (konfirmasi !== row.nama) {
    return fail(res,
      `Penghapusan membuang seluruh data sekolah ini dan tidak dapat dibatalkan. `
      + `Kirim { "konfirmasi": "${row.nama}" } untuk melanjutkan.`, 400);
  }

  const stat = await queryOne(
    `SELECT (SELECT COUNT(*) FROM siswa WHERE sekolah_id = ?) AS siswa,
            (SELECT COUNT(*) FROM guru  WHERE sekolah_id = ?) AS guru,
            (SELECT COUNT(*) FROM users WHERE sekolah_id = ?) AS users`,
    [row.id, row.id, row.id]
  );

  await query(`DELETE FROM sekolah WHERE id = ?`, [row.id]);

  return ok(res, {
    terhapus: {
      sekolah: row.nama,
      siswa: toNum(stat?.siswa), guru: toNum(stat?.guru), akun: toNum(stat?.users),
    },
  }, `Sekolah ${row.nama} beserta seluruh datanya telah dihapus`);
}));

router.STRING_ATTRS = STRING_ATTRS;
router.ensureSekolahAttributesSchema = ensureSekolahAttributesSchema;
router.mapSekolah = mapSekolah;

module.exports = router;
module.exports.mapSekolah = mapSekolah;
