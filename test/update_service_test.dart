import 'package:flutter_test/flutter_test.dart';
import 'package:sekolah_app/services/update_service.dart';

void main() {
  group('UpdateService.compareVersions', () {
    test('detects newer semantic version', () {
      expect(UpdateService.compareVersions('1.0.0', 1, '1.0.1', 1), lessThan(0));
      expect(UpdateService.compareVersions('1.0.9', 9, '1.1.0', 1), lessThan(0));
      expect(UpdateService.compareVersions('1.9.9', 1, '2.0.0', 1), lessThan(0));
    });

    test('detects newer build number when version matches', () {
      expect(UpdateService.compareVersions('1.0.0', 1, '1.0.0', 2), lessThan(0));
      expect(UpdateService.compareVersions('1.0.0', 2, '1.0.0', 2), equals(0));
      expect(UpdateService.compareVersions('1.0.0', 3, '1.0.0', 2), greaterThan(0));
    });

    test('handles versions with build suffix or extra segments', () {
      expect(UpdateService.compareVersions('1.0.0+1', 1, '1.0.1', 2), lessThan(0));
      expect(UpdateService.compareVersions('1.2', 1, '1.2.1', 1), lessThan(0));
    });
  });
}
