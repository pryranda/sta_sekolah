import 'package:flutter/material.dart';

import '../absensi_screen.dart';

/// Layar absensi mandiri guru yang menggunakan mode seragam [AbsensiScreen].
class TeacherSelfAbsensiScreen extends StatelessWidget {
  const TeacherSelfAbsensiScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return const AbsensiScreen(mode: AbsensiMode.teacher);
  }
}
