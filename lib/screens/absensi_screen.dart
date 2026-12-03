// lib/screens/absensi_screen.dart
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:http/http.dart' as http;
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../config/api_config.dart';
import '../providers/school_provider.dart';
import '../widgets/responsive_layout.dart';

/// Mode pengguna yang menggunakan layar absensi mandiri terpadu.
enum AbsensiMode { student, teacher, admin }

/// Layar absensi terpadu (GPS radius, Check-In/Out, Request Izin/Sakit, Rekap & Riwayat)
/// yang dipakai secara seragam untuk Murid, Guru, dan Admin.
class AbsensiScreen extends StatefulWidget {
  final AbsensiMode mode;

  const AbsensiScreen({
    super.key,
    this.mode = AbsensiMode.student,
  });

  @override
  State<AbsensiScreen> createState() => _AbsensiScreenState();
}

class _AbsensiScreenState extends State<AbsensiScreen> {
  static const String baseUrl = kApiBaseUrl;

  static const Color _brandBlue = Color(0xFF2D65EB);
  static const Color _accentOrange = Color(0xFFF97316);
  static const Color _hadirGreen = Color(0xFF10B981);
  static const Color _alphaRed = Color(0xFFEF4444);

  bool _isLoading = false;
  bool _isCheckingIn = false;
  bool _isCheckingOut = false;
  bool _isRequesting = false;
  bool _isGettingLocation = false;

  Position? _currentPosition;
  String _locationMessage = '📍 Klik "Dapatkan Lokasi" untuk cek jarak';
  double _distanceToSchool = 0.0;
  bool _isWithinRadius = false;
  double _radiusMeters = 60000;

  Map<String, dynamic>? _todayAttendance;
  List<Map<String, dynamic>> _attendanceHistory = [];
  Map<String, dynamic> _rekap = {};

  String get _routePrefix {
    switch (widget.mode) {
      case AbsensiMode.teacher:
        return 'teacher';
      case AbsensiMode.admin:
        return 'admin';
      case AbsensiMode.student:
        return 'student';
    }
  }

