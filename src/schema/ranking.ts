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
};

export const createSessionSchema = z.object({ body: z.object(sessionFields) });

export const updateSessionSchema = z.object({
  params: idParam,
  body: z.object(sessionFields).partial(),
});

export const sessionIdSchema = z.object({ params: idParam });

export const setStageSchema = z.object({
  params: idParam,
  body: z.object({ stage: z.enum(["registration_open", "registration_closed"]) }),
});

export const registrationIdSchema = z.object({ params: idParam });

export const paymentIdSchema = z.object({ params: idParam });

export const rejectRankingPaymentSchema = z.object({
  params: idParam,
  body: z.object({ note: z.string().trim().min(3, "Say why the payment was rejected").max(500) }),
});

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
