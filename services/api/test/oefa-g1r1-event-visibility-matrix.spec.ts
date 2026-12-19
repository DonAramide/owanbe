/**
 * OEFA G1-R1 — Public event visibility matrix against domain rules.
 * Uses existing Phase 14 helpers; does not invent new visibility states.
 */
import {
  assertEventPurchaseEligible,
  isPublicEventPageAllowed,
  isPubliclyDiscoverable,
} from '../src/modules/commerce/event-visibility-rules';

const publicMeta = {
  eventAccessMode: 'PUBLIC_TICKETED',
  listingVisibility: 'public',
};

describe('OEFA G1-R1 public event visibility matrix', () => {
  it('published public ticketed → discoverable + page allowed', () => {
    expect(isPubliclyDiscoverable({ status: 'published', metadata: publicMeta })).toBe(true);
    expect(isPublicEventPageAllowed({ status: 'published', metadata: publicMeta })).toBe(true);
    expect(assertEventPurchaseEligible({ status: 'published', metadata: publicMeta })).toBeNull();
  });

  it('draft → not discoverable, page blocked, purchase EVENT_DRAFT', () => {
    expect(isPubliclyDiscoverable({ status: 'draft', metadata: publicMeta })).toBe(false);
    expect(isPublicEventPageAllowed({ status: 'draft', metadata: publicMeta })).toBe(false);
    expect(assertEventPurchaseEligible({ status: 'draft', metadata: publicMeta })?.code).toBe(
      'EVENT_DRAFT',
    );
  });

  it('unpublished-family (cancelled) → not discoverable; purchase EVENT_CANCELLED', () => {
    expect(isPubliclyDiscoverable({ status: 'cancelled', metadata: publicMeta })).toBe(false);
    expect(isPublicEventPageAllowed({ status: 'cancelled', metadata: publicMeta })).toBe(false);
    expect(assertEventPurchaseEligible({ status: 'cancelled', metadata: publicMeta })?.code).toBe(
      'EVENT_CANCELLED',
    );
  });

  it('private listing → not discoverable, page blocked', () => {
    const meta = { ...publicMeta, listingVisibility: 'private' };
    expect(isPubliclyDiscoverable({ status: 'published', metadata: meta })).toBe(false);
    expect(isPublicEventPageAllowed({ status: 'published', metadata: meta })).toBe(false);
  });

  it('hidden listing → not discoverable, page blocked', () => {
    const meta = { ...publicMeta, listingVisibility: 'hidden' };
    expect(isPubliclyDiscoverable({ status: 'published', metadata: meta })).toBe(false);
    expect(isPublicEventPageAllowed({ status: 'published', metadata: meta })).toBe(false);
  });

  it('invite_only + PRIVATE_INVITATION → not discoverable; page blocked when access explicit', () => {
    const meta = {
      eventAccessMode: 'PRIVATE_INVITATION',
      listingVisibility: 'invite_only',
    };
    expect(isPubliclyDiscoverable({ status: 'published', metadata: meta })).toBe(false);
    expect(isPublicEventPageAllowed({ status: 'published', metadata: meta })).toBe(false);
  });

  it('invite_only listing with PUBLIC_TICKETED → not discoverable; page allowed (deep link)', () => {
    const meta = {
      eventAccessMode: 'PUBLIC_TICKETED',
      listingVisibility: 'invite_only',
    };
    expect(isPubliclyDiscoverable({ status: 'published', metadata: meta })).toBe(false);
    expect(isPublicEventPageAllowed({ status: 'published', metadata: meta })).toBe(true);
  });

  it('live status remains discoverable when public', () => {
    expect(isPubliclyDiscoverable({ status: 'live', metadata: publicMeta })).toBe(true);
  });

  it('completed is discoverable-family but not saleable', () => {
    expect(isPubliclyDiscoverable({ status: 'completed', metadata: publicMeta })).toBe(true);
    expect(assertEventPurchaseEligible({ status: 'completed', metadata: publicMeta })?.code).toBe(
      'EVENT_COMPLETED',
    );
  });
});
