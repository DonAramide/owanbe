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
      'Authorization': 'Bearer test-jwt-phase-s',
      'X-Tenant-Id': tenantId ?? '11111111-1111-4111-8111-111111111111',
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

  group('R1-A authenticated lookup client', () {
    test('sends authorized headers and omits door credentials from the parser', () async {
      late http.Request captured;
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient((req) async {
          captured = req;
          return _json({
            'items': [
              {
                'id': 'secret-id',
                'ticketCode': 'TKT-SECRET',
                'tierName': 'GA',
                'eventId': 'event-s',
                'eventTitle': 'Dinner',
                'eventCity': 'Lagos',
                'eventVenue': 'Eko',
                'startsAt': '2026-07-01T19:00:00.000Z',
                'status': 'issued',
              },
            ],
          });
        }),
      );
      final items = await api.lookupInvitations();
      expect(captured.headers['Authorization'], 'Bearer test-jwt-phase-s');
      expect(captured.headers['X-Tenant-Id'], isNotEmpty);
      expect(jsonDecode(captured.body), isEmpty);
      expect(items, hasLength(1));
      expect(items.single.eventId, 'event-s');
      expect(() => (items.single as dynamic).ticketCode, throwsA(isA<NoSuchMethodError>()));
    });

    test('missing/expired authentication surfaces AUTH_REQUIRED / 401', () async {
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient(
          (_) async => _json({'code': 'AUTH_REQUIRED', 'message': 'Bearer token required'}, 401),
        ),
      );
      await expectLater(
        api.lookupInvitations(),
        throwsA(
          isA<IdentityApiException>()
              .having((e) => e.code, 'code', 'AUTH_REQUIRED')
              .having((e) => e.isUnauthorized, 'isUnauthorized', isTrue),
        ),
      );
    });

    test('contact mismatch surfaces 403 ENTITLEMENT_CONTACT_MISMATCH', () async {
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient(
          (_) async => _json(
            {'code': 'ENTITLEMENT_CONTACT_MISMATCH', 'message': 'must match'},
            403,
          ),
        ),
      );
      await expectLater(
        api.lookupInvitations(email: 'victim@example.test'),
        throwsA(
          isA<IdentityApiException>()
              .having((e) => e.code, 'code', 'ENTITLEMENT_CONTACT_MISMATCH')
              .having((e) => e.isForbidden, 'isForbidden', isTrue),
        ),
      );
    });

    test('legitimate attendee results parse event cards', () async {
      final api = IdentityApi(
        authorizedHeadersLoader: _headers,
        client: MockClient(
          (_) async => _json({
            'items': [
              {
                'tierName': 'VIP',
                'eventId': 'evt-1',
                'eventTitle': 'Owambe Night',
                'eventCity': 'Lagos',
                'eventVenue': 'Eko Hotel',
                'startsAt': '2026-06-01T18:00:00.000Z',
                'status': 'issued',
              },
              {
                'tierName': 'GA',
                'eventId': 'evt-1',
                'eventTitle': 'Owambe Night',
                'eventCity': 'Lagos',
                'eventVenue': 'Eko Hotel',
                'startsAt': '2026-06-01T18:00:00.000Z',
                'status': 'issued',
              },
            ],
          }),
        ),
      );
      final items = await api.lookupInvitations();
      expect(items.map((e) => e.eventId).toSet(), {'evt-1'});
      expect(items.first.eventTitle, 'Owambe Night');
    });
  });
}
