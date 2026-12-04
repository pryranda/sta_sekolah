'use strict';

const express = require('express');
const { query, queryOne } = require('../db');
const { ok, fail, asyncHandler, uuid, todayStr, toNum } = require('../utils/helpers');
const { authenticate, requireRole, forbidKeuangan, forbidYayasan } = require('../middleware/auth');
const { ensurePegawaiAbsensiSchema } = require('../utils/absensi');
const {
  VALID_TYPES,
  ensureFaceSchema,
  normalizeVector,
  validateDescriptors,
  parseStoredDescriptors,
  bestMatchDistance,
  distanceToConfidence,
  resolvePerson,
  resolveSelfTarget,
  getAttendanceTableSpec,
  recordFaceAttendance,
} = require('../utils/face');

const router = express.Router();

const KIOSK_SCHOOL_COLS = 'id, nama, jenjang, logo_url, jam_masuk, jam_pulang';

async function resolveKioskSchool(req) {
  const rawId = String(req.query?.sekolah_id || req.body?.sekolah_id || '').trim();
  if (rawId) {
    const school = await queryOne(
      `SELECT ${KIOSK_SCHOOL_COLS} FROM sekolah WHERE id = ? LIMIT 1`,
      [rawId]
    );
    if (!school) return { error: { status: 404, message: 'Sekolah tidak ditemukan' } };
    return { school };
  }

  const rows = await query(
    `SELECT ${KIOSK_SCHOOL_COLS} FROM sekolah ORDER BY created_at ASC LIMIT 2`
  );
  if (rows.length === 1) return { school: rows[0] };
  if (rows.length > 1) {
    return { error: { status: 400, message: 'Pilih sekolah terlebih dahulu (sekolah_id wajib diisi)' } };
  }
  return { error: { status: 404, message: 'Sekolah tidak ditemukan' } };
}

// ====================================================================
// PUBLIC KIOSK (Mesin Absen Wajah Sekolah — tanpa token login)
// ====================================================================

router.get('/kiosk/schools', asyncHandler(async (_req, res) => {
  const schools = await query(
    `SELECT ${KIOSK_SCHOOL_COLS} FROM sekolah ORDER BY nama ASC`
  );
  return ok(res, schools, 'Daftar sekolah kiosk dimuat');
}));

router.get('/kiosk/descriptors', asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const { school, error } = await resolveKioskSchool(req);
  if (error) return fail(res, error.message, error.status);

  const targetType = String(req.query.person_type || '').trim();
  const hasType = VALID_TYPES.includes(targetType);
  const whereType = hasType ? 'AND fp.person_type = ?' : '';
  const params = hasType ? [school.id, targetType] : [school.id];

  const rows = await query(
    `SELECT fp.person_type, fp.person_id, fp.descriptors,
            CASE
              WHEN fp.person_type = 'siswa' THEN s.nama
              WHEN fp.person_type = 'guru'  THEN g.nama
              ELSE COALESCE(u.nama, u.username)
            END AS nama,
            CASE
              WHEN fp.person_type = 'siswa' THEN COALESCE(k.nama_kelas, 'Siswa')
              WHEN fp.person_type = 'guru'  THEN 'Guru'
              WHEN u.jabatan = 'keuangan'   THEN 'Admin Keuangan'
              ELSE 'Admin Sekolah'
            END AS sublabel
       FROM face_profiles fp
       LEFT JOIN siswa s
         ON fp.person_type = 'siswa' AND s.id = fp.person_id AND s.sekolah_id = fp.sekolah_id AND s.status = 'aktif'
       LEFT JOIN kelas k ON k.id = s.kelas_id
       LEFT JOIN guru g
         ON fp.person_type = 'guru' AND g.id = fp.person_id AND g.sekolah_id = fp.sekolah_id AND g.status = 'aktif'
       LEFT JOIN users u
         ON fp.person_type = 'admin' AND u.id = fp.person_id AND u.sekolah_id = fp.sekolah_id
        AND u.role = 'admin' AND COALESCE(u.jabatan, '') <> 'yayasan' AND u.is_active = 1
      WHERE fp.sekolah_id = ? ${whereType}
        AND (
          (fp.person_type = 'siswa' AND s.id IS NOT NULL) OR
          (fp.person_type = 'guru'  AND g.id IS NOT NULL) OR
          (fp.person_type = 'admin' AND u.id IS NOT NULL)
        )
      ORDER BY fp.person_type, nama`,
    params
  );

  const descriptors = rows
    .map((r) => ({
      person_type: r.person_type,
      person_id: r.person_id,
      nama: r.nama,
      sublabel: r.sublabel || '',
      descriptors: parseStoredDescriptors(r.descriptors),
    }))
    .filter((r) => r.descriptors.length > 0);

  return ok(res, {
    sekolah: school,
    count: descriptors.length,
    descriptors,
  }, 'Descriptor wajah kiosk dimuat');
}));

