import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../auth/user_role.dart';
import '../../../core/api/identity_api.dart';
import '../../../core/api/owanbe_api_auth.dart';
import '../../../core/api/persistence_providers.dart';
import '../../../eos/eos.dart';
import '../../../eos/widgets/owambe_logo.dart';
import '../../../identity/experience_navigation.dart';
import '../../../identity/identity_provider.dart';
import '../../../identity/owanbe_identity_config.dart';
import '../../../identity/workspace_models.dart';
import '../../../profile/profile.dart';
import '../../../router/portal_routes.dart';
import '../models/attendee_profile.dart';
import '../providers/attendee_profile_providers.dart';

const _kOnboardingEventCategories = <String>[
  'Weddings',
  'Birthdays',
  'Corporate',
  'Naming ceremonies',
  'Concerts',
  'Festivals',
  'Networking',
  'Religious',
  'Sports',
  'Fashion',
];

/// Attendee workspace setup — attendee-specific preferences only.
///
/// Personal identity (name, phone, photo …) belongs to the Universal Owanbe Profile
/// (`/onboarding/profile`, `users`) and is never collected or overwritten here. Preferences are
/// saved to `attendee_profiles` via `/me/attendee-profile`; completion marks only the Attendee
/// workspace (`POST /auth/complete-onboarding` with `workspace: client`).
class AttendeeOnboardingScreen extends ConsumerStatefulWidget {
  const AttendeeOnboardingScreen({super.key});

  @override
  ConsumerState<AttendeeOnboardingScreen> createState() => _AttendeeOnboardingScreenState();
}

class _AttendeeOnboardingScreenState extends ConsumerState<AttendeeOnboardingScreen> {
  Set<String> _categories = <String>{};
  final _accessibility = TextEditingController();
  final _dietary = TextEditingController();
  bool _notifyEmail = true;
  bool _notifySms = false;
  bool _notifyPush = true;
  bool _showToOrganizers = true;
  bool _showToAttendees = false;
  bool _busy = false;
  bool _hydratedFromServer = false;
  bool _userEdited = false;
  String? _error;
  ProviderSubscription<AsyncValue<AttendeeProfile>>? _profileSub;

  @override
  void initState() {
    super.initState();
    _accessibility.addListener(_onTextEdited);
    _dietary.addListener(_onTextEdited);
    _profileSub = ref.listenManual<AsyncValue<AttendeeProfile>>(
      attendeeProfileProvider,
      (_, next) {
        final p = next.valueOrNull;
        if (p == null || _hydratedFromServer || _userEdited) return;
        if (p.onboardingStep == 'not_started') return;
        _hydratedFromServer = true;
        _hydrate(p);
      },
      fireImmediately: true,
    );
  }

  void _onTextEdited() {
    if (_hydrating) return;
    _userEdited = true;
  }

  bool _hydrating = false;

  void _hydrate(AttendeeProfile p) {
    _hydrating = true;
    try {
      _categories = {...p.preferredEventCategories};
      _accessibility.text = p.accessibilityRequirements ?? '';
      _dietary.text = p.dietaryPreferences ?? '';
      _notifyEmail = p.notifyEmail;
      _notifySms = p.notifySms;
      _notifyPush = p.notifyPush;
      _showToOrganizers = p.privacyShowToOrganizers;
      _showToAttendees = p.privacyShowToAttendees;
      if (mounted) setState(() {});
    } finally {
      _hydrating = false;
    }
  }

  @override
  void dispose() {
    _profileSub?.close();
    _accessibility.dispose();
    _dietary.dispose();
    super.dispose();
  }

