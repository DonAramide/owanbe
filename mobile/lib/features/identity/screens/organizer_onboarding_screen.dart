import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../auth/auth_notifier.dart';
import '../../../auth/user_role.dart';
import '../../../core/api/persistence_providers.dart';
import '../../../eos/eos.dart';
import '../../../eos/widgets/owambe_logo.dart';
import '../../../portals/customer/router/event_route_registry.dart';
import '../../../identity/experience_navigation.dart';
import '../../../identity/identity_provider.dart';
import '../../../identity/owanbe_identity_config.dart';
import '../../../identity/workspace_models.dart';
import '../../../identity/workspace_providers.dart';
import '../../../router/experience_routes.dart';
import '../../../router/portal_routes.dart';

class OrganizerOnboardingScreen extends ConsumerStatefulWidget {
  const OrganizerOnboardingScreen({super.key});

  @override
  ConsumerState<OrganizerOnboardingScreen> createState() => _OrganizerOnboardingScreenState();
}

class _OrganizerOnboardingScreenState extends ConsumerState<OrganizerOnboardingScreen> {
  final _displayName = TextEditingController();
  final _organization = TextEditingController();
  final _phone = TextEditingController();
  var _step = 0;
  var _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    // Prefill from the canonical (universal) profile, then hydrate any saved in-progress
    // organizer profile state (`GET /me/organizer-profile`). Values are saved ONLY to the
    // organizer profile record; the canonical `users` row is never written from this screen.
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final identity = ref.read(userIdentityProvider).valueOrNull;
      if (identity != null && mounted) {
        if (_phone.text.isEmpty && (identity.phoneE164 ?? '').isNotEmpty) {
          _phone.text = identity.phoneE164!;
        }
        if (_displayName.text.isEmpty && identity.displayName.trim().isNotEmpty) {
          _displayName.text = identity.displayName.trim();
        }
      }
      await _hydrateSavedProgress();
    });
  }

  Future<void> _hydrateSavedProgress() async {
    try {
      final raw = await ref.read(identityApiProvider).fetchOrganizerWorkspaceProfileRaw();
      if (!mounted) return;
      final savedName = (raw['displayName'] as String?)?.trim() ?? '';
      final savedOrg = (raw['organizationName'] as String?)?.trim() ?? '';
      final savedPhone = (raw['phoneE164'] as String?)?.trim() ?? '';
      final step = (raw['onboardingStep'] as String?)?.trim() ?? '';
      final emailVerifiedAt = raw['emailVerifiedAt'];
      final phoneVerifiedAt = raw['phoneVerifiedAt'];

      if (savedName.isNotEmpty) _displayName.text = savedName;
      if (savedOrg.isNotEmpty) _organization.text = savedOrg;
      if (savedPhone.isNotEmpty) _phone.text = savedPhone;

      int? resumeStep;
      if (step == 'organization') {
        resumeStep = 3;
      } else if (step == 'profile' && phoneVerifiedAt != null) {
        resumeStep = 2;
      } else if (step == 'phone' || (emailVerifiedAt != null && phoneVerifiedAt == null)) {
        resumeStep = 1;
      }
      if (resumeStep != null && _step == 0 && !_busy) {
        setState(() => _step = resumeStep!);
      } else {
        setState(() {});
      }
    } catch (_) {
      // Best-effort hydration: if offline or unmocked in isolated step-by-step tests, start cleanly at step 0.
    }
  }

  @override
  void dispose() {
    _displayName.dispose();
    _organization.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _markEmailVerified() async {
    if (_busy) return;
    final session = ref.read(authSessionProvider);
    if (session == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(identityApiProvider).upsertOrganizerProfile(
            session,
            markEmailVerified: true,
            onboardingStep: 'phone',
          );
      if (!mounted) return;
      setState(() => _step = 1);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _savePhone() async {
    if (_busy) return;
    final session = ref.read(authSessionProvider);
    if (session == null) return;
    if (_phone.text.trim().isEmpty) {
      setState(() => _error = 'Phone number is required.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(identityApiProvider).upsertOrganizerProfile(
            session,
            phoneE164: _phone.text.trim(),
            markPhoneVerified: true,
            onboardingStep: 'profile',
          );
      if (!mounted) return;
      setState(() => _step = 2);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveProfile() async {
    if (_busy) return;
    final session = ref.read(authSessionProvider);
    if (session == null) return;
    if (_displayName.text.trim().isEmpty) {
      setState(() => _error = 'Display name is required.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(identityApiProvider).upsertOrganizerProfile(
            session,
            displayName: _displayName.text.trim(),
            onboardingStep: 'organization',
          );
      if (!mounted) return;
      setState(() => _step = 3);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveOrganization() async {
    if (_busy) return;
    final session = ref.read(authSessionProvider);
    if (session == null) return;
    if (_organization.text.trim().isEmpty) {
      setState(() => _error = 'Organization name is required.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(identityApiProvider).upsertOrganizerProfile(
            session,
            organizationName: _organization.text.trim(),
            onboardingStep: 'complete',
          );
      await ref.read(identityApiProvider).completeOnboarding(workspace: 'organizer');
      await ref.read(userIdentityProvider.notifier).refresh();
      if (!mounted) return;
      if (OwanbeIdentityConfig.identityV2) {
        context.go(ExperienceNavigation.workspaceHome(ExperienceWorkspace.organizer));
      } else {
        context.go('/organizer');
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = '$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final steps = ['Verify email', 'Verify phone', 'Your profile', 'Organization'];
    return Scaffold(
      appBar: AppBar(title: const Text('Organizer setup')),
      body: ListView(
        padding: EdgeInsets.all(context.eos.spacing.lg),
        children: [
          const Center(child: OwambeLogo(size: 72)),
          SizedBox(height: context.eos.spacing.lg),
          Text('Welcome, organizer', style: context.eosText.headlineSmall),
          SizedBox(height: context.eos.spacing.sm),
          Text('Complete these steps to access your dashboard.', style: context.eosText.bodyMedium),
          SizedBox(height: context.eos.spacing.lg),
          Stepper(
            currentStep: _step,
            controlsBuilder: (_, __) => const SizedBox.shrink(),
            steps: [
              for (var i = 0; i < steps.length; i++)
                Step(
                  title: Text(steps[i]),
                  isActive: _step >= i,
                  state: _step > i ? StepState.complete : (_step == i ? StepState.editing : StepState.indexed),
                  content: const SizedBox.shrink(),
                ),
            ],
          ),
          if (_error != null) ...[
            Text(_error!, style: context.eosText.bodySmall?.copyWith(color: context.eosColors.error)),
            SizedBox(height: context.eos.spacing.md),
          ],
          if (_step == 0) ...[
            Text(
              'Confirm the verification email we sent when you signed up, then continue.',
              style: context.eosText.bodyMedium,
            ),
            SizedBox(height: context.eos.spacing.lg),
            FilledButton(
              onPressed: _busy ? null : _markEmailVerified,
              child: const Text('I verified my email'),
            ),
          ],
          if (_step == 1) ...[
            EosTextField(controller: _phone, label: 'Phone number', hint: '+2348012345678'),
            SizedBox(height: context.eos.spacing.lg),
            FilledButton(onPressed: _busy ? null : _savePhone, child: const Text('Continue')),
          ],
          if (_step == 2) ...[
            EosTextField(controller: _displayName, label: 'Your name', hint: 'Lagos Events Co'),
            SizedBox(height: context.eos.spacing.lg),
            FilledButton(onPressed: _busy ? null : _saveProfile, child: const Text('Continue')),
          ],
          if (_step == 3) ...[
            EosTextField(controller: _organization, label: 'Organization name', hint: 'Lagos Events Co'),
            SizedBox(height: context.eos.spacing.lg),
            FilledButton(onPressed: _busy ? null : _saveOrganization, child: const Text('Go to dashboard')),
          ],
        ],
      ),
    );
  }
}

/// Redirect organizer after login if onboarding incomplete.
Future<String?> organizerOnboardingRedirect(WidgetRef ref) async {
  final session = ref.read(authSessionProvider);
  if (session == null) return null;
  if (OwanbeIdentityConfig.identityV2) {
    if (!ref.read(isOrganizerWorkspaceProvider)) return null;
  } else if (PortalRoutes.canonicalRole(session) != UserRole.organizer) {
    return null;
  }
  try {
    final profile = await ref.read(identityApiProvider).fetchOrganizerProfile(session);
    if (profile.isComplete) return null;
    return '/organizer/onboarding';
  } catch (_) {
    return '/organizer/onboarding';
  }
}