router.post('/kiosk/attendance', asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const { school, error } = await resolveKioskSchool(req);
  if (error) return fail(res, error.message, error.status);

  const b = req.body || {};
  const personType = String(b.person_type || '').trim();
  const personId = String(b.person_id || '').trim();
  if (!VALID_TYPES.includes(personType) || !personId) {
    return fail(res, 'person_type dan person_id wajib diisi', 400);
  }

  let incoming;
  try {
    incoming = normalizeVector(b.descriptor);
  } catch (err) {
    return fail(res, err.message, 400);
  }

  const person = await resolvePerson(school.id, personType, personId);
  if (!person) return fail(res, 'Peserta tidak ditemukan di sekolah ini', 404);

  const profile = await queryOne(
    `SELECT descriptors FROM face_profiles
      WHERE sekolah_id = ? AND person_type = ? AND person_id = ?
      LIMIT 1`,
    [school.id, personType, personId]
  );
  if (!profile) return fail(res, `Wajah ${person.nama} belum terdaftar`, 404);

  const saved = parseStoredDescriptors(profile.descriptors);
  const rawThreshold = b.threshold === undefined || b.threshold === null || b.threshold === ''
    ? 0.52
    : Number(b.threshold);
  const threshold = Math.min(0.62, Math.max(0.35, Number.isFinite(rawThreshold) ? rawThreshold : 0.52));
  const dist = bestMatchDistance(incoming, saved);
  const confidence = distanceToConfidence(dist);

  if (!Number.isFinite(dist) || dist > threshold) {
    return fail(
      res,
      `Verifikasi wajah gagal untuk ${person.nama} (jarak ${Number.isFinite(dist) ? dist.toFixed(3) : '-'})`,
      403
    );
  }

  const rawDevice = String(b.device_name || '').replace(/[\r\n\t]+/g, ' ').trim();
  // Batasi total 60 karakter agar muat di kolom VARCHAR(60).
  const device = rawDevice ? `Mesin Wajah: ${rawDevice}`.slice(0, 60) : 'Mesin Absen Wajah';

  const mode = ['checkin', 'checkout', 'auto'].includes(b.mode) ? b.mode : 'auto';
  const result = await recordFaceAttendance({
    person,
    personType,
    mode,
    device,
    kioskCooldownSec: 600,
  });

  if (!result.ok) {
    return fail(res, result.message, result.status || 400);
  }

  return ok(res, {
    ...result,
    confidence,
    distance: Math.round(dist * 1000) / 1000,
    person: {
      person_type: personType,
      person_id: person.id,
      nama: person.nama,
      sublabel: person.sublabel || '',
      kode: person.kode || '',
    },
  }, result.message);
}));

