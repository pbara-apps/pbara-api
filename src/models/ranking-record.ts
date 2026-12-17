import mongoose from "mongoose";

/**
 * RankingRecord — one candidate's result from a ranking examination held
 * before the portal kept them (uploaded from old spreadsheets).
 *
 * Reference only: names, chapters and ranks are kept as text and are not
 * linked to members, so uploading never changes anyone's rank. A year with
 * a session in the portal can't have records, so nothing is counted twice.
 */
export const RECORD_RESULTS = ["passed", "failed", "absent"] as const;

const rankingRecordSchema = new mongoose.Schema(
  {
    year: { type: Number, required: true, min: 1950, max: 2200 },
    candidateNumber: { type: String, default: null, trim: true },
    fullName: { type: String, required: true, trim: true },
    chapter: { type: String, default: null, trim: true },
    church: { type: String, default: null, trim: true },
    /** The rank he sat for. */
    rank: { type: String, required: true, trim: true },
    /** Rank category (e.g. Junior), matched from the rank name when it's on the ladder. */
    category: { type: String, default: null, trim: true },
    score: { type: Number, default: null, min: 0, max: 100 },
    result: { type: String, required: true, enum: RECORD_RESULTS },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
  },
  { timestamps: true },
);

rankingRecordSchema.index({ year: -1, fullName: 1 });

const RankingRecordModel = mongoose.model("RankingRecord", rankingRecordSchema);
export default RankingRecordModel;
