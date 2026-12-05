import { desc, eq } from "drizzle-orm";
import { createTransport } from "nodemailer";
import type { Clock } from "./app";
import type { Db } from "./db";
import { outboxEmails } from "./schema";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/** Outgoing email: a system boundary. Tests replace it; operators choose the real one. */
export interface Mailer {
  send(message: MailMessage): void | Promise<void>;
}

/**
 * The practice default: nothing leaves the machine. Messages are kept in a local outbox
 * that an operator reads with `pnpm ops outbox`.
 */
export function createOutboxMailer(db: Db, clock: Clock): Mailer {
  return {
    send(message) {
      db.insert(outboxEmails)
        .values({
          recipient: message.to,
          subject: message.subject,
          body: message.text,
          createdAt: clock.now(),
        })
        .run();
    },
  };
}

/** Messages in the local outbox for one address, newest first. */
export function readOutbox(
  db: Db,
  email: string,
): (MailMessage & { sentAt: Date })[] {
  return db
    .select()
    .from(outboxEmails)
    .where(eq(outboxEmails.recipient, email.trim().toLowerCase()))
    .orderBy(desc(outboxEmails.id))
    .all()
    .map((row) => ({
      to: row.recipient,
      subject: row.subject,
      text: row.body,
      sentAt: row.createdAt,
    }));
}

/** Real delivery through the SMTP server an operator configured (`SMTP_URL`, `MAIL_FROM`). */
export function createSmtpMailer(config: {
  url: string;
  from: string;
}): Mailer {
  const transport = createTransport(config.url);
  return {
    async send(message) {
      await transport.sendMail({ from: config.from, ...message });
    },
  };
}
