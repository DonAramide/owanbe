import 'package:flutter_test/flutter_test.dart';
import 'package:owambe/auth/auth_session.dart';
import 'package:owambe/auth/user_role.dart';
import 'package:owambe/identity/user_identity.dart';
import 'package:owambe/identity/workspace_lifecycle.dart';
import 'package:owambe/identity/workspace_models.dart';
import 'package:owambe/router/app_router.dart';
import 'package:owambe/router/experience_routes.dart';

/// UO-04 / UO-07 — one consistent first-time routing decision, no loops, no trapping.
const _session = AuthSession(userId: 'u-1', displayName: 'Invify3', role: UserRole.client);
const _profile = ExperienceRoutes.universalProfileOnboarding;

WorkspaceState _ws(ExperienceWorkspace w, WorkspaceStatus s) =>
    WorkspaceState(workspace: w, status: s);

OwanbeUserIdentity _identity({
  bool profileComplete = false,
  WorkspaceStatus attendee = WorkspaceStatus.inProgress,
  WorkspaceStatus organizer = WorkspaceStatus.inProgress,
  WorkspaceStatus vendor = WorkspaceStatus.inProgress,
  List<String> roles = const ['client', 'organizer', 'vendor'],
  List<WorkspaceState>? workspaces,
}) {
  return OwanbeUserIdentity(
    userId: 'u-1',
    email: 'invify3@gmail.com',
    displayName: 'Invify3',
    roles: roles,
    onboardingComplete: profileComplete,
    workspaces: workspaces ??
        [
          _ws(ExperienceWorkspace.attendee, attendee),
          _ws(ExperienceWorkspace.organizer, organizer),
          _ws(ExperienceWorkspace.vendor, vendor),
        ],
  );
}

String? _redirect(String loc, OwanbeUserIdentity? identity, {AuthSession? session = _session}) =>
    unifiedIdentityRedirectForTest(session: session, loc: loc, identity: identity);

/// Follows redirects like GoRouter does and fails if it does not settle (loop detection).
String _settle(String start, OwanbeUserIdentity? identity) {
  var loc = start;
  for (var hop = 0; hop < 5; hop++) {
    final next = _redirect(loc, identity);
    if (next == null || next == loc) return loc;
    loc = next;
  }
  fail('Redirect loop starting at $start: ended at $loc');
}

