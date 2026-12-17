import z from "zod";

/** Request validation for ranking sessions and registrations. */

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id format");
const idParam = z.object({ id: objectId });
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the format YYYY-MM-DD");

const sessionFields = {
  year: z.number().int().min(2000, "Enter a valid year").max(2200, "Enter a valid year"),
  title: z.string().trim().max(120).optional().nullable(),
  fee: z.number().min(0, "The fee can't be negative").max(10_000_000),
  registrationDeadline: isoDate,
  examDate: isoDate.optional().nullable(),
  venue: z.string().trim().max(200).optional().nullable(),
  instructions: z.string().trim().max(2000).optional().nullable(),
  passMark: z.number().min(0, "The pass mark is out of 100").max(100, "The pass mark is out of 100").optional().nullable(),
};

export const createSessionSchema = z.object({ body: z.object(sessionFields) });

export const updateSessionSchema = z.object({
  params: idParam,
  body: z.object(sessionFields).partial(),
});

export const sessionIdSchema = z.object({ params: idParam });

export const setStageSchema = z.object({
  params: idParam,
  body: z.object({ stage: z.enum(["registration_open", "registration_closed", "results_entry"]) }),
});

export const registrationIdSchema = z.object({ params: idParam });

const result = {
  attended: z.boolean(),
  score: z.number().min(0, "Scores are out of 100").max(100, "Scores are out of 100").optional().nullable(),
};

export const recordResultsSchema = z.object({
  params: idParam,
  body: z.object({
    rows: z
      .array(z.object({ candidateNumber: z.string().trim().min(1, "Candidate number missing").max(30), ...result }))
      .min(1, "The file has no results")
      .max(5000),
  }),
});

export const awardsSharedSchema = z.object({ params: idParam, body: z.object({ shared: z.boolean() }) });

const year = z.number().int().min(1950, "Enter a valid year").max(2200, "Enter a valid year");

export const listRecordsSchema = z.object({ query: z.object({ year: z.coerce.number().int().optional() }) });

export const uploadRecordsSchema = z.object({
  body: z.object({
    rows: z
      .array(
        z.object({
          year,
          candidateNumber: z.string().trim().max(30).optional().nullable(),
          fullName: z.string().trim().min(2, "Name missing").max(120),
          chapter: z.string().trim().max(120).optional().nullable(),
          church: z.string().trim().max(120).optional().nullable(),
          rank: z.string().trim().min(1, "Rank missing").max(60),
          score: z.number().min(0).max(100).optional().nullable(),
          result: z.enum(["passed", "failed", "absent"]),
        }),
      )
      .min(1, "The file has no records")
      .max(10000),
  }),
});

export const recordsYearSchema = z.object({ params: z.object({ year: z.coerce.number().int().min(1950).max(2200) }) });

export const recordResultSchema = z.object({ params: idParam, body: z.object(result) });

const paymentProof = z.object({
  proofUrl: z.string().trim().url("Upload the proof of payment"),
  paidOn: isoDate.refine((v) => new Date(v) <= new Date(), "Payment date can't be in the future"),
  reference: z.string().trim().max(100).optional().nullable(),
});

// Chapter portal
export const portalRankingSchema = z.object({
  query: z.object({ chapterId: objectId.optional() }),
});

export const eligibleMembersSchema = z.object({
  query: z.object({ chapterId: objectId }),
});

export const registerCandidatesSchema = z.object({
  body: z.object({
    chapterId: objectId,
    entries: z
      .array(z.object({ memberId: objectId, lastRankId: objectId.optional().nullable() }))
      .min(1, "Select at least one ambassador")
      .max(500),
    /** Required when the session has a fee. */
    payment: paymentProof.optional().nullable(),
  }),
});

export const resubmitRankingPaymentSchema = z.object({
  params: idParam,
  body: paymentProof,
});
