import mongoose from "mongoose";

/**
 * Executive — a public leadership profile (office, church, years, bio).
 * It is NOT a login: admin portal access lives on Account, which can link
 * to an executive (see models/account.ts).
 *
 * Every executive is also a member of their church: `member` links to an
 * existing member record (e.g. an ambassador or counsellor), or to an
 * executive member record created for them (see service/executive.ts).
 */

const executiveSchema = new mongoose.Schema(
  {
    image: {
      type: String,
      default: null,
    },
    name: {
      type: String,
      required: true,
    },
    office_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Office",
      required: true,
    },
    email: {
      type: String,
      default: null,
    },
    phone: {
      type: String,
      required: true,
    },
    church_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Church",
      required: true,
    },
    rank_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Rank",
      default: null,
    },
    /** The executive's member record, which places them in a chapter of their church. */
    member: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Ambassador",
      default: null,
    },
    start_year: {
      type: Number,
      required: true,
    },
    end_year: {
      type: Number,
      default: null,
    },
    status: {
      type: String,
      required: true,
      enum: ["active", "inactive", "completed"],
    },
    title: {
      type: String,
      required: true,
      default: "Director's Desk",
    },
    description: {
      type: String,
      required: true,
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

executiveSchema.virtual("church", {
  ref: "Church",
  localField: "church_id",
  foreignField: "_id",
  justOne: true,
});

executiveSchema.virtual("office", {
  ref: "Office",
  localField: "office_id",
  foreignField: "_id",
  justOne: true,
});

executiveSchema.virtual("rank", {
  ref: "Rank",
  localField: "rank_id",
  foreignField: "_id",
  justOne: true,
});

executiveSchema.index({ member: 1 });

const ExecutiveModel = mongoose.model("Executive", executiveSchema);

export default ExecutiveModel;
