import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/api/identity_api.dart';
import '../../../core/api/persistence_providers.dart';
import '../../../eos/eos.dart';
import '../../../identity/identity_provider.dart';
import '../../../identity/user_identity.dart';
import '../../../profile/profile.dart';

const _kInterestOptions = <String>[
  'Music',
  'Weddings',
  'Business',
  'Networking',
  'Food',
  'Technology',
  'Fashion',
  'Travel',
  'Sports',
  'Arts',
  'Culture',
  'Nightlife',
];

/// Hub global profile editor — uses shared profile infrastructure.
Future<void> showHubGlobalProfileEditor(BuildContext context, WidgetRef ref) {
  return showProfileEditSheet(
    context: context,
    builder: (ctx, scrollController) => HubGlobalProfileEditSheet(
      scrollController: scrollController,
    ),
  );
}

/// Failure surfaced in the shared [ProfileEditController] with a user-readable message.
class ProfileSaveFailure implements Exception {
  const ProfileSaveFailure(this.message);
  final String message;

  @override
  String toString() => message;
}

/// Maps API/network errors to accurate, user-readable save errors.
@visibleForTesting
String universalProfileErrorMessage(Object error) {
  if (error is ProfileSaveFailure) return error.message;
  if (error is IdentityApiException) {
    if (error.code.toUpperCase() == 'INVALID_PHONE' && error.message.trim().isNotEmpty) {
      return error.message;
    }
    if (error.code.toUpperCase() == 'PROFILE_INCOMPLETE') {
      return 'First name, last name and display name are required.';
    }
    if (error.isApiUnavailable) {
      return 'Could not reach Owanbe. Check your connection and try again.';
    }
    if (error.message.trim().isNotEmpty) return error.message;
  }
  return 'Could not save your profile. Please try again.';
}

/// Shared (global) Owanbe profile form.
///
/// * Default (`onboarding: false`): the Hub "Edit profile" bottom sheet.
/// * `onboarding: true`: the first-time **Universal Owanbe Profile** step. Same fields and the same
///   `PATCH /me/profile` save path; additionally requires first/last name and sends
///   `completeOnboarding: true` so the server marks the universal profile complete atomically.
///   Never touches workspace profiles or activates any workspace.
class HubGlobalProfileEditSheet extends ConsumerStatefulWidget {
  const HubGlobalProfileEditSheet({
    super.key,
    this.scrollController,
    this.onboarding = false,
    this.onCompleted,
    this.onboardingFooter,
  });

  final ScrollController? scrollController;

  /// First-time universal profile mode (see class docs).
  final bool onboarding;

  /// Called once, after the profile was saved AND the refreshed identity confirms completion.
  final VoidCallback? onCompleted;

  /// Extra widget below the save button in onboarding mode (e.g. sign out).
  final Widget? onboardingFooter;

  @override
  ConsumerState<HubGlobalProfileEditSheet> createState() => _HubGlobalProfileEditSheetState();
}

class _HubGlobalProfileEditSheetState extends ConsumerState<HubGlobalProfileEditSheet> {
  final _formKey = GlobalKey<FormState>();
  final _edit = ProfileEditController();

  late final TextEditingController _firstName;
  late final TextEditingController _lastName;
  late final TextEditingController _displayName;
  late final TextEditingController _phone;
  late final TextEditingController _bio;
  late final TextEditingController _occupation;
  late final TextEditingController _company;
  late final Map<String, TextEditingController> _social;

  late ProfileAvatarValue _avatar;
  late Set<String> _interests;
  bool _prefilled = false;

  @override
  void initState() {
    super.initState();
    final identity = ref.read(userIdentityProvider).valueOrNull;
    _firstName = TextEditingController(text: identity?.firstNameField ?? '');
    _lastName = TextEditingController(text: identity?.lastNameField ?? '');
    _displayName = TextEditingController(text: identity?.displayName ?? '');
    _phone = TextEditingController(text: identity?.phoneE164 ?? '');
    _bio = TextEditingController(text: identity?.bio ?? '');
    _occupation = TextEditingController(text: identity?.occupation ?? '');
    _company = TextEditingController(text: identity?.company ?? '');
    _avatar = ProfileAvatarValue.fromRemote(identity?.avatarUrl);
    _interests = {...(identity?.interests ?? const <String>[])};
    _social = ProfileSocialLinksForm.createControllers(initial: identity?.socialLinks ?? const {});
    _prefilled = identity != null;

    for (final c in [
      _firstName,
      _lastName,
      _displayName,
      _phone,
      _bio,
      _occupation,
      _company,
      ..._social.values,
    ]) {
      c.addListener(_onFieldChanged);
    }
  }

