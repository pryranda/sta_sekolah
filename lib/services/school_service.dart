import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../config/api_config.dart';
import 'api_service.dart';

class SchoolService {
  static String get baseUrl => ApiService.baseUrl;

  /// Mengubah path relatif (`/uploads/logo/...`) menjadi URL absolut.
  static String normalizeLogoUrl(dynamic raw) {
    final val = (raw ?? '').toString().trim();
    if (val.isEmpty) return '';
    if (val.startsWith('http://') || val.startsWith('https://')) return val;
    if (val.startsWith('/')) return '$kApiHost$val';
    return '$kApiHost/$val';
  }

  static Future<Map<String, dynamic>?> getSchoolInfo() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('token') ?? '';
      final userJson = prefs.getString('user');
      final user =
          userJson != null ? jsonDecode(userJson) as Map<String, dynamic> : {};
      final sekolahId = (user['sekolah_id'] ?? '').toString().trim();

      if (sekolahId.isEmpty) {
        return null;
      }

      final response = await http.get(
        Uri.parse('$baseUrl/sekolah/info?sekolah_id=$sekolahId'),
        headers: {
          'Authorization': 'Bearer $token',
          'Content-Type': 'application/json',
        },
      );

      if (response.statusCode == 200) {
        final data = jsonDecode(response.body);
        if (data['success'] == true && data['data'] is Map) {
          final schoolMap = Map<String, dynamic>.from(data['data'] as Map);
          schoolMap['logo_url'] = normalizeLogoUrl(schoolMap['logo_url']);
          return schoolMap;
        }
      }
    } catch (e) {
      // Fallback ditangani oleh SchoolProvider via cache.
    }
    return null;
  }

  static Future<void> cacheSchoolInfo(Map<String, dynamic> schoolData) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('school_info', jsonEncode(schoolData));
  }

  static Future<Map<String, dynamic>?> getCachedSchoolInfo() async {
    final prefs = await SharedPreferences.getInstance();
    final schoolInfo = prefs.getString('school_info');
    if (schoolInfo != null) {
      try {
        final map = jsonDecode(schoolInfo) as Map<String, dynamic>;
        map['logo_url'] = normalizeLogoUrl(map['logo_url']);
        return map;
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  static Future<void> clearCache() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('school_info');
  }
}
