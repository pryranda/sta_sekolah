import 'package:flutter/foundation.dart';
import '../services/school_service.dart';

class SchoolProvider with ChangeNotifier {
  String _idSekolah = '';
  String _namaSekolah = '';
  String _npsn = '';
  String _gugusSekolah = '';
  String _jenjang = '';
  String _statusSekolah = '';
  String _akreditasi = '';
  String _yayasan = '';
  String _kepalaSekolah = '';
  String _nipKepalaSekolah = '';
  String _alamatSekolah = '';
  String _kecamatan = '';
  String _kabupatenKota = '';
  String _provinsi = '';
  String _teleponSekolah = '';
  String _emailSekolah = '';
  String _websiteSekolah = '';
  String _logoUrl = '';
  double _latitude = 0.0;
  double _longitude = 0.0;
  double _radiusMaksimal = 0.0;
  String _jamMasuk = '';
  String _jamPulang = '';

  bool _isLoading = false;
  bool _isLoaded = false;

  // Getters
  String get idSekolah => _idSekolah;
  String get namaSekolah => _namaSekolah;
  String get npsn => _npsn;
  String get gugusSekolah => _gugusSekolah;
  String get jenjang => _jenjang;
  String get statusSekolah => _statusSekolah;
  String get akreditasi => _akreditasi;
  String get yayasan => _yayasan;
  String get kepalaSekolah => _kepalaSekolah;
  String get nipKepalaSekolah => _nipKepalaSekolah;
  String get alamatSekolah => _alamatSekolah;
  String get kecamatan => _kecamatan;
  String get kabupatenKota => _kabupatenKota;
  String get provinsi => _provinsi;
  String get teleponSekolah => _teleponSekolah;
  String get emailSekolah => _emailSekolah;
  String get websiteSekolah => _websiteSekolah;
  String get logoUrl => _logoUrl;
  double get latitude => _latitude;
  double get longitude => _longitude;
  double get radiusMaksimal => _radiusMaksimal;
  String get jamMasuk => _jamMasuk;
  String get jamPulang => _jamPulang;
  bool get isLoading => _isLoading;
  bool get isLoaded => _isLoaded;

  Future<void> reset() async {
    _idSekolah = '';
    _namaSekolah = '';
    _npsn = '';
    _gugusSekolah = '';
    _jenjang = '';
    _statusSekolah = '';
    _akreditasi = '';
    _yayasan = '';
    _kepalaSekolah = '';
    _nipKepalaSekolah = '';
    _alamatSekolah = '';
    _kecamatan = '';
    _kabupatenKota = '';
    _provinsi = '';
    _teleponSekolah = '';
    _emailSekolah = '';
    _websiteSekolah = '';
    _logoUrl = '';
    _latitude = 0.0;
    _longitude = 0.0;
    _radiusMaksimal = 0.0;
    _jamMasuk = '';
    _jamPulang = '';
    _isLoading = false;
    _isLoaded = false;
    await SchoolService.clearCache();
    notifyListeners();
  }

  Future<void> loadSchoolProfile({bool forceReload = false}) async {
    if (forceReload) {
      _isLoaded = false;
      await SchoolService.clearCache();
    }
    await loadSchoolData();
  }

  Future<void> loadSchoolData() async {
    if (_isLoaded) return;

    _isLoading = true;
    notifyListeners();

    try {
      final schoolData = await SchoolService.getSchoolInfo();
      if (schoolData != null) {
        _updateFromData(schoolData);
        await SchoolService.cacheSchoolInfo(schoolData);
        await SchoolService.saveLastSchoolId(_idSekolah);
      } else {
        await SchoolService.clearCache();
      }
    } catch (e) {
      debugPrint('Error loading school data: $e');
      final cachedData = await SchoolService.getCachedSchoolInfo();
      if (cachedData != null) {
        _updateFromData(cachedData);
      }
    } finally {
      _isLoading = false;
      _isLoaded = true;
      notifyListeners();
    }
  }

  /// Muat logo & identitas sekolah terakhir yang pernah login di perangkat ini
  /// (dipakai di layar Login agar logo upload sekolah menimpa logo default).
  Future<void> loadLastSchoolBranding() async {
    final lastId = await SchoolService.getLastSchoolId();
    if (lastId.isEmpty) {
      await reset();
      return;
    }

    final cachedData = await SchoolService.getCachedSchoolInfo();
    if (cachedData != null && (cachedData['id'] ?? '').toString() == lastId) {
      _updateFromData(cachedData);
      notifyListeners();
    }

    final fresh = await SchoolService.getSchoolInfoById(lastId);
    if (fresh != null) {
      _updateFromData(fresh);
      await SchoolService.cacheSchoolInfo(fresh);
      notifyListeners();
    }
  }

  void _updateFromData(Map<String, dynamic> data) {
    _idSekolah = (data['id'] ?? '').toString();
    _namaSekolah = (data['nama'] ?? '').toString();
    _npsn = (data['npsn'] ?? '').toString();
    _gugusSekolah = (data['gugus_sekolah'] ?? '').toString();
    _jenjang = (data['jenjang'] ?? '').toString();
    _statusSekolah = (data['status_sekolah'] ?? '').toString();
    _akreditasi = (data['akreditasi'] ?? '').toString();
    _yayasan = (data['yayasan'] ?? '').toString();
    _kepalaSekolah = (data['kepala_sekolah'] ?? '').toString();
    _nipKepalaSekolah = (data['nip_kepala_sekolah'] ?? '').toString();
    _alamatSekolah = (data['alamat'] ?? '').toString();
    _kecamatan = (data['kecamatan'] ?? '').toString();
    _kabupatenKota = (data['kabupaten_kota'] ?? '').toString();
    _provinsi = (data['provinsi'] ?? '').toString();
    _teleponSekolah = (data['telepon'] ?? '').toString();
    _emailSekolah = (data['email'] ?? '').toString();
    _websiteSekolah = (data['website'] ?? '').toString();
    _logoUrl = SchoolService.normalizeLogoUrl(data['logo_url']);
    _latitude = double.tryParse(data['latitude']?.toString() ?? '') ?? 0.0;
    _longitude = double.tryParse(data['longitude']?.toString() ?? '') ?? 0.0;
    _radiusMaksimal =
        double.tryParse(data['radius_maksimal']?.toString() ?? '') ?? 0.0;
    _jamMasuk = data['jam_masuk']?.toString() ?? '';
    _jamPulang = data['jam_pulang']?.toString() ?? '';
  }
}