  void _onFieldChanged() => _edit.markDirty();

  /// Identity may arrive after the screen is shown (cold start / deep link): prefill once, only
  /// if the user has not started typing.
  void _prefillWhenIdentityArrives(OwanbeUserIdentity? identity) {
    if (_prefilled || identity == null || _edit.isDirty) return;
    _prefilled = true;
    void setText(TextEditingController c, String? v) {
      c.removeListener(_onFieldChanged);
      c.text = v ?? '';
      c.addListener(_onFieldChanged);
    }

    setText(_firstName, identity.firstNameField);
    setText(_lastName, identity.lastNameField);
    setText(_displayName, identity.displayName);
    setText(_phone, identity.phoneE164);
    setText(_bio, identity.bio);
    setText(_occupation, identity.occupation);
    setText(_company, identity.company);
    setState(() {
      _avatar = ProfileAvatarValue.fromRemote(identity.avatarUrl);
      _interests = {...identity.interests};
    });
  }

  @override
  void dispose() {
    _edit.dispose();
    _firstName.dispose();
    _lastName.dispose();
    _displayName.dispose();
    _phone.dispose();
    _bio.dispose();
    _occupation.dispose();
    _company.dispose();
    ProfileSocialLinksForm.disposeControllers(_social);
    super.dispose();
  }