void main() {
  group('WorkspaceLifecycle.needsUniversalProfile', () {
    test('first-time account (profile incomplete, nothing active) needs it', () {
      expect(WorkspaceLifecycle.needsUniversalProfile(_identity()), isTrue);
    });

    test('unknown identity (loading/error) never needs it — cannot trap the user', () {
      expect(WorkspaceLifecycle.needsUniversalProfile(null), isFalse);
    });

    test('completed profile does not need it', () {
      expect(WorkspaceLifecycle.needsUniversalProfile(_identity(profileComplete: true)), isFalse);
    });

    test('returning user with an active workspace is never blocked even if the flag is false', () {
      for (final ws in ExperienceWorkspace.values) {
        final identity = _identity(
          attendee: ws == ExperienceWorkspace.attendee ? WorkspaceStatus.active : WorkspaceStatus.inProgress,
          organizer: ws == ExperienceWorkspace.organizer ? WorkspaceStatus.active : WorkspaceStatus.inProgress,
          vendor: ws == ExperienceWorkspace.vendor ? WorkspaceStatus.active : WorkspaceStatus.inProgress,
        );
        expect(WorkspaceLifecycle.needsUniversalProfile(identity), isFalse, reason: '$ws active');
      }
    });

    test('workspaces failed to load while roles exist does not trap a returning user', () {
      expect(
        WorkspaceLifecycle.needsUniversalProfile(_identity(workspaces: const [])),
        isFalse,
      );
    });

    test('brand-new account with no roles and no workspaces needs it', () {
      expect(
        WorkspaceLifecycle.needsUniversalProfile(_identity(roles: const [], workspaces: const [])),
        isTrue,
      );
    });

    test('fully suspended account is not routed into onboarding', () {
      final suspended = _identity(
        attendee: WorkspaceStatus.suspended,
        organizer: WorkspaceStatus.suspended,
        vendor: WorkspaceStatus.suspended,
      );
      expect(WorkspaceLifecycle.needsUniversalProfile(suspended), isFalse);
    });

    test('completing the universal profile does not change any workspace status', () {
      final before = _identity();
      final after = _identity(profileComplete: true);
      expect(
        after.workspaces.map((w) => w.status).toList(),
        before.workspaces.map((w) => w.status).toList(),
      );
      for (final ws in ExperienceWorkspace.values) {
        expect(after.canAccess(ws), isFalse, reason: '$ws must not become active');
      }
    });
  });

  group('first-time routing (incomplete universal profile, no active workspace)', () {
    final firstTime = _identity();

    test('post-login destination is the universal profile', () {
      expect(WorkspaceLifecycle.postLoginDestination(firstTime), _profile);
    });

    test('cold-start / auth / walkthrough / portal-gate land on the universal profile', () {
      for (final loc in ['/hub', '/auth', '/walkthrough', '/portal-gate']) {
        expect(_settle(loc, firstTime), _profile, reason: loc);
      }
    });

    test('workspace selection and workspace/activation deep links are gated behind it', () {
      for (final loc in [
        ExperienceRoutes.joinWorkspace,
        '/attendee',
        '/attendee/onboarding',
        '/organizer/onboarding',
        '/vendor/onboarding',
        '/vendor',
        '/activate/attendee',
        '/activate/vendor',
      ]) {
        expect(_settle(loc, firstTime), _profile, reason: loc);
      }
    });

    test('the universal profile route itself is stable (no redirect loop)', () {
      expect(_redirect(_profile, firstTime), isNull);
    });

    test('public routes (events, checkout) are never gated', () {
      for (final loc in ['/events', '/checkout', '/payment/success']) {
        expect(_redirect(loc, firstTime), isNull, reason: loc);
      }
    });

    test('brand-new account with no roles is gated the same way', () {
      final brandNew = _identity(roles: const [], workspaces: const []);
      expect(_settle('/hub', brandNew), _profile);
    });
  });

  group('completed universal profile does not repeatedly redirect', () {
    test('hub, selection and workspace routes are not sent back to the profile', () {
      final done = _identity(profileComplete: true);
      expect(_redirect(ExperienceRoutes.hub, done), isNull);
      expect(_redirect(ExperienceRoutes.joinWorkspace, done), isNull);
    });

    test('visiting /onboarding/profile again leaves it (selection when nothing active)', () {
      final done = _identity(profileComplete: true);
      expect(_settle(_profile, done), ExperienceRoutes.joinWorkspace);
    });

    test('visiting /onboarding/profile again leaves it (hub when a workspace is active)', () {
      final done = _identity(profileComplete: true, vendor: WorkspaceStatus.active);
      expect(_settle(_profile, done), ExperienceRoutes.hub);
    });

    test('post-login for a completed profile is the Hub', () {
      expect(WorkspaceLifecycle.postLoginDestination(_identity(profileComplete: true)), ExperienceRoutes.hub);
    });

    test('auth/walkthrough landings never send a completed profile to the universal profile', () {
      // `/auth` and `/walkthrough` are public paths (the auth screen itself navigates with
      // postLoginDestination); the point here is that they never bounce into /onboarding/profile.
      final done = _identity(profileComplete: true);
      expect(_settle('/auth', done), isNot(_profile));
      expect(_settle('/walkthrough', done), isNot(_profile));
      expect(WorkspaceLifecycle.postLoginDestination(done), ExperienceRoutes.hub);
    });
  });

  group('returning users are not blocked', () {
    test('active workspace + incomplete flag: hub and workspace routes untouched', () {
      final returning = _identity(vendor: WorkspaceStatus.active);
      expect(_redirect(ExperienceRoutes.hub, returning), isNull);
      expect(_redirect('/vendor', returning), isNull);
      expect(_settle('/auth', returning), isNot(_profile));
      expect(WorkspaceLifecycle.postLoginDestination(returning), ExperienceRoutes.hub);
    });

    test('active workspace + incomplete flag: /onboarding/profile bounces to the Hub', () {
      final returning = _identity(attendee: WorkspaceStatus.active);
      expect(_settle(_profile, returning), ExperienceRoutes.hub);
    });

    test('identity unavailable: no profile redirect is issued', () {
      expect(_redirect(ExperienceRoutes.hub, null), isNull);
      expect(_redirect('/attendee', null), isNull);
    });

    test('signed-out users are sent to auth, never the profile', () {
      expect(_redirect(_profile, null, session: null), ExperienceRoutes.auth);
      expect(_redirect(ExperienceRoutes.hub, null, session: null), ExperienceRoutes.auth);
    });
  });

  group('workspace onboarding resumes after the universal profile is complete', () {
    test('incomplete Organizer resumes its own onboarding', () {
      final identity = _identity(profileComplete: true);
      expect(_redirect('/organizer', identity), '/organizer/onboarding');
      expect(_redirect('/organizer/onboarding', identity), isNull);
    });

    test('incomplete Vendor resumes its own onboarding', () {
      final identity = _identity(profileComplete: true);
      expect(_redirect('/vendor', identity), '/vendor/onboarding');
    });

    test('not-activated workspace goes through activation', () {
      final identity = _identity(profileComplete: true, organizer: WorkspaceStatus.notActivated);
      expect(_redirect('/organizer', identity), '/activate/organizer');
    });

    test('fully onboarded user enters the Hub and workspaces normally', () {
      final all = _identity(
        profileComplete: true,
        attendee: WorkspaceStatus.active,
        organizer: WorkspaceStatus.active,
        vendor: WorkspaceStatus.active,
      );
      expect(_redirect(ExperienceRoutes.hub, all), isNull);
      expect(_redirect('/attendee', all), isNull);
      expect(_redirect('/vendor', all), isNull);
      expect(WorkspaceLifecycle.postLoginDestination(all), ExperienceRoutes.hub);
    });

    test('universal completion alone never marks the Organizer or Vendor active', () {
      final identity = _identity(profileComplete: true);
      expect(identity.canAccess(ExperienceWorkspace.organizer), isFalse);
      expect(identity.canAccess(ExperienceWorkspace.vendor), isFalse);
      expect(identity.canAccess(ExperienceWorkspace.attendee), isFalse);
    });
  });

  group('one canonical user across all three workspaces (no re-login to switch)', () {
    test('one identity/userId backs every workspace state', () {
      final identity = _identity(
        profileComplete: true,
        attendee: WorkspaceStatus.active,
        organizer: WorkspaceStatus.inProgress,
        vendor: WorkspaceStatus.notActivated,
      );
      expect(identity.userId, 'u-1');
      expect(identity.workspaces.map((w) => w.workspace).toSet(), ExperienceWorkspace.values.toSet());
    });

    test('switching workspace routes with the same session needs no auth redirect', () {
      final all = _identity(
        profileComplete: true,
        attendee: WorkspaceStatus.active,
        organizer: WorkspaceStatus.active,
        vendor: WorkspaceStatus.active,
      );
      for (final loc in ['/attendee', '/organizer', '/vendor', ExperienceRoutes.hub]) {
        final next = _redirect(loc, all);
        expect(next, isNull, reason: '$loc must not require re-authentication');
        expect(next, isNot(ExperienceRoutes.auth));
      }
    });
  });
}
