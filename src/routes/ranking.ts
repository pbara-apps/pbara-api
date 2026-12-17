import { RankingController as C } from "@/controller/ranking";
import requireAuth from "@/middleware/requireAuth";
import requireRanking from "@/middleware/requireRanking";
import validate from "@/middleware/validate";
import {
  createSessionSchema,
  paymentIdSchema,
  registrationIdSchema,
  rejectRankingPaymentSchema,
  sessionIdSchema,
  setStageSchema,
  updateSessionSchema,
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

router.delete("/registrations/:id", [validate(registrationIdSchema), C.removeRegistration]);

router.post("/payments/:id/verify", [validate(paymentIdSchema), C.verifyPayment]);
router.post("/payments/:id/reject", [validate(rejectRankingPaymentSchema), C.rejectPayment]);

export default router;
