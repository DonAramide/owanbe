import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:owambe/core/bootstrap/shared_preferences_provider.dart';
import 'package:owambe/features/home/screens/join_owanbe_as_screen.dart';
import 'package:owambe/identity/identity_provider.dart';
import 'package:owambe/identity/user_identity.dart';
import 'package:owambe/identity/workspace_models.dart';
import 'package:owambe/router/experience_routes.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// UO-05 / UO-07 — "Join Owanbe As" is a real GoRouter child of the Hub.
class _FakeIdentityNotifier extends UserIdentityNotifier {
  _FakeIdentityNotifier(this._identity);
  final OwanbeUserIdentity _identity;

  @override
  Future<OwanbeUserIdentity?> build() async => _identity;
}

OwanbeUserIdentity _identity({
  WorkspaceStatus attendee = WorkspaceStatus.notActivated,
  WorkspaceStatus organizer = WorkspaceStatus.notActivated,
  WorkspaceStatus vendor = WorkspaceStatus.notActivated,
}) =>
    OwanbeUserIdentity(
      userId: 'u-1',
      email: 'invify3@gmail.com',
      displayName: 'Invify3',
      roles: const ['client', 'organizer', 'vendor'],
      onboardingComplete: true,
      workspaces: [
        WorkspaceState(workspace: ExperienceWorkspace.attendee, status: attendee),
        WorkspaceState(workspace: ExperienceWorkspace.organizer, status: organizer),
        WorkspaceState(workspace: ExperienceWorkspace.vendor, status: vendor),
      ],
    );

class _HubStub extends StatelessWidget {
  const _HubStub();
  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(
          child: ElevatedButton(
            onPressed: () => JoinOwanbeAsScreen.open(context),
            child: const Text('Explore Owanbe'),
          ),
        ),
      );
}

GoRouter _router({String initial = ExperienceRoutes.hub}) => GoRouter(
      initialLocation: initial,
      routes: [
        GoRoute(
          path: ExperienceRoutes.hub,
          builder: (_, _) => const _HubStub(),
          routes: [
            GoRoute(
              path: 'join',
              pageBuilder: (context, state) => CustomTransitionPage<void>(
                key: state.pageKey,
                child: const JoinOwanbeAsScreen(),
                transitionsBuilder: JoinOwanbeAsScreen.transitionsBuilder,
              ),
            ),
          ],
        ),
        GoRoute(path: '/attendee', builder: (_, _) => const Scaffold(body: Text('ATTENDEE HOME'))),
        GoRoute(
          path: '/attendee/onboarding',
          builder: (_, _) => const Scaffold(body: Text('ATTENDEE ONBOARDING')),
        ),
        GoRoute(
          path: '/activate/organizer',
          builder: (_, _) => const Scaffold(body: Text('ACTIVATE ORGANIZER')),
        ),
      ],
    );

/// Location of the top-most route, including imperatively `push`ed matches.
String _location(GoRouter r) => r.routerDelegate.currentConfiguration.last.matchedLocation;

Future<GoRouter> _pump(
  WidgetTester tester,
  OwanbeUserIdentity identity, {
  String initial = ExperienceRoutes.hub,
}) async {
  SharedPreferences.setMockInitialValues({});
  final prefs = await SharedPreferences.getInstance();
  final router = _router(initial: initial);
  await tester.pumpWidget(
    ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        userIdentityProvider.overrideWith(() => _FakeIdentityNotifier(identity)),
      ],
      child: MaterialApp.router(routerConfig: router),
    ),
  );
  await tester.pump(const Duration(milliseconds: 600));
  return router;
}

Future<void> _settle(WidgetTester tester) async {
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 700));
}

void main() {
  testWidgets('Explore opens /hub/join through GoRouter and Back returns to the Hub', (tester) async {
    final router = await _pump(tester, _identity());

    await tester.tap(find.text('Explore Owanbe'));
    await _settle(tester);

    expect(_location(router), ExperienceRoutes.joinWorkspace);
    expect(find.text('Join Owanbe As'), findsOneWidget);
    expect(find.text('Attendee'), findsOneWidget);
    expect(find.text('Organizer'), findsOneWidget);
    expect(find.text('Vendor'), findsOneWidget);

    await tester.tap(find.byIcon(Icons.arrow_back_ios_new));
    await _settle(tester);

    expect(_location(router), ExperienceRoutes.hub);
    expect(find.text('Join Owanbe As'), findsNothing);
    expect(find.text('Explore Owanbe'), findsOneWidget);
  });

  testWidgets('deep link to /hub/join builds [Hub, Join] and Back lands on the Hub', (tester) async {
    final router = await _pump(tester, _identity(), initial: ExperienceRoutes.joinWorkspace);
    expect(find.text('Join Owanbe As'), findsOneWidget);
    expect(router.canPop(), isTrue);

    await tester.tap(find.byIcon(Icons.arrow_back_ios_new));
    await _settle(tester);
    expect(_location(router), ExperienceRoutes.hub);
  });

  testWidgets('entering an active workspace removes the selection page from the back stack', (tester) async {
    final router = await _pump(tester, _identity(attendee: WorkspaceStatus.active));

    await tester.tap(find.text('Explore Owanbe'));
    await _settle(tester);
    await tester.tap(find.text('Attendee'));
    await _settle(tester);

    expect(_location(router), '/attendee');
    expect(find.text('ATTENDEE HOME'), findsOneWidget);
    expect(find.text('Join Owanbe As'), findsNothing);
    // `go` replaced the stack: nothing (no lingering selection page) sits underneath.
    expect(router.canPop(), isFalse);
  });

  testWidgets('selecting an in-progress workspace pushes its onboarding and Back returns to selection', (tester) async {
    final router = await _pump(tester, _identity(attendee: WorkspaceStatus.inProgress));

    await tester.tap(find.text('Explore Owanbe'));
    await _settle(tester);
    await tester.tap(find.text('Attendee'));
    await _settle(tester);

    expect(_location(router), '/attendee/onboarding');
    expect(find.text('ATTENDEE ONBOARDING'), findsOneWidget);

    router.pop();
    await _settle(tester);
    expect(_location(router), ExperienceRoutes.joinWorkspace);
    expect(find.text('Join Owanbe As'), findsOneWidget);
  });

  testWidgets('selecting a not-activated workspace goes to activation and Back returns to selection', (tester) async {
    final router = await _pump(tester, _identity());

    await tester.tap(find.text('Explore Owanbe'));
    await _settle(tester);
    await tester.tap(find.text('Organizer'));
    await _settle(tester);

    expect(_location(router), '/activate/organizer');

    router.pop();
    await _settle(tester);
    expect(_location(router), ExperienceRoutes.joinWorkspace);
  });

  testWidgets('selection screen is not an imperative Navigator route (single declarative route)', (tester) async {
    final router = await _pump(tester, _identity());
    await tester.tap(find.text('Explore Owanbe'));
    await _settle(tester);

    // Exactly one page for the join route exists in the GoRouter configuration stack.
    final matches = router.routerDelegate.currentConfiguration.matches
        .map((m) => m.matchedLocation)
        .toList();
    expect(matches, [ExperienceRoutes.hub, ExperienceRoutes.joinWorkspace]);
  });
}
