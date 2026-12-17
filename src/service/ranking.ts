import AmbassadorDao from "@/dao/ambassador";
import ChapterDao from "@/dao/chapter";
import CounterDao from "@/dao/counter";
import PortalUserDao from "@/dao/portal-user";
import RankDao from "@/dao/rank";
import { PaymentDao } from "@/dao/finance";
import { RankingRegistrationDao, RankingSessionDao } from "@/dao/ranking";
import { type AuditActor, logAudit } from "@/helpers/audit-logger";
import { httpError } from "@/helpers/http-error";
import type { PortalAuthUser } from "@/helpers/portal-auth-user";
import { isLeaderType } from "@/models/ambassador";
import type { RankingStage } from "@/models/ranking-session";
import ChapterService from "@/service/chapter";
import NotificationService from "@/service/notification";
import { awardsFor } from "@/service/ranking-insights";
import PaymentAccountService from "@/service/payment-account";

/**
 * Ranking service — the yearly ranking examination (phase 1: sessions,
 * registration and the exam fee).
 *
 * Flow:
 * 1. The ranking officer creates a session (draft) with the year, fee,
 *    deadline and exam details, then opens registration. Only one session
 *    can be open at a time.
 * 2. Chapters register their own active ambassadors. Each boy sits for
 *    the rank after his last rank on the ladder; if his record has no rank,
 *    or the wrong one, the chapter picks his last rank and we save it.
 * 3. The fee is part of registration, not a bill. Each time a chapter
 *    registers some ambassadors it pays for exactly those (candidates × fee)
 *    and attaches the proof. That is a Payment (with `rankingSession`, no
 *    bill) that finance verifies or rejects in its payments queue.
 * 4. Registration closes on the deadline (end of day) or when the ranking
 *    officer closes it.
 * 5. Results entry: the ranking officer records attendance and one total
 *    score (out of 100) per candidate, by uploading the results template or
 *    one at a time, and sets the pass mark.
 * 6. Publishing marks each candidate passed / failed / absent, promotes
 *    those who passed to their exam rank, locks the marks and tells each
 *    chapter how its candidates did.
 */

export type SessionInput = {
  year: number;
  title?: string | null;
  fee: number;
  registrationDeadline: string;
  examDate?: string | null;
  venue?: string | null;
  instructions?: string | null;
  passMark?: number | null;
};

export type ResultInput = { attended: boolean; score?: number | null };
export type ResultRow = ResultInput & { candidateNumber: string };

export type RegisterEntry = { memberId: string; lastRankId?: string | null };
export type PaymentProof = { proofUrl: string; paidOn: string; reference?: string | null };

type LadderRank = { id: string; name: string; order: number };

const refId = (ref: unknown) => String((ref as { _id?: unknown })?._id ?? ref);
const emptyToNull = (v?: string | null) => (v?.trim() ? v.trim() : null);
const endOfDay = (isoDate: string) => new Date(`${isoDate}T23:59:59`);
const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;
const formatCandidateNumber = (year: number, seq: number) => `RE-${year}-${String(seq).padStart(4, "0")}`;
const portalActor = (user: PortalAuthUser): AuditActor => ({ id: user.id, name: `${user.name} (${user.role})` });

/** Ranks that have a place on the ladder, lowest first. */
async function getLadder(): Promise<LadderRank[]> {
  const ranks = await RankDao.findAllForOrdering();
  return ranks
    .filter((r) => typeof r.order === "number")
    .map((r) => ({ id: String(r._id), name: r.name, order: r.order as number }))
    .sort((a, b) => a.order - b.order);
}

const nextRankOf = (ladder: LadderRank[], rankId: string | null) => {
  const index = ladder.findIndex((r) => r.id === rankId);
  return index === -1 ? null : (ladder[index + 1] ?? null);
};

async function getSessionOrThrow(id: string) {
  const session = await RankingSessionDao.findById(id);
  if (!session) throw httpError(404, "Ranking session not found");
  return session;
}

/** The open session, refusing changes once the deadline has passed. */
async function getOpenSessionOrThrow() {
  const session = await RankingSessionDao.findOpen();
  if (!session) throw httpError(409, "Ranking registration is not open");
  if (session.registrationDeadline < new Date()) {
    throw httpError(409, `Ranking registration closed on ${session.registrationDeadline.toDateString()}`);
  }
  return session;
}

