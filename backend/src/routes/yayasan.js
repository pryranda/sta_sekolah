'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');

const { query, queryOne, withTransaction } = require('../db');
const {
  ok, fail, asyncHandler, uuid, toNum, todayStr, nowDateTimeStr,
} = require('../utils/helpers');
const { authenticate } = require('../middleware/auth');
const {
  ensureYayasanSchema, normalizeYayasan, isYayasanUser, getYayasanSchools, findYayasanSchool,
} = require('../utils/yayasan');
const sekolahRouter = require('./sekolah');

const { ensureSekolahAttributesSchema, mapSekolah, STRING_ATTRS } = sekolahRouter;

const router = express.Router();
router.use(authenticate);

/** Pastikan pemanggil adalah Admin Yayasan (atau Superadmin yang memilih ?yayasan=). */
async function resolveYayasan(req, res, next) {
  await Promise.all([ensureSekolahAttributesSchema(), ensureYayasanSchema()]);
  if (isYayasanUser(req.user)) {
    const name = normalizeYayasan(req.user.yayasan);
    if (!name) {
      return fail(res, 'Akun Admin Yayasan belum terikat pada nama yayasan', 403);
    }
    req.yayasanName = name;
    return next();
  }
  if (req.user.role === 'superadmin') {
    const name = normalizeYayasan(req.query.yayasan || req.body?.yayasan);
    if (!name) return fail(res, 'Parameter yayasan wajib diisi untuk Superadmin', 400);
    req.yayasanName = name;
    return next();
  }
  return fail(res, `Akses ditolak untuk role ${req.user.role}`, 403);
}

router.use(resolveYayasan);

function emptyOverview(yayasan, bulan, tahun, tanggal) {
  return {
    yayasan,
    periode: { bulan, tahun, tanggal },
    ringkasan: {
      total_unit: 0,
      total_siswa: 0,
      total_guru: 0,
      total_kelas: 0,
      total_mapel: 0,
      total_nominal: 0,
      total_terbayar: 0,
      tunggakan: 0,
      persentase_pembayaran: 0,
      pembayaran_pending: 0,
      pembayaran_bulan_ini: 0,
      absensi_siswa_hadir: 0,
      absensi_guru_hadir: 0,
    },
    units: [],
  };
}

