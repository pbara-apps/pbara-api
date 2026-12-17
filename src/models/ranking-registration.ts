import mongoose from "mongoose";

/**
 * RankingRegistration — one ambassador entered for one ranking session.
 *
 * `fromRank` is the rank he held when registered and `examRank` the next
 * rank on the ladder, the one he sits for. Each registration gets a
 * candidate number (e.g. RE-2026-0042) that results are matched on, and
 * points to the payment of the batch he was registered in.
 * A chapter removes a candidate by deleting the registration while
 * registration is open; the audit log keeps the trail.
 */
const rankingRegistrationSchema = new mongoose.Schema(
  {
    session: { type: mongoose.Schema.Types.ObjectId, ref: "RankingSession", required: true },
    member: { type: mongoose.Schema.Types.ObjectId, ref: "Ambassador", required: true },
    church: { type: mongoose.Schema.Types.ObjectId, ref: "Church", required: true },
    chapter: { type: mongoose.Schema.Types.ObjectId, ref: "Chapter", required: true },
    fromRank: { type: mongoose.Schema.Types.ObjectId, ref: "Rank", required: true },
    examRank: { type: mongoose.Schema.Types.ObjectId, ref: "Rank", required: true },
    candidateNumber: { type: String, required: true, unique: true },
    /** The batch payment covering this candidate; null when the session is free. */
    payment: { type: mongoose.Schema.Types.ObjectId, ref: "RankingPayment", default: null },
    registeredBy: { type: mongoose.Schema.Types.ObjectId, ref: "Account", default: null },
  },
  { timestamps: true },
);

rankingRegistrationSchema.index({ session: 1, member: 1 }, { unique: true });
rankingRegistrationSchema.index({ session: 1, chapter: 1 });

const RankingRegistrationModel = mongoose.model("RankingRegistration", rankingRegistrationSchema);
export default RankingRegistrationModel;
