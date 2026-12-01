import AmbassadorDao from "@/dao/ambassador";
import { httpError } from "@/helpers/http-error";
import { normalizeRanNumber } from "@/helpers/ran-number";

/**
 * RAN number uniqueness. No two member records (of any status) may share a
 * RAN number. Numbers are checked before anything is saved; the database's
 * unique index is the last guard for two saves racing each other.
 *
 * Who holds a number is only named to people allowed to see that member:
 * association admins always, chapter officers only for their own chapters.
 */

export type RanOwner = {
  id: string;
  fullName: string;
  chapterName: string | null;
  churchName: string | null;
  status: string;
};

/** A RAN number that is already taken. `owner` is null when the caller may not see who holds it. */
export type RanConflict = { ranNumber: string; owner: RanOwner | null };

export type RanCheckOptions = {
  /** The member being edited, so its own number doesn't count as taken. */
  excludeId?: string;
  /** Chapters whose members may be named; omit to name every owner (association side). */
  visibleChapterIds?: string[];
};

const refId = (ref: unknown) => String((ref as { _id?: unknown })?._id ?? ref ?? "");
const refName = (ref: unknown) => (ref as { name?: string } | null)?.name ?? null;

/** "Tunde Ade (Grace Chapter, First Baptist, pending)" */
function describeOwner(owner: RanOwner) {
  const details = [owner.chapterName, owner.churchName, owner.status === "active" ? null : owner.status].filter(Boolean);
  return details.length ? `${owner.fullName} (${details.join(", ")})` : owner.fullName;
}

function conflictMessage(conflicts: RanConflict[]) {
  const lines = conflicts.slice(0, 3).map(({ ranNumber, owner }) =>
    owner
      ? `${ranNumber} is already registered to ${describeOwner(owner)}`
      : `${ranNumber} is already registered to a member in another chapter`,
  );
  const more = conflicts.length > 3 ? ` and ${conflicts.length - 3} more` : "";
  const hint = conflicts.some((c) => !c.owner)
    ? " Check the number, or contact the association if this member moved to your chapter."
    : " Check the number before saving.";
  return `${lines.join("; ")}${more}.${hint}`;
}

/** True for MongoDB's duplicate-key error on the RAN number index. */
function isRanDuplicateKeyError(err: unknown) {
  const e = err as { code?: number; keyPattern?: Record<string, unknown>; message?: string };
  return e?.code === 11000 && (Boolean(e.keyPattern?.ranNumber) || String(e.message ?? "").includes("ranNumber"));
}

const RanNumberService = {
  /** Which of `ranNumbers` are already held by another member. */
  async findConflicts(ranNumbers: string[], opts: RanCheckOptions = {}): Promise<RanConflict[]> {
    const wanted = [...new Set(ranNumbers.map(normalizeRanNumber).filter((n): n is string => Boolean(n)))];
    const holders = await AmbassadorDao.findByRanNumbers(wanted, opts.excludeId);
    const visible = opts.visibleChapterIds ? new Set(opts.visibleChapterIds) : null;
    return holders.map((h) => ({
      ranNumber: String(h.ranNumber),
      owner:
        !visible || visible.has(refId(h.chapter))
          ? {
              id: String(h._id),
              fullName: h.fullName,
              chapterName: refName(h.chapter),
              churchName: refName(h.church),
              status: h.status,
            }
          : null,
    }));
  },

  /**
   * Refuses (409) when a RAN number is entered twice in the same batch or
   * already belongs to another member. `entries` are the records about to
   * be saved, with a label (the member's name) for the error message.
   */
  async assertAvailable(entries: { ranNumber?: string | null; label: string }[], opts: RanCheckOptions = {}) {
    const seen = new Map<string, string>();
    for (const entry of entries) {
      const ranNumber = normalizeRanNumber(entry.ranNumber);
      if (!ranNumber) continue;
      const first = seen.get(ranNumber);
      if (first !== undefined) {
        throw httpError(409, `${ranNumber} is entered for both ${first} and ${entry.label}. Each member needs their own RAN number.`);
      }
      seen.set(ranNumber, entry.label);
    }
    const conflicts = await RanNumberService.findConflicts([...seen.keys()], opts);
    if (conflicts.length > 0) throw httpError(409, conflictMessage(conflicts));
  },

  /**
   * Runs a save and turns a duplicate-key error on the RAN number (another
   * save took the number a moment earlier) into the same friendly 409.
   */
  async guardSave<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (isRanDuplicateKeyError(err)) {
        throw httpError(409, "That RAN number was just registered to another member. Check the number and try again.");
      }
      throw err;
    }
  },
};

export default RanNumberService;
