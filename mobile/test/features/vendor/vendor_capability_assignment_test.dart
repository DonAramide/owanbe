import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:owambe/core/api/vendor_offerings_api.dart';
import 'package:owambe/features/vendor/utils/vendor_capability_assignment.dart';
import 'package:owambe/features/vendor/widgets/vendor_offerings_capability_empty_state.dart';

class _FakeOfferingsApi extends VendorOfferingsApi {
  _FakeOfferingsApi({
    this.putCapsError,
    this.persistDropKeys = const {},
  }) : super(http.Client());

  Object? putCapsError;
  Set<String> persistDropKeys;

  List<String>? lastPutCaps;
  List<String>? lastPutCats;
  int putCapsCalls = 0;
  int getConfigCalls = 0;

  Set<String> storedCaps = {};
  List<String> storedCats = [];

  @override
  Future<void> putCapabilities(String vendorId, List<String> capabilityKeys) async {
    putCapsCalls++;
    if (putCapsError != null) throw putCapsError!;
    lastPutCaps = List<String>.from(capabilityKeys);
    storedCaps = {...capabilityKeys};
  }

  @override
  Future<void> putCategories(String vendorId, List<String> categoryIds) async {
    lastPutCats = List<String>.from(categoryIds);
    storedCats = List<String>.from(categoryIds);
  }

  @override
  Future<Map<String, dynamic>> getConfig(String vendorId) async {
    getConfigCalls++;
    return {
      'capabilityKeys': [
        for (final k in storedCaps)
          if (!persistDropKeys.contains(k)) k,
      ],
      'categories': [
        for (final id in storedCats) {'id': id},
      ],
    };
  }
}

void main() {
  group('toggleVendorCapability (independent selection)', () {
    test('enabling RENTAL_PROVIDER keeps SERVICE_PROVIDER', () {
      final next = toggleVendorCapability(
        {kServiceProviderCapability},
        key: kRentalProviderCapability,
        selected: true,
      );
      expect(next, {kServiceProviderCapability, kRentalProviderCapability});
    });

    test('disabling SERVICE_PROVIDER keeps RENTAL_PROVIDER', () {
      final next = toggleVendorCapability(
        {kServiceProviderCapability, kRentalProviderCapability},
        key: kServiceProviderCapability,
        selected: false,
      );
      expect(next, {kRentalProviderCapability});
    });

    test('payload preserves both keys sorted', () {
      expect(
        capabilityKeysPayload({kRentalProviderCapability, kServiceProviderCapability}),
        [kRentalProviderCapability, kServiceProviderCapability],
      );
    });
  });

  group('assignAndVerifyVendorCapabilities', () {
    test('successful assignment persists and verifies both capabilities', () async {
      final api = _FakeOfferingsApi();
      final config = await assignAndVerifyVendorCapabilities(
        api: api,
        vendorId: 'vendor-1',
        capabilityKeys: {kServiceProviderCapability, kRentalProviderCapability},
        categoryIds: ['svc-cat', 'rent-cat'],
      );

      expect(api.putCapsCalls, 1);
      expect(api.lastPutCaps, [kRentalProviderCapability, kServiceProviderCapability]);
      expect(api.getConfigCalls, 1);
      expect(offeringsConfigHasService(config), isTrue);
      expect(offeringsConfigHasRental(config), isTrue);
    });

    test('failed putCapabilities surfaces error (not swallowed)', () async {
      final api = _FakeOfferingsApi(
        putCapsError: VendorOfferingsApiException('CAPABILITY_INACTIVE'),
      );

      await expectLater(
        () => assignAndVerifyVendorCapabilities(
          api: api,
          vendorId: 'vendor-1',
          capabilityKeys: {kServiceProviderCapability},
          categoryIds: const ['svc-cat'],
        ),
        throwsA(
          isA<VendorOfferingsApiException>().having(
            (e) => e.message,
            'message',
            contains('CAPABILITY_INACTIVE'),
          ),
        ),
      );
      expect(api.getConfigCalls, 0);
    });

    test('persistence mismatch after put throws clear error', () async {
      final api = _FakeOfferingsApi(persistDropKeys: {kRentalProviderCapability});

      await expectLater(
        () => assignAndVerifyVendorCapabilities(
          api: api,
          vendorId: 'vendor-1',
          capabilityKeys: {kServiceProviderCapability, kRentalProviderCapability},
          categoryIds: const [],
        ),
        throwsA(
          isA<VendorOfferingsApiException>().having(
            (e) => e.message,
            'message',
            contains('did not persist'),
          ),
        ),
      );
    });

    test('empty vendor id fails before network', () async {
      final api = _FakeOfferingsApi();
      await expectLater(
        () => assignAndVerifyVendorCapabilities(
          api: api,
          vendorId: '  ',
          capabilityKeys: {kServiceProviderCapability},
          categoryIds: const [],
        ),
        throwsA(isA<VendorOfferingsApiException>()),
      );
      expect(api.putCapsCalls, 0);
    });

    test('requireAtLeastOne blocks empty onboarding payload', () async {
      final api = _FakeOfferingsApi();
      await expectLater(
        () => assignAndVerifyVendorCapabilities(
          api: api,
          vendorId: 'vendor-1',
          capabilityKeys: const [],
          categoryIds: const [],
        ),
        throwsA(
          isA<VendorOfferingsApiException>().having(
            (e) => e.message,
            'message',
            contains('at least one business type'),
          ),
        ),
      );
    });

    test('adding rental to existing service puts full independent set', () async {
      final api = _FakeOfferingsApi()..storedCaps = {kServiceProviderCapability};
      final draft = toggleVendorCapability(
        {kServiceProviderCapability},
        key: kRentalProviderCapability,
        selected: true,
      );
      await assignAndVerifyVendorCapabilities(
        api: api,
        vendorId: 'vendor-1',
        capabilityKeys: draft,
        categoryIds: const ['r1'],
        requireAtLeastOne: false,
      );
      expect(api.lastPutCaps, [kRentalProviderCapability, kServiceProviderCapability]);
    });
  });

  group('buyer marketplace independence', () {
    test('empty seller capabilities still allow buyer marketplace path', () {
      expect(canAccessVendorBuyerMarketplace(capabilityKeys: const []), isTrue);
      expect(canAccessVendorBuyerMarketplace(capabilityKeys: const [kRentalProviderCapability]), isTrue);
      expect(kVendorBuyerMarketplacePath, contains('vendorBuyer=1'));
    });
  });

  group('VendorOfferingsCapabilityEmptyState', () {
    testWidgets('empty state CTA invokes enable capabilities action', (tester) async {
      var tapped = false;
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: VendorOfferingsCapabilityEmptyState(
              onEnableCapabilities: () => tapped = true,
            ),
          ),
        ),
      );

      expect(find.textContaining('No seller capabilities yet'), findsOneWidget);
      expect(find.text('Enable Service / Rental Provider'), findsOneWidget);
      await tester.tap(find.text('Enable Service / Rental Provider'));
      await tester.pump();
      expect(tapped, isTrue);
    });
  });
}
