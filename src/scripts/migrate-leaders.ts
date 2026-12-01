/**
 * One-off: places counsellors and executives in a chapter of their church,
 * so they count in that chapter and appear in its member list.
 *
 *   npm run migrate:leaders            → dry run: prints what would happen, changes nothing
 *   npm run migrate:leaders -- --apply → does it
 *
 * What it does:
 * 1. Active counsellor/executive member records without a chapter are put in
 *    their church's default chapter.
 * 2. Executives without a member record are linked to the active member of
 *    their church with the same name, when there is exactly one; otherwise
 *    an executive member record (with a member ID) is created for them in
 *    the default chapter. The association can change either later from the
 *    executive form.
 *
 * Safe to run again: records that already have a chapter or a member link are skipped.
 */
import "dotenv/config";
import connectDB from "@/config/db_config";
import ChurchDao from "@/dao/church";
import { toNameKey } from "@/helpers/member-utils";
import AmbassadorModel, { LEADER_TYPES } from "@/models/ambassador";
import ExecutiveModel from "@/models/executive";
import ChapterService from "@/service/chapter";
import { createLeaderMember } from "@/service/leader-member";
import mongoose from "mongoose";

const APPLY = process.argv.includes("--apply");
const ACTOR = { name: "System (leader migration)" };

/** Default chapter id per church, created when missing (only in --apply mode). */
const defaultChapters = new Map<string, string>();
async function defaultChapterOf(churchId: string) {
  if (defaultChapters.has(churchId)) return defaultChapters.get(churchId)!;
  const church = await ChurchDao.findById(churchId);
  if (!church) return null;
  const chapterId = APPLY ? String((await ChapterService.ensureDefaultChapter(church))._id) : "(default chapter)";
  defaultChapters.set(churchId, chapterId);
  return chapterId;
}

async function main() {
  await connectDB();
  console.log(APPLY ? "APPLY mode: changes will be saved.\n" : "DRY RUN: nothing will be changed.\n");

  // 1. Leader records without a chapter.
  const chapterless = await AmbassadorModel.find({
    memberType: { $in: LEADER_TYPES },
    status: "active",
    chapter: null,
  })
    .select("fullName memberType church")
    .exec();
  console.log(`Leader member records without a chapter: ${chapterless.length}`);
  for (const m of chapterless) {
    const chapterId = await defaultChapterOf(String(m.church));
    if (!chapterId) {
      console.log(`  ✗ ${m.fullName} (${m.memberType}): church not found, skipped`);
      continue;
    }
    console.log(`  • ${m.fullName} (${m.memberType}) → default chapter`);
    if (APPLY) await AmbassadorModel.updateOne({ _id: m._id }, { chapter: chapterId }).exec();
  }

  // 2. Executives without a member record.
  const executives = await ExecutiveModel.find({ member: null }).exec();
  console.log(`\nExecutives without a member record: ${executives.length}`);
  let linked = 0;
  let created = 0;
  for (const e of executives) {
    const churchId = String(e.church_id);
    const matches = await AmbassadorModel.find({
      church: churchId,
      status: "active",
      nameKey: toNameKey(e.name),
    })
      .select("fullName memberId")
      .exec();

    if (matches.length === 1) {
      linked++;
      console.log(`  • ${e.name} → linked to ${matches[0].fullName} (${matches[0].memberId ?? "no ID"})`);
      if (APPLY) await ExecutiveModel.updateOne({ _id: e._id }, { member: matches[0]._id }).exec();
      continue;
    }

    created++;
    const why = matches.length > 1 ? `${matches.length} members share this name` : "no matching member";
    console.log(`  • ${e.name} → new executive member record in the default chapter (${why})`);
    if (APPLY) {
      const memberId = await createLeaderMember(
        "executive",
        {
          name: e.name,
          phone: e.phone,
          photo: e.image,
          churchId,
          rankId: e.rank_id ? String(e.rank_id) : null,
        },
        ACTOR,
      );
      await ExecutiveModel.updateOne({ _id: e._id }, { member: memberId }).exec();
    }
  }

  console.log(
    `\n${APPLY ? "Done" : "Would do"}: ${chapterless.length} leader record(s) placed in a chapter, ` +
      `${linked} executive(s) linked, ${created} executive member record(s) created.`,
  );
  if (!APPLY) console.log("Run again with --apply to save: npm run migrate:leaders -- --apply");
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect();
  process.exit(1);
});
