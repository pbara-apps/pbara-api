import mongoose from "mongoose";

/**
 * RankingSession — one year's ranking examination.
 *
 * Stages, in order (only the ranking officer moves a session along):
 *   draft → registration_open → registration_closed → results_entry → published → archived
 *
 * While registration is open, chapters register their own ambassadors for
 * the next rank. When the fee is above 0, opening registration creates a
 * levy (`due`); each chapter then gets one bill of candidates × fee that
 * follows its registrations, paid and verified through the normal finance flow.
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
    /** Naira per candidate. 0 means free (no levy is created). Fixed once registration opens. */
    fee: { type: Number, required: true, min: 0, default: 0 },
    /** Last day chapters can register or remove candidates (end of that day). */
    registrationDeadline: { type: Date, required: true },
    examDate: { type: Date, default: null },
    venue: { type: String, default: null, trim: true },
    /** Notes for chapters, e.g. what candidates should bring. */
    instructions: { type: String, default: null, trim: true },
    stage: { type: String, required: true, enum: RANKING_STAGES, default: "draft" },
    /** The levy chapters pay through, created when registration first opens. */
    due: { type: mongoose.Schema.Types.ObjectId, ref: "Due", default: null },
    openedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
  },
  { timestamps: true },
);

rankingSessionSchema.index({ stage: 1 });

const RankingSessionModel = mongoose.model("RankingSession", rankingSessionSchema);
export default RankingSessionModel;
