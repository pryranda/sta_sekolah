import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:provider/provider.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../providers/school_provider.dart';
import '../services/api_service.dart';
import '../widgets/responsive_layout.dart';
import 'admin/admin_dashboard_screen.dart';
import 'home_screen.dart';
import 'parent_dashboard_screen.dart';
import 'student_dashboard_screen.dart';
import 'superadmin/superadmin_dashboard_screen.dart';
import 'teacher/teacher_dashboard_screen.dart';
import 'yayasan/yayasan_dashboard_screen.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen>
    with SingleTickerProviderStateMixin {
  final _formKey = GlobalKey<FormState>();
  final _usernameController = TextEditingController();
  final _passwordController = TextEditingController();
  bool _isLoading = false;
  bool _obscureText = true;
  bool _rememberMe = false;
  String _versionLabel = '';
  late AnimationController _animationController;
  late Animation<double> _fadeAnimation;
  late Animation<Offset> _slideAnimation;

  static const Color brandBlue = Color(0xFF2D65EB);
  static const Color deepBlue = Color(0xFF1E3A8A);
  static const Color midBlue = Color(0xFF1D4ED8);
  static const Color accentOrange = Color(0xFFF97316);
  static const Color softOrangeBg = Color(0xFFFFF7ED);
  static const Color softOrangeBorder = Color(0xFFFED7AA);
  static const Color deepOrange = Color(0xFFC2410C);
  static const Color skyAccent = Color(0xFF0EA5E9);
  static const Color pageBg = Color(0xFFF3F6FE);
  static const Color softInputBg = Color(0xFFF8FAFF);
  static const Color inkPrimary = Color(0xFF0F172A);
  static const Color inkMuted = Color(0xFF64748B);

  @override
  void initState() {
    super.initState();
    _animationController = AnimationController(
      duration: const Duration(milliseconds: 900),
      vsync: this,
    );
    _fadeAnimation = Tween<double>(begin: 0.0, end: 1.0).animate(
      CurvedAnimation(parent: _animationController, curve: Curves.easeOut),
    );
    _slideAnimation = Tween<Offset>(
      begin: const Offset(0, 0.12),
      end: Offset.zero,
    ).animate(
      CurvedAnimation(parent: _animationController, curve: Curves.easeOutCubic),
    );
    _animationController.forward();
    _loadSavedCredentials();
    _loadPackageVersion();
    WidgetsBinding.instance
        .addPostFrameCallback((_) => _syncDefaultLogoIfLoggedOut());
  }

  Future<void> _loadPackageVersion() async {
    try {
      final info = await PackageInfo.fromPlatform();
      if (!mounted) return;
      setState(() {
        _versionLabel = 'v${info.version}';
      });
    } catch (_) {
      // Ignore if platform channel is unavailable in tests.
    }
  }

  Future<void> _syncDefaultLogoIfLoggedOut() async {
    final prefs = await SharedPreferences.getInstance();
    final hasSession = (prefs.getString('token') ?? '').isNotEmpty &&
        (prefs.getString('user') ?? '').isNotEmpty;
    if (!hasSession && mounted) {
      await context.read<SchoolProvider>().loadLastSchoolBranding();
    }
  }

  Future<void> _loadSavedCredentials() async {
    final prefs = await SharedPreferences.getInstance();
    final savedUsername = prefs.getString('remembered_username');
    if (savedUsername != null && mounted) {
      setState(() {
        _usernameController.text = savedUsername;
        _rememberMe = true;
      });
    }
  }

  Future<void> _login() async {
    if (!_formKey.currentState!.validate()) return;

    setState(() => _isLoading = true);

    try {
      final result = await ApiService.login(
        _usernameController.text.trim(),
        _passwordController.text,
      );

      if (result['success'] == true) {
        final prefs = await SharedPreferences.getInstance();

        await prefs.setString('token', result['data']['token']);
        await prefs.setString('user', jsonEncode(result['data']['user']));

        if (_rememberMe) {
          await prefs.setString(
            'remembered_username',
            _usernameController.text.trim(),
          );
        } else {
          await prefs.remove('remembered_username');
        }

        // Hapus cache sekolah agar data baru diambil
        await prefs.remove('school_info');

        final user = result['data']['user'];
        final userRole =
            (user['role'] ?? user['role_name'] ?? '').toString().toLowerCase();
        final isYayasan =
            (user['jabatan'] ?? '').toString().toLowerCase() == 'yayasan';

        // Superadmin & Admin Yayasan tidak terikat satu sekolah tunggal,
        // jadi profil sekolah satuan pendidikan tidak dimuat di sini.
        if (userRole != 'superadmin' && !isYayasan && mounted) {
          await context
              .read<SchoolProvider>()
              .loadSchoolProfile(forceReload: true);
        }

        final Widget targetScreen;
        switch (userRole) {
          case 'siswa':
            targetScreen = const StudentDashboardScreen();
            break;
          case 'orang_tua':
            targetScreen = const ParentDashboardScreen();
            break;
          case 'guru':
            targetScreen = const TeacherDashboardScreen();
            break;
          case 'admin':
          case 'administrator':
            targetScreen = isYayasan
                ? const YayasanDashboardScreen()
                : const AdminDashboardScreen();
            break;
          case 'superadmin':
            targetScreen = const SuperadminDashboardScreen();
            break;
          default:
            targetScreen = const HomeScreen();
        }

        if (mounted) {
          Navigator.pushReplacement(
            context,
            MaterialPageRoute(builder: (_) => targetScreen),
          );
        }
      } else {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(result['message'] ?? 'Login gagal'),
              backgroundColor: deepBlue,
              behavior: SnackBarBehavior.floating,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(10),
              ),
            ),
          );
        }
      }
    } catch (e) {
      debugPrint('Login error: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Connection error: $e'),
            backgroundColor: deepBlue,
            behavior: SnackBarBehavior.floating,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(10),
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  Widget _buildHeroLogo(SchoolProvider schoolProvider) {
    final isLoading = schoolProvider.isLoading;
    final logo = schoolProvider.logoUrl;

    if (isLoading) {
      return Container(
        width: 92,
        height: 92,
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          color: Colors.white,
          shape: BoxShape.circle,
          boxShadow: [
            BoxShadow(
              color: inkPrimary.withValues(alpha: 0.18),
              blurRadius: 24,
              offset: const Offset(0, 10),
            ),
          ],
        ),
        child: const CircularProgressIndicator(
          color: brandBlue,
          strokeWidth: 2.5,
        ),
      );
    }

    if (logo.isNotEmpty) {
      return Container(
        width: 92,
        height: 92,
        padding: const EdgeInsets.all(4),
        decoration: BoxDecoration(
          color: Colors.white,
          shape: BoxShape.circle,
          boxShadow: [
            BoxShadow(
              color: inkPrimary.withValues(alpha: 0.22),
              blurRadius: 24,
              offset: const Offset(0, 10),
            ),
          ],
        ),
        child: ClipOval(
          child: Image.network(
            logo,
            fit: BoxFit.cover,
            loadingBuilder: (context, child, loadingProgress) {
              if (loadingProgress == null) return child;
              return const Center(
                child: CircularProgressIndicator(
                  color: brandBlue,
                  strokeWidth: 2,
                ),
              );
            },
            errorBuilder: (context, error, stackTrace) => Image.asset(
              'assets/images/sta_icon.png',
              fit: BoxFit.cover,
            ),
          ),
        ),
      );
    }

    return Container(
      width: 94,
      height: 94,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.94),
        shape: BoxShape.circle,
        boxShadow: [
          BoxShadow(
            color: inkPrimary.withValues(alpha: 0.22),
            blurRadius: 26,
            spreadRadius: 1,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      child: ClipOval(
        child: Image.asset(
          'assets/images/sta_logo.png',
          fit: BoxFit.cover,
        ),
      ),
    );
  }

  InputDecoration _buildInputDecoration({
    required String label,
    required IconData icon,
    Widget? suffixIcon,
  }) {
    final baseBorder = OutlineInputBorder(
      borderRadius: BorderRadius.circular(14),
      borderSide: const BorderSide(color: Color(0xFFE2E8F0)),
    );
    return InputDecoration(
      labelText: label,
      labelStyle: const TextStyle(
        fontSize: 13.5,
        color: inkMuted,
        fontWeight: FontWeight.w500,
      ),
      floatingLabelStyle: const TextStyle(
        color: brandBlue,
        fontWeight: FontWeight.w600,
      ),
      prefixIcon: Container(
        margin: const EdgeInsets.all(7),
        padding: const EdgeInsets.all(7),
        decoration: BoxDecoration(
          color: brandBlue.withValues(alpha: 0.10),
          borderRadius: BorderRadius.circular(10),
        ),
        child: Icon(
          icon,
          color: brandBlue,
          size: 18,
        ),
      ),
      suffixIcon: suffixIcon,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 16),
      filled: true,
      fillColor: softInputBg,
      border: baseBorder,
      enabledBorder: baseBorder,
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: brandBlue, width: 1.6),
      ),
    );
  }

  @override
  void dispose() {
    _animationController.dispose();
    _usernameController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: pageBg,
      body: Stack(
        children: [
          // Curved royal-blue hero backdrop harmonized with logo
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            height: 330,
            child: Container(
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                  colors: [deepBlue, brandBlue, Color(0xFF2563EB)],
                  stops: [0.0, 0.58, 1.0],
                ),
                borderRadius: BorderRadius.vertical(
                  bottom: Radius.elliptical(420, 64),
                ),
              ),
              child: Stack(
                children: [
                  Positioned(
                    top: -70,
                    right: -45,
                    child: _BackdropOrb(
                      size: 210,
                      color: Colors.white.withValues(alpha: 0.08),
                    ),
                  ),
                  Positioned(
                    top: 60,
                    left: -60,
                    child: _BackdropOrb(
                      size: 170,
                      color: skyAccent.withValues(alpha: 0.22),
                    ),
                  ),
                  Positioned(
                    bottom: 18,
                    right: 45,
                    child: _BackdropOrb(
                      size: 90,
                      color: Colors.white.withValues(alpha: 0.07),
                    ),
                  ),
                ],
              ),
            ),
          ),
          SafeArea(
            child: LayoutBuilder(
              builder: (context, viewportConstraints) {
                return SingleChildScrollView(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 20,
                    vertical: 22,
                  ),
                  child: ConstrainedBox(
                    constraints: BoxConstraints(
                      minHeight: (viewportConstraints.maxHeight - 44)
                          .clamp(0, double.infinity),
                    ),
                    child: Center(
                      child: ResponsiveCenter(
                        maxWidth: 430,
                        child: FadeTransition(
                          opacity: _fadeAnimation,
                          child: SlideTransition(
                            position: _slideAnimation,
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Consumer<SchoolProvider>(
                                  builder: (context, schoolProvider, _) {
                                    final nama = schoolProvider.namaSekolah;
                                    return Column(
                                      children: [
                                        _buildHeroLogo(schoolProvider),
                                        const SizedBox(height: 16),
                                        Text(
                                          nama.isNotEmpty
                                              ? nama
                                              : 'System Informasi Sekolah',
                                          textAlign: TextAlign.center,
                                          style: const TextStyle(
                                            fontSize: 23,
                                            fontWeight: FontWeight.w800,
                                            color: Colors.white,
                                            letterSpacing: -0.3,
                                          ),
                                        ),
                                        const SizedBox(height: 8),
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                            horizontal: 14,
                                            vertical: 5,
                                          ),
                                          decoration: BoxDecoration(
                                            color: Colors.white
                                                .withValues(alpha: 0.16),
                                            borderRadius:
                                                BorderRadius.circular(20),
                                            border: Border.all(
                                              color: Colors.white
                                                  .withValues(alpha: 0.28),
                                            ),
                                          ),
                                          child: Row(
                                            mainAxisSize: MainAxisSize.min,
                                            children: [
                                              Container(
                                                width: 7,
                                                height: 7,
                                                decoration: const BoxDecoration(
                                                  color: Color(0xFFFDBA74),
                                                  shape: BoxShape.circle,
                                                ),
                                              ),
                                              const SizedBox(width: 7),
                                              Flexible(
                                                child: Text(
                                                  nama.isNotEmpty
                                                      ? 'Portal Layanan Akademik'
                                                      : 'Platform Akademik Digital Terpadu',
                                                  textAlign: TextAlign.center,
                                                  style: const TextStyle(
                                                    fontSize: 11.5,
                                                    color: Colors.white,
                                                    letterSpacing: 0.3,
                                                    fontWeight: FontWeight.w600,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                    );
                                  },
                                ),
                                const SizedBox(height: 24),

                                // Elevated Login Card
                                Container(
                                  padding: const EdgeInsets.all(24),
                                  decoration: BoxDecoration(
                                    color: Colors.white,
                                    borderRadius: BorderRadius.circular(24),
                                    border: Border.all(
                                      color: const Color(0xFFE2E8F0),
                                    ),
                                    boxShadow: [
                                      BoxShadow(
                                        color: deepBlue.withValues(alpha: 0.10),
                                        blurRadius: 32,
                                        spreadRadius: 1,
                                        offset: const Offset(0, 14),
                                      ),
                                    ],
                                  ),
                                  child: Form(
                                    key: _formKey,
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.stretch,
                                      children: [
                                        Row(
                                          children: [
                                            Container(
                                              width: 4.5,
                                              height: 34,
                                              decoration: BoxDecoration(
                                                gradient: const LinearGradient(
                                                  begin: Alignment.topCenter,
                                                  end: Alignment.bottomCenter,
                                                  colors: [brandBlue, accentOrange],
                                                ),
                                                borderRadius:
                                                    BorderRadius.circular(4),
                                              ),
                                            ),
                                            const SizedBox(width: 12),
                                            const Expanded(
                                              child: Column(
                                                crossAxisAlignment:
                                                    CrossAxisAlignment.start,
                                                children: [
                                                  Text(
                                                    'Selamat Datang',
                                                    style: TextStyle(
                                                      fontSize: 20,
                                                      fontWeight:
                                                          FontWeight.w800,
                                                      color: inkPrimary,
                                                      letterSpacing: -0.3,
                                                    ),
                                                  ),
                                                  SizedBox(height: 2),
                                                  Text(
                                                    'Masuk untuk mengakses layanan sekolah',
                                                    style: TextStyle(
                                                      fontSize: 12.5,
                                                      color: inkMuted,
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 22),
                                        TextFormField(
                                          controller: _usernameController,
                                          textInputAction: TextInputAction.next,
                                          decoration: _buildInputDecoration(
                                            label: 'Username / NIS',
                                            icon: Icons.person_outline_rounded,
                                          ),
                                          validator: (value) {
                                            if (value == null ||
                                                value.trim().isEmpty) {
                                              return 'Username tidak boleh kosong';
                                            }
                                            return null;
                                          },
                                        ),
                                        const SizedBox(height: 14),
                                        TextFormField(
                                          controller: _passwordController,
                                          obscureText: _obscureText,
                                          textInputAction: TextInputAction.done,
                                          onFieldSubmitted: (_) =>
                                              _isLoading ? null : _login(),
                                          decoration: _buildInputDecoration(
                                            label: 'Password',
                                            icon: Icons.lock_outline_rounded,
                                            suffixIcon: IconButton(
                                              icon: Icon(
                                                _obscureText
                                                    ? Icons.visibility_outlined
                                                    : Icons
                                                        .visibility_off_outlined,
                                                color: inkMuted,
                                                size: 19,
                                              ),
                                              onPressed: () {
                                                setState(
                                                  () => _obscureText =
                                                      !_obscureText,
                                                );
                                              },
                                            ),
                                          ),
                                          validator: (value) {
                                            if (value == null ||
                                                value.isEmpty) {
                                              return 'Password tidak boleh kosong';
                                            }
                                            return null;
                                          },
                                        ),
                                        const SizedBox(height: 12),
                                        Row(
                                          children: [
                                            InkWell(
                                              borderRadius:
                                                  BorderRadius.circular(6),
                                              onTap: () => setState(
                                                () =>
                                                    _rememberMe = !_rememberMe,
                                              ),
                                              child: Padding(
                                                padding:
                                                    const EdgeInsets.symmetric(
                                                  vertical: 4,
                                                  horizontal: 2,
                                                ),
                                                child: Row(
                                                  mainAxisSize:
                                                      MainAxisSize.min,
                                                  children: [
                                                    SizedBox(
                                                      width: 18,
                                                      height: 18,
                                                      child: Checkbox(
                                                        value: _rememberMe,
                                                        onChanged: (value) {
                                                          setState(
                                                            () => _rememberMe =
                                                                value ?? false,
                                                          );
                                                        },
                                                        activeColor: brandBlue,
                                                        checkColor:
                                                            Colors.white,
                                                        shape:
                                                            RoundedRectangleBorder(
                                                          borderRadius:
                                                              BorderRadius
                                                                  .circular(4),
                                                        ),
                                                        side: const BorderSide(
                                                          color:
                                                              Color(0xFFCBD5E1),
                                                        ),
                                                      ),
                                                    ),
                                                    const SizedBox(width: 8),
                                                    const Text(
                                                      'Ingat saya',
                                                      style: TextStyle(
                                                        color:
                                                            Color(0xFF475569),
                                                        fontSize: 12.5,
                                                        fontWeight:
                                                            FontWeight.w500,
                                                      ),
                                                    ),
                                                  ],
                                                ),
                                              ),
                                            ),
                                            const Spacer(),
                                            TextButton(
                                              onPressed: () {
                                                showDialog(
                                                  context: context,
                                                  builder: (ctx) => AlertDialog(
                                                    title: const Text(
                                                      'Lupa Password?',
                                                    ),
                                                    content: const Text(
                                                      'Silakan hubungi admin sekolah atau bagian tata usaha untuk mereset password akun Anda.',
                                                    ),
                                                    actions: [
                                                      ElevatedButton(
                                                        onPressed: () =>
                                                            Navigator.pop(ctx),
                                                        style: ElevatedButton
                                                            .styleFrom(
                                                          backgroundColor:
                                                              brandBlue,
                                                          foregroundColor:
                                                              Colors.white,
                                                        ),
                                                        child: const Text(
                                                          'Mengerti',
                                                        ),
                                                      ),
                                                    ],
                                                  ),
                                                );
                                              },
                                              style: TextButton.styleFrom(
                                                padding:
                                                    const EdgeInsets.symmetric(
                                                  horizontal: 6,
                                                  vertical: 4,
                                                ),
                                                minimumSize: Size.zero,
                                                tapTargetSize:
                                                    MaterialTapTargetSize
                                                        .shrinkWrap,
                                              ),
                                              child: const Text(
                                                'Lupa password?',
                                                style: TextStyle(
                                                  color: brandBlue,
                                                  fontSize: 12.5,
                                                  fontWeight: FontWeight.w600,
                                                ),
                                              ),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 18),
                                        _isLoading
                                            ? const SizedBox(
                                                height: 50,
                                                child: Center(
                                                  child:
                                                      CircularProgressIndicator(
                                                    color: brandBlue,
                                                  ),
                                                ),
                                              )
                                            : Container(
                                                height: 50,
                                                decoration: BoxDecoration(
                                                  gradient:
                                                      const LinearGradient(
                                                    colors: [
                                                      brandBlue,
                                                      midBlue,
                                                    ],
                                                    begin: Alignment.centerLeft,
                                                    end: Alignment.centerRight,
                                                  ),
                                                  borderRadius:
                                                      BorderRadius.circular(14),
                                                  boxShadow: [
                                                    BoxShadow(
                                                      color: brandBlue
                                                          .withValues(
                                                        alpha: 0.34,
                                                      ),
                                                      blurRadius: 16,
                                                      offset:
                                                          const Offset(0, 6),
                                                    ),
                                                  ],
                                                ),
                                                child: ElevatedButton(
                                                  onPressed: _login,
                                                  style:
                                                      ElevatedButton.styleFrom(
                                                    backgroundColor:
                                                        Colors.transparent,
                                                    shadowColor:
                                                        Colors.transparent,
                                                    shape:
                                                        RoundedRectangleBorder(
                                                      borderRadius:
                                                          BorderRadius.circular(
                                                        14,
                                                      ),
                                                    ),
                                                  ),
                                                  child: Row(
                                                    mainAxisAlignment:
                                                        MainAxisAlignment
                                                            .center,
                                                    children: [
                                                      const Text(
                                                        'Masuk',
                                                        style: TextStyle(
                                                          fontSize: 15.5,
                                                          fontWeight:
                                                              FontWeight.w700,
                                                          color: Colors.white,
                                                          letterSpacing: 0.4,
                                                        ),
                                                      ),
                                                      const SizedBox(width: 10),
                                                      Container(
                                                        padding:
                                                            const EdgeInsets
                                                                .all(4.5),
                                                        decoration:
                                                            const BoxDecoration(
                                                          color: accentOrange,
                                                          shape:
                                                              BoxShape.circle,
                                                        ),
                                                        child: const Icon(
                                                          Icons
                                                              .arrow_forward_rounded,
                                                          color: Colors.white,
                                                          size: 14,
                                                        ),
                                                      ),
                                                    ],
                                                  ),
                                                ),
                                              ),
                                        const SizedBox(height: 16),
                                        const Row(
                                          children: [
                                            Expanded(
                                              child: Divider(
                                                color: Color(0xFFE2E8F0),
                                                thickness: 0.9,
                                              ),
                                            ),
                                            Padding(
                                              padding: EdgeInsets.symmetric(
                                                horizontal: 10,
                                              ),
                                              child: Text(
                                                'atau',
                                                style: TextStyle(
                                                  color: Color(0xFF94A3B8),
                                                  fontSize: 11.5,
                                                ),
                                              ),
                                            ),
                                            Expanded(
                                              child: Divider(
                                                color: Color(0xFFE2E8F0),
                                                thickness: 0.9,
                                              ),
                                            ),
                                          ],
                                        ),
                                        const SizedBox(height: 14),
                                        Container(
                                          padding: const EdgeInsets.symmetric(
                                            vertical: 11,
                                            horizontal: 12,
                                          ),
                                          decoration: BoxDecoration(
                                            color: softOrangeBg,
                                            borderRadius:
                                                BorderRadius.circular(12),
                                            border: Border.all(
                                              color: softOrangeBorder,
                                            ),
                                          ),
                                          child: const Row(
                                            mainAxisAlignment:
                                                MainAxisAlignment.center,
                                            children: [
                                              Icon(
                                                Icons.info_outline_rounded,
                                                size: 16,
                                                color: accentOrange,
                                              ),
                                              SizedBox(width: 7),
                                              Flexible(
                                                child: Text(
                                                  'Hubungi admin sekolah untuk bantuan akun',
                                                  textAlign: TextAlign.center,
                                                  style: TextStyle(
                                                    fontSize: 12,
                                                    color: deepOrange,
                                                    fontWeight: FontWeight.w500,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 20),
                                Text(
                                  _versionLabel.isEmpty
                                      ? '© 2026 System Informasi Sekolah'
                                      : '© 2026 System Informasi Sekolah • $_versionLabel',
                                  style: const TextStyle(
                                    fontSize: 11.5,
                                    color: inkMuted,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _BackdropOrb extends StatelessWidget {
  final double size;
  final Color color;

  const _BackdropOrb({required this.size, required this.color});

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
