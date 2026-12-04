import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../eos/eos.dart';
import '../../../portals/customer/models/rentals_models.dart';
import '../../../portals/customer/providers/rentals_providers.dart';
import '../providers/vendor_providers.dart';
import '../widgets/vendor_empty_state.dart';

/// Seller operational rentals: live inventory + incoming bookings.
///
/// Catalogue/package authoring remains on `/vendor/offerings`.
/// Ownership for mutations uses [canonicalVendorIdProvider] only.
class VendorRentalsScreen extends ConsumerStatefulWidget {
  const VendorRentalsScreen({super.key});

  @override
  ConsumerState<VendorRentalsScreen> createState() => _VendorRentalsScreenState();
}

class _VendorRentalsScreenState extends ConsumerState<VendorRentalsScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabs;
  String? _actionBusyId;

  @override
  void initState() {
    super.initState();
    _tabs = TabController(length: 2, vsync: this);
  }

  @override
  void dispose() {
    _tabs.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    refreshRentals(ref);
  }

  Future<void> _runAction({
    required String vendorId,
    required String bookingId,
    required String action,
    Map<String, dynamic>? body,
  }) async {
    setState(() => _actionBusyId = bookingId);
    try {
      await ref.read(rentalsApiProvider).vendorAction(vendorId, bookingId, action, body);
      refreshRentals(ref);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Booking $action succeeded')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not $action: $e'), backgroundColor: Colors.redAccent),
      );
    } finally {
      if (mounted) setState(() => _actionBusyId = null);
    }
  }

  Future<void> _promptReturn(String vendorId, RentalBooking booking) async {
    final notes = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Mark returned'),
        content: TextField(
          controller: notes,
          decoration: const InputDecoration(
            labelText: 'Damage notes (optional)',
            hintText: 'Leave blank if no damage',
          ),
          maxLines: 3,
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Return')),
        ],
      ),
    );
    final text = notes.text.trim();
    notes.dispose();
    if (ok != true) return;
    await _runAction(
      vendorId: vendorId,
      bookingId: booking.id,
      action: 'return',
      body: text.isEmpty ? null : {'damageNotes': text},
    );
  }

  Future<void> _promptCounter(String vendorId, RentalBooking booking) async {
    final qty = TextEditingController(text: '${booking.quantityRequested}');
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Counter quantity'),
        content: TextField(
          controller: qty,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'Proposed quantity'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Send counter')),
        ],
      ),
    );
    final n = int.tryParse(qty.text.trim()) ?? 0;
    qty.dispose();
    if (ok != true || n < 1) return;
    await _runAction(
      vendorId: vendorId,
      bookingId: booking.id,
      action: 'counter',
      body: {'counterQuantity': n},
    );
  }

  @override
  Widget build(BuildContext context) {
    final vendorAsync = ref.watch(canonicalVendorIdProvider);

    return Scaffold(
      backgroundColor: EosColors.plumDark,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        title: Text(
          'Rentals',
          style: context.eosText.titleLarge?.copyWith(color: Colors.white, fontWeight: FontWeight.bold),
        ),
        actions: [
          TextButton(
            onPressed: () => context.push('/vendor/offerings'),
            child: const Text('Offerings', style: TextStyle(color: EosColors.champagne)),
          ),
        ],
        bottom: TabBar(
          controller: _tabs,
          indicatorColor: EosColors.champagne,
          labelColor: EosColors.champagne,
          unselectedLabelColor: Colors.white60,
          tabs: const [
            Tab(text: 'Inventory'),
            Tab(text: 'Bookings'),
          ],
        ),
      ),
      body: vendorAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Text('$e', style: const TextStyle(color: Colors.white70), textAlign: TextAlign.center),
          ),
        ),
        data: (vendorId) {
          if (vendorId.isEmpty) {
            return const VendorEmptyState(
              title: 'Vendor identity required',
              message: 'Sign in as a vendor to manage rental stock and bookings.',
            );
          }
          return TabBarView(
            controller: _tabs,
            children: [
              _InventoryTab(vendorId: vendorId, onRefresh: _refresh),
              _BookingsTab(
                vendorId: vendorId,
                busyBookingId: _actionBusyId,
                onRefresh: _refresh,
                onApprove: (b) => _runAction(vendorId: vendorId, bookingId: b.id, action: 'approve'),
                onDecline: (b) => _runAction(vendorId: vendorId, bookingId: b.id, action: 'decline'),
                onCounter: (b) => _promptCounter(vendorId, b),
                onDeliver: (b) => _runAction(vendorId: vendorId, bookingId: b.id, action: 'deliver'),
                onReturn: (b) => _promptReturn(vendorId, b),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _InventoryTab extends ConsumerWidget {
  const _InventoryTab({required this.vendorId, required this.onRefresh});

  final String vendorId;
  final Future<void> Function() onRefresh;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(vendorRentalsInventoryProvider(vendorId));
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: async.when(
        loading: () => ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          children: const [
            SizedBox(height: 120),
            Center(child: CircularProgressIndicator()),
          ],
        ),
        error: (e, _) => ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(24),
          children: [
            Text('Could not load inventory: $e', style: const TextStyle(color: Colors.white70)),
            const SizedBox(height: 12),
            FilledButton.tonal(onPressed: onRefresh, child: const Text('Retry')),
          ],
        ),
        data: (data) {
          final items = data.items;
          if (items.isEmpty) {
            return ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: [
                const VendorEmptyState(
                  title: 'No rental inventory yet',
                  message:
                      'Create a rental package under My Services & Rentals (Offerings). Stock quantities appear here for marketplace bookings.',
                  icon: Icons.inventory_2_outlined,
                ),
                const SizedBox(height: 12),
                FilledButton.tonal(
                  onPressed: () => context.push('/vendor/offerings'),
                  child: const Text('Open offerings'),
                ),
              ],
            );
          }
          return ListView.separated(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(16),
            itemCount: items.length + 1,
            separatorBuilder: (_, _) => const SizedBox(height: 8),
            itemBuilder: (context, i) {
              if (i == 0) {
                return Text(
                  'LIVE CATALOGUE STOCK',
                  style: context.eosText.labelLarge?.copyWith(
                    color: EosColors.champagne,
                    fontWeight: FontWeight.bold,
                  ),
                );
              }
              final item = items[i - 1];
              return _InventoryTile(item: item);
            },
          );
        },
      ),
    );
  }
}

