import AmbassadorDao, { type AmbassadorFilter } from "@/dao/ambassador";
import CounterDao from "@/dao/counter";
import RegistrationDao from "@/dao/registration";
import { AuditActor, logAudit } from "@/helpers/audit-logger";
import { httpError } from "@/helpers/http-error";
import { formatMemberId, isSameDay } from "@/helpers/member-utils";
import mongoose from "mongoose";
import NotificationService from "@/service/notification";

/**
 * Recruitment service — the association's review of new members.
 * All actions here are limited to super_admin at the route level.
 *
 * Duplicate check (shown to the reviewer, never blocks anything):
 *   For each member under review, look across the WHOLE association
 *   (every church and chapter, plus other members in the same review queue)
 *   for records with the same normalised name that weren't rejected.
 *   - same name + same date of birth           → "strong" match
 *   - same name, either date of birth missing  → "possible" match
 *   - same name, different dates of birth      → not a match
 *   - both have RAN numbers and they differ    → not a match (RAN numbers
 *     are personal, so these are two different people)
 *   Each match says whether it is in the same chapter or elsewhere,
 *   so the reviewer can tell a double entry from someone who moved.
 */

type MatchStrength = "strong" | "possible";

/** Requests returned per page on the Recruitment Board (also the maximum). */
const REQUESTS_PAGE_SIZE = 100;

type AmbassadorDoc = Awaited<ReturnType<typeof AmbassadorDao.findByNameKeys>>[number];

const refId = (ref: unknown) => String((ref as { _id?: unknown })?._id ?? ref);
const refName = (ref: unknown) => (ref as { name?: string })?.name ?? null;

type MatchFields = { dateOfBirth?: Date | null; ranNumber?: string | null };

/** Compares two records with the same name; returns how strong the match is, or null. */
function matchStrength(a: MatchFields, b: MatchFields): MatchStrength | null {
  if (a.ranNumber && b.ranNumber && a.ranNumber !== b.ranNumber) return null;
  if (!a.dateOfBirth || !b.dateOfBirth) return "possible";
  return isSameDay(a.dateOfBirth, b.dateOfBirth) ? "strong" : null;
}

/** Finds duplicates for a list of members using one database query. */
async function findDuplicates(members: AmbassadorDoc[]) {
  const candidates = await AmbassadorDao.findByNameKeys([
    ...new Set(members.map((m) => m.nameKey)),
  ]);

  const result = new Map<string, ReturnType<typeof describeMatch>[]>();
  for (const member of members) {
    const matches = candidates
      .filter((c) => c.nameKey === member.nameKey && String(c._id) !== String(member._id))
      .map((c) => ({ candidate: c, strength: matchStrength(member, c) }))
      .filter((m): m is { candidate: AmbassadorDoc; strength: MatchStrength } => m.strength !== null)
      .map(({ candidate, strength }) => describeMatch(member, candidate, strength));
    result.set(String(member._id), matches);
  }
  return result;
}

/**
 * IDs of every member matching the filter that has at least one possible
 * duplicate (same rule as `findDuplicates`). Reads only names and dates of
 * birth, so it stays cheap across the whole queue, not just one page.
 */
async function idsWithDuplicates(filter: AmbassadorFilter) {
  const members = await AmbassadorDao.listMatchFields(filter);
  if (members.length === 0) return [];
  const candidates = await AmbassadorDao.findMatchFieldsByNameKeys([...new Set(members.map((m) => m.nameKey))]);

  const byName = new Map<string, typeof candidates>();
  for (const c of candidates) byName.set(c.nameKey, [...(byName.get(c.nameKey) ?? []), c]);

  return members
    .filter((m) =>
      (byName.get(m.nameKey) ?? []).some((c) => String(c._id) !== String(m._id) && matchStrength(m, c) !== null),
    )
    .map((m) => String(m._id));
}

function describeMatch(member: AmbassadorDoc, other: AmbassadorDoc, strength: MatchStrength) {
  return {
    id: String(other._id),
    fullName: other.fullName,
    memberId: other.memberId,
    ranNumber: other.ranNumber ?? null,
    status: other.status,
    photo: other.photo,
    dateOfBirth: other.dateOfBirth,
    chapterName: refName(other.chapter),
    churchName: refName(other.church),
    strength,
    sameChapter: refId(other.chapter) === refId(member.chapter),
  };
}

