'use strict';

const { query, queryOne } = require('../db');
const {
  ok, fail, asyncHandler, uuid, todayStr, nowTimeStr, toNum, jarakMeter,
} = require('./helpers');

let _schemaReadyPromise = null;

/**
 * Memastikan tabel `absensi_admin` serta kolom GPS pada `absensi_guru` tersedia
 * tanpa mengharuskan migrasi manual dijalankan lebih dulu.
 */
async function ensurePegawaiAbsensiSchema() {
  if (_schemaReadyPromise) return _schemaReadyPromise;

  _schemaReadyPromise = (async () => {
    await query(`
      CREATE TABLE IF NOT EXISTS absensi_admin (
        id         CHAR(36)  NOT NULL PRIMARY KEY,
        user_id    CHAR(36)  NOT NULL,
        sekolah_id CHAR(36)  NOT NULL,
        tanggal    DATE      NOT NULL,
        jam_masuk  TIME      DEFAULT NULL,
        jam_keluar TIME      DEFAULT NULL,
        status     ENUM('hadir','izin','sakit','alpha') DEFAULT 'hadir',
        keterangan TEXT,
        latitude   VARCHAR(40) DEFAULT NULL,
        longitude  VARCHAR(40) DEFAULT NULL,
        jarak      VARCHAR(20) DEFAULT NULL,
        device     VARCHAR(60) DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_absensi_admin (user_id, tanggal),
        KEY idx_absensi_admin_tanggal (tanggal),
        CONSTRAINT fk_aa_user    FOREIGN KEY (user_id)    REFERENCES users(id)   ON DELETE CASCADE,
        CONSTRAINT fk_aa_sekolah FOREIGN KEY (sekolah_id) REFERENCES sekolah(id) ON DELETE CASCADE
      ) ENGINE=InnoDB
    `);

    const cols = await query(
      `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'absensi_guru'`
    );
    const existing = new Set(cols.map((c) => c.COLUMN_NAME));
    const missing = [
      ['latitude', 'VARCHAR(40) DEFAULT NULL'],
      ['longitude', 'VARCHAR(40) DEFAULT NULL'],
      ['jarak', 'VARCHAR(20) DEFAULT NULL'],
      ['device', 'VARCHAR(60) DEFAULT NULL'],
    ].filter(([name]) => !existing.has(name));

    if (missing.length) {
      const alters = missing.map(([name, def]) => `ADD COLUMN ${name} ${def}`);
      await query(`ALTER TABLE absensi_guru ${alters.join(', ')}`);
    }
  })().catch((err) => {
    _schemaReadyPromise = null;
    throw err;
  });

  return _schemaReadyPromise;
}

/**
 * Validasi radius lokasi sekolah berdasarkan koordinat perangkat.
 */
async function cekRadius(sekolahId, lat, lon) {
  const sekolah = await queryOne(
    `SELECT latitude, longitude, radius_maksimal FROM sekolah WHERE id = ?`,
    [sekolahId]
  );
  if (!sekolah) return { ok: true, jarak: null };

  const sLat = toNum(sekolah.latitude);
  const sLon = toNum(sekolah.longitude);
  const radius = toNum(sekolah.radius_maksimal, 0);

  if (!sLat || !sLon || !radius) return { ok: true, jarak: null };
  const uLat = toNum(lat, 0);
  const uLon = toNum(lon, 0);
  if (!uLat || !uLon) return { ok: true, jarak: null };

  const jarak = jarakMeter(uLat, uLon, sLat, sLon);
  return { ok: jarak <= radius, jarak, radius };
}

function formatSelfRow(row, batasMasuk) {
  if (!row) return null;
  const jamPulang = row.jam_keluar || null;
  return {
    id: row.id,
    tanggal: row.tanggal,
    status: row.status,
    jam_masuk: row.jam_masuk,
    jam_pulang: jamPulang,
    jam_keluar: jamPulang,
    keterangan: row.keterangan || null,
    latitude: row.latitude || null,
    longitude: row.longitude || null,
    jarak: row.jarak || null,
    approval_status: '',
    is_terlambat: !!(row.jam_masuk && batasMasuk && row.jam_masuk > batasMasuk),
  };
}

/**
 * Memasang endpoint absensi mandiri (`/absensi`, `/absensi/today`,
 * `/absensi/history`, `/absensi/checkin`, `/absensi/checkout`, `/absensi/request`)
 * dengan format respons identik dengan endpoint siswa.
 */
