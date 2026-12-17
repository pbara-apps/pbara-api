import { RankingController as C } from "@/controller/ranking";
import requireAuth from "@/middleware/requireAuth";
import requireFeature from "@/middleware/requireFeature";
import requireRanking from "@/middleware/requireRanking";
import validate from "@/middleware/validate";
import {
  awardsSharedSchema,
  createSessionSchema,
  listRecordsSchema,
  recordResultSchema,
  recordResultsSchema,
  recordsYearSchema,
  registrationIdSchema,
  sessionIdSchema,
  setStageSchema,
  updateSessionSchema,
  uploadRecordsSchema,
} from "@/schema/ranking";
import express from "express";

/**
 * Ranking examination. Mounted at /ranking.
 * Anyone given the Ranking page (Accounts › Roles & access) can read;
 * only ranking officers (is_ranking) and super admins change anything.
 */
const router = express.Router();
router.use(requireAuth, requireFeature("admin.ranking"));

router.get("/sessions", C.listSessions);
router.post("/sessions", [requireRanking, validate(createSessionSchema), C.createSession]);
router.get("/sessions/:id", [validate(sessionIdSchema), C.getSession]);
router.patch("/sessions/:id", [requireRanking, validate(updateSessionSchema), C.updateSession]);
router.delete("/sessions/:id", [requireRanking, validate(sessionIdSchema), C.deleteSession]);
router.post("/sessions/:id/stage", [requireRanking, validate(setStageSchema), C.setStage]);
router.put("/sessions/:id/results", [requireRanking, validate(recordResultsSchema), C.recordResults]);
router.post("/sessions/:id/publish", [requireRanking, validate(sessionIdSchema), C.publish]);
router.post("/sessions/:id/awards", [requireRanking, validate(awardsSharedSchema), C.setAwardsShared]);

router.get("/history", C.history);
router.get("/records", [validate(listRecordsSchema), C.listRecords]);
router.post("/records", [requireRanking, validate(uploadRecordsSchema), C.uploadRecords]);
router.delete("/records/:year", [requireRanking, validate(recordsYearSchema), C.deleteRecordsYear]);

router.delete("/registrations/:id", [requireRanking, validate(registrationIdSchema), C.removeRegistration]);
router.put("/registrations/:id/result", [requireRanking, validate(recordResultSchema), C.recordResult]);

export default router;
