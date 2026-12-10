import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:owambe/auth/auth_notifier.dart';
import 'package:owambe/auth/auth_session.dart';
import 'package:owambe/auth/user_role.dart';
import 'package:owambe/core/api/crm_sse_client.dart';
import 'package:owambe/core/api/event_config_api.dart';
import 'package:owambe/core/api/identity_api.dart';
import 'package:owambe/core/api/persistence_providers.dart';
import 'package:owambe/core/api/vendor_catalog_api.dart';
import 'package:owambe/core/api/vendor_offerings_api.dart';
import 'package:owambe/core/bootstrap/shared_preferences_provider.dart';
import 'package:owambe/eos/eos.dart';
import 'package:owambe/features/activation/screens/workspace_activation_screen.dart';
import 'package:owambe/features/home/screens/join_owanbe_as_screen.dart';
import 'package:owambe/features/identity/screens/organizer_onboarding_screen.dart';
import 'package:owambe/features/organizer/screens/organizer_profile_edit_sheet.dart';
import 'package:owambe/features/vendor/models/vendor_models.dart';
import 'package:owambe/features/vendor/providers/vendor_profile_providers.dart';
import 'package:owambe/features/vendor/providers/vendor_providers.dart';
import 'package:owambe/features/vendor/screens/vendor_onboarding_screen.dart';
import 'package:owambe/features/vendor/screens/vendor_profile_edit_sheet.dart';
import 'package:owambe/features/workspace/widgets/workspace_switcher.dart';
import 'package:owambe/identity/identity_provider.dart';
import 'package:owambe/identity/user_identity.dart';
import 'package:owambe/identity/workspace_models.dart';
import 'package:owambe/portals/attendee/screens/attendee_onboarding_screen.dart';
import 'package:owambe/portals/attendee/screens/attendee_profile_edit_screen.dart';
import 'package:owambe/profile/widgets/profile_edit_layout.dart';
import 'package:owambe/router/experience_routes.dart';
import 'package:shared_preferences/shared_preferences.dart';

// ============================================================================
// Shared Fakes & Stateful Wire Server for Phase G Integration Verification
// ============================================================================

Future<Map<String, String>> _testAuthHeaders({
  String? tenantId,
  bool json = true,
  bool refreshIfNeeded = false,
}) async =>
    <String, String>{
      'Accept': 'application/json',
      'Authorization': 'Bearer test-jwt-phase-g',
      'X-Tenant-Id': tenantId ?? '00000000-0000-4000-8000-000000000001',
      if (json) 'Content-Type': 'application/json',
    };

http.Response _utf8Json(Object body, [int status = 200]) => http.Response.bytes(
      utf8.encode(jsonEncode(body)),
      status,
      headers: const {'content-type': 'application/json; charset=utf-8'},
    );

class _FakeEventConfigApi extends EventConfigApi {
  _FakeEventConfigApi() : super(http.Client());

  @override
  Future<List<VendorBusinessCapabilityConfig>> listPublicBusinessCapabilities() async => const [
        VendorBusinessCapabilityConfig(
          id: 'cap-svc',
          capabilityKey: 'SERVICE_PROVIDER',
          label: 'Service Provider',
        ),
        VendorBusinessCapabilityConfig(
          id: 'cap-rent',
          capabilityKey: 'RENTAL_PROVIDER',
          label: 'Rental Provider',
        ),
      ];

  @override
  Future<List<VendorCategoryConfig>> listPublicOfferingCategories({String? kind}) async {
    if (kind == 'service') {
      return const [
        VendorCategoryConfig(
          id: 'cat-catering',
          slug: 'catering',
          label: 'Catering',
          iconKey: 'restaurant',
          offeringKind: 'service',
        ),
      ];
    }
    if (kind == 'rental') {
      return const [
        VendorCategoryConfig(
          id: 'cat-sound',
          slug: 'sound-equipment',
          label: 'Sound Equipment',
          iconKey: 'speaker',
          offeringKind: 'rental',
        ),
      ];
    }
    return const [];
  }

  @override
  Future<List<VendorCategoryConfig>> listVendorCategories() async => const [
        VendorCategoryConfig(
          id: 'cat-catering',
          slug: 'catering',
          label: 'Catering',
          iconKey: 'restaurant',
          offeringKind: 'service',
        ),
      ];
}

class _FakeVendorOfferingsApi extends VendorOfferingsApi {
  _FakeVendorOfferingsApi() : super(http.Client());

  Object? putFailure;
  Set<String> storedCapabilities = {};
  List<String> storedCategoryIds = [];
  int putCapCalls = 0;
  int putCatCalls = 0;

  @override
  Future<void> putCapabilities(String vendorId, List<String> capabilityKeys) async {
    putCapCalls++;
    if (putFailure != null) throw putFailure!;
    storedCapabilities = {...capabilityKeys};
  }

  @override
  Future<void> putCategories(String vendorId, List<String> categoryIds) async {
    putCatCalls++;
    if (putFailure != null) throw putFailure!;
    storedCategoryIds = List<String>.from(categoryIds);
  }

  @override
  Future<Map<String, dynamic>> getConfig(String vendorId) async => {
        'capabilityKeys': storedCapabilities.toList(),
        'categories': [
          for (final id in storedCategoryIds)
            {
              'id': id,
              'offeringKind': id.contains('sound') ? 'rental' : 'service',
            },
        ],
      };
}

class _FakeVendorCatalogApi extends VendorCatalogApi {
  _FakeVendorCatalogApi() : super();

  final List<Map<String, dynamic>> createdPackages = [];

  @override
  Future<VendorCatalogItem> createPackage({
    required String name,
    required String description,
    required String category,
    required int priceMinor,
    String currency = 'NGN',
  }) async {
    createdPackages.add({
      'name': name,
      'description': description,
      'category': category,
      'priceMinor': priceMinor,
    });
    return mapVendorCatalogItem({
      'id': 'pkg-${createdPackages.length}',
      'vendorId': 'ven-1',
      'name': name,
      'description': description,
      'category': category,
      'priceMinor': priceMinor,
      'currency': currency,
      'active': true,
    });
  }
}

class _ConfigurableIdentityNotifier extends UserIdentityNotifier {
  static OwanbeUserIdentity currentIdentity = const OwanbeUserIdentity(
    userId: 'u-phase-g',
    email: 'ada@owanbe.test',
    displayName: 'Ada Personal',
    firstNameField: 'Ada',
    lastNameField: 'Personal',
    phoneE164: '+2348011112222',
    roles: ['client', 'organizer', 'vendor'],
    onboardingComplete: true,
    workspaces: [
      WorkspaceState(workspace: ExperienceWorkspace.attendee, status: WorkspaceStatus.active),
      WorkspaceState(workspace: ExperienceWorkspace.organizer, status: WorkspaceStatus.active),
      WorkspaceState(workspace: ExperienceWorkspace.vendor, status: WorkspaceStatus.inProgress),
    ],
  );
  static int refreshCount = 0;

  @override
  Future<OwanbeUserIdentity?> build() async => currentIdentity;

  @override
  Future<OwanbeUserIdentity?> refresh() async {
    refreshCount++;
    state = AsyncData(currentIdentity);
    return currentIdentity;
  }
}

class _ConfigurableAuthNotifier extends AuthNotifier {
  static AuthSession? currentSession = const AuthSession(
    userId: 'u-phase-g',
    displayName: 'Ada Personal',
    email: 'ada@owanbe.test',
    role: UserRole.vendor,
    roles: ['client', 'organizer', 'vendor'],
  );

  @override
  AuthSession? build() => currentSession;
}

