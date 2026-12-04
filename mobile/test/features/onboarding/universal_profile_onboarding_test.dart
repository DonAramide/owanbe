import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:owambe/core/api/identity_api.dart';
import 'package:owambe/core/api/persistence_providers.dart';
import 'package:owambe/eos/eos.dart';
import 'package:owambe/features/home/widgets/hub_global_profile_edit_sheet.dart';
import 'package:owambe/features/onboarding/screens/universal_profile_onboarding_screen.dart';
import 'package:owambe/identity/identity_provider.dart';
import 'package:owambe/identity/user_identity.dart';
import 'package:owambe/identity/workspace_models.dart';
import 'package:owambe/router/experience_routes.dart';

/// UO-03 / UO-07 — first-time Universal Owanbe Profile screen (`/onboarding/profile`).

/// In-memory stand-in for the server: the API fake mutates it, the notifier fake re-reads it.
class _FakeServer {
  String? firstName;
  String? lastName;
  String displayName = 'Invify3';
  String? phone;
  bool complete = false;

  /// When true the server "saves" but never reports completion (to prove we don't fabricate it).
  bool neverReportsComplete = false;

  OwanbeUserIdentity toIdentity() => OwanbeUserIdentity(
        userId: 'u-1',
        email: 'invify3@gmail.com',
        displayName: displayName,
        firstNameField: firstName,
        lastNameField: lastName,
        phoneE164: phone,
        roles: const ['client', 'organizer', 'vendor'],
        onboardingComplete: complete,
        workspaces: const [
          WorkspaceState(workspace: ExperienceWorkspace.attendee, status: WorkspaceStatus.inProgress),
          WorkspaceState(workspace: ExperienceWorkspace.organizer, status: WorkspaceStatus.inProgress),
          WorkspaceState(workspace: ExperienceWorkspace.vendor, status: WorkspaceStatus.inProgress),
        ],
      );
}

class _FakeIdentityNotifier extends UserIdentityNotifier {
  _FakeIdentityNotifier(this.server);
  final _FakeServer server;

  @override
  Future<OwanbeUserIdentity?> build() async => server.toIdentity();

  @override
  Future<OwanbeUserIdentity?> refresh() async {
    final identity = server.toIdentity();
    state = AsyncData(identity);
    return identity;
  }
}

class _FakeIdentityApi extends IdentityApi {
  _FakeIdentityApi(this.server);
  final _FakeServer server;
  final calls = <Map<String, Object?>>[];
  Completer<void>? gate;
  Object? failWith;

  @override
  Future<AuthMeResult> updateGlobalProfile({
    String? firstName,
    String? lastName,
    String? displayName,
    String? bio,
    String? occupation,
    String? company,
    List<String>? interests,
    Map<String, String>? socialLinks,
    String? avatarUrl,
    bool clearAvatar = false,
    bool updateAvatar = false,
    String? phoneE164,
    bool completeOnboarding = false,
  }) async {
    calls.add({
      'firstName': firstName,
      'lastName': lastName,
      'displayName': displayName,
      'phoneE164': phoneE164,
      'completeOnboarding': completeOnboarding,
      'bio': bio,
      'occupation': occupation,
      'company': company,
      'interests': interests,
    });
    if (gate != null) await gate!.future;
    final error = failWith;
    if (error != null) throw error;
    server
      ..firstName = firstName
      ..lastName = lastName
      ..displayName = displayName ?? server.displayName
      ..phone = (phoneE164 == null || phoneE164.isEmpty) ? null : phoneE164;
    if (completeOnboarding && !server.neverReportsComplete) server.complete = true;
    return AuthMeResult(userId: 'u-1', email: 'invify3@gmail.com', roles: const ['client']);
  }
}

late _FakeServer _server;
late _FakeIdentityApi _api;

