import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../auth/auth_session.dart';
import '../identity/owanbe_identity_config.dart';
import '../identity/user_identity.dart';
import '../identity/workspace_lifecycle.dart';
import '../identity/workspace_models.dart';
import 'experience_routes.dart';
import 'portal_routes.dart';

/// Universal Owanbe Profile gate (sync — uses cached identity).
///
/// * First-time account (universal profile incomplete, no active workspace): any Hub /
///   workspace-selection / workspace / activation / auth landing → `/onboarding/profile`.
/// * Everyone else: `/onboarding/profile` → Hub (never shown again to returning users).
/// * Public routes (events, tickets, RSVP, checkout …) are never gated.
///
/// Returns null when no redirect is needed. Never redirects while identity is unknown
/// (loading/error), so it cannot loop or trap a user on a transient failure.
String? universalProfileRouteGuard({
  required String loc,
  required AuthSession? session,
  OwanbeUserIdentity? identity,
}) {
  if (!OwanbeIdentityConfig.identityV2 || session == null || identity == null) return null;

  final needs = WorkspaceLifecycle.needsUniversalProfile(identity);
  final onProfile = ExperienceRoutes.isUniversalProfilePath(loc);

  if (!needs) {
    return onProfile ? WorkspaceLifecycle.afterUniversalProfileDestination(identity) : null;
  }
  if (onProfile) return null;

  final gated = ExperienceRoutes.isHubPath(loc) ||
      ExperienceRoutes.workspaceFromPath(loc) != null ||
      ExperienceRoutes.isActivationPath(loc) ||
      ExperienceRoutes.isCustomerAuthPath(loc) ||
      ExperienceRoutes.isLegacyPortalAuthPath(loc) ||
      loc == '/walkthrough';
  return gated ? ExperienceRoutes.universalProfileOnboarding : null;
}

/// Workspace-aware route guards for Owanbe 2.0 (sync — uses cached identity).
String? experienceWorkspaceRouteGuard({
  required String loc,
  required AuthSession? session,
  OwanbeUserIdentity? identity,
}) {
  if (!OwanbeIdentityConfig.identityV2 || session == null) return null;

  final workspace = ExperienceRoutes.workspaceFromPath(loc);
  if (workspace == null) return null;

  if (ExperienceRoutes.isActivationPath(loc) || PortalRoutes.isOnboardingPath(loc)) {
    return null;
  }

  if (identity == null) return null;

  final state = identity.workspaceState(workspace);

  if (state.status == WorkspaceStatus.notActivated) {
    return ExperienceRoutes.activateFor(workspace);
  }

  if (state.status == WorkspaceStatus.inProgress && !PortalRoutes.isOnboardingPath(loc)) {
    return ExperienceRoutes.onboardingFor(workspace);
  }

  if (state.status == WorkspaceStatus.suspended) {
    return ExperienceRoutes.hub;
  }

  return null;
}

/// Post-auth destination for a workspace (onboarding vs home).
String resolveWorkspacePostAuthDestination({
  required ExperienceWorkspace workspace,
  required WorkspaceState state,
}) {
  return switch (state.status) {
    WorkspaceStatus.active => ExperienceRoutes.workspaceHomeFor(workspace),
    WorkspaceStatus.inProgress => ExperienceRoutes.onboardingFor(workspace),
    WorkspaceStatus.notActivated => ExperienceRoutes.activateFor(workspace),
    WorkspaceStatus.suspended => ExperienceRoutes.hub,
  };
}