type PaymentStatus = "pending" | "verified" | "rejected";
type PaymentRow = { _id: unknown; chapter?: unknown; amount: number; status: string };

const FINANCE_PAYMENTS_LINK = "/admin/dues?tab=payments";

/**
 * Takes a removed candidate off his batch payment: an unverified batch is
 * lowered by one fee, and deleted once it has no candidates. A verified
 * batch is left as it is, since that money has been received.
 */
async function releaseFromPayment(paymentRef: unknown, fee: number) {
  if (!paymentRef) return;
  const payment = await PaymentDao.findById(refId(paymentRef));
  if (!payment || payment.status === "verified") return;
  const remaining = await RankingRegistrationDao.countByPayment(String(payment._id));
  if (remaining === 0) {
    await PaymentDao.deleteById(String(payment._id));
    return;
  }
  await PaymentDao.update(String(payment._id), { candidates: remaining, amount: remaining * fee });
}

const sumBy = (payments: PaymentRow[], status: PaymentStatus) =>
  payments.filter((p) => p.status === status).reduce((s, p) => s + p.amount, 0);

/** Fee totals: what the candidates owe, and what was confirmed, is awaiting checks or was rejected. */
const feeTotals = (candidates: number, fee: number, payments: PaymentRow[]) => ({
  expected: candidates * fee,
  confirmed: sumBy(payments, "verified"),
  pending: sumBy(payments, "pending"),
  rejected: sumBy(payments, "rejected"),
});

/** Saves the last rank a chapter picked: it becomes the current rank, and higher history entries go. */
async function correctLastRank(
  member: { _id: unknown; fullName: string; rankHistory?: { rank: unknown; dateReached?: Date | null; proofUrl?: string | null }[] },
  rank: LadderRank,
  ladder: LadderRank[],
  user: PortalAuthUser,
) {
  const orderOf = new Map(ladder.map((r) => [r.id, r.order]));
  const history = (member.rankHistory ?? [])
    .map((h) => ({ rank: refId(h.rank), dateReached: h.dateReached ?? null, proofUrl: h.proofUrl ?? null }))
    .filter((h) => (orderOf.get(h.rank) ?? Number.MAX_SAFE_INTEGER) <= rank.order);
  if (!history.some((h) => h.rank === rank.id)) history.push({ rank: rank.id, dateReached: null, proofUrl: null });
  history.sort((a, b) => (orderOf.get(a.rank) ?? 0) - (orderOf.get(b.rank) ?? 0));

  await AmbassadorDao.update(refId(member._id), { rank: rank.id, rankHistory: history });
  await logAudit({
    action: "updated",
    entityType: "member",
    entityId: refId(member._id),
    entityTitle: member.fullName,
    actor: portalActor(user),
    detail: `Last rank set to ${rank.name} while registering for ranking`,
  });
}

type ResultFields = { attended?: boolean | null; score?: number | null };

/** What a candidate's result is (or will be) under a pass mark; null while his result isn't recorded. */
function resultOf(r: ResultFields, passMark: number | null) {
  if (r.attended === false) return "absent" as const;
  if (r.attended !== true || r.score == null || passMark == null) return null;
  return r.score >= passMark ? ("passed" as const) : ("failed" as const);
}

const hasResult = (r: ResultFields) => r.attended === false || (r.attended === true && r.score != null);

/** Checks one result and turns it into the fields saved on the registration. */
function resultFields(input: ResultInput, label: string) {
  if (!input.attended) return { attended: false, score: null };
  if (input.score == null) throw httpError(400, `Enter a score for ${label}, or mark him absent`);
  return { attended: true, score: input.score };
}

async function getResultsSessionOrThrow(id: string) {
  const session = await getSessionOrThrow(id);
  if (session.stage === "published" || session.stage === "archived") throw httpError(409, "Results are published and locked");
  if (session.stage !== "results_entry") throw httpError(409, "Start results entry first");
  return session;
}

/** Results progress, and what publishing would give under the current pass mark. */
function resultsSummary(registrations: (ResultFields & { result?: string | null })[], passMark: number | null, published: boolean) {
  const counts = { recorded: 0, passed: 0, failed: 0, absent: 0 };
  for (const r of registrations) {
    if (hasResult(r)) counts.recorded += 1;
    const result = published ? r.result : resultOf(r, passMark);
    if (result === "passed" || result === "failed" || result === "absent") counts[result] += 1;
  }
  return { total: registrations.length, ...counts };
}