// ====================================================================
// GET /api/yayasan/overview?bulan=&tahun=&tanggal=
// Ringkasan gabungan seluruh jenjang + breakdown per unit sekolah.
// ====================================================================
router.get('/overview', asyncHandler(async (req, res) => {
  const now = new Date();
  const bulan = toNum(req.query.bulan, now.getMonth() + 1);
  const tahun = toNum(req.query.tahun, now.getFullYear());
  const tanggal = (req.query.tanggal || todayStr()).trim().slice(0, 10);

  const units = await getYayasanSchools(req.yayasanName);
  if (!units.length) {
    return ok(res, emptyOverview(req.yayasanName, bulan, tahun, tanggal), 'Belum ada unit sekolah di yayasan ini');
  }

  const ids = units.map((u) => u.id);
  const ph = ids.map(() => '?').join(',');

  const [
    masterStats,
    tagihanStats,
    terbayarStats,
    bayarBulanStats,
    pendingStats,
    absenSiswaStats,
    absenGuruStats,
  ] = await Promise.all([
    query(
      `SELECT s.id AS sekolah_id,
              (SELECT COUNT(*) FROM siswa x WHERE x.sekolah_id = s.id AND x.status = 'aktif') AS jumlah_siswa,
              (SELECT COUNT(*) FROM guru  x WHERE x.sekolah_id = s.id AND x.status = 'aktif') AS jumlah_guru,
              (SELECT COUNT(*) FROM kelas x WHERE x.sekolah_id = s.id) AS jumlah_kelas,
              (SELECT COUNT(*) FROM mapel x WHERE x.sekolah_id = s.id) AS jumlah_mapel,
              (SELECT COUNT(*) FROM users x WHERE x.sekolah_id = s.id AND x.role = 'admin' AND COALESCE(x.jabatan, '') <> 'yayasan') AS jumlah_admin
         FROM sekolah s
        WHERE s.id IN (${ph})`,
      ids
    ),
    query(
      `SELECT sekolah_id,
              COUNT(*) AS total_tagihan,
              COALESCE(SUM(nominal_akhir), 0) AS total_nominal,
              SUM(status = 'lunas') AS lunas
         FROM tagihan
        WHERE sekolah_id IN (${ph})
          AND periode_bulan = ? AND periode_tahun = ? AND status <> 'batal'
        GROUP BY sekolah_id`,
      [...ids, bulan, tahun]
    ),
    query(
      `SELECT p.sekolah_id,
              COALESCE(SUM(p.jumlah_bayar), 0) AS total_terbayar
         FROM pembayaran p
         JOIN tagihan t ON t.id = p.tagihan_id
        WHERE p.sekolah_id IN (${ph})
          AND p.status = 'approved'
          AND t.periode_bulan = ? AND t.periode_tahun = ? AND t.status <> 'batal'
        GROUP BY p.sekolah_id`,
      [...ids, bulan, tahun]
    ),
    query(
      `SELECT sekolah_id,
              COUNT(*) AS total_pembayaran,
              COALESCE(SUM(jumlah_bayar), 0) AS total_terima
         FROM pembayaran
        WHERE sekolah_id IN (${ph})
          AND status = 'approved'
          AND MONTH(tanggal_bayar) = ? AND YEAR(tanggal_bayar) = ?
        GROUP BY sekolah_id`,
      [...ids, bulan, tahun]
    ),
    query(
      `SELECT sekolah_id, COUNT(*) AS c
         FROM pembayaran
        WHERE sekolah_id IN (${ph}) AND status = 'pending'
        GROUP BY sekolah_id`,
      ids
    ),
    query(
      `SELECT s.sekolah_id,
              SUM(a.status IN ('hadir', 'terlambat')) AS hadir,
              SUM(a.status = 'izin') AS izin,
              SUM(a.status = 'sakit') AS sakit,
              SUM(a.status = 'alpha') AS alpha
         FROM absensi a
         JOIN siswa s ON s.id = a.siswa_id
        WHERE s.sekolah_id IN (${ph}) AND a.tanggal = ?
        GROUP BY s.sekolah_id`,
      [...ids, tanggal]
    ),
    query(
      `SELECT g.sekolah_id,
              SUM(ag.status = 'hadir') AS hadir,
              SUM(ag.status = 'izin') AS izin,
              SUM(ag.status = 'sakit') AS sakit,
              SUM(ag.status = 'alpha') AS alpha
         FROM absensi_guru ag
         JOIN guru g ON g.id = ag.guru_id
        WHERE g.sekolah_id IN (${ph}) AND ag.tanggal = ?
        GROUP BY g.sekolah_id`,
      [...ids, tanggal]
    ),
  ]);

  const byId = (rows) => new Map(rows.map((r) => [r.sekolah_id, r]));
  const mMap = byId(masterStats);
  const tMap = byId(tagihanStats);
  const tbMap = byId(terbayarStats);
  const bbMap = byId(bayarBulanStats);
  const pMap = byId(pendingStats);
  const asMap = byId(absenSiswaStats);
  const agMap = byId(absenGuruStats);

  const enrichedUnits = units.map((u) => {
    const m = mMap.get(u.id) || {};
    const t = tMap.get(u.id) || {};
    const tb = tbMap.get(u.id) || {};
    const bb = bbMap.get(u.id) || {};
    const p = pMap.get(u.id) || {};
    const as = asMap.get(u.id) || {};
    const ag = agMap.get(u.id) || {};

    const totalNominal = toNum(t.total_nominal);
    const totalTerbayar = toNum(tb.total_terbayar);
    const tunggakan = Math.max(0, totalNominal - totalTerbayar);

    return {
      ...mapSekolah(u),
      jumlah_siswa: toNum(m.jumlah_siswa),
      jumlah_guru: toNum(m.jumlah_guru),
      jumlah_kelas: toNum(m.jumlah_kelas),
      jumlah_mapel: toNum(m.jumlah_mapel),
      jumlah_admin: toNum(m.jumlah_admin),
      keuangan: {
        total_tagihan: toNum(t.total_tagihan),
        lunas: toNum(t.lunas),
        total_nominal: totalNominal,
        total_terbayar: totalTerbayar,
        tunggakan,
        pending_count: toNum(p.c),
        terima_bulan_ini: toNum(bb.total_terima),
      },
      absensi: {
        siswa_hadir: toNum(as.hadir),
        siswa_izin: toNum(as.izin),
        siswa_sakit: toNum(as.sakit),
        siswa_alpha: toNum(as.alpha),
        guru_hadir: toNum(ag.hadir),
        guru_izin: toNum(ag.izin),
        guru_sakit: toNum(ag.sakit),
        guru_alpha: toNum(ag.alpha),
      },
    };
  });

  const sum = (fn) => enrichedUnits.reduce((acc, u) => acc + fn(u), 0);
  const totalNominal = sum((u) => u.keuangan.total_nominal);
  const totalTerbayar = sum((u) => u.keuangan.total_terbayar);

  return ok(res, {
    yayasan: req.yayasanName,
    periode: { bulan, tahun, tanggal },
    ringkasan: {
      total_unit: enrichedUnits.length,
      total_siswa: sum((u) => u.jumlah_siswa),
      total_guru: sum((u) => u.jumlah_guru),
      total_kelas: sum((u) => u.jumlah_kelas),
      total_mapel: sum((u) => u.jumlah_mapel),
      total_nominal: totalNominal,
      total_terbayar: totalTerbayar,
      tunggakan: Math.max(0, totalNominal - totalTerbayar),
      persentase_pembayaran: totalNominal > 0
        ? Math.round((totalTerbayar / totalNominal) * 10000) / 100
        : 0,
      pembayaran_pending: sum((u) => u.keuangan.pending_count),
      pembayaran_bulan_ini: sum((u) => u.keuangan.terima_bulan_ini),
      absensi_siswa_hadir: sum((u) => u.absensi.siswa_hadir),
      absensi_guru_hadir: sum((u) => u.absensi.guru_hadir),
    },
    units: enrichedUnits,
  }, 'Ringkasan yayasan berhasil dimuat');
}));

