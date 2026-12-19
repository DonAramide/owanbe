import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../auth/auth_notifier.dart';
import '../../../auth/user_role.dart';
import '../../../identity/experience_navigation.dart';
import '../../../identity/workspace_models.dart';
import 'public_site_shell.dart';

/// Shared navigation helpers for the public marketplace shell.
mixin PublicShellActions {
  void openDiscover(BuildContext context) => context.go('/events');

  void openMyTickets(BuildContext context, WidgetRef ref) {
    final session = ref.read(authSessionProvider);
    if (session == null) {
      context.push(ExperienceNavigation.signInForRole(UserRole.client));
    } else {
      context.go(ExperienceNavigation.workspaceHome(ExperienceWorkspace.attendee));
    }
  }

  void openSignIn(BuildContext context) => context.push(ExperienceNavigation.universalAuth());
  void openCart(BuildContext context) => context.push('/checkout');
}

Widget buildPublicShell({
  required BuildContext context,
  required WidgetRef ref,
  required Widget child,
  String? activeNav,
  bool compact = false,
  bool? showSignIn,
}) {
  // OEFA Phase 1: full public site chrome for discover / landing surfaces.
  final nav = switch (activeNav) {
    'discover' || 'events' => 'events',
    'home' => 'home',
    _ => activeNav,
  };
  return PublicSiteShell(activeNav: nav, child: child);
}
