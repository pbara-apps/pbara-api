import ChapterDao from "@/dao/chapter";
import PortalUserDao from "@/dao/portal-user";
import RankDao from "@/dao/rank";
import { RankingRecordDao, RankingRegistrationDao, RankingSessionDao } from "@/dao/ranking";
import { type AuditActor, logAudit } from "@/helpers/audit-logger";
import { httpError } from "@/helpers/http-error";
import NotificationService from "@/service/notification";

/**
 * Ranking insights — what comes after results are published:
 *
 * - Awards: the best candidate in each rank category (Junior,
 *   Intermediate, Senior…) of a published session: the highest score among
 *   those who passed, ties included. Worked out from the results, never
 *   stored. The ranking officer decides when chapters can see them.
 * - Past records: results of exams held before the portal, uploaded from
 *   old spreadsheets for reference. They never touch members' ranks.
 * - History: candidates and pass rates year by year (portal sessions and
 *   past records together), by category and by chapter.
 */

export type RecordRow = {
  year: number;
  candidateNumber?: string | null;
  fullName: string;
  chapter?: string | null;
  church?: string | null;
  rank: string;
  score?: number | null;
  result: "passed" | "failed" | "absent";
};

type Ref = { _id?: unknown; name?: string; category?: string; order?: number; fullName?: string; photo?: string | null } | null;
type AwardSource = {
  _id: unknown;
  candidateNumber: string;
  member?: unknown;
  chapter?: unknown;
  church?: unknown;
  examRank?: unknown;
  result?: string | null;
  score?: number | null;
};

const refId = (ref: unknown) => String((ref as { _id?: unknown })?._id ?? ref);
const text = (v?: string | null) => (v?.trim() ? v.trim() : null);
/** Pass rate among those who sat (absent candidates don't count either way). */
const passRate = (passed: number, failed: number) => (passed + failed ? Math.round((passed / (passed + failed)) * 1000) / 10 : null);

/** Best candidate per category of a published session, categories in ladder order. */
export function awardsFor(registrations: AwardSource[]) {
  const byCategory = new Map<string, { category: string; order: number; topScore: number; winners: AwardSource[] }>();
  for (const r of registrations) {
    if (r.result !== "passed" || r.score == null) continue;
    const exam = r.examRank as Ref;
    const category = exam?.category?.trim() || "Other";
    const entry = byCategory.get(category) ?? { category, order: exam?.order ?? Infinity, topScore: -1, winners: [] };
    entry.order = Math.min(entry.order, exam?.order ?? Infinity);
    if (r.score > entry.topScore) {
      entry.topScore = r.score;
      entry.winners = [r];
    } else if (r.score === entry.topScore) {
      entry.winners.push(r);
    }
    byCategory.set(category, entry);
  }
  return [...byCategory.values()]
    .sort((a, b) => a.order - b.order)
    .map(({ category, topScore, winners }) => ({
      category,
      topScore,
      winners: winners.map((w) => {
        const member = w.member as Ref;
        return {
          registrationId: String(w._id),
          candidateNumber: w.candidateNumber,
          fullName: member?.fullName ?? "—",
          photo: member?.photo ?? null,
          chapter: (w.chapter as Ref)?.name ?? "",
          church: (w.church as Ref)?.name ?? "",
          examRank: (w.examRank as Ref)?.name ?? "",
        };
      }),
    }));
}

