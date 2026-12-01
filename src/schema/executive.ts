import { z } from "zod";

const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id format");

/**
 * Membership: pass `member_id` to link the person's existing member record,
 * or leave it empty to create one in `chapter_id` (default chapter if empty).
 */
const membershipFields = {
  member_id: objectId.optional().nullable(),
  chapter_id: objectId.optional().nullable(),
};

const executivebodySchema = z.object({
  image: z.string().or(z.null()).optional(),
  name: z.string().min(3),
  office_id: z.string().min(1),
  email: z.string().optional(),
  phone: z.string(),
  church_id: z.string().min(1),
  rank_id: z.string().min(1).optional().nullable(),
  start_year: z.number().min(2000).or(z.string().min(4)),
  end_year: z.union([z.number(), z.string()]).nullable().optional(),
  status: z.enum(["active", "inactive", "completed"]),
  title: z.string().optional(),
  description: z.string().optional(),
  ...membershipFields,
});

export const createExecutiveSchema = z.object({
  body: executivebodySchema,
});

export const updateExecutiveSchema = z.object({
  body: z.object({
    image: z.string().nullable().optional(),
    name: z.string().optional(),
    office_id: z.string().optional(),
    email: z.string().optional().optional(),
    phone: z.string().optional(),
    church_id: z.string().optional(),
    rank_id: z.string().min(1).optional().nullable(),
    start_year: z.number().min(2000).or(z.string().min(4)).optional(),
    end_year: z.union([z.number(), z.string()]).nullable().optional(),
    status: z.enum(["active", "inactive", "completed"]).optional(),
    title: z.string().optional().optional(),
    description: z.string().optional().optional(),
    ...membershipFields,
  }),
});
