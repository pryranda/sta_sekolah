-- Menyelaraskan absensi guru (GPS) dan menambah tabel absensi mandiri admin
ALTER TABLE absensi_guru
  ADD COLUMN IF NOT EXISTS latitude  VARCHAR(40) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS longitude VARCHAR(40) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS jarak     VARCHAR(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS device    VARCHAR(60) DEFAULT NULL;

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
) ENGINE=InnoDB;
