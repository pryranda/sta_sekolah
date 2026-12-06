'use strict';

const express = require('express');
const { query, queryOne } = require('../db');
const { ok, fail, asyncHandler, uuid, todayStr, toNum } = require('../utils/helpers');
const { authenticate, requireRole, forbidKeuangan, forbidYayasan } = require('../middleware/auth');
const { ensurePegawaiAbsensiSchema } = require('../utils/absensi');
const {
  VALID_TYPES,
  ensureFaceSchema,
  sanitizePreviewData,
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
      `SELECT id, descriptors, sample_count, approval_status, approved_at, reject_note, preview_data, updated_at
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
  const approvalStatus = profile ? (profile.approval_status || 'approved') : null;
  return ok(res, {
    person: target,
    enrolled: Boolean(profile),
    approved: approvalStatus === 'approved',
    approval_status: approvalStatus,
    approved_at: profile?.approved_at || null,
    reject_note: profile?.reject_note || null,
    preview_data: profile?.preview_data || null,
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

  const previewData = sanitizePreviewData(req.body?.preview_data);
  const needsApproval = target.person_type === 'siswa';
  const approvalStatus = needsApproval ? 'pending' : 'approved';
  const approvedBy = needsApproval ? null : req.user.id;
  const approvedAt = needsApproval ? null : new Date();

  const existing = await queryOne(
    `SELECT id FROM face_profiles WHERE person_type = ? AND person_id = ? LIMIT 1`,
    [target.person_type, target.person_id]
  );

  const jsonText = JSON.stringify(descriptors);
  if (existing) {
    await query(
      `UPDATE face_profiles
          SET descriptors = ?, sample_count = ?, preview_data = COALESCE(?, preview_data),
              approval_status = ?, approved_by = ?, approved_at = ?, reject_note = NULL,
              created_by = ?
        WHERE id = ?`,
      [jsonText, descriptors.length, previewData, approvalStatus, approvedBy, approvedAt, req.user.id, existing.id]
    );
  } else {
    await query(
      `INSERT INTO face_profiles
         (id, sekolah_id, person_type, person_id, descriptors, sample_count, preview_data,
          approval_status, approved_by, approved_at, reject_note, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,NULL,?)`,
      [uuid(), target.sekolah_id, target.person_type, target.person_id,
       jsonText, descriptors.length, previewData, approvalStatus, approvedBy, approvedAt, req.user.id]
    );
  }

  return ok(res, {
    enrolled: true,
    approved: !needsApproval,
    approval_status: approvalStatus,
    sample_count: descriptors.length,
    person: target,
  }, needsApproval
    ? `Foto wajah ${target.nama} berhasil dikirim (${descriptors.length} sampel) dan menunggu persetujuan Wali Kelas atau Admin Sekolah sebelum dapat digunakan untuk absen.`
    : `Wajah ${target.nama} berhasil didaftarkan (${descriptors.length} sampel)`);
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
    `SELECT descriptors, approval_status, reject_note FROM face_profiles
      WHERE person_type = ? AND person_id = ? AND sekolah_id = ?
      LIMIT 1`,
    [target.person_type, target.person_id, target.sekolah_id]
  );
  if (!profile) {
    return fail(res, 'Wajah Anda belum terdaftar. Silakan rekam wajah terlebih dahulu.', 400);
  }
  if (profile.approval_status === 'pending') {
    return fail(res, 'Foto wajah Anda masih menunggu persetujuan Wali Kelas atau Admin Sekolah sebelum dapat digunakan untuk absen.', 403);
  }
  if (profile.approval_status === 'rejected') {
    return fail(res, 'Foto wajah Anda ditolak oleh Admin Sekolah. Silakan unggah/rekam ulang foto wajah yang jelas.', 403);
  }

  const saved = parseStoredDescriptors(profile.descriptors);
  const minSimParam = Number(req.body?.min_similarity);
  const rawThreshold = Number.isFinite(minSimParam) && minSimParam >= 35 && minSimParam <= 90
    ? ((100 - minSimParam) / 100) + 0.0049
    : Number(req.body?.threshold || 0.52);
  const threshold = Math.min(0.65, Math.max(0.10, rawThreshold));
  const minPct = Number.isFinite(minSimParam) && minSimParam >= 35 && minSimParam <= 90
    ? Math.round(minSimParam)
    : Math.round((1 - threshold) * 100);
  const dist = bestMatchDistance(incoming, saved);
  const confidence = distanceToConfidence(dist);

  if (!Number.isFinite(dist) || dist > threshold) {
    return fail(
      res,
      `Wajah tidak cocok dengan data akun Anda (kemiripan ${confidence}%, minimal ${minPct}%)`,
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
      `SELECT person_type, person_id, sample_count, approval_status, approved_at, reject_note, preview_data, updated_at
         FROM face_profiles
        WHERE sekolah_id = ?`,
      [sekolahId]
    ),
  ]);

  const faceMap = new Map(faceRows.map((f) => [`${f.person_type}:${f.person_id}`, f]));
  const mapRow = (type, r) => {
    const fp = faceMap.get(`${type}:${r.id}`);
    const approvalStatus = fp ? (fp.approval_status || 'approved') : null;
    return {
      person_type: type,
      person_id: r.id,
      nama: r.nama,
      kode: r.kode || '',
      sublabel: r.sublabel || '',
      has_face: Boolean(fp),
      approval_status: approvalStatus,
      approved_at: fp?.approved_at || null,
      reject_note: fp?.reject_note || null,
      preview_data: fp?.preview_data || null,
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

  // Prioritaskan pengajuan pending di baris paling atas agar mudah dilihat Admin Sekolah
  list.sort((a, b) => {
    const rank = (x) => (x.approval_status === 'pending' ? 0 : (x.approval_status === 'rejected' ? 1 : 2));
    return rank(a) - rank(b);
  });

  return ok(res, list, 'Daftar wajah peserta berhasil dimuat', {
    total: list.length,
    enrolled: list.filter((x) => x.approval_status === 'approved').length,
    pending: list.filter((x) => x.approval_status === 'pending').length,
    rejected: list.filter((x) => x.approval_status === 'rejected').length,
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

  const previewData = sanitizePreviewData(b.preview_data);
  const existing = await queryOne(
    `SELECT id FROM face_profiles WHERE person_type = ? AND person_id = ? LIMIT 1`,
    [personType, personId]
  );

  const jsonText = JSON.stringify(descriptors);
  if (existing) {
    await query(
      `UPDATE face_profiles
          SET descriptors = ?, sample_count = ?, preview_data = COALESCE(?, preview_data),
              approval_status = 'approved', approved_by = ?, approved_at = NOW(), reject_note = NULL,
              created_by = ?
        WHERE id = ?`,
      [jsonText, descriptors.length, previewData, req.user.id, req.user.id, existing.id]
    );
  } else {
    await query(
      `INSERT INTO face_profiles
         (id, sekolah_id, person_type, person_id, descriptors, sample_count, preview_data,
          approval_status, approved_by, approved_at, reject_note, created_by)
       VALUES (?,?,?,?,?,?,?,'approved',?,NOW(),NULL,?)`,
      [uuid(), req.user.sekolah_id, personType, personId, jsonText, descriptors.length, previewData, req.user.id, req.user.id]
    );
  }

  return ok(res, {
    person_type: personType,
    person_id: personId,
    nama: person.nama,
    approval_status: 'approved',
    sample_count: descriptors.length,
  }, `Data wajah ${person.nama} berhasil disimpan & disetujui (${descriptors.length} sampel)`);
}));

router.post('/admin/enroll/:personType/:personId/review', ...onlySchoolAdmin, asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  const { personType, personId } = req.params;
  if (!VALID_TYPES.includes(personType)) {
    return fail(res, 'person_type tidak valid', 400);
  }

  const action = String(req.body?.action || '').trim().toLowerCase();
  if (!['approve', 'approved', 'reject', 'rejected'].includes(action)) {
    return fail(res, "Action harus 'approve' atau 'reject'", 400);
  }
  const isApprove = action.startsWith('approve');

  const person = await resolvePerson(req.user.sekolah_id, personType, personId);
  if (!person) {
    return fail(res, 'Data peserta tidak ditemukan di sekolah Anda', 404);
  }

  const row = await queryOne(
    `SELECT id FROM face_profiles
      WHERE sekolah_id = ? AND person_type = ? AND person_id = ?
      LIMIT 1`,
    [req.user.sekolah_id, personType, personId]
  );
  if (!row) return fail(res, 'Data sampel wajah peserta belum ditemukan', 404);

  const note = isApprove
    ? null
    : (String(req.body?.note || '').trim().slice(0, 250) || 'Foto wajah belum sesuai, silakan rekam ulang dengan wajah terlihat jelas.');
  const nextStatus = isApprove ? 'approved' : 'rejected';

  await query(
    `UPDATE face_profiles
        SET approval_status = ?, approved_by = ?, approved_at = NOW(), reject_note = ?
      WHERE id = ?`,
    [nextStatus, req.user.id, note, row.id]
  );

  return ok(res, {
    person_type: personType,
    person_id: personId,
    nama: person.nama,
    approval_status: nextStatus,
    reject_note: note,
  }, isApprove
    ? `Foto wajah ${person.nama} disetujui dan siap digunakan untuk absensi`
    : `Foto wajah ${person.nama} ditolak`);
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
        AND fp.approval_status = 'approved'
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
    `SELECT descriptors, approval_status, reject_note FROM face_profiles
      WHERE sekolah_id = ? AND person_type = ? AND person_id = ?
      LIMIT 1`,
    [req.user.sekolah_id, personType, personId]
  );
  if (!profile) return fail(res, `Wajah ${person.nama} belum terdaftar`, 404);
  if (profile.approval_status === 'pending') {
    return fail(res, `Foto wajah ${person.nama} masih menunggu persetujuan Admin Sekolah`, 403);
  }
  if (profile.approval_status === 'rejected') {
    return fail(res, `Foto wajah ${person.nama} ditolak oleh Admin Sekolah`, 403);
  }

  const saved = parseStoredDescriptors(profile.descriptors);
  const minSimParam = Number(b.min_similarity);
  const rawThreshold = Number.isFinite(minSimParam) && minSimParam >= 35 && minSimParam <= 90
    ? ((100 - minSimParam) / 100) + 0.0049
    : Number(b.threshold || 0.55);
  const threshold = Math.min(0.65, Math.max(0.10, rawThreshold));
  const minPct = Number.isFinite(minSimParam) && minSimParam >= 35 && minSimParam <= 90
    ? Math.round(minSimParam)
    : Math.round((1 - threshold) * 100);
  const dist = bestMatchDistance(incoming, saved);
  const confidence = distanceToConfidence(dist);

  if (!Number.isFinite(dist) || dist > threshold) {
    return fail(res, `Verifikasi wajah gagal untuk ${person.nama} (kemiripan ${confidence}%, minimal ${minPct}%)`, 403);
  }

  const rawDevice = String(b.device_name || '').replace(/[\r\n\t]+/g, ' ').trim();
  const device = rawDevice ? `Mesin Wajah: ${rawDevice}`.slice(0, 60) : 'Web Face Kiosk';

  const mode = ['checkin', 'checkout', 'auto'].includes(b.mode) ? b.mode : 'auto';
  const result = await recordFaceAttendance({
    person,
    personType,
    mode,
    latitude: b.latitude ?? null,
    longitude: b.longitude ?? null,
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

// ====================================================================
// WALI KELAS (Guru) — PERSETUJUAN FOTO WAJAH SISWA KELAS PERWALIAN
// ====================================================================

router.get('/wali-kelas/roster', requireRole('guru'), asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  if (!req.guru) {
    return ok(res, { is_wali_kelas: false, kelas: [], siswa: [] }, 'Data guru tidak ditemukan', {
      total: 0, enrolled: 0, pending: 0, rejected: 0,
    });
  }

  const sekolahId = req.user.sekolah_id;
  const kelasList = await query(
    `SELECT id, nama_kelas, tingkat
       FROM kelas
      WHERE sekolah_id = ? AND wali_kelas_id = ?
      ORDER BY tingkat, nama_kelas`,
    [sekolahId, req.guru.id]
  );

  if (!kelasList.length) {
    return ok(res, { is_wali_kelas: false, kelas: [], siswa: [] }, 'Akun guru ini bukan wali kelas', {
      total: 0, enrolled: 0, pending: 0, rejected: 0,
    });
  }

  const tanggal = todayStr();
  const kelasIds = kelasList.map((k) => k.id);
  const placeholders = kelasIds.map(() => '?').join(',');

  const [siswaRows, faceRows] = await Promise.all([
    query(
      `SELECT s.id, s.nama, s.nis AS kode, k.id AS kelas_id, k.nama_kelas AS sublabel,
              a.jam_masuk, a.jam_pulang, a.status AS absen_status
         FROM siswa s
         JOIN kelas k ON k.id = s.kelas_id
         LEFT JOIN absensi a ON a.siswa_id = s.id AND a.tanggal = ?
        WHERE s.sekolah_id = ? AND s.status = 'aktif' AND s.kelas_id IN (${placeholders})
        ORDER BY k.tingkat, k.nama_kelas, s.nama`,
      [tanggal, sekolahId, ...kelasIds]
    ),
    query(
      `SELECT fp.person_id, fp.sample_count, fp.approval_status, fp.approved_at,
              fp.reject_note, fp.preview_data, fp.updated_at
         FROM face_profiles fp
         JOIN siswa s ON s.id = fp.person_id
        WHERE fp.sekolah_id = ? AND fp.person_type = 'siswa' AND s.kelas_id IN (${placeholders})`,
      [sekolahId, ...kelasIds]
    ),
  ]);

  const faceMap = new Map(faceRows.map((f) => [f.person_id, f]));
  const list = siswaRows.map((r) => {
    const fp = faceMap.get(r.id);
    const approvalStatus = fp ? (fp.approval_status || 'approved') : null;
    return {
      person_type: 'siswa',
      person_id: r.id,
      nama: r.nama,
      kode: r.kode || '',
      kelas_id: r.kelas_id,
      sublabel: r.sublabel || '',
      has_face: Boolean(fp),
      approval_status: approvalStatus,
      approved_at: fp?.approved_at || null,
      reject_note: fp?.reject_note || null,
      preview_data: fp?.preview_data || null,
      sample_count: fp ? toNum(fp.sample_count) : 0,
      face_updated_at: fp?.updated_at || null,
      jam_masuk: r.jam_masuk || null,
      jam_pulang: r.jam_pulang || null,
      absen_status: r.absen_status || null,
    };
  });

  list.sort((a, b) => {
    const rank = (x) => (x.approval_status === 'pending' ? 0 : (x.approval_status === 'rejected' ? 1 : 2));
    return rank(a) - rank(b);
  });

  return ok(res, {
    is_wali_kelas: true,
    kelas: kelasList,
    siswa: list,
  }, 'Daftar foto wajah siswa kelas perwalian dimuat', {
    total: list.length,
    enrolled: list.filter((x) => x.approval_status === 'approved').length,
    pending: list.filter((x) => x.approval_status === 'pending').length,
    rejected: list.filter((x) => x.approval_status === 'rejected').length,
  });
}));

router.post('/wali-kelas/siswa/:siswaId/review', requireRole('guru'), asyncHandler(async (req, res) => {
  await ensureFaceSchema();
  if (!req.guru) return fail(res, 'Profil guru tidak ditemukan', 403);

  const action = String(req.body?.action || '').trim().toLowerCase();
  if (!['approve', 'approved', 'reject', 'rejected'].includes(action)) {
    return fail(res, "Action harus 'approve' atau 'reject'", 400);
  }
  const isApprove = action.startsWith('approve');

  const siswa = await queryOne(
    `SELECT s.id, s.nama, s.nis, k.id AS kelas_id, k.nama_kelas, k.wali_kelas_id
       FROM siswa s
       JOIN kelas k ON k.id = s.kelas_id
      WHERE s.id = ? AND s.sekolah_id = ? AND s.status = 'aktif'
      LIMIT 1`,
    [req.params.siswaId, req.user.sekolah_id]
  );
  if (!siswa || siswa.wali_kelas_id !== req.guru.id) {
    return fail(res, 'Akses ditolak: Anda hanya dapat meninjau foto wajah siswa di kelas perwalian Anda', 403);
  }

  const row = await queryOne(
    `SELECT id FROM face_profiles
      WHERE sekolah_id = ? AND person_type = 'siswa' AND person_id = ?
      LIMIT 1`,
    [req.user.sekolah_id, siswa.id]
  );
  if (!row) return fail(res, `Siswa ${siswa.nama} belum mengirim foto sampel wajah`, 404);

  const note = isApprove
    ? null
    : (String(req.body?.note || '').trim().slice(0, 250) || 'Foto wajah belum sesuai, silakan rekam ulang dengan wajah terlihat jelas.');
  const nextStatus = isApprove ? 'approved' : 'rejected';

  await query(
    `UPDATE face_profiles
        SET approval_status = ?, approved_by = ?, approved_at = NOW(), reject_note = ?
      WHERE id = ?`,
    [nextStatus, req.user.id, note, row.id]
  );

  return ok(res, {
    person_type: 'siswa',
    person_id: siswa.id,
    nama: siswa.nama,
    nama_kelas: siswa.nama_kelas,
    approval_status: nextStatus,
    reject_note: note,
  }, isApprove
    ? `Foto wajah ${siswa.nama} (${siswa.nama_kelas}) disetujui oleh Wali Kelas dan siap digunakan untuk absensi`
    : `Foto wajah ${siswa.nama} (${siswa.nama_kelas}) ditolak`);
}));

module.exports = router;
