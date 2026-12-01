/**
 * RAN numbers: the member ID issued by the Royal Ambassadors of Nigeria
 * national portal, e.g. "RAN/NAT-0012". The prefix never changes; the digits
 * can be any length and leading zeros are part of the number, so
 * "RAN/NAT-0012" and "RAN/NAT-12" are different numbers.
 *
 * A member's RAN number, when set, is the ID the portal shows first; the
 * association's own member ID (PBARA-000123) stays as a secondary reference.
 */

export const RAN_PREFIX = "RAN/NAT-";

/** Longest digit run accepted after the prefix. */
export const RAN_MAX_DIGITS = 12;

export const RAN_NUMBER_PATTERN = new RegExp(`^RAN/NAT-\\d{1,${RAN_MAX_DIGITS}}$`);

export const RAN_FORMAT_MESSAGE = `Use the format ${RAN_PREFIX}0123 (the digits after "${RAN_PREFIX}")`;

/**
 * Tidies what someone typed into the stored form: "ran/nat - 0012" or just
 * "0012" → "RAN/NAT-0012". Empty → null. Anything else is returned tidied
 * (upper-case, no spaces) so validation can reject it with a clear message.
 */
export function normalizeRanNumber(value: string | null | undefined): string | null {
  const compact = String(value ?? "").replace(/\s+/g, "").toUpperCase();
  if (!compact) return null;
  if (/^\d+$/.test(compact)) return `${RAN_PREFIX}${compact}`;
  return compact;
}

/** The ID to show for a member: the RAN number when set, otherwise the association ID. */
export function displayMemberNumber(member: { ranNumber?: string | null; memberId?: string | null }) {
  return member.ranNumber || member.memberId || null;
}

/** Audit-log note for a RAN number change, or null when it didn't change. */
export function ranChangeNote(before: string | null | undefined, after: string | null | undefined) {
  const from = before || null;
  const to = after || null;
  if (from === to) return null;
  if (!from) return `RAN number set to ${to}`;
  if (!to) return `RAN number ${from} removed`;
  return `RAN number changed from ${from} to ${to}`;
}
