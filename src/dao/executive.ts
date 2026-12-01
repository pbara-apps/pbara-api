import ExecutiveModel from "@/models/executive";

const POPULATE_FIELDS = ["church", "office", "rank"] as const;

/** Admin views also show the linked member record and its chapter (never on the public site). */
const ADMIN_POPULATE = [
  ...POPULATE_FIELDS,
  {
    path: "member",
    select: "fullName memberId ranNumber memberType status chapter",
    populate: { path: "chapter", select: "name" },
  },
];

/**
 * Old login fields that may still be on executive records from before
 * accounts existed. Never return them (the public site reads executives).
 */
const HIDDEN = "-password -role -is_finance";

const ExecutiveDao = {
  async createExecutive(officer: Record<string, unknown>) {
    const created = await ExecutiveModel.create(officer);
    return await ExecutiveModel.findById(created._id)
      .select(HIDDEN)
      .populate(ADMIN_POPULATE)
      .exec();
  },
  async findAll() {
    return await ExecutiveModel.find()
      .select(HIDDEN).populate(ADMIN_POPULATE).exec();
  },
  async findByEmail(email: string) {
    return await ExecutiveModel.findOne({ email })
      .select(HIDDEN).exec();
  },
  async findById(id: string) {
    return await ExecutiveModel.findById(id)
      .select(HIDDEN)
      .populate(ADMIN_POPULATE)
      .exec();
  },
  async updateExecutive(id: string, officer: Record<string, unknown>) {
    return await ExecutiveModel.findByIdAndUpdate(id, officer, { returnDocument: "after" })
      .select(HIDDEN)
      .populate(ADMIN_POPULATE)
      .exec();
  },
  /** Linked member ids of the given executives. */
  async findMemberIds(ids: string[]) {
    const rows = await ExecutiveModel.find({ _id: { $in: ids }, member: { $ne: null } }).select("member").lean().exec();
    return rows.map((r) => String(r.member));
  },
  /** Whether another executive profile (not in `exceptIds`) links this member record. */
  async isMemberLinkedElsewhere(memberId: string, exceptIds: string[]) {
    return Boolean(await ExecutiveModel.exists({ member: memberId, _id: { $nin: exceptIds } }));
  },
  async deleteExecutive(id: string) {
    return await ExecutiveModel.findByIdAndDelete(id).exec();
  },
  async deleteMany(ids: string[]) {
    return await ExecutiveModel.deleteMany({ _id: { $in: ids } }).exec();
  },
  async findPublic() {
    return await ExecutiveModel.find({ status: "active" })
      .select(HIDDEN)
      .populate([...POPULATE_FIELDS])
      .sort({ start_year: -1 })
      .exec();
  },
  async countAll() {
    return await ExecutiveModel.countDocuments().exec();
  },
  async countActive() {
    return await ExecutiveModel.countDocuments({ status: "active" }).exec();
  },
  async findRecent(limit = 5) {
    return await ExecutiveModel.find()
      .select(HIDDEN)
      .sort({ createdAt: -1 })
      .limit(limit)
      .populate([...POPULATE_FIELDS])
      .exec();
  },
  async getDirectorDesk(officeId: string) {
    return await ExecutiveModel.findOne({
      office_id: officeId,
      status: "active",
    })
      .select(HIDDEN)
      .populate([...POPULATE_FIELDS])
      .exec();
  },
};

export default ExecutiveDao;
