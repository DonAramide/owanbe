import 'user_identity.dart';
import 'workspace_models.dart';
import '../router/experience_routes.dart';

/// Workspace lifecycle — enter, restore, and post-auth routing (Owanbe 2.0 Phase 3).
abstract final class WorkspaceLifecycle {
  /// Whether the account still has to complete the shared Universal Owanbe Profile.
  ///
  /// True only for a first-time account: universal profile incomplete AND no workspace is
  /// already active. Returning users with an active workspace are never blocked, and completing
  /// the universal profile never activates a workspace (workspace status is independent).
  static bool needsUniversalProfile(OwanbeUserIdentity? identity) {
    if (identity == null) return false;
    if (identity.onboardingComplete) return false;
    final states = identity.workspaces;
    // Workspace states failed to load while roles exist — do not trap a returning user.
    if (states.isEmpty && identity.roles.isNotEmpty) return false;
    if (states.any((w) => w.status == WorkspaceStatus.active)) return false;
    // Fully suspended account — nothing to onboard into.
    if (states.isNotEmpty && states.every((w) => w.status == WorkspaceStatus.suspended)) {
      return false;
    }
    return true;
  }

  /// Single post-auth routing decision (sign-in, cold start, auth/walkthrough redirects).
  ///
  /// * first-time account (universal profile incomplete, nothing active) → `/onboarding/profile`
  /// * everyone else → Living Home hub (workspace selection / resume happens from the hub and
  ///   the per-workspace route guards, so incomplete workspaces resume their own onboarding)
  static String postLoginDestination(OwanbeUserIdentity? identity) {
    if (needsUniversalProfile(identity)) return ExperienceRoutes.universalProfileOnboarding;
    return ExperienceRoutes.hub;
  }

  /// Destination once the universal profile is complete: workspace selection for accounts with
  /// no active workspace yet, otherwise the Hub (existing workspace state is preserved).
  static String afterUniversalProfileDestination(OwanbeUserIdentity? identity) {
    final hasActive =
        identity?.workspaces.any((w) => w.status == WorkspaceStatus.active) ?? false;
    return hasActive ? ExperienceRoutes.hub : ExperienceRoutes.joinWorkspace;
  }

  /// Returns the workspace to restore after re-login, or null for launcher-only.
  static ExperienceWorkspace? restoreWorkspace(OwanbeUserIdentity identity) {
    final last = ExperienceWorkspace.fromApiCode(identity.lastActiveWorkspace);
    if (last != null && identity.canAccess(last)) return last;
    return identity.suggestedWorkspace;
  }

  /// Destination when opening a workspace from the launcher.
  static String launcherDestination({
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

  /// Whether the user may navigate directly into a workspace route.
  static bool canOpenWorkspaceRoute({
    required OwanbeUserIdentity identity,
    required ExperienceWorkspace workspace,
  }) {
    return identity.canEnter(workspace);
  }
}
