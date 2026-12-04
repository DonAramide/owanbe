/**
 * Canonical personal phone normalization (E.164) for `users.phone_e164`.
 *
 * Accepts common local/international inputs and returns `+<digits>`.
 * Returns `null` when the input is empty (caller treats as "clear") and
 * `undefined` when the input is non-empty but not a valid phone number.
 */
const E164 = /^\+[1-9]\d{7,14}$/;

export function normalizeE164Phone(raw: string | null | undefined): string | null | undefined {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (trimmed.length === 0) return null;

  // Only digits and a single leading '+' survive; any other letter/symbol is invalid.
  if (/[A-Za-z]/.test(trimmed)) return undefined;
  let compact = trimmed.replace(/[\s().-]/g, '');
  if (compact.startsWith('00')) compact = `+${compact.slice(2)}`;
  if (!/^\+?\d+$/.test(compact)) return undefined;

  let candidate: string;
  if (compact.startsWith('+')) {
    candidate = compact;
  } else if (compact.startsWith('0') && compact.length >= 10 && compact.length <= 12) {
    // Nigerian national format (Owanbe default market), consistent with IdentityService.normalizePhone.
    candidate = `+234${compact.slice(1)}`;
  } else if (compact.length >= 10) {
    candidate = `+${compact}`;
  } else {
    return undefined;
  }

  return E164.test(candidate) ? candidate : undefined;
}
