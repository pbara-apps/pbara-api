import mongoose from "mongoose";

/**
 * Payment — money a chapter/church paid into the association account,
 * backed by an uploaded proof. Finance verifies (or rejects) each one, and
 * a verified payment gets a receipt number. It is for one of:
 *
 * - a Bill (`bill`): dues and levies; part payments are allowed.
 * - a ranking examination (`rankingSession`): the fee for one batch of
 *   candidates a chapter registered (`candidates` × the session fee). It
 *   isn't a bill; the proof is sent with the registration, and after a
 *   rejection the chapter sends a new proof for the same batch.
 */
const paymentSchema = new mongoose.Schema(
  {
    bill: { type: mongoose.Schema.Types.ObjectId, ref: "Bill", default: null },
    // ── Ranking fee payments only ──
    rankingSession: { type: mongoose.Schema.Types.ObjectId, ref: "RankingSession", default: null },
    church: { type: mongoose.Schema.Types.ObjectId, ref: "Church", default: null },
    chapter: { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", default: null },
    candidates: { type: Number, default: null, min: 0 },

    amount: { type: Number, required: true, min: 1 },
    paidOn: { type: Date, required: true },
    reference: { type: String, default: null, trim: true },
    proofUrl: { type: String, required: true },
    status: { type: String, required: true, enum: ["pending", "verified", "rejected"], default: "pending" },
    reviewNote: { type: String, default: null },
    /** e.g. RCPT-000042, given on verification. */
    receiptNumber: { type: String, default: null },
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

paymentSchema.index({ bill: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: 1 });
paymentSchema.index({ rankingSession: 1, chapter: 1 });

const PaymentModel = mongoose.model("Payment", paymentSchema);
export default PaymentModel;
