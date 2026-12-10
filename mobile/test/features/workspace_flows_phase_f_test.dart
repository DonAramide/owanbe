import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:owambe/auth/auth_notifier.dart';
import 'package:owambe/auth/auth_session.dart';
import 'package:owambe/auth/user_role.dart';
import 'package:owambe/core/api/identity_api.dart';
import 'package:owambe/core/api/persistence_providers.dart';
import 'package:owambe/core/bootstrap/shared_preferences_provider.dart';
import 'package:owambe/eos/eos.dart';
import 'package:owambe/features/activation/screens/workspace_activation_screen.dart';
import 'package:owambe/features/identity/screens/organizer_onboarding_screen.dart';
import 'package:owambe/identity/identity_provider.dart';
import 'package:owambe/identity/user_identity.dart';
import 'package:owambe/identity/workspace_models.dart';
import 'package:owambe/router/experience_routes.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// UO-08 Phase F - Flutter-side coverage for the workspace flows whose server contract changed:
///   * workspace activation (grants the role through the authorized path)
///   * organizer onboarding (PUT /me/organizer-profile is now role gated: 403 ORGANIZER_WORKSPACE_REQUIRED)
/// Verified here: HTTP 401 / 403 / 5xx handling, double submission, retry after failure and navigation
/// after success. The HTTP layer is replaced by a fake IdentityApi (no network).

class _FakeIdentityNotifier extends UserIdentityNotifier {
  static int refreshCalls = 0;

  @override
  Future<OwanbeUserIdentity?> build() async => const OwanbeUserIdentity(
        userId: 'u-1',
        email: 'phase-f@example.test',
        displayName: 'Phase F',
        roles: ['client'],
        onboardingComplete: true,
        workspaces: [],
      );

  @override
  Future<OwanbeUserIdentity?> refresh() async {
    refreshCalls++;
    return state.valueOrNull;
  }
}

class _FakeAuth extends AuthNotifier {
  @override
  AuthSession? build() => const AuthSession(
        userId: 'u-1',
        displayName: 'Phase F',
        role: UserRole.organizer,
        email: 'phase-f@example.test',
        roles: ['client'],
      );
}

class _FakeApi extends IdentityApi {
  Object? activateFailure;
  Object? organizerFailure; // thrown by upsertOrganizerProfile (optionally only for a given step)
  String? organizerFailureStep;
  Completer<void>? gate;
  final activated = <String>[];
  final organizerSteps = <String?>[];
  final completed = <String?>[];

  @override
  Future<Map<String, dynamic>> activateWorkspace({required String workspace, Map<String, dynamic>? draft}) async {
    activated.add(workspace);
    if (gate != null) await gate!.future;
    final f = activateFailure;
    if (f != null) throw f;
    return {'workspace': workspace, 'status': 'in_progress'};
  }

  @override
  Future<void> setActiveWorkspace(String workspace) async {}

  @override
  Future<OrganizerProfileView> upsertOrganizerProfile(
    AuthSession session, {
    String? displayName,
    String? organizationName,
    String? phoneE164,
    String? onboardingStep,
    bool markEmailVerified = false,
    bool markPhoneVerified = false,
  }) async {
    organizerSteps.add(onboardingStep);
    if (gate != null && onboardingStep == 'complete') await gate!.future;
    final f = organizerFailure;
    if (f != null && (organizerFailureStep == null || organizerFailureStep == onboardingStep)) throw f;
    return OrganizerProfileView(
      userId: 'u-1',
      organizerId: 'org-1',
      displayName: displayName ?? '',
      organizationName: organizationName ?? '',
      phoneE164: phoneE164,
      onboardingStep: onboardingStep ?? 'profile',
    );
  }

  @override
  Future<void> completeOnboarding({String? displayName, String? phoneE164, String? workspace}) async {
    completed.add(workspace);
  }
}

late _FakeApi _api;

