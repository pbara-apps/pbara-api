import { asyncHandler } from "@/helpers/async-handler";
import { getPortalUser } from "@/helpers/portal-auth-user";
import { getActor } from "@/helpers/request-actor";
import RankingService from "@/service/ranking";
import RankingInsightsService from "@/service/ranking-insights";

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
    const message =
      req.body.stage === "registration_open"
        ? "Registration is open"
        : req.body.stage === "results_entry"
          ? "Results entry started"
          : "Registration is closed";
    res.status(200).json({ message, data });
  }),
  recordResults: asyncHandler(async (req, res) => {
    const data = await RankingService.recordResults(req.params.id as string, req.body.rows, getActor(req));
    res.status(200).json({ message: `Results saved for ${data.updated} candidate(s)`, data });
  }),
  recordResult: asyncHandler(async (req, res) => {
    await RankingService.recordResult(req.params.id as string, req.body, getActor(req));
    res.status(200).json({ message: "Result saved", data: null });
  }),
  publish: asyncHandler(async (req, res) => {
    const data = await RankingService.publish(req.params.id as string, getActor(req));
    res.status(200).json({ message: "Results published", data });
  }),
  setAwardsShared: asyncHandler(async (req, res) => {
    const data = await RankingInsightsService.setAwardsShared(req.params.id as string, req.body.shared, getActor(req));
    res.status(200).json({ message: req.body.shared ? "Awards shared with chapters" : "Awards hidden from chapters", data });
  }),
  history: asyncHandler(async (_req, res) => {
    res.status(200).json({ message: "Ranking history fetched", data: await RankingInsightsService.history() });
  }),
  listRecords: asyncHandler(async (req, res) => {
    const year = req.query.year ? Number(req.query.year) : undefined;
    res.status(200).json({ message: "Past records fetched", data: await RankingInsightsService.listRecords(year) });
  }),
  uploadRecords: asyncHandler(async (req, res) => {
    const data = await RankingInsightsService.uploadRecords(req.body.rows, getActor(req));
    res.status(201).json({ message: `${data.saved} past record(s) saved`, data });
  }),
  deleteRecordsYear: asyncHandler(async (req, res) => {
    await RankingInsightsService.deleteRecordsYear(Number(req.params.year), getActor(req));
    res.status(200).json({ message: "Past records deleted", data: null });
  }),
  removeRegistration: asyncHandler(async (req, res) => {
    await RankingService.removeRegistration(req.params.id as string, getActor(req));
    res.status(200).json({ message: "Candidate removed", data: null });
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
