import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:jwt_decoder/jwt_decoder.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../providers/school_provider.dart';
import '../services/api_service.dart';
import 'admin/admin_dashboard_screen.dart';
import 'home_screen.dart';
import 'login_screen.dart';
import 'parent_dashboard_screen.dart';
import 'student_dashboard_screen.dart';
import 'superadmin/superadmin_dashboard_screen.dart';
import 'teacher/teacher_dashboard_screen.dart';
import 'yayasan/yayasan_dashboard_screen.dart';

/// Animated startup splash screen that resolves any existing session
/// before smoothly transitioning to the target dashboard or login screen.
class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen>
    with SingleTickerProviderStateMixin {
  static const Color _brandBlue = Color(0xFF2D65EB);
  static const Color _bgTop = Color(0xFFEEF4FF);
  static const Color _bgBottom = Color(0xFFF8FAFF);
  static const Duration _minSplashDuration = Duration(milliseconds: 1600);

  late final AnimationController _controller;
  late final Animation<double> _logoScale;
  late final Animation<double> _logoFade;
  late final Animation<double> _textFade;
  late final Animation<Offset> _textSlide;

  Timer? _navTimer;
  String _versionLabel = '';
  bool _navigated = false;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 950),
    );

    _logoScale = Tween<double>(begin: 0.72, end: 1.0).animate(
      CurvedAnimation(
        parent: _controller,
        curve: const Interval(0.0, 0.7, curve: Curves.easeOutBack),
      ),
    );
    _logoFade = CurvedAnimation(
      parent: _controller,
      curve: const Interval(0.0, 0.55, curve: Curves.easeOut),
    );
    _textFade = CurvedAnimation(
      parent: _controller,
      curve: const Interval(0.32, 0.9, curve: Curves.easeOut),
    );
    _textSlide = Tween<Offset>(
      begin: const Offset(0, 0.16),
      end: Offset.zero,
    ).animate(
      CurvedAnimation(
        parent: _controller,
        curve: const Interval(0.32, 0.9, curve: Curves.easeOutCubic),
      ),
    );

    _controller.forward();
    _loadPackageVersion();
    _startBootstrap();
  }

  Future<void> _loadPackageVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (!mounted) return;
      setState(() {
        _versionLabel = 'v${info.version}';
      });
    } catch (_) {
      // Ignore if platform channel is unavailable (e.g. unit tests).
    }
  }

  Future<void> _startBootstrap() async {
    final stopwatch = Stopwatch()..start();
    final Widget destination = await _resolveInitialScreen();
    final Duration remaining = _minSplashDuration - stopwatch.elapsed;

    if (!mounted || _navigated) return;
    if (remaining > Duration.zero) {
      _navTimer = Timer(remaining, () => _navigateTo(destination));
    } else {
      _navigateTo(destination);
    }
  }

  Future<Widget> _resolveInitialScreen() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString('token');
      if (token == null || token.isEmpty || JwtDecoder.isExpired(token)) {
        return const LoginScreen();
      }

      final profileRes = await ApiService.getProfile().timeout(
        const Duration(seconds: 3),
      );

      if (profileRes['success'] == true && profileRes['data'] is Map) {
        final userMap = Map<String, dynamic>.from(profileRes['data'] as Map);
        await prefs.setString('user', jsonEncode(userMap));
        final role = (userMap['role'] ?? '').toString().toLowerCase();
        final isYayasan =
            (userMap['jabatan'] ?? '').toString().toLowerCase() == 'yayasan';
        if (mounted && role != 'superadmin' && !isYayasan) {
          await context
              .read<SchoolProvider>()
              .loadSchoolProfile(forceReload: true);
        }
        return _screenForRole(role, isYayasan: isYayasan);
      }

      await ApiService.logout();
    } catch (_) {
      // Fall back to login screen if session validation times out or fails.
    }
    return const LoginScreen();
  }

  Widget _screenForRole(String role, {bool isYayasan = false}) {
    switch (role.toLowerCase()) {
      case 'siswa':
        return const StudentDashboardScreen();
      case 'orang_tua':
        return const ParentDashboardScreen();
      case 'guru':
        return const TeacherDashboardScreen();
      case 'admin':
      case 'administrator':
        return isYayasan
            ? const YayasanDashboardScreen()
            : const AdminDashboardScreen();
      case 'superadmin':
        return const SuperadminDashboardScreen();
      default:
        return const HomeScreen();
    }
  }

  void _navigateTo(Widget destination) {
    if (!mounted || _navigated) return;
    _navigated = true;
    Navigator.of(context).pushReplacement(
      PageRouteBuilder<void>(
        transitionDuration: const Duration(milliseconds: 420),
        pageBuilder: (_, _, _) => destination,
        transitionsBuilder: (_, animation, _, child) {
          return FadeTransition(opacity: animation, child: child);
        },
      ),
    );
  }

  @override
  void dispose() {
    _navTimer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        width: double.infinity,
        height: double.infinity,
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [_bgTop, Colors.white, _bgBottom],
            stops: [0.0, 0.52, 1.0],
          ),
        ),
        child: Stack(
          children: [
            Positioned(
              top: -90,
              right: -70,
              child: _DecorativeGlow(
                size: 260,
                color: _brandBlue.withValues(alpha: 0.08),
              ),
            ),
            Positioned(
              bottom: -110,
              left: -80,
              child: _DecorativeGlow(
                size: 300,
                color: _brandBlue.withValues(alpha: 0.06),
              ),
            ),
            SafeArea(
              child: Column(
                children: [
                  const Spacer(flex: 3),
                  FadeTransition(
                    opacity: _logoFade,
                    child: ScaleTransition(
                      scale: _logoScale,
                      child: Container(
                        width: 116,
                        height: 116,
                        padding: const EdgeInsets.all(3),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          shape: BoxShape.circle,
                          boxShadow: [
                            BoxShadow(
                              color: _brandBlue.withValues(alpha: 0.24),
                              blurRadius: 30,
                              spreadRadius: 2,
                              offset: const Offset(0, 12),
                            ),
                          ],
                        ),
                        child: ClipOval(
                          child: Image.asset(
                            'assets/images/sta_logo.png',
                            fit: BoxFit.cover,
                          ),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 28),
                  FadeTransition(
                    opacity: _textFade,
                    child: SlideTransition(
                      position: _textSlide,
                      child: Column(
                        children: [
                          const Text(
                            'System Informasi Sekolah',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 22,
                              fontWeight: FontWeight.w800,
                              color: Color(0xFF0F172A),
                              letterSpacing: -0.4,
                            ),
                          ),
                          const SizedBox(height: 10),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 14,
                              vertical: 6,
                            ),
                            decoration: BoxDecoration(
                              color: _brandBlue.withValues(alpha: 0.08),
                              borderRadius: BorderRadius.circular(20),
                              border: Border.all(
                                color: _brandBlue.withValues(alpha: 0.14),
                              ),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Container(
                                  width: 7,
                                  height: 7,
                                  decoration: const BoxDecoration(
                                    color: Color(0xFFF97316),
                                    shape: BoxShape.circle,
                                  ),
                                ),
                                const SizedBox(width: 7),
                                const Text(
                                  'Platform Akademik Digital Terpadu',
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w600,
                                    color: _brandBlue,
                                    letterSpacing: 0.2,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const Spacer(flex: 2),
                  FadeTransition(
                    opacity: _textFade,
                    child: Column(
                      children: [
                        SizedBox(
                          width: 148,
                          child: ClipRRect(
                            borderRadius: BorderRadius.circular(99),
                            child: LinearProgressIndicator(
                              minHeight: 4,
                              backgroundColor:
                                  _brandBlue.withValues(alpha: 0.14),
                              valueColor:
                                  const AlwaysStoppedAnimation<Color>(
                                _brandBlue,
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 12),
                        const Text(
                          'Mempersiapkan sistem...',
                          style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w500,
                            color: Color(0xFF64748B),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const Spacer(),
                  Padding(
                    padding: const EdgeInsets.only(bottom: 20),
                    child: Text(
                      _versionLabel.isEmpty
                          ? 'Portal Pendidikan Digital'
                          : 'Portal Pendidikan Digital • $_versionLabel',
                      style: const TextStyle(
                        fontSize: 11.5,
                        fontWeight: FontWeight.w500,
                        color: Color(0xFF94A3B8),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DecorativeGlow extends StatelessWidget {
  final double size;
  final Color color;

  const _DecorativeGlow({required this.size, required this.color});

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: color,
      ),
    );
  }
}
