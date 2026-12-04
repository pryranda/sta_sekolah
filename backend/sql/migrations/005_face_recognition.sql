-- Tabel profil wajah (128-d face descriptors) untuk absensi Face Recognition di web
CREATE TABLE IF NOT EXISTS face_profiles (
  id           CHAR(36)     NOT NULL PRIMARY KEY,
  sekolah_id   CHAR(36)     NOT NULL,
  person_type  ENUM('siswa','guru','admin') NOT NULL,
  person_id    CHAR(36)     NOT NULL,
  descriptors  JSON         NOT NULL,
  sample_count INT          DEFAULT 1,
  photo_url    VARCHAR(255) DEFAULT NULL,
  created_by   CHAR(36)     DEFAULT NULL,
  created_at   TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP    DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_face_person (person_type, person_id),
  KEY idx_face_sekolah (sekolah_id, person_type),
  CONSTRAINT fk_face_sekolah FOREIGN KEY (sekolah_id) REFERENCES sekolah(id) ON DELETE CASCADE
) ENGINE=InnoDB;