router.get('/kiosk/today', asyncHandler(async (req, res) => {
  await ensurePegawaiAbsensiSchema();
  const { school, error } = await resolveKioskSchool(req);
  if (error) return fail(res, error.message, error.status);

  const tanggal = todayStr();
  const batas = school.jam_masuk || '07:00:00';

  const [counts, siswaLogs, guruLogs, adminLogs] = await Promise.all([
    queryOne(
      `SELECT
         (SELECT COUNT(*) FROM absensi a JOIN siswa s ON s.id = a.siswa_id
           WHERE s.sekolah_id = ? AND a.tanggal = ? AND a.status IN ('hadir', 'terlambat')) AS siswa_hadir,
         (SELECT COUNT(*) FROM absensi_guru ag JOIN guru g ON g.id = ag.guru_id
           WHERE g.sekolah_id = ? AND ag.tanggal = ? AND ag.status IN ('hadir', 'terlambat')) AS guru_hadir,
         (SELECT COUNT(*) FROM absensi_admin aa
           WHERE aa.sekolah_id = ? AND aa.tanggal = ? AND aa.status IN ('hadir', 'terlambat')) AS admin_hadir`,
      [school.id, tanggal, school.id, tanggal, school.id, tanggal]
    ),
    query(
      `SELECT 'siswa' AS person_type, s.nama, COALESCE(k.nama_kelas, 'Siswa') AS sublabel,
              a.jam_masuk, a.jam_pulang, a.status, a.device, a.updated_at
         FROM absensi a
         JOIN siswa s ON s.id = a.siswa_id
         LEFT JOIN kelas k ON k.id = s.kelas_id
        WHERE s.sekolah_id = ? AND a.tanggal = ?
        ORDER BY a.updated_at DESC
        LIMIT 30`,
      [school.id, tanggal]
    ),
    query(
      `SELECT 'guru' AS person_type, g.nama, 'Guru' AS sublabel,
              ag.jam_masuk, ag.jam_keluar AS jam_pulang, ag.status, ag.device, ag.updated_at
         FROM absensi_guru ag
         JOIN guru g ON g.id = ag.guru_id
        WHERE g.sekolah_id = ? AND ag.tanggal = ?
        ORDER BY ag.updated_at DESC
        LIMIT 30`,
      [school.id, tanggal]
    ),
    query(
      `SELECT 'admin' AS person_type, COALESCE(u.nama, u.username) AS nama,
              CASE WHEN u.jabatan = 'keuangan' THEN 'Admin Keuangan' ELSE 'Admin Sekolah' END AS sublabel,
              aa.jam_masuk, aa.jam_keluar AS jam_pulang, aa.status, aa.device, aa.updated_at
         FROM absensi_admin aa
         JOIN users u ON u.id = aa.user_id
        WHERE aa.sekolah_id = ? AND aa.tanggal = ?
        ORDER BY aa.updated_at DESC
        LIMIT 30`,
      [school.id, tanggal]
    ),
  ]);

  const siswaHadir = toNum(counts?.siswa_hadir);
  const guruHadir = toNum(counts?.guru_hadir);
  const adminHadir = toNum(counts?.admin_hadir);

  const logs = [...siswaLogs, ...guruLogs, ...adminLogs]
    .map((r) => ({
      person_type: r.person_type,
      nama: r.nama,
      sublabel: r.sublabel || '',
      jam_masuk: r.jam_masuk || null,
      jam_pulang: r.jam_pulang || null,
      status: r.status || null,
      is_terlambat: Boolean(r.jam_masuk && r.jam_masuk > batas),
      device: r.device || null,
      updated_at: r.updated_at,
    }))
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at))
    .slice(0, 30);

  return ok(res, {
    sekolah: school,
    tanggal,
    batas_masuk: batas,
    ringkasan: {
      siswa_hadir: siswaHadir,
      guru_hadir: guruHadir,
      admin_hadir: adminHadir,
      total: siswaHadir + guruHadir + adminHadir,
    },
    logs,
  }, 'Log absensi kiosk hari ini dimuat');
}));

router.use(authenticate);