class _RecordingRequest {
  const _RecordingRequest({
    required this.method,
    required this.path,
    required this.body,
  });

  final String method;
  final String path;
  final Map<String, dynamic>? body;
}

void _useLargeScreen(WidgetTester tester) {
  tester.view.physicalSize = const Size(1000, 5000);
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
}

String _location(GoRouter router) =>
    router.routerDelegate.currentConfiguration.last.matchedLocation;

void main() {
  setUp(() {
    dotenv.testLoad(fileInput: 'OWANBE_API_BASE=http://localhost:8080/v1\nCRM_REALTIME_SSE=false');
    _ConfigurableIdentityNotifier.refreshCount = 0;
    _ConfigurableIdentityNotifier.currentIdentity = const OwanbeUserIdentity(
      userId: 'u-phase-g',
      email: 'ada@owanbe.test',
      displayName: 'Ada Personal',
      firstNameField: 'Ada',
      lastNameField: 'Personal',
      phoneE164: '+2348011112222',
      roles: ['client', 'organizer', 'vendor'],
      onboardingComplete: true,
      workspaces: [
        WorkspaceState(workspace: ExperienceWorkspace.attendee, status: WorkspaceStatus.active),
        WorkspaceState(workspace: ExperienceWorkspace.organizer, status: WorkspaceStatus.active),
        WorkspaceState(workspace: ExperienceWorkspace.vendor, status: WorkspaceStatus.inProgress),
      ],
    );
    _ConfigurableAuthNotifier.currentSession = const AuthSession(
      userId: 'u-phase-g',
      displayName: 'Ada Personal',
      email: 'ada@owanbe.test',
      role: UserRole.vendor,
      roles: ['client', 'organizer', 'vendor'],
    );
  });

  // ==========================================================================
  // 1. Wire-level IdentityApi contract: HTTP 401, 403, 5xx, Socket/Client/Timeout
  // ==========================================================================
  group('IdentityApi wire contract & HTTP/network error handling', () {
    test('maps 401, role-gate 403s, 500 JSON, and 502/503 HTML responses accurately', () async {
      late http.Response nextResponse;
      final api = IdentityApi(
        authorizedHeadersLoader: _testAuthHeaders,
        client: MockClient((_) async => nextResponse),
      );

      // 401 structured JSON
      nextResponse = http.Response(
        jsonEncode({'code': 'UNAUTHORIZED', 'message': 'Expired token'}),
        401,
      );
      await expectLater(
        api.fetchMe(),
        throwsA(
          isA<IdentityApiException>()
              .having((e) => e.code, 'code', 'UNAUTHORIZED')
              .having((e) => e.message, 'message', 'Expired token'),
        ),
      );

      // 401 default NestJS shape (no `code` field)
      nextResponse = http.Response(
        jsonEncode({'statusCode': 401, 'message': 'Unauthorized'}),
        401,
      );
      await expectLater(
        api.fetchWorkspaces(),
        throwsA(
          isA<IdentityApiException>()
              .having((e) => e.code, 'code', 'HTTP_401')
              .having((e) => e.message, 'message', 'Unauthorized'),
        ),
      );

      // 403 ATTENDEE_WORKSPACE_REQUIRED / ORGANIZER_WORKSPACE_REQUIRED / VENDOR_WORKSPACE_REQUIRED
      for (final entry in <({String code, Future<Object?> Function() call})>[
        (
          code: 'ATTENDEE_WORKSPACE_REQUIRED',
          call: () => api.updateAttendeeProfileRaw({'notifyEmail': true}),
        ),
        (
          code: 'ORGANIZER_WORKSPACE_REQUIRED',
          call: () => api.updateOrganizerWorkspaceProfileRaw({'businessName': 'X'}),
        ),
        (
          code: 'VENDOR_WORKSPACE_REQUIRED',
          call: () => api.updateVendorWorkspaceProfileRaw({'businessName': 'X'}),
        ),
        (
          code: 'VENDOR_WORKSPACE_REQUIRED',
          call: () => api.patchVendorService('svc-1', status: 'active'),
        ),
      ]) {
        nextResponse = http.Response(
          jsonEncode({'code': entry.code, 'message': 'Workspace role required'}),
          403,
        );
        await expectLater(
          entry.call(),
          throwsA(isA<IdentityApiException>().having((e) => e.code, 'code', entry.code)),
        );
      }

      // 500 JSON -> normalized 'Internal Server Error' toString()
      nextResponse = http.Response(
        jsonEncode({'code': 'INTERNAL', 'message': 'Internal server error'}),
        500,
      );
      await expectLater(
        api.completeOnboarding(workspace: 'vendor'),
        throwsA(
          isA<IdentityApiException>()
              .having((e) => e.code, 'code', 'INTERNAL')
              .having((e) => e.toString(), 'toString', 'Internal Server Error'),
        ),
      );

      // 502 / 503 non-JSON gateway HTML -> isApiUnavailable == true
      for (final status in [502, 503]) {
        nextResponse = http.Response('<html>Bad Gateway</html>', status);
        await expectLater(
          api.activateWorkspace(workspace: 'vendor'),
          throwsA(
            isA<IdentityApiException>()
                .having((e) => e.code, 'code', 'HTTP_$status')
                .having((e) => e.isApiUnavailable, 'isApiUnavailable', isTrue),
          ),
        );
      }
    });

    test('maps SocketException, http.ClientException, and TimeoutException to unavailable codes', () async {
      Object toThrow = const SocketException('Connection refused');
      final api = IdentityApi(
        authorizedHeadersLoader: _testAuthHeaders,
        client: MockClient((_) async => throw toThrow),
      );

      await expectLater(
        api.fetchMe(),
        throwsA(
          isA<IdentityApiException>()
              .having((e) => e.code, 'code', 'HTTP_CONNECTION')
              .having((e) => e.isApiUnavailable, 'isApiUnavailable', isTrue),
        ),
      );

      toThrow = http.ClientException('Connection closed before full header was received');
      await expectLater(
        api.fetchMe(),
        throwsA(
          isA<IdentityApiException>()
              .having((e) => e.code, 'code', 'HTTP_CONNECTION')
              .having((e) => e.isApiUnavailable, 'isApiUnavailable', isTrue),
        ),
      );

      toThrow = TimeoutException('Timed out');
      await expectLater(
        api.fetchMe(),
        throwsA(
          isA<IdentityApiException>()
              .having((e) => e.code, 'code', 'HTTP_TIMEOUT')
              .having((e) => e.isApiUnavailable, 'isApiUnavailable', isTrue),
        ),
      );
    });
  });

  // ==========================================================================
  // 2. Workspace activation, reactivation & saved onboarding draft preservation
  // ==========================================================================
  group('Workspace activation, reactivation & draft preservation', () {
    testWidgets(
      'saving an onboarding draft then re-entering via WorkspaceActivationScreen preserves the saved draft on the wire',
      (tester) async {
        _useLargeScreen(tester);
        SharedPreferences.setMockInitialValues({});
        final prefs = await SharedPreferences.getInstance();

        final recorded = <_RecordingRequest>[];
        Map<String, dynamic> serverDraft = {};
        var serverStep = 'personal';

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            final decoded = req.body.isEmpty
                ? null
                : jsonDecode(req.body) as Map<String, dynamic>;
            recorded.add(_RecordingRequest(
              method: req.method,
              path: req.url.path,
              body: decoded,
            ));

            if (req.method == 'POST' && req.url.path.endsWith('/me/roles/activate')) {
              // Mirrors WorkspaceService.activateWorkspace: only non-empty `draft` replaces stored draft.
              final incoming = decoded?['draft'];
              if (incoming is Map<String, dynamic> && incoming.isNotEmpty) {
                serverDraft = Map<String, dynamic>.from(incoming);
              }
              return http.Response(
                jsonEncode({
                  'workspace': decoded?['workspace'],
                  'status': 'in_progress',
                  'roles': ['client', 'vendor'],
                }),
                201,
              );
            }
            if (req.method == 'PATCH' && req.url.path.endsWith('/me/roles/vendor/onboarding')) {
              if (decoded != null && decoded.containsKey('draft')) {
                serverDraft = Map<String, dynamic>.from(decoded['draft'] as Map);
              }
              if (decoded?['step'] != null) {
                serverStep = decoded!['step'] as String;
              }
              return http.Response(
                jsonEncode({
                  'workspace': 'vendor',
                  'status': 'in_progress',
                  'onboardingStep': serverStep,
                  'profileCompletionPct': decoded?['completionPct'] ?? 40,
                }),
                200,
              );
            }
            if (req.method == 'POST' && req.url.path.endsWith('/me/active-workspace')) {
              return http.Response(jsonEncode({'workspace': decoded?['workspace']}), 201);
            }
            return http.Response('{}', 200);
          }),
        );

        // Step A: Save a rich onboarding draft + step update without draft.
        await api.saveOnboardingDraft(
          workspace: 'vendor',
          draft: {'businessName': 'Eko Sound Rentals', 'contactPhone': '+2348099990000'},
          step: 'business',
          completionPct: 35,
        );
        await api.saveOnboardingDraft(
          workspace: 'vendor',
          step: 'contact',
          completionPct: 55,
        );
        expect(serverDraft, {
          'businessName': 'Eko Sound Rentals',
          'contactPhone': '+2348099990000',
        });
        expect(serverStep, 'contact');
        // Second PATCH omitted `draft` on the wire so stored draft was preserved.
        expect(recorded[1].body!.containsKey('draft'), isFalse);

        // Step B: Re-activate via WorkspaceActivationScreen -> must NOT send `draft: {}`.
        final router = GoRouter(
          initialLocation: ExperienceRoutes.activateFor(ExperienceWorkspace.vendor),
          routes: [
            GoRoute(
              path: ExperienceRoutes.activateFor(ExperienceWorkspace.vendor),
              builder: (_, _) => const WorkspaceActivationScreen(
                workspace: ExperienceWorkspace.vendor,
              ),
            ),
            GoRoute(
              path: ExperienceRoutes.onboardingFor(ExperienceWorkspace.vendor),
              builder: (_, _) => const Scaffold(body: Text('VENDOR ONBOARDING DEST')),
            ),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              sharedPreferencesProvider.overrideWithValue(prefs),
              userIdentityProvider.overrideWith(_ConfigurableIdentityNotifier.new),
              authSessionProvider.overrideWith(_ConfigurableAuthNotifier.new),
              identityApiProvider.overrideWithValue(api),
            ],
            child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.widgetWithText(FilledButton, 'Continue to Vendor setup'));
        await tester.pumpAndSettle();

        final activateReq = recorded.firstWhere((r) => r.path.endsWith('/me/roles/activate'));
        expect(activateReq.body, {'workspace': 'vendor'});
        expect(activateReq.body!.containsKey('draft'), isFalse);
        expect(
          serverDraft,
          {'businessName': 'Eko Sound Rentals', 'contactPhone': '+2348099990000'},
          reason: 'reactivation must preserve saved onboarding draft',
        );
        expect(_location(router), ExperienceRoutes.onboardingFor(ExperienceWorkspace.vendor));
      },
    );

    testWidgets(
      'WorkspaceActivationScreen activates attendee workspace, preserves saved client draft across reactivation, and blocks double submit',
      (tester) async {
        _useLargeScreen(tester);
        SharedPreferences.setMockInitialValues({});
        final prefs = await SharedPreferences.getInstance();
        final gate = Completer<void>();
        final activateBodies = <Map<String, dynamic>>[];
        Map<String, dynamic> serverDraft = {};

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            final decoded = req.body.isEmpty
                ? null
                : jsonDecode(req.body) as Map<String, dynamic>;
            if (req.method == 'PATCH' && req.url.path.endsWith('/me/roles/client/onboarding')) {
              if (decoded != null && decoded.containsKey('draft')) {
                serverDraft = Map<String, dynamic>.from(decoded['draft'] as Map);
              }
              return http.Response(
                jsonEncode({'workspace': 'client', 'status': 'in_progress'}),
                200,
              );
            }
            if (req.method == 'POST' && req.url.path.endsWith('/me/roles/activate')) {
              activateBodies.add(Map<String, dynamic>.from(decoded ?? const {}));
              await gate.future;
              return http.Response(
                jsonEncode({
                  'workspace': 'client',
                  'status': 'in_progress',
                  'roles': ['client'],
                }),
                201,
              );
            }
            return http.Response('{}', 200);
          }),
        );

        await api.saveOnboardingDraft(
          workspace: 'client',
          draft: {'dietary': 'Vegan', 'categories': ['Concerts']},
          step: 'in_progress',
        );

        final router = GoRouter(
          initialLocation: ExperienceRoutes.activateFor(ExperienceWorkspace.attendee),
          routes: [
            GoRoute(
              path: ExperienceRoutes.activateFor(ExperienceWorkspace.attendee),
              builder: (_, _) => const WorkspaceActivationScreen(
                workspace: ExperienceWorkspace.attendee,
              ),
            ),
            GoRoute(
              path: ExperienceRoutes.onboardingFor(ExperienceWorkspace.attendee),
              builder: (_, _) => const Scaffold(body: Text('ATTENDEE ONBOARDING DEST')),
            ),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              sharedPreferencesProvider.overrideWithValue(prefs),
              userIdentityProvider.overrideWith(_ConfigurableIdentityNotifier.new),
              authSessionProvider.overrideWith(_ConfigurableAuthNotifier.new),
              identityApiProvider.overrideWithValue(api),
            ],
            child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
          ),
        );
        await tester.pumpAndSettle();

        final btn = find.widgetWithText(FilledButton, 'Continue to Attendee setup');
        await tester.tap(btn);
        await tester.pump();
        await tester.tap(find.byType(FilledButton), warnIfMissed: false);
        await tester.pump();

        expect(activateBodies, [
          {'workspace': 'client'},
        ]);
        expect(serverDraft, {'dietary': 'Vegan', 'categories': ['Concerts']});

        gate.complete();
        await tester.pumpAndSettle();
        expect(_location(router), ExperienceRoutes.onboardingFor(ExperienceWorkspace.attendee));
      },
    );
  });

  // ==========================================================================
  // 3. Attendee onboarding & Attendee profile updates
  // ==========================================================================
  group('Attendee onboarding & profile updates', () {
    testWidgets(
      'AttendeeOnboardingScreen hydrates saved preferences, recovers from HTTP_TIMEOUT, prevents double submit, and completes client workspace',
      (tester) async {
        _useLargeScreen(tester);
        final requests = <_RecordingRequest>[];
        var failNextPutWithTimeout = true;
        final putGate = Completer<void>();
        var holdPut = false;

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            final body = req.body.isEmpty ? null : jsonDecode(req.body) as Map<String, dynamic>;
            requests.add(_RecordingRequest(method: req.method, path: req.url.path, body: body));

            if (req.method == 'GET' && req.url.path.endsWith('/me/attendee-profile')) {
              return http.Response(
                jsonEncode({
                  'userId': 'u-phase-g',
                  'preferredDisplayName': 'Ada VIP',
                  'preferredEventCategories': ['Concerts', 'Weddings'],
                  'interests': ['Music'],
                  'accessibilityRequirements': 'Step-free entrance',
                  'dietaryPreferences': 'Halal',
                  'notifyEmail': true,
                  'notifySms': true,
                  'notifyPush': false,
                  'privacyShowToOrganizers': true,
                  'privacyShowToAttendees': true,
                  'onboardingStep': 'in_progress',
                }),
                200,
              );
            }
            if (req.method == 'PUT' && req.url.path.endsWith('/me/attendee-profile')) {
              if (failNextPutWithTimeout) {
                failNextPutWithTimeout = false;
                throw TimeoutException('Timed out');
              }
              if (holdPut) await putGate.future;
              return http.Response(
                jsonEncode({...?body, 'userId': 'u-phase-g', 'onboardingStep': 'in_progress'}),
                200,
              );
            }
            if (req.method == 'POST' && req.url.path.endsWith('/auth/complete-onboarding')) {
              return http.Response(jsonEncode({'ok': true}), 201);
            }
            return http.Response('{}', 200);
          }),
        );

        final router = GoRouter(
          initialLocation: '/attendee/onboarding',
          routes: [
            GoRoute(path: '/attendee/onboarding', builder: (_, _) => const AttendeeOnboardingScreen()),
            GoRoute(path: '/attendee', builder: (_, _) => const Scaffold(body: Text('ATTENDEE HOME'))),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              userIdentityProvider.overrideWith(_ConfigurableIdentityNotifier.new),
              identityApiProvider.overrideWithValue(api),
            ],
            child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
          ),
        );
        await tester.pumpAndSettle();

        // Hydrated saved preferences are visible in form controllers.
        expect(find.text('Step-free entrance'), findsOneWidget);
        expect(find.text('Halal'), findsOneWidget);

        // Attempt 1 -> TimeoutException mapped to HTTP_TIMEOUT -> unreachable banner, form state preserved!
        final submitFinder = find.widgetWithText(FilledButton, 'Continue to Attendee Portal');
        await tester.ensureVisible(submitFinder);
        await tester.tap(submitFinder);
        await tester.pumpAndSettle();

        expect(find.textContaining('Cannot reach Owambe API'), findsOneWidget);
        expect(find.text('Step-free entrance'), findsOneWidget);
        expect(find.text('Halal'), findsOneWidget);
        expect(requests.where((r) => r.path.endsWith('/auth/complete-onboarding')), isEmpty);

        // Attempt 2 with in-flight double tap -> submits once and completes client workspace.
        holdPut = true;
        await tester.tap(submitFinder);
        await tester.pump();
        await tester.tap(find.byType(FilledButton), warnIfMissed: false);
        await tester.pump();
        expect(requests.where((r) => r.method == 'PUT' && r.path.endsWith('/me/attendee-profile')), hasLength(2));

        putGate.complete();
        await tester.pumpAndSettle();

        final putBody = requests
            .lastWhere((r) => r.method == 'PUT' && r.path.endsWith('/me/attendee-profile'))
            .body!;
        expect(putBody['preferredEventCategories'], ['Concerts', 'Weddings']);
        expect(putBody['accessibilityRequirements'], 'Step-free entrance');
        expect(putBody['dietaryPreferences'], 'Halal');
        expect(putBody['notifySms'], isTrue);
        expect(putBody['privacyShowToAttendees'], isTrue);

        final completeBody = requests
            .singleWhere((r) => r.path.endsWith('/auth/complete-onboarding'))
            .body!;
        expect(completeBody, {'workspace': 'client'});
        expect(_location(router), '/attendee');
      },
    );

    testWidgets(
      'AttendeeProfileEditScreen updates attendee_profiles, handles 403 ATTENDEE_WORKSPACE_REQUIRED + retry, and blocks double submit',
      (tester) async {
        _useLargeScreen(tester);
        var rejectWith403 = true;
        final saveGate = Completer<void>();
        var holdSave = false;
        final putPayloads = <Map<String, dynamic>>[];

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            if (req.method == 'GET' && req.url.path.endsWith('/me/attendee-profile')) {
              return http.Response(
                jsonEncode({
                  'userId': 'u-phase-g',
                  'preferredDisplayName': 'Ada VIP',
                  'preferredEventCategories': ['Weddings'],
                  'interests': ['Music'],
                  'accessibilityRequirements': 'None',
                  'dietaryPreferences': 'Vegetarian',
                  'emergencyContactName': 'Obi',
                  'emergencyContactRelationship': 'Brother',
                  'emergencyContactPhone': '+2348022223333',
                  'notifyEmail': true,
                  'notifySms': false,
                  'notifyPush': true,
                  'privacyShowToOrganizers': true,
                  'privacyShowToAttendees': false,
                  'onboardingStep': 'complete',
                }),
                200,
              );
            }
            if (req.method == 'PUT' && req.url.path.endsWith('/me/attendee-profile')) {
              if (rejectWith403) {
                rejectWith403 = false;
                return http.Response(
                  jsonEncode({
                    'code': 'ATTENDEE_WORKSPACE_REQUIRED',
                    'message': 'Activate the Attendee workspace before saving an attendee profile',
                  }),
                  403,
                );
              }
              if (holdSave) await saveGate.future;
              final decoded = jsonDecode(req.body) as Map<String, dynamic>;
              putPayloads.add(decoded);
              return http.Response(jsonEncode({...decoded, 'userId': 'u-phase-g'}), 200);
            }
            return http.Response('{}', 200);
          }),
        );

        final router = GoRouter(
          initialLocation: '/attendee',
          routes: [
            GoRoute(
              path: '/attendee',
              builder: (ctx, _) => Scaffold(
                body: FilledButton(
                  onPressed: () => ctx.push('/attendee/edit'),
                  child: const Text('Open Edit'),
                ),
              ),
            ),
            GoRoute(path: '/attendee/edit', builder: (_, _) => const AttendeeProfileEditScreen()),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [identityApiProvider.overrideWithValue(api)],
            child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Open Edit'));
        await tester.pumpAndSettle();

        expect(find.text('Ada VIP'), findsOneWidget);
        await tester.enterText(find.widgetWithText(TextFormField, 'Ada VIP'), 'Ada Superguest');
        await tester.pump();

        // First save -> 403 ATTENDEE_WORKSPACE_REQUIRED shown, stays on edit screen with user edits intact.
        final saveBtn = find.widgetWithText(FilledButton, 'Save profile');
        await tester.ensureVisible(saveBtn);
        await tester.tap(saveBtn);
        await tester.pumpAndSettle();

        expect(find.textContaining('Activate the Attendee workspace'), findsOneWidget);
        expect(find.text('Ada Superguest'), findsOneWidget);
        expect(putPayloads, isEmpty);

        // Retry with double-tap while in flight -> single PUT, pops back on success.
        holdSave = true;
        await tester.tap(saveBtn);
        await tester.pump();
        await tester.tap(find.byType(FilledButton), warnIfMissed: false);
        await tester.pump();

        saveGate.complete();
        await tester.pumpAndSettle();

        expect(putPayloads, hasLength(1));
        expect(putPayloads.single['preferredDisplayName'], 'Ada Superguest');
        expect(putPayloads.single['emergencyContactPhone'], '+2348022223333');
        expect(_location(router), '/attendee');
      },
    );
  });

  // ==========================================================================
  // 4. Organizer onboarding resume & Organizer profile updates
  // ==========================================================================
  group('Organizer onboarding resume & profile updates', () {
    testWidgets(
      'OrganizerOnboardingScreen resumes at saved step 3 (organization) with saved organizer fields intact',
      (tester) async {
        _useLargeScreen(tester);
        final requests = <_RecordingRequest>[];

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            final body = req.body.isEmpty ? null : jsonDecode(req.body) as Map<String, dynamic>;
            requests.add(_RecordingRequest(method: req.method, path: req.url.path, body: body));

            if (req.method == 'GET' && req.url.path.endsWith('/me/organizer-profile')) {
              return http.Response(
                jsonEncode({
                  'userId': 'u-phase-g',
                  'organizerId': 'org-1',
                  'displayName': 'Eko Event Host',
                  'organizationName': 'Eko Celebrations Draft',
                  'phoneE164': '+2348055556666',
                  'onboardingStep': 'organization',
                  'emailVerifiedAt': '2026-12-01T00:00:00.000Z',
                  'phoneVerifiedAt': '2026-12-01T00:01:00.000Z',
                }),
                200,
              );
            }
            if (req.method == 'PUT' && req.url.path.endsWith('/me/organizer-profile')) {
              return http.Response(
                jsonEncode({
                  'userId': 'u-phase-g',
                  'organizerId': 'org-1',
                  'displayName': 'Eko Event Host',
                  'organizationName': body?['organizationName'] ?? 'Eko Celebrations Draft',
                  'phoneE164': '+2348055556666',
                  'onboardingStep': body?['onboardingStep'] ?? 'complete',
                }),
                200,
              );
            }
            if (req.method == 'POST' && req.url.path.endsWith('/auth/complete-onboarding')) {
              return http.Response(jsonEncode({'ok': true}), 201);
            }
            return http.Response('{}', 200);
          }),
        );

        final router = GoRouter(
          initialLocation: '/organizer/onboarding',
          routes: [
            GoRoute(path: '/organizer/onboarding', builder: (_, _) => const OrganizerOnboardingScreen()),
            GoRoute(path: '/organizer', builder: (_, _) => const Scaffold(body: Text('ORGANIZER HOME'))),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              userIdentityProvider.overrideWith(_ConfigurableIdentityNotifier.new),
              authSessionProvider.overrideWith(_ConfigurableAuthNotifier.new),
              identityApiProvider.overrideWithValue(api),
            ],
            child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
          ),
        );
        await tester.pumpAndSettle();

        // Resumed directly on Step 3 ('Go to dashboard' visible, prefilled draft organizationName intact).
        expect(find.text('Eko Celebrations Draft'), findsOneWidget);
        final finishBtn = find.widgetWithText(FilledButton, 'Go to dashboard');
        await tester.ensureVisible(finishBtn);
        await tester.tap(finishBtn);
        await tester.pumpAndSettle();

        final putReq = requests.singleWhere((r) => r.method == 'PUT' && r.path.endsWith('/me/organizer-profile'));
        expect(putReq.body, {
          'organizationName': 'Eko Celebrations Draft',
          'onboardingStep': 'complete',
        });
        final completeReq = requests.singleWhere((r) => r.path.endsWith('/auth/complete-onboarding'));
        expect(completeReq.body, {'workspace': 'organizer'});
        expect(_location(router), '/organizer');
      },
    );

    testWidgets(
      'OrganizerProfileEditSheet saves via PATCH /me/organizer-profile, handles 403 + retry, and preserves contact fields',
      (tester) async {
        _useLargeScreen(tester);
        var failWith403 = true;
        final patchPayloads = <Map<String, dynamic>>[];

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            if (req.method == 'GET' && req.url.path.endsWith('/me/organizer-profile')) {
              return http.Response(
                jsonEncode({
                  'userId': 'u-phase-g',
                  'organizerId': 'org-1',
                  'organizerName': 'Eko Host',
                  'businessName': 'Eko Celebrations Ltd',
                  'businessType': 'Event Company',
                  'supportEmail': 'support@ekocelebrations.ng',
                  'supportPhone': '+2348077778888',
                  'city': 'Lagos',
                  'country': 'Nigeria',
                  'verificationStatus': 'pending',
                  'onboardingStep': 'complete',
                }),
                200,
              );
            }
            if (req.method == 'PATCH' && req.url.path.endsWith('/me/organizer-profile')) {
              if (failWith403) {
                failWith403 = false;
                return http.Response(
                  jsonEncode({
                    'code': 'ORGANIZER_WORKSPACE_REQUIRED',
                    'message': 'Activate the Organizer workspace before saving an organizer profile',
                  }),
                  403,
                );
              }
              final decoded = jsonDecode(req.body) as Map<String, dynamic>;
              patchPayloads.add(decoded);
              return http.Response(
                jsonEncode({
                  'userId': 'u-phase-g',
                  'organizerId': 'org-1',
                  ...decoded,
                  'verificationStatus': 'pending',
                  'onboardingStep': 'complete',
                }),
                200,
              );
            }
            return http.Response('{}', 200);
          }),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [identityApiProvider.overrideWithValue(api)],
            child: MaterialApp(
              theme: EosTheme.dark(),
              home: Builder(
                builder: (ctx) => Scaffold(
                  body: Consumer(
                    builder: (ctx, ref, _) => FilledButton(
                      onPressed: () => showOrganizerProfileEditor(ctx, ref),
                      child: const Text('Edit Organizer'),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Edit Organizer'));
        await tester.pumpAndSettle();

        expect(find.text('Eko Celebrations Ltd'), findsOneWidget);
        await tester.enterText(
          find.widgetWithText(TextFormField, 'Eko Celebrations Ltd'),
          'Eko Grand Celebrations Ltd',
        );
        await tester.pump();

        // First attempt -> 403 ORGANIZER_WORKSPACE_REQUIRED
        final saveBtn = find.widgetWithText(FilledButton, 'Save profile');
        await tester.ensureVisible(saveBtn);
        await tester.tap(saveBtn);
        await tester.pumpAndSettle();

        expect(find.textContaining('Activate the Organizer workspace'), findsOneWidget);
        expect(patchPayloads, isEmpty);

        // Retry -> succeeds & closes sheet
        await tester.tap(saveBtn);
        await tester.pumpAndSettle();

        expect(patchPayloads, hasLength(1));
        expect(patchPayloads.single['businessName'], 'Eko Grand Celebrations Ltd');
        expect(patchPayloads.single['organizerName'], 'Eko Host');
        expect(patchPayloads.single['supportEmail'], 'support@ekocelebrations.ng');
        expect(patchPayloads.single['supportPhone'], '+2348077778888');
      },
    );
  });

  // ==========================================================================
  // 5. Vendor onboarding, Vendor profile updates & Business/Contact preservation
  // ==========================================================================
  group('Vendor onboarding, profile updates & business/contact preservation', () {
    testWidgets(
      'VendorOnboardingScreen hydrates async server businessName/contact over personal session fallback, recovers from 401/403/503, blocks double submit, and preserves vendor business & contact info',
      (tester) async {
        _useLargeScreen(tester);
        final profileDelayed = Completer<http.Response>();
        final patchGate = Completer<void>();
        var holdFinalPatch = false;
        final failureQueue = <http.Response>[
          http.Response(jsonEncode({'code': 'UNAUTHORIZED', 'message': 'Expired token'}), 401),
          http.Response(
            jsonEncode({
              'code': 'VENDOR_WORKSPACE_REQUIRED',
              'message': 'Activate the Vendor workspace before saving a vendor profile',
            }),
            403,
          ),
          http.Response('<html>Service Unavailable</html>', 503),
        ];

        final requests = <_RecordingRequest>[];
        final metadataUpdates = <Map<String, dynamic>>[];
        final offeringsApi = _FakeVendorOfferingsApi();
        final catalogApi = _FakeVendorCatalogApi();

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            final body = req.body.isEmpty ? null : jsonDecode(req.body) as Map<String, dynamic>;
            requests.add(_RecordingRequest(method: req.method, path: req.url.path, body: body));

            if (req.method == 'GET' && req.url.path.endsWith('/me/vendor-profile')) {
              return profileDelayed.future;
            }
            if (req.method == 'PATCH' && req.url.path.endsWith('/me/vendor-profile')) {
              if (failureQueue.isNotEmpty) {
                return failureQueue.removeAt(0);
              }
              if (holdFinalPatch) await patchGate.future;
              return _utf8Json({
                'userId': 'u-phase-g',
                'vendorId': 'ven-1',
                ...?body,
                'onboardingStep': 'in_progress',
              });
            }
            if (req.method == 'GET' && req.url.path.endsWith('/me/vendor-id')) {
              return http.Response(jsonEncode({'vendorId': 'ven-1'}), 200);
            }
            if (req.method == 'POST' && req.url.path.endsWith('/auth/complete-onboarding')) {
              return http.Response(jsonEncode({'ok': true}), 201);
            }
            return http.Response('{}', 200);
          }),
        );

        final router = GoRouter(
          initialLocation: '/vendor/onboarding',
          routes: [
            GoRoute(path: '/vendor/onboarding', builder: (_, _) => const VendorOnboardingScreen()),
            GoRoute(path: '/vendor', builder: (_, _) => const Scaffold(body: Text('VENDOR HOME'))),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              userIdentityProvider.overrideWith(_ConfigurableIdentityNotifier.new),
              authSessionProvider.overrideWith(_ConfigurableAuthNotifier.new),
              identityApiProvider.overrideWithValue(api),
              eventConfigApiProvider.overrideWithValue(_FakeEventConfigApi()),
              vendorOfferingsApiProvider.overrideWithValue(offeringsApi),
              vendorCatalogApiProvider.overrideWithValue(catalogApi),
              vendorAuthTokenGuardProvider.overrideWithValue(() async {}),
              vendorAuthMetadataUpdaterProvider.overrideWithValue((data) async {
                metadataUpdates.add(data);
              }),
            ],
            child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
          ),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 50));

        // Step 0 -> Step 1 (Business information). Initially prefilled with session displayName ('Ada Personal').
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pump();
        expect(find.text('Ada Personal'), findsOneWidget);

        // Now GET /me/vendor-profile resolves asynchronously with saved vendor businessName & contact details!
        profileDelayed.complete(
          http.Response(
            jsonEncode({
              'userId': 'u-phase-g',
              'vendorId': 'ven-1',
              'businessName': 'Eko Sound & Stage Rentals',
              'businessDescription': 'Concert-grade PA and stage rigs',
              'category': 'Catering, Sound Equipment',
              'country': 'Ghana',
              'state': 'Greater Accra',
              'city': 'Accra',
              'contactPhone': '+2348099990000',
              'contactEmail': 'bookings@ekosound.ng',
              'servicesOffered': ['Line Array PA System'],
              'onboardingStep': 'business',
            }),
            200,
          ),
        );
        await tester.pumpAndSettle();

        // Saved businessName replaced personal session fallback automatically!
        expect(find.text('Eko Sound & Stage Rentals'), findsOneWidget);
        expect(find.text('Concert-grade PA and stage rigs'), findsOneWidget);

        // Step 1 -> Step 2 (Business type: select both Service Provider & Rental Provider + categories)
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();

        await tester.tap(find.widgetWithText(FilterChip, 'Service Provider'));
        await tester.pumpAndSettle();
        await tester.tap(find.widgetWithText(FilterChip, 'Catering'));
        await tester.pumpAndSettle();

        await tester.tap(find.widgetWithText(FilterChip, 'Rental Provider'));
        await tester.pumpAndSettle();
        await tester.tap(find.widgetWithText(FilterChip, 'Sound Equipment'));
        await tester.pumpAndSettle();

        // Step 2 -> Step 3 (Branding) -> Step 4 (Location: hydrated Ghana / Greater Accra / Accra)
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();
        expect(find.text('Greater Accra'), findsOneWidget);
        expect(find.text('Accra'), findsOneWidget);

        // Step 4 -> Step 5 (Contact: verify saved contactPhone & contactEmail were preserved, not personal email!)
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();
        expect(find.text('+2348099990000'), findsOneWidget);
        expect(find.text('bookings@ekosound.ng'), findsOneWidget);

        // Step 5 -> Step 6 (Hours) -> Step 7 (Services: hydrated 'Line Array PA System')
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();
        expect(find.text('Line Array PA System'), findsOneWidget);

        // Step 7 -> Step 8 (Pricing) -> Step 9 (Bank) -> Step 10 (Review)
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();
        await tester.tap(find.widgetWithText(ElevatedButton, 'Continue'));
        await tester.pumpAndSettle();

        final createBtn = find.widgetWithText(ElevatedButton, 'Create Vendor Business');
        expect(createBtn, findsOneWidget);

        // Submit #1 -> 401 UNAUTHORIZED: clear error shown, no completion, stays on Review
        await tester.tap(createBtn);
        await tester.pumpAndSettle();
        expect(find.textContaining('Authentication failed (401)'), findsOneWidget);
        expect(requests.where((r) => r.path.endsWith('/auth/complete-onboarding')), isEmpty);

        // Submit #2 -> 403 VENDOR_WORKSPACE_REQUIRED: exact message shown, no completion
        await tester.tap(createBtn);
        await tester.pumpAndSettle();
        expect(find.textContaining('Activate the Vendor workspace'), findsOneWidget);
        expect(requests.where((r) => r.path.endsWith('/auth/complete-onboarding')), isEmpty);

        // Submit #3 -> 503 outage: actionable API outage message shown, retryable
        await tester.tap(createBtn);
        await tester.pumpAndSettle();
        expect(find.textContaining('Cannot reach Owambe API'), findsOneWidget);
        expect(requests.where((r) => r.path.endsWith('/auth/complete-onboarding')), isEmpty);

        // Submit #4 with double-tap while in flight -> single completion & navigation to /vendor
        holdFinalPatch = true;
        await tester.tap(createBtn);
        await tester.pump();
        await tester.tap(find.byType(ElevatedButton), warnIfMissed: false);
        await tester.pump();
        expect(requests.where((r) => r.method == 'PATCH' && r.path.endsWith('/me/vendor-profile')), hasLength(4));

        patchGate.complete();
        await tester.pumpAndSettle();

        final savedVendorBody = requests
            .lastWhere((r) => r.method == 'PATCH' && r.path.endsWith('/me/vendor-profile'))
            .body!;
        expect(savedVendorBody['businessName'], 'Eko Sound & Stage Rentals');
        expect(savedVendorBody['contactPhone'], '+2348099990000');
        expect(savedVendorBody['contactEmail'], 'bookings@ekosound.ng');
        expect(savedVendorBody['servicesOffered'], ['Line Array PA System']);

        expect(
          offeringsApi.storedCapabilities,
          {'SERVICE_PROVIDER', 'RENTAL_PROVIDER'},
          reason:
              'requests=${requests.map((r) => "${r.method} ${r.path}").toList()} texts=${tester.widgetList<Text>(find.byType(Text)).map((t) => t.data).toList()}',
        );
        expect(offeringsApi.storedCategoryIds, containsAll(['cat-catering', 'cat-sound']));

        // Canonical identity protection: metadata has business_name (NOT display_name),
        // complete-onboarding sends workspace='vendor' without personal phoneE164.
        expect(metadataUpdates.single.containsKey('display_name'), isFalse);
        expect(metadataUpdates.single['business_name'], 'Eko Sound & Stage Rentals');
        final completeReq = requests.singleWhere((r) => r.path.endsWith('/auth/complete-onboarding'));
        expect(completeReq.body, {
          'displayName': 'Eko Sound & Stage Rentals',
          'workspace': 'vendor',
        });
        expect(_ConfigurableIdentityNotifier.refreshCount, 1);
        expect(_location(router), '/vendor');
      },
    );

    testWidgets(
      'VendorProfileEditSheet updates description while preserving businessName, contactPhone, and contactEmail',
      (tester) async {
        _useLargeScreen(tester);
        final patchPayloads = <Map<String, dynamic>>[];
        final offeringsApi = _FakeVendorOfferingsApi()
          ..storedCapabilities = {'SERVICE_PROVIDER'}
          ..storedCategoryIds = ['cat-catering'];

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            if (req.method == 'GET' && req.url.path.endsWith('/me/vendor-profile')) {
              return http.Response(
                jsonEncode({
                  'userId': 'u-phase-g',
                  'vendorId': 'ven-1',
                  'businessName': 'Eko Sound & Stage Rentals',
                  'category': 'Catering',
                  'businessDescription': 'Initial description',
                  'contactPhone': '+2348099990000',
                  'contactEmail': 'bookings@ekosound.ng',
                  'city': 'Lagos',
                  'state': 'Lagos',
                  'country': 'Nigeria',
                  'availableForBookings': true,
                  'onboardingStep': 'complete',
                }),
                200,
              );
            }
            if (req.method == 'PATCH' && req.url.path.endsWith('/me/vendor-profile')) {
              final decoded = jsonDecode(req.body) as Map<String, dynamic>;
              patchPayloads.add(decoded);
              return _utf8Json({
                'userId': 'u-phase-g',
                'vendorId': 'ven-1',
                ...decoded,
                'onboardingStep': 'complete',
              });
            }
            return http.Response('{}', 200);
          }),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              identityApiProvider.overrideWithValue(api),
              eventConfigApiProvider.overrideWithValue(_FakeEventConfigApi()),
              vendorOfferingsApiProvider.overrideWithValue(offeringsApi),
              canonicalVendorIdProvider.overrideWith((ref) async => 'ven-1'),
            ],
            child: MaterialApp(
              theme: EosTheme.dark(),
              home: Builder(
                builder: (ctx) => Scaffold(
                  body: Consumer(
                    builder: (ctx, ref, _) => FilledButton(
                      onPressed: () => showVendorProfileEditor(ctx, ref),
                      child: const Text('Edit Vendor'),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Edit Vendor'));
        await tester.pumpAndSettle();

        expect(find.text('Eko Sound & Stage Rentals'), findsOneWidget);
        expect(find.text('+2348099990000'), findsOneWidget);
        expect(find.text('bookings@ekosound.ng'), findsOneWidget);

        await tester.enterText(
          find.widgetWithText(TextFormField, 'Initial description'),
          'Updated full-production sound & lighting description',
        );
        await tester.pump();

        final saveBtn = find.widgetWithText(FilledButton, 'Save profile');
        await tester.ensureVisible(saveBtn);
        await tester.tap(saveBtn);
        await tester.pumpAndSettle();

        expect(patchPayloads, hasLength(1));
        expect(patchPayloads.single['businessName'], 'Eko Sound & Stage Rentals');
        expect(patchPayloads.single['contactPhone'], '+2348099990000');
        expect(patchPayloads.single['contactEmail'], 'bookings@ekosound.ng');
        expect(
          patchPayloads.single['businessDescription'],
          'Updated full-production sound & lighting description',
        );
      },
    );

    testWidgets(
      'VendorProfileEditSheet recovers from initial GET 503 outage, handles 403 VENDOR_WORKSPACE_REQUIRED + double submit, and saves on retry',
      (tester) async {
        _useLargeScreen(tester);
        var failInitialGet = true;
        var failFirstPatch403 = true;
        var holdPatch = false;
        final patchGate = Completer<void>();
        final patchPayloads = <Map<String, dynamic>>[];
        final offeringsApi = _FakeVendorOfferingsApi()
          ..storedCapabilities = {'SERVICE_PROVIDER'}
          ..storedCategoryIds = ['cat-catering'];

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            if (req.method == 'GET' && req.url.path.endsWith('/me/vendor-profile')) {
              if (failInitialGet) {
                failInitialGet = false;
                return http.Response('<html>Bad Gateway</html>', 503);
              }
              return _utf8Json({
                'userId': 'u-phase-g',
                'vendorId': 'ven-1',
                'businessName': 'Eko Sound & Stage Rentals',
                'category': 'Catering',
                'businessDescription': 'Initial description',
                'contactPhone': '+2348099990000',
                'contactEmail': 'bookings@ekosound.ng',
                'city': 'Lagos',
                'state': 'Lagos',
                'country': 'Nigeria',
                'availableForBookings': true,
                'onboardingStep': 'complete',
              });
            }
            if (req.method == 'PATCH' && req.url.path.endsWith('/me/vendor-profile')) {
              if (failFirstPatch403) {
                failFirstPatch403 = false;
                return _utf8Json({
                  'code': 'VENDOR_WORKSPACE_REQUIRED',
                  'message': 'Activate the Vendor workspace before saving a vendor profile',
                }, 403);
              }
              if (holdPatch) await patchGate.future;
              final decoded = jsonDecode(req.body) as Map<String, dynamic>;
              patchPayloads.add(decoded);
              return _utf8Json({
                'userId': 'u-phase-g',
                'vendorId': 'ven-1',
                ...decoded,
                'onboardingStep': 'complete',
              });
            }
            return http.Response('{}', 200);
          }),
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              identityApiProvider.overrideWithValue(api),
              eventConfigApiProvider.overrideWithValue(_FakeEventConfigApi()),
              vendorOfferingsApiProvider.overrideWithValue(offeringsApi),
              canonicalVendorIdProvider.overrideWith((ref) async => 'ven-1'),
            ],
            child: MaterialApp(
              theme: EosTheme.dark(),
              home: Builder(
                builder: (ctx) => Scaffold(
                  body: Consumer(
                    builder: (ctx, ref, _) => FilledButton(
                      onPressed: () => showVendorProfileEditor(ctx, ref),
                      child: const Text('Edit Vendor'),
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Edit Vendor'));
        await tester.pumpAndSettle();

        // Initial GET 503 shows actionable Retry card.
        expect(find.textContaining('Could not load vendor profile'), findsOneWidget);
        await tester.tap(find.widgetWithText(FilledButton, 'Retry'));
        await tester.pumpAndSettle();

        expect(find.text('Eko Sound & Stage Rentals'), findsOneWidget);
        await tester.enterText(
          find.widgetWithText(TextFormField, 'Eko Sound & Stage Rentals'),
          'Eko Pro Sound & Lighting',
        );
        await tester.pump();

        // First PATCH -> 403 VENDOR_WORKSPACE_REQUIRED, keeps unsaved edit intact.
        final saveBtn = find.widgetWithText(FilledButton, 'Save profile');
        await tester.ensureVisible(saveBtn);
        await tester.tap(saveBtn);
        await tester.pumpAndSettle();

        expect(find.textContaining('Activate the Vendor workspace'), findsOneWidget);
        expect(find.text('Eko Pro Sound & Lighting'), findsOneWidget);
        expect(patchPayloads, isEmpty);

        // Retry with double-tap while in flight -> single PATCH with businessName & contact preserved.
        holdPatch = true;
        await tester.tap(saveBtn);
        await tester.pump();
        final inFlightSaveButton = find.descendant(
          of: find.byType(ProfileEditLayout),
          matching: find.ancestor(
            of: find.byType(CircularProgressIndicator),
            matching: find.byType(FilledButton),
          ),
        );
        expect(inFlightSaveButton, findsOneWidget);
        expect(tester.widget<FilledButton>(inFlightSaveButton).onPressed, isNull);
        await tester.tap(inFlightSaveButton, warnIfMissed: false);
        await tester.pump();

        patchGate.complete();
        await tester.pumpAndSettle();

        expect(patchPayloads, hasLength(1));
        expect(patchPayloads.single['businessName'], 'Eko Pro Sound & Lighting');
        expect(patchPayloads.single['contactPhone'], '+2348099990000');
        expect(patchPayloads.single['contactEmail'], 'bookings@ekosound.ng');
      },
    );
  });

  // ==========================================================================
  // 6. Workspace switching & navigation (WorkspaceSwitcher & JoinOwanbeAsScreen)
  // ==========================================================================
  group('Workspace switching & navigation', () {
    testWidgets(
      'WorkspaceSwitcher lists only active workspaces, persists switch via POST /me/active-workspace, and navigates cleanly',
      (tester) async {
        _useLargeScreen(tester);
        SharedPreferences.setMockInitialValues({'owanbe_active_workspace': 'client'});
        final prefs = await SharedPreferences.getInstance();
        final switchedOnServer = <String>[];

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((req) async {
            if (req.method == 'POST' && req.url.path.endsWith('/me/active-workspace')) {
              final body = jsonDecode(req.body) as Map<String, dynamic>;
              switchedOnServer.add(body['workspace'] as String);
              return http.Response(jsonEncode({'workspace': body['workspace']}), 201);
            }
            return http.Response('{}', 200);
          }),
        );

        // Attendee + Organizer active, Vendor in_progress -> Switcher must show Attendee & Organizer only.
        final router = GoRouter(
          initialLocation: '/attendee',
          routes: [
            GoRoute(
              path: '/attendee',
              builder: (_, _) => Scaffold(appBar: AppBar(actions: const [WorkspaceSwitcher()])),
            ),
            GoRoute(
              path: '/organizer',
              builder: (_, _) => Scaffold(
                appBar: AppBar(actions: const [WorkspaceSwitcher()]),
                body: const Text('ORGANIZER WORKSPACE'),
              ),
            ),
            GoRoute(path: '/hub', builder: (_, _) => const Scaffold(body: Text('LIVING HOME HUB'))),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              sharedPreferencesProvider.overrideWithValue(prefs),
              userIdentityProvider.overrideWith(_ConfigurableIdentityNotifier.new),
              identityApiProvider.overrideWithValue(api),
            ],
            child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
          ),
        );
        await tester.pumpAndSettle();

        await tester.tap(find.byTooltip('Switch workspace'));
        await tester.pumpAndSettle();

        expect(find.text('Attendee'), findsOneWidget);
        expect(find.text('Organizer'), findsOneWidget);
        expect(find.text('Vendor'), findsNothing, reason: 'in_progress workspace must not appear as active');

        await tester.tap(find.text('Organizer'));
        await tester.pumpAndSettle();

        expect(switchedOnServer, ['organizer']);
        expect(prefs.getString('owanbe_active_workspace'), 'organizer');
        expect(_location(router), '/organizer');

        // Return to Hub from Workspace Launcher item without sign-out
        await tester.tap(find.byTooltip('Switch workspace'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Workspace Launcher'));
        await tester.pumpAndSettle();
        expect(_location(router), '/hub');
      },
    );

    testWidgets(
      'JoinOwanbeAsScreen routes active -> home, in_progress -> onboarding, not_activated -> activation, and suspended -> snackbar',
      (tester) async {
        _useLargeScreen(tester);
        SharedPreferences.setMockInitialValues({});
        final prefs = await SharedPreferences.getInstance();

        _ConfigurableIdentityNotifier.currentIdentity = const OwanbeUserIdentity(
          userId: 'u-phase-g',
          email: 'ada@owanbe.test',
          displayName: 'Ada Personal',
          roles: ['client', 'vendor'],
          onboardingComplete: true,
          workspaces: [
            WorkspaceState(workspace: ExperienceWorkspace.attendee, status: WorkspaceStatus.suspended),
            WorkspaceState(workspace: ExperienceWorkspace.organizer, status: WorkspaceStatus.notActivated),
            WorkspaceState(workspace: ExperienceWorkspace.vendor, status: WorkspaceStatus.inProgress),
          ],
        );

        final api = IdentityApi(
          authorizedHeadersLoader: _testAuthHeaders,
          client: MockClient((_) async => http.Response('{}', 200)),
        );

        final router = GoRouter(
          initialLocation: ExperienceRoutes.joinWorkspace,
          routes: [
            GoRoute(path: ExperienceRoutes.joinWorkspace, builder: (_, _) => const JoinOwanbeAsScreen()),
            GoRoute(
              path: ExperienceRoutes.activateFor(ExperienceWorkspace.organizer),
              builder: (_, _) => const Scaffold(body: Text('ACTIVATE ORGANIZER')),
            ),
            GoRoute(
              path: ExperienceRoutes.onboardingFor(ExperienceWorkspace.vendor),
              builder: (_, _) => const Scaffold(body: Text('RESUME VENDOR ONBOARDING')),
            ),
          ],
        );

        await tester.pumpWidget(
          ProviderScope(
            overrides: [
              sharedPreferencesProvider.overrideWithValue(prefs),
              userIdentityProvider.overrideWith(_ConfigurableIdentityNotifier.new),
              identityApiProvider.overrideWithValue(api),
            ],
            child: MaterialApp.router(theme: EosTheme.dark(), routerConfig: router),
          ),
        );
        await tester.pumpAndSettle();

        // Suspended -> snackbar, remains on /hub/join
        await tester.tap(find.text('Attendee'));
        await tester.pumpAndSettle();
        expect(find.text('This workspace is suspended.'), findsOneWidget);
        expect(_location(router), ExperienceRoutes.joinWorkspace);

        // in_progress -> pushes /vendor/onboarding
        await tester.tap(find.text('Vendor'));
        await tester.pumpAndSettle();
        expect(_location(router), ExperienceRoutes.onboardingFor(ExperienceWorkspace.vendor));

        router.pop();
        await tester.pumpAndSettle();

        // not_activated -> pushes /activate/organizer
        await tester.tap(find.text('Organizer'));
        await tester.pumpAndSettle();
        expect(_location(router), ExperienceRoutes.activateFor(ExperienceWorkspace.organizer));
      },
    );
  });

  // ==========================================================================
  // 7. CrmSseClient timer & HTTP client disposal regression
  // ==========================================================================
  group('CrmSseClient resource & backoff timer disposal', () {
    testWidgets('stop() cancels pending reconnect backoff timer cleanly with zero dangling timers', (tester) async {
      final metrics = <String>[];
      final failingClient = MockClient.streaming((req, bodyStream) async {
        throw const SocketException('SSE endpoint unreachable');
      });

      final sse = CrmSseClient(
        httpClient: failingClient,
        onEvent: (_) {},
        onLog: (metric, _) => metrics.add(metric),
      );

      unawaited(sse.start());
      // Allow _connectLoop to catch disconnect and enter _waitBackoff (1000ms timer).
      await tester.pump(const Duration(milliseconds: 20));
      expect(metrics, contains('crm_realtime_reconnect'));
      // Immediately stop() BEFORE the 1000ms timer fires — widget test teardown asserts zero pending timers!
      await sse.stop();
      await tester.pump();
    });
  });
}
