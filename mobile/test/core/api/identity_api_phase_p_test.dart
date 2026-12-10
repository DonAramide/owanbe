import 'dart:convert';

import 'package:flutter_dotenv/flutter_dotenv.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:owambe/core/api/identity_api.dart';

Future<Map<String, String>> _headers({
  String? tenantId,
  bool json = true,
  bool refreshIfNeeded = false,
}) async =>
    <String, String>{
      'Accept': 'application/json',
      'Authorization': 'Bearer test-jwt-phase-p',
      'X-Tenant-Id': tenantId ?? '00000000-0000-4000-8000-000000000001',
      if (json) 'Content-Type': 'application/json',
    };

http.Response _json(Object body, [int status = 200]) => http.Response(
      jsonEncode(body),
      status,
      headers: const {'content-type': 'application/json; charset=utf-8'},
    );

void main() {
  setUp(() {
    dotenv.testLoad(fileInput: 'OWANBE_API_BASE=http://localhost:8080/v1\nCRM_REALTIME_SSE=false');
  });

  group('O1 public lookup parser', () {
    test('parses event cards and ignores leaked ticketCode/id if present', () {
      final card = TicketInvitationSummary.fromJson({
        'id': 'entitlement-secret',
        'ticketCode': 'TKT-SECRET',
        'entitlementId': 'also-secret',
        'tierName': 'VIP',
        'eventId': 'event-1',
        'eventTitle': 'Owambe Night',
        'eventCity': 'Lagos',
        'eventVenue': 'Eko Hotel',
        'startsAt': '2026-06-01T18:00:00.000Z',
        'status': 'issued',
      });
      expect(card.eventId, 'event-1');
      expect(card.eventTitle, 'Owambe Night');
      expect(card.tierName, 'VIP');
      expect(() => (card as dynamic).ticketCode, throwsA(isA<NoSuchMethodError>()));
      expect(() => (card as dynamic).id, throwsA(isA<NoSuchMethodError>()));
    });

    test('lookupInvitations succeeds without credential fields', () async {
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient((req) async {
          expect(req.url.path, contains('public/ticket-invitations/lookup'));
          expect(req.headers['Authorization'], 'Bearer test-jwt-phase-p');
          return _json({
            'items': [
              {
                'tierName': 'GA',
                'eventId': 'event-9',
                'eventTitle': 'Dinner',
                'eventCity': 'Abuja',
                'eventVenue': 'Transcorp',
                'startsAt': '2026-07-01T19:00:00.000Z',
                'status': 'issued',
              },
            ],
          });
        }),
      );
      final items = await api.lookupInvitations(email: 'guest@example.test');
      expect(items, hasLength(1));
      expect(items.single.eventId, 'event-9');
      expect(items.single.eventTitle, 'Dinner');
    });
  });

  group('O4 metadataSync observability', () {
    test('inspectMetadataSync recognizes synced, deferred, skipped', () {
      expect(
        inspectMetadataSync({
          'metadataSync': {'status': 'synced'},
        }),
        MetadataSyncClientStatus.synced,
      );
      expect(
        inspectMetadataSync({
          'metadataSync': {'status': 'deferred'},
        }),
        MetadataSyncClientStatus.deferred,
      );
      expect(
        inspectMetadataSync({
          'metadataSync': {'status': 'skipped'},
        }),
        MetadataSyncClientStatus.skipped,
      );
    });

    test('inspectMetadataSync treats missing and unknown as non-fatal', () {
      expect(inspectMetadataSync(null), MetadataSyncClientStatus.absent);
      expect(inspectMetadataSync(<String, dynamic>{}), MetadataSyncClientStatus.absent);
      expect(
        inspectMetadataSync({
          'metadataSync': {'status': 'exhausted'},
        }),
        MetadataSyncClientStatus.unrecognized,
      );
      expect(
        inspectMetadataSync({'metadataSync': 'deferred'}),
        MetadataSyncClientStatus.unrecognized,
      );
    });

    test('completeOnboarding succeeds on 200 deferred without retry', () async {
      var calls = 0;
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient((req) async {
          calls += 1;
          expect(req.url.path, contains('auth/complete-onboarding'));
          return _json({
            'onboardingComplete': true,
            'metadataSync': {'status': 'deferred', 'code': 'METADATA_SYNC_DEFERRED'},
          });
        }),
      );
      await api.completeOnboarding(workspace: 'vendor');
      expect(calls, 1);
    });

    test('activateWorkspace succeeds on 200 deferred and does not retry', () async {
      var calls = 0;
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient((req) async {
          calls += 1;
          return _json({
            'workspace': 'organizer',
            'status': 'in_progress',
            'roles': ['organizer'],
            'metadataSync': {'status': 'deferred'},
          });
        }),
      );
      final body = await api.activateWorkspace(workspace: 'organizer');
      expect(body['workspace'], 'organizer');
      expect(calls, 1);
    });

    test('completeOnboarding succeeds when metadataSync is absent', () async {
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient((_) async => _json({'onboardingComplete': true})),
      );
      await api.completeOnboarding();
    });

    test('completeOnboarding succeeds for synced and skipped', () async {
      final statuses = ['synced', 'skipped'];
      for (final status in statuses) {
        final api = IdentityApi(
          authorizedHeadersLoader: _headers,
          client: MockClient(
            (_) async => _json({
              'onboardingComplete': true,
              'metadataSync': {'status': status},
            }),
          ),
        );
        await api.completeOnboarding(workspace: 'client');
      }
    });

    test('HTTP 400 still fails independently of metadataSync', () async {
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient(
          (_) async => _json({'code': 'BAD_REQUEST', 'message': 'nope'}, 400),
        ),
      );
      await expectLater(
        api.completeOnboarding(),
        throwsA(isA<IdentityApiException>().having((e) => e.code, 'code', 'BAD_REQUEST')),
      );
    });
  });
}