const onlySchoolAdmin = [requireRole('admin'), forbidKeuangan, forbidYayasan];

// ====================================================================
// SELF-SERVICE (Siswa, Guru, Admin Sekolah/Keuangan di Portal Web)
// ====================================================================

router.get('/self/status', asyncHandler(async (req, res) => {
  await Promise.all([ensureFaceSchema(), ensurePegawaiAbsensiSchema()]);
  const target = resolveSelfTarget(req);
  if (!target) {
    return fail(res, 'Akun ini tidak memiliki profil absensi mandiri', 403);
  }

  const spec = getAttendanceTableSpec(target.person_type);
  const [profile, sekolah, todayRow] = await Promise.all([
    queryOne(
      `SELECT id, descriptors, sample_count, updated_at
         FROM face_profiles
        WHERE person_type = ? AND person_id = ? AND sekolah_id = ?
        LIMIT 1`,
      [target.person_type, target.person_id, target.sekolah_id]
    ),
    queryOne(
      `SELECT id, nama, logo_url, jam_masuk, jam_pulang, latitude, longitude, radius_maksimal
         FROM sekolah WHERE id = ? LIMIT 1`,
      [target.sekolah_id]
    ),
    queryOne(
      `SELECT id, tanggal, status, jam_masuk, ${spec.pulangCol} AS jam_pulang
         FROM ${spec.table}
        WHERE ${spec.ownerCol} = ? AND tanggal = ?
        LIMIT 1`,
      [target.person_id, todayStr()]
    ),
  ]);

  const batas = sekolah?.jam_masuk || '07:00:00';
  return ok(res, {
    person: target,
    enrolled: Boolean(profile),
    sample_count: profile ? toNum(profile.sample_count) : 0,
    descriptors: profile ? parseStoredDescriptors(profile.descriptors) : [],
    enrolled_at: profile?.updated_at || null,
    sekolah: sekolah || null,
    today: todayRow
      ? { ...todayRow, is_terlambat: Boolean(todayRow.jam_masuk && todayRow.jam_masuk > batas) }
      : null,
  }, 'Status absensi wajah berhasil dimuat');
}));

router.post('/self/enroll', asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const target = resolveSelfTarget(req);
  if (!target) {
    return fail(res, 'Akun ini tidak dapat mendaftarkan wajah mandiri', 403);
  }

  let descriptors;
  try {
    descriptors = validateDescriptors(req.body?.descriptors);
  } catch (err) {
    return fail(res, err.message, 400);
  }

  const existing = await queryOne(
    `SELECT id FROM face_profiles WHERE person_type = ? AND person_id = ? LIMIT 1`,
    [target.person_type, target.person_id]
  );

  const jsonText = JSON.stringify(descriptors);
  if (existing) {
    await query(
      `UPDATE face_profiles
          SET descriptors = ?, sample_count = ?, created_by = ?
        WHERE id = ?`,
      [jsonText, descriptors.length, req.user.id, existing.id]
    );
  } else {
    await query(
      `INSERT INTO face_profiles
         (id, sekolah_id, person_type, person_id, descriptors, sample_count, created_by)
       VALUES (?,?,?,?,?,?,?)`,
      [uuid(), target.sekolah_id, target.person_type, target.person_id,
       jsonText, descriptors.length, req.user.id]
    );
  }

  return ok(res, {
    enrolled: true,
    sample_count: descriptors.length,
    person: target,
  }, `Wajah ${target.nama} berhasil didaftarkan (${descriptors.length} sampel)`);
}));