function mountSelfAbsensiRoutes(router, {
  table,
  ownerColumn,
  resolveOwner,
  includeSekolahIdOnInsert = false,
}) {
  router.get('/absensi', asyncHandler(async (req, res) => {
    await ensurePegawaiAbsensiSchema();
    const owner = await resolveOwner(req, res); if (!owner) return;

    const where = [`${ownerColumn} = ?`];
    const params = [owner.id];
    if (req.query.bulan) { where.push('MONTH(tanggal) = ?'); params.push(toNum(req.query.bulan)); }
    if (req.query.tahun) { where.push('YEAR(tanggal) = ?'); params.push(toNum(req.query.tahun)); }

    const sekolah = await queryOne(`SELECT jam_masuk FROM sekolah WHERE id = ?`, [owner.sekolah_id]);
    const batas = sekolah?.jam_masuk || '07:00:00';

    const rows = await query(
      `SELECT id, tanggal, status, jam_masuk, jam_keluar, keterangan, latitude, longitude, jarak
         FROM ${table}
        WHERE ${where.join(' AND ')}
        ORDER BY tanggal DESC
        LIMIT 400`,
      params
    );

    const absensi = rows.map((r) => formatSelfRow(r, batas));

    const rekapRow = await queryOne(
      `SELECT
         SUM(status = 'hadir') AS hadir,
         SUM(status = 'izin')  AS izin,
         SUM(status = 'sakit') AS sakit,
         SUM(status = 'alpha') AS alpha,
         COUNT(*)              AS total
       FROM ${table}
       WHERE ${ownerColumn} = ?`,
      [owner.id]
    );

    const rekap = {
      hadir: toNum(rekapRow?.hadir),
      izin: toNum(rekapRow?.izin),
      sakit: toNum(rekapRow?.sakit),
      alpha: toNum(rekapRow?.alpha),
      total: toNum(rekapRow?.total),
    };

    return ok(res, { absensi, rekap }, 'Absensi berhasil dimuat');
  }));

  router.get('/absensi/today', asyncHandler(async (req, res) => {
    await ensurePegawaiAbsensiSchema();
    const owner = await resolveOwner(req, res); if (!owner) return;

    const sekolah = await queryOne(`SELECT jam_masuk FROM sekolah WHERE id = ?`, [owner.sekolah_id]);
    const batas = sekolah?.jam_masuk || '07:00:00';

    const row = await queryOne(
      `SELECT id, tanggal, jam_masuk, jam_keluar, status, keterangan, latitude, longitude, jarak
         FROM ${table}
        WHERE ${ownerColumn} = ? AND tanggal = ?`,
      [owner.id, todayStr()]
    );

    return ok(res, formatSelfRow(row, batas), row ? 'Absensi hari ini' : 'Belum absen hari ini');
  }));

  router.get('/absensi/history', asyncHandler(async (req, res) => {
    await ensurePegawaiAbsensiSchema();
    const owner = await resolveOwner(req, res); if (!owner) return;
    const limit = Math.max(1, Math.min(parseInt(toNum(req.query.limit, 60), 10), 365));

    const sekolah = await queryOne(`SELECT jam_masuk FROM sekolah WHERE id = ?`, [owner.sekolah_id]);
    const batas = sekolah?.jam_masuk || '07:00:00';

    const rows = await query(
      `SELECT id, tanggal, jam_masuk, jam_keluar, status, keterangan, latitude, longitude, jarak
         FROM ${table}
        WHERE ${ownerColumn} = ?
        ORDER BY tanggal DESC LIMIT ${limit}`,
      [owner.id]
    );

    return ok(res, rows.map((r) => formatSelfRow(r, batas)), 'Riwayat absensi berhasil dimuat');
  }));

  router.post('/absensi/checkin', asyncHandler(async (req, res) => {
    await ensurePegawaiAbsensiSchema();
    const owner = await resolveOwner(req, res); if (!owner) return;
    const b = req.body || {};
    const tanggal = todayStr();

    const existing = await queryOne(
      `SELECT * FROM ${table} WHERE ${ownerColumn} = ? AND tanggal = ?`,
      [owner.id, tanggal]
    );
    if (existing && existing.jam_masuk) {
      return fail(res, 'Anda sudah melakukan check-in hari ini', 409);
    }

    const cek = await cekRadius(owner.sekolah_id, b.latitude, b.longitude);
    if (!cek.ok) {
      return fail(res, `Anda berada ${cek.jarak}m dari sekolah. Maksimal ${cek.radius}m.`, 400);
    }

    const jamMasuk = nowTimeStr();
    const sekolah = await queryOne(`SELECT jam_masuk FROM sekolah WHERE id = ?`, [owner.sekolah_id]);
    const batas = sekolah?.jam_masuk || '07:00:00';
    const terlambat = jamMasuk > batas;
    const jarakStr = b.jarak != null ? String(b.jarak) : (cek.jarak != null ? String(cek.jarak) : null);

    if (existing) {
      await query(
        `UPDATE ${table}
            SET status = 'hadir', jam_masuk = ?, keterangan = ?,
                latitude = ?, longitude = ?, jarak = ?, device = ?
          WHERE id = ?`,
        [jamMasuk, b.keterangan || null, b.latitude || null, b.longitude || null,
         jarakStr, b.device || 'Flutter Mobile', existing.id]
      );
    } else if (includeSekolahIdOnInsert) {
      await query(
        `INSERT INTO ${table}
           (id, ${ownerColumn}, sekolah_id, tanggal, jam_masuk, status, keterangan,
            latitude, longitude, jarak, device)
         VALUES (?,?,?,?,?,'hadir',?,?,?,?,?)`,
        [uuid(), owner.id, owner.sekolah_id, tanggal, jamMasuk, b.keterangan || null,
         b.latitude || null, b.longitude || null, jarakStr, b.device || 'Flutter Mobile']
      );
    } else {
      await query(
        `INSERT INTO ${table}
           (id, ${ownerColumn}, tanggal, jam_masuk, status, keterangan,
            latitude, longitude, jarak, device)
         VALUES (?,?,?,?,'hadir',?,?,?,?,?)`,
        [uuid(), owner.id, tanggal, jamMasuk, b.keterangan || null,
         b.latitude || null, b.longitude || null, jarakStr, b.device || 'Flutter Mobile']
      );
    }

    const row = await queryOne(
      `SELECT id, tanggal, status, jam_masuk, jam_keluar, keterangan, latitude, longitude, jarak
         FROM ${table} WHERE ${ownerColumn} = ? AND tanggal = ?`,
      [owner.id, tanggal]
    );

    return ok(
      res,
      formatSelfRow(row, batas),
      terlambat
        ? `Check-in berhasil pada ${jamMasuk.slice(0, 5)} (terlambat dari ${batas.slice(0, 5)})`
        : `Check-in berhasil pada ${jamMasuk.slice(0, 5)}`
    );
  }));

  router.post('/absensi/checkout', asyncHandler(async (req, res) => {
    await ensurePegawaiAbsensiSchema();
    const owner = await resolveOwner(req, res); if (!owner) return;
    const tanggal = todayStr();

    const existing = await queryOne(
      `SELECT * FROM ${table} WHERE ${ownerColumn} = ? AND tanggal = ?`,
      [owner.id, tanggal]
    );
    if (!existing || !existing.jam_masuk) {
      return fail(res, 'Anda belum melakukan check-in hari ini', 400);
    }
    if (existing.jam_keluar) {
      return fail(res, 'Anda sudah melakukan check-out hari ini', 409);
    }

    const jamKeluar = nowTimeStr();
    await query(`UPDATE ${table} SET jam_keluar = ? WHERE id = ?`, [jamKeluar, existing.id]);

    const sekolah = await queryOne(`SELECT jam_masuk FROM sekolah WHERE id = ?`, [owner.sekolah_id]);
    const batas = sekolah?.jam_masuk || '07:00:00';
    const row = await queryOne(
      `SELECT id, tanggal, status, jam_masuk, jam_keluar, keterangan, latitude, longitude, jarak
         FROM ${table} WHERE id = ?`,
      [existing.id]
    );

    return ok(res, formatSelfRow(row, batas), `Check-out berhasil pada ${jamKeluar.slice(0, 5)}`);
  }));

  router.post('/absensi/request', asyncHandler(async (req, res) => {
    await ensurePegawaiAbsensiSchema();
    const owner = await resolveOwner(req, res); if (!owner) return;
    const b = req.body || {};

    const status = (b.status || '').toLowerCase();
    if (!['izin', 'sakit'].includes(status)) {
      return fail(res, 'Status permohonan harus izin atau sakit', 400);
    }
    if (!b.keterangan || !String(b.keterangan).trim()) {
      return fail(res, 'Keterangan wajib diisi', 400);
    }

    const tanggal = b.tanggal || todayStr();
    const existing = await queryOne(
      `SELECT * FROM ${table} WHERE ${ownerColumn} = ? AND tanggal = ?`,
      [owner.id, tanggal]
    );

    if (existing) {
      if (existing.jam_masuk) {
        return fail(res, 'Anda sudah tercatat hadir pada tanggal tersebut', 409);
      }
      await query(
        `UPDATE ${table} SET status = ?, keterangan = ? WHERE id = ?`,
        [status, String(b.keterangan).trim(), existing.id]
      );
    } else if (includeSekolahIdOnInsert) {
      await query(
        `INSERT INTO ${table} (id, ${ownerColumn}, sekolah_id, tanggal, status, keterangan)
         VALUES (?,?,?,?,?,?)`,
        [uuid(), owner.id, owner.sekolah_id, tanggal, status, String(b.keterangan).trim()]
      );
    } else {
      await query(
        `INSERT INTO ${table} (id, ${ownerColumn}, tanggal, status, keterangan)
         VALUES (?,?,?,?,?)`,
        [uuid(), owner.id, tanggal, status, String(b.keterangan).trim()]
      );
    }

    const row = await queryOne(
      `SELECT id, tanggal, status, jam_masuk, jam_keluar, keterangan
         FROM ${table} WHERE ${ownerColumn} = ? AND tanggal = ?`,
      [owner.id, tanggal]
    );

    return ok(res, formatSelfRow(row, null), `Pengajuan ${status} berhasil dicatat.`);
  }));
}

module.exports = {
  cekRadius,
  ensurePegawaiAbsensiSchema,
  mountSelfAbsensiRoutes,
};
