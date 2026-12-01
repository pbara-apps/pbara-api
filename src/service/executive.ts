import AmbassadorDao from "@/dao/ambassador";
import DirectorDeskDao from "@/dao/director-desk";
import ExecutiveDao from "@/dao/executive";
import type { AuditActor } from "@/helpers/audit-logger";
import { httpError } from "@/helpers/http-error";
import AccountModel from "@/models/account";
import { createLeaderMember, deactivateLeaderMember, syncLeaderMember } from "@/service/leader-member";
import { DirectorDeskTypes, ExecutiveTypes } from "@/types/_types";

/**
 * Executive service.
 *
 * Membership: every executive counts as a member of their church, in a
 * chapter. On save the admin either links the person's existing member
 * record (an ambassador or the counsellor, so nobody is counted twice) or
 * an executive member record is created for them in the chosen chapter
 * (the church's default chapter if none is chosen). A created record keeps
 * the profile's name, phone, photo, church and rank in step, and ends when
 * the profile is deleted. A linked record is left as its chapter keeps it.
 */

type ExecutiveBody = Partial<ExecutiveTypes> & { church_id?: string; image?: string | null };
type ExecutiveDoc = NonNullable<Awaited<ReturnType<typeof ExecutiveDao.findById>>>;

const refId = (value: unknown) =>
  value ? String((value as { _id?: unknown })._id ?? value) : null;

/** Checks that an existing member record can be linked to an executive of `churchId`. */
async function assertLinkable(memberId: string, churchId: string) {
  const member = await AmbassadorDao.findById(memberId);
  if (!member || member.status !== "active") {
    throw httpError(400, "Pick an approved member to link");
  }
  if (refId(member.church) !== churchId) {
    throw httpError(400, `${member.fullName} is a member of another church. Pick a member of the executive's church.`);
  }
}

/** Ends an executive's own member record, unless another executive profile still uses it. */
async function releaseMember(memberId: string, executiveIds: string[], reason: string) {
  const member = await AmbassadorDao.findById(memberId);
  if (member?.memberType !== "executive") return;
  if (await ExecutiveDao.isMemberLinkedElsewhere(memberId, executiveIds)) return;
  await deactivateLeaderMember(memberId, reason);
}

/**
 * Makes sure a saved executive has a member record in their church:
 * links the chosen one, keeps an executive record in step, or creates one.
 */
async function ensureMembership(
  executive: ExecutiveDoc,
  choice: { memberId?: string | null; chapterId?: string | null },
  actor: AuditActor,
) {
  const id = String(executive._id);
  const churchId = refId(executive.church_id)!;
  const currentId = refId(executive.member);
  const details = {
    name: executive.name,
    phone: executive.phone,
    photo: executive.image,
    churchId,
    chapterId: choice.chapterId,
    rankId: refId(executive.rank_id),
  };

  // Link a different existing member record.
  if (choice.memberId && choice.memberId !== currentId) {
    await assertLinkable(choice.memberId, churchId);
    if (currentId) await releaseMember(currentId, [id], "Executive linked to their existing member record");
    return await ExecutiveDao.updateExecutive(id, { member: choice.memberId });
  }

  if (currentId) {
    const current = await AmbassadorDao.findById(currentId);
    if (current?.memberType === "executive") {
      await syncLeaderMember(currentId, details);
      return await ExecutiveDao.findById(id);
    }
    // `member_id: null` asks for their own executive record instead of the linked one.
    // A linked record from another church can't stay linked after a church change.
    const wantsOwnRecord = choice.memberId === null;
    if (current && !wantsOwnRecord && refId(current.church) === churchId) return executive;
  }

  const memberId = await createLeaderMember("executive", details, actor);
  return await ExecutiveDao.updateExecutive(id, { member: memberId });
}

/**
 * A deleted executive's login (if any) stays, but loses the link and with
 * it finance access (only linked executives can be finance officers).
 */
async function unlinkAccounts(executiveIds: string[]) {
  await AccountModel.updateMany(
    { "admin.executive": { $in: executiveIds } },
    { $set: { "admin.executive": null, "admin.is_finance": false } },
  ).exec();
}

const ExecutiveService = {
  async createExecutive(body: ExecutiveBody, actor: AuditActor) {
    const { member_id, chapter_id, ...profile } = body;
    if (member_id && profile.church_id) await assertLinkable(member_id, profile.church_id);
    const created = await ExecutiveDao.createExecutive(profile);
    if (!created) throw httpError(500, "Unable to create the executive");
    return await ensureMembership(created, { memberId: member_id, chapterId: chapter_id }, actor);
  },
  async getAllExecutive() {
    return await ExecutiveDao.findAll();
  },
  async getExecutiveById(id: string) {
    return await ExecutiveDao.findById(id);
  },
  async updateExecutive(id: string, body: ExecutiveBody, actor: AuditActor) {
    const { member_id, chapter_id, ...profile } = body;
    const existing = await ExecutiveDao.findById(id);
    if (!existing) throw httpError(404, "Executive not found");
    const churchId = profile.church_id ?? refId(existing.church_id)!;
    if (member_id && member_id !== refId(existing.member)) await assertLinkable(member_id, churchId);

    const updated = await ExecutiveDao.updateExecutive(id, profile);
    if (!updated) throw httpError(404, "Executive not found");
    return await ensureMembership(updated, { memberId: member_id, chapterId: chapter_id }, actor);
  },
  async deleteExecutive(id: string) {
    const existing = await ExecutiveDao.findById(id);
    if (!existing) {
      const err = new Error("Executive not found") as Error & {
        status?: number;
      };
      err.status = 404;
      throw err;
    }
    await unlinkAccounts([id]);
    const memberIds = await ExecutiveDao.findMemberIds([id]);
    const deleted = await ExecutiveDao.deleteExecutive(id);
    await Promise.all(memberIds.map((m) => releaseMember(m, [id], "No longer an executive")));
    return deleted;
  },
  async deleteExecutives(ids: string[]) {
    await unlinkAccounts(ids);
    const memberIds = await ExecutiveDao.findMemberIds(ids);
    const deleted = await ExecutiveDao.deleteMany(ids);
    await Promise.all([...new Set(memberIds)].map((m) => releaseMember(m, ids, "No longer an executive")));
    return deleted;
  },
  async getPublicExecutives() {
    return await ExecutiveDao.findPublic();
  },
  async createDirectorDesk(directorDesk: DirectorDeskTypes) {
    return await DirectorDeskDao.createDirectorDesk(directorDesk);
  },
};

export default ExecutiveService;