router.post('/self/attendance', asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const target = resolveSelfTarget(req);
  if (!target) {
    return fail(res, 'Akun ini tidak dapat melakukan absensi mandiri', 403);
  }

  let incoming;
  try {
    incoming = normalizeVector(req.body?.descriptor);
  } catch (err) {
    return fail(res, err.message, 400);
  }

  const profile = await queryOne(
    `SELECT descriptors FROM face_profiles
      WHERE person_type = ? AND person_id = ? AND sekolah_id = ?
      LIMIT 1`,
    [target.person_type, target.person_id, target.sekolah_id]
  );
  if (!profile) {
    return fail(res, 'Wajah Anda belum terdaftar. Silakan rekam wajah terlebih dahulu.', 400);
  }

  const saved = parseStoredDescriptors(profile.descriptors);
  const threshold = Math.min(0.65, Math.max(0.35, Number(req.body?.threshold || 0.52)));
  const dist = bestMatchDistance(incoming, saved);
  const confidence = distanceToConfidence(dist);

  if (!Number.isFinite(dist) || dist > threshold) {
    return fail(
      res,
      `Wajah tidak cocok dengan data akun Anda (kemiripan ${confidence}%, jarak ${Number.isFinite(dist) ? dist.toFixed(3) : '-'})`,
      403
    );
  }

  const person = await resolvePerson(target.sekolah_id, target.person_type, target.person_id);
  if (!person) return fail(res, 'Data pengguna tidak ditemukan', 404);

  const mode = ['checkin', 'checkout', 'auto'].includes(req.body?.mode) ? req.body.mode : 'auto';
  const result = await recordFaceAttendance({
    person,
    personType: target.person_type,
    mode,
    latitude: req.body?.latitude ?? null,
    longitude: req.body?.longitude ?? null,
    device: 'Web Face Recognition (Mandiri)',
    kioskCooldownSec: mode === 'auto' ? 60 : 0,
  });

  if (!result.ok) {
    return fail(res, result.message, result.status || 400);
  }

  return ok(res, {
    ...result,
    confidence,
    distance: Math.round(dist * 1000) / 1000,
    person: target,
  }, result.message);
}));

// ====================================================================
// ADMIN SEKOLAH — ENROLLMENT & KIOSK FACE RECOGNITION
// ====================================================================

router.get('/admin/roster', ...onlySchoolAdmin, asyncHandler(async (req, res) => {
  await Promise.all([ensureFaceSchema(), ensurePegawaiAbsensiSchema()]);
  const sekolahId = req.user.sekolah_id;
  const tanggal = todayStr();

  const [siswaRows, guruRows, adminRows, faceRows] = await Promise.all([
    query(
      `SELECT s.id, s.nama, s.nis AS kode, k.nama_kelas AS sublabel,
              a.jam_masuk, a.jam_pulang, a.status AS absen_status
         FROM siswa s
         LEFT JOIN kelas k ON k.id = s.kelas_id
         LEFT JOIN absensi a ON a.siswa_id = s.id AND a.tanggal = ?
        WHERE s.sekolah_id = ? AND s.status = 'aktif'
        ORDER BY k.tingkat, k.nama_kelas, s.nama`,
      [tanggal, sekolahId]
    ),
    query(
      `SELECT g.id, g.nama, g.nip AS kode, 'Guru' AS sublabel,
              ag.jam_masuk, ag.jam_keluar AS jam_pulang, ag.status AS absen_status
         FROM guru g
         LEFT JOIN absensi_guru ag ON ag.guru_id = g.id AND ag.tanggal = ?
        WHERE g.sekolah_id = ? AND g.status = 'aktif'
        ORDER BY g.nama`,
      [tanggal, sekolahId]
    ),
    query(
      `SELECT u.id, COALESCE(u.nama, u.username) AS nama, u.username AS kode,
              CASE WHEN u.jabatan = 'keuangan' THEN 'Admin Keuangan' ELSE 'Admin Sekolah' END AS sublabel,
              aa.jam_masuk, aa.jam_keluar AS jam_pulang, aa.status AS absen_status
         FROM users u
         LEFT JOIN absensi_admin aa ON aa.user_id = u.id AND aa.tanggal = ?
        WHERE u.sekolah_id = ? AND u.role = 'admin' AND COALESCE(u.jabatan, '') <> 'yayasan' AND u.is_active = 1
        ORDER BY u.nama, u.username`,
      [tanggal, sekolahId]
    ),
    query(
      `SELECT person_type, person_id, sample_count, updated_at
         FROM face_profiles
        WHERE sekolah_id = ?`,
      [sekolahId]
    ),
  ]);

  const faceMap = new Map(faceRows.map((f) => [`${f.person_type}:${f.person_id}`, f]));
  const mapRow = (type, r) => {
    const fp = faceMap.get(`${type}:${r.id}`);
    return {
      person_type: type,
      person_id: r.id,
      nama: r.nama,
      kode: r.kode || '',
      sublabel: r.sublabel || '',
      has_face: Boolean(fp),
      sample_count: fp ? toNum(fp.sample_count) : 0,
      face_updated_at: fp?.updated_at || null,
      jam_masuk: r.jam_masuk || null,
      jam_pulang: r.jam_pulang || null,
      absen_status: r.absen_status || null,
    };
  };

  const list = [
    ...siswaRows.map((r) => mapRow('siswa', r)),
    ...guruRows.map((r) => mapRow('guru', r)),
    ...adminRows.map((r) => mapRow('admin', r)),
  ];

  return ok(res, list, 'Daftar wajah peserta berhasil dimuat', {
    total: list.length,
    enrolled: list.filter((x) => x.has_face).length,
  });
}));

