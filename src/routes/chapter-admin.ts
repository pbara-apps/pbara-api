import ChapterAdminController from "@/controller/chapter-admin";
import requireAuth from "@/middleware/requireAuth";
import requireFeature from "@/middleware/requireFeature";
import requireRole from "@/middleware/requireRole";
import requireSuperAdmin from "@/middleware/requireSuperAdmin";
import validate from "@/middleware/validate";
import {
  addMembersSchema,
  adminAchievementListSchema,
  adminMemberListSchema,
  adminMemberStatusSchema,
  adminMemberUpdateSchema,
  adminChapterListSchema,
  approveMembersSchema,
  mergeDuplicateSchema,
  rejectTransferSchema,
  transferIdSchema,
  transferListSchema,
  chapterRequestIdSchema,
  chapterRequestListSchema,
  rejectChapterRequestSchema,
  assignCounsellorSchema,
  churchIdSchema,
  memberIdSchema,
  ranCheckSchema,
  recruitmentListSchema,
  reviewNoteSchema,
} from "@/schema/chapter-portal";
import express from "express";

/**
 * Association-side chapter administration. Mounted at /chapter-admin.
 *
 * - Church counsellor logins and member corrections: super_admin and admin.
 * - Recruitment Board: every admin role can view; only super_admin can
 *   approve, reject or request changes.
 */
const router = express.Router();

const adminOrSuperAdmin = requireRole(["super_admin", "admin"]);
const canViewBoard = requireRole(["super_admin", "admin", "editor", "finance", "viewer"]);

router.get("/churches/:id/counsellor", [
  requireAuth,
  requireFeature("admin.churches"),
  adminOrSuperAdmin,
  validate(churchIdSchema),
  ChapterAdminController.getCounsellor,
]);
router.put("/churches/:id/counsellor", [
  requireAuth,
  requireFeature("admin.churches"),
  adminOrSuperAdmin,
  validate(assignCounsellorSchema),
  ChapterAdminController.assignCounsellor,
]);
router.post("/churches/:id/counsellor/resend-password", [
  requireAuth,
  requireFeature("admin.churches"),
  adminOrSuperAdmin,
  validate(churchIdSchema),
  ChapterAdminController.resendCounsellorPassword,
]);

// Chapters and new-chapter requests (approving/rejecting: super_admin only)
router.get("/chapters", [
  requireAuth,
  canViewBoard,
  validate(adminChapterListSchema),
  ChapterAdminController.listChapters,
]);
router.get("/chapter-requests", [
  requireAuth,
  requireFeature("admin.churches"),
  canViewBoard,
  validate(chapterRequestListSchema),
  ChapterAdminController.listChapterRequests,
]);
router.post("/chapter-requests/:id/approve", [
  requireAuth,
  requireFeature("admin.churches"),
  requireSuperAdmin,
  validate(chapterRequestIdSchema),
  ChapterAdminController.approveChapterRequest,
]);
router.post("/chapter-requests/:id/reject", [
  requireAuth,
  requireFeature("admin.churches"),
  requireSuperAdmin,
  validate(rejectChapterRequestSchema),
  ChapterAdminController.rejectChapterRequest,
]);

router.get("/overview", [requireAuth, canViewBoard, ChapterAdminController.overview]);

// Member directory: everyone can view; super_admin and admin can add and correct.
// Added members start pending and go to the Recruitment Board.
router.get("/members", [requireAuth, requireFeature("admin.members", "admin.executives"), canViewBoard, validate(adminMemberListSchema), ChapterAdminController.listMembers]);
router.post("/members", [requireAuth, requireFeature("admin.members"), adminOrSuperAdmin, validate(addMembersSchema), ChapterAdminController.addMembers]);
router.post("/members/ran-check", [requireAuth, requireFeature("admin.members"), adminOrSuperAdmin, validate(ranCheckSchema), ChapterAdminController.checkRanNumbers]);
router.get("/members/:id", [requireAuth, requireFeature("admin.members"), canViewBoard, validate(memberIdSchema), ChapterAdminController.getMember]);
router.patch("/members/:id", [
  requireAuth,
  requireFeature("admin.members"),
  adminOrSuperAdmin,
  validate(adminMemberUpdateSchema),
  ChapterAdminController.updateMember,
]);
router.patch("/members/:id/status", [
  requireAuth,
  requireFeature("admin.members"),
  adminOrSuperAdmin,
  validate(adminMemberStatusSchema),
  ChapterAdminController.setMemberStatus,
]);

router.get("/achievements", [
  requireAuth,
  requireFeature("admin.achievements"),
  canViewBoard,
  validate(adminAchievementListSchema),
  ChapterAdminController.listAchievements,
]);

// Transfers (approve/reject and duplicate merge: super_admin only)
router.get("/transfers", [requireAuth, requireFeature("admin.transfers"), canViewBoard, validate(transferListSchema), ChapterAdminController.listTransfers]);
router.post("/transfers/:id/approve", [requireAuth, requireFeature("admin.transfers"), requireSuperAdmin, validate(transferIdSchema), ChapterAdminController.approveTransfer]);
router.post("/transfers/:id/reject", [requireAuth, requireFeature("admin.transfers"), requireSuperAdmin, validate(rejectTransferSchema), ChapterAdminController.rejectTransfer]);
router.post("/recruitment/:id/merge", [requireAuth, requireFeature("admin.recruitment"), requireSuperAdmin, validate(mergeDuplicateSchema), ChapterAdminController.mergeDuplicate]);

router.get("/recruitment", [
  requireAuth,
  requireFeature("admin.recruitment"),
  canViewBoard,
  validate(recruitmentListSchema),
  ChapterAdminController.listRequests,
]);
router.get("/recruitment/pending-count", [
  requireAuth,
  requireFeature("admin.recruitment"),
  canViewBoard,
  ChapterAdminController.pendingCount,
]);
router.post("/recruitment/approve", [
  requireAuth,
  requireFeature("admin.recruitment"),
  requireSuperAdmin,
  validate(approveMembersSchema),
  ChapterAdminController.approve,
]);
router.post("/recruitment/reject", [
  requireAuth,
  requireFeature("admin.recruitment"),
  requireSuperAdmin,
  validate(reviewNoteSchema),
  ChapterAdminController.reject,
]);
router.post("/recruitment/request-changes", [
  requireAuth,
  requireFeature("admin.recruitment"),
  requireSuperAdmin,
  validate(reviewNoteSchema),
  ChapterAdminController.requestChanges,
]);

export default router;
