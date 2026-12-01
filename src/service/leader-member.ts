import AmbassadorDao from "@/dao/ambassador";
import ChapterDao from "@/dao/chapter";
import ChurchDao from "@/dao/church";
import CounterDao from "@/dao/counter";
import { type AuditActor, logAudit } from "@/helpers/audit-logger";
import { httpError } from "@/helpers/http-error";
import { cleanName, formatMemberId, toNameKey } from "@/helpers/member-utils";
import { isLeaderType } from "@/models/ambassador";
import ChapterService from "@/service/chapter";

/**
 * Member records for leaders (church counsellors and association executives).
 *
 * A leader belongs to a chapter of their church, so they count in that
 * chapter and appear in its member list in the chapter portal. The
 * association picks the chapter; the church's default chapter is used
 * when none is picked.
 */

type LeaderType = "counsellor" | "executive";

export type LeaderDetails = {
  name: string;
  phone?: string | null;
  photo?: string | null;
  churchId: string;
  /** Chapter in the church. Empty → the church's default chapter. */
  chapterId?: string | null;
  rankId?: string | null;
};

const refId = (value: unknown) => String((value as { _id?: unknown } | null)?._id ?? value);

/** The chapter a leader goes in: the chosen one (checked) or the church's default chapter. */
export async function resolveLeaderChapter(churchId: string, chapterId?: string | null) {
  if (chapterId) {
    const chapter = await ChapterDao.findById(chapterId);
    if (!chapter || chapter.status !== "active" || String(chapter.church) !== churchId) {
      throw httpError(400, "Choose an active chapter of this church");
    }
    return String(chapter._id);
  }
  const church = await ChurchDao.findById(churchId);
  if (!church) throw httpError(404, "Church not found");
  return String((await ChapterService.ensureDefaultChapter(church))._id);
}

function personFields(details: LeaderDetails) {
  return {
    fullName: cleanName(details.name),
    nameKey: toNameKey(details.name),
    church: details.churchId,
    ...(details.phone !== undefined ? { phone: details.phone || null } : {}),
    ...(details.photo !== undefined ? { photo: details.photo || null } : {}),
  };
}

/** Rank fields for a leader: rank is optional, and a new rank is added to the history. */
function rankFields(
  rankId: string | null | undefined,
  history: { rank: unknown; dateReached?: Date | null; proofUrl?: string | null }[] = [],
) {
  if (rankId === undefined) return {};
  if (!rankId) return { rank: null };
  const known = history.some((h) => refId(h.rank) === rankId);
  return {
    rank: rankId,
    ...(known
      ? {}
      : {
          rankHistory: [
            ...history.map((h) => ({ rank: refId(h.rank), dateReached: h.dateReached ?? null, proofUrl: h.proofUrl ?? null })),
            { rank: rankId, dateReached: null, proofUrl: null },
          ],
        }),
  };
}

/** Creates an active leader member record with a new member ID. Returns its id. */
export async function createLeaderMember(type: LeaderType, details: LeaderDetails, actor: AuditActor) {
  const chapter = await resolveLeaderChapter(details.churchId, details.chapterId);
  const now = new Date();
  const created = await AmbassadorDao.create({
    ...personFields(details),
    ...rankFields(details.rankId),
    memberType: type,
    memberId: formatMemberId(await CounterDao.next("member-id")),
    status: "active",
    chapter,
    reviewedBy: actor.id ?? null,
    reviewedAt: now,
    approvedAt: now,
  });
  await logAudit({
    action: "created",
    entityType: "member",
    entityId: String(created._id),
    entityTitle: created.fullName,
    actor,
    detail: type === "counsellor" ? "Counsellor added as an association member" : "Executive added as an association member",
  });
  return String(created._id);
}

/**
 * Keeps a leader record in step with the counsellor/executive details and
 * makes sure it is active with a member ID. Only leader records are
 * changed: a linked ambassador's record belongs to their chapter.
 */
export async function syncLeaderMember(memberId: string, details: LeaderDetails) {
  const member = await AmbassadorDao.findById(memberId);
  if (!member || !isLeaderType(member.memberType)) return;

  // Keep the current chapter unless a new one was picked, the church changed,
  // or the record has none yet (records from before leaders had a chapter).
  const sameChurch = refId(member.church) === details.churchId;
  const keepChapter = !details.chapterId && sameChurch && member.chapter;
  const chapter = keepChapter ? refId(member.chapter) : await resolveLeaderChapter(details.churchId, details.chapterId);

  await AmbassadorDao.update(memberId, {
    ...personFields(details),
    ...rankFields(details.rankId, member.rankHistory),
    chapter,
    status: "active",
    statusReason: null,
    ...(member.memberId ? {} : { memberId: formatMemberId(await CounterDao.next("member-id")) }),
  });
}

/** Ends a leader record (e.g. its executive profile was removed). Ambassador records are left alone. */
export async function deactivateLeaderMember(memberId: string, reason: string) {
  const member = await AmbassadorDao.findById(memberId);
  if (!member || !isLeaderType(member.memberType) || member.status !== "active") return;
  await AmbassadorDao.update(memberId, { status: "inactive", statusReason: reason });
}