router.post('/admin/enroll', ...onlySchoolAdmin, asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const b = req.body || {};
  const personType = String(b.person_type || '').trim();
  const personId = String(b.person_id || '').trim();

  if (!VALID_TYPES.includes(personType)) {
    return fail(res, 'person_type harus siswa, guru, atau admin', 400);
  }
  const person = await resolvePerson(req.user.sekolah_id, personType, personId);
  if (!person) {
    return fail(res, 'Data peserta tidak ditemukan di sekolah Anda', 404);
  }

  let descriptors;
  try {
    descriptors = validateDescriptors(b.descriptors);
  } catch (err) {
    return fail(res, err.message, 400);
  }

  const existing = await queryOne(
    `SELECT id FROM face_profiles WHERE person_type = ? AND person_id = ? LIMIT 1`,
    [personType, personId]
  );

  const jsonText = JSON.stringify(descriptors);
  if (existing) {
    await query(
      `UPDATE face_profiles
          SET descriptors = ?, sample_count = ?, created_by = ?
        WHERE id = ?`,
      [jsonText, descriptors.length, req.user.id, existing.id]
    );
  } else {
    await query(
      `INSERT INTO face_profiles
         (id, sekolah_id, person_type, person_id, descriptors, sample_count, created_by)
       VALUES (?,?,?,?,?,?,?)`,
      [uuid(), req.user.sekolah_id, personType, personId, jsonText, descriptors.length, req.user.id]
    );
  }

  return ok(res, {
    person_type: personType,
    person_id: personId,
    nama: person.nama,
    sample_count: descriptors.length,
  }, `Data wajah ${person.nama} berhasil disimpan (${descriptors.length} sampel)`);
}));

router.delete('/admin/enroll/:personType/:personId', ...onlySchoolAdmin, asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const { personType, personId } = req.params;
  if (!VALID_TYPES.includes(personType)) {
    return fail(res, 'person_type tidak valid', 400);
  }

  const row = await queryOne(
    `SELECT id FROM face_profiles
      WHERE sekolah_id = ? AND person_type = ? AND person_id = ?
      LIMIT 1`,
    [req.user.sekolah_id, personType, personId]
  );
  if (!row) return fail(res, 'Data wajah belum terdaftar', 404);

  await query(`DELETE FROM face_profiles WHERE id = ?`, [row.id]);
  return ok(res, null, 'Data wajah berhasil dihapus');
}));

