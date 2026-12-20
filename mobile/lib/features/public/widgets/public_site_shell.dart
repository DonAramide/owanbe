import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../auth/auth_notifier.dart';
import '../../../eos/eos.dart';
import '../../../eos/widgets/owambe_logo.dart';
import '../../../identity/workspace_lifecycle.dart';
import '../../../router/experience_routes.dart';
import '../../../theme/theme_mode_provider.dart';

/// OEFA Phase 1 public website chrome — extends EOS marketing shell with full IA.
class PublicSiteShell extends ConsumerWidget {
  const PublicSiteShell({
    super.key,
    required this.child,
    this.activeNav,
  });

  final Widget child;
  final String? activeNav;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(authSessionProvider);
    final isMobile = EosResponsive.isMobile(context);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    void onToggleTheme() {
      ref.read(themeModeProvider.notifier).setMode(
            isDark ? ThemeMode.light : ThemeMode.dark,
          );
    }

    return Scaffold(
      drawer: isMobile
          ? _PublicDrawer(
              activeNav: activeNav,
              signedIn: session != null,
              isDark: isDark,
              onToggleTheme: onToggleTheme,
              onWorkspace: () => context.go(WorkspaceLifecycle.postLoginDestination(null)),
            )
          : null,
      body: Column(
        children: [
          _PublicSiteHeader(
            activeNav: activeNav,
            signedIn: session != null,
            isDark: isDark,
            onToggleTheme: onToggleTheme,
            onWorkspace: () => context.go(WorkspaceLifecycle.postLoginDestination(null)),
          ),
          Expanded(child: child),
          if (!isMobile) const _PublicSiteFooter(),
        ],
      ),
    );
  }
}

class _PublicSiteHeader extends StatelessWidget {
  const _PublicSiteHeader({
    required this.activeNav,
    required this.signedIn,
    required this.isDark,
    required this.onToggleTheme,
    required this.onWorkspace,
  });

  final String? activeNav;
  final bool signedIn;
  final bool isDark;
  final VoidCallback onToggleTheme;
  final VoidCallback onWorkspace;

