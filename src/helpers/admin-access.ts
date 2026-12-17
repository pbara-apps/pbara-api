import type { AdminRole } from "@/models/account";

/**
 * Admin page access: which admin pages each kind of account can see.
 *
 * Every admin account counts as one or more access groups: its role
 * (Admin, Editor, Finance, Viewer) plus any duty it holds (finance officer,
 * ranking officer). It can open a page when any of its groups has it. The
 * super admin sets this on Accounts › Roles & access; super admins always
 * see everything, and Accounts itself stays super-admin only.
 *
 * The keys match the portal's admin feature keys (portal/src/config/features.ts).
 * Seeing a page doesn't grant changes on it: what each role can change is
 * still decided by the role and duty checks on each endpoint.
 */
export const ADMIN_FEATURES = [
  "admin.members",
  "admin.recruitment",
  "admin.transfers",
  "admin.churches",
  "admin.executives",
  "admin.patrons",
  "admin.offices",
  "admin.ranks",
  "admin.achievements",
  "admin.ranking",
  "admin.programs",
  "admin.registrations",
  "admin.events",
  "admin.activity",
  "admin.dues",
  "admin.announcements",
  "admin.messages",
  "admin.subscribers",
  "admin.news",
  "admin.gallery",
  "admin.administrative",
  "admin.audit",
  "admin.settings",
] as const;
export type AdminFeature = (typeof ADMIN_FEATURES)[number];

export const ACCESS_GROUPS = ["admin", "editor", "finance", "viewer", "finance_officer", "ranking_officer"] as const;
export type AccessGroup = (typeof ACCESS_GROUPS)[number];

export type AccessMap = Record<AdminFeature, AccessGroup[]>;

const ROLES: AccessGroup[] = ["admin", "editor", "finance", "viewer"];

/** How it worked before access could be set: every role sees every page, except Ranking (ranking officers). */
export const DEFAULT_ACCESS: AccessMap = Object.fromEntries(
  ADMIN_FEATURES.map((feature) => [
    feature,
    feature === "admin.ranking" ? ["ranking_officer"] : feature === "admin.dues" ? [...ROLES, "finance_officer"] : [...ROLES],
  ]),
) as AccessMap;

/** Fills in pages missing from a saved map (e.g. added after it was saved) and drops unknown entries. */
export function normaliseAccess(saved?: Partial<Record<string, unknown>> | null): AccessMap {
  return Object.fromEntries(
    ADMIN_FEATURES.map((feature) => {
      const groups = saved?.[feature];
      return [
        feature,
        Array.isArray(groups)
          ? ACCESS_GROUPS.filter((g) => groups.includes(g))
          : DEFAULT_ACCESS[feature],
      ];
    }),
  ) as AccessMap;
}

type AccessHolder = { role: AdminRole | string; isFinance?: boolean; isRanking?: boolean };

/** The access groups an account belongs to. */
export function accessGroupsOf(user: AccessHolder): AccessGroup[] {
  const groups: AccessGroup[] = [];
  if ((ROLES as string[]).includes(user.role)) groups.push(user.role as AccessGroup);
  if (user.isFinance) groups.push("finance_officer");
  if (user.isRanking) groups.push("ranking_officer");
  return groups;
}

/** The admin pages an account can open. Super admins get them all. */
export function featuresFor(user: AccessHolder, access: AccessMap): AdminFeature[] {
  if (user.role === "super_admin") return [...ADMIN_FEATURES];
  const groups = accessGroupsOf(user);
  return ADMIN_FEATURES.filter((feature) => access[feature].some((g) => groups.includes(g)));
}
