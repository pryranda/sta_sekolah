import 'package:flutter/material.dart';

import '../services/school_service.dart';

/// Mengelola controller dan payload atribut tambahan sekolah
/// (NPSN, Gugus Sekolah, Jenjang, Status, Akreditasi, Kepala Sekolah, Wilayah).
class SchoolAttributesController {
  final npsn = TextEditingController();
  final gugusSekolah = TextEditingController();
  final yayasan = TextEditingController();
  final kepalaSekolah = TextEditingController();
  final nipKepalaSekolah = TextEditingController();
  final kecamatan = TextEditingController();
  final kabupatenKota = TextEditingController();
  final provinsi = TextEditingController();

  String jenjang = '';
  String statusSekolah = '';
  String akreditasi = '';

  void loadFrom(Map<String, dynamic>? data) {
    if (data == null) return;
    npsn.text = (data['npsn'] ?? '').toString();
    gugusSekolah.text = (data['gugus_sekolah'] ?? '').toString();
    jenjang = (data['jenjang'] ?? '').toString().trim();
    statusSekolah = (data['status_sekolah'] ?? '').toString().trim();
    akreditasi = (data['akreditasi'] ?? '').toString().trim();
    yayasan.text = (data['yayasan'] ?? '').toString();
    kepalaSekolah.text = (data['kepala_sekolah'] ?? '').toString();
    nipKepalaSekolah.text = (data['nip_kepala_sekolah'] ?? '').toString();
    kecamatan.text = (data['kecamatan'] ?? '').toString();
    kabupatenKota.text = (data['kabupaten_kota'] ?? '').toString();
    provinsi.text = (data['provinsi'] ?? '').toString();
    if (data['logo_url'] != null) {
      data['logo_url'] = SchoolService.normalizeLogoUrl(data['logo_url']);
    }
  }

  Map<String, dynamic> toPayload() => {
        'npsn': npsn.text.trim(),
        'gugus_sekolah': gugusSekolah.text.trim(),
        'jenjang': jenjang,
        'status_sekolah': statusSekolah,
        'akreditasi': akreditasi,
        'yayasan': yayasan.text.trim(),
        'kepala_sekolah': kepalaSekolah.text.trim(),
        'nip_kepala_sekolah': nipKepalaSekolah.text.trim(),
        'kecamatan': kecamatan.text.trim(),
        'kabupaten_kota': kabupatenKota.text.trim(),
        'provinsi': provinsi.text.trim(),
      };

  void dispose() {
    for (final c in [
      npsn,
      gugusSekolah,
      yayasan,
      kepalaSekolah,
      nipKepalaSekolah,
      kecamatan,
      kabupatenKota,
      provinsi,
    ]) {
      c.dispose();
    }
  }
}

/// Widget input terpadu atribut sekolah yang digunakan ulang oleh
/// form Superadmin dan Pengaturan Sekolah Admin.
class SchoolAttributesFields extends StatelessWidget {
  final SchoolAttributesController controller;
  final VoidCallback onChanged;

  const SchoolAttributesFields({
    super.key,
    required this.controller,
    required this.onChanged,
  });

  static const List<String> _jenjangList = [
    'PAUD',
    'TK',
    'SD',
    'SMP',
    'SMA',
    'SMK',
    'MI',
    'MTs',
    'MA',
    'SLB',
  ];
  static const List<String> _statusList = ['Negeri', 'Swasta'];
  static const List<String> _akreditasiList = [
    'A',
    'B',
    'C',
    'Belum Terakreditasi',
  ];

  Widget _dropdown(
    String label,
    IconData icon,
    String value,
    List<String> baseItems,
    ValueChanged<String> onSelect,
  ) {
    final items = List<String>.from(baseItems);
    if (value.isNotEmpty && !items.contains(value)) {
      items.insert(0, value);
    }
    return DropdownButtonFormField<String>(
      initialValue: value.isEmpty ? null : value,
      decoration: InputDecoration(
        labelText: label,
        prefixIcon: Icon(icon),
        filled: true,
        fillColor: Colors.white,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
      ),
      items: [
        const DropdownMenuItem<String>(value: '', child: Text('-- Pilih --')),
        ...items.map((e) => DropdownMenuItem<String>(value: e, child: Text(e))),
      ],
      onChanged: (v) {
        onSelect(v ?? '');
        onChanged();
      },
    );
  }

  Widget _field(
    TextEditingController ctrl,
    String label,
    IconData icon, {
    String? hint,
  }) =>
      TextFormField(
        controller: ctrl,
        decoration: InputDecoration(
          labelText: label,
          hintText: hint,
          prefixIcon: Icon(icon),
          filled: true,
          fillColor: Colors.white,
          border: OutlineInputBorder(borderRadius: BorderRadius.circular(10)),
        ),
      );

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        _twoCol(
          _field(controller.npsn, 'NPSN', Icons.confirmation_number_outlined,
              hint: 'Contoh: 20224105'),
          _field(
            controller.gugusSekolah,
            'Gugus Sekolah / Rayon',
            Icons.hub_outlined,
            hint: 'Contoh: Gugus I / Melati',
          ),
        ),
        const SizedBox(height: 12),
        _twoCol(
          _dropdown(
            'Jenjang Pendidikan',
            Icons.school_outlined,
            controller.jenjang,
            _jenjangList,
            (v) => controller.jenjang = v,
          ),
          _dropdown(
            'Status Sekolah',
            Icons.verified_outlined,
            controller.statusSekolah,
            _statusList,
            (v) => controller.statusSekolah = v,
          ),
        ),
        const SizedBox(height: 12),
        _twoCol(
          _dropdown(
            'Akreditasi',
            Icons.workspace_premium_outlined,
            controller.akreditasi,
            _akreditasiList,
            (v) => controller.akreditasi = v,
          ),
          _field(
            controller.yayasan,
            'Yayasan / Penyelenggara',
            Icons.account_balance_outlined,
          ),
        ),
        const SizedBox(height: 12),
        _twoCol(
          _field(
            controller.kepalaSekolah,
            'Kepala Sekolah',
            Icons.person_outline,
          ),
          _field(
            controller.nipKepalaSekolah,
            'NIP Kepala Sekolah',
            Icons.badge_outlined,
          ),
        ),
        const SizedBox(height: 12),
        _twoCol(
          _field(controller.kecamatan, 'Kecamatan', Icons.map_outlined),
          _field(
            controller.kabupatenKota,
            'Kabupaten / Kota',
            Icons.location_city_outlined,
          ),
        ),
        const SizedBox(height: 12),
        _field(controller.provinsi, 'Provinsi', Icons.public_outlined),
      ],
    );
  }

  Widget _twoCol(Widget left, Widget right) {
    return LayoutBuilder(
      builder: (context, constraints) {
        if (constraints.maxWidth >= 600) {
          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(child: left),
              const SizedBox(width: 12),
              Expanded(child: right),
            ],
          );
        }
        return Column(
          children: [
            left,
            const SizedBox(height: 12),
            right,
          ],
        );
      },
    );
  }
}