  @override
  Widget build(BuildContext context) {
    final isMobile = EosResponsive.isMobile(context);
    return Material(
      color: context.eosColors.surface,
      child: DecoratedBox(
        decoration: BoxDecoration(
          border: Border(bottom: BorderSide(color: context.eosColors.outlineVariant)),
        ),
        child: Padding(
          padding: EdgeInsets.symmetric(
            horizontal: isMobile ? EosSpacing.md : EosSpacing.xl,
            vertical: EosSpacing.sm,
          ),
          child: Row(
            children: [
              if (isMobile)
                Builder(
                  builder: (ctx) => IconButton(
                    tooltip: 'Menu',
                    onPressed: () => Scaffold.of(ctx).openDrawer(),
                    icon: const Icon(Icons.menu),
                  ),
                ),
              InkWell(
                onTap: () => context.go(ExperienceRoutes.publicHome),
                child: Row(
                  children: [
                    const OwambeLogo(size: 28),
                    SizedBox(width: context.eos.spacing.xs),
                    Text(
                      'Owanbe',
                      style: context.eosText.titleLarge?.copyWith(color: EosColors.plum),
                    ),
                  ],
                ),
              ),
              if (!isMobile) ...[
                SizedBox(width: context.eos.spacing.xl),
                _link(context, 'Home', ExperienceRoutes.publicHome, activeNav == 'home'),
                _link(context, 'Explore Events', '/events', activeNav == 'events'),
                _link(context, 'Marketplace', ExperienceRoutes.marketplace, activeNav == 'marketplace'),
                _link(context, 'Plan an Event', ExperienceRoutes.planEvent, activeNav == 'plan'),
                _link(context, 'For Organizers', ExperienceRoutes.forOrganizers, activeNav == 'for-organizers'),
                _link(context, 'For Vendors', ExperienceRoutes.forVendors, activeNav == 'for-vendors'),
                _link(context, 'How It Works', ExperienceRoutes.howItWorks, activeNav == 'how'),
              ],
              const Spacer(),
              IconButton(
                tooltip: isDark ? 'Switch to light mode' : 'Switch to dark mode',
                onPressed: onToggleTheme,
                icon: Icon(isDark ? Icons.light_mode_outlined : Icons.dark_mode_outlined),
              ),
              if (!isMobile)
                TextButton(
                  onPressed: () => context.go(ExperienceRoutes.help),
                  child: const Text('Help'),
                ),
              if (signedIn)
                FilledButton(
                  onPressed: onWorkspace,
                  child: const Text('Continue to Workspace'),
                )
              else ...[
                TextButton(
                  onPressed: () => context.go(ExperienceRoutes.auth),
                  child: const Text('Sign In'),
                ),
                const SizedBox(width: 8),
                FilledButton(
                  onPressed: () => context.go(ExperienceRoutes.auth),
                  child: const Text('Get Started'),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _link(BuildContext context, String label, String path, bool active) {
    return Padding(
      padding: const EdgeInsets.only(right: 4),
      child: TextButton(
        onPressed: () => context.go(path),
        child: Text(
          label,
          style: context.eosText.labelLarge?.copyWith(
            color: active ? context.eosColors.primary : context.eosColors.onSurfaceVariant,
            fontWeight: active ? FontWeight.w700 : FontWeight.w500,
          ),
        ),
      ),
    );
  }
}

class _PublicDrawer extends StatelessWidget {
  const _PublicDrawer({
    required this.activeNav,
    required this.signedIn,
    required this.isDark,
    required this.onToggleTheme,
    required this.onWorkspace,
  });

  final String? activeNav;
  final bool signedIn;
  final bool isDark;
  final VoidCallback onToggleTheme;
  final VoidCallback onWorkspace;

  @override
  Widget build(BuildContext context) {
    return Drawer(
      child: ListView(
        children: [
          DrawerHeader(
            decoration: const BoxDecoration(color: EosColors.plumDark),
            child: Align(
              alignment: Alignment.bottomLeft,
              child: Text(
                'Owanbe',
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(color: Colors.white),
              ),
            ),
          ),
          _item(context, 'Home', ExperienceRoutes.publicHome),
          _item(context, 'Explore Events', '/events'),
          _item(context, 'Marketplace', ExperienceRoutes.marketplace),
          _item(context, 'Plan an Event', ExperienceRoutes.planEvent),
          _item(context, 'For Organizers', ExperienceRoutes.forOrganizers),
          _item(context, 'For Vendors', ExperienceRoutes.forVendors),
          _item(context, 'How It Works', ExperienceRoutes.howItWorks),
          _item(context, 'Help', ExperienceRoutes.help),
          ListTile(
            title: Text(isDark ? 'Switch to light mode' : 'Switch to dark mode'),
            leading: Icon(isDark ? Icons.light_mode_outlined : Icons.dark_mode_outlined),
            onTap: () {
              onToggleTheme();
              Navigator.pop(context);
            },
          ),
          const Divider(),
          if (signedIn)
            ListTile(
              title: const Text('Continue to Workspace'),
              leading: const Icon(Icons.workspaces_outlined),
              onTap: () {
                Navigator.pop(context);
                onWorkspace();
              },
            )
          else
            ListTile(
              title: const Text('Sign In / Get Started'),
              leading: const Icon(Icons.login),
              onTap: () {
                Navigator.pop(context);
                context.go(ExperienceRoutes.auth);
              },
            ),
        ],
      ),
    );
  }

  Widget _item(BuildContext context, String label, String path) {
    return ListTile(
      title: Text(label),
      onTap: () {
        Navigator.pop(context);
        context.go(path);
      },
    );
  }
}

class _PublicSiteFooter extends StatelessWidget {
  const _PublicSiteFooter();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      color: EosColors.plumDark,
      padding: const EdgeInsets.symmetric(vertical: EosSpacing.xl, horizontal: EosSpacing.xl),
      child: Wrap(
        alignment: WrapAlignment.spaceBetween,
        crossAxisAlignment: WrapCrossAlignment.center,
        spacing: 24,
        runSpacing: 12,
        children: [
          Text(
            '© ${DateTime.now().year} Owanbe · Discover. Plan. Celebrate.',
            style: context.eosText.bodySmall?.copyWith(color: Colors.white70),
          ),
          Wrap(
            spacing: 16,
            children: [
              _f(context, 'About', ExperienceRoutes.about),
              _f(context, 'Help', ExperienceRoutes.help),
              _f(context, 'Contact', ExperienceRoutes.contact),
              _f(context, 'Pricing', ExperienceRoutes.pricing),
              _f(context, 'Privacy', ExperienceRoutes.privacy),
              _f(context, 'Terms', ExperienceRoutes.terms),
            ],
          ),
        ],
      ),
    );
  }

  Widget _f(BuildContext context, String label, String path) {
    return TextButton(
      onPressed: () => context.go(path),
      child: Text(label, style: const TextStyle(color: Colors.white70)),
    );
  }
}
