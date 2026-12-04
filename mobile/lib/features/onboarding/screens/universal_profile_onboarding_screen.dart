import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../auth/auth_notifier.dart';
import '../../../identity/experience_navigation.dart';
import '../../../identity/identity_provider.dart';
import '../../../identity/workspace_lifecycle.dart';
import '../../home/widgets/hub_global_profile_edit_sheet.dart';

/// First-time **Universal Owanbe Profile** — route `/onboarding/profile`.
///
/// Reuses the shared profile form ([HubGlobalProfileEditSheet] in onboarding mode, which is built
/// on `mobile/lib/profile/*`: `ProfileEditLayout`, `ProfileEditController`,
/// `GlobalProfileRepositoryImpl`) and saves through `PATCH /v1/me/profile`.
///
/// Shown once per account. Completing it never activates any workspace; afterwards the user
/// proceeds to workspace selection (or the Hub when a workspace is already active).
class UniversalProfileOnboardingScreen extends ConsumerWidget {
  const UniversalProfileOnboardingScreen({super.key});

  /// Where to go after the universal profile is confirmed complete.
  static String destinationAfterCompletion(WidgetRef ref) =>
      WorkspaceLifecycle.afterUniversalProfileDestination(
        ref.read(userIdentityProvider).valueOrNull,
      );

  Future<void> _signOut(BuildContext context, WidgetRef ref) async {
    try {
      await ref.read(authSessionProvider.notifier).signOut();
      if (context.mounted) context.go(ExperienceNavigation.afterSignOut());
    } catch (_) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not sign out. Please try again.')),
      );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      appBar: AppBar(
        automaticallyImplyLeading: false,
        title: const Text('Welcome to Owanbe'),
      ),
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 640),
            child: HubGlobalProfileEditSheet(
              onboarding: true,
              onCompleted: () {
                if (!context.mounted) return;
                context.go(destinationAfterCompletion(ref));
              },
              onboardingFooter: TextButton(
                onPressed: () => _signOut(context, ref),
                child: const Text('Sign out'),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
