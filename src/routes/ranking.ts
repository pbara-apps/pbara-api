import { RankingController as C } from "@/controller/ranking";
import requireAuth from "@/middleware/requireAuth";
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
 * Ranking officers (is_ranking) and super admins only.
 */
const router = express.Router();
router.use(requireAuth, requireRanking);

router.get("/sessions", C.listSessions);
router.post("/sessions", [validate(createSessionSchema), C.createSession]);
router.get("/sessions/:id", [validate(sessionIdSchema), C.getSession]);
router.patch("/sessions/:id", [validate(updateSessionSchema), C.updateSession]);
router.delete("/sessions/:id", [validate(sessionIdSchema), C.deleteSession]);
router.post("/sessions/:id/stage", [validate(setStageSchema), C.setStage]);
router.put("/sessions/:id/results", [validate(recordResultsSchema), C.recordResults]);
router.post("/sessions/:id/publish", [validate(sessionIdSchema), C.publish]);
router.post("/sessions/:id/awards", [validate(awardsSharedSchema), C.setAwardsShared]);

router.get("/history", C.history);
router.get("/records", [validate(listRecordsSchema), C.listRecords]);
router.post("/records", [validate(uploadRecordsSchema), C.uploadRecords]);
router.delete("/records/:year", [validate(recordsYearSchema), C.deleteRecordsYear]);

router.delete("/registrations/:id", [validate(registrationIdSchema), C.removeRegistration]);
router.put("/registrations/:id/result", [validate(recordResultSchema), C.recordResult]);

export default router;
