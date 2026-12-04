import 'package:flutter_test/flutter_test.dart';
import 'package:owambe/portals/attendee/models/attendee_profile.dart';

/// UO-08 Phase F - contract test for the read-only attendee profile GET (Phase E D3).
/// When no profile row exists the API now returns a DEFAULT view (nothing is created). The Flutter
/// model must parse exactly that payload into its own defaults, so Discover / recommendations
/// (which watch attendeeProfileProvider) behave identically for a user without a profile row.

const _apiDefaultView = <String, dynamic>{
  'userId': 'u-1',
  'preferredDisplayName': null,
  'preferredEventCategories': <String>[],
  'interests': <String>[],
  'accessibilityRequirements': null,
  'dietaryPreferences': null,
  'emergencyContactName': null,
  'emergencyContactRelationship': null,
  'emergencyContactPhone': null,
  'notifyEmail': true,
  'notifySms': false,
  'notifyPush': true,
  'privacyShowToOrganizers': true,
  'privacyShowToAttendees': false,
  'onboardingStep': 'not_started',
  'activatedAt': null,
};

void main() {
  test('API default view (no attendee_profiles row) parses to the Flutter model defaults', () {
    final parsed = AttendeeProfile.fromJson(_apiDefaultView);
    const model = AttendeeProfile(userId: 'u-1');
    expect(parsed.userId, model.userId);
    expect(parsed.onboardingStep, model.onboardingStep);
    expect(parsed.onboardingStep, 'not_started');
    expect(parsed.preferredEventCategories, model.preferredEventCategories);
    expect(parsed.interests, model.interests);
    expect(parsed.notifyEmail, model.notifyEmail);
    expect(parsed.notifySms, model.notifySms);
    expect(parsed.notifyPush, model.notifyPush);
    expect(parsed.privacyShowToOrganizers, model.privacyShowToOrganizers);
    expect(parsed.privacyShowToAttendees, model.privacyShowToAttendees);
    expect(parsed.activatedAt, isNull);
    expect(parsed.preferredDisplayName, isNull);
  });

  test('a stored profile still round-trips (not affected by the default view)', () {
    final parsed = AttendeeProfile.fromJson({
      ..._apiDefaultView,
      'interests': ['music'],
      'notifySms': true,
      'onboardingStep': 'complete',
      'activatedAt': '2026-12-03T10:00:00.000Z',
    });
    expect(parsed.interests, ['music']);
    expect(parsed.notifySms, isTrue);
    expect(parsed.onboardingStep, 'complete');
    expect(parsed.activatedAt, isNotNull);
  });

  test('an empty / partial payload never throws (defensive default)', () {
    expect(() => AttendeeProfile.fromJson(const {}), returnsNormally);
    expect(AttendeeProfile.fromJson(const {}).onboardingStep, 'not_started');
  });
}
