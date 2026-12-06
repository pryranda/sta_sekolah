'use strict';

const { query, queryOne } = require('../db');
const { uuid, todayStr, nowTimeStr } = require('./helpers');
const { cekRadius, ensurePegawaiAbsensiSchema } = require('./absensi');

const VALID_TYPES = ['siswa', 'guru', 'admin'];
const VALID_APPROVAL_STATUSES = ['pending', 'approved', 'rejected'];
const PREVIEW_DATA_RE = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_PREVIEW_DATA_LEN = 160000;
let _faceSchemaPromise = null;

/** Validasi data URL pratinjau foto wajah terkompresi (opsional). */
function sanitizePreviewData(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const val = String(raw).trim();
  if (!val) return null;
  if (val.length > MAX_PREVIEW_DATA_LEN || !PREVIEW_DATA_RE.test(val)) {
    return null;
  }
  return val;
}

/** Memastikan tabel `face_profiles` dan kolom persetujuan tersedia di database. */
async function ensureFaceSchema() {
  if (_faceSchemaPromise) return _faceSchemaPromise;

  _faceSchemaPromise = (async () => {
    await query(`
      CREATE TABLE IF NOT EXISTS face_profiles (
        id              CHAR(36)     NOT NULL PRIMARY KEY,
        sekolah_id      CHAR(36)     NOT NULL,
        person_type     ENUM('siswa','guru','admin') NOT NULL,
        person_id       CHAR(36)     NOT NULL,
        descriptors     JSON         NOT NULL,
        sample_count    INT          DEFAULT 1,
        photo_url       VARCHAR(255) DEFAULT NULL,
        preview_data    MEDIUMTEXT   DEFAULT NULL,
        approval_status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'approved',
        approved_by     CHAR(36)     DEFAULT NULL,
        approved_at     TIMESTAMP    NULL DEFAULT NULL,
        reject_note     VARCHAR(255) DEFAULT NULL,
        created_by      CHAR(36)     DEFAULT NULL,
        created_at      TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
        updated_at      TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_face_person (person_type, person_id),
        KEY idx_face_sekolah (sekolah_id, person_type),
        CONSTRAINT fk_face_sekolah FOREIGN KEY (sekolah_id) REFERENCES sekolah(id) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);

    const cols = await query(`SHOW COLUMNS FROM face_profiles`);
    const existing = new Set(cols.map((c) => c.Field));
    const alters = [];
    if (!existing.has('preview_data')) {
      alters.push('ADD COLUMN preview_data MEDIUMTEXT DEFAULT NULL AFTER photo_url');
    }
    if (!existing.has('approval_status')) {
      alters.push("ADD COLUMN approval_status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'approved' AFTER preview_data");
    }
    if (!existing.has('approved_by')) {
      alters.push('ADD COLUMN approved_by CHAR(36) DEFAULT NULL AFTER approval_status');
    }
    if (!existing.has('approved_at')) {
      alters.push('ADD COLUMN approved_at TIMESTAMP NULL DEFAULT NULL AFTER approved_by');
    }
    if (!existing.has('reject_note')) {
      alters.push('ADD COLUMN reject_note VARCHAR(255) DEFAULT NULL AFTER approved_at');
    }
    if (alters.length) {
      await query(`ALTER TABLE face_profiles ${alters.join(', ')}`);
    }
  })().catch((err) => {
    _faceSchemaPromise = null;
    throw err;
  });

  return _faceSchemaPromise;
}

/** Validasi dan normalisasi satu vektor wajah 128-dimensi. */
function normalizeVector(vec) {
  if (!Array.isArray(vec) || vec.length !== 128) {
    throw new Error('Descriptor wajah harus berupa array berisi 128 angka');
  }
  const out = new Array(128);
  for (let i = 0; i < 128; i += 1) {
    const n = Number(vec[i]);
    if (!Number.isFinite(n) || Math.abs(n) > 10) {
      throw new Error('Nilai descriptor wajah tidak valid');
    }
    out[i] = Math.round(n * 1e6) / 1e6;
  }
  return out;
}

/** Validasi 1..5 sampel descriptor wajah untuk enrollment. */
function validateDescriptors(raw) {
  let list = raw;
  if (Array.isArray(raw) && raw.length === 128 && typeof raw[0] === 'number') {
    list = [raw];
  }
  if (!Array.isArray(list) || !list.length) {
    throw new Error('Minimal 1 sampel wajah wajib dikirim');
  }
  if (list.length > 5) {
    throw new Error('Maksimal 5 sampel wajah per orang');
  }
  return list.map(normalizeVector);
}

function parseStoredDescriptors(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  if (parsed.length === 128 && typeof parsed[0] === 'number') return [parsed];
  return parsed.filter((v) => Array.isArray(v) && v.length === 128);
}

function euclideanDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < 128; i += 1) {
    const d = Number(a[i]) - Number(b[i]);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

function bestMatchDistance(incomingVec, savedVectors) {
  let best = Infinity;
  for (const vec of savedVectors) {
    const dist = euclideanDistance(incomingVec, vec);
    if (dist < best) best = dist;
  }
  return best;
}

function distanceToConfidence(distance) {
  if (!Number.isFinite(distance)) return 0;
  return Math.max(0, Math.min(100, Math.round((1 - distance) * 100)));
}

function timeStrToSeconds(t) {
  if (!t) return null;
  const parts = String(t).split(':').map((x) => parseInt(x, 10) || 0);
  return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
}

/** Resolve target identitas di dalam sekolah pemanggil. */
async function resolvePerson(sekolahId, personType, personId) {
  if (!sekolahId || !VALID_TYPES.includes(personType) || !personId) return null;
  if (personType === 'siswa') {
    return queryOne(
      `SELECT s.id, s.sekolah_id, s.kelas_id, s.nama, s.nis AS kode, k.nama_kelas AS sublabel
         FROM siswa s
         LEFT JOIN kelas k ON k.id = s.kelas_id
        WHERE s.id = ? AND s.sekolah_id = ? AND s.status = 'aktif'
        LIMIT 1`,
      [personId, sekolahId]
    );
  }
  if (personType === 'guru') {
    return queryOne(
      `SELECT id, sekolah_id, nama, nip AS kode, 'Guru' AS sublabel
         FROM guru
        WHERE id = ? AND sekolah_id = ? AND status = 'aktif'
        LIMIT 1`,
      [personId, sekolahId]
    );
  }
  return queryOne(
    `SELECT id, sekolah_id, COALESCE(nama, username) AS nama, username AS kode,
            CASE WHEN jabatan = 'keuangan' THEN 'Admin Keuangan' ELSE 'Admin Sekolah' END AS sublabel
       FROM users
      WHERE id = ? AND sekolah_id = ? AND role = 'admin' AND COALESCE(jabatan, '') <> 'yayasan' AND is_active = 1
      LIMIT 1`,
    [personId, sekolahId]
  );
}

/** Resolve target milik user yang sedang login (self-service). */
function resolveSelfTarget(req) {
  const u = req.user;
  if (!u || !u.sekolah_id) return null;
  if (u.role === 'siswa' && req.siswa) {
    return {
      sekolah_id: u.sekolah_id,
      person_type: 'siswa',
      person_id: req.siswa.id,
      nama: req.siswa.nama,
      sublabel: req.siswa.nama_kelas || 'Siswa',
    };
  }
  if (u.role === 'guru' && req.guru) {
    return {
      sekolah_id: u.sekolah_id,
      person_type: 'guru',
      person_id: req.guru.id,
      nama: req.guru.nama,
      sublabel: 'Guru',
    };
  }
  if (u.role === 'admin' && u.jabatan !== 'yayasan') {
    return {
      sekolah_id: u.sekolah_id,
      person_type: 'admin',
      person_id: u.id,
      nama: u.nama || u.username,
      sublabel: u.jabatan === 'keuangan' ? 'Admin Keuangan' : 'Admin Sekolah',
    };
  }
  return null;
}

function getAttendanceTableSpec(personType) {
  if (personType === 'siswa') {
    return { table: 'absensi', ownerCol: 'siswa_id', pulangCol: 'jam_pulang', hasSekolahId: false };
  }
  if (personType === 'guru') {
    return { table: 'absensi_guru', ownerCol: 'guru_id', pulangCol: 'jam_keluar', hasSekolahId: false };
  }
  return { table: 'absensi_admin', ownerCol: 'user_id', pulangCol: 'jam_keluar', hasSekolahId: true };
}

/**
 * Mencatat Check-In atau Check-Out berdasarkan hasil pencocokan wajah.
 * Pada mode 'auto' (kiosk), jika baru saja check-in (< kioskCooldownSec),
 * mengembalikan status 'cooldown' tanpa langsung melakukan check-out.
 */
async function recordFaceAttendance({
  person,
  personType,
  mode = 'auto',
  latitude = null,
  longitude = null,
  device = 'Web Face Recognition',
  kioskCooldownSec = 600,
}) {
  await ensurePegawaiAbsensiSchema();
  const spec = getAttendanceTableSpec(personType);
  const tanggal = todayStr();
  const sekolah = await queryOne(`SELECT jam_masuk FROM sekolah WHERE id = ?`, [person.sekolah_id]);
  const batas = sekolah?.jam_masuk || '07:00:00';

  const existing = await queryOne(
    `SELECT * FROM ${spec.table} WHERE ${spec.ownerCol} = ? AND tanggal = ? LIMIT 1`,
    [person.id, tanggal]
  );

  let effectiveMode = mode;
  if (mode === 'auto') {
    if (!existing || !existing.jam_masuk) {
      effectiveMode = 'checkin';
    } else if (!existing[spec.pulangCol]) {
      const nowSec = timeStrToSeconds(nowTimeStr());
      const inSec = timeStrToSeconds(existing.jam_masuk);
      if (kioskCooldownSec > 0 && inSec !== null && nowSec !== null && (nowSec - inSec) < kioskCooldownSec) {
        return {
          ok: true,
          skipped: true,
          reason: 'cooldown',
          action: 'already_checked_in',
          row: {
            id: existing.id,
            tanggal: existing.tanggal,
            status: existing.status,
            jam_masuk: existing.jam_masuk,
            jam_pulang: existing[spec.pulangCol] || null,
            is_terlambat: existing.jam_masuk > batas,
          },
          message: `${person.nama} sudah Check-In pada ${String(existing.jam_masuk).slice(0, 5)}`,
        };
      }
      effectiveMode = 'checkout';
    } else {
      return {
        ok: true,
        skipped: true,
        reason: 'completed',
        action: 'already_completed',
        row: {
          id: existing.id,
          tanggal: existing.tanggal,
          status: existing.status,
          jam_masuk: existing.jam_masuk,
          jam_pulang: existing[spec.pulangCol],
          is_terlambat: existing.jam_masuk > batas,
        },
        message: `${person.nama} sudah selesai absen hari ini (${String(existing.jam_masuk).slice(0, 5)} – ${String(existing[spec.pulangCol]).slice(0, 5)})`,
      };
    }
  }

  if (effectiveMode === 'checkin') {
    if (existing && existing.jam_masuk) {
      return {
        ok: false,
        status: 409,
        message: `${person.nama} sudah melakukan check-in hari ini pada ${String(existing.jam_masuk).slice(0, 5)}`,
      };
    }

    const cek = await cekRadius(person.sekolah_id, latitude, longitude);
    if (!cek.ok) {
      return {
        ok: false,
        status: 400,
        message: `Lokasi berada ${cek.jarak}m dari sekolah (maksimal ${cek.radius}m)`,
      };
    }

    const jamMasuk = nowTimeStr();
    const terlambat = jamMasuk > batas;
    const jarakStr = cek.jarak != null ? String(cek.jarak) : null;

    if (existing) {
      if (personType === 'siswa') {
        await query(
          `UPDATE absensi
              SET status = 'hadir', jam_masuk = ?, latitude = ?, longitude = ?,
                  jarak = ?, device = ?, approval_status = ''
            WHERE id = ?`,
          [jamMasuk, latitude || null, longitude || null, jarakStr, device, existing.id]
        );
      } else {
        await query(
          `UPDATE ${spec.table}
              SET status = 'hadir', jam_masuk = ?, latitude = ?, longitude = ?,
                  jarak = ?, device = ?
            WHERE id = ?`,
          [jamMasuk, latitude || null, longitude || null, jarakStr, device, existing.id]
        );
      }
    } else if (personType === 'siswa') {
      await query(
        `INSERT INTO absensi
           (id, siswa_id, kelas_id, tanggal, status, jam_masuk,
            latitude, longitude, jarak, device, approval_status)
         VALUES (?,?,?,?,'hadir',?,?,?,?,?, '')`,
        [uuid(), person.id, person.kelas_id || null, tanggal, jamMasuk,
         latitude || null, longitude || null, jarakStr, device]
      );
    } else if (spec.hasSekolahId) {
      await query(
        `INSERT INTO ${spec.table}
           (id, ${spec.ownerCol}, sekolah_id, tanggal, jam_masuk, status,
            latitude, longitude, jarak, device)
         VALUES (?,?,?,?,?,'hadir',?,?,?,?)`,
        [uuid(), person.id, person.sekolah_id, tanggal, jamMasuk,
         latitude || null, longitude || null, jarakStr, device]
      );
    } else {
      await query(
        `INSERT INTO ${spec.table}
           (id, ${spec.ownerCol}, tanggal, jam_masuk, status,
            latitude, longitude, jarak, device)
         VALUES (?,?,?,?,'hadir',?,?,?,?)`,
        [uuid(), person.id, tanggal, jamMasuk,
         latitude || null, longitude || null, jarakStr, device]
      );
    }

    const row = await queryOne(
      `SELECT id, tanggal, status, jam_masuk, ${spec.pulangCol} AS jam_pulang
         FROM ${spec.table} WHERE ${spec.ownerCol} = ? AND tanggal = ? LIMIT 1`,
      [person.id, tanggal]
    );
    return {
      ok: true,
      skipped: false,
      action: 'checkin',
      is_terlambat: terlambat,
      row: { ...row, is_terlambat: terlambat },
      message: terlambat
        ? `Check-in ${person.nama} tercatat pada ${jamMasuk.slice(0, 5)} (terlambat dari ${batas.slice(0, 5)})`
        : `Check-in ${person.nama} tercatat pada ${jamMasuk.slice(0, 5)}`,
    };
  }

  if (effectiveMode === 'checkout') {
    if (!existing || !existing.jam_masuk) {
      return { ok: false, status: 400, message: `${person.nama} belum melakukan check-in hari ini` };
    }
    if (existing[spec.pulangCol]) {
      return {
        ok: false,
        status: 409,
        message: `${person.nama} sudah check-out hari ini pada ${String(existing[spec.pulangCol]).slice(0, 5)}`,
      };
    }
    const jamPulang = nowTimeStr();
    await query(`UPDATE ${spec.table} SET ${spec.pulangCol} = ? WHERE id = ?`, [jamPulang, existing.id]);
    const row = await queryOne(
      `SELECT id, tanggal, status, jam_masuk, ${spec.pulangCol} AS jam_pulang
         FROM ${spec.table} WHERE id = ? LIMIT 1`,
      [existing.id]
    );
    return {
      ok: true,
      skipped: false,
      action: 'checkout',
      is_terlambat: existing.jam_masuk > batas,
      row: { ...row, is_terlambat: existing.jam_masuk > batas },
      message: `Check-out ${person.nama} tercatat pada ${jamPulang.slice(0, 5)}`,
    };
  }

  return { ok: false, status: 400, message: 'Mode absensi harus auto, checkin, atau checkout' };
}

module.exports = {
  VALID_TYPES,
  VALID_APPROVAL_STATUSES,
  ensureFaceSchema,
  sanitizePreviewData,
  normalizeVector,
  validateDescriptors,
  parseStoredDescriptors,
  euclideanDistance,
  bestMatchDistance,
  distanceToConfidence,
  resolvePerson,
  resolveSelfTarget,
  getAttendanceTableSpec,
  recordFaceAttendance,
};
