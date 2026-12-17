import mongoose from "mongoose";

/**
 * RankingSession — one year's ranking examination.
 *
 * Stages, in order (only the ranking officer moves a session along):
 *   draft → registration_open → registration_closed → results_entry → published → archived
 *
 * While registration is open, chapters register their own ambassadors for
 * the next rank. The fee is paid per candidate when registering, with the
 * proof attached to the registration (see RankingPayment); it is not billed
 * through Dues & Levies.
 *
 * After registration closes, the ranking officer starts results entry,
 * records attendance and one total score (out of 100) per candidate (by
 * uploading the results template or one at a time) and sets the pass mark.
 * Publishing marks each candidate passed/failed/absent, promotes those who
 * passed to their exam rank, locks the marks and tells the chapters.
 */
export const RANKING_STAGES = [
  "draft",
  "registration_open",
  "registration_closed",
  "results_entry",
  "published",
  "archived",
] as const;
export type RankingStage = (typeof RANKING_STAGES)[number];

const rankingSessionSchema = new mongoose.Schema(
  {
    year: { type: Number, required: true, unique: true, min: 2000, max: 2200 },
    title: { type: String, required: true, trim: true },
    /** Naira per candidate. 0 means free (no payment is asked for). Fixed once registration opens. */
    fee: { type: Number, required: true, min: 0, default: 0 },
    /** Last day chapters can register or remove candidates (end of that day). */
    registrationDeadline: { type: Date, required: true },
    examDate: { type: Date, default: null },
    venue: { type: String, default: null, trim: true },
    /** Notes for chapters, e.g. what candidates should bring. */
    instructions: { type: String, default: null, trim: true },
    stage: { type: String, required: true, enum: RANKING_STAGES, default: "draft" },
    /** Lowest score (out of 100) that passes. Needed before results are published. */
    passMark: { type: Number, default: null, min: 0, max: 100 },
    openedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    resultsStartedAt: { type: Date, default: null },
    /** Results are final from here: passers were promoted and marks are locked. */
    publishedAt: { type: Date, default: null },
    /** Chapters can see the best candidate in each rank category (published sessions only). */
    awardsShared: { type: Boolean, default: false },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
  },
  { timestamps: true },
);

rankingSessionSchema.index({ stage: 1 });

const RankingSessionModel = mongoose.model("RankingSession", rankingSessionSchema);
export default RankingSessionModel;
