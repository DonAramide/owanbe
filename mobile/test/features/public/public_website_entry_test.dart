import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:owambe/auth/app_entrypoint.dart';
import 'package:owambe/features/public/public_website_flags.dart';
import 'package:owambe/router/experience_routes.dart';
import 'package:owambe/router/app_router.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('public website paths are classified public', () {
    expect(ExperienceRoutes.publicHome, '/welcome');
    expect(ExperienceRoutes.isPublicPath(ExperienceRoutes.publicHome), isTrue);
    expect(ExperienceRoutes.isPublicPath(ExperienceRoutes.marketplace), isTrue);
    expect(ExperienceRoutes.isPublicPath(ExperienceRoutes.planEvent), isTrue);
    expect(ExperienceRoutes.isPublicPath(ExperienceRoutes.experienceAttendee), isTrue);
    expect(ExperienceRoutes.isPublicPath(ExperienceRoutes.forOrganizers), isTrue);
    // Organizer Event OS `/home` must remain non-public (auth required).
    expect(ExperienceRoutes.isPublicPath('/home'), isFalse);
    expect(ExperienceRoutes.isPublicPath('/organizer'), isFalse);
    expect(ExperienceRoutes.isPublicPath('/super-admin'), isFalse);
  });

  test('anonymous public home is allowed by redirect engine', () {
    final redirect = unifiedIdentityRedirectForTest(
      session: null,
      loc: ExperienceRoutes.publicHome,
    );
    expect(redirect, isNull);
  });

  test('anonymous organizer path still requires auth', () {
    final redirect = unifiedIdentityRedirectForTest(
      session: null,
      loc: '/organizer',
    );
    expect(redirect, ExperienceRoutes.auth);
  });

  test('PublicWebsiteFlags.envKey is stable', () {
    expect(PublicWebsiteFlags.envKey, 'PUBLIC_WEBSITE_ENABLED');
  });

  test('signed-out destination respects platform defaults without dotenv override', () {
    // Without dotenv loaded, web defaults enabled / non-web defaults disabled.
    if (kIsWeb) {
      expect(AppEntrypoint.signedOutDestination(showWalkthrough: true), ExperienceRoutes.publicHome);
    } else {
      expect(AppEntrypoint.signedOutDestination(showWalkthrough: true), '/walkthrough');
      expect(AppEntrypoint.signedOutDestination(showWalkthrough: false), ExperienceRoutes.auth);
    }
  });
}
