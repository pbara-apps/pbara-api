import mongoose from "mongoose";

/**
 * RankingPayment — the fee for one batch of candidates a chapter registers.
 *
 * The fee is part of registration, not a bill: the chapter picks who to
 * register, pays for exactly those (candidates × fee) and attaches the proof
 * in the same step. A ranking officer then verifies or rejects it. After a
 * rejection the chapter uploads a new proof for the same batch.
 *
 * While a batch isn't verified, removing a candidate lowers its amount; a
 * batch left with no candidates is deleted.
 */
const rankingPaymentSchema = new mongoose.Schema(
  {
    session: { type: mongoose.Schema.Types.ObjectId, ref: "RankingSession", required: true },
    church: { type: mongoose.Schema.Types.ObjectId, ref: "Church", required: true },
    chapter: { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", required: true },
    candidates: { type: Number, required: true, min: 0 },
    amount: { type: Number, required: true, min: 0 },
    paidOn: { type: Date, required: true },
    reference: { type: String, default: null, trim: true },
    proofUrl: { type: String, required: true },
    status: { type: String, required: true, enum: ["pending", "verified", "rejected"], default: "pending" },
    reviewNote: { type: String, default: null },
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

rankingPaymentSchema.index({ session: 1, chapter: 1 });
rankingPaymentSchema.index({ session: 1, status: 1 });

const RankingPaymentModel = mongoose.model("RankingPayment", rankingPaymentSchema);
export default RankingPaymentModel;
