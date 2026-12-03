'use strict';

const { query, queryOne } = require('../db');

let _yayasanSchemaPromise = null;

/**
 * Memastikan kolom `yayasan` tersedia pada tabel `users` (dan `sekolah`)
 * agar akun Admin Yayasan dapat bekerja tanpa migrasi manual.
 */
async function ensureYayasanSchema() {
  if (_yayasanSchemaPromise) return _yayasanSchemaPromise;

  _yayasanSchemaPromise = (async () => {
    const userCols = await query(
      `SELECT COLUMN_NAME
         FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'yayasan'`
    );
    if (!userCols.length) {
      await query(
        `ALTER TABLE users ADD COLUMN yayasan VARCHAR(150) DEFAULT NULL AFTER jabatan`
      );
    }

    const idxRows = await query(
      `SELECT INDEX_NAME
         FROM INFORMATION_SCHEMA.STATISTICS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND INDEX_NAME = 'idx_users_yayasan'`
    );
    if (!idxRows.length) {
      await query(`CREATE INDEX idx_users_yayasan ON users (yayasan)`);
    }
  })().catch((err) => {
    _yayasanSchemaPromise = null;
    throw err;
  });

  return _yayasanSchemaPromise;
}

function normalizeYayasan(val) {
  if (val === undefined || val === null) return null;
  const trimmed = String(val).trim();
  return trimmed || null;
}

function isYayasanUser(user) {
  return Boolean(user && user.role === 'admin' && user.jabatan === 'yayasan');
}

/**
 * Mengambil seluruh unit sekolah yang tergabung dalam suatu yayasan,
 * diurutkan berdasarkan urutan jenjang pendidikan (PAUD -> TK -> SD -> SMP -> SMA/SMK).
 */
async function getYayasanSchools(yayasanName) {
  const name = normalizeYayasan(yayasanName);
  if (!name) return [];
  return query(
    `SELECT *
       FROM sekolah
      WHERE LOWER(TRIM(COALESCE(yayasan, ''))) = LOWER(TRIM(?))
      ORDER BY FIELD(UPPER(COALESCE(jenjang, '')),
                     'PAUD','TK','SD','MI','SMP','MTs','SMA','MA','SMK','SLB') = 0,
               FIELD(UPPER(COALESCE(jenjang, '')),
                     'PAUD','TK','SD','MI','SMP','MTs','SMA','MA','SMK','SLB'),
               nama`,
    [name]
  );
}

/**
 * Memastikan satu sekolah (`sekolahId`) benar-benar berada di bawah `yayasanName`.
 */
async function findYayasanSchool(yayasanName, sekolahId) {
  const name = normalizeYayasan(yayasanName);
  if (!name || !sekolahId) return null;
  return queryOne(
    `SELECT *
       FROM sekolah
      WHERE id = ?
        AND LOWER(TRIM(COALESCE(yayasan, ''))) = LOWER(TRIM(?))
      LIMIT 1`,
    [sekolahId, name]
  );
}

module.exports = {
  ensureYayasanSchema,
  normalizeYayasan,
  isYayasanUser,
  getYayasanSchools,
  findYayasanSchool,
};
