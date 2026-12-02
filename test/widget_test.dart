import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:sekolah_app/providers/school_provider.dart';
import 'package:sekolah_app/screens/splash_screen.dart';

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
}
