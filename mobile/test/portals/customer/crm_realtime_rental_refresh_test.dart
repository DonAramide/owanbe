import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:owambe/core/api/crm_sse_client.dart';
import 'package:owambe/portals/customer/providers/crm_realtime_providers.dart';
import 'package:owambe/portals/customer/providers/rentals_providers.dart';

CrmRealtimeEnvelope _envelope({
  required String resourceType,
  String type = 'rental_booking_incoming',
  String id = 'booking-1',
}) {
  return CrmRealtimeEnvelope.fromJson({
    'eventId': 'evt-$id-$resourceType',
    'type': type,
    'tenantId': 't1',
    'resource': {'type': resourceType, 'id': id},
    'updatedAt': '2026-11-26T10:00:00.000Z',
    'dedupeKey': '$resourceType:$id:$type',
    'occurredAt': '2026-11-26T10:00:00.000Z',
    'meta': {'eventId': 'event-1', 'bookingStatus': 'pending'},
  });
}

void main() {
  group('CrmRealtimeEnvelope rental_booking', () {
    test('parses resource.type=rental_booking', () {
      final env = _envelope(resourceType: 'rental_booking');
      expect(env.resourceType, 'rental_booking');
      expect(env.resourceId, 'booking-1');
      expect(env.type, 'rental_booking_incoming');
    });
  });

  group('dispatchCrmRealtimeRefresh', () {
    test('rental_booking invokes onRentalBooking only', () {
      var rental = 0;
      var other = 0;
      dispatchCrmRealtimeRefresh(
        _envelope(resourceType: 'rental_booking'),
        onRentalBooking: () => rental++,
        onOther: () => other++,
      );
      expect(rental, 1);
      expect(other, 0);
    });

    test('vendor_request invokes onOther only', () {
      var rental = 0;
      var other = 0;
      dispatchCrmRealtimeRefresh(
        _envelope(resourceType: 'vendor_request', type: 'vendor_request_incoming', id: 'r1'),
        onRentalBooking: () => rental++,
        onOther: () => other++,
      );
      expect(rental, 0);
      expect(other, 1);
    });
  });

  group('refreshRentals', () {
    test('increments rentalsRefreshProvider', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);
      expect(container.read(rentalsRefreshProvider), 0);
      refreshRentals(container);
      expect(container.read(rentalsRefreshProvider), 1);
      refreshRentals(container);
      expect(container.read(rentalsRefreshProvider), 2);
    });
  });
}
