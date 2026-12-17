import { getAuthUser, isSuperAdmin } from "@/helpers/auth-user";
import { NextFunction, Request, Response } from "express";

/**
 * Ranking access: ranking officers and super admins. Use after requireAuth,
 * which re-checks the account, so changes to ranking access apply immediately.
 */
export default function requireRanking(req: Request, res: Response, next: NextFunction) {
  const authUser = getAuthUser(req);
  if (!authUser?.id) {
    return res.status(401).json({ message: "Unauthorized", status: false });
  }
  if (authUser.isRanking || isSuperAdmin(authUser.role)) return next();
  return res.status(403).json({
    message: "Only ranking officers or super admins can do this",
    status: false,
  });
}
