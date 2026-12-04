import '../../../core/api/vendor_offerings_api.dart';

/// Canonical seller capability keys (independent; either or both).
const kServiceProviderCapability = 'SERVICE_PROVIDER';
const kRentalProviderCapability = 'RENTAL_PROVIDER';

const kVendorBuyerMarketplacePath = '/vendors?vendorBuyer=1';

/// Buyer marketplace access must never depend on seller capability assignments.
bool canAccessVendorBuyerMarketplace({required Iterable<String> capabilityKeys}) {
  // capabilityKeys intentionally unused — seller posture is additive only.
  return true;
}

/// Toggle one capability without dropping others (independent selection).
Set<String> toggleVendorCapability(
  Set<String> current, {
  required String key,
  required bool selected,
}) {
  final next = {...current};
  if (selected) {
    next.add(key);
  } else {
    next.remove(key);
  }
  return next;
}

/// Full replacement payload for PUT business-capabilities (preserves both when present).
List<String> capabilityKeysPayload(Set<String> keys) {
  final out = keys
      .map((k) => k.trim())
      .where((k) => k == kServiceProviderCapability || k == kRentalProviderCapability)
      .toList()
    ..sort();
  return out;
}

bool offeringsConfigHasService(Map<String, dynamic> config) =>
    (config['capabilityKeys'] as List?)?.contains(kServiceProviderCapability) == true;

bool offeringsConfigHasRental(Map<String, dynamic> config) =>
    (config['capabilityKeys'] as List?)?.contains(kRentalProviderCapability) == true;

/// Persists capabilities + categories, then verifies keys round-trip via getConfig.
///
/// Throws [VendorOfferingsApiException] (or underlying API errors) on failure —
/// callers must surface the error and must not treat onboarding as complete.
Future<Map<String, dynamic>> assignAndVerifyVendorCapabilities({
  required VendorOfferingsApi api,
  required String vendorId,
  required Iterable<String> capabilityKeys,
  required Iterable<String> categoryIds,
  bool requireAtLeastOne = true,
}) async {
  final trimmedId = vendorId.trim();
  if (trimmedId.isEmpty) {
    throw VendorOfferingsApiException(
      'Could not resolve vendor identity to save Service Provider / Rental Provider capabilities.',
    );
  }

  final keys = capabilityKeysPayload({...capabilityKeys});
  if (requireAtLeastOne && keys.isEmpty) {
    throw VendorOfferingsApiException(
      'Select at least one business type (Service Provider and/or Rental Provider) before finishing.',
    );
  }

  final cats = [
    for (final id in categoryIds)
      if (id.trim().isNotEmpty) id.trim(),
  ];

  await api.putCapabilities(trimmedId, keys);
  await api.putCategories(trimmedId, cats);

  final config = await api.getConfig(trimmedId);
  final persisted = {
    for (final k in (config['capabilityKeys'] as List<dynamic>? ?? const [])) k.toString(),
  };

  for (final k in keys) {
    if (!persisted.contains(k)) {
      throw VendorOfferingsApiException(
        'Capability assignment did not persist ($k missing after save). '
        'Check the API, then retry Business Type selection.',
      );
    }
  }

  return config;
}