type ReviewedMember = { fullName: string; chapter?: unknown; church: unknown };

/** "Tunde Ade, Bola Ige and 3 others" */
function nameList(names: string[]) {
  if (names.length <= 2) return names.join(" and ");
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} other${names.length - 2 === 1 ? "" : "s"}`;
}

/**
 * Tells each affected chapter about a review decision. Members are grouped
 * by chapter so each chapter gets one notification, not one per member.
 */
async function notifyChapters(
  members: ReviewedMember[],
  build: (names: string[]) => { type: string; title: string; message: string; link: string },
) {
  const byChapter = new Map<string, { churchId: string; names: string[] }>();
  for (const m of members) {
    const chapterId = refId(m.chapter);
    const group = byChapter.get(chapterId) ?? { churchId: refId(m.church), names: [] };
    group.names.push(m.fullName);
    byChapter.set(chapterId, group);
  }
  for (const [chapterId, group] of byChapter) {
    await NotificationService.notifyChapterOfficers([chapterId], [group.churchId], build(group.names));
  }
}

/**
 * After members are rejected: flag their program registrations as
 * "non_member" and send admins one notification per affected entry.
 */
async function flagRegistrationsAsNonMember(memberIds: string[]) {
  if (memberIds.length === 0) return;
  const registrations = await RegistrationDao.findEntriesForAmbassadors(memberIds);
  if (registrations.length === 0) return;

  await RegistrationDao.setMembershipForAmbassadors(memberIds, "non_member");
  const rejected = new Set(memberIds);
  for (const reg of registrations) {
    const program = (reg.programId as { title?: string })?.title ?? "a program";
    for (const entry of reg.entries.filter((e) => rejected.has(String(e.ambassador)))) {
      await NotificationService.notifyAdmins({
        type: "registration.non_member",
        title: "Registered person is not a member",
        message: `${entry.name} (${entry.registrationCode}) is registered for ${program}, but their membership was not approved. The registration is now marked non-member.`,
        link: "/admin/registrations",
      });
    }
  }
}

const RecruitmentService = {
  /** Members waiting for review (or rejected), each with its duplicate matches. */
  /**
   * One page of requests (100 by default), each with its possible duplicates.
   * `total` counts the listed requests; `duplicateTotal` counts those with a
   * possible duplicate across all pages. `duplicatesOnly` lists just those,
   * sorted by name so entries for the same person sit together.
   */
  async listRequests(query: {
    status?: "pending" | "rejected";
    search?: string;
    churchId?: string;
    duplicatesOnly?: boolean;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(Math.max(1, query.limit ?? REQUESTS_PAGE_SIZE), REQUESTS_PAGE_SIZE);
    const filter: AmbassadorFilter = {
      statuses: [query.status ?? "pending"],
      search: query.search,
      churchId: query.churchId,
    };
    const duplicateIds = await idsWithDuplicates(filter);

    const { items: members, total } = await AmbassadorDao.listPaged(
      query.duplicatesOnly ? { ...filter, ids: duplicateIds } : filter,
      page,
      limit,
      // Oldest first, so nobody waits forever. _id breaks ties between members
      // submitted together (same createdAt) so pages don't overlap.
      query.duplicatesOnly ? { nameKey: 1, createdAt: 1, _id: 1 } : { createdAt: 1, _id: 1 },
    );
    const duplicates = await findDuplicates(members as unknown as AmbassadorDoc[]);
    const items = members.map((member) => ({
      ...member.toObject(),
      duplicates: duplicates.get(String(member._id)) ?? [],
    }));
    return { items, total, duplicateTotal: duplicateIds.length };
  },

  /**
   * Approves pending members: each gets the next member ID and becomes active.
   * Members that are no longer pending (e.g. approved by someone else a
   * moment ago) are skipped and counted.
   */
  async approve(ids: string[], actor: AuditActor) {
    let approvedMembers: ReviewedMember[] = [];

    // Everything that changes data runs in one transaction: either every
    // member is approved (with IDs, registrations and the audit entry) or
    // nothing is. If another admin approves the same members at the same
    // moment, MongoDB reports a write conflict and withTransaction re-runs
    // this block; those members are then no longer pending and are skipped.
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        approvedMembers = []; // reset in case this block is retried

        const pending = await AmbassadorDao.findPendingByIds(ids, session);
        if (pending.length === 0) return;

        const { first } = await CounterDao.reserve("member-id", pending.length, session);
        const approvals = pending.map((m, i) => ({ id: String(m._id), memberId: formatMemberId(first + i) }));
        const changed = await AmbassadorDao.approveMany(
          approvals,
          { reviewedBy: actor.id ?? null, at: new Date() },
          session,
        );
        // Should not happen inside a transaction; abort rather than leave
        // reserved member IDs unused.
        if (changed !== pending.length) {
          throw httpError(409, "Some members changed while approving. Please refresh and try again.");
        }

        // Program registrations made while they were pending now count as members.
        await RegistrationDao.setMembershipForAmbassadors(
          approvals.map((a) => a.id),
          "member",
          session,
        );
        await logAudit(
          {
            action: "updated",
            entityType: "member",
            entityTitle: pending.length === 1 ? pending[0].fullName : `${pending.length} members`,
            actor,
            detail: "Approved as association members",
          },
          session,
        );
        approvedMembers = pending;
      });
    } finally {
      await session.endSession();
    }

    // Notifications only after the commit, so a retried or failed
    // transaction never tells a chapter about an approval that didn't happen.
    await notifyChapters(approvedMembers, (names) => ({
      type: "members.approved",
      title: "Members approved",
      message: `${nameList(names)} ${names.length === 1 ? "is" : "are"} now approved association member${names.length === 1 ? "" : "s"}.`,
      link: "/chapter/members",
    }));
    return { approved: approvedMembers.length, skipped: ids.length - approvedMembers.length };
  },

  /**
   * Rejects pending members with a reason the chapter can see.
   * Any program registrations they already have stay, but are flagged
   * "non_member", and admins are told so they can follow up.
   */
  async reject(ids: string[], reason: string, actor: AuditActor) {
    const result = await RecruitmentService.review(ids, actor, {
      update: { status: "rejected", changesRequested: false, reviewNote: reason },
      detail: `Rejected: ${reason}`,
      notify: (names) => ({
        type: "members.rejected",
        title: "Members not approved",
        message: `${nameList(names)} ${names.length === 1 ? "was" : "were"} not approved. Reason: ${reason}`,
        link: "/chapter/members?view=awaiting",
      }),
    });
    await flagRegistrationsAsNonMember(result.updatedIds);
    return result;
  },

  /** Sends pending members back to the chapter to fix something; they stay pending. */
  async requestChanges(ids: string[], note: string, actor: AuditActor) {
    return await RecruitmentService.review(ids, actor, {
      update: { changesRequested: true, reviewNote: note },
      detail: `Changes requested: ${note}`,
      notify: (names) => ({
        type: "members.changes_requested",
        title: "Changes needed",
        message: `The association asked for changes to ${nameList(names)}: ${note}`,
        link: "/chapter/members?view=awaiting",
      }),
    });
  },

  /** Shared by reject / request changes: applies an update to every still-pending member. */
  async review(
    ids: string[],
    actor: AuditActor,
    action: {
      update: Record<string, unknown>;
      detail: string;
      notify: (names: string[]) => { type: string; title: string; message: string; link: string };
    },
  ) {
    const members = await AmbassadorDao.findByIds(ids);
    const pending = members.filter((m) => m.status === "pending");
    for (const member of pending) {
      await AmbassadorDao.update(String(member._id), {
        ...action.update,
        reviewedBy: actor.id ?? null,
        reviewedAt: new Date(),
      });
    }
    if (pending.length > 0) {
      await logAudit({
        action: "updated",
        entityType: "member",
        entityTitle: pending.length === 1 ? pending[0].fullName : `${pending.length} members`,
        actor,
        detail: action.detail,
      });
      await notifyChapters(pending, action.notify);
    }
    return {
      updated: pending.length,
      skipped: ids.length - pending.length,
      updatedIds: pending.map((m) => String(m._id)),
    };
  },

  /** Number of members waiting for review, for the admin sidebar badge. */
  async countPending() {
    return await AmbassadorDao.countByStatus({ statuses: ["pending"] });
  },
};

export default RecruitmentService;
