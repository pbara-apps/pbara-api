import { ACTOR_SELECT } from "@/models/account";
import RankingPaymentModel from "@/models/ranking-payment";
import RankingRegistrationModel from "@/models/ranking-registration";
import RankingSessionModel from "@/models/ranking-session";
import mongoose from "mongoose";

/** Database queries for ranking sessions, registrations and payments. */

const REGISTRATION_POPULATE = [
  { path: "member", select: "fullName memberId ranNumber photo dateOfBirth" },
  { path: "church", select: "name" },
  { path: "chapter", select: "name" },
  { path: "fromRank", select: "name order category" },
  { path: "examRank", select: "name order category" },
  { path: "registeredBy", select: ACTOR_SELECT },
  { path: "payment", select: "status amount reviewNote" },
];

const PAYMENT_POPULATE = [
  { path: "church", select: "name" },
  { path: "chapter", select: "name" },
  { path: "submittedBy", select: ACTOR_SELECT },
  { path: "reviewedBy", select: ACTOR_SELECT },
];

export const RankingSessionDao = {
  async create(data: Record<string, unknown>) {
    return await RankingSessionModel.create(data);
  },
  async findById(id: string) {
    return await RankingSessionModel.findById(id).exec();
  },
  async findByYear(year: number) {
    return await RankingSessionModel.findOne({ year }).exec();
  },
  async listAll() {
    return await RankingSessionModel.find().sort({ year: -1 }).lean().exec();
  },
  /** The session open for registration (at most one at a time). */
  async findOpen() {
    return await RankingSessionModel.findOne({ stage: "registration_open" }).exec();
  },
  /** The newest session chapters can see (anything past draft). */
  async findLatestVisible() {
    return await RankingSessionModel.findOne({ stage: { $ne: "draft" } }).sort({ year: -1 }).exec();
  },
  async update(id: string, data: Record<string, unknown>) {
    return await RankingSessionModel.findByIdAndUpdate(id, data, { returnDocument: "after" }).exec();
  },
  async deleteById(id: string) {
    return await RankingSessionModel.findByIdAndDelete(id).exec();
  },
};

export const RankingRegistrationDao = {
  async createMany(docs: Record<string, unknown>[]) {
    return await RankingRegistrationModel.insertMany(docs);
  },
  async findById(id: string) {
    return await RankingRegistrationModel.findById(id).populate(REGISTRATION_POPULATE).exec();
  },
  /** Registrations in a session, optionally only for some chapters. */
  async listBySession(sessionId: string, chapterIds?: string[]) {
    const query: Record<string, unknown> = { session: sessionId };
    if (chapterIds) query.chapter = { $in: chapterIds };
    return await RankingRegistrationModel.find(query)
      .populate(REGISTRATION_POPULATE)
      .sort({ candidateNumber: 1 })
      .lean()
      .exec();
  },
  /** Members of this list already registered in the session. */
  async findMemberIdsInSession(sessionId: string, memberIds: string[]) {
    const rows = await RankingRegistrationModel.find({ session: sessionId, member: { $in: memberIds } })
      .select("member candidateNumber")
      .lean()
      .exec();
    return new Map(rows.map((r) => [String(r.member), r.candidateNumber]));
  },
  async countByPayment(paymentId: string) {
    return await RankingRegistrationModel.countDocuments({ payment: paymentId }).exec();
  },
  /** Registration count per session id. */
  async countBySessions(sessionIds: string[]) {
    const rows = await RankingRegistrationModel.aggregate<{ _id: unknown; count: number; chapters: unknown[] }>([
      { $match: { session: { $in: sessionIds.map((id) => new mongoose.Types.ObjectId(id)) } } },
      { $group: { _id: "$session", count: { $sum: 1 }, chapters: { $addToSet: "$chapter" } } },
    ]);
    return new Map(rows.map((r) => [String(r._id), { candidates: r.count, chapters: r.chapters.length }]));
  },
  async deleteById(id: string) {
    return await RankingRegistrationModel.findByIdAndDelete(id).exec();
  },
};

export const RankingPaymentDao = {
  async create(data: Record<string, unknown>) {
    return await RankingPaymentModel.create(data);
  },
  async findById(id: string) {
    return await RankingPaymentModel.findById(id).populate(PAYMENT_POPULATE).exec();
  },
  /** Payments in a session, newest first, optionally only for some chapters. */
  async listBySession(sessionId: string, chapterIds?: string[]) {
    const query: Record<string, unknown> = { session: sessionId };
    if (chapterIds) query.chapter = { $in: chapterIds };
    return await RankingPaymentModel.find(query).populate(PAYMENT_POPULATE).sort({ createdAt: -1 }).lean().exec();
  },
  async update(id: string, data: Record<string, unknown>) {
    return await RankingPaymentModel.findByIdAndUpdate(id, data, { returnDocument: "after" }).exec();
  },
  async deleteById(id: string) {
    return await RankingPaymentModel.findByIdAndDelete(id).exec();
  },
};
