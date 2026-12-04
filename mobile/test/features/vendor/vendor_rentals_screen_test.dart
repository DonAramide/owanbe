import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:owambe/features/vendor/providers/vendor_providers.dart';
import 'package:owambe/features/vendor/screens/vendor_rentals_screen.dart';
import 'package:owambe/portals/customer/models/rentals_models.dart';
import 'package:owambe/portals/customer/providers/rentals_providers.dart';

class _FakeRentalsApi extends RentalsApi {
  _FakeRentalsApi({
    this.inventory = const [],
    this.bookings = const [],
  });

  final List<RentalCatalogItem> inventory;
  final List<RentalBooking> bookings;
  final List<String> actions = [];

  @override
  Future<({List<RentalCatalogItem> items, List<RentalBlackout> blackouts})> fetchVendorInventory(
    String vendorId,
  ) async {
    return (items: inventory, blackouts: <RentalBlackout>[]);
  }

  @override
  Future<List<RentalBooking>> fetchVendorBookings(String vendorId) async {
    return bookings;
  }

  @override
  Future<RentalBooking> vendorAction(
    String vendorId,
    String bookingId,
    String action, [
    Map<String, dynamic>? body,
  ]) async {
    actions.add('$vendorId|$bookingId|$action');
    final match = bookings.firstWhere((b) => b.id == bookingId);
    return RentalBooking(
      id: match.id,
      eventId: match.eventId,
      eventTitle: match.eventTitle,
      vendorId: match.vendorId,
      vendorName: match.vendorName,
      catalogItemId: match.catalogItemId,
      itemName: match.itemName,
      categorySlug: match.categorySlug,
      requesterName: match.requesterName,
      quantityRequested: match.quantityRequested,
      quantityApproved: action == 'approve' ? match.quantityRequested : match.quantityApproved,
      counterQuantity: match.counterQuantity,
      status: switch (action) {
        'approve' => 'approved',
        'decline' => 'declined',
        'deliver' => 'delivered',
        'return' => 'returned',
        'counter' => 'countered',
        _ => match.status,
      },
      rentalFeeMinor: match.rentalFeeMinor,
      depositMinor: match.depositMinor,
      createdAt: match.createdAt,
      buyerKind: match.buyerKind,
      buyerVendorId: match.buyerVendorId,
    );
  }
}

RentalCatalogItem _item() => const RentalCatalogItem(
      id: 'item-1',
      vendorId: 'vendor-1',
      vendorName: 'Seller Co',
      categorySlug: 'sound-systems',
      name: 'Lab Sound System Package',
      description: 'Test',
      totalQuantity: 1,
      availableQuantity: 1,
      reservedQuantity: 0,
      rentalFeeMinor: 5000000,
      depositMinor: 1000000,
      active: true,
      isPackage: true,
    );

RentalBooking _booking({String status = 'pending'}) => RentalBooking(
      id: 'booking-1',
      eventId: 'event-1',
      eventTitle: 'TEST DATE',
      vendorId: 'vendor-1',
      vendorName: 'Seller Co',
      catalogItemId: 'item-1',
      itemName: 'Lab Sound System Package',
      categorySlug: 'sound-systems',
      requesterName: 'Buyer',
      quantityRequested: 1,
      status: status,
      rentalFeeMinor: 5000000,
      depositMinor: 1000000,
      createdAt: DateTime.utc(2026, 11, 26),
      buyerKind: 'vendor',
      buyerVendorId: 'buyer-vendor-1',
    );

void main() {
  testWidgets('empty inventory and bookings show empty states', (tester) async {
    final api = _FakeRentalsApi();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          canonicalVendorIdProvider.overrideWith((ref) async => 'vendor-1'),
          rentalsApiProvider.overrideWithValue(api),
        ],
        child: const MaterialApp(home: VendorRentalsScreen()),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('No rental inventory yet'), findsOneWidget);
    await tester.tap(find.text('Bookings'));
    await tester.pumpAndSettle();
    expect(find.text('No incoming rental bookings'), findsOneWidget);
  });

  testWidgets('populated inventory and pending booking with Approve', (tester) async {
    final api = _FakeRentalsApi(inventory: [_item()], bookings: [_booking()]);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          canonicalVendorIdProvider.overrideWith((ref) async => 'vendor-1'),
          rentalsApiProvider.overrideWithValue(api),
        ],
        child: const MaterialApp(home: VendorRentalsScreen()),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Lab Sound System Package'), findsWidgets);
    expect(find.textContaining('Avail 1'), findsOneWidget);

    await tester.tap(find.text('Bookings'));
    await tester.pumpAndSettle();
    expect(find.text('Approve'), findsOneWidget);
    expect(find.text('PENDING'), findsOneWidget);

    await tester.tap(find.text('Approve'));
    await tester.pumpAndSettle();
    expect(api.actions, contains('vendor-1|booking-1|approve'));
  });
}
