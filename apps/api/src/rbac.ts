import type { AccountRole } from "./schema";

/**
 * Permission keys follow PRD §4.2. A role either has a permission or it does not;
 * there is no per-user grant list on top of the role.
 */
export const PERMISSIONS = [
  "billing.read",
  "billing.write",
  "users.read",
  "users.write",
  "models.read",
  "models.write",
  "coupons.create",
  "invoices.read",
  "invoices.write",
  "messages.write",
  "audit.read",
  "admins.write",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const GRANTS: Record<Permission, readonly AccountRole[]> = {
  "billing.read": ["admin", "operator", "sales"],
  "billing.write": ["admin", "operator"],
  "users.read": ["admin", "operator", "sales"],
  "users.write": ["admin", "operator"],
  "models.read": ["admin", "operator", "sales"],
  "models.write": ["admin", "operator"],
  "coupons.create": ["admin", "operator", "sales"],
  "invoices.read": ["admin", "operator", "sales"],
  "invoices.write": ["admin", "operator"],
  "messages.write": ["admin", "operator", "sales"],
  "audit.read": ["admin", "operator"],
  "admins.write": ["admin"],
};

export function permissionsFor(role: AccountRole): Permission[] {
  return PERMISSIONS.filter((permission) => GRANTS[permission].includes(role));
}

export function can(role: AccountRole, permission: Permission): boolean {
  return GRANTS[permission].includes(role);
}

export function isStaff(role: AccountRole): boolean {
  return role !== "developer";
}
