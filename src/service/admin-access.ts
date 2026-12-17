import AssociationSettingsDao from "@/dao/association-settings";
import { type AuditActor, logAudit } from "@/helpers/audit-logger";
import {
  ACCESS_GROUPS,
  type AccessMap,
  ADMIN_FEATURES,
  DEFAULT_ACCESS,
  featuresFor,
  normaliseAccess,
} from "@/helpers/admin-access";

/**
 * Admin page access, as set by the super admin. Read on most admin
 * requests, so it's kept in memory for a short while; saving clears it.
 */
const CACHE_MS = 30_000;
let cache: { access: AccessMap; at: number } | null = null;

const AdminAccessService = {
  async get(): Promise<AccessMap> {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.access;
    const settings = await AssociationSettingsDao.get();
    const access = normaliseAccess(settings?.adminAccess as Record<string, unknown> | null);
    cache = { access, at: Date.now() };
    return access;
  },

  async featuresFor(user: Parameters<typeof featuresFor>[0]) {
    return featuresFor(user, await AdminAccessService.get());
  },

  /** The grid for the Roles & access page. */
  async overview() {
    return { access: await AdminAccessService.get(), defaults: DEFAULT_ACCESS, features: ADMIN_FEATURES, groups: ACCESS_GROUPS };
  },

  async update(input: Record<string, string[]>, actor: AuditActor) {
    const before = await AdminAccessService.get();
    const access = normaliseAccess(input);
    await AssociationSettingsDao.setAdminAccess(access);
    cache = { access, at: Date.now() };

    const changed = ADMIN_FEATURES.filter(
      (f) => [...before[f]].sort().join() !== [...access[f]].sort().join(),
    );
    await logAudit({
      action: "updated",
      entityType: "settings",
      entityTitle: "Roles & access",
      actor,
      detail: changed.length ? `Changed: ${changed.map((f) => f.replace("admin.", "")).join(", ")}` : "No changes",
    });
    return access;
  },
};

export default AdminAccessService;
