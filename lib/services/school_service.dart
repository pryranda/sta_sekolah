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

  static const String _lastSchoolIdKey = 'last_sekolah_id';

  static Future<void> saveLastSchoolId(String sekolahId) async {
    final clean = sekolahId.trim();
    if (clean.isEmpty) return;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_lastSchoolIdKey, clean);
  }

  static Future<String> getLastSchoolId() async {
    final prefs = await SharedPreferences.getInstance();
    return (prefs.getString(_lastSchoolIdKey) ?? '').trim();
  }

  static Future<Map<String, dynamic>?> getSchoolInfoById(
    String sekolahId, {
    String token = '',
  }) async {
    final id = sekolahId.trim();
    if (id.isEmpty) return null;
    try {
      final headers = <String, String>{
        'Content-Type': 'application/json',
        if (token.isNotEmpty) 'Authorization': 'Bearer $token',
      };
      final response = await http.get(
        Uri.parse('$baseUrl/sekolah/info?sekolah_id=$id'),
        headers: headers,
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

      return await getSchoolInfoById(sekolahId, token: token);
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
