import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../services/api_service.dart';
import '../../services/school_service.dart';
import '../../widgets/responsive_layout.dart';
import '../../widgets/school_logo_avatar.dart';
import '../login_screen.dart';

class YayasanDashboardScreen extends StatefulWidget {
  const YayasanDashboardScreen({super.key});

  @override
  State<YayasanDashboardScreen> createState() => _YayasanDashboardScreenState();
}

class _YayasanDashboardScreenState extends State<YayasanDashboardScreen> {
  static const Color primary = Color(0xFF1E3A8A);
  static const Color accentBlue = Color(0xFF2D65EB);
  static const Color softBg = Color(0xFFF4F7FB);

  bool _isLoading = true;
  String? _error;
  String _namaUser = 'Admin Yayasan';
  String _namaYayasan = 'Yayasan';
  Map<String, dynamic> _ringkasan = {};
  List<dynamic> _units = [];

  int _bulan = DateTime.now().month;
  int _tahun = DateTime.now().year;

  @override
  void initState() {
    super.initState();
    _loadUser();
    _loadOverview();
  }

  Future<void> _loadUser() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString('user');
    if (raw == null || !mounted) return;
    final u = jsonDecode(raw);
    setState(() {
      _namaUser = (u['nama'] ?? u['username'] ?? 'Admin Yayasan').toString();
      _namaYayasan = (u['yayasan'] ?? u['sekolah_nama'] ?? 'Yayasan').toString();
    });
  }

  Future<void> _loadOverview() async {
    setState(() {
      _isLoading = true;
      _error = null;
    });

    final res = await ApiService.getYayasanOverview(bulan: _bulan, tahun: _tahun);
    if (!mounted) return;

    if (res['success'] == true && res['data'] is Map) {
      final d = Map<String, dynamic>.from(res['data'] as Map);
      setState(() {
        _namaYayasan = (d['yayasan'] ?? _namaYayasan).toString();
        _ringkasan = Map<String, dynamic>.from((d['ringkasan'] as Map?) ?? {});
        _units = (d['units'] as List?) ?? [];
        _isLoading = false;
      });
    } else {
      setState(() {
        _error = res['message']?.toString() ?? 'Gagal memuat ringkasan yayasan';
        _isLoading = false;
      });
    }
  }

  String _formatRp(dynamic val) {
    final n = (num.tryParse(val?.toString() ?? '0') ?? 0).round();
    final s = n.toString();
    final buf = StringBuffer();
    for (int i = 0; i < s.length; i++) {
      final posFromEnd = s.length - i;
      if (i > 0 && posFromEnd % 3 == 0) buf.write('.');
      buf.write(s[i]);
    }
    return 'Rp $buf';
  }

  Future<void> _logout() async {
    await ApiService.logout();
    if (!mounted) return;
    Navigator.pushAndRemoveUntil(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
      (_) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: softBg,
      appBar: AppBar(
        backgroundColor: primary,
        foregroundColor: Colors.white,
        elevation: 0,
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              _namaYayasan,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
            ),
            Text(
              'Admin Yayasan • $_namaUser',
              style: const TextStyle(fontSize: 12, color: Colors.white70),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Muat Ulang',
            onPressed: _loadOverview,
            icon: const Icon(Icons.refresh),
          ),
          IconButton(
            tooltip: 'Keluar',
            onPressed: _logout,
            icon: const Icon(Icons.logout),
          ),
        ],
      ),
      body: ResponsiveCenter(
        child: RefreshIndicator(
          onRefresh: _loadOverview,
          child: _isLoading
              ? const Center(child: CircularProgressIndicator())
              : _error != null
                  ? ListView(
                      padding: const EdgeInsets.all(20),
                      children: [
                        Container(
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: Colors.red.shade50,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: Colors.red.shade200),
                          ),
                          child: Text(
                            _error!,
                            style: TextStyle(color: Colors.red.shade800),
                          ),
                        ),
                        const SizedBox(height: 12),
                        ElevatedButton(
                          onPressed: _loadOverview,
                          child: const Text('Coba Lagi'),
                        ),
                      ],
                    )
                  : ListView(
                      padding: const EdgeInsets.all(16),
                      children: [
                        _buildPeriodeSelector(),
                        const SizedBox(height: 14),
                        _buildStatsGrid(),
                        const SizedBox(height: 18),
                        Text(
                          'Unit Sekolah / Jenjang (${_units.length})',
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                            color: primary,
                          ),
                        ),
                        const SizedBox(height: 10),
                        if (_units.isEmpty)
                          Container(
                            padding: const EdgeInsets.all(20),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(14),
                            ),
                            child: const Text(
                              'Belum ada unit sekolah yang terdaftar pada yayasan ini.',
                              textAlign: TextAlign.center,
                            ),
                          )
                        else
                          ..._units.map((u) => _buildUnitCard(
                                Map<String, dynamic>.from(u as Map),
                              )),
                      ],
                    ),
        ),
      ),
    );
  }

  Widget _buildPeriodeSelector() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.blueGrey.shade100),
      ),
      child: Row(
        children: [
          const Icon(Icons.calendar_month, color: accentBlue, size: 20),
          const SizedBox(width: 8),
          const Text('Periode:', style: TextStyle(fontWeight: FontWeight.w600)),
          const Spacer(),
          DropdownButton<int>(
            value: _bulan,
            underline: const SizedBox.shrink(),
            items: List.generate(
              12,
              (i) => DropdownMenuItem(value: i + 1, child: Text('Bulan ${i + 1}')),
            ),
            onChanged: (v) {
              if (v == null) return;
              setState(() => _bulan = v);
              _loadOverview();
            },
          ),
          const SizedBox(width: 8),
          DropdownButton<int>(
            value: _tahun,
            underline: const SizedBox.shrink(),
            items: List.generate(
              5,
              (i) {
                final y = DateTime.now().year - 2 + i;
                return DropdownMenuItem(value: y, child: Text('$y'));
              },
            ),
            onChanged: (v) {
              if (v == null) return;
              setState(() => _tahun = v);
              _loadOverview();
            },
          ),
        ],
      ),
    );
  }

  Widget _buildStatsGrid() {
    final items = [
      ('Unit Jenjang', '${_ringkasan['total_unit'] ?? 0}', Icons.account_balance),
      ('Siswa Aktif', '${_ringkasan['total_siswa'] ?? 0}', Icons.people),
      ('Guru Aktif', '${_ringkasan['total_guru'] ?? 0}', Icons.school),
      ('SPP Pending', '${_ringkasan['pembayaran_pending'] ?? 0}', Icons.pending_actions),
      ('Terbayar', _formatRp(_ringkasan['total_terbayar']), Icons.payments),
      ('Tunggakan', _formatRp(_ringkasan['tunggakan']), Icons.receipt_long),
    ];

    return GridView.builder(
      shrinkWrap: true,
      physics: const NeverScrollableScrollPhysics(),
      itemCount: items.length,
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
        crossAxisCount: 2,
        crossAxisSpacing: 10,
        mainAxisSpacing: 10,
        childAspectRatio: 2.05,
      ),
      itemBuilder: (_, idx) {
        final (label, value, icon) = items[idx];
        return Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: Colors.blueGrey.shade100),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Row(
                children: [
                  Icon(icon, size: 16, color: accentBlue),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      label,
                      style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                value,
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                  color: primary,
                ),
                overflow: TextOverflow.ellipsis,
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildUnitCard(Map<String, dynamic> u) {
    final keuangan = Map<String, dynamic>.from((u['keuangan'] as Map?) ?? {});
    final absensi = Map<String, dynamic>.from((u['absensi'] as Map?) ?? {});
    final jenjang = (u['jenjang'] ?? '').toString();
    final logoUrl = SchoolService.normalizeLogoUrl(u['logo_url']?.toString());

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: Colors.blueGrey.shade100),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              SchoolLogoAvatar(
                logoUrl: logoUrl,
                size: 42,
                borderRadius: 10,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      (u['nama'] ?? '-').toString(),
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                    ),
                    if ((u['kepala_sekolah'] ?? '').toString().isNotEmpty)
                      Text(
                        'Kepsek: ${u['kepala_sekolah']}',
                        style: TextStyle(fontSize: 12, color: Colors.grey.shade600),
                      ),
                  ],
                ),
              ),
              if (jenjang.isNotEmpty)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: accentBlue.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    jenjang,
                    style: const TextStyle(
                      color: accentBlue,
                      fontWeight: FontWeight.w700,
                      fontSize: 12,
                    ),
                  ),
                ),
            ],
          ),
          const Divider(height: 18),
          Wrap(
            spacing: 14,
            runSpacing: 6,
            children: [
              Text('Siswa: ${u['jumlah_siswa'] ?? 0}'),
              Text('Guru: ${u['jumlah_guru'] ?? 0}'),
              Text('Kelas: ${u['jumlah_kelas'] ?? 0}'),
              Text('Hadir: ${absensi['siswa_hadir'] ?? 0} siswa / ${absensi['guru_hadir'] ?? 0} guru'),
            ],
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: Text(
                  'Terbayar: ${_formatRp(keuangan['total_terbayar'])}',
                  style: const TextStyle(fontWeight: FontWeight.w600, color: Colors.green),
                ),
              ),
              Text(
                'Tunggakan: ${_formatRp(keuangan['tunggakan'])}',
                style: TextStyle(color: Colors.orange.shade800, fontSize: 13),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
