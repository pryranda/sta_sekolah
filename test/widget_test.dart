import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:sekolah_app/providers/school_provider.dart';
import 'package:sekolah_app/screens/absensi_screen.dart';
import 'package:sekolah_app/screens/admin/admin_dashboard_screen.dart';
import 'package:sekolah_app/screens/splash_screen.dart';
import 'package:sekolah_app/screens/teacher/teacher_self_absensi_screen.dart';
import 'package:sekolah_app/screens/yayasan/yayasan_dashboard_screen.dart';

void main() {
  testWidgets('SplashScreen renders branding and transitions cleanly', (
    WidgetTester tester,
  ) async {
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => SchoolProvider(),
        child: const MaterialApp(
          home: SplashScreen(),
        ),
      ),
    );

    expect(find.text('System Informasi Sekolah'), findsOneWidget);
    expect(find.text('Platform Akademik Digital Terpadu'), findsOneWidget);
    expect(find.text('Mempersiapkan sistem...'), findsOneWidget);

    // Advance past minimum splash duration so transition completes cleanly.
    await tester.pump(const Duration(seconds: 2));
    await tester.pumpAndSettle();

    expect(find.byType(SplashScreen), findsNothing);
    expect(find.text('Selamat Datang'), findsOneWidget);
  });

  for (final mode in AbsensiMode.values) {
    testWidgets('AbsensiScreen unified UI renders for ${mode.name}', (
      WidgetTester tester,
    ) async {
      SharedPreferences.setMockInitialValues({});

      await tester.pumpWidget(
        ChangeNotifierProvider(
          create: (_) => SchoolProvider(),
          child: MaterialApp(
            home: AbsensiScreen(mode: mode),
          ),
        ),
      );
      await tester.pump();

      expect(find.text('Status Hari Ini'), findsOneWidget);
      expect(find.text('Rekap Bulan Ini'), findsOneWidget);
      expect(find.text('Riwayat Absensi'), findsOneWidget);
      expect(find.text('📝 Izin'), findsOneWidget);
      expect(find.text('🤒 Sakit'), findsOneWidget);
    });
  }

  testWidgets('TeacherSelfAbsensiScreen uses unified AbsensiScreen teacher mode', (
    WidgetTester tester,
  ) async {
    SharedPreferences.setMockInitialValues({});

    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => SchoolProvider(),
        child: const MaterialApp(
          home: TeacherSelfAbsensiScreen(),
        ),
      ),
    );
    await tester.pump();

    final absensiWidget =
        tester.widget<AbsensiScreen>(find.byType(AbsensiScreen));
    expect(absensiWidget.mode, AbsensiMode.teacher);
    expect(find.text('Absensi Guru'), findsOneWidget);
  });

  testWidgets('AdminDashboardScreen restricts keuangan account to finance and self attendance', (
    WidgetTester tester,
  ) async {
    SharedPreferences.setMockInitialValues({
      'token': 'dummy',
      'user': jsonEncode({
        'id': 'u1',
        'username': 'admin.keuangan',
        'nama': 'Bendahara',
        'role': 'admin',
        'role_name': 'Admin Keuangan',
        'jabatan': 'keuangan',
        'sekolah_id': '',
      }),
    });

    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => SchoolProvider(),
        child: const MaterialApp(
          home: AdminDashboardScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Verifikasi SPP'), findsOneWidget);
    expect(find.text('Generate SPP'), findsOneWidget);
    expect(find.text('Laporan Keuangan'), findsOneWidget);
    expect(find.text('Absensi Saya'), findsOneWidget);
    expect(find.text('Kelola Guru'), findsNothing);
    expect(find.text('Pengaturan Sekolah'), findsNothing);
  });

  testWidgets('AdminDashboardScreen shows full admin menus for kepala_sekolah', (
    WidgetTester tester,
  ) async {
    SharedPreferences.setMockInitialValues({
      'token': 'dummy',
      'user': jsonEncode({
        'id': 'u2',
        'username': 'admin',
        'nama': 'Admin Sekolah',
        'role': 'admin',
        'role_name': 'Administrator',
        'jabatan': 'kepala_sekolah',
        'sekolah_id': '',
      }),
    });

    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => SchoolProvider(),
        child: const MaterialApp(
          home: AdminDashboardScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Kelola Guru'), findsOneWidget);
    expect(find.text('Mata Pelajaran'), findsOneWidget);
    expect(find.text('Pengaturan Sekolah'), findsOneWidget);
    expect(find.text('Absensi Saya'), findsOneWidget);
  });

  testWidgets('YayasanDashboardScreen renders Yayasan identity from session', (
    WidgetTester tester,
  ) async {
    SharedPreferences.setMockInitialValues({
      'token': 'dummy',
      'user': jsonEncode({
        'id': 'u3',
        'username': 'yayasan.a',
        'nama': 'Ketua Yayasan A',
        'role': 'admin',
        'role_name': 'Admin Yayasan',
        'jabatan': 'yayasan',
        'yayasan': 'Yayasan Pendidikan A',
        'sekolah_id': '',
      }),
    });

    await tester.pumpWidget(
      ChangeNotifierProvider(
        create: (_) => SchoolProvider(),
        child: const MaterialApp(
          home: YayasanDashboardScreen(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(find.text('Yayasan Pendidikan A'), findsOneWidget);
    expect(find.text('Admin Yayasan • Ketua Yayasan A'), findsOneWidget);
  });
}