router.get('/admin/descriptors', ...onlySchoolAdmin, asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const sekolahId = req.user.sekolah_id;
  const targetType = String(req.query.person_type || '').trim();
  const whereType = VALID_TYPES.includes(targetType) ? 'AND fp.person_type = ?' : '';
  const params = VALID_TYPES.includes(targetType) ? [sekolahId, targetType] : [sekolahId];

  const rows = await query(
    `SELECT fp.person_type, fp.person_id, fp.descriptors, fp.sample_count,
            CASE
              WHEN fp.person_type = 'siswa' THEN s.nama
              WHEN fp.person_type = 'guru'  THEN g.nama
              ELSE COALESCE(u.nama, u.username)
            END AS nama,
            CASE
              WHEN fp.person_type = 'siswa' THEN COALESCE(k.nama_kelas, 'Siswa')
              WHEN fp.person_type = 'guru'  THEN 'Guru'
              ELSE 'Admin'
            END AS sublabel,
            CASE
              WHEN fp.person_type = 'siswa' THEN s.nis
              WHEN fp.person_type = 'guru'  THEN g.nip
              ELSE u.username
            END AS kode
       FROM face_profiles fp
       LEFT JOIN siswa s ON fp.person_type = 'siswa' AND s.id = fp.person_id AND s.status = 'aktif'
       LEFT JOIN kelas k ON k.id = s.kelas_id
       LEFT JOIN guru  g ON fp.person_type = 'guru'  AND g.id = fp.person_id AND g.status = 'aktif'
       LEFT JOIN users u ON fp.person_type = 'admin' AND u.id = fp.person_id AND u.is_active = 1
      WHERE fp.sekolah_id = ? ${whereType}
        AND (
          (fp.person_type = 'siswa' AND s.id IS NOT NULL) OR
          (fp.person_type = 'guru'  AND g.id IS NOT NULL) OR
          (fp.person_type = 'admin' AND u.id IS NOT NULL)
        )
      ORDER BY fp.person_type, nama`,
    params
  );

  const data = rows.map((r) => ({
    person_type: r.person_type,
    person_id: r.person_id,
    nama: r.nama,
    sublabel: r.sublabel || '',
    kode: r.kode || '',
    descriptors: parseStoredDescriptors(r.descriptors),
  })).filter((r) => r.descriptors.length > 0);

  return ok(res, data, 'Descriptor wajah kiosk dimuat', { count: data.length });
}));

router.post('/admin/attendance', ...onlySchoolAdmin, asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const b = req.body || {};
  const personType = String(b.person_type || '').trim();
  const personId = String(b.person_id || '').trim();
  if (!VALID_TYPES.includes(personType) || !personId) {
    return fail(res, 'person_type dan person_id wajib diisi', 400);
  }

  let incoming;
  try {
    incoming = normalizeVector(b.descriptor);
  } catch (err) {
    return fail(res, err.message, 400);
  }

  const person = await resolvePerson(req.user.sekolah_id, personType, personId);
  if (!person) return fail(res, 'Peserta tidak ditemukan di sekolah Anda', 404);

  const profile = await queryOne(
    `SELECT descriptors FROM face_profiles
      WHERE sekolah_id = ? AND person_type = ? AND person_id = ?
      LIMIT 1`,
    [req.user.sekolah_id, personType, personId]
  );
  if (!profile) return fail(res, `Wajah ${person.nama} belum terdaftar`, 404);

  const saved = parseStoredDescriptors(profile.descriptors);
  const threshold = Math.min(0.65, Math.max(0.35, Number(b.threshold || 0.55)));
  const dist = bestMatchDistance(incoming, saved);
  const confidence = distanceToConfidence(dist);

  if (!Number.isFinite(dist) || dist > threshold) {
    return fail(res, `Verifikasi wajah gagal untuk ${person.nama} (jarak ${Number.isFinite(dist) ? dist.toFixed(3) : '-'})`, 403);
  }

  const mode = ['checkin', 'checkout', 'auto'].includes(b.mode) ? b.mode : 'auto';
  const result = await recordFaceAttendance({
    person,
    personType,
    mode,
    latitude: b.latitude ?? null,
    longitude: b.longitude ?? null,
    device: 'Web Face Kiosk',
    kioskCooldownSec: 600,
  });

  if (!result.ok) {
    return fail(res, result.message, result.status || 400);
  }

  return ok(res, {
    ...result,
    confidence,
    distance: Math.round(dist * 1000) / 1000,
    person: {
      person_type: personType,
      person_id: person.id,
      nama: person.nama,
      sublabel: person.sublabel || '',
      kode: person.kode || '',
    },
  }, result.message);
}));

