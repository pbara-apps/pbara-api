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
    openedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
  },
  { timestamps: true },
);

rankingSessionSchema.index({ stage: 1 });

const RankingSessionModel = mongoose.model("RankingSession", rankingSessionSchema);
export default RankingSessionModel;
