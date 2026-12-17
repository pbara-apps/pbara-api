import RegistrationController from "@/controller/registration";
import UploadController from "@/controller/upload";
import requireAuth from "@/middleware/requireAuth";
import requireFeature from "@/middleware/requireFeature";
import requireRole from "@/middleware/requireRole";
import { uploadImage } from "@/middleware/upload";
import validate from "@/middleware/validate";
import { idParamSchema } from "@/schema/common";
import {
  addRegistrationEntriesSchema,
  createRegistrationSchema,
  listRegistrationsQuerySchema,
  updateRegistrationEntrySchema,
  updateRegistrationStatusSchema,
} from "@/schema/registration";
import express from "express";

const router = express.Router();

router.post(
  "/upload-proof",
  uploadImage.single("file"),
  UploadController.uploadRegistrationProof,
);

router.post("/create", [
  validate(createRegistrationSchema),
  RegistrationController.create,
]);

router.patch("/status/:id", [
  requireAuth,
  requireFeature("admin.registrations"),
  requireRole(["super_admin", "admin", "editor"]),
  validate(updateRegistrationStatusSchema),
  RegistrationController.updateStatus,
]);

router.post("/:id/entries", [
  requireAuth,
  requireFeature("admin.registrations"),
  requireRole(["super_admin", "admin", "editor"]),
  validate(addRegistrationEntriesSchema),
  RegistrationController.addEntries,
]);

router.patch("/:id/entry", [
  requireAuth,
  requireFeature("admin.registrations"),
  requireRole(["super_admin", "admin", "editor"]),
  validate(updateRegistrationEntrySchema),
  RegistrationController.updateEntry,
]);

router.get("/pending-count", [
  requireAuth,
  requireFeature("admin.registrations"),
  RegistrationController.getPendingCount,
]);

router.get("/:id", [
  requireAuth,
  requireFeature("admin.registrations"),
  validate(idParamSchema),
  RegistrationController.getById,
]);

router.get("/", [
  requireAuth,
  requireFeature("admin.registrations"),
  validate(listRegistrationsQuerySchema),
  RegistrationController.getAll,
]);

export default router;
