import { z } from "zod";

export const paymentAccountSchema = z.object({
  body: z.object({
    bankName: z.string().trim().min(2, "Enter the bank name").max(100),
    accountName: z.string().trim().min(2, "Enter the account name").max(150),
    accountNumber: z.string().trim().regex(/^\d{10}$/, "Account number must be 10 digits"),
  }),
});


export const adminAccessSchema = z.object({
  body: z.object({
    access: z.record(z.string(), z.array(z.string()).max(10)),
  }),
});
