import 'package:flutter/material.dart';

/// Menampilkan logo sekolah pengguna (`logoUrl`) dengan fallback bersih ke ikon aplikasi.
class SchoolLogoAvatar extends StatelessWidget {
  final String logoUrl;
  final double size;
  final double borderRadius;
  final Color? backgroundColor;

  const SchoolLogoAvatar({
    super.key,
    required this.logoUrl,
    this.size = 36,
    this.borderRadius = 999,
    this.backgroundColor,
  });

  @override
  Widget build(BuildContext context) {
    final trimmed = logoUrl.trim();
    final radius = BorderRadius.circular(borderRadius);

    Widget fallbackImage() => Image.asset(
          'assets/images/sta_icon.png',
          width: size,
          height: size,
          fit: BoxFit.cover,
        );

    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: backgroundColor ?? Colors.white,
        borderRadius: radius,
      ),
      child: ClipRRect(
        borderRadius: radius,
        child: trimmed.isNotEmpty
            ? Image.network(
                trimmed,
                width: size,
                height: size,
                fit: BoxFit.cover,
                loadingBuilder: (context, child, loadingProgress) {
                  if (loadingProgress == null) return child;
                  return Center(
                    child: SizedBox(
                      width: size * 0.45,
                      height: size * 0.45,
                      child: const CircularProgressIndicator(strokeWidth: 2),
                    ),
                  );
                },
                errorBuilder: (_, _, _) => fallbackImage(),
              )
            : fallbackImage(),
      ),
    );
  }
}
