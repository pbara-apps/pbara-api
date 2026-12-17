import { asyncHandler } from "@/helpers/async-handler";
import { getActor } from "@/helpers/request-actor";
import AdminAccessService from "@/service/admin-access";
import PaymentAccountService from "@/service/payment-account";

const SettingsController = {
  /** The association bank account (public: shown wherever people pay). */
  getPaymentAccount: asyncHandler(async (_req, res) => {
    const data = await PaymentAccountService.get();
    res.status(200).json({ message: "Payment account fetched", data });
  }),
  updatePaymentAccount: asyncHandler(async (req, res) => {
    const data = await PaymentAccountService.update(req.body, getActor(req));
    res.status(200).json({ message: "Payment account saved", data });
  }),
  /** Which admin pages each role and duty can see. */
  getAdminAccess: asyncHandler(async (_req, res) => {
    res.status(200).json({ message: "Roles & access fetched", data: await AdminAccessService.overview() });
  }),
  updateAdminAccess: asyncHandler(async (req, res) => {
    const access = await AdminAccessService.update(req.body.access, getActor(req));
    res.status(200).json({ message: "Roles & access saved", data: access });
  }),
};

export default SettingsController;
