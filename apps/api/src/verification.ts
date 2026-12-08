import {
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { findAccountByEmail } from "./accounts";
import type { Clock } from "./app";
import { writeTransaction, type Db, type Executor } from "./db";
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

export const INVALID_CODE_MESSAGE = "验证码不正确或已过期，请重新获取";

export function invalidVerificationCode(): ApiProblem {
  return new ApiProblem(400, "invalid_verification_code", INVALID_CODE_MESSAGE);
}

function hashCode(email: string, purpose: CodePurpose, code: string): string {
  return createHash("sha256")
    .update(`${email}:${purpose}:${code}`)
    .digest("hex");
}

function latestCode(db: Executor, email: string, purpose: CodePurpose) {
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
 * Registration for an address that already has an account, and a reset for an address
 * that has none, return the same success and the same cooldown. Neither path mails a
 * usable code, so the response cannot be used to learn who has an account.
 */
export async function sendVerificationCode(
  db: Db,
  clock: Clock,
  mailer: Mailer,
  input: { email: string; purpose: CodePurpose },
): Promise<void> {
  const { email, purpose } = input;
  const registered = findAccountByEmail(db, email) !== undefined;
  const suppress =
    (purpose === "register" && registered) ||
    (purpose === "reset" && !registered);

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

  if (suppress) {
    db.insert(verificationCodes)
      .values({
        email,
        purpose,
        codeHash: hashCode(
          email,
          purpose,
          randomBytes(32).toString("base64url"),
        ),
        createdAt: new Date(now),
        expiresAt: new Date(now + CODE_TTL_MINUTES * 60_000),
        consumedAt: new Date(now),
      })
      .run();
    if (purpose === "register") {
      await mailer.send({
        to: email,
        subject: "FDE-AI大模型平台账号提示",
        text: "这个邮箱已经注册。如果是您本人，请直接登录。如果不是您本人操作，请忽略这封邮件。",
      });
    }
    return;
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
    subject: "FDE-AI大模型平台验证码",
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
  const accepted = writeTransaction(db, (tx) => {
    const record = latestCode(tx, input.email, input.purpose);
    if (
      !record ||
      record.consumedAt ||
      record.attempts >= MAX_ATTEMPTS ||
      record.expiresAt.getTime() <= clock.now().getTime()
    ) {
      return false;
    }
    const matches =
      typeof input.code === "string" &&
      timingSafeEqual(
        Buffer.from(record.codeHash, "hex"),
        Buffer.from(
          hashCode(input.email, input.purpose, input.code.trim()),
          "hex",
        ),
      );
    const unused = and(
      eq(verificationCodes.id, record.id),
      isNull(verificationCodes.consumedAt),
    );
    if (!matches) {
      tx.update(verificationCodes)
        .set({ attempts: record.attempts + 1 })
        .where(unused)
        .run();
      return false;
    }
    tx.update(verificationCodes)
      .set({ consumedAt: clock.now() })
      .where(unused)
      .run();
    return true;
  });
  if (!accepted) throw invalidVerificationCode();
}