  Future<void> _complete() async {
    if (_busy) return; // prevent duplicate submissions
    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      await ref.read(attendeeProfileRepositoryProvider).save(
            AttendeeProfileUpdate(
              preferredEventCategories: _categories.toList()..sort(),
              accessibilityRequirements: _accessibility.text.trim(),
              dietaryPreferences: _dietary.text.trim(),
              notifyEmail: _notifyEmail,
              notifySms: _notifySms,
              notifyPush: _notifyPush,
              privacyShowToOrganizers: _showToOrganizers,
              privacyShowToAttendees: _showToAttendees,
            ),
          );
      // Workspace-scoped completion: no personal fields are sent (they live on the universal profile).
      await ref.read(identityApiProvider).completeOnboarding(workspace: 'client');
      await ref.read(userIdentityProvider.notifier).refresh();
      if (!mounted) return;
      _goPostOnboarding(context);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = _formatOnboardingError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _goPostOnboarding(BuildContext context) {
    if (OwanbeIdentityConfig.identityV2) {
      context.go(ExperienceNavigation.workspaceHome(ExperienceWorkspace.attendee));
    } else {
      context.go(PortalRoutes.homeFor(UserRole.client));
    }
  }

  bool _isApiUnreachable(Object error) {
    if (error is IdentityApiException && error.isApiUnavailable) return true;
    final raw = error.toString().toLowerCase();
    return raw.contains('socket') ||
        raw.contains('timeout') ||
        raw.contains('timed out') ||
        raw.contains('connection') ||
        raw.contains('failed host lookup') ||
        raw.contains('clientexception');
  }

  String _formatOnboardingError(Object error) {
    if (_isApiUnreachable(error)) {
      return 'Cannot reach Owambe API at ${OwambeApiAuth.resolveApiBase()}.\n\n'
          'Your Attendee setup was not saved. Check your connection and try again.';
    }
    if (error is IdentityApiException) return error.message;
    return 'Could not finish Attendee setup. Please try again.';
  }

  @override
  Widget build(BuildContext context) {
    final identity = ref.watch(userIdentityProvider).valueOrNull;
    final firstName = identity?.firstName.trim();
    final greeting = (firstName == null || firstName.isEmpty) ? 'Welcome' : 'Welcome, $firstName';

    return Scaffold(
      appBar: AppBar(title: const Text('Attendee setup')),
      body: ListView(
        padding: EdgeInsets.all(context.eos.spacing.lg),
        children: [
          const Center(child: OwambeLogo(size: 72)),
          SizedBox(height: context.eos.spacing.lg),
          Text(greeting, style: context.eosText.headlineSmall),
          SizedBox(height: context.eos.spacing.sm),
          Text(
            'Set your attendee preferences. Your name and contact details come from your '
            'Owanbe profile — you will not be asked for them again.',
            style: context.eosText.bodyMedium,
          ),
          SizedBox(height: context.eos.spacing.lg),
          ProfileChipSelector(
            title: 'Preferred event categories',
            options: _kOnboardingEventCategories,
            selected: _categories,
            enabled: !_busy,
            onChanged: (next) => setState(() {
              _userEdited = true;
              _categories = next;
            }),
          ),
          SizedBox(height: context.eos.spacing.md),
          EosTextField(
            controller: _accessibility,
            label: 'Accessibility requirements (optional)',
            enabled: !_busy,
          ),
          SizedBox(height: context.eos.spacing.md),
          EosTextField(
            controller: _dietary,
            label: 'Dietary preferences (optional)',
            enabled: !_busy,
          ),
          SizedBox(height: context.eos.spacing.md),
          Text('Notifications', style: context.eosText.titleSmall),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Email notifications'),
            value: _notifyEmail,
            onChanged: _busy ? null : (v) => setState(() => _notifyEmail = v),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('SMS notifications'),
            value: _notifySms,
            onChanged: _busy ? null : (v) => setState(() => _notifySms = v),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Push notifications'),
            value: _notifyPush,
            onChanged: _busy ? null : (v) => setState(() => _notifyPush = v),
          ),
          SizedBox(height: context.eos.spacing.sm),
          Text('Privacy', style: context.eosText.titleSmall),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Show profile to organizers'),
            subtitle: const Text('Event hosts can see your attendee card'),
            value: _showToOrganizers,
            onChanged: _busy ? null : (v) => setState(() => _showToOrganizers = v),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Show profile to other attendees'),
            subtitle: const Text('Peers can open your profile from attendee lists'),
            value: _showToAttendees,
            onChanged: _busy ? null : (v) => setState(() => _showToAttendees = v),
          ),
          if (_error != null) ...[
            SizedBox(height: context.eos.spacing.md),
            Text(
              _error!,
              style: context.eosText.bodySmall?.copyWith(color: context.eosColors.error),
            ),
          ],
          SizedBox(height: context.eos.spacing.lg),
          FilledButton(
            onPressed: _busy ? null : _complete,
            child: _busy
                ? const SizedBox(
                    width: 20,
                    height: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Text('Continue to Attendee Portal'),
          ),
        ],
      ),
    );
  }
}