/** Totals for the admin overview: candidates by exam rank and fee collection. */
function summarise(registrations: { examRank?: unknown; chapter?: unknown }[], payments: PaymentRow[], fee: number) {
  const byRank = new Map<string, { rank: string; order: number; count: number }>();
  for (const r of registrations) {
    const rank = r.examRank as { _id?: unknown; name?: string; order?: number } | null;
    const key = refId(rank);
    const entry = byRank.get(key) ?? { rank: rank?.name ?? "—", order: rank?.order ?? 0, count: 0 };
    entry.count += 1;
    byRank.set(key, entry);
  }
  return {
    candidates: registrations.length,
    chapters: new Set(registrations.map((r) => refId(r.chapter))).size,
    byRank: [...byRank.values()].sort((a, b) => a.order - b.order),
    fees: feeTotals(registrations.length, fee, payments),
  };
}

const RankingService = {
  // ─── Sessions (ranking officer) ──────────────────────────────────────────

  async listSessions() {
    const sessions = await RankingSessionDao.listAll();
    const counts = await RankingRegistrationDao.countBySessions(sessions.map((s) => String(s._id)));
    return sessions.map((s) => ({ ...s, counts: counts.get(String(s._id)) ?? { candidates: 0, chapters: 0 } }));
  },

  async createSession(input: SessionInput, actor: AuditActor) {
    if (await RankingSessionDao.findByYear(input.year)) {
      throw httpError(409, `There is already a ranking session for ${input.year}`);
    }
    const session = await RankingSessionDao.create({
      year: input.year,
      title: emptyToNull(input.title) ?? `${input.year} Ranking Examination`,
      fee: input.fee,
      registrationDeadline: endOfDay(input.registrationDeadline),
      examDate: input.examDate ? new Date(input.examDate) : null,
      venue: emptyToNull(input.venue),
      instructions: emptyToNull(input.instructions),
      createdBy: actor.id ?? null,
    });
    await logAudit({ action: "created", entityType: "ranking", entityId: String(session._id), entityTitle: session.title, actor });
    return session;
  },

  /** Edits details. The fee is fixed once registration has opened; finished sessions can't change. */
  async updateSession(id: string, input: Partial<SessionInput>, actor: AuditActor) {
    const session = await getSessionOrThrow(id);
    if (session.stage === "published" || session.stage === "archived") {
      throw httpError(409, "Results for this session are out, so it can't be edited");
    }
    if (input.fee !== undefined && input.fee !== session.fee && session.stage !== "draft") {
      throw httpError(409, "The fee can't change after registration has opened");
    }
    if (input.year !== undefined && input.year !== session.year) {
      if (session.stage !== "draft") throw httpError(409, "The year can't change after registration has opened");
      if (await RankingSessionDao.findByYear(input.year)) {
        throw httpError(409, `There is already a ranking session for ${input.year}`);
      }
    }

    const changes: Record<string, unknown> = {};
    if (input.year !== undefined) changes.year = input.year;
    if (input.passMark !== undefined) changes.passMark = input.passMark;
    if (input.title !== undefined) changes.title = emptyToNull(input.title) ?? `${input.year ?? session.year} Ranking Examination`;
    if (input.fee !== undefined) changes.fee = input.fee;
    if (input.registrationDeadline !== undefined) changes.registrationDeadline = endOfDay(input.registrationDeadline);
    if (input.examDate !== undefined) changes.examDate = input.examDate ? new Date(input.examDate) : null;
    if (input.venue !== undefined) changes.venue = emptyToNull(input.venue);
    if (input.instructions !== undefined) changes.instructions = emptyToNull(input.instructions);

    const updated = await RankingSessionDao.update(id, changes);
    await logAudit({ action: "updated", entityType: "ranking", entityId: id, entityTitle: updated?.title ?? session.title, actor, detail: "Details updated" });
    return updated;
  },

  /** Only drafts with no registrations can be deleted. */
  async deleteSession(id: string, actor: AuditActor) {
    const session = await getSessionOrThrow(id);
    if (session.stage !== "draft") throw httpError(409, "Only a session that hasn't opened can be deleted");
    await RankingSessionDao.deleteById(id);
    await logAudit({ action: "deleted", entityType: "ranking", entityId: id, entityTitle: session.title, actor });
  },

  /**
   * Moves a session between the registration stages:
   * draft → open, open → closed, closed → open (reopen).
   */
  async setStage(
    id: string,
    stage: Extract<RankingStage, "registration_open" | "registration_closed" | "results_entry">,
    actor: AuditActor,
  ) {
    const session = await getSessionOrThrow(id);
    const from = session.stage;

    if (stage === "results_entry") {
      if (from !== "registration_closed") throw httpError(409, "Close registration before entering results");
      const updated = await RankingSessionDao.update(id, { stage, resultsStartedAt: session.resultsStartedAt ?? new Date() });
      await logAudit({ action: "updated", entityType: "ranking", entityId: id, entityTitle: session.title, actor, detail: "Results entry started" });
      return updated;
    }

    if (stage === "registration_open") {
      if (from !== "draft" && from !== "registration_closed") {
        throw httpError(409, "Registration can only be opened from a draft or a closed session");
      }
      const open = await RankingSessionDao.findOpen();
      if (open && String(open._id) !== id) throw httpError(409, `${open.title} is already open for registration`);
      if (session.registrationDeadline < new Date()) {
        throw httpError(400, "The registration deadline has passed. Move it to a later date first");
      }

      const updated = await RankingSessionDao.update(id, { stage, openedAt: session.openedAt ?? new Date() });
      await logAudit({
        action: "updated",
        entityType: "ranking",
        entityId: id,
        entityTitle: session.title,
        actor,
        detail: from === "draft" ? "Registration opened" : "Registration reopened",
      });

      const chapters = await ChapterDao.listAll({ status: "active" });
      const userIds = await PortalUserDao.findActiveIdsForChapters(
        chapters.map((c) => String(c._id)),
        [...new Set(chapters.map((c) => refId(c.church)))],
      );
      await NotificationService.notifyPortalUsers(userIds, {
        type: "ranking.registration_open",
        title: `${session.title}: registration is open`,
        message: `Register your ambassadors by ${session.registrationDeadline.toDateString()}.${
          session.fee > 0 ? ` The fee is ${naira(session.fee)} per candidate, paid when you register.` : ""
        } Check each boy's rank is up to date first.`,
        link: "/chapter/ranking",
      });
      return updated;
    }

    if (from !== "registration_open" && from !== "results_entry") {
      throw httpError(409, "Only an open session, or one in results entry, can go back to closed");
    }
    if (from === "results_entry") {
      // Back from results entry (e.g. started too early). Recorded marks are kept.
      const updated = await RankingSessionDao.update(id, { stage });
      await logAudit({ action: "updated", entityType: "ranking", entityId: id, entityTitle: session.title, actor, detail: "Back to registration closed" });
      return updated;
    }
    const updated = await RankingSessionDao.update(id, { stage, closedAt: new Date() });
    await logAudit({ action: "updated", entityType: "ranking", entityId: id, entityTitle: session.title, actor, detail: "Registration closed" });
    return updated;
  },

  /** A session with every registration and payment, a row per chapter and the totals. */
  async getSession(id: string) {
    const session = await getSessionOrThrow(id);
    const [registrations, payments] = await Promise.all([
      RankingRegistrationDao.listBySession(id),
      PaymentDao.listByRankingSession(id),
    ]);

    const chapters = new Map<string, { chapter: unknown; church: unknown; candidates: number }>();
    const track = (chapter: unknown, church: unknown) => {
      const key = refId(chapter);
      const entry = chapters.get(key) ?? { chapter, church, candidates: 0 };
      chapters.set(key, entry);
      return entry;
    };
    for (const r of registrations) track(r.chapter, r.church).candidates += 1;
    // A chapter whose candidates were all removed after paying still shows, so the money is visible.
    for (const p of payments) track(p.chapter, p.church);

    return {
      session,
      registrations,
      payments,
      chapters: [...chapters.entries()]
        .map(([chapterId, c]) => ({
          ...c,
          fees: feeTotals(
            c.candidates,
            session.fee,
            payments.filter((p) => refId(p.chapter) === chapterId),
          ),
        }))
        .sort((a, b) => ((a.chapter as { name?: string })?.name ?? "").localeCompare((b.chapter as { name?: string })?.name ?? "")),
      awards: session.stage === "published" || session.stage === "archived" ? awardsFor(registrations) : [],
      summary: {
        ...summarise(registrations, payments, session.fee),
        results: resultsSummary(registrations, session.passMark ?? null, session.stage === "published"),
      },
    };
  },

  // ─── Results (ranking officer) ───────────────────────────────────────────

  /**
   * Saves results from the uploaded template. Rows are matched on candidate
   * number; all or nothing, so a bad row fails the upload with its number.
   * Candidates not in the file keep what they had.
   */
  async recordResults(sessionId: string, rows: ResultRow[], actor: AuditActor) {
    const session = await getResultsSessionOrThrow(sessionId);
    const numbers = rows.map((r) => r.candidateNumber.trim().toUpperCase());
    const duplicates = [...new Set(numbers.filter((n, i) => numbers.indexOf(n) !== i))];
    if (duplicates.length) throw httpError(400, `These candidate numbers appear more than once: ${duplicates.slice(0, 10).join(", ")}`);

    const ids = await RankingRegistrationDao.findIdsByCandidateNumbers(sessionId, numbers);
    const unknown = numbers.filter((n) => !ids.has(n));
    if (unknown.length) {
      throw httpError(400, `Not candidates in ${session.title}: ${unknown.slice(0, 10).join(", ")}${unknown.length > 10 ? "…" : ""}`);
    }
    const updates = rows.map((r, i) => ({ id: ids.get(numbers[i]) as string, set: resultFields(r, numbers[i]) }));
    await RankingRegistrationDao.updateMany(updates);
    await logAudit({
      action: "updated",
      entityType: "ranking",
      entityId: sessionId,
      entityTitle: session.title,
      actor,
      detail: `Results uploaded for ${updates.length} candidate${updates.length === 1 ? "" : "s"}`,
    });
    return { updated: updates.length };
  },

  /** Records or corrects one candidate's result. */
  async recordResult(registrationId: string, input: ResultInput, actor: AuditActor) {
    const registration = await RankingRegistrationDao.findById(registrationId);
    if (!registration) throw httpError(404, "Candidate not found");
    const session = await getResultsSessionOrThrow(refId(registration.session));
    const fields = resultFields(input, registration.candidateNumber);
    await RankingRegistrationDao.update(registrationId, fields);
    const name = (registration.member as { fullName?: string })?.fullName ?? registration.candidateNumber;
    await logAudit({
      action: "updated",
      entityType: "ranking",
      entityId: String(session._id),
      entityTitle: session.title,
      actor,
      detail: `${name} (${registration.candidateNumber}): ${fields.attended ? `score ${fields.score}` : "absent"}`,
    });
  },

  /**
   * Publishes the results: each candidate is marked passed / failed /
   * absent, those who passed move up to their exam rank, the marks lock and
   * every chapter hears how its candidates did. Needs the pass mark and a
   * result for every candidate.
   */
  async publish(sessionId: string, actor: AuditActor) {
    const session = await getResultsSessionOrThrow(sessionId);
    const passMark = session.passMark;
    if (passMark == null) throw httpError(400, "Set the pass mark before publishing");
    const registrations = await RankingRegistrationDao.listBySession(sessionId);
    if (registrations.length === 0) throw httpError(400, "There are no candidates to publish results for");
    const missing = registrations.filter((r) => !hasResult(r));
    if (missing.length) {
      throw httpError(
        400,
        `${missing.length} candidate${missing.length === 1 ? " has" : "s have"} no result yet (${missing
          .slice(0, 5)
          .map((r) => r.candidateNumber)
          .join(", ")}${missing.length > 5 ? "…" : ""})`,
      );
    }

    const ladder = await getLadder();
    const orderOf = new Map(ladder.map((r) => [r.id, r.order]));
    const passed = registrations.filter((r) => resultOf(r, passMark) === "passed");
    const members = await AmbassadorDao.findByIds(passed.map((r) => refId(r.member)));
    const currentOrder = new Map(members.map((m) => [String(m._id), orderOf.get(m.rank ? refId(m.rank) : "") ?? -1]));
    // Promote only boys who aren't already at (or past) the rank they sat for.
    const promote = passed.filter((r) => (currentOrder.get(refId(r.member)) ?? Infinity) < (orderOf.get(refId(r.examRank)) ?? -1));
    const promotedIds = new Set(promote.map((r) => String(r._id)));
    const dateReached = session.examDate ?? new Date();

    await AmbassadorDao.promote(promote.map((r) => ({ id: refId(r.member), rank: refId(r.examRank), dateReached })));
    await RankingRegistrationDao.updateMany(
      registrations.map((r) => ({
        id: String(r._id),
        set: { result: resultOf(r, passMark), promoted: promotedIds.has(String(r._id)) },
      })),
    );
    const updated = await RankingSessionDao.update(sessionId, { stage: "published", publishedAt: new Date() });

    const summary = resultsSummary(registrations, passMark, false);
    await logAudit({
      action: "updated",
      entityType: "ranking",
      entityId: sessionId,
      entityTitle: session.title,
      actor,
      detail: `Results published: ${summary.passed} passed, ${summary.failed} failed, ${summary.absent} absent; ${promote.length} promoted`,
    });

    const byChapter = new Map<string, { church: string; total: number; passed: number }>();
    for (const r of registrations) {
      const entry = byChapter.get(refId(r.chapter)) ?? { church: refId(r.church), total: 0, passed: 0 };
      entry.total += 1;
      if (resultOf(r, passMark) === "passed") entry.passed += 1;
      byChapter.set(refId(r.chapter), entry);
    }
    for (const [chapterId, c] of byChapter) {
      await NotificationService.notifyChapterOfficers([chapterId], [c.church], {
        type: "ranking.results_published",
        title: `${session.title}: results are out`,
        message: `${c.passed} of your ${c.total} candidate${c.total === 1 ? "" : "s"} passed. Those who passed have been moved up to their new rank.`,
        link: "/chapter/ranking",
      });
    }
    return { session: updated, summary: { ...summary, promoted: promote.length } };
  },

  /** The ranking officer removes a registration (e.g. registered by mistake). */
  async removeRegistration(id: string, actor: AuditActor) {
    const registration = await RankingRegistrationDao.findById(id);
    if (!registration) throw httpError(404, "Registration not found");
    const session = await getSessionOrThrow(refId(registration.session));
    if (session.stage !== "registration_open" && session.stage !== "registration_closed") {
      throw httpError(409, "Candidates can only be removed before results entry starts");
    }
    await RankingRegistrationDao.deleteById(id);
    await releaseFromPayment(registration.payment, session.fee);
    const name = (registration.member as { fullName?: string })?.fullName ?? "Candidate";
    await logAudit({
      action: "deleted",
      entityType: "ranking",
      entityId: String(session._id),
      entityTitle: session.title,
      actor,
      detail: `Removed ${name} (${registration.candidateNumber})`,
    });
  },

  // ─── Chapter portal ──────────────────────────────────────────────────────

  /**
   * The session a chapter should see (the open one, else the newest one past
   * draft) with its own registrations and payments, and the account to pay into.
   */
  async portalOverview(user: PortalAuthUser, chapterId?: string) {
    const session = (await RankingSessionDao.findOpen()) ?? (await RankingSessionDao.findLatestVisible());
    if (!session) return { session: null, canRegister: false, registrations: [], payments: [], paymentAccount: null, awards: [] };
    const chapterIds = await ChapterService.resolveChapterIds(user, chapterId);
    const [registrations, payments, paymentAccount] = await Promise.all([
      RankingRegistrationDao.listBySession(String(session._id), chapterIds),
      PaymentDao.listByRankingSession(String(session._id), chapterIds),
      session.fee > 0 ? PaymentAccountService.get() : null,
    ]);
    const canRegister = session.stage === "registration_open" && session.registrationDeadline >= new Date();
    // Chapters see marks only once results are published.
    const published = session.stage === "published" || session.stage === "archived";
    const visible = published
      ? registrations
      : registrations.map((r) => ({ ...r, attended: null, score: null, result: null, promoted: false }));
    // Awards cover every chapter's candidates, so they need the whole session.
    const awards =
      published && session.awardsShared ? awardsFor(await RankingRegistrationDao.listBySession(String(session._id))) : [];
    return { session, canRegister, registrations: visible, payments, paymentAccount, awards };
  },

  /**
   * A chapter's active ambassadors for the open session: last rank, the
   * rank they'd sit for, and whether they can be registered.
   */
  async eligibleMembers(user: PortalAuthUser, chapterId: string) {
    const session = await getOpenSessionOrThrow();
    await ChapterService.getAccessibleChapter(user, chapterId);
    const [ladder, members] = await Promise.all([
      getLadder(),
      AmbassadorDao.list({ chapterIds: [chapterId], statuses: ["active"], memberType: "ambassador" }),
    ]);
    const registered = await RankingRegistrationDao.findMemberIdsInSession(
      String(session._id),
      members.map((m) => String(m._id)),
    );

    return {
      ladder,
      members: members.map((m) => {
        const rank = m.rank as { _id?: unknown; name?: string } | null;
        const rankId = rank ? refId(rank) : null;
        const onLadder = ladder.some((r) => r.id === rankId);
        const next = nextRankOf(ladder, rankId);
        const candidateNumber = registered.get(String(m._id)) ?? null;
        return {
          id: String(m._id),
          fullName: m.fullName,
          memberId: m.memberId,
          ranNumber: m.ranNumber,
          photo: m.photo,
          lastRank: rank && onLadder ? { id: rankId, name: rank.name } : null,
          examRank: next ? { id: next.id, name: next.name } : null,
          candidateNumber,
          // registered | top_rank (nothing left to sit for) | needs_rank (pick his last rank) | eligible
          status: candidateNumber ? "registered" : !onLadder ? "needs_rank" : !next ? "top_rank" : "eligible",
        };
      }),
    };
  },

  /**
   * Registers ambassadors from one chapter, with the proof of payment for
   * them when the session has a fee. All or nothing: any problem fails the
   * whole request with the names involved.
   */
  async register(user: PortalAuthUser, chapterId: string, entries: RegisterEntry[], proof?: PaymentProof | null) {
    const session = await getOpenSessionOrThrow();
    if (session.fee > 0 && !proof?.proofUrl) {
      throw httpError(400, `Pay ${naira(session.fee * entries.length)} and upload the proof of payment to register`);
    }
    const chapter = await ChapterService.getAccessibleChapter(user, chapterId);
    const memberIds = entries.map((e) => e.memberId);
    if (new Set(memberIds).size !== memberIds.length) throw httpError(400, "Each ambassador can only be listed once");

    const [ladder, members] = await Promise.all([getLadder(), AmbassadorDao.findByIds(memberIds)]);
    const byId = new Map(members.map((m) => [String(m._id), m]));
    const already = await RankingRegistrationDao.findMemberIdsInSession(String(session._id), memberIds);
    const ladderById = new Map(ladder.map((r) => [r.id, r]));

    const problems: string[] = [];
    const planned: { member: (typeof members)[number]; from: LadderRank; exam: LadderRank; corrected: boolean }[] = [];
    for (const entry of entries) {
      const member = byId.get(entry.memberId);
      if (!member || refId(member.chapter) !== chapterId || member.status !== "active" || isLeaderType(member.memberType)) {
        problems.push("One or more members are not active ambassadors of this chapter");
        continue;
      }
      if (already.has(entry.memberId)) {
        problems.push(`${member.fullName} is already registered (${already.get(entry.memberId)})`);
        continue;
      }
      const recordedId = member.rank ? refId(member.rank) : null;
      const fromId = entry.lastRankId ?? recordedId;
      const from = fromId ? ladderById.get(fromId) : undefined;
      if (!from) {
        problems.push(`Pick ${member.fullName}'s last rank`);
        continue;
      }
      const exam = nextRankOf(ladder, from.id);
      if (!exam) {
        problems.push(`${member.fullName} is already at the highest rank (${from.name})`);
        continue;
      }
      planned.push({ member, from, exam, corrected: from.id !== recordedId });
    }
    if (problems.length) throw httpError(400, [...new Set(problems)].join(". "));

    for (const p of planned.filter((x) => x.corrected)) await correctLastRank(p.member, p.from, ladder, user);

    const churchId = refId(chapter.church);
    const payment =
      session.fee > 0 && proof
        ? await PaymentDao.create({
            rankingSession: session._id,
            church: churchId,
            chapter: chapterId,
            candidates: planned.length,
            amount: planned.length * session.fee,
            paidOn: new Date(proof.paidOn),
            reference: emptyToNull(proof.reference),
            proofUrl: proof.proofUrl,
            submittedBy: user.id,
          })
        : null;

    const { first } = await CounterDao.reserve(`ranking-${session.year}`, planned.length);
    let created;
    try {
      created = await RankingRegistrationDao.createMany(
        planned.map((p, i) => ({
          session: session._id,
          member: p.member._id,
          church: churchId,
          chapter: chapterId,
          fromRank: p.from.id,
          examRank: p.exam.id,
          candidateNumber: formatCandidateNumber(session.year, first + i),
          payment: payment?._id ?? null,
          registeredBy: user.id,
        })),
      );
    } catch (err) {
      // Nothing was registered, so the payment shouldn't stay behind.
      if (payment) await PaymentDao.deleteById(String(payment._id));
      throw err;
    }

    await logAudit({
      action: "created",
      entityType: "ranking",
      entityId: String(session._id),
      entityTitle: session.title,
      actor: portalActor(user),
      detail: `${chapter.name} registered ${created.length} candidate${created.length === 1 ? "" : "s"}`,
    });
    await NotificationService.notifyRankingOfficers({
      type: "ranking.registered",
      title: "New ranking candidates",
      message: `${chapter.name} registered ${created.length} candidate${created.length === 1 ? "" : "s"} for ${session.title}.`,
      link: "/admin/ranking",
    });
    if (payment) {
      await NotificationService.notifyFinanceOfficers({
        type: "payment.submitted",
        title: "Payment to verify",
        message: `${chapter.name} paid ${naira(payment.amount)} for ${created.length} ranking candidate${created.length === 1 ? "" : "s"} (${session.title}).`,
        link: FINANCE_PAYMENTS_LINK,
      });
    }
    return { registered: created.length };
  },

  /** A chapter removes one of its candidates while registration is open. */
  async withdraw(user: PortalAuthUser, registrationId: string) {
    const session = await getOpenSessionOrThrow();
    const registration = await RankingRegistrationDao.findById(registrationId);
    if (!registration || refId(registration.session) !== String(session._id)) throw httpError(404, "Registration not found");
    await ChapterService.resolveChapterIds(user, refId(registration.chapter));
    if ((registration.payment as { status?: string } | null)?.status === "verified") {
      throw httpError(409, "His payment has been confirmed, so he can't be removed here. Ask the ranking officer");
    }

    await RankingRegistrationDao.deleteById(registrationId);
    await releaseFromPayment(registration.payment, session.fee);

    const name = (registration.member as { fullName?: string })?.fullName ?? "Candidate";
    await logAudit({
      action: "deleted",
      entityType: "ranking",
      entityId: String(session._id),
      entityTitle: session.title,
      actor: portalActor(user),
      detail: `Removed ${name} (${registration.candidateNumber})`,
    });
  },

  /** After a rejection, the chapter uploads a new proof for the same batch. */
  async resubmitPayment(user: PortalAuthUser, paymentId: string, proof: PaymentProof) {
    const payment = await PaymentDao.findRankingById(paymentId);
    if (!payment) throw httpError(404, "Payment not found");
    await ChapterService.resolveChapterIds(user, refId(payment.chapter));
    if (payment.status !== "rejected") throw httpError(409, "Only a rejected payment can be sent again");
    const session = await getSessionOrThrow(refId(payment.rankingSession));
    if (session.stage === "draft" || session.stage === "published" || session.stage === "archived") {
      throw httpError(409, "Payments for this session are closed");
    }

    await PaymentDao.update(paymentId, {
      proofUrl: proof.proofUrl,
      paidOn: new Date(proof.paidOn),
      reference: emptyToNull(proof.reference),
      status: "pending",
      submittedBy: user.id,
      reviewedBy: null,
      reviewedAt: null,
    });
    const chapterName = (payment.chapter as { name?: string })?.name ?? "A chapter";
    await logAudit({
      action: "updated",
      entityType: "ranking",
      entityId: String(session._id),
      entityTitle: chapterName,
      actor: portalActor(user),
      detail: `Sent a new proof for ${naira(payment.amount)}`,
    });
    await NotificationService.notifyFinanceOfficers({
      type: "payment.submitted",
      title: "Payment to verify",
      message: `${chapterName} sent a new proof for ${naira(payment.amount)} (${session.title}).`,
      link: FINANCE_PAYMENTS_LINK,
    });
  },
};

export default RankingService;
