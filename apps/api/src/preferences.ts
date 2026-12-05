import { eq } from "drizzle-orm";
import type { Executor } from "./db";
import { notificationPreferences } from "./schema";

/** Missing row means the default: 站内消息 is on. */
export function inAppNotificationsEnabled(
  db: Executor,
  accountId: number,
): boolean {
  const row = db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.accountId, accountId))
    .get();
  return row ? row.inApp === 1 : true;
}

export function setInAppNotifications(
  db: Executor,
  accountId: number,
  enabled: boolean,
): boolean {
  db.insert(notificationPreferences)
    .values({ accountId, inApp: enabled ? 1 : 0 })
    .onConflictDoUpdate({
      target: notificationPreferences.accountId,
      set: { inApp: enabled ? 1 : 0 },
    })
    .run();
  return enabled;
}
