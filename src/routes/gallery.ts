import GalleryController from "@/controller/gallery";
import requireAuth from "@/middleware/requireAuth";
import requireFeature from "@/middleware/requireFeature";
import requireRole from "@/middleware/requireRole";
import validate from "@/middleware/validate";
import { bulkDeleteSchema, idParamSchema } from "@/schema/common";
import {
  createBulkGallerySchema,
  createGallerySchema,
  updateGallerySchema,
} from "@/schema/gallery";
import express from "express";

const router = express.Router();

router.get("/public", GalleryController.getPublic);
router.post("/create", [
  requireAuth,
  requireFeature("admin.gallery"),
  requireRole(["super_admin", "admin", "editor"]),
  validate(createGallerySchema),
  GalleryController.create,
]);
router.post("/create/bulk", [
  requireAuth,
  requireFeature("admin.gallery"),
  requireRole(["super_admin", "admin", "editor"]),
  validate(createBulkGallerySchema),
  GalleryController.createBulk,
]);
router.patch("/update/:id", [
  requireAuth,
  requireFeature("admin.gallery"),
  requireRole(["super_admin", "admin", "editor"]),
  validate(updateGallerySchema),
  GalleryController.update,
]);
router.delete("/delete/:id", [
  requireAuth,
  requireFeature("admin.gallery"),
  requireRole(["super_admin", "admin", "editor"]),
  validate(idParamSchema),
  GalleryController.delete,
]);
router.delete("/delete/bulk", [
  requireAuth,
  requireFeature("admin.gallery"),
  requireRole(["super_admin", "admin", "editor"]),
  validate(bulkDeleteSchema),
  GalleryController.deleteBulk,
]);
router.get("/", [requireAuth, requireFeature("admin.gallery"), GalleryController.getAll]);

export default router;