// ====================================================================
// GET /api/yayasan/sekolah — daftar unit jenjang milik yayasan
// ====================================================================
router.get('/sekolah', asyncHandler(async (req, res) => {
  const units = await getYayasanSchools(req.yayasanName);
  if (!units.length) return ok(res, [], 'Belum ada unit sekolah di yayasan ini', { count: 0 });

  const ids = units.map((u) => u.id);
  const ph = ids.map(() => '?').join(',');
  const counts = await query(
    `SELECT s.id AS sekolah_id,
            (SELECT COUNT(*) FROM siswa x WHERE x.sekolah_id = s.id AND x.status = 'aktif') AS jumlah_siswa,
            (SELECT COUNT(*) FROM guru  x WHERE x.sekolah_id = s.id AND x.status = 'aktif') AS jumlah_guru,
            (SELECT COUNT(*) FROM kelas x WHERE x.sekolah_id = s.id) AS jumlah_kelas,
            (SELECT COUNT(*) FROM users x WHERE x.sekolah_id = s.id AND x.role = 'admin' AND COALESCE(x.jabatan, '') <> 'yayasan') AS jumlah_admin
       FROM sekolah s
      WHERE s.id IN (${ph})`,
    ids
  );
  const cMap = new Map(counts.map((c) => [c.sekolah_id, c]));

  const data = units.map((u) => {
    const c = cMap.get(u.id) || {};
    return {
      ...mapSekolah(u),
      jumlah_siswa: toNum(c.jumlah_siswa),
      jumlah_guru: toNum(c.jumlah_guru),
      jumlah_kelas: toNum(c.jumlah_kelas),
      jumlah_admin: toNum(c.jumlah_admin),
      created_at: u.created_at,
    };
  });

  return ok(res, data, 'Unit sekolah yayasan berhasil dimuat', { count: data.length });
}));