Future<GoRouter> _pump(WidgetTester tester, {required String initial}) async {
  tester.view.physicalSize = const Size(900, 5000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  SharedPreferences.setMockInitialValues({});
  final prefs = await SharedPreferences.getInstance();
  final router = GoRouter(
    initialLocation: initial,
    routes: [
      GoRoute(
        path: ExperienceRoutes.activateFor(ExperienceWorkspace.organizer),
        builder: (_, _) => const WorkspaceActivationScreen(workspace: ExperienceWorkspace.organizer),
      ),
      GoRoute(
        path: ExperienceRoutes.activateFor(ExperienceWorkspace.vendor),
        builder: (_, _) => const WorkspaceActivationScreen(workspace: ExperienceWorkspace.vendor),
      ),
      GoRoute(path: '/organizer/onboarding', builder: (_, _) => const OrganizerOnboardingScreen()),
      GoRoute(path: '/vendor/onboarding', builder: (_, _) => const Scaffold(body: Text('VENDOR ONBOARDING'))),
      GoRoute(path: '/organizer', builder: (_, _) => const Scaffold(body: Text('ORGANIZER HOME'))),
      GoRoute(path: '/hub', builder: (_, _) => const Scaffold(body: Text('HUB'))),
    ],
  );
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        userIdentityProvider.overrideWith(_FakeIdentityNotifier.new),
        authSessionProvider.overrideWith(_FakeAuth.new),
        identityApiProvider.overrideWithValue(_api),
      ],
      child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 100));
  return router;
}

String _location(GoRouter r) => r.routerDelegate.currentConfiguration.last.matchedLocation;
Finder _activateButton(String title) => find.widgetWithText(FilledButton, 'Continue to $title setup');

