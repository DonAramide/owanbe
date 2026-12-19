import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../eos/eos.dart';
import '../../../router/experience_routes.dart';
import '../providers/public_providers.dart';
import '../widgets/public_event_grid.dart';
import '../widgets/public_site_shell.dart';

/// OEFA Phase 1 public homepage — Discover → Explore → Experience (no forced auth).
class PublicHomeScreen extends ConsumerWidget {
  const PublicHomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final featured = ref.watch(publicEventsProvider);

    return PublicSiteShell(
      activeNav: 'home',
      child: SingleChildScrollView(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const _Hero(),
            Padding(
              padding: EdgeInsets.symmetric(
                horizontal: context.eos.spacing.md,
                vertical: context.eos.spacing.lg,
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Explore experiences', style: context.eosText.headlineSmall),
                  SizedBox(height: context.eos.spacing.sm),
                  const _ExperiencePathways(),
                  SizedBox(height: context.eos.spacing.xl),
                  EosSection(
                    title: 'Featured events',
                    subtitle: 'Published events from the live public catalogue',
                    trailing: TextButton(
                      onPressed: () => context.go('/events'),
                      child: const Text('View all'),
                    ),
                    child: featured.when(
                      data: (events) {
                        if (events.isEmpty) {
                          return const _HonestEmpty(
                            title: 'No published events yet',
                            body: 'When organizers publish public events, they will appear here.',
                          );
                        }
                        final list = events.where((e) => e.isFeatured).take(4).toList();
                        final show = list.isEmpty ? events.take(4).toList() : list;
                        return PublicEventGrid(events: show);
                      },
                      loading: () => const Padding(
                        padding: EdgeInsets.all(24),
                        child: Center(child: CircularProgressIndicator()),
                      ),
                      error: (e, _) => _HonestEmpty(
                        title: 'Events unavailable',
                        body: 'We could not load the public catalogue right now. $e',
                      ),
                    ),
                  ),
                  SizedBox(height: context.eos.spacing.xl),
                  const _HowItWorksTeaser(),
                  SizedBox(height: context.eos.spacing.xl),
                  const _TrustSafety(),
                  SizedBox(height: context.eos.spacing.xxl),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Hero extends StatelessWidget {
  const _Hero();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: EdgeInsets.symmetric(
        horizontal: context.eos.spacing.lg,
        vertical: context.eos.spacing.xxl,
      ),
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [EosColors.plumDark, EosColors.plum, EosColors.plumLight],
        ),
      ),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 960),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Owanbe',
              style: context.eosText.displaySmall?.copyWith(
                color: Colors.white,
                fontWeight: FontWeight.w800,
              ),
            ),
            SizedBox(height: context.eos.spacing.sm),
            Text(
              'Discover. Plan. Celebrate.',
              style: context.eosText.headlineMedium?.copyWith(color: EosColors.champagne),
            ),
            SizedBox(height: context.eos.spacing.sm),
            Text(
              'Explore events, plan celebrations, and grow vendor businesses — '
              'understand Owanbe before you create an account.',
              style: context.eosText.titleMedium?.copyWith(color: Colors.white70),
            ),
            SizedBox(height: context.eos.spacing.lg),
            Wrap(
              spacing: 12,
              runSpacing: 12,
              children: [
                FilledButton(
                  style: FilledButton.styleFrom(backgroundColor: EosColors.champagne),
                  onPressed: () => context.go('/events'),
                  child: const Text('Explore Events', style: TextStyle(color: EosColors.plumDark)),
                ),
                OutlinedButton(
                  style: OutlinedButton.styleFrom(foregroundColor: Colors.white),
                  onPressed: () => context.go(ExperienceRoutes.planEvent),
                  child: const Text('Plan an Event'),
                ),
                TextButton(
                  onPressed: () => context.go(ExperienceRoutes.marketplace),
                  child: const Text('Discover vendors', style: TextStyle(color: Colors.white)),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _ExperiencePathways extends StatelessWidget {
  const _ExperiencePathways();

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, c) {
        final wide = c.maxWidth > 800;
        final cards = [
          _PathwayCard(
            title: 'Attendee',
            body: 'Discover events, understand ticketing and digital passes.',
            cta: 'Explore attendee',
            onTap: () => context.go(ExperienceRoutes.experienceAttendee),
          ),
          _PathwayCard(
            title: 'Organizer',
            body: 'Plan events, budgets, invitations, vendors and operations.',
            cta: 'Explore organizer',
            onTap: () => context.go(ExperienceRoutes.experienceOrganizer),
          ),
          _PathwayCard(
            title: 'Vendor',
            body: 'Grow with Vendor OS, catalogues, bookings and marketplace.',
            cta: 'Explore vendor',
            onTap: () => context.go(ExperienceRoutes.experienceVendor),
          ),
        ];
        if (wide) {
          return Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              for (final card in cards) Expanded(child: Padding(padding: const EdgeInsets.all(8), child: card)),
            ],
          );
        }
        return Column(children: [for (final card in cards) Padding(padding: const EdgeInsets.only(bottom: 12), child: card)]);
      },
    );
  }
}

class _PathwayCard extends StatelessWidget {
  const _PathwayCard({
    required this.title,
    required this.body,
    required this.cta,
    required this.onTap,
  });

  final String title;
  final String body;
  final String cta;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: context.eosColors.surfaceContainerHighest.withValues(alpha: 0.35),
      borderRadius: EosRadius.card,
      child: InkWell(
        onTap: onTap,
        borderRadius: EosRadius.card,
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: context.eosText.titleLarge),
              const SizedBox(height: 8),
              Text(body, style: context.eosText.bodyMedium),
              const SizedBox(height: 12),
              Text(cta, style: context.eosText.labelLarge?.copyWith(color: EosColors.plum)),
            ],
          ),
        ),
      ),
    );
  }
}

class _HowItWorksTeaser extends StatelessWidget {
  const _HowItWorksTeaser();

  @override
  Widget build(BuildContext context) {
    return EosSection(
      title: 'How Owanbe works',
      subtitle: 'Discover → Explore → Experience → Create → Authenticate → Continue',
      trailing: TextButton(
        onPressed: () => context.go(ExperienceRoutes.howItWorks),
        child: const Text('Learn more'),
      ),
      child: Text(
        'Browse publicly first. When an action needs an account — like publishing an event '
        'or completing a ticket purchase — sign in and continue. Guest drafts and contextual '
        'auth migration arrive in later phases; they are not claimed as live here.',
        style: context.eosText.bodyMedium,
      ),
    );
  }
}

class _TrustSafety extends StatelessWidget {
  const _TrustSafety();

  @override
  Widget build(BuildContext context) {
    return EosSection(
      title: 'Trust & safety',
      subtitle: 'What we can honestly say today',
      child: Text(
        'Owanbe uses authenticated identity for account-owned actions, tenant isolation on '
        'the API, and published-only rules for public discovery. We do not publish fabricated '
        'vendor counts, transaction volumes, or unverified testimonials on this site.',
        style: context.eosText.bodyMedium,
      ),
    );
  }
}

class _HonestEmpty extends StatelessWidget {
  const _HonestEmpty({required this.title, required this.body});
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(title, style: context.eosText.titleMedium),
          const SizedBox(height: 8),
          Text(body, style: context.eosText.bodyMedium),
        ],
      ),
    );
  }
}
