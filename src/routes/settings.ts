import SettingsController from "@/controller/settings";
import requireAuth from "@/middleware/requireAuth";
import requireFeature from "@/middleware/requireFeature";
import requireSuperAdmin from "@/middleware/requireSuperAdmin";
import validate from "@/middleware/validate";
import { adminAccessSchema, paymentAccountSchema } from "@/schema/settings";
import express from "express";

const router = express.Router();

router.get("/payment-account", SettingsController.getPaymentAccount);
router.put("/payment-account", [
  requireAuth,
  requireFeature("admin.settings"),
  requireSuperAdmin,
  validate(paymentAccountSchema),
  SettingsController.updatePaymentAccount,
]);

router.get("/admin-access", [requireAuth, requireSuperAdmin, SettingsController.getAdminAccess]);
router.put("/admin-access", [requireAuth, requireSuperAdmin, validate(adminAccessSchema), SettingsController.updateAdminAccess]);
export default router;