class _InventoryTile extends StatelessWidget {
  const _InventoryTile({required this.item});

  final RentalCatalogItem item;

  String _fee(int minor) => '₦${(minor / 100).toStringAsFixed(0)}';

  @override
  Widget build(BuildContext context) {
    return Card(
      color: Colors.white.withValues(alpha: 0.04),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: const BorderSide(color: Colors.white10),
      ),
      child: ListTile(
        leading: Icon(
          item.isPackage ? Icons.inventory_2 : Icons.handyman_outlined,
          color: EosColors.champagne,
        ),
        title: Text(
          item.name,
          style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
        ),
        subtitle: Text(
          '${item.categorySlug}'
          '${item.isPackage ? ' · package' : ''}'
          '${item.active ? '' : ' · inactive'}\n'
          'Avail ${item.availableQuantity} · Reserved ${item.reservedQuantity} · Total ${item.totalQuantity}\n'
          'Fee ${_fee(item.rentalFeeMinor)} · Deposit ${_fee(item.depositMinor)}',
          style: const TextStyle(color: Colors.white54, height: 1.35),
        ),
        isThreeLine: true,
      ),
    );
  }
}

class _BookingsTab extends ConsumerWidget {
  const _BookingsTab({
    required this.vendorId,
    required this.busyBookingId,
    required this.onRefresh,
    required this.onApprove,
    required this.onDecline,
    required this.onCounter,
    required this.onDeliver,
    required this.onReturn,
  });

