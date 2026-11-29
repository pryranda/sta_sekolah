import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:in_app_update/in_app_update.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../config/api_config.dart';

/// Mengecek versi terbaru aplikasi dari endpoint `/api/app/version`
/// dan menampilkan dialog pembaruan bila tersedia versi baru.
class UpdateService {
  static bool _checkedThisSession = false;

  static void checkOnStartup(GlobalKey<NavigatorState> navigatorKey) {
    if (_checkedThisSession) return;
    _checkedThisSession = true;
    // Jangan jalankan cek Play Store popup di web jika tidak relevan, atau tetap cek versi API.
    _runCheck(navigatorKey);
  }

  /// Bandingkan `(verA, buildA)` dengan `(verB, buildB)`.
  /// Mengembalikan `< 0` jika A lebih lama dari B.
  static int compareVersions(
    String verA,
    int buildA,
    String verB,
    int buildB,
  ) {
    final partsA = _parseVersion(verA);
    final partsB = _parseVersion(verB);
    final len = partsA.length > partsB.length ? partsA.length : partsB.length;
    for (var i = 0; i < len; i++) {
      final a = i < partsA.length ? partsA[i] : 0;
      final b = i < partsB.length ? partsB[i] : 0;
      if (a != b) return a.compareTo(b);
    }
    return buildA.compareTo(buildB);
  }

  static List<int> _parseVersion(String version) {
    final clean = version.split('+').first.trim();
    return clean
        .split('.')
        .map((seg) => int.tryParse(seg.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0)
        .toList();
  }

  static Future<void> _runCheck(GlobalKey<NavigatorState> navigatorKey) async {
    try {
      // 1. Cek otomatis Google Play In-App Update di Android (bila terpasang dari Play Store).
      if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
        try {
          final playInfo = await InAppUpdate.checkForUpdate();
          if (playInfo.updateAvailability == UpdateAvailability.updateAvailable) {
            if (playInfo.immediateUpdateAllowed) {
              await InAppUpdate.performImmediateUpdate();
              return;
            }
            if (playInfo.flexibleUpdateAllowed) {
              await InAppUpdate.startFlexibleUpdate();
              await InAppUpdate.completeFlexibleUpdate();
              return;
            }
          }
        } catch (_) {
          // Lanjut ke cek versi backend (mis. saat sideload / belum terbit di Play Store).
        }
      }

      // 2. Cek versi dari backend (/api/app/version) agar admin tetap punya kontrol penuh.
      final info = await PackageInfo.fromPlatform();
      final currentVersion = info.version;
      final currentBuild = int.tryParse(info.buildNumber) ?? 1;

      final response = await http
          .get(Uri.parse('$kApiBaseUrl/app/version'))
          .timeout(const Duration(seconds: 5));

      if (response.statusCode != 200) return;

      final decoded = jsonDecode(response.body);
      if (decoded is! Map<String, dynamic> || decoded['success'] != true) return;
      final data = decoded['data'];
      if (data is! Map<String, dynamic>) return;

      final latestVersion = (data['latest_version'] ?? currentVersion).toString().trim();
      final latestBuild = int.tryParse(data['latest_build']?.toString() ?? '') ?? 1;
      final minVersion = (data['min_version'] ?? currentVersion).toString().trim();
      final minBuild = int.tryParse(data['min_build']?.toString() ?? '') ?? 1;
      final forceFlag = data['force_update'] == true;
      final notes = (data['release_notes'] ?? '').toString().trim();

      final hasUpdate = compareVersions(
            currentVersion,
            currentBuild,
            latestVersion,
            latestBuild,
          ) <
          0;
      if (!hasUpdate) return;

      final belowMin = compareVersions(
            currentVersion,
            currentBuild,
            minVersion,
            minBuild,
          ) <
          0;
      final isForce = forceFlag || belowMin;

      final storeUrl = (!kIsWeb && defaultTargetPlatform == TargetPlatform.iOS)
          ? (data['ios_url'] ?? '').toString().trim()
          : (data['android_url'] ?? '').toString().trim();

      final ctx = navigatorKey.currentContext;
      if (ctx == null || !ctx.mounted) return;

      await showDialog<void>(
        context: ctx,
        barrierDismissible: !isForce,
        builder: (dialogCtx) => PopScope(
          canPop: !isForce,
          child: AlertDialog(
            title: const Row(
              children: [
                Icon(Icons.system_update_rounded, color: Color(0xFF1F6F54)),
                SizedBox(width: 10),
                Expanded(child: Text('Pembaruan Tersedia')),
              ],
            ),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Versi terbaru ($latestVersion+$latestBuild) sudah tersedia. '
                  'Versi Anda saat ini: $currentVersion+$currentBuild.',
                ),
                if (notes.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  const Text(
                    'Catatan pembaruan:',
                    style: TextStyle(fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 4),
                  Text(notes),
                ],
                if (isForce) ...[
                  const SizedBox(height: 12),
                  const Text(
                    'Pembaruan ini wajib dilakukan untuk melanjutkan penggunaan aplikasi.',
                    style: TextStyle(
                      color: Color(0xFFC53B3B),
                      fontWeight: FontWeight.w600,
                      fontSize: 13,
                    ),
                  ),
                ],
              ],
            ),
            actions: [
              if (!isForce)
                TextButton(
                  onPressed: () => Navigator.of(dialogCtx).pop(),
                  child: const Text('Nanti'),
                ),
              ElevatedButton(
                onPressed: () async {
                  if (storeUrl.isNotEmpty) {
                    final uri = Uri.tryParse(storeUrl);
                    if (uri != null) {
                      await launchUrl(uri, mode: LaunchMode.externalApplication);
                    }
                  }
                  if (!isForce && dialogCtx.mounted) {
                    Navigator.of(dialogCtx).pop();
                  }
                },
                child: const Text('Update Sekarang'),
              ),
            ],
          ),
        ),
      );
    } catch (_) {
      // Abaikan kegagalan jaringan/timeout agar tidak menghambat user membuka aplikasi.
    }
  }
}
