import { asyncHandler } from "@/helpers/async-handler";
import { getPortalUser } from "@/helpers/portal-auth-user";
import { getActor } from "@/helpers/request-actor";
import RankingService from "@/service/ranking";

/** Ranking endpoints (ranking officers) and the chapter portal's ranking endpoints. */
export const RankingController = {
  listSessions: asyncHandler(async (_req, res) => {
    res.status(200).json({ message: "Ranking sessions fetched", data: await RankingService.listSessions() });
  }),
  createSession: asyncHandler(async (req, res) => {
    const data = await RankingService.createSession(req.body, getActor(req));
    res.status(201).json({ message: "Ranking session created", data });
  }),
  getSession: asyncHandler(async (req, res) => {
    const data = await RankingService.getSession(req.params.id as string);
    res.status(200).json({ message: "Ranking session fetched", data });
  }),
  updateSession: asyncHandler(async (req, res) => {
    const data = await RankingService.updateSession(req.params.id as string, req.body, getActor(req));
    res.status(200).json({ message: "Ranking session updated", data });
  }),
  deleteSession: asyncHandler(async (req, res) => {
    await RankingService.deleteSession(req.params.id as string, getActor(req));
    res.status(200).json({ message: "Ranking session deleted", data: null });
  }),
  setStage: asyncHandler(async (req, res) => {
    const data = await RankingService.setStage(req.params.id as string, req.body.stage, getActor(req));
    const message = req.body.stage === "registration_open" ? "Registration is open" : "Registration is closed";
    res.status(200).json({ message, data });
  }),
  removeRegistration: asyncHandler(async (req, res) => {
    await RankingService.removeRegistration(req.params.id as string, getActor(req));
    res.status(200).json({ message: "Candidate removed", data: null });
  }),
  verifyPayment: asyncHandler(async (req, res) => {
    await RankingService.verifyPayment(req.params.id as string, getActor(req));
    res.status(200).json({ message: "Payment confirmed", data: null });
  }),
  rejectPayment: asyncHandler(async (req, res) => {
    await RankingService.rejectPayment(req.params.id as string, req.body.note, getActor(req));
    res.status(200).json({ message: "Payment rejected", data: null });
  }),
};

export const PortalRankingController = {
  overview: asyncHandler(async (req, res) => {
    const data = await RankingService.portalOverview(getPortalUser(req), req.query.chapterId as string | undefined);
    res.status(200).json({ message: "Ranking fetched", data });
  }),
  eligible: asyncHandler(async (req, res) => {
    const data = await RankingService.eligibleMembers(getPortalUser(req), req.query.chapterId as string);
    res.status(200).json({ message: "Ambassadors fetched", data });
  }),
  register: asyncHandler(async (req, res) => {
    const data = await RankingService.register(getPortalUser(req), req.body.chapterId, req.body.entries, req.body.payment);
    res.status(201).json({ message: `${data.registered} candidate(s) registered`, data });
  }),
  withdraw: asyncHandler(async (req, res) => {
    await RankingService.withdraw(getPortalUser(req), req.params.id as string);
    res.status(200).json({ message: "Candidate removed", data: null });
  }),
  resubmitPayment: asyncHandler(async (req, res) => {
    await RankingService.resubmitPayment(getPortalUser(req), req.params.id as string, req.body);
    res.status(200).json({ message: "Proof sent for checking", data: null });
  }),
};
