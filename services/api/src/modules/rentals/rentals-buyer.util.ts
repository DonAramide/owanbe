/** Pure helpers for vendor-as-buyer rentals. No new booking table. */

export type RentalBuyerKind = 'organizer' | 'vendor';

export function isSelfRental(buyerVendorId: string | null | undefined, providerVendorId: string): boolean {
  if (!buyerVendorId) return false;
  return buyerVendorId === providerVendorId;
}

/** Packages are rented as one offering; SKUs keep requested quantity. */
export function resolveRentalQuantity(isPackage: boolean, quantityRequested: number): number {
  if (isPackage) return 1;
  return Math.floor(Number(quantityRequested) || 0);
}

/** Persisted buyer provenance on rental_bookings (074). Organizer/public → organizer. */
export function rentalBuyerContext(buyerVendorId: string | null | undefined): {
  buyerKind: RentalBuyerKind;
  buyerVendorId: string | null;
} {
  if (buyerVendorId) {
    return { buyerKind: 'vendor', buyerVendorId };
  }
  return { buyerKind: 'organizer', buyerVendorId: null };
}
