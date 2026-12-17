import AmbassadorDao from "@/dao/ambassador";
import ChapterDao from "@/dao/chapter";
import CounterDao from "@/dao/counter";
import { BillDao, DueDao, PaymentDao } from "@/dao/finance";
import PortalUserDao from "@/dao/portal-user";
import RankDao from "@/dao/rank";
import { RankingRegistrationDao, RankingSessionDao } from "@/dao/ranking";
import { type AuditActor, logAudit } from "@/helpers/audit-logger";
import { httpError } from "@/helpers/http-error";
import type { PortalAuthUser } from "@/helpers/portal-auth-user";
import { isLeaderType } from "@/models/ambassador";
import type { RankingStage } from "@/models/ranking-session";
import ChapterService from "@/service/chapter";
import FinanceService from "@/service/finance";
import NotificationService from "@/service/notification";

/**
 * Ranking service — the yearly ranking examination (phase 1: sessions,
 * registration and the exam fee).
 *
 * Flow:
 * 1. The ranking officer creates a session (draft) with the year, fee,
 *    deadline and exam details, then opens registration. Only one session
 *    can be open at a time. Opening creates the fee levy when fee > 0.
 * 2. Chapters register their own active ambassadors. Each boy sits for
 *    the rank after his last rank on the ladder; if his record has no rank,
 *    or the wrong one, the chapter picks his last rank and we save it.
 * 3. Each chapter has one bill: candidates × fee. It follows registrations,
 *    and chapters pay it through Dues & Levies like any other bill.
 * 4. Registration closes on the deadline (end of day) or when the ranking
 *    officer closes it. Results come in phase 2.
 */

export type SessionInput = {
  year: number;
  title?: string | null;
  fee: number;
  registrationDeadline: string;
  examDate?: string | null;
  venue?: string | null;
  instructions?: string | null;
};

export type RegisterEntry = { memberId: string; lastRankId?: string | null };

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

/**
 * Keeps a chapter's fee bill equal to candidates × fee. Creates it with the
 * first candidate and removes it when the last one goes, if nothing was paid.
 */
async function syncChapterBill(
  session: { due?: unknown; fee: number; registrationDeadline: Date },
  chapterId: string,
  churchId: string,
) {
  if (!session.due) return;
  const dueId = refId(session.due);
  const count = await RankingRegistrationDao.countByChapter(refId((session as { _id?: unknown })._id), chapterId);
  const bill = await BillDao.findByDueAndChapter(dueId, chapterId);
  const amountDue = count * session.fee;

  if (!bill) {
    if (count > 0) {
      await BillDao.createMany([
        {
          due: dueId,
          billTo: "chapter",
          church: churchId,
          chapter: chapterId,
          memberCount: count,
          amountDue,
          dueDate: session.registrationDeadline,
        },
      ]);
    }
    return;
  }
  if (count === 0 && bill.amountPaid === 0 && (await PaymentDao.countByDue([String(bill._id)])) === 0) {
    await BillDao.deleteById(String(bill._id));
    return;
  }
  await BillDao.update(String(bill._id), { amountDue, memberCount: count });
}

/** Refuses to shrink a bill below what the chapter has paid or sent for checking. */
async function assertBillCanShrink(session: { due?: unknown; fee: number }, chapterId: string, remaining: number) {
  if (!session.due) return;
  const bill = await BillDao.findByDueAndChapter(refId(session.due), chapterId);
  if (!bill) return;
  const payments = await PaymentDao.findByBills([String(bill._id)]);
  const pending = payments.filter((p) => p.status === "pending").reduce((s, p) => s + p.amount, 0);
  if (remaining * session.fee < bill.amountPaid + pending) {
    throw httpError(
      409,
      `This chapter has already paid ${naira(bill.amountPaid + pending)} for its candidates. Ask finance to adjust the bill before removing anyone.`,
    );
  }
}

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

