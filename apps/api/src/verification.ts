import { createHash, randomInt } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { findAccountByEmail } from "./accounts";
import type { Clock } from "./app";
import type { Db } from "./db";
import { ApiProblem } from "./http";
import type { Mailer } from "./mailer";
import { verificationCodes } from "./schema";

export type CodePurpose = "register" | "reset";

export const CODE_COOLDOWN_SECONDS = 60;
export const CODE_TTL_MINUTES = 10;
const MAX_ATTEMPTS = 5;

const PURPOSE_LABEL: Record<CodePurpose, string> = {
  register: "注册",
  reset: "重置密码",
};

function hashCode(email: string, purpose: CodePurpose, code: string): string {
  return createHash("sha256")
    .update(`${email}:${purpose}:${code}`)
    .digest("hex");
}

function latestCode(db: Db, email: string, purpose: CodePurpose) {
  return db
    .select()
    .from(verificationCodes)
    .where(
      and(
        eq(verificationCodes.email, email),
        eq(verificationCodes.purpose, purpose),
      ),
    )
    .orderBy(desc(verificationCodes.id))
    .limit(1)
    .get();
}

/**
 * Mails a fresh six-digit code, at most once per cooldown for an address and purpose.
 * A reset for an address nobody registered sends nothing but answers the same, so the
 * endpoint cannot be used to find out who has an account.
 */
export async function sendVerificationCode(
  db: Db,
  clock: Clock,
  mailer: Mailer,
  input: { email: string; purpose: CodePurpose },
): Promise<void> {
  const { email, purpose } = input;
  const registered = findAccountByEmail(db, email) !== undefined;
  if (purpose === "register" && registered) {
    throw new ApiProblem(
      409,
      "email_already_registered",
      "这个邮箱已经注册，请直接登录",
    );
  }
  if (purpose === "reset" && !registered) return;

  const now = clock.now().getTime();
  const previous = latestCode(db, email, purpose);
  const waitMs = previous
    ? previous.createdAt.getTime() + CODE_COOLDOWN_SECONDS * 1000 - now
    : 0;
  if (waitMs > 0) {
    const seconds = Math.ceil(waitMs / 1000);
    throw new ApiProblem(
      429,
      "verification_code_cooldown",
      `发送太频繁，请 ${seconds} 秒后再试`,
      {
        "retry-after": String(seconds),
      },
    );
  }

  const code = String(randomInt(1_000_000)).padStart(6, "0");
  db.insert(verificationCodes)
    .values({
      email,
      purpose,
      codeHash: hashCode(email, purpose, code),
      createdAt: new Date(now),
      expiresAt: new Date(now + CODE_TTL_MINUTES * 60_000),
    })
    .run();
  await mailer.send({
    to: email,
    subject: "AI 模型接入平台（暂名）验证码",
    text: `您正在${PURPOSE_LABEL[purpose]}。验证码是 ${code}，${CODE_TTL_MINUTES} 分钟内有效，只能使用一次。如果不是您本人操作，请忽略这封邮件。`,
  });
}

/**
 * Uses up the latest code for an address and purpose. Anything else (wrong, expired, used,
 * or tried too often) is refused with the same answer; a wrong guess counts against the code.
 */
export function consumeVerificationCode(
  db: Db,
  clock: Clock,
  input: { email: string; purpose: CodePurpose; code: unknown },
): void {
  const invalid = new ApiProblem(
    400,
    "invalid_verification_code",
    "验证码不正确或已过期，请重新获取",
  );
  const record = latestCode(db, input.email, input.purpose);
  if (
    !record ||
    record.consumedAt ||
    record.attempts >= MAX_ATTEMPTS ||
    record.expiresAt.getTime() <= clock.now().getTime()
  ) {
    throw invalid;
  }
  const matches =
    typeof input.code === "string" &&
    record.codeHash === hashCode(input.email, input.purpose, input.code.trim());
  const unused = and(
    eq(verificationCodes.id, record.id),
    isNull(verificationCodes.consumedAt),
  );
  if (!matches) {
    db.update(verificationCodes)
      .set({ attempts: record.attempts + 1 })
      .where(unused)
      .run();
    throw invalid;
  }
  db.update(verificationCodes)
    .set({ consumedAt: clock.now() })
    .where(unused)
    .run();
}
