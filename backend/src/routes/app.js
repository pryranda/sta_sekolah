'use strict';

const fs = require('fs');
const path = require('path');
const express = require('express');

const { ok, fail, asyncHandler, toNum } = require('../utils/helpers');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

const VERSION_FILE = path.resolve(__dirname, '..', '..', 'app-version.json');
const DEFAULT_VERSION = {
  latest_version: '1.0.0',
  latest_build: 1,
  min_version: '1.0.0',
  min_build: 1,
  force_update: false,
  release_notes: '',
  android_url: 'https://play.google.com/store/apps/details?id=com.sarnap.sekolah',
  ios_url: '',
};

function readVersionConfig() {
  try {
    if (fs.existsSync(VERSION_FILE)) {
      const raw = fs.readFileSync(VERSION_FILE, 'utf8');
      return { ...DEFAULT_VERSION, ...JSON.parse(raw) };
    }
  } catch (err) {
    console.error('[WARN] Gagal membaca app-version.json:', err.message);
  }
  return { ...DEFAULT_VERSION };
}

router.get('/version', asyncHandler(async (_req, res) => {
  return ok(res, readVersionConfig(), 'Info versi aplikasi berhasil dimuat');
}));

router.put('/version', authenticate, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const b = req.body || {};
  const current = readVersionConfig();

  const next = {
    latest_version: b.latest_version !== undefined
      ? String(b.latest_version).trim()
      : current.latest_version,
    latest_build: b.latest_build !== undefined
      ? toNum(b.latest_build, current.latest_build)
      : current.latest_build,
    min_version: b.min_version !== undefined
      ? String(b.min_version).trim()
      : current.min_version,
    min_build: b.min_build !== undefined
      ? toNum(b.min_build, current.min_build)
      : current.min_build,
    force_update: b.force_update !== undefined
      ? Boolean(b.force_update)
      : current.force_update,
    release_notes: b.release_notes !== undefined
      ? String(b.release_notes)
      : current.release_notes,
    android_url: b.android_url !== undefined
      ? String(b.android_url).trim()
      : current.android_url,
    ios_url: b.ios_url !== undefined
      ? String(b.ios_url).trim()
      : current.ios_url,
  };

  if (!next.latest_version) return fail(res, 'latest_version wajib diisi', 400);
  if (!next.min_version) return fail(res, 'min_version wajib diisi', 400);

  fs.writeFileSync(VERSION_FILE, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return ok(res, next, 'Konfigurasi versi aplikasi diperbarui');
}));

module.exports = router;