/** Totals for the admin overview: candidates by exam rank and fee collection. */
function summarise(
  registrations: { examRank?: unknown; chapter?: unknown }[],
  bills: { amountDue: number; amountPaid: number; balance: number; waived?: boolean }[],
) {
  const byRank = new Map<string, { rank: string; order: number; count: number }>();
  for (const r of registrations) {
    const rank = r.examRank as { _id?: unknown; name?: string; order?: number } | null;
    const key = refId(rank);
    const entry = byRank.get(key) ?? { rank: rank?.name ?? "—", order: rank?.order ?? 0, count: 0 };
    entry.count += 1;
    byRank.set(key, entry);
  }
  const live = bills.filter((b) => !b.waived);
  return {
    candidates: registrations.length,
    chapters: new Set(registrations.map((r) => refId(r.chapter))).size,
    byRank: [...byRank.values()].sort((a, b) => a.order - b.order),
    fees: {
      expected: live.reduce((s, b) => s + b.amountDue, 0),
      collected: bills.reduce((s, b) => s + b.amountPaid, 0),
      outstanding: live.reduce((s, b) => s + b.balance, 0),
    },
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
    if (input.title !== undefined) changes.title = emptyToNull(input.title) ?? `${input.year ?? session.year} Ranking Examination`;
    if (input.fee !== undefined) changes.fee = input.fee;
    if (input.registrationDeadline !== undefined) changes.registrationDeadline = endOfDay(input.registrationDeadline);
    if (input.examDate !== undefined) changes.examDate = input.examDate ? new Date(input.examDate) : null;
    if (input.venue !== undefined) changes.venue = emptyToNull(input.venue);
    if (input.instructions !== undefined) changes.instructions = emptyToNull(input.instructions);

    const updated = await RankingSessionDao.update(id, changes);
    // The fee bills are due on the registration deadline.
    if (session.due && changes.registrationDeadline) {
      const dueDate = changes.registrationDeadline as Date;
      await DueDao.update(refId(session.due), { dueDate });
      await BillDao.setDueDateForDue(refId(session.due), dueDate);
    }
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
  async setStage(id: string, stage: Extract<RankingStage, "registration_open" | "registration_closed">, actor: AuditActor) {
    const session = await getSessionOrThrow(id);
    const from = session.stage;

    if (stage === "registration_open") {
      if (from !== "draft" && from !== "registration_closed") {
        throw httpError(409, "Registration can only be opened from a draft or a closed session");
      }
      const open = await RankingSessionDao.findOpen();
      if (open && String(open._id) !== id) throw httpError(409, `${open.title} is already open for registration`);
      if (session.registrationDeadline < new Date()) {
        throw httpError(400, "The registration deadline has passed. Move it to a later date first");
      }

      const changes: Record<string, unknown> = { stage, openedAt: session.openedAt ?? new Date() };
      if (session.fee > 0 && !session.due) {
        const due = await DueDao.create({
          title: session.title,
          description: `Ranking examination fee: ${naira(session.fee)} per candidate.`,
          type: "levy",
          billTo: "chapter",
          chargeBasis: "per_member",
          amount: session.fee,
          period: String(session.year),
          dueDate: session.registrationDeadline,
          appliesTo: "selected",
          rankingSession: session._id,
          createdBy: actor.id ?? null,
        });
        changes.due = due._id;
      }
      const updated = await RankingSessionDao.update(id, changes);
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
        message: `Register your ambassadors by ${session.registrationDeadline.toDateString()}. Check each boy's rank is up to date first.`,
        link: "/chapter/ranking",
      });
      return updated;
    }

    if (from !== "registration_open") throw httpError(409, "Only an open session can be closed");
    const updated = await RankingSessionDao.update(id, { stage, closedAt: new Date() });
    await logAudit({ action: "updated", entityType: "ranking", entityId: id, entityTitle: session.title, actor, detail: "Registration closed" });
    return updated;
  },

  /** A session with every registration, each chapter's fee bill and the totals. */
  async getSession(id: string) {
    const session = await getSessionOrThrow(id);
    const registrations = await RankingRegistrationDao.listBySession(id);
    const bills = session.due ? (await FinanceService.getDue(refId(session.due))).bills : [];

    const chapters = new Map<string, { chapter: unknown; church: unknown; candidates: number }>();
    for (const r of registrations) {
      const key = refId(r.chapter);
      const entry = chapters.get(key) ?? { chapter: r.chapter, church: r.church, candidates: 0 };
      entry.candidates += 1;
      chapters.set(key, entry);
    }
    const billByChapter = new Map(bills.map((b) => [refId(b.chapter), b]));
    // Chapters whose candidates were all removed after paying still show, so the money is visible.
    for (const b of bills) {
      if (!chapters.has(refId(b.chapter))) chapters.set(refId(b.chapter), { chapter: b.chapter, church: b.church, candidates: 0 });
    }

    return {
      session,
      registrations,
      chapters: [...chapters.entries()]
        .map(([chapterId, c]) => {
          const bill = billByChapter.get(chapterId);
          return {
            ...c,
            bill: bill
              ? { id: String(bill._id), amountDue: bill.amountDue, amountPaid: bill.amountPaid, balance: bill.balance, status: bill.status, pendingAmount: bill.pendingAmount }
              : null,
          };
        })
        .sort((a, b) => ((a.chapter as { name?: string })?.name ?? "").localeCompare((b.chapter as { name?: string })?.name ?? "")),
      summary: summarise(registrations, bills),
    };
  },

  /** The ranking officer removes a registration (e.g. registered by mistake). */
  async removeRegistration(id: string, actor: AuditActor) {
    const registration = await RankingRegistrationDao.findById(id);
    if (!registration) throw httpError(404, "Registration not found");
    const session = await getSessionOrThrow(refId(registration.session));
    if (session.stage !== "registration_open" && session.stage !== "registration_closed") {
      throw httpError(409, "Candidates can only be removed before results entry starts");
    }
    const chapterId = refId(registration.chapter);
    await assertBillCanShrink(session, chapterId, (await RankingRegistrationDao.countByChapter(String(session._id), chapterId)) - 1);
    await RankingRegistrationDao.deleteById(id);
    await syncChapterBill(session, chapterId, refId(registration.church));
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
   * draft) with its own registrations and fee bills.
   */
  async portalOverview(user: PortalAuthUser, chapterId?: string) {
    const session = (await RankingSessionDao.findOpen()) ?? (await RankingSessionDao.findLatestVisible());
    if (!session) return { session: null, registrations: [], bills: [] };
    const chapterIds = await ChapterService.resolveChapterIds(user, chapterId);
    const registrations = await RankingRegistrationDao.listBySession(String(session._id), chapterIds);
    const bills = session.due
      ? (await FinanceService.getDue(refId(session.due))).bills
          .filter((b) => chapterIds.includes(refId(b.chapter)))
          .map((b) => ({
            id: String(b._id),
            chapter: b.chapter,
            amountDue: b.amountDue,
            amountPaid: b.amountPaid,
            balance: b.balance,
            pendingAmount: b.pendingAmount,
            status: b.status,
          }))
      : [];
    const canRegister = session.stage === "registration_open" && session.registrationDeadline >= new Date();
    return { session, canRegister, registrations, bills };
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
   * Registers ambassadors from one chapter. All or nothing: any problem
   * fails the whole request with the names involved.
   */
  async register(user: PortalAuthUser, chapterId: string, entries: RegisterEntry[]) {
    const session = await getOpenSessionOrThrow();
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

    const { first } = await CounterDao.reserve(`ranking-${session.year}`, planned.length);
    const churchId = refId(chapter.church);
    const created = await RankingRegistrationDao.createMany(
      planned.map((p, i) => ({
        session: session._id,
        member: p.member._id,
        church: churchId,
        chapter: chapterId,
        fromRank: p.from.id,
        examRank: p.exam.id,
        candidateNumber: formatCandidateNumber(session.year, first + i),
        registeredBy: user.id,
      })),
    );
    await syncChapterBill(session, chapterId, churchId);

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
    return { registered: created.length };
  },

  /** A chapter removes one of its candidates while registration is open. */
  async withdraw(user: PortalAuthUser, registrationId: string) {
    const session = await getOpenSessionOrThrow();
    const registration = await RankingRegistrationDao.findById(registrationId);
    if (!registration || refId(registration.session) !== String(session._id)) throw httpError(404, "Registration not found");
    const chapterId = refId(registration.chapter);
    await ChapterService.resolveChapterIds(user, chapterId);

    await assertBillCanShrink(session, chapterId, (await RankingRegistrationDao.countByChapter(String(session._id), chapterId)) - 1);
    await RankingRegistrationDao.deleteById(registrationId);
    await syncChapterBill(session, chapterId, refId(registration.church));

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
};

export default RankingService;
