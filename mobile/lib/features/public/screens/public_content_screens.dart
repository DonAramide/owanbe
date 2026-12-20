import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../eos/eos.dart';
import '../../../router/experience_routes.dart';
import '../widgets/public_site_shell.dart';

class PublicMarketplaceIntroScreen extends StatelessWidget {
  const PublicMarketplaceIntroScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return PublicSiteShell(
      activeNav: 'marketplace',
      child: _Page(
        title: 'Vendor Marketplace',
        subtitle: 'Discover published vendors and services',
        children: [
          const _StatusChip(label: 'Available now', detail: 'Browse public vendor catalogue routes'),
          const _StatusChip(label: 'Requires an account', detail: 'Bookings, negotiations, and CRM writes'),
          Text(
            'Explore vendor profiles and service packages from the public catalogue. '
            'Interactive Vendor OS guest drafts are planned for a later phase — not live here.',
            style: context.eosText.bodyLarge,
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: () => context.go('/vendors'),
            child: const Text('Browse vendors'),
          ),
          const SizedBox(height: 8),
          TextButton(
            onPressed: () => context.go(ExperienceRoutes.experienceVendor),
            child: const Text('Vendor experience overview'),
          ),
        ],
      ),
    );
  }
}

class PublicPlanEventScreen extends StatelessWidget {
  const PublicPlanEventScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return PublicSiteShell(
      activeNav: 'plan',
      child: _Page(
        title: 'Plan an Event',
        subtitle: 'Your future guest planning pathway',
        children: [
          const _StatusChip(label: 'Publicly explorable', detail: 'This introduction and organizer solutions'),
          const _StatusChip(label: 'Planned', detail: 'Guest event drafts without registration (Phase 4)'),
          const _StatusChip(label: 'Requires an account', detail: 'Create or publish a permanent event'),
          Text(
            'Choose an event type, estimate attendance and budget, and shortlist vendors — '
            'full guest draft creation is not enabled in Phase 1. No permanent events are created from this page.',
            style: context.eosText.bodyLarge,
          ),
          const SizedBox(height: 16),
          FilledButton(
            onPressed: () => context.go(ExperienceRoutes.experienceOrganizer),
            child: const Text('See organizer capabilities'),
          ),
          TextButton(
            onPressed: () => context.go(ExperienceRoutes.auth),
            child: const Text('Create an account to start planning'),
          ),
        ],
      ),
    );
  }
}

class PublicAttendeeExperienceScreen extends StatelessWidget {
  const PublicAttendeeExperienceScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return PublicSiteShell(
      activeNav: null,
      child: _Page(
        title: 'Attendee experience',
        subtitle: 'Discover events and understand the guest journey',
        children: [
          _Capability('Event discovery', 'Available now', () => context.go('/events')),
          _Capability('Public event details', 'Available now', () => context.go('/events')),
          const _Capability('Ticketing overview', 'Publicly explorable', null),
          const _Capability('Invitations & RSVP', 'Token RSVP public; account for private inbox', null),
          const _Capability('Digital passes & wallet', 'Requires an account', null),
          const _Capability('Attendee workspace', 'Requires an account', null),
          const SizedBox(height: 12),
          FilledButton(onPressed: () => context.go('/events'), child: const Text('Explore events')),
        ],
      ),
    );
  }
}

class PublicOrganizerExperienceScreen extends StatelessWidget {
  const PublicOrganizerExperienceScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return PublicSiteShell(
      activeNav: 'for-organizers',
      child: _Page(
        title: 'Organizer experience',
        subtitle: 'Plan events, manage budgets, invitations, vendors, and live operations',
        children: [
          Text(
            'Everything you need to bring celebrations to life — from early planning and vendor procurement to guest RSVPs, ticketing, and event-day operations.',
            style: context.eosText.bodyMedium,
          ),
          const SizedBox(height: 12),
          const _Capability('Event types & planning workflow', 'Publicly explorable', null),
          const _Capability('Budgeting', 'Requires an account to save', null),
          const _Capability('Invitations & RSVP', 'Requires an account to send', null),
          const _Capability('Vendor management & procurement', 'Requires an account', null),
          const _Capability('Operations & analytics', 'Requires an account', null),
          const _Capability('Guest planning drafts', 'Coming soon', null),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: () => context.go(ExperienceRoutes.planEvent),
            child: const Text('Plan an Event'),
          ),
        ],
      ),
    );
  }
}

