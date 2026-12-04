import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:owambe/core/api/identity_api.dart';
import 'package:owambe/core/api/persistence_providers.dart';
import 'package:owambe/eos/eos.dart';
import 'package:owambe/identity/identity_provider.dart';
import 'package:owambe/identity/user_identity.dart';
import 'package:owambe/identity/workspace_models.dart';
import 'package:owambe/portals/attendee/screens/attendee_onboarding_screen.dart';

/// UO-08 Phase E (FH4) — Attendee onboarding must fail safely when the API is unreachable or
/// rejects the profile save (e.g. the client role is missing, server-side 403), and must be
/// retryable. A failed save must NEVER mark the workspace complete.

class _FakeIdentityNotifier extends UserIdentityNotifier {
  @override
  Future<OwanbeUserIdentity?> build() async => const OwanbeUserIdentity(
        userId: 'u-1',
        email: 'invify3@gmail.com',
        displayName: 'Invify3',
        roles: ['client'],
        onboardingComplete: true,
        workspaces: [
          WorkspaceState(workspace: ExperienceWorkspace.attendee, status: WorkspaceStatus.inProgress),
        ],
      );

  @override
  Future<OwanbeUserIdentity?> refresh() async => state.valueOrNull;
}

class _FakeIdentityApi extends IdentityApi {
  Object? saveFailure;
  Completer<void>? gate;
  int saveCalls = 0;
  final completeCalls = <String?>[];

  @override
  Future<Map<String, dynamic>> updateAttendeeProfileRaw(Map<String, dynamic> body) async {
    saveCalls++;
    if (gate != null) await gate!.future;
    final failure = saveFailure;
    if (failure != null) throw failure;
    return {'userId': 'u-1', 'onboardingStep': 'in_progress'};
  }

  @override
  Future<void> completeOnboarding({String? displayName, String? phoneE164, String? workspace}) async {
    completeCalls.add(workspace);
  }
}

late _FakeIdentityApi _api;

Future<GoRouter> _pump(WidgetTester tester) async {
  tester.view.physicalSize = const Size(900, 5000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final router = GoRouter(
    initialLocation: '/attendee/onboarding',
    routes: [
      GoRoute(path: '/attendee/onboarding', builder: (_, _) => const AttendeeOnboardingScreen()),
      GoRoute(path: '/hub', builder: (_, _) => const Scaffold(body: Text('HUB'))),
      GoRoute(path: '/attendee/home', builder: (_, _) => const Scaffold(body: Text('ATTENDEE HOME'))),
      GoRoute(path: '/attendee', builder: (_, _) => const Scaffold(body: Text('ATTENDEE HOME'))),
    ],
  );
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        userIdentityProvider.overrideWith(_FakeIdentityNotifier.new),
        identityApiProvider.overrideWithValue(_api),
      ],
      child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 100));
  return router;
}

Finder _continue() => find.widgetWithText(FilledButton, 'Continue to Attendee Portal');
String _location(GoRouter r) => r.routerDelegate.currentConfiguration.last.matchedLocation;

void main() {
  setUp(() {
    _api = _FakeIdentityApi();
    dotenv.testLoad(fileInput: 'OWANBE_API_BASE=http://localhost:8080/v1');
  });

  testWidgets('API unreachable: shows an actionable error, completes nothing, stays on the screen, and is retryable',
      (tester) async {
    _api.saveFailure = const SocketException('Failed host lookup');
    final router = await _pump(tester);

    await tester.ensureVisible(_continue());
    await tester.tap(_continue());
    await tester.pumpAndSettle();
    expect(find.textContaining('Cannot reach Owambe API'), findsOneWidget);
    expect(find.textContaining('not saved'), findsOneWidget);
    expect(_api.saveCalls, 1);
    expect(_api.completeCalls, isEmpty, reason: 'a failed save must never complete the workspace');
    expect(_location(router), '/attendee/onboarding');

    // The button is enabled again (no stuck spinner) and a retry reaches the API once it is back.
    final button = tester.widget<FilledButton>(_continue());
    expect(button.onPressed, isNotNull);
    _api.saveFailure = null;
    await tester.tap(_continue());
    await tester.pumpAndSettle();
    expect(_api.saveCalls, 2);
    expect(_api.completeCalls, ['client']);
  });

  testWidgets('Server rejects the save (client role missing, 403): message shown, nothing completed', (tester) async {
    _api.saveFailure = IdentityApiException(
      code: 'ATTENDEE_WORKSPACE_REQUIRED',
      message: 'Activate the Attendee workspace before saving an attendee profile',
    );
    final router = await _pump(tester);

    await tester.ensureVisible(_continue());
    await tester.tap(_continue());
    await tester.pumpAndSettle();

    expect(find.textContaining('Activate the Attendee workspace'), findsOneWidget);
    expect(_api.completeCalls, isEmpty);
    expect(_location(router), '/attendee/onboarding');
    expect(tester.widget<FilledButton>(_continue()).onPressed, isNotNull);
  });

  testWidgets('Double tap while the request is in flight does not double-submit', (tester) async {
    _api.gate = Completer<void>();
    await _pump(tester);
    await tester.ensureVisible(_continue());
    await tester.tap(_continue());
    await tester.pump();
    // While in flight the button shows a spinner and is disabled, so a second tap cannot submit.
    expect(_continue(), findsNothing);
    await tester.tap(find.byType(FilledButton), warnIfMissed: false);
    await tester.pump();
    expect(_api.saveCalls, 1);
    _api.gate!.complete();
    await tester.pumpAndSettle();
    expect(_api.saveCalls, 1);
    expect(_api.completeCalls, ['client']);
  });
}
