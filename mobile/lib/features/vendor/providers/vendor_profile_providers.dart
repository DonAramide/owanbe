import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import '../../../core/api/event_config_api.dart';
import '../../../core/api/owanbe_api_auth.dart';
import '../../../core/api/owambe_http_client.dart';
import '../../../core/api/persistence_providers.dart';
import '../../../core/api/vendor_offerings_api.dart';
import '../../../core/providers/silent_refresh.dart';
import '../../../portals/customer/providers/vendor_crm_providers.dart';
import '../../../profile/profile.dart';
import '../data/vendor_profile_repository.dart';
import '../models/vendor_workspace_profile.dart';

final vendorProfileRepositoryProvider = Provider<VendorProfileRepositoryImpl>((ref) {
  return VendorProfileRepositoryImpl(ref.watch(identityApiProvider));
});

final vendorProfileMediaUploaderProvider = Provider<ProfileMediaUploader>((ref) {
  return ProfileMediaUploader(ref.watch(mediaApiProvider));
});

final eventConfigApiProvider = Provider<EventConfigApi>((ref) {
  return EventConfigApi(createOwambeHttpClient());
});

final vendorOfferingsApiProvider = Provider<VendorOfferingsApi>((ref) {
  return VendorOfferingsApi(createOwambeHttpClient());
});

/// Ensures a fresh Bearer token before long vendor onboarding writes.
final vendorAuthTokenGuardProvider = Provider<Future<void> Function()>((ref) {
  return () async {
    await OwambeApiAuth.ensureFreshAccessToken();
  };
});

/// Syncs non-personal vendor business metadata to Supabase user attributes.
final vendorAuthMetadataUpdaterProvider =
    Provider<Future<void> Function(Map<String, dynamic>)>((ref) {
  return (data) async {
    await Supabase.instance.client.auth.updateUser(UserAttributes(data: data));
  };
});

/// Admin capability catalogue for Vendor Services & Availability.
/// Soft-polls via existing CRM live tick (invalidateSelf — no shell rebuild).
final vendorCapabilityCatalogueProvider =
    FutureProvider.autoDispose<List<VendorCategoryConfig>>((ref) async {
  refreshOnAsyncTick(ref, vendorCrmLiveTickProvider);
  return ref.watch(eventConfigApiProvider).listVendorCategories();
});

final vendorWorkspaceProfileProvider =
    FutureProvider.autoDispose<VendorWorkspaceProfile>((ref) async {
  refreshOnAsyncTick(ref, vendorCrmLiveTickProvider);
  return ref.watch(vendorProfileRepositoryProvider).fetch();
});
