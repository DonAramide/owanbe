import '../../auth/user_role.dart';
import '../identity/workspace_models.dart';
import '../portals/customer/router/event_route_registry.dart';
import 'portal_routes.dart';

/// Owanbe 2.0 experience routing — hub-first for Customer; Control Tower for Admin.
abstract final class ExperienceRoutes {
  static const hub = '/hub';
  /// Workspace selection ("Join Owanbe As") — child route of [hub] so back returns to the Hub.
  static const joinWorkspace = '/hub/join';
  /// Public marketing / discovery homepage (OEFA Phase 1).
  ///
  /// Must NOT be `/home` — that path is reserved by [EventRouteRegistry.home]
  /// for the authenticated Organizer Event OS shell.
  static const publicHome = '/welcome';
  static const marketplace = '/marketplace';
  static const planEvent = '/plan';
  static const experienceAttendee = '/experiences/attendee';
  static const experienceOrganizer = '/experiences/organizer';
  static const experienceVendor = '/experiences/vendor';
  static const forOrganizers = '/for-organizers';
  static const forVendors = '/for-vendors';
  static const howItWorks = '/how-it-works';
  static const about = '/about';
  static const help = '/help';
  static const contact = '/contact';
  static const pricing = '/pricing';
  static const privacy = '/privacy';
  static const terms = '/terms';
  /// First-time Universal Owanbe Profile (shared personal identity, once per account).
  static const universalProfileOnboarding = '/onboarding/profile';
  /// Customer Flutter login (Unified Identity customer entry).
  static const auth = '/auth';
  /// Customer password-reset request. Public while logged out.
  static const forgotPassword = '/auth/forgot-password';
  /// Customer new-password screen. Reachable only in recovery mode.
  static const passwordRecovery = '/auth/recovery';
  /// Admin Flutter login — never reused by Customer Flutter.
  static const adminAuth = '/auth/admin';
  /// Admin Flutter landing — Super Admin dashboard.
  static const adminHome = '/super-admin';
  /// Startup connectivity / configuration diagnostics (blocks login until healthy).
  static const supabaseDiagnostics = '/diagnostics/supabase';

  static String activateFor(ExperienceWorkspace ws) => switch (ws) {
        ExperienceWorkspace.attendee => '/activate/attendee',
        ExperienceWorkspace.organizer => '/activate/organizer',
        ExperienceWorkspace.vendor => '/activate/vendor',
      };

  static String workspaceHomeFor(ExperienceWorkspace ws) => switch (ws) {
        ExperienceWorkspace.attendee => '/attendee',
        ExperienceWorkspace.organizer => '/organizer',
        ExperienceWorkspace.vendor => '/vendor',
      };

  static String onboardingFor(ExperienceWorkspace ws) => switch (ws) {
        ExperienceWorkspace.attendee => '/attendee/onboarding',
        ExperienceWorkspace.organizer => '/organizer/onboarding',
        ExperienceWorkspace.vendor => '/vendor/onboarding',
      };

  static ExperienceWorkspace? workspaceFromPath(String location) {
    if (location.startsWith('/attendee')) return ExperienceWorkspace.attendee;
    if (location.startsWith('/organizer') ||
        EventRouteRegistry.isOrganizerWorkspacePath(location)) {
      return ExperienceWorkspace.organizer;
    }
    if (location.startsWith('/vendor')) return ExperienceWorkspace.vendor;
    return null;
  }

  static bool isHubPath(String location) =>
      location == hub || location == joinWorkspace || location == '/platform/home';

  static bool isUniversalProfilePath(String location) =>
      location == universalProfileOnboarding;

  static bool isAuthPath(String location) =>
      location == auth || location == adminAuth;

  static bool isCustomerAuthPath(String location) => location == auth;

  static bool isAdminAuthPath(String location) => location == adminAuth;

  static bool isAdminHomePath(String location) =>
      location == adminHome ||
      location.startsWith('/super-admin') ||
      location.startsWith('/admin');

  static bool isActivationPath(String location) =>
      location.startsWith('/activate/');

  static bool isPublicPath(String location) {
    if (PortalRoutes.isPublicPath(location)) return true;
    if (location == '/walkthrough') return true;
    if (location == supabaseDiagnostics) return true;
    if (location == publicHome ||
        location == marketplace ||
        location == planEvent ||
        location == experienceAttendee ||
        location == experienceOrganizer ||
        location == experienceVendor ||
        location == forOrganizers ||
        location == forVendors ||
        location == howItWorks ||
        location == about ||
        location == help ||
        location == contact ||
        location == pricing ||
        location == privacy ||
        location == terms) {
      return true;
    }
    return false;
  }

  static bool isDiagnosticsPath(String location) =>
      location == supabaseDiagnostics;

  /// Legacy customer portal auth paths — redirect to Customer `/auth` (not Admin).
  static bool isLegacyPortalAuthPath(String location) =>
      location == '/auth/attendee' ||
      location == '/auth/organizer' ||
      location == '/auth/vendor' ||
      location == '/portal-gate';
}

extension ExperienceWorkspaceLegacy on ExperienceWorkspace {
  UserRole get legacyRole => userRole;
}