// ====================================================================
// POST /api/yayasan/sekolah — tambah unit jenjang baru dalam yayasan yang sama
// ====================================================================
router.post('/sekolah', asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.nama || !String(b.nama).trim()) return fail(res, 'Nama unit sekolah wajib diisi', 400);

  const adminUsername = String(b.admin_username || '').trim();
  const adminPassword = String(b.admin_password || '');
  if (!adminUsername) return fail(res, 'Username admin unit wajib diisi', 400);
  if (adminPassword.length < 6) return fail(res, 'Password admin unit minimal 6 karakter', 400);

  const nama = String(b.nama).trim();
  const dupNama = await queryOne(`SELECT id FROM sekolah WHERE nama = ? LIMIT 1`, [nama]);
  if (dupNama) return fail(res, `Sekolah "${nama}" sudah terdaftar`, 409);

  const dupUser = await queryOne(`SELECT id FROM users WHERE username = ? LIMIT 1`, [adminUsername]);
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
        sekolahId, nama,
        cleanStr(b.npsn), cleanStr(b.gugus_sekolah), cleanStr(b.jenjang),
        cleanStr(b.status_sekolah) || 'Swasta', cleanStr(b.akreditasi), req.yayasanName,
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
       cleanStr(b.admin_nama) || `Administrator ${nama}`, cleanStr(b.email)]
    );
  });

  const row = await queryOne(`SELECT * FROM sekolah WHERE id = ?`, [sekolahId]);
  return ok(res, {
    ...mapSekolah(row),
    admin: { id: userId, username: adminUsername, role: 'admin' },
  }, `Unit ${row.nama} berhasil ditambahkan ke ${req.yayasanName}`);
}));