void main() {
  setUp(() {
    _api = _FakeApi();
    _FakeIdentityNotifier.refreshCalls = 0;
    dotenv.testLoad(fileInput: 'OWANBE_API_BASE=http://localhost:8080/v1');
  });

  group('workspace activation', () {
    for (final ws in [ExperienceWorkspace.organizer, ExperienceWorkspace.vendor]) {
      testWidgets('${ws.apiCode}: success activates once, refreshes identity and navigates to onboarding', (tester) async {
        final router = await _pump(tester, initial: ExperienceRoutes.activateFor(ws));
        await tester.ensureVisible(_activateButton(ws.title));
        await tester.tap(_activateButton(ws.title));
        await tester.pumpAndSettle();
        expect(_api.activated, [ws.apiCode]);
        expect(_FakeIdentityNotifier.refreshCalls, 1);
        expect(_location(router), ExperienceRoutes.onboardingFor(ws));
      });
    }

    final failures = <String, IdentityApiException>{
      '401 unauthenticated': IdentityApiException(code: 'UNAUTHORIZED', message: 'Missing or invalid token'),
      '403 forbidden': IdentityApiException(code: 'FORBIDDEN', message: 'You do not have access'),
      '500 internal': IdentityApiException(code: 'INTERNAL', message: 'Internal server error'),
      '502 gateway': IdentityApiException(code: 'HTTP_502', message: 'Bad gateway'),
    };
    failures.forEach((label, failure) {
      testWidgets('$label: error shown, no navigation, no identity refresh, retry succeeds', (tester) async {
        _api.activateFailure = failure;
        final router = await _pump(tester, initial: ExperienceRoutes.activateFor(ExperienceWorkspace.organizer));
        await tester.ensureVisible(_activateButton('Organizer'));
        await tester.tap(_activateButton('Organizer'));
        await tester.pumpAndSettle();

        expect(find.text(failure.toString()), findsOneWidget);
        expect(_location(router), ExperienceRoutes.activateFor(ExperienceWorkspace.organizer));
        expect(_FakeIdentityNotifier.refreshCalls, 0);
        expect(tester.widget<FilledButton>(_activateButton('Organizer')).onPressed, isNotNull, reason: 'button re-enabled for retry');

        _api.activateFailure = null;
        await tester.tap(_activateButton('Organizer'));
        await tester.pumpAndSettle();
        expect(_api.activated, ['organizer', 'organizer']);
        expect(_location(router), ExperienceRoutes.onboardingFor(ExperienceWorkspace.organizer));
      });
    });

    testWidgets('double tap while in flight submits once', (tester) async {
      _api.gate = Completer<void>();
      await _pump(tester, initial: ExperienceRoutes.activateFor(ExperienceWorkspace.vendor));
      await tester.ensureVisible(_activateButton('Vendor'));
      await tester.tap(_activateButton('Vendor'));
      await tester.pump();
      await tester.tap(find.byType(FilledButton), warnIfMissed: false);
      await tester.pump();
      expect(_api.activated, ['vendor']);
      _api.gate!.complete();
      await tester.pumpAndSettle();
      expect(_api.activated, ['vendor']);
    });
  });

  group('organizer onboarding', () {
    Future<void> advanceToFinalStep(WidgetTester tester) async {
      await tester.ensureVisible(find.text('I verified my email'));
      await tester.tap(find.text('I verified my email'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, '+2348012345678');
      await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'Phase F Events');
      await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField).first, 'Phase F Events Ltd');
      await tester.pumpAndSettle();
    }

    final finalButton = find.widgetWithText(FilledButton, 'Go to dashboard');

    testWidgets('happy path: saves each step, completes the organizer workspace, refreshes and lands on the organizer home', (tester) async {
      final router = await _pump(tester, initial: '/organizer/onboarding');
      await advanceToFinalStep(tester);
      await tester.ensureVisible(finalButton);
      await tester.tap(finalButton);
      await tester.pumpAndSettle();
      expect(_api.organizerSteps, ['phone', 'profile', 'organization', 'complete']);
      expect(_api.completed, ['organizer']);
      expect(_FakeIdentityNotifier.refreshCalls, 1);
      expect(_location(router), '/organizer');
    });

    testWidgets('403 ORGANIZER_WORKSPACE_REQUIRED on the final save: message shown, workspace NOT completed, no navigation, retry works', (tester) async {
      final router = await _pump(tester, initial: '/organizer/onboarding');
      await advanceToFinalStep(tester);
      _api.organizerFailure = IdentityApiException(
        code: 'ORGANIZER_WORKSPACE_REQUIRED',
        message: 'Activate the Organizer workspace before saving an organizer profile',
      );
      _api.organizerFailureStep = 'complete';
      await tester.ensureVisible(finalButton);
      await tester.tap(finalButton);
      await tester.pumpAndSettle();

      expect(find.textContaining('Activate the Organizer workspace'), findsOneWidget);
      expect(_api.completed, isEmpty, reason: 'a rejected save must never complete the workspace');
      expect(_FakeIdentityNotifier.refreshCalls, 0);
      expect(_location(router), '/organizer/onboarding');
      expect(tester.widget<FilledButton>(finalButton).onPressed, isNotNull);

      _api.organizerFailure = null;
      await tester.tap(finalButton);
      await tester.pumpAndSettle();
      expect(_api.completed, ['organizer']);
      expect(_location(router), '/organizer');
    });

    testWidgets('500 on the first step: generic server error shown, stays on step 1, retryable', (tester) async {
      await _pump(tester, initial: '/organizer/onboarding');
      _api.organizerFailure = IdentityApiException(code: 'INTERNAL', message: 'Internal server error');
      await tester.ensureVisible(find.text('I verified my email'));
      await tester.tap(find.text('I verified my email'));
      await tester.pumpAndSettle();
      expect(find.text('Internal Server Error'), findsOneWidget);
      expect(find.text('Confirm the verification email we sent when you signed up, then continue.'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'I verified my email')).onPressed, isNotNull);
      _api.organizerFailure = null;
      await tester.tap(find.text('I verified my email'));
      await tester.pumpAndSettle();
      expect(find.byType(TextField), findsWidgets, reason: 'advanced to the phone step after the retry');
    });

    testWidgets('401 on a step: message shown, nothing completed, retryable', (tester) async {
      await _pump(tester, initial: '/organizer/onboarding');
      _api.organizerFailure = IdentityApiException(code: 'UNAUTHORIZED', message: 'Missing or invalid token');
      await tester.ensureVisible(find.text('I verified my email'));
      await tester.tap(find.text('I verified my email'));
      await tester.pumpAndSettle();
      expect(find.text('Missing or invalid token'), findsOneWidget);
      expect(_api.completed, isEmpty);
    });

    testWidgets('double tap on the final button while in flight completes once', (tester) async {
      final router = await _pump(tester, initial: '/organizer/onboarding');
      await advanceToFinalStep(tester);
      _api.gate = Completer<void>();
      await tester.ensureVisible(finalButton);
      await tester.tap(finalButton);
      await tester.pump();
      await tester.tap(find.byType(FilledButton), warnIfMissed: false);
      await tester.pump();
      expect(_api.organizerSteps.where((s) => s == 'complete'), hasLength(1));
      _api.gate!.complete();
      await tester.pumpAndSettle();
      expect(_api.completed, ['organizer']);
      expect(_location(router), '/organizer');
    });
  });
}