class PublicVendorExperienceScreen extends StatelessWidget {
  const PublicVendorExperienceScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return PublicSiteShell(
      activeNav: 'for-vendors',
      child: _Page(
        title: 'Vendor experience',
        subtitle: 'Marketplace + Vendor OS overview',
        children: [
          const _Capability('Marketplace discovery', 'Available now', null),
          const _Capability('Vendor OS / CRM / negotiations', 'Requires an account', null),
          const _Capability('Service catalogue & rentals', 'Browse public; publish requires account', null),
          const _Capability('Financial management', 'Requires an account + applicable verification', null),
          const _Capability('Interactive Vendor OS guest preview', 'Planned (Phase 5)', null),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: () => context.go('/vendors'),
            child: const Text('Browse marketplace'),
          ),
        ],
      ),
    );
  }
}

class PublicHowItWorksScreen extends StatelessWidget {
  const PublicHowItWorksScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return PublicSiteShell(
      activeNav: 'how',
      child: _Page(
        title: 'How Owanbe works',
        subtitle: 'Experience-first, not authentication-first',
        children: [
          Text(
            '1. Discover public events and vendors\n'
            '2. Explore attendee, organizer, and vendor pathways\n'
            '3. Experience real public features\n'
            '4. Prepare creations when guest drafts ship\n'
            '5. Authenticate when an action needs identity\n'
            '6. Continue your original journey\n\n'
            'Guest sessions, draft migration, and contextual auth are approved for later phases '
            'and are not operational in this Phase 1 website.',
            style: context.eosText.bodyLarge,
          ),
        ],
      ),
    );
  }
}

class PublicStaticInfoScreen extends StatelessWidget {
  const PublicStaticInfoScreen({
    super.key,
    required this.title,
    required this.body,
    this.contentDependency,
  });

  final String title;
  final String body;
  final String? contentDependency;

  @override
  Widget build(BuildContext context) {
    return PublicSiteShell(
      child: _Page(
        title: title,
        subtitle: contentDependency,
        children: [
          Text(body, style: context.eosText.bodyLarge),
          if (contentDependency != null) ...[
            const SizedBox(height: 16),
            Text(
              'Content dependency: $contentDependency',
              style: context.eosText.bodySmall?.copyWith(color: context.eosColors.onSurfaceVariant),
            ),
          ],
        ],
      ),
    );
  }
}

class _Page extends StatelessWidget {
  const _Page({required this.title, this.subtitle, required this.children});
  final String title;
  final String? subtitle;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: EdgeInsets.all(context.eos.spacing.lg),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 840),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: context.eosText.headlineMedium),
            if (subtitle != null) ...[
              const SizedBox(height: 8),
              Text(subtitle!, style: context.eosText.titleMedium),
            ],
            const SizedBox(height: 20),
            ...children,
            const SizedBox(height: 48),
          ],
        ),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.label, required this.detail});
  final String label;
  final String detail;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Chip(label: Text(label)),
          const SizedBox(width: 8),
          Expanded(child: Text(detail, style: context.eosText.bodyMedium)),
        ],
      ),
    );
  }
}

class _Capability extends StatelessWidget {
  const _Capability(this.title, this.status, this.onExplore);
  final String title;
  final String status;
  final VoidCallback? onExplore;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      contentPadding: EdgeInsets.zero,
      title: Text(title),
      subtitle: Text(status),
      trailing: onExplore == null
          ? null
          : TextButton(onPressed: onExplore, child: const Text('Open')),
    );
  }
}
