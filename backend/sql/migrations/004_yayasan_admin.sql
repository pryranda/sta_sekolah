-- Kolom yayasan pada tabel users untuk akun Admin Yayasan
-- (role='admin', jabatan='yayasan', sekolah_id=NULL)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS yayasan VARCHAR(150) DEFAULT NULL AFTER jabatan;

CREATE INDEX IF NOT EXISTS idx_users_yayasan ON users (yayasan);