Future<GoRouter> _pumpScreen(WidgetTester tester) async {
  tester.view.physicalSize = const Size(900, 5000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  final router = GoRouter(
    initialLocation: ExperienceRoutes.universalProfileOnboarding,
    routes: [
      GoRoute(
        path: ExperienceRoutes.universalProfileOnboarding,
        builder: (_, _) => const UniversalProfileOnboardingScreen(),
      ),
      GoRoute(path: ExperienceRoutes.hub, builder: (_, _) => const Scaffold(body: Text('HUB')), routes: [
        GoRoute(path: 'join', builder: (_, _) => const Scaffold(body: Text('JOIN OWANBE AS'))),
      ]),
    ],
  );
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        userIdentityProvider.overrideWith(() => _FakeIdentityNotifier(_server)),
        identityApiProvider.overrideWithValue(_api),
      ],
      child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
    ),
  );
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 100));
  return router;
}

Finder _field(String label) => find.widgetWithText(TextFormField, label);

Future<void> _fillValid(WidgetTester tester) async {
  await tester.enterText(_field('First name'), 'Ada');
  await tester.enterText(_field('Last name'), 'Obi');
  await tester.enterText(_field('Display name'), 'Ada Obi');
  await tester.enterText(_field('Phone (optional)'), '0801 234 5678');
  await tester.pump();
}

Future<void> _tapContinue(WidgetTester tester) async {
  await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
  await tester.pump();
}

String _location(GoRouter r) => r.routerDelegate.currentConfiguration.last.matchedLocation;