  final String vendorId;
  final String? busyBookingId;
  final Future<void> Function() onRefresh;
  final Future<void> Function(RentalBooking) onApprove;
  final Future<void> Function(RentalBooking) onDecline;
  final Future<void> Function(RentalBooking) onCounter;
  final Future<void> Function(RentalBooking) onDeliver;
  final Future<void> Function(RentalBooking) onReturn;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(vendorRentalsBookingsProvider(vendorId));
    return RefreshIndicator(
      onRefresh: onRefresh,
      child: async.when(
        loading: () => ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          children: const [
            SizedBox(height: 120),
            Center(child: CircularProgressIndicator()),
          ],
        ),
        error: (e, _) => ListView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(24),
          children: [
            Text('Could not load bookings: $e', style: const TextStyle(color: Colors.white70)),
            const SizedBox(height: 12),
            FilledButton.tonal(onPressed: onRefresh, child: const Text('Retry')),
          ],
        ),
        data: (bookings) {
          if (bookings.isEmpty) {
            return ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: const [
                VendorEmptyState(
                  title: 'No incoming rental bookings',
                  message:
                      'Organizer and vendor-buyer rental requests for your catalogue appear here. Status updates refresh via CRM SSE and pull-to-refresh.',
                  icon: Icons.event_available_outlined,
                ),
              ],
            );
          }
          return ListView.separated(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(16),
            itemCount: bookings.length + 1,
            separatorBuilder: (_, _) => const SizedBox(height: 8),
            itemBuilder: (context, i) {
              if (i == 0) {
                return Text(
                  'INCOMING RENTAL BOOKINGS',
                  style: context.eosText.labelLarge?.copyWith(
                    color: EosColors.champagne,
                    fontWeight: FontWeight.bold,
                  ),
                );
              }
              final booking = bookings[i - 1];
              final busy = busyBookingId == booking.id;
              return _BookingTile(
                booking: booking,
                busy: busy,
                onApprove: () => onApprove(booking),
                onDecline: () => onDecline(booking),
                onCounter: () => onCounter(booking),
                onDeliver: () => onDeliver(booking),
                onReturn: () => onReturn(booking),
              );
            },
          );
        },
      ),
    );
  }
}

class _BookingTile extends StatelessWidget {
  const _BookingTile({
    required this.booking,
    required this.busy,
    required this.onApprove,
    required this.onDecline,
    required this.onCounter,
    required this.onDeliver,
    required this.onReturn,
  });

  final RentalBooking booking;
  final bool busy;
  final VoidCallback onApprove;
  final VoidCallback onDecline;
  final VoidCallback onCounter;
  final VoidCallback onDeliver;
  final VoidCallback onReturn;

  String _fee(int minor) => '₦${(minor / 100).toStringAsFixed(0)}';

  Color _statusColor() {
    switch (booking.status) {
      case 'pending':
        return Colors.amberAccent;
      case 'countered':
        return Colors.orangeAccent;
      case 'approved':
        return Colors.lightGreenAccent;
      case 'delivered':
        return Colors.cyanAccent;
      case 'returned':
        return Colors.white54;
      case 'declined':
        return Colors.redAccent;
      default:
        return Colors.white70;
    }
  }

  @override
  Widget build(BuildContext context) {
    final buyerLabel = booking.buyerKind == 'vendor'
        ? 'Vendor buyer${booking.buyerVendorId != null ? ' · ${booking.buyerVendorId!.substring(0, 8)}…' : ''}'
        : 'Organizer buyer';

    return Card(
      color: Colors.white.withValues(alpha: 0.04),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: const BorderSide(color: Colors.white10),
      ),
      child: Padding(
        padding: const EdgeInsets.fromLTRB(12, 12, 12, 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    booking.itemName,
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
                  ),
                ),
                Text(
                  booking.status.toUpperCase(),
                  style: TextStyle(color: _statusColor(), fontWeight: FontWeight.bold, fontSize: 11),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              '${booking.eventTitle} · ${booking.requesterName}\n'
              '$buyerLabel\n'
              'Qty ${booking.quantityRequested}'
              '${booking.quantityApproved != null ? ' → approved ${booking.quantityApproved}' : ''}'
              '${booking.counterQuantity != null ? ' · counter ${booking.counterQuantity}' : ''}\n'
              'Fee ${_fee(booking.rentalFeeMinor)} · Deposit ${_fee(booking.depositMinor)}',
              style: const TextStyle(color: Colors.white54, height: 1.35, fontSize: 13),
            ),
            if (busy)
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 8),
                child: LinearProgressIndicator(),
              )
            else ...[
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 4,
                children: [
                  if (booking.isPending || booking.isCountered) ...[
                    FilledButton(
                      onPressed: onApprove,
                      child: const Text('Approve'),
                    ),
                    if (booking.isPending)
                      OutlinedButton(
                        onPressed: onCounter,
                        child: const Text('Counter'),
                      ),
                    TextButton(
                      onPressed: onDecline,
                      child: const Text('Decline', style: TextStyle(color: Colors.redAccent)),
                    ),
                  ],
                  if (booking.isApproved)
                    FilledButton(
                      onPressed: onDeliver,
                      child: const Text('Deliver'),
                    ),
                  if (booking.isDelivered)
                    FilledButton(
                      onPressed: onReturn,
                      child: const Text('Return'),
                    ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
