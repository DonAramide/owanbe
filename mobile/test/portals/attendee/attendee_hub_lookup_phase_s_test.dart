import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:owambe/auth/auth_notifier.dart';
import 'package:owambe/auth/auth_session.dart';
import 'package:owambe/auth/user_role.dart';
import 'package:owambe/core/api/identity_api.dart';
import 'package:owambe/core/api/persistence_providers.dart';
import 'package:owambe/features/public/models/public_models.dart';
import 'package:owambe/features/public/providers/attendee_events_provider.dart';
import 'package:owambe/portals/attendee/providers/attendee_hub_providers.dart';
import 'package:owambe/portals/customer/models/home_hub_models.dart';

class _HubAuth extends AuthNotifier {
  _HubAuth(this._session);
  final AuthSession? _session;
  @override
  AuthSession? build() => _session;
}

class _RecordingLookupApi extends IdentityApi {
  _RecordingLookupApi({this.items = const [], this.error})
      : super(
          authorizedHeadersLoader: ({
            String? tenantId,
            bool json = true,
            bool refreshIfNeeded = false,
          }) async =>
              <String, String>{
            'Accept': 'application/json',
            'Authorization': 'Bearer test-jwt-phase-s',
            'X-Tenant-Id': tenantId ?? '11111111-1111-4111-8111-111111111111',
            if (json) 'Content-Type': 'application/json',
          },
          client: MockClient((_) async => http.Response('unused', 500)),
        );

  final List<TicketInvitationSummary> items;
  final Object? error;
  int calls = 0;
  String? lastEmail;
  String? lastPhone;

  @override
  Future<List<TicketInvitationSummary>> lookupInvitations({
    String? email,
    String? phone,
  }) async {
    calls += 1;
    lastEmail = email;
    lastPhone = phone;
    final thrown = error;
    if (thrown != null) {
      if (thrown is Exception) throw thrown;
      throw Exception(thrown.toString());
    }
    return items;
  }
}

AttendeeTicket _owned(String eventId) => AttendeeTicket(
      id: 't-$eventId',
      eventId: eventId,
      eventTitle: 'Owned',
      tierName: 'GA',
      venue: 'Hall',
      city: 'Lagos',
      startsAt: DateTime.parse('2026-06-01T18:00:00.000Z'),
      qrPayload: 'qr',
      purchasedAt: DateTime.parse('2026-01-01T00:00:00.000Z'),
    );

TicketInvitationSummary _card(String eventId, {String title = 'Night'}) => TicketInvitationSummary(
      tierName: 'VIP',
      eventId: eventId,
      eventTitle: title,
      eventCity: 'Lagos',
      eventVenue: 'Eko Hotel',
      startsAt: DateTime.parse('2026-06-01T18:00:00.000Z'),
      status: 'issued',
    );

const _session = AuthSession(
  userId: 'u-attendee',
  displayName: 'Ada',
  email: 'ada@owanbe.test',
  role: UserRole.client,
  roles: ['client'],
);

void main() {
  ProviderContainer container({
    AuthSession? session = _session,
    required _RecordingLookupApi api,
    List<AttendeeTicket> owned = const [],
  }) {
    return ProviderContainer(
      overrides: [
        authSessionProvider.overrideWith(() => _HubAuth(session)),
        identityApiProvider.overrideWithValue(api),
        attendeeTicketsSyncProvider.overrideWith((ref) async => owned),
      ],
    );
  }

  test('signed-in attendee receives authenticated lookup cards and de-dupes owned events', () async {
    final api = _RecordingLookupApi(items: [_card('evt-pending'), _card('evt-owned')]);
    final c = container(api: api, owned: [_owned('evt-owned')]);
    addTearDown(c.dispose);
    final cards = await c.read(attendeePendingTicketInvitationsProvider.future);
    expect(api.calls, 1);
    expect(api.lastEmail, isNull);
    expect(api.lastPhone, isNull);
    expect(cards.map((e) => e.eventId).toList(), ['evt-pending']);
    expect(cards.single.eventTitle, 'Night');
    expect(cards.single.kind, CustomerInvitationKind.ticket);
  });

  test('signed-out attendee does not call lookup', () async {
    final api = _RecordingLookupApi(items: [_card('evt-1')]);
    final c = container(session: null, api: api);
    addTearDown(c.dispose);
    final cards = await c.read(attendeePendingTicketInvitationsProvider.future);
    expect(api.calls, 0);
    expect(cards, isEmpty);
  });

  test('401 does not present false attendance results', () async {
    final api = _RecordingLookupApi(
      error: IdentityApiException(code: 'AUTH_REQUIRED', message: 'Bearer token required'),
    );
    final c = container(api: api);
    addTearDown(c.dispose);
    final cards = await c.read(attendeePendingTicketInvitationsProvider.future);
    expect(cards, isEmpty);
  });

  test('expired token INVALID_TOKEN does not present false attendance', () async {
    final api = _RecordingLookupApi(
      error: IdentityApiException(code: 'INVALID_TOKEN', message: 'Invalid or expired token'),
    );
    final c = container(api: api);
    addTearDown(c.dispose);
    expect(await c.read(attendeePendingTicketInvitationsProvider.future), isEmpty);
  });

  test('403 contact mismatch does not present false attendance results', () async {
    final api = _RecordingLookupApi(
      error: IdentityApiException(code: 'ENTITLEMENT_CONTACT_MISMATCH', message: 'must match'),
    );
    final c = container(api: api);
    addTearDown(c.dispose);
    expect(await c.read(attendeePendingTicketInvitationsProvider.future), isEmpty);
  });
}
