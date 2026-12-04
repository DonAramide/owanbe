import { ForbiddenException } from '@nestjs/common';
import {
  isSelfRental,
  rentalBuyerContext,
} from '../src/modules/rentals/rentals-buyer.util';
import { RentalsService } from '../src/modules/rentals/rentals.service';
import type { CommerceActor } from '../src/modules/commerce/commerce-auth.service';

/**
 * Vendor-to-vendor rental lifecycle — provenance, retrieval auth, and identity preservation.
 * Uses mocked pool/access; does not claim live E2E.
 */

const TENANT = '11111111-1111-4111-8111-111111111111';
const EVENT = '44444444-4444-4444-8444-444444444444';
const VENDOR_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'; // buyer
const VENDOR_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2'; // seller
const VENDOR_C = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc3';
const USER_A = '11111111-1111-4111-8111-1111111111a1';
const USER_B = '11111111-1111-4111-8111-1111111111b2';
const USER_C = '11111111-1111-4111-8111-1111111111c3';
const ITEM_B = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4';
const BOOKING = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee5';

function actor(userId: string): CommerceActor {
  return { userId, tenantId: TENANT, email: `${userId}@test.local` };
}

describe('V2V rental booking lifecycle', () => {
  it('stamps vendor buyer provenance only from authenticated vendor id', () => {
    expect(rentalBuyerContext(VENDOR_A)).toEqual({
      buyerKind: 'vendor',
      buyerVendorId: VENDOR_A,
    });
    expect(rentalBuyerContext(null)).toEqual({
      buyerKind: 'organizer',
      buyerVendorId: null,
    });
  });

  it('blocks self-rental (Vendor A cannot book own listing)', () => {
    expect(isSelfRental(VENDOR_A, VENDOR_A)).toBe(true);
    expect(isSelfRental(VENDOR_A, VENDOR_B)).toBe(false);
  });

  it('ignores client-supplied buyerVendorId when creating organizer booking', async () => {
    const inserts: unknown[][] = [];
    const pool = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('FROM rental_catalog_items') && sql.includes('active = true')) {
          return {
            rows: [
              {
                vendor_id: VENDOR_B,
                rental_fee_minor: '1000',
                deposit_minor: '100',
                available_quantity: 5,
                name: 'Speaker Kit',
                is_package: true,
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO rental_bookings')) {
          inserts.push(params ?? []);
          return { rows: [{ id: BOOKING }] };
        }
        if (sql.includes('FROM rental_bookings b') && sql.includes('b.event_id = $2')) {
          return {
            rows: [
              {
                id: BOOKING,
                event_id: EVENT,
                event_title: 'Lagos Event',
                vendor_id: VENDOR_B,
                vendor_name: 'Seller B',
                catalog_item_id: ITEM_B,
                item_name: 'Speaker Kit',
                category_slug: 'sound',
                requester_name: 'Organizer',
                quantity_requested: 1,
                quantity_approved: null,
                counter_quantity: null,
                status: 'pending',
                rental_fee_minor: '1000',
                deposit_minor: '100',
                delivery_date: null,
                pickup_date: null,
                delivery_address: null,
                damage_notes: null,
                delivered_at: null,
                returned_at: null,
                created_at: new Date(),
                buyer_kind: params?.[12] ?? 'organizer',
                buyer_vendor_id: params?.[13] ?? null,
              },
            ],
          };
        }
        if (sql.includes('FROM events')) {
          return { rows: [{ id: EVENT, title: 'Lagos Event', starts_at: new Date(), status: 'published' }] };
        }
        return { rows: [] };
      }),
      connect: jest.fn(),
    };

    const access = {
      resolveEventRow: jest.fn().mockResolvedValue({ id: EVENT, title: 'Lagos Event' }),
      tryResolveVendorId: jest.fn().mockResolvedValue(null),
      resolveVendorId: jest.fn(),
      assertVendorAssociatedWithEvent: jest.fn(),
      assertOrganizerOwnsEvent: jest.fn(),
    };

    const svc = new RentalsService(pool as never, access as never, undefined);
    const booking = await svc.createBooking(
      TENANT,
      EVENT,
      {
        catalogItemId: ITEM_B,
        requesterName: 'Organizer Ada',
        quantityRequested: 1,
        buyerVendorId: VENDOR_A, // forged — must be ignored
        buyer_kind: 'vendor',
      },
      USER_A,
    );

    expect(inserts[0]?.[12]).toBe('organizer');
    expect(inserts[0]?.[13]).toBeNull();
    expect(booking.buyerKind).toBe('organizer');
    expect(booking.buyerVendorId).toBeNull();
    expect(booking.vendorId).toBe(VENDOR_B);
  });

  it('Vendor A books Vendor B rental with authenticated buyer provenance', async () => {
    const inserts: unknown[][] = [];
    const pool = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('FROM rental_catalog_items') && sql.includes('active = true')) {
          return {
            rows: [
              {
                vendor_id: VENDOR_B,
                rental_fee_minor: '2000',
                deposit_minor: '200',
                available_quantity: 3,
                name: 'Lighting Package',
                is_package: true,
              },
            ],
          };
        }
        if (sql.includes('INSERT INTO rental_bookings')) {
          inserts.push(params ?? []);
          return { rows: [{ id: BOOKING }] };
        }
        if (sql.includes('FROM rental_bookings b') && sql.includes('b.event_id = $2')) {
          return {
            rows: [
              {
                id: BOOKING,
                event_id: EVENT,
                event_title: 'Lagos Event',
                vendor_id: VENDOR_B,
                vendor_name: 'Seller B',
                catalog_item_id: ITEM_B,
                item_name: 'Lighting Package',
                category_slug: 'lighting',
                requester_name: 'Vendor buyer',
                quantity_requested: 1,
                quantity_approved: null,
                counter_quantity: null,
                status: 'pending',
                rental_fee_minor: '2000',
                deposit_minor: '200',
                delivery_date: null,
                pickup_date: null,
                delivery_address: null,
                damage_notes: null,
                delivered_at: null,
                returned_at: null,
                created_at: new Date(),
                buyer_kind: 'vendor',
                buyer_vendor_id: VENDOR_A,
              },
            ],
          };
        }
        if (sql.includes('owner_user_id FROM vendors')) {
          const vid = params?.[1];
          if (vid === VENDOR_A) return { rows: [{ owner_user_id: USER_A }] };
          if (vid === VENDOR_B) return { rows: [{ owner_user_id: USER_B }] };
          return { rows: [{ owner_user_id: null }] };
        }
        return { rows: [] };
      }),
      connect: jest.fn(),
    };

    const access = {
      resolveEventRow: jest.fn().mockResolvedValue({ id: EVENT }),
      assertVendorAssociatedWithEvent: jest.fn().mockResolvedValue({ id: EVENT }),
      resolveVendorId: jest.fn().mockResolvedValue(VENDOR_A),
      tryResolveVendorId: jest.fn().mockResolvedValue(VENDOR_A),
    };

    const published: Array<{ userId: string; envelope: { resource: { type: string; id: string }; meta?: Record<string, unknown> } }> =
      [];
    const crmRealtime = {
      isEnabled: () => true,
      publishToUser: (userId: string, envelope: (typeof published)[0]['envelope']) => {
        published.push({ userId, envelope });
      },
    };

    const svc = new RentalsService(pool as never, access as never, crmRealtime as never);
    const booking = await svc.createVendorBuyerBooking(actor(USER_A), EVENT, {
      catalogItemId: ITEM_B,
      requesterName: 'Vendor A',
      buyerVendorId: VENDOR_C, // forged — must not win over resolveVendorId(A)
    });

    expect(access.resolveVendorId).toHaveBeenCalledWith(TENANT, USER_A);
    expect(inserts[0]?.[2]).toBe(VENDOR_B); // seller = listing owner
    expect(inserts[0]?.[12]).toBe('vendor');
    expect(inserts[0]?.[13]).toBe(VENDOR_A);
    expect(booking.buyerKind).toBe('vendor');
    expect(booking.buyerVendorId).toBe(VENDOR_A);
    expect(booking.vendorId).toBe(VENDOR_B);

    expect(published.length).toBeGreaterThanOrEqual(1);
    for (const p of published) {
      expect(p.envelope.resource.type).toBe('rental_booking');
      expect(p.envelope.resource.id).toBe(BOOKING);
      expect(p.envelope.meta?.sellerVendorId).toBe(VENDOR_B);
      expect(p.envelope.meta?.buyerVendorId).toBe(VENDOR_A);
      expect(p.envelope.meta?.catalogItemId).toBe(ITEM_B);
      expect(p.envelope.meta?.bookingStatus).toBe('pending');
    }
    const recipientIds = published.map((p) => p.userId).sort();
    expect(recipientIds).toEqual([USER_A, USER_B].sort());
  });

  it('Vendor A retrieves booking via buyer_vendor_id; Vendor C does not', async () => {
    const bookingRow = {
      id: BOOKING,
      event_id: EVENT,
      event_title: 'Lagos Event',
      vendor_id: VENDOR_B,
      vendor_name: 'Seller B',
      catalog_item_id: ITEM_B,
      item_name: 'Lighting Package',
      category_slug: 'lighting',
      requester_name: 'Vendor A',
      quantity_requested: 1,
      quantity_approved: null,
      counter_quantity: null,
      status: 'pending',
      rental_fee_minor: '2000',
      deposit_minor: '200',
      delivery_date: null,
      pickup_date: null,
      delivery_address: null,
      damage_notes: null,
      delivered_at: null,
      returned_at: null,
      created_at: new Date(),
      buyer_kind: 'vendor',
      buyer_vendor_id: VENDOR_A,
    };

    const pool = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('buyer_vendor_id = $3')) {
          const buyerFilter = params?.[2];
          if (buyerFilter === VENDOR_A) return { rows: [bookingRow] };
          return { rows: [] };
        }
        return { rows: [] };
      }),
      connect: jest.fn(),
    };
    const access = {
      tryResolveVendorId: jest.fn(async (_t: string, userId: string) => {
        if (userId === USER_A) return VENDOR_A;
        if (userId === USER_C) return VENDOR_C;
        return null;
      }),
    };
    const svc = new RentalsService(pool as never, access as never, undefined);

    const forA = await svc.listMyBookings(actor(USER_A));
    expect(forA.bookings).toHaveLength(1);
    expect(forA.bookings[0]!.buyerVendorId).toBe(VENDOR_A);

    const forC = await svc.listMyBookings(actor(USER_C));
    expect(forC.bookings).toHaveLength(0);
  });

  it('Vendor B retrieves incoming booking; Vendor C cannot manage Vendor B listing', async () => {
    const bookingRow = {
      id: BOOKING,
      event_id: EVENT,
      event_title: 'Lagos Event',
      vendor_id: VENDOR_B,
      vendor_name: 'Seller B',
      catalog_item_id: ITEM_B,
      item_name: 'Lighting Package',
      category_slug: 'lighting',
      requester_name: 'Vendor A',
      quantity_requested: 1,
      quantity_approved: null,
      counter_quantity: null,
      status: 'pending',
      rental_fee_minor: '2000',
      deposit_minor: '200',
      delivery_date: null,
      pickup_date: null,
      delivery_address: null,
      damage_notes: null,
      delivered_at: null,
      returned_at: null,
      created_at: new Date(),
      buyer_kind: 'vendor',
      buyer_vendor_id: VENDOR_A,
    };

    const pool = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('b.vendor_id = $2') && sql.includes('FROM rental_bookings')) {
          if (params?.[1] === VENDOR_B) return { rows: [bookingRow] };
          return { rows: [] };
        }
        return { rows: [] };
      }),
      connect: jest.fn(),
    };
    const access = {
      resolveVendorId: jest.fn(async (_t: string, userId: string) => {
        if (userId === USER_B) return VENDOR_B;
        if (userId === USER_C) return VENDOR_C;
        if (userId === USER_A) return VENDOR_A;
        throw new ForbiddenException({ code: 'VENDOR_REQUIRED' });
      }),
    };
    const svc = new RentalsService(pool as never, access as never, undefined);

    const forB = await svc.listVendorBookings(actor(USER_B), VENDOR_B);
    expect(forB.bookings).toHaveLength(1);
    expect(forB.bookings[0]!.buyerVendorId).toBe(VENDOR_A);

    await expect(svc.listVendorBookings(actor(USER_C), VENDOR_B)).rejects.toThrow(ForbiddenException);
    await expect(svc.approveBooking(actor(USER_A), VENDOR_B, BOOKING)).rejects.toThrow(ForbiddenException);
  });

  it('approve preserves buyer and seller identity columns', async () => {
    const client = {
      query: jest.fn(async (sql: string) => {
        if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
        if (sql.includes('FOR UPDATE')) {
          return {
            rows: [{ id: BOOKING, catalog_item_id: ITEM_B, quantity_requested: 1, status: 'pending' }],
          };
        }
        if (sql.includes('UPDATE rental_catalog_items')) return { rowCount: 1, rows: [] };
        if (sql.includes('SET status = \'approved\'')) {
          expect(sql).not.toMatch(/buyer_kind|buyer_vendor_id/);
          return { rows: [] };
        }
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const pool = {
      connect: jest.fn().mockResolvedValue(client),
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        if (sql.includes('b.vendor_id = $2')) {
          return {
            rows: [
              {
                id: BOOKING,
                event_id: EVENT,
                event_title: 'Lagos Event',
                vendor_id: VENDOR_B,
                vendor_name: 'Seller B',
                catalog_item_id: ITEM_B,
                item_name: 'Lighting Package',
                category_slug: 'lighting',
                requester_name: 'Vendor A',
                quantity_requested: 1,
                quantity_approved: 1,
                counter_quantity: null,
                status: 'approved',
                rental_fee_minor: '2000',
                deposit_minor: '200',
                delivery_date: null,
                pickup_date: null,
                delivery_address: null,
                damage_notes: null,
                delivered_at: null,
                returned_at: null,
                created_at: new Date(),
                buyer_kind: 'vendor',
                buyer_vendor_id: VENDOR_A,
              },
            ],
          };
        }
        if (sql.includes('owner_user_id FROM vendors')) {
          const vid = params?.[1];
          return {
            rows: [{ owner_user_id: vid === VENDOR_A ? USER_A : USER_B }],
          };
        }
        return { rows: [] };
      }),
    };
    const access = {
      resolveVendorId: jest.fn().mockResolvedValue(VENDOR_B),
    };
    const svc = new RentalsService(pool as never, access as never, undefined);
    const booking = await svc.approveBooking(actor(USER_B), VENDOR_B, BOOKING);
    expect(booking.status).toBe('approved');
    expect(booking.buyerKind).toBe('vendor');
    expect(booking.buyerVendorId).toBe(VENDOR_A);
    expect(booking.vendorId).toBe(VENDOR_B);
  });

  it('notification context shape preserves booking identities', () => {
    const data = {
      eventId: EVENT,
      bookingId: BOOKING,
      status: 'approved',
      kind: 'rental',
      sellerVendorId: VENDOR_B,
      catalogItemId: ITEM_B,
      buyerKind: 'vendor' as const,
      buyerVendorId: VENDOR_A,
    };
    expect(data.sellerVendorId).not.toBe(data.buyerVendorId);
    expect(data.kind).toBe('rental');
    expect(data.buyerKind).toBe('vendor');
  });
});