// ====================================================================
// PUT /api/yayasan/sekolah/:id — perbarui profil unit dalam yayasan ini
// ====================================================================
router.put('/sekolah/:id', asyncHandler(async (req, res) => {
  const row = await findYayasanSchool(req.yayasanName, req.params.id);
  if (!row) return fail(res, 'Unit sekolah tidak ditemukan dalam yayasan Anda', 404);

  const b = req.body || {};
  const sets = [];
  const vals = [];
  for (const f of STRING_ATTRS) {
    // Kunci kolom yayasan agar unit tidak lepas dari naungan yayasan lewat endpoint ini.
    if (f === 'yayasan') continue;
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
  return ok(res, mapSekolah(updated), `Profil ${updated.nama} berhasil diperbarui`);
}));

// ====================================================================
// GET /api/yayasan/keuangan?bulan=&tahun=&sekolah_id=
// Laporan keuangan gabungan + pending verifikasi + top tunggakan lintas unit.
// ====================================================================
router.get('/keuangan', asyncHandler(async (req, res) => {
  const now = new Date();
  const bulan = toNum(req.query.bulan, now.getMonth() + 1);
  const tahun = toNum(req.query.tahun, now.getFullYear());
  const filterSekolahId = (req.query.sekolah_id || '').trim();

  let units = await getYayasanSchools(req.yayasanName);
  if (filterSekolahId) {
    const target = units.find((u) => u.id === filterSekolahId);
    if (!target) return fail(res, 'Unit sekolah tidak ditemukan dalam yayasan Anda', 404);
    units = [target];
  }

  if (!units.length) {
    return ok(res, {
      yayasan: req.yayasanName,
      periode: { bulan, tahun },
      ringkasan: {
        total_tagihan: 0, lunas: 0, belum_bayar: 0, menunggu_verifikasi: 0,
        total_nominal: 0, total_terbayar: 0, tunggakan: 0,
        persentase_pembayaran: 0, terima_bulan_ini: 0, pending_count: 0,
      },
      per_unit: [],
      pending: [],
      top_tunggakan: [],
    }, 'Belum ada data keuangan');
  }

  const ids = units.map((u) => u.id);
  const ph = ids.map(() => '?').join(',');

  const [tagihanRows, terbayarRows, bulanIniRows, pendingRows, tunggakanRows] = await Promise.all([
    query(
      `SELECT sekolah_id,
              COUNT(*) AS total_tagihan,
              SUM(status = 'lunas') AS lunas,
              SUM(status = 'belum_bayar') AS belum_bayar,
              SUM(status = 'menunggu_verifikasi') AS menunggu_verifikasi,
              COALESCE(SUM(nominal_akhir), 0) AS total_nominal
         FROM tagihan
        WHERE sekolah_id IN (${ph})
          AND periode_bulan = ? AND periode_tahun = ? AND status <> 'batal'
        GROUP BY sekolah_id`,
      [...ids, bulan, tahun]
    ),
    query(
      `SELECT p.sekolah_id, COALESCE(SUM(p.jumlah_bayar), 0) AS total_terbayar
         FROM pembayaran p
         JOIN tagihan t ON t.id = p.tagihan_id
        WHERE p.sekolah_id IN (${ph})
          AND p.status = 'approved'
          AND t.periode_bulan = ? AND t.periode_tahun = ? AND t.status <> 'batal'
        GROUP BY p.sekolah_id`,
      [...ids, bulan, tahun]
    ),
    query(
      `SELECT sekolah_id,
              COUNT(*) AS total_pembayaran,
              COALESCE(SUM(jumlah_bayar), 0) AS total_terima
         FROM pembayaran
        WHERE sekolah_id IN (${ph})
          AND status = 'approved'
          AND MONTH(tanggal_bayar) = ? AND YEAR(tanggal_bayar) = ?
        GROUP BY sekolah_id`,
      [...ids, bulan, tahun]
    ),
    query(
      `SELECT p.id, p.sekolah_id, p.tagihan_id, p.siswa_id, p.jumlah_bayar, p.metode_bayar,
              p.nomor_referensi, p.catatan, p.bukti_transfer_url, p.tanggal_bayar, p.status,
              sk.nama AS nama_sekolah, sk.jenjang,
              s.nama AS nama_siswa, s.nis, k.nama_kelas,
              jp.nama AS jenis_pembayaran,
              t.periode_bulan, t.periode_tahun, t.nominal_akhir,
              COALESCE(ot.nama_ibu, ot.nama_ayah, ot.nama_wali, u.nama, '-') AS nama_orang_tua
         FROM pembayaran p
         JOIN sekolah sk ON sk.id = p.sekolah_id
         JOIN tagihan t ON t.id = p.tagihan_id
         JOIN jenis_pembayaran jp ON jp.id = t.jenis_pembayaran_id
         JOIN siswa s ON s.id = p.siswa_id
         LEFT JOIN kelas k ON k.id = s.kelas_id
         LEFT JOIN users u ON u.id = p.dibayar_oleh
         LEFT JOIN orang_tua ot ON ot.user_id = p.dibayar_oleh
        WHERE p.sekolah_id IN (${ph}) AND p.status = 'pending'
        ORDER BY p.tanggal_bayar ASC`,
      ids
    ),
    query(
      `SELECT s.id, s.nama, s.nis, k.nama_kelas, sk.id AS sekolah_id, sk.nama AS nama_sekolah, sk.jenjang,
              COUNT(t.id) AS jumlah_tagihan,
              COALESCE(SUM(t.nominal_akhir), 0) AS total_tunggakan
         FROM siswa s
         JOIN sekolah sk ON sk.id = s.sekolah_id
         LEFT JOIN kelas k ON k.id = s.kelas_id
         JOIN tagihan t ON t.siswa_id = s.id AND t.status = 'belum_bayar'
        WHERE s.sekolah_id IN (${ph}) AND s.status = 'aktif'
        GROUP BY s.id, s.nama, s.nis, k.nama_kelas, sk.id, sk.nama, sk.jenjang
        ORDER BY total_tunggakan DESC
        LIMIT 15`,
      ids
    ),
  ]);

  const mapBy = (rows) => new Map(rows.map((r) => [r.sekolah_id, r]));
  const tMap = mapBy(tagihanRows);
  const tbMap = mapBy(terbayarRows);
  const biMap = mapBy(bulanIniRows);

  const pendingBySekolah = new Map();
  for (const p of pendingRows) {
    pendingBySekolah.set(p.sekolah_id, (pendingBySekolah.get(p.sekolah_id) || 0) + 1);
  }

  const perUnit = units.map((u) => {
    const t = tMap.get(u.id) || {};
    const tb = tbMap.get(u.id) || {};
    const bi = biMap.get(u.id) || {};
    const totalNominal = toNum(t.total_nominal);
    const totalTerbayar = toNum(tb.total_terbayar);
    const tunggakan = Math.max(0, totalNominal - totalTerbayar);
    return {
      sekolah_id: u.id,
      nama: u.nama,
      jenjang: u.jenjang || '',
      total_tagihan: toNum(t.total_tagihan),
      lunas: toNum(t.lunas),
      belum_bayar: toNum(t.belum_bayar),
      menunggu_verifikasi: toNum(t.menunggu_verifikasi),
      total_nominal: totalNominal,
      total_terbayar: totalTerbayar,
      tunggakan,
      persentase_pembayaran: totalNominal > 0
        ? Math.round((totalTerbayar / totalNominal) * 10000) / 100
        : 0,
      terima_bulan_ini: toNum(bi.total_terima),
      pending_count: pendingBySekolah.get(u.id) || 0,
    };
  });

  const sum = (k) => perUnit.reduce((s, r) => s + toNum(r[k]), 0);
  const totalNominal = sum('total_nominal');
  const totalTerbayar = sum('total_terbayar');

  return ok(res, {
    yayasan: req.yayasanName,
    periode: { bulan, tahun },
    ringkasan: {
      total_tagihan: sum('total_tagihan'),
      lunas: sum('lunas'),
      belum_bayar: sum('belum_bayar'),
      menunggu_verifikasi: sum('menunggu_verifikasi'),
      total_nominal: totalNominal,
      total_terbayar: totalTerbayar,
      tunggakan: Math.max(0, totalNominal - totalTerbayar),
      persentase_pembayaran: totalNominal > 0
        ? Math.round((totalTerbayar / totalNominal) * 10000) / 100
        : 0,
      terima_bulan_ini: sum('terima_bulan_ini'),
      pending_count: pendingRows.length,
    },
    per_unit: perUnit,
    pending: pendingRows,
    top_tunggakan: tunggakanRows,
  }, 'Laporan keuangan yayasan berhasil dimuat');
}));

// ====================================================================
// POST /api/yayasan/pembayaran/:pembayaranId/verify
// Verifikasi pembayaran pending dari unit mana pun dalam yayasan ini.
// ====================================================================
router.post('/pembayaran/:pembayaranId/verify', asyncHandler(async (req, res) => {
  const action = (req.body?.action || '').toLowerCase();
  if (!['approve', 'approved', 'reject', 'rejected'].includes(action)) {
    return fail(res, "Action harus 'approved' atau 'rejected'", 400);
  }
  const isApprove = action.startsWith('approve');

  const bayar = await queryOne(
    `SELECT p.*, t.nominal_akhir, s.nama AS nama_siswa
       FROM pembayaran p
       JOIN sekolah sk ON sk.id = p.sekolah_id
       JOIN tagihan t ON t.id = p.tagihan_id
       JOIN siswa s ON s.id = p.siswa_id
      WHERE p.id = ?
        AND LOWER(TRIM(COALESCE(sk.yayasan, ''))) = LOWER(TRIM(?))
      LIMIT 1`,
    [req.params.pembayaranId, req.yayasanName]
  );
  if (!bayar) return fail(res, 'Data pembayaran tidak ditemukan', 404);
  if (bayar.status !== 'pending') return fail(res, 'Pembayaran ini sudah diverifikasi', 409);

  await withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE pembayaran
          SET status = ?, verified_by = ?, verified_at = ?, verify_note = ?
        WHERE id = ?`,
      [isApprove ? 'approved' : 'rejected', req.user.id, nowDateTimeStr(),
       req.body?.note || null, bayar.id]
    );

    if (isApprove) {
      const [sumRows] = await conn.execute(
        `SELECT COALESCE(SUM(jumlah_bayar),0) AS total FROM pembayaran
          WHERE tagihan_id = ? AND status = 'approved'`,
        [bayar.tagihan_id]
      );
      const terbayar = toNum(sumRows[0]?.total);
      const status = terbayar >= toNum(bayar.nominal_akhir) ? 'lunas' : 'belum_bayar';
      await conn.execute(`UPDATE tagihan SET status = ? WHERE id = ?`, [status, bayar.tagihan_id]);
    } else {
      const [pend] = await conn.execute(
        `SELECT COUNT(*) AS c FROM pembayaran
          WHERE tagihan_id = ? AND status = 'pending' AND id <> ?`,
        [bayar.tagihan_id, bayar.id]
      );
      if (toNum(pend[0]?.c) === 0) {
        const [appr] = await conn.execute(
          `SELECT COALESCE(SUM(jumlah_bayar),0) AS total FROM pembayaran
            WHERE tagihan_id = ? AND status = 'approved'`,
          [bayar.tagihan_id]
        );
        const status = toNum(appr[0]?.total) >= toNum(bayar.nominal_akhir) ? 'lunas' : 'belum_bayar';
        await conn.execute(`UPDATE tagihan SET status = ? WHERE id = ?`, [status, bayar.tagihan_id]);
      }
    }
  });

  const updated = await queryOne(`SELECT * FROM pembayaran WHERE id = ?`, [bayar.id]);
  return ok(res, updated, isApprove
    ? `Pembayaran ${bayar.nama_siswa} disetujui`
    : `Pembayaran ${bayar.nama_siswa} ditolak`);
}));

// ====================================================================
// GET /api/yayasan/absensi?tanggal=&sekolah_id=
// Rekap absensi siswa & guru per unit jenjang pada suatu tanggal.
// ====================================================================
router.get('/absensi', asyncHandler(async (req, res) => {
  const tanggal = (req.query.tanggal || todayStr()).trim().slice(0, 10);
  const filterSekolahId = (req.query.sekolah_id || '').trim();

  let units = await getYayasanSchools(req.yayasanName);
  if (filterSekolahId) {
    const target = units.find((u) => u.id === filterSekolahId);
    if (!target) return fail(res, 'Unit sekolah tidak ditemukan dalam yayasan Anda', 404);
    units = [target];
  }

  if (!units.length) {
    return ok(res, { yayasan: req.yayasanName, tanggal, per_unit: [] }, 'Belum ada data absensi');
  }

  const ids = units.map((u) => u.id);
  const ph = ids.map(() => '?').join(',');

  const [populasiRows, siswaRows, guruRows] = await Promise.all([
    query(
      `SELECT s.id AS sekolah_id,
              (SELECT COUNT(*) FROM siswa x WHERE x.sekolah_id = s.id AND x.status = 'aktif') AS total_siswa,
              (SELECT COUNT(*) FROM guru  x WHERE x.sekolah_id = s.id AND x.status = 'aktif') AS total_guru
         FROM sekolah s WHERE s.id IN (${ph})`,
      ids
    ),
    query(
      `SELECT s.sekolah_id,
              SUM(a.status = 'hadir') AS hadir,
              SUM(a.status = 'terlambat') AS terlambat,
              SUM(a.status = 'izin') AS izin,
              SUM(a.status = 'sakit') AS sakit,
              SUM(a.status = 'alpha') AS alpha
         FROM absensi a
         JOIN siswa s ON s.id = a.siswa_id
        WHERE s.sekolah_id IN (${ph}) AND a.tanggal = ?
        GROUP BY s.sekolah_id`,
      [...ids, tanggal]
    ),
    query(
      `SELECT g.sekolah_id,
              SUM(ag.status = 'hadir') AS hadir,
              SUM(ag.status = 'izin') AS izin,
              SUM(ag.status = 'sakit') AS sakit,
              SUM(ag.status = 'alpha') AS alpha
         FROM absensi_guru ag
         JOIN guru g ON g.id = ag.guru_id
        WHERE g.sekolah_id IN (${ph}) AND ag.tanggal = ?
        GROUP BY g.sekolah_id`,
      [...ids, tanggal]
    ),
  ]);

  const mapBy = (rows) => new Map(rows.map((r) => [r.sekolah_id, r]));
  const pMap = mapBy(populasiRows);
  const sMap = mapBy(siswaRows);
  const gMap = mapBy(guruRows);

  const perUnit = units.map((u) => {
    const p = pMap.get(u.id) || {};
    const sr = sMap.get(u.id) || {};
    const gr = gMap.get(u.id) || {};
    return {
      sekolah_id: u.id,
      nama: u.nama,
      jenjang: u.jenjang || '',
      total_siswa: toNum(p.total_siswa),
      total_guru: toNum(p.total_guru),
      siswa: {
        hadir: toNum(sr.hadir),
        terlambat: toNum(sr.terlambat),
        izin: toNum(sr.izin),
        sakit: toNum(sr.sakit),
        alpha: toNum(sr.alpha),
      },
      guru: {
        hadir: toNum(gr.hadir),
        izin: toNum(gr.izin),
        sakit: toNum(gr.sakit),
        alpha: toNum(gr.alpha),
      },
    };
  });

  return ok(res, { yayasan: req.yayasanName, tanggal, per_unit: perUnit }, 'Rekap absensi yayasan berhasil dimuat');
}));

// ====================================================================
// KELOLA AKUN ADMIN & KEUANGAN TIAP UNIT DALAM YAYASAN
// ====================================================================
router.get('/users', asyncHandler(async (req, res) => {
  const units = await getYayasanSchools(req.yayasanName);
  if (!units.length) return ok(res, [], 'Belum ada unit sekolah', { count: 0 });

  const ids = units.map((u) => u.id);
  const ph = ids.map(() => '?').join(',');
  const rows = await query(
    `SELECT u.id, u.sekolah_id, u.username, u.nama, u.email, u.jabatan, u.role_name, u.is_active, u.created_at,
            s.nama AS nama_sekolah, s.jenjang
       FROM users u
       JOIN sekolah s ON s.id = u.sekolah_id
      WHERE u.sekolah_id IN (${ph})
        AND u.role = 'admin'
        AND COALESCE(u.jabatan, '') <> 'yayasan'
      ORDER BY s.nama, u.jabatan, u.username`,
    ids
  );

  return ok(res, rows, 'Daftar admin unit yayasan berhasil dimuat', { count: rows.length });
}));

router.post('/users', asyncHandler(async (req, res) => {
  const b = req.body || {};
  const sekolahId = String(b.sekolah_id || '').trim();
  const unit = await findYayasanSchool(req.yayasanName, sekolahId);
  if (!unit) return fail(res, 'Unit sekolah tidak ditemukan dalam yayasan Anda', 404);

  const username = String(b.username || '').trim();
  const password = String(b.password || '');
  const nama = String(b.nama || '').trim();
  if (!username || !nama) return fail(res, 'Nama dan username wajib diisi', 400);
  if (password.length < 6) return fail(res, 'Password minimal 6 karakter', 400);

  const dup = await queryOne(`SELECT id FROM users WHERE username = ? LIMIT 1`, [username]);
  if (dup) return fail(res, `Username "${username}" sudah dipakai`, 409);

  const jabatan = b.jabatan === 'keuangan' ? 'keuangan' : 'kepala_sekolah';
  const roleName = jabatan === 'keuangan' ? 'Admin Keuangan' : 'Administrator';
  const id = uuid();
  const hash = await bcrypt.hash(password, 10);

  await query(
    `INSERT INTO users (id, sekolah_id, username, password, role, role_name, nama, email, jabatan)
     VALUES (?,?,?,?, 'admin', ?, ?, ?, ?)`,
    [id, unit.id, username, hash, roleName, nama, b.email ? String(b.email).trim() : null, jabatan]
  );

  const row = await queryOne(
    `SELECT u.id, u.sekolah_id, u.username, u.nama, u.email, u.jabatan, u.role_name, u.is_active,
            s.nama AS nama_sekolah, s.jenjang
       FROM users u JOIN sekolah s ON s.id = u.sekolah_id
      WHERE u.id = ?`,
    [id]
  );
  return ok(res, row, `Akun ${roleName} "${username}" berhasil ditambahkan ke ${unit.nama}`);
}));

router.put('/users/:id/toggle', asyncHandler(async (req, res) => {
  const row = await queryOne(
    `SELECT u.id, u.is_active, u.username
       FROM users u
       JOIN sekolah s ON s.id = u.sekolah_id
      WHERE u.id = ?
        AND u.role = 'admin'
        AND COALESCE(u.jabatan, '') <> 'yayasan'
        AND LOWER(TRIM(COALESCE(s.yayasan, ''))) = LOWER(TRIM(?))
      LIMIT 1`,
    [req.params.id, req.yayasanName]
  );
  if (!row) return fail(res, 'Akun admin unit tidak ditemukan', 404);

  const nextActive = row.is_active ? 0 : 1;
  await query(`UPDATE users SET is_active = ? WHERE id = ?`, [nextActive, row.id]);
  return ok(res, { id: row.id, is_active: nextActive },
    `Akun "${row.username}" ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}`);
}));

module.exports = router;
