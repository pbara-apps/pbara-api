import { getAuthUser } from "@/helpers/auth-user";
import type { AdminFeature } from "@/helpers/admin-access";
import AdminAccessService from "@/service/admin-access";
import { NextFunction, Request, Response } from "express";

/**
 * Lets the request through when the signed-in admin can see at least one
 * of these pages (Accounts › Roles & access). Use after requireAuth.
 * Super admins always pass.
 */
export default function requireFeature(...features: AdminFeature[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const user = getAuthUser(req);
    if (!user?.id) return res.status(401).json({ message: "Unauthorized", status: false });
    try {
      const allowed = await AdminAccessService.featuresFor(user);
      if (features.some((f) => allowed.includes(f))) return next();
      return res.status(403).json({ message: "You don't have access to this page", status: false });
    } catch (error) {
      return next(error);
    }
  };
}
