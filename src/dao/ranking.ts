import { ACTOR_SELECT } from "@/models/account";
import RankingRecordModel from "@/models/ranking-record";
import RankingRegistrationModel from "@/models/ranking-registration";
import RankingSessionModel from "@/models/ranking-session";
import mongoose from "mongoose";

/** Database queries for ranking sessions, registrations and past records (fee payments live in PaymentDao). */

const REGISTRATION_POPULATE = [
  { path: "member", select: "fullName memberId ranNumber photo dateOfBirth" },
  { path: "church", select: "name" },
  { path: "chapter", select: "name" },
  { path: "fromRank", select: "name order category" },
  { path: "examRank", select: "name order category" },
  { path: "registeredBy", select: ACTOR_SELECT },
  { path: "payment", select: "status amount reviewNote" },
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
  /** Published sessions, oldest first (for the year-on-year history). */
  async listPublished() {
    return await RankingSessionModel.find({ stage: { $in: ["published", "archived"] } }).sort({ year: 1 }).lean().exec();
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
  /** Results of these sessions, only the fields the history needs. */
  async listForHistory(sessionIds: string[]) {
    return await RankingRegistrationModel.find({ session: { $in: sessionIds } })
      .select("session chapter examRank result")
      .populate([
        { path: "chapter", select: "name" },
        { path: "examRank", select: "category order" },
      ])
      .lean()
      .exec();
  },
  /** Candidate number → registration id, for the numbers given that are in the session. */
  async findIdsByCandidateNumbers(sessionId: string, numbers: string[]) {
    const rows = await RankingRegistrationModel.find({ session: sessionId, candidateNumber: { $in: numbers } })
      .select("candidateNumber")
      .lean()
      .exec();
    return new Map(rows.map((r) => [r.candidateNumber, String(r._id)]));
  },
  /** Writes many registrations' fields in one round trip. */
  async updateMany(updates: { id: string; set: Record<string, unknown> }[]) {
    if (updates.length === 0) return;
    await RankingRegistrationModel.bulkWrite(
      updates.map((u) => ({ updateOne: { filter: { _id: u.id }, update: { $set: u.set } } })),
    );
  },
  async update(id: string, data: Record<string, unknown>) {
    return await RankingRegistrationModel.findByIdAndUpdate(id, data, { returnDocument: "after" }).exec();
  },
};

export const RankingRecordDao = {
  async insertMany(docs: Record<string, unknown>[]) {
    return await RankingRecordModel.insertMany(docs);
  },
  async list(filter: { year?: number }) {
    const query: Record<string, unknown> = {};
    if (filter.year) query.year = filter.year;
    return await RankingRecordModel.find(query).sort({ year: -1, fullName: 1 }).limit(5000).lean().exec();
  },
  /** Years that have records, with how many each. */
  async years() {
    const rows = await RankingRecordModel.aggregate<{ _id: number; count: number }>([
      { $group: { _id: "$year", count: { $sum: 1 } } },
      { $sort: { _id: -1 } },
    ]);
    return rows.map((r) => ({ year: r._id, count: r.count }));
  },
  /** Every record, only the fields the history needs. */
  async listForHistory() {
    return await RankingRecordModel.find().select("year chapter category result").lean().exec();
  },
  async deleteYear(year: number) {
    return await RankingRecordModel.deleteMany({ year }).exec();
  },
};
