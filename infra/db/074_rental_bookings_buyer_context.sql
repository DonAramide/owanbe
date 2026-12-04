-- Phase 074 — Additive buyer context on existing rental_bookings (Unified Marketplace V2V parity).
-- Mirrors 073_vendor_crm_buyer_context.sql for services CRM.
-- Does not create a second rental engine or marketplace.
-- Historical rows remain organizer/public buyers (buyer_kind = organizer, buyer_vendor_id NULL).

BEGIN;

ALTER TABLE rental_bookings
  ADD COLUMN IF NOT EXISTS buyer_kind TEXT NOT NULL DEFAULT 'organizer'
    CHECK (buyer_kind IN ('organizer', 'vendor'));

ALTER TABLE rental_bookings
  ADD COLUMN IF NOT EXISTS buyer_vendor_id UUID NULL REFERENCES vendors (id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS rental_bookings_buyer_vendor_idx
  ON rental_bookings (tenant_id, buyer_vendor_id, created_at DESC)
  WHERE buyer_vendor_id IS NOT NULL;

COMMENT ON COLUMN rental_bookings.buyer_kind IS
  'organizer (default / public or organizer booking) or vendor (vendor-as-buyer path).';

COMMENT ON COLUMN rental_bookings.buyer_vendor_id IS
  'When buyer_kind=vendor, the procuring vendor. Null for organizer/public bookings.';

COMMIT;
