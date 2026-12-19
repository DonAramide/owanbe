import 'package:flutter/foundation.dart';
import 'package:flutter_dotenv/flutter_dotenv.dart';

/// Phase 1 OEFA — environment feature flag for the public customer website.
///
/// Default: enabled on **web** when unset (public homepage entry); disabled on
/// mobile when unset (preserves existing mobile startup → walkthrough/auth).
abstract final class PublicWebsiteFlags {
  static const envKey = 'PUBLIC_WEBSITE_ENABLED';

  static bool get isEnabled {
    final raw = (dotenv.env[envKey] ?? '').trim().toLowerCase();
    if (raw == 'true' || raw == '1' || raw == 'yes') return true;
    if (raw == 'false' || raw == '0' || raw == 'no') return false;
    return kIsWeb;
  }

  /// Customer **web** public homepage entry (not admin binary, not mobile default).
  static bool get usePublicWebEntry => kIsWeb && isEnabled;
}