  Future<void> _save() async {
    // Duplicate-submit guard (runSave also guards, this avoids re-validation churn).
    if (_edit.isSaving) return;
    _edit.clearError();
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final interestsError = ProfileValidators.interests(_interests);
    if (interestsError != null) {
      _edit.setError(interestsError);
      return;
    }
    final socialError = ProfileValidators.socialLinks(ProfileSocialLinksForm.valuesOf(_social));
    if (socialError != null) {
      _edit.setError(socialError);
      return;
    }

    final repo = GlobalProfileRepositoryImpl(
      identityApi: ref.read(identityApiProvider),
      mediaUploader: ProfileMediaUploader(ref.read(mediaApiProvider)),
    );
    final onboarding = widget.onboarding;

    final ok = await _edit.runSave(() async {
      try {
        await repo.save(
          firstName: _firstName.text.trim(),
          lastName: _lastName.text.trim(),
          displayName: _displayName.text.trim(),
          phoneE164: _phone.text.trim(),
          bio: _bio.text.trim(),
          occupation: _occupation.text.trim(),
          company: _company.text.trim(),
          interests: _interests.toList()..sort(),
          socialLinks: ProfileSocialLinksForm.valuesOf(_social),
          avatar: _avatar,
          completeOnboarding: onboarding,
        );
      } catch (e) {
        throw ProfileSaveFailure(universalProfileErrorMessage(e));
      }
      try {
        await ref.read(userIdentityProvider.notifier).refresh();
      } catch (e) {
        throw ProfileSaveFailure(
          onboarding
              ? 'Your profile was saved, but we could not refresh your account. Please try again.'
              : universalProfileErrorMessage(e),
        );
      }
    });

    if (!ok || !mounted) return;

    final refreshed = ref.read(userIdentityProvider).valueOrNull;

    if (onboarding) {
      // Never fabricate completion: only continue when the server-confirmed identity says so.
      if (refreshed == null || !refreshed.onboardingComplete) {
        _edit.setError('We saved your details but could not confirm your profile is complete. Please try again.');
        return;
      }
      widget.onCompleted?.call();
      return;
    }

    // Re-hydrate avatar from refreshed identity so editor + hub stay in sync.
    if (refreshed?.avatarUrl != null) {
      _avatar = ProfileAvatarValue.fromRemote(refreshed!.avatarUrl);
    }
    Navigator.of(context).pop();
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(_edit.successMessage ?? 'Profile updated')),
    );
  }

  void _cancel() {
    if (mounted && !widget.onboarding) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final onboarding = widget.onboarding;

    ref.listen(userIdentityProvider, (previous, next) {
      _prefillWhenIdentityArrives(next.valueOrNull);
    });

    return ListenableBuilder(
      listenable: _edit,
      builder: (context, _) {
        final saving = _edit.isSaving;
        return ProfileEditLayout(
          title: onboarding ? 'Create your Owanbe profile' : 'Edit profile',
          subtitle: onboarding
              ? 'Tell us about yourself once. It is shared across Attendee, Organizer and Vendor — each workspace keeps its own details.'
              : 'Shared across Owanbe. Workspace profiles stay separate.',
          controller: _edit,
          formKey: _formKey,
          scrollController: widget.scrollController,
          onSave: _save,
          onCancel: _cancel,
          saveLabel: onboarding ? 'Continue' : 'Save profile',
          showCancel: !onboarding,
          guardPop: !onboarding,
          footer: onboarding
              ? widget.onboardingFooter
              : (kIsWeb
                  ? Text(
                      'Tip: avatar upload works on web and mobile via gallery picker.',
                      style: context.eosText.bodySmall,
                    )
                  : null),
          children: [
            ProfileAvatarEditor(
              value: _avatar,
              enabled: !saving,
              onChanged: (next) {
                setState(() => _avatar = next);
                _edit.markDirty();
              },
            ),
            SizedBox(height: context.eos.spacing.md),
            Text('Personal information', style: context.eosText.titleSmall),
            SizedBox(height: context.eos.spacing.sm),
            ProfileTextField(
              controller: _firstName,
              label: 'First name',
              enabled: !saving,
              isRequired: onboarding,
              maxLength: ProfileValidators.maxName,
              validator: onboarding
                  ? (v) => ProfileValidators.requiredName(v, label: 'First name')
                  : ProfileValidators.firstName,
            ),
            SizedBox(height: context.eos.spacing.sm),
            ProfileTextField(
              controller: _lastName,
              label: 'Last name',
              enabled: !saving,
              isRequired: onboarding,
              maxLength: ProfileValidators.maxName,
              validator: onboarding
                  ? (v) => ProfileValidators.requiredName(v, label: 'Last name')
                  : ProfileValidators.lastName,
            ),
            SizedBox(height: context.eos.spacing.sm),
            ProfileTextField(
              controller: _displayName,
              label: 'Display name',
              enabled: !saving,
              isRequired: true,
              maxLength: ProfileValidators.maxDisplayName,
              validator: ProfileValidators.displayName,
            ),
            SizedBox(height: context.eos.spacing.sm),
            ProfileTextField(
              controller: _phone,
              label: 'Phone (optional)',
              hint: '+2348012345678',
              enabled: !saving,
              maxLength: 32,
              keyboardType: TextInputType.phone,
              validator: ProfileValidators.optionalPhone,
            ),
            SizedBox(height: context.eos.spacing.sm),
            ProfileTextArea(
              controller: _bio,
              label: 'Bio',
              hint: 'A short introduction',
              enabled: !saving,
              validator: ProfileValidators.bio,
            ),
            SizedBox(height: context.eos.spacing.lg),
            Text('Professional information', style: context.eosText.titleSmall),
            SizedBox(height: context.eos.spacing.sm),
            ProfileTextField(
              controller: _occupation,
              label: 'Occupation',
              enabled: !saving,
              validator: ProfileValidators.occupation,
            ),
            SizedBox(height: context.eos.spacing.sm),
            ProfileTextField(
              controller: _company,
              label: 'Company',
              enabled: !saving,
              validator: ProfileValidators.company,
            ),
            SizedBox(height: context.eos.spacing.lg),
            ProfileChipSelector(
              title: 'Interests',
              options: _kInterestOptions,
              selected: _interests,
              enabled: !saving,
              onChanged: (next) {
                setState(() => _interests = next);
                _edit.markDirty();
              },
            ),
            SizedBox(height: context.eos.spacing.lg),
            ProfileSocialLinksForm(
              controllers: _social,
              enabled: !saving,
              onChanged: _onFieldChanged,
            ),
          ],
        );
      },
    );
  }
}
