import 'package:flutter/material.dart';

import '../../../eos/eos.dart';

/// Empty seller offerings when no SERVICE_PROVIDER / RENTAL_PROVIDER assigned.
///
/// Routes existing vendors to Edit Profile → Business Type editor instead of
/// implying onboarding or support is the only path.
class VendorOfferingsCapabilityEmptyState extends StatelessWidget {
  const VendorOfferingsCapabilityEmptyState({
    super.key,
    required this.onEnableCapabilities,
  });

  final VoidCallback onEnableCapabilities;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text(
          'No seller capabilities yet',
          style: context.eosText.titleMedium?.copyWith(color: Colors.white),
        ),
        const SizedBox(height: 8),
        const Text(
          'Enable Service Provider and/or Rental Provider in Edit Profile. '
          'You can choose either or both. Buyer marketplace access stays available either way.',
          style: TextStyle(color: Colors.white70),
        ),
        const SizedBox(height: 16),
        FilledButton.tonal(
          onPressed: onEnableCapabilities,
          child: const Text('Enable Service / Rental Provider'),
        ),
      ],
    );
  }
}