  String get _appBarTitle {
    switch (widget.mode) {
      case AbsensiMode.teacher:
        return 'Absensi Guru';
      case AbsensiMode.admin:
        return 'Absensi Admin';
      case AbsensiMode.student:
        return 'Absensi';
    }
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<SchoolProvider>().loadSchoolProfile(forceReload: true);
    });
    _loadAttendanceData();
    _getCurrentLocation();
  }

  Map<String, dynamic>? _tryDecodeJson(String body) {
    try {
      final decoded = jsonDecode(body);
      if (decoded is Map) {
        return Map<String, dynamic>.from(decoded);
      }
    } catch (_) {
      // Abaikan respons non-JSON (mis. HTML 404).
    }
    return null;
  }

  Map<String, dynamic> _normalizeRecord(dynamic raw) {
    final map = raw is Map
        ? Map<String, dynamic>.from(raw)
        : <String, dynamic>{};
    map['jam_pulang'] = map['jam_pulang'] ?? map['jam_keluar'];
    return map;
  }

  Map<String, dynamic>? _findTodayAttendance(List<Map<String, dynamic>> list) {
    final now = DateTime.now();
    final todayStr =
        '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';

    for (final item in list) {
      final dateStr = item['tanggal']?.toString() ?? '';
      if (dateStr.isEmpty) continue;

      try {
        final parsed = DateTime.parse(dateStr).toLocal();
        final itemDateStr =
            '${parsed.year}-${parsed.month.toString().padLeft(2, '0')}-${parsed.day.toString().padLeft(2, '0')}';
        if (itemDateStr == todayStr) return item;
      } catch (_) {
        final dateOnly =
            dateStr.contains('T') ? dateStr.substring(0, 10) : dateStr;
        if (dateOnly == todayStr) return item;
      }
    }
    return null;
  }

  Map<String, int> _computeRekap(List<Map<String, dynamic>> list) {
    var hadir = 0, izin = 0, sakit = 0, alpha = 0;
    for (final item in list) {
      final status = (item['status'] ?? '').toString().toLowerCase();
      if (status == 'hadir' || status == 'terlambat') {
        hadir++;
      } else if (status == 'izin') {
        izin++;
      } else if (status == 'sakit') {
        sakit++;
      } else if (status == 'alpha') {
        alpha++;
      }
    }
    return {
      'hadir': hadir,
      'izin': izin,
      'sakit': sakit,
      'alpha': alpha,
      'total': list.length,
    };
  }

  Future<void> _loadAttendanceData() async {
    setState(() => _isLoading = true);

    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('token') ?? '';
      final headers = {'Authorization': 'Bearer $token'};

      final response = await http.get(
        Uri.parse('$baseUrl/$_routePrefix/absensi'),
        headers: headers,
      );
      final data = _tryDecodeJson(response.body);

      if (data != null && data['success'] == true && data['data'] is Map) {
        final payload = Map<String, dynamic>.from(data['data'] as Map);
        final rawList = (payload['absensi'] as List? ?? []);
        final absensiList = rawList.map(_normalizeRecord).toList();
        final rekap = payload['rekap'] is Map
            ? Map<String, dynamic>.from(payload['rekap'] as Map)
            : _computeRekap(absensiList);

        if (!mounted) return;
        setState(() {
          _todayAttendance = _findTodayAttendance(absensiList);
          _attendanceHistory = absensiList.take(10).toList();
          _rekap = rekap;
          _isLoading = false;
        });
        return;
      }

      // Fallback untuk server guru versi sebelumnya (/absensi/history + /today).
      if (widget.mode == AbsensiMode.teacher && response.statusCode == 404) {
        final results = await Future.wait([
          http.get(
            Uri.parse('$baseUrl/teacher/absensi/history'),
            headers: headers,
          ),
          http.get(
            Uri.parse('$baseUrl/teacher/absensi/today'),
            headers: headers,
          ),
        ]);
        final histJson = _tryDecodeJson(results[0].body);
        final todayJson = _tryDecodeJson(results[1].body);
        final rawList = (histJson?['data'] as List? ?? []);
        final absensiList = rawList.map(_normalizeRecord).toList();
        final todayFromApi = todayJson?['data'] is Map
            ? _normalizeRecord(todayJson!['data'])
            : _findTodayAttendance(absensiList);

        if (!mounted) return;
        setState(() {
          _todayAttendance = todayFromApi;
          _attendanceHistory = absensiList.take(10).toList();
          _rekap = _computeRekap(absensiList);
          _isLoading = false;
        });
        return;
      }

      if (!mounted) return;
      setState(() => _isLoading = false);
    } catch (e) {
      debugPrint('Error load attendance: $e');
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Future<void> _getCurrentLocation() async {
    setState(() {
      _isGettingLocation = true;
      _locationMessage = '📍 Mendapatkan lokasi...';
    });

    try {
      final serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) {
        if (!mounted) return;
        setState(() {
          _locationMessage = '⚠️ Layanan lokasi tidak aktif. Nyalakan GPS!';
          _isGettingLocation = false;
        });
        return;
      }

      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
        if (permission == LocationPermission.denied) {
          if (!mounted) return;
          setState(() {
            _locationMessage = '❌ Izin lokasi ditolak. Izinkan di pengaturan!';
            _isGettingLocation = false;
          });
          return;
        }
      }

      if (permission == LocationPermission.deniedForever) {
        if (!mounted) return;
        setState(() {
          _locationMessage =
              '❌ Izin lokasi ditolak permanen. Izinkan di pengaturan!';
          _isGettingLocation = false;
        });
        return;
      }

      final position = await Geolocator.getCurrentPosition(
        desiredAccuracy: LocationAccuracy.high,
        timeLimit: const Duration(seconds: 10),
      );

      if (!mounted) return;
      final schoolProvider = context.read<SchoolProvider>();
      final schoolLat = schoolProvider.latitude;
      final schoolLng = schoolProvider.longitude;
      _radiusMeters = schoolProvider.radiusMaksimal;

      final distanceInMeters = Geolocator.distanceBetween(
        position.latitude,
        position.longitude,
        schoolLat,
        schoolLng,
      );

      final isWithin = distanceInMeters <= _radiusMeters;

      setState(() {
        _currentPosition = position;
        _distanceToSchool = distanceInMeters;
        _isWithinRadius = isWithin;
        final icon = isWithin ? '✅' : '❌';
        final text = isWithin ? 'Dalam radius' : 'Terlalu jauh';
        _locationMessage =
            '$icon $text (${distanceInMeters.toStringAsFixed(0)}m) dari sekolah';
        _isGettingLocation = false;
      });
    } catch (e) {
      if (!mounted) return;
      final errText = e.toString();
      final shortErr =
          errText.length > 50 ? '${errText.substring(0, 50)}...' : errText;
      setState(() {
        _locationMessage = '❌ Gagal dapat lokasi: $shortErr';
        _isGettingLocation = false;
      });
    }
  }

  void _showSnack(String message, Color color, {Duration? duration}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: color,
        duration: duration ?? const Duration(seconds: 3),
      ),
    );
  }

  Future<void> _checkIn() async {
    if (_currentPosition == null) {
      _showSnack('📍 Dapatkan lokasi terlebih dahulu!', _accentOrange);
      return;
    }

    if (!_isWithinRadius) {
      _showSnack(
        '❌ Anda berada ${_distanceToSchool.toStringAsFixed(0)}m dari sekolah. Maksimal ${_radiusMeters.toStringAsFixed(0)}m.',
        _alphaRed,
        duration: const Duration(seconds: 4),
      );
      return;
    }

    setState(() => _isCheckingIn = true);

    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('token') ?? '';

      final response = await http.post(
        Uri.parse('$baseUrl/$_routePrefix/absensi/checkin'),
        headers: {
          'Authorization': 'Bearer $token',
          'Content-Type': 'application/json',
        },
        body: jsonEncode({
          'status': 'hadir',
          'keterangan': 'Absen via Flutter App',
          'latitude': _currentPosition!.latitude.toString(),
          'longitude': _currentPosition!.longitude.toString(),
          'jarak': _distanceToSchool.toStringAsFixed(0),
        }),
      );

      final data = _tryDecodeJson(response.body);
      if (data == null) {
        _showSnack(
          'Endpoint absensi belum tersedia di server (HTTP ${response.statusCode})',
          _alphaRed,
        );
        return;
      }

      if (data['success'] == true) {
        _showSnack(
          data['message']?.toString() ?? '✅ Check-in berhasil!',
          _hadirGreen,
        );
        await _loadAttendanceData();
        await _getCurrentLocation();
      } else {
        _showSnack(
          data['message']?.toString() ?? '❌ Check-in gagal',
          _alphaRed,
        );
      }
    } catch (e) {
      final msg = e.toString();
      _showSnack(
        'Error: ${msg.length > 50 ? msg.substring(0, 50) : msg}',
        _alphaRed,
      );
    } finally {
      if (mounted) setState(() => _isCheckingIn = false);
    }
  }

  Future<void> _checkOut() async {
    setState(() => _isCheckingOut = true);

    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('token') ?? '';

      final response = await http.post(
        Uri.parse('$baseUrl/$_routePrefix/absensi/checkout'),
        headers: {
          'Authorization': 'Bearer $token',
          'Content-Type': 'application/json',
        },
        body: jsonEncode({
          'latitude': _currentPosition?.latitude.toString() ?? '',
          'longitude': _currentPosition?.longitude.toString() ?? '',
        }),
      );

      final data = _tryDecodeJson(response.body);
      if (data == null) {
        _showSnack(
          'Endpoint check-out belum tersedia di server (HTTP ${response.statusCode})',
          _alphaRed,
        );
        return;
      }

      if (data['success'] == true) {
        _showSnack(
          data['message']?.toString() ?? '✅ Check-out berhasil!',
          _hadirGreen,
        );
        await _loadAttendanceData();
      } else {
        _showSnack(
          data['message']?.toString() ?? '❌ Check-out gagal',
          _alphaRed,
        );
      }
    } catch (e) {
      final msg = e.toString();
      _showSnack(
        'Error: ${msg.length > 50 ? msg.substring(0, 50) : msg}',
        _alphaRed,
      );
    } finally {
      if (mounted) setState(() => _isCheckingOut = false);
    }
  }

  Future<void> _requestPermission(String status) async {
    final keteranganController = TextEditingController();
    var selectedDate = DateTime.now();

    final pickedDate = await showDatePicker(
      context: context,
      initialDate: DateTime.now(),
      firstDate: DateTime.now().subtract(const Duration(days: 30)),
      lastDate: DateTime.now().add(const Duration(days: 7)),
      builder: (context, child) {
        return Theme(
          data: Theme.of(context).copyWith(
            colorScheme: const ColorScheme.light(
              primary: _brandBlue,
              onPrimary: Colors.white,
              surface: Colors.white,
            ),
          ),
          child: child!,
        );
      },
    );

    if (pickedDate == null || !mounted) return;
    selectedDate = pickedDate;

    final helperNotice = widget.mode == AbsensiMode.student
        ? 'Request ini akan dikirim ke orang tua untuk di-approve.'
        : 'Pengajuan ini akan langsung dicatat ke riwayat absensi Anda.';

    final result = await showDialog<bool>(
      context: context,
      builder: (context) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          title: Text('Request ${status.toUpperCase()}'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(helperNotice, style: const TextStyle(fontSize: 13)),
              const SizedBox(height: 16),
              Row(
                children: [
                  const Icon(Icons.calendar_today, size: 18, color: _brandBlue),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Text(
                          'Tanggal',
                          style: TextStyle(fontSize: 11, color: Colors.grey),
                        ),
                        Text(
                          _formatDateFull(selectedDate),
                          style: const TextStyle(
                            fontSize: 14,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ],
                    ),
                  ),
                  TextButton(
                    onPressed: () async {
                      final newDate = await showDatePicker(
                        context: context,
                        initialDate: selectedDate,
                        firstDate:
                            DateTime.now().subtract(const Duration(days: 30)),
                        lastDate: DateTime.now().add(const Duration(days: 7)),
                        builder: (context, child) {
                          return Theme(
                            data: Theme.of(context).copyWith(
                              colorScheme: const ColorScheme.light(
                                primary: _brandBlue,
                                onPrimary: Colors.white,
                                surface: Colors.white,
                              ),
                            ),
                            child: child!,
                          );
                        },
                      );
                      if (newDate != null) {
                        setDialogState(() => selectedDate = newDate);
                      }
                    },
                    child: const Text('Ubah'),
                  ),
                ],
              ),
              const SizedBox(height: 16),
              TextField(
                controller: keteranganController,
                decoration: const InputDecoration(
                  labelText: 'Keterangan (wajib)',
                  hintText: 'Contoh: Sakit demam, Izin keluarga, dll',
                  border: OutlineInputBorder(),
                ),
                maxLines: 3,
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Batal'),
            ),
            ElevatedButton(
              onPressed: () => Navigator.pop(context, true),
              style: ElevatedButton.styleFrom(
                backgroundColor: _brandBlue,
                foregroundColor: Colors.white,
              ),
              child: const Text('Kirim Request'),
            ),
          ],
        ),
      ),
    );

    if (result != true || !mounted) return;

    if (keteranganController.text.trim().isEmpty) {
      _showSnack('Keterangan wajib diisi', _alphaRed);
      return;
    }

    setState(() => _isRequesting = true);

    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('token') ?? '';

      final tanggalStr =
          '${selectedDate.year}-${selectedDate.month.toString().padLeft(2, '0')}-${selectedDate.day.toString().padLeft(2, '0')}';

      final response = await http.post(
        Uri.parse('$baseUrl/$_routePrefix/absensi/request'),
        headers: {
          'Authorization': 'Bearer $token',
          'Content-Type': 'application/json',
        },
        body: jsonEncode({
          'status': status,
          'keterangan': keteranganController.text.trim(),
          'tanggal': tanggalStr,
        }),
      );

      final data = _tryDecodeJson(response.body);
      if (data == null) {
        _showSnack(
          'Endpoint pengajuan belum tersedia di server (HTTP ${response.statusCode})',
          _alphaRed,
        );
        return;
      }

      if (data['success'] == true) {
        _showSnack(
          data['message']?.toString() ?? '✅ Pengajuan berhasil dikirim.',
          _brandBlue,
          duration: const Duration(seconds: 4),
        );
        await _loadAttendanceData();
      } else {
        _showSnack(
          data['message']?.toString() ?? '❌ Request gagal',
          _alphaRed,
        );
      }
    } catch (e) {
      final msg = e.toString();
      _showSnack(
        'Error: ${msg.length > 50 ? msg.substring(0, 50) : msg}',
        _alphaRed,
      );
    } finally {
      if (mounted) setState(() => _isRequesting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Consumer<SchoolProvider>(
      builder: (context, schoolProvider, child) {
        final schoolLat = schoolProvider.latitude;
        final schoolLng = schoolProvider.longitude;
        _radiusMeters = schoolProvider.radiusMaksimal;

        if (_currentPosition != null) {
          final distance = Geolocator.distanceBetween(
            _currentPosition!.latitude,
            _currentPosition!.longitude,
            schoolLat,
            schoolLng,
          );
          final isWithin = distance <= _radiusMeters;
          if (distance != _distanceToSchool || isWithin != _isWithinRadius) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (!mounted) return;
              setState(() {
                _distanceToSchool = distance;
                _isWithinRadius = isWithin;
                final icon = isWithin ? '✅' : '❌';
                final text = isWithin ? 'Dalam radius' : 'Terlalu jauh';
                _locationMessage =
                    '$icon $text (${distance.toStringAsFixed(0)}m) dari sekolah';
              });
            });
          }
        }

        return Scaffold(
          backgroundColor: const Color(0xFFF3F6FE),
          appBar: AppBar(
            title: Text(
              _appBarTitle,
              style: const TextStyle(fontWeight: FontWeight.bold),
            ),
            backgroundColor: _brandBlue,
            foregroundColor: Colors.white,
            elevation: 0,
            actions: [
              IconButton(
                icon: const Icon(Icons.refresh),
                onPressed: _isGettingLocation ? null : _getCurrentLocation,
                tooltip: 'Refresh Lokasi',
              ),
            ],
          ),
          body: _isLoading
              ? const Center(
                  child: CircularProgressIndicator(color: _brandBlue),
                )
              : RefreshIndicator(
                  color: _brandBlue,
                  onRefresh: _loadAttendanceData,
                  child: SingleChildScrollView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    padding: const EdgeInsets.all(16),
                    child: ResponsiveCenter(
                      maxWidth: 820,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _buildTodayStatusCard(),
                          const SizedBox(height: 16),
                          _buildCheckInCard(schoolLat, schoolLng),
                          const SizedBox(height: 16),
                          _buildRekapCard(),
                          const SizedBox(height: 16),
                          _buildHistoryCard(),
                          const SizedBox(height: 80),
                        ],
                      ),
                    ),
                  ),
                ),
        );
      },
    );
  }

  // ==================== WIDGET BUILDERS ====================

  Widget _buildTodayStatusCard() {
    final bool hasCheckedIn = _todayAttendance != null;
    final jamPulang = _todayAttendance?['jam_pulang'];
    final bool hasCheckedOut = hasCheckedIn && jamPulang != null;
    final String approvalStatus =
        (_todayAttendance?['approval_status'] ?? '').toString();

    return Card(
      elevation: 2,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: hasCheckedIn
                        ? _hadirGreen.withValues(alpha: 0.14)
                        : Colors.grey.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Icon(
                    hasCheckedIn ? Icons.check_circle : Icons.schedule,
                    color: hasCheckedIn ? _hadirGreen : Colors.grey,
                    size: 28,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Status Hari Ini',
                        style: TextStyle(fontSize: 12, color: Colors.grey),
                      ),
                      Text(
                        hasCheckedIn
                            ? (_todayAttendance!['status'] ?? 'Hadir')
                                .toString()
                                .toUpperCase()
                            : 'Belum Absen',
                        style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.bold,
                          color: hasCheckedIn ? _hadirGreen : Colors.grey[700],
                        ),
                      ),
                    ],
                  ),
                ),
                if (approvalStatus == 'pending')
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                    decoration: BoxDecoration(
                      color: _accentOrange.withValues(alpha: 0.18),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: const Text(
                      '⏳ Pending',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.bold,
                        color: _accentOrange,
                      ),
                    ),
                  ),
              ],
            ),
            if (hasCheckedIn) ...[
              const Divider(height: 24),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        'Jam Masuk',
                        style: TextStyle(fontSize: 11, color: Colors.grey),
                      ),
                      Text(
                        _formatTime(_todayAttendance!['jam_masuk']),
                        style: const TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 14,
                        ),
                      ),
                    ],
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      const Text(
                        'Jam Pulang',
                        style: TextStyle(fontSize: 11, color: Colors.grey),
                      ),
                      Text(
                        hasCheckedOut ? _formatTime(jamPulang) : '-',
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 14,
                          color: hasCheckedOut ? _hadirGreen : Colors.grey,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildCheckInCard(double schoolLat, double schoolLng) {
    final bool hasCheckedIn = _todayAttendance != null;
    final jamPulang = _todayAttendance?['jam_pulang'];
    final bool hasCheckedOut = hasCheckedIn && jamPulang != null;
    final String approvalStatus =
        (_todayAttendance?['approval_status'] ?? '').toString();
    final statusToday =
        (_todayAttendance?['status'] ?? '').toString().toLowerCase();
    final bool isIzinOrSakit =
        statusToday == 'izin' || statusToday == 'sakit';
    final bool canCheckIn = !hasCheckedIn && approvalStatus != 'pending';
    final bool canCheckOut = hasCheckedIn &&
        !hasCheckedOut &&
        !isIzinOrSakit &&
        approvalStatus != 'pending';

    return Card(
      elevation: 2,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Absensi',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 16),
            if (hasCheckedIn && approvalStatus == 'pending') ...[
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: _accentOrange.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: _accentOrange),
                ),
                child: Row(
                  children: [
                    const Icon(Icons.hourglass_empty, color: _accentOrange),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Menunggu Approval Orang Tua',
                            style: TextStyle(
                              fontWeight: FontWeight.bold,
                              color: _accentOrange,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Status: ${_todayAttendance!['status']}',
                            style: const TextStyle(
                              fontSize: 12,
                              color: _accentOrange,
                            ),
                          ),
                          if (_todayAttendance!['keterangan'] != null)
                            Text(
                              'Keterangan: ${_todayAttendance!['keterangan']}',
                              style: const TextStyle(
                                fontSize: 12,
                                color: _accentOrange,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
            ],
            // LOCATION CARD
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: _isWithinRadius
                    ? _hadirGreen.withValues(alpha: 0.1)
                    : _alphaRed.withValues(alpha: 0.06),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: _isWithinRadius
                      ? _hadirGreen.withValues(alpha: 0.35)
                      : _alphaRed.withValues(alpha: 0.35),
                ),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        _isWithinRadius
                            ? Icons.location_on
                            : Icons.location_off,
                        color: _isWithinRadius ? _hadirGreen : _alphaRed,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _locationMessage,
                          style: TextStyle(
                            fontSize: 12,
                            color: _isWithinRadius
                                ? const Color(0xFF0F172A)
                                : _alphaRed,
                            fontWeight: _isGettingLocation
                                ? FontWeight.normal
                                : FontWeight.w500,
                          ),
                        ),
                      ),
                      if (_isGettingLocation)
                        const SizedBox(
                          width: 24,
                          height: 24,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: _brandBlue,
                          ),
                        )
                      else
                        TextButton(
                          onPressed: _getCurrentLocation,
                          style: TextButton.styleFrom(
                            foregroundColor: _brandBlue,
                          ),
                          child: const Text('Refresh'),
                        ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '📏 Maksimal jarak: ${_radiusMeters.toStringAsFixed(0)} meter dari sekolah',
                    style: TextStyle(fontSize: 10, color: Colors.grey[600]),
                  ),
                  if (_currentPosition != null) ...[
                    const SizedBox(height: 2),
                    Text(
                      '📍 Koordinat Anda: ${_currentPosition!.latitude.toStringAsFixed(6)}, ${_currentPosition!.longitude.toStringAsFixed(6)}',
                      style: TextStyle(fontSize: 9, color: Colors.grey[500]),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '📍 Sekolah: $schoolLat, $schoolLng',
                      style: TextStyle(fontSize: 9, color: Colors.grey[500]),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 16),
            // CHECK-IN / CHECK-OUT BUTTONS
            if (canCheckIn)
              SizedBox(
                width: double.infinity,
                height: 50,
                child: ElevatedButton(
                  onPressed:
                      (_isCheckingIn || _isGettingLocation) ? null : _checkIn,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _isWithinRadius ? _brandBlue : Colors.grey,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  child: _isCheckingIn
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            color: Colors.white,
                            strokeWidth: 2,
                          ),
                        )
                      : Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Icon(
                              _isWithinRadius
                                  ? Icons.check_circle
                                  : Icons.block,
                              color: Colors.white,
                              size: 20,
                            ),
                            const SizedBox(width: 8),
                            Text(
                              _isWithinRadius
                                  ? '✅ Check In'
                                  : '🚫 Di Luar Radius',
                              style: const TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.bold,
                                color: Colors.white,
                              ),
                            ),
                          ],
                        ),
                ),
              )
            else if (canCheckOut)
              SizedBox(
                width: double.infinity,
                height: 50,
                child: ElevatedButton(
                  onPressed: _isCheckingOut ? null : _checkOut,
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _alphaRed,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  child: _isCheckingOut
                      ? const SizedBox(
                          width: 20,
                          height: 20,
                          child: CircularProgressIndicator(
                            color: Colors.white,
                            strokeWidth: 2,
                          ),
                        )
                      : const Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Icon(Icons.logout, color: Colors.white),
                            SizedBox(width: 8),
                            Text(
                              '🚪 Check Out',
                              style: TextStyle(
                                fontSize: 16,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                          ],
                        ),
                ),
              )
            else if (approvalStatus == 'pending')
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: _accentOrange.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: const Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(Icons.hourglass_empty, color: _accentOrange),
                    SizedBox(width: 8),
                    Text(
                      'Menunggu Approval',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.bold,
                        color: _accentOrange,
                      ),
                    ),
                  ],
                ),
              )
            else if (hasCheckedIn && (hasCheckedOut || isIzinOrSakit))
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: _hadirGreen.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    const Icon(Icons.check_circle, color: _hadirGreen),
                    const SizedBox(width: 8),
                    Text(
                      isIzinOrSakit
                          ? '✅ Tercatat ${statusToday.toUpperCase()} Hari Ini'
                          : '✅ Absensi Hari Ini Selesai',
                      style: const TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.bold,
                        color: _hadirGreen,
                      ),
                    ),
                  ],
                ),
              ),
            // REQUEST BUTTONS
            if (!hasCheckedIn) ...[
              const SizedBox(height: 16),
              const Divider(),
              const SizedBox(height: 16),
              const Text(
                'Atau Request Izin/Sakit:',
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: Colors.grey,
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: _isRequesting
                          ? null
                          : () => _requestPermission('izin'),
                      icon: const Icon(Icons.description, size: 18),
                      label: const Text('📝 Izin'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: _brandBlue,
                        side: const BorderSide(color: _brandBlue),
                        padding: const EdgeInsets.symmetric(vertical: 12),
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: _isRequesting
                          ? null
                          : () => _requestPermission('sakit'),
                      icon: const Icon(Icons.local_hospital, size: 18),
                      label: const Text('🤒 Sakit'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: _accentOrange,
                        side: const BorderSide(color: _accentOrange),
                        padding: const EdgeInsets.symmetric(vertical: 12),
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildRekapCard() {
    return Card(
      elevation: 2,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Rekap Bulan Ini',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                _buildRekapItem('Hadir', _toInt(_rekap['hadir']), _hadirGreen),
                const SizedBox(width: 8),
                _buildRekapItem('Izin', _toInt(_rekap['izin']), _brandBlue),
                const SizedBox(width: 8),
                _buildRekapItem('Sakit', _toInt(_rekap['sakit']), _accentOrange),
                const SizedBox(width: 8),
                _buildRekapItem('Alpha', _toInt(_rekap['alpha']), _alphaRed),
              ],
            ),
          ],
        ),
      ),
    );
  }

  int _toInt(dynamic val) {
    if (val is int) return val;
    if (val is num) return val.toInt();
    return int.tryParse(val?.toString() ?? '') ?? 0;
  }

  Widget _buildRekapItem(String label, int count, Color color) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 12),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: color.withValues(alpha: 0.3)),
        ),
        child: Column(
          children: [
            Text(
              count.toString(),
              style: TextStyle(
                fontSize: 24,
                fontWeight: FontWeight.bold,
                color: color,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              label,
              style: TextStyle(
                fontSize: 11,
                color: color,
                fontWeight: FontWeight.w600,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildHistoryCard() {
    return Card(
      elevation: 2,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Riwayat Absensi',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 16),
            if (_attendanceHistory.isEmpty)
              const Center(
                child: Padding(
                  padding: EdgeInsets.all(20),
                  child: Text('Belum ada riwayat absensi'),
                ),
              )
            else
              ..._attendanceHistory.map(_buildHistoryItem),
          ],
        ),
      ),
    );
  }

  Widget _buildHistoryItem(Map<String, dynamic> absen) {
    final status = (absen['status'] ?? 'hadir').toString();
    final approvalStatus = (absen['approval_status'] ?? '').toString();
    final jamPulang = absen['jam_pulang'] ?? absen['jam_keluar'];
    final Color statusColor;
    final IconData statusIcon;

    switch (status.toLowerCase()) {
      case 'hadir':
      case 'terlambat':
        statusColor = _hadirGreen;
        statusIcon = Icons.check_circle;
        break;
      case 'izin':
        statusColor = _brandBlue;
        statusIcon = Icons.description;
        break;
      case 'sakit':
        statusColor = _accentOrange;
        statusIcon = Icons.local_hospital;
        break;
      default:
        statusColor = _alphaRed;
        statusIcon = Icons.cancel;
    }

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.grey[50],
        borderRadius: BorderRadius.circular(10),
      ),
      child: Row(
        children: [
          Container(
            padding: const EdgeInsets.all(8),
            decoration: BoxDecoration(
              color: statusColor.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Icon(statusIcon, color: statusColor, size: 20),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _formatDate(absen['tanggal']),
                  style: const TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 13,
                  ),
                ),
                Text(
                  '${_formatTime(absen['jam_masuk'])} - ${jamPulang != null ? _formatTime(jamPulang) : "belum pulang"}',
                  style: TextStyle(fontSize: 11, color: Colors.grey[600]),
                ),
                if (approvalStatus == 'pending')
                  const Text(
                    '⏳ Menunggu approval',
                    style: TextStyle(
                      fontSize: 10,
                      color: _accentOrange,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(
              color: statusColor.withValues(alpha: 0.14),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              status.toUpperCase(),
              style: TextStyle(
                color: statusColor,
                fontSize: 10,
                fontWeight: FontWeight.bold,
              ),
            ),
          ),
        ],
      ),
    );
  }

  // ==================== HELPER METHODS ====================

  String _formatDateFull(DateTime date) {
    const days = [
      'Minggu',
      'Senin',
      'Selasa',
      'Rabu',
      'Kamis',
      'Jumat',
      'Sabtu',
    ];
    const months = [
      'Januari',
      'Februari',
      'Maret',
      'April',
      'Mei',
      'Juni',
      'Juli',
      'Agustus',
      'September',
      'Oktober',
      'November',
      'Desember',
    ];

    return '${days[date.weekday % 7]}, ${date.day} ${months[date.month - 1]} ${date.year}';
  }

  String _formatTime(dynamic time) {
    if (time == null) return '-';
    try {
      final timeStr = time.toString();
      if (timeStr.contains('T')) {
        final dt = DateTime.parse(timeStr);
        return '${dt.hour.toString().padLeft(2, '0')}:${dt.minute.toString().padLeft(2, '0')}';
      }
      if (timeStr.length >= 5) {
        return timeStr.substring(0, 5);
      }
      return timeStr;
    } catch (_) {
      return '-';
    }
  }

  String _formatDate(dynamic date) {
    if (date == null) return '-';
    try {
      final dateStr = date.toString();
      final dt =
          DateTime.parse(dateStr.contains('T') ? dateStr : '${dateStr}T00:00:00');
      const months = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'Mei',
        'Jun',
        'Jul',
        'Agu',
        'Sep',
        'Okt',
        'Nov',
        'Des',
      ];
      return '${dt.day} ${months[dt.month - 1]} ${dt.year}';
    } catch (_) {
      return '-';
    }
  }
}