void main() {
  setUp(() {
    _server = _FakeServer();
    _api = _FakeIdentityApi(_server);
  });

  testWidgets('shows the shared profile fields prefilled from the canonical profile', (tester) async {
    _server
      ..firstName = 'Ada'
      ..lastName = 'Obi'
      ..phone = '+2348012345678';
    await _pumpScreen(tester);

    expect(find.text('Create your Owanbe profile'), findsOneWidget);
    expect(find.text('Continue'), findsOneWidget);
    // Prefilled values
    String value(String label) => tester
        .widget<EditableText>(find.descendant(of: _field(label).first, matching: find.byType(EditableText)))
        .controller
        .text;
    expect(value('First name'), 'Ada');
    expect(value('Last name'), 'Obi');
    expect(value('Phone (optional)'), '+2348012345678');
    expect(value('Display name'), 'Invify3');
    // Supported canonical fields are all present.
    for (final label in ['First name', 'Last name', 'Display name', 'Phone (optional)', 'Occupation', 'Company']) {
      expect(_field(label), findsOneWidget, reason: label);
    }
    expect(find.text('Interests'), findsOneWidget);
    // Workspace-only / unsupported data is NOT collected here.
    expect(find.textContaining('Date of birth'), findsNothing);
    expect(find.textContaining('Business name'), findsNothing);
    expect(find.textContaining('Business phone'), findsNothing);
  });

  testWidgets('required fields are validated and nothing is sent when invalid', (tester) async {
    final router = await _pumpScreen(tester);

    await tester.enterText(_field('Display name'), '');
    await _tapContinue(tester);
    await tester.pump();

    expect(find.text('First name is required'), findsOneWidget);
    expect(find.text('Last name is required'), findsOneWidget);
    expect(find.text('Display name is required'), findsOneWidget);
    expect(_api.calls, isEmpty);
    expect(_location(router), ExperienceRoutes.universalProfileOnboarding);
  });

  testWidgets('invalid phone is rejected client-side before any request', (tester) async {
    await _pumpScreen(tester);
    await _fillValid(tester);
    await tester.enterText(_field('Phone (optional)'), 'not-a-phone');
    await _tapContinue(tester);
    await tester.pump();

    expect(find.textContaining('valid phone number'), findsOneWidget);
    expect(_api.calls, isEmpty);
  });

  testWidgets('successful submit saves via the global profile API with completeOnboarding and moves on', (tester) async {
    final router = await _pumpScreen(tester);
    await _fillValid(tester);
    await _tapContinue(tester);
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump(const Duration(milliseconds: 700));

    expect(_api.calls, hasLength(1));
    final call = _api.calls.single;
    expect(call['firstName'], 'Ada');
    expect(call['lastName'], 'Obi');
    expect(call['displayName'], 'Ada Obi');
    expect(call['phoneE164'], '0801 234 5678'); // server normalizes to E.164
    expect(call['completeOnboarding'], isTrue);
    expect(_server.complete, isTrue);

    // Universal completion routes to workspace selection (no workspace is active yet) and
    // activates nothing.
    expect(_location(router), ExperienceRoutes.joinWorkspace);
    expect(find.text('JOIN OWANBE AS'), findsOneWidget);
    expect(
      _server.toIdentity().workspaces.every((w) => w.status == WorkspaceStatus.inProgress),
      isTrue,
    );
  });

  testWidgets('API failure shows the real error, does not complete, and allows retry', (tester) async {
    final router = await _pumpScreen(tester);
    _api.failWith = IdentityApiException(code: 'INVALID_PHONE', message: 'Enter a valid phone number in international format');
    await _fillValid(tester);
    await _tapContinue(tester);
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.text('Enter a valid phone number in international format'), findsOneWidget);
    expect(_server.complete, isFalse);
    expect(_location(router), ExperienceRoutes.universalProfileOnboarding);

    // Retry works once the problem is fixed.
    _api.failWith = null;
    await _tapContinue(tester);
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump(const Duration(milliseconds: 700));
    expect(_server.complete, isTrue);
    expect(_api.calls, hasLength(2));
    expect(_location(router), ExperienceRoutes.joinWorkspace);
  });

  testWidgets('network failure surfaces a connectivity message and does not complete', (tester) async {
    final router = await _pumpScreen(tester);
    _api.failWith = IdentityApiException(code: 'HTTP_CONNECTION', message: 'connection refused');
    await _fillValid(tester);
    await _tapContinue(tester);
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.textContaining('Could not reach Owanbe'), findsOneWidget);
    expect(_server.complete, isFalse);
    expect(_location(router), ExperienceRoutes.universalProfileOnboarding);
  });

  testWidgets('does not fabricate completion when the server does not confirm it', (tester) async {
    final router = await _pumpScreen(tester);
    _server.neverReportsComplete = true;
    await _fillValid(tester);
    await _tapContinue(tester);
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.textContaining('could not confirm your profile is complete'), findsOneWidget);
    expect(_location(router), ExperienceRoutes.universalProfileOnboarding);
    expect(find.text('JOIN OWANBE AS'), findsNothing);
  });

  testWidgets('duplicate taps while saving submit only once', (tester) async {
    await _pumpScreen(tester);
    _api.gate = Completer<void>();
    await _fillValid(tester);

    await tester.tap(find.widgetWithText(FilledButton, 'Continue'));
    await tester.pump();
    // While saving the button shows a spinner and is disabled.
    expect(find.byType(CircularProgressIndicator), findsWidgets);
    final button = tester.widget<FilledButton>(find.byType(FilledButton).first);
    expect(button.onPressed, isNull);

    _api.gate!.complete();
    await tester.pump(const Duration(milliseconds: 200));
    await tester.pump(const Duration(milliseconds: 700));
    expect(_api.calls, hasLength(1));
  });

  testWidgets('Hub edit sheet (non-onboarding) never sends completeOnboarding', (tester) async {
    tester.view.physicalSize = const Size(900, 5000);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    _server.firstName = 'Ada';
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          userIdentityProvider.overrideWith(() => _FakeIdentityNotifier(_server)),
          identityApiProvider.overrideWithValue(_api),
        ],
        child: MaterialApp(theme: EosTheme.dark(), home: const Scaffold(body: HubGlobalProfileEditSheet())),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    await tester.enterText(_field('Last name'), 'Obi');
    await tester.pump();
    await tester.tap(find.widgetWithText(FilledButton, 'Save profile'));
    await tester.pump(const Duration(milliseconds: 200));

    expect(_api.calls, hasLength(1));
    expect(_api.calls.single['completeOnboarding'], isFalse);
    expect(_server.complete, isFalse);
  });

  testWidgets('error messages: unknown failures never leak internals', (tester) async {
    expect(universalProfileErrorMessage(StateError('boom')), 'Could not save your profile. Please try again.');
    expect(
      universalProfileErrorMessage(IdentityApiException(code: 'PROFILE_INCOMPLETE', message: 'x')),
      'First name, last name and display name are required.',
    );
  });
}