const RankingInsightsService = {
  /** Lets chapters see (or stops them seeing) a published session's awards. */
  async setAwardsShared(sessionId: string, shared: boolean, actor: AuditActor) {
    const session = await RankingSessionDao.findById(sessionId);
    if (!session) throw httpError(404, "Ranking session not found");
    if (session.stage !== "published" && session.stage !== "archived") {
      throw httpError(409, "Awards can be shared once results are published");
    }
    if (session.awardsShared === shared) return session;

    const updated = await RankingSessionDao.update(sessionId, { awardsShared: shared });
    await logAudit({
      action: "updated",
      entityType: "ranking",
      entityId: sessionId,
      entityTitle: session.title,
      actor,
      detail: shared ? "Awards shared with chapters" : "Awards hidden from chapters",
    });
    if (shared) {
      const chapters = await ChapterDao.listAll({ status: "active" });
      const userIds = await PortalUserDao.findActiveIdsForChapters(
        chapters.map((c) => String(c._id)),
        [...new Set(chapters.map((c) => refId(c.church)))],
      );
      await NotificationService.notifyPortalUsers(userIds, {
        type: "ranking.awards_shared",
        title: `${session.title}: best candidates`,
        message: "The best candidate in each category has been announced. See who on the Ranking page.",
        link: "/chapter/ranking",
      });
    }
    return updated;
  },

  // ─── Past records ────────────────────────────────────────────────────────

  async listRecords(year?: number) {
    const [records, years] = await Promise.all([RankingRecordDao.list({ year }), RankingRecordDao.years()]);
    return { records, years };
  },

  /**
   * Saves past records. Years the portal already has a session for are
   * refused, and so are years already uploaded (delete them first), so
   * nothing is counted twice.
   */
  async uploadRecords(rows: RecordRow[], actor: AuditActor) {
    const years = [...new Set(rows.map((r) => r.year))];
    const [sessions, existing, ranks] = await Promise.all([
      RankingSessionDao.listAll(),
      RankingRecordDao.years(),
      RankDao.findAllForOrdering(),
    ]);
    const inPortal = years.filter((y) => sessions.some((s) => s.year === y));
    if (inPortal.length) {
      throw httpError(409, `The portal already has the ${inPortal.join(", ")} examination, so it can't have past records`);
    }
    const uploaded = years.filter((y) => existing.some((e) => e.year === y));
    if (uploaded.length) {
      throw httpError(409, `Records for ${uploaded.join(", ")} are already uploaded. Delete that year first to upload it again`);
    }

    const categoryOf = new Map(ranks.map((r) => [r.name.trim().toLowerCase(), (r as { category?: string }).category ?? null]));
    const docs = rows.map((r) => ({
      year: r.year,
      candidateNumber: text(r.candidateNumber),
      fullName: r.fullName.trim(),
      chapter: text(r.chapter),
      church: text(r.church),
      rank: r.rank.trim(),
      category: categoryOf.get(r.rank.trim().toLowerCase()) ?? null,
      score: r.result === "absent" ? null : (r.score ?? null),
      result: r.result,
      uploadedBy: actor.id ?? null,
    }));
    await RankingRecordDao.insertMany(docs);
    await logAudit({
      action: "created",
      entityType: "ranking",
      entityTitle: "Past ranking records",
      actor,
      detail: `${docs.length} record${docs.length === 1 ? "" : "s"} for ${years.sort().join(", ")}`,
    });
    return { saved: docs.length, years };
  },

  async deleteRecordsYear(year: number, actor: AuditActor) {
    const result = await RankingRecordDao.deleteYear(year);
    if (!result.deletedCount) throw httpError(404, `There are no past records for ${year}`);
    await logAudit({
      action: "deleted",
      entityType: "ranking",
      entityTitle: "Past ranking records",
      actor,
      detail: `${result.deletedCount} record${result.deletedCount === 1 ? "" : "s"} for ${year}`,
    });
  },

  // ─── History ─────────────────────────────────────────────────────────────

  /** Year by year, by category and by chapter, from published sessions and past records. */
  async history() {
    const sessions = await RankingSessionDao.listPublished();
    const [registrations, records] = await Promise.all([
      RankingRegistrationDao.listForHistory(sessions.map((s) => String(s._id))),
      RankingRecordDao.listForHistory(),
    ]);
    const yearOf = new Map(sessions.map((s) => [String(s._id), s.year]));

    type Tally = { candidates: number; passed: number; failed: number; absent: number };
    const empty = (): Tally => ({ candidates: 0, passed: 0, failed: 0, absent: 0 });
    const add = (t: Tally, result?: string | null) => {
      t.candidates += 1;
      if (result === "passed" || result === "failed" || result === "absent") t[result] += 1;
    };

    const years = new Map<number, Tally & { source: "portal" | "records" }>();
    const categories = new Map<string, Tally & { order: number }>();
    const chapters = new Map<string, Tally & { name: string }>();
    const tally = <K, V extends Tally>(map: Map<K, V>, key: K, init: () => V, result?: string | null) => {
      const entry = map.get(key) ?? init();
      add(entry, result);
      map.set(key, entry);
    };

    for (const r of registrations) {
      const exam = r.examRank as Ref;
      const chapterName = (r.chapter as Ref)?.name?.trim();
      tally(years, yearOf.get(refId(r.session)) ?? 0, () => ({ ...empty(), source: "portal" as const }), r.result);
      tally(categories, exam?.category?.trim() || "Other", () => ({ ...empty(), order: exam?.order ?? Infinity }), r.result);
      if (chapterName) tally(chapters, chapterName.toLowerCase(), () => ({ ...empty(), name: chapterName }), r.result);
    }
    for (const r of records) {
      tally(years, r.year, () => ({ ...empty(), source: "records" as const }), r.result);
      tally(categories, r.category?.trim() || "Other", () => ({ ...empty(), order: Infinity }), r.result);
      const chapterName = r.chapter?.trim();
      if (chapterName) tally(chapters, chapterName.toLowerCase(), () => ({ ...empty(), name: chapterName }), r.result);
    }

    const withRate = <T extends Tally>(t: T) => ({ ...t, passRate: passRate(t.passed, t.failed) });
    const totals = [...years.values()].reduce((acc, t) => {
      acc.candidates += t.candidates;
      acc.passed += t.passed;
      acc.failed += t.failed;
      acc.absent += t.absent;
      return acc;
    }, empty());

    return {
      totals: withRate(totals),
      years: [...years.entries()].sort((a, b) => a[0] - b[0]).map(([year, t]) => ({ year, ...withRate(t) })),
      categories: [...categories.entries()]
        .sort((a, b) => a[1].order - b[1].order || a[0].localeCompare(b[0]))
        .map(([category, { order: _order, ...t }]) => ({ category, ...withRate(t) })),
      // Most passes first; chapters with few candidates don't top the list on rate alone.
      chapters: [...chapters.values()]
        .map(withRate)
        .sort((a, b) => b.passed - a.passed || (b.passRate ?? 0) - (a.passRate ?? 0))
        .slice(0, 10),
    };
  },
};

export default RankingInsightsService;
