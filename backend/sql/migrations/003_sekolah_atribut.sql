-- Atribut identitas tambahan untuk tabel sekolah (NPSN, Gugus, Jenjang, Kepala Sekolah, Wilayah)
ALTER TABLE sekolah
  ADD COLUMN IF NOT EXISTS npsn               VARCHAR(20)  DEFAULT NULL AFTER nama,
  ADD COLUMN IF NOT EXISTS gugus_sekolah      VARCHAR(100) DEFAULT NULL AFTER npsn,
  ADD COLUMN IF NOT EXISTS jenjang            VARCHAR(30)  DEFAULT NULL AFTER gugus_sekolah,
  ADD COLUMN IF NOT EXISTS status_sekolah     VARCHAR(20)  DEFAULT NULL AFTER jenjang,
  ADD COLUMN IF NOT EXISTS akreditasi         VARCHAR(15)  DEFAULT NULL AFTER status_sekolah,
  ADD COLUMN IF NOT EXISTS yayasan            VARCHAR(150) DEFAULT NULL AFTER akreditasi,
  ADD COLUMN IF NOT EXISTS kepala_sekolah     VARCHAR(150) DEFAULT NULL AFTER yayasan,
  ADD COLUMN IF NOT EXISTS nip_kepala_sekolah VARCHAR(40)  DEFAULT NULL AFTER kepala_sekolah,
  ADD COLUMN IF NOT EXISTS kecamatan          VARCHAR(100) DEFAULT NULL AFTER alamat,
  ADD COLUMN IF NOT EXISTS kabupaten_kota     VARCHAR(100) DEFAULT NULL AFTER kecamatan,
  ADD COLUMN IF NOT EXISTS provinsi           VARCHAR(100) DEFAULT NULL AFTER kabupaten_kota;