router.get('/admin/today', ...onlySchoolAdmin, asyncHandler(async (req, res) => {
  await ensurePegawaiAbsensiSchema();
  const sekolahId = req.user.sekolah_id;
  const tanggal = (req.query.tanggal || todayStr()).trim().slice(0, 10);
  const sekolah = await queryOne(`SELECT jam_masuk FROM sekolah WHERE id = ?`, [sekolahId]);
  const batas = sekolah?.jam_masuk || '07:00:00';

  const [siswaLogs, guruLogs, adminLogs] = await Promise.all([
    query(
      `SELECT 'siswa' AS person_type, s.id AS person_id, s.nama, s.nis AS kode,
              COALESCE(k.nama_kelas, 'Siswa') AS sublabel,
              a.tanggal, a.jam_masuk, a.jam_pulang, a.status, a.device, a.updated_at
         FROM absensi a
         JOIN siswa s ON s.id = a.siswa_id
         LEFT JOIN kelas k ON k.id = s.kelas_id
        WHERE s.sekolah_id = ? AND a.tanggal = ?
        ORDER BY a.updated_at DESC
        LIMIT 200`,
      [sekolahId, tanggal]
    ),
    query(
      `SELECT 'guru' AS person_type, g.id AS person_id, g.nama, g.nip AS kode,
              'Guru' AS sublabel,
              ag.tanggal, ag.jam_masuk, ag.jam_keluar AS jam_pulang, ag.status, ag.device, ag.updated_at
         FROM absensi_guru ag
         JOIN guru g ON g.id = ag.guru_id
        WHERE g.sekolah_id = ? AND ag.tanggal = ?
        ORDER BY ag.updated_at DESC
        LIMIT 200`,
      [sekolahId, tanggal]
    ),
    query(
      `SELECT 'admin' AS person_type, u.id AS person_id, COALESCE(u.nama, u.username) AS nama, u.username AS kode,
              CASE WHEN u.jabatan = 'keuangan' THEN 'Admin Keuangan' ELSE 'Admin Sekolah' END AS sublabel,
              aa.tanggal, aa.jam_masuk, aa.jam_keluar AS jam_pulang, aa.status, aa.device, aa.updated_at
         FROM absensi_admin aa
         JOIN users u ON u.id = aa.user_id
        WHERE aa.sekolah_id = ? AND aa.tanggal = ?
        ORDER BY aa.updated_at DESC
        LIMIT 100`,
      [sekolahId, tanggal]
    ),
  ]);

  const logs = [...siswaLogs, ...guruLogs, ...adminLogs]
    .map((r) => ({
      ...r,
      is_terlambat: Boolean(r.jam_masuk && r.jam_masuk > batas),
    }))
    .sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));

  return ok(res, {
    tanggal,
    batas_masuk: batas,
    ringkasan: {
      siswa_hadir: siswaLogs.filter((x) => x.status === 'hadir' || x.status === 'terlambat').length,
      guru_hadir: guruLogs.filter((x) => x.status === 'hadir').length,
      admin_hadir: adminLogs.filter((x) => x.status === 'hadir').length,
      total: logs.length,
    },
    logs,
  }, 'Log absensi hari ini dimuat');
}));

module.exports = router;
