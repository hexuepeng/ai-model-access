import { and, desc, eq } from "drizzle-orm";
import { parseEmail } from "./accounts";
import type { Clock } from "./app";
import type { Executor } from "./db";
import { ApiProblem } from "./http";
import { invoiceHeaders } from "./schema";

export type InvoiceKind = "company" | "personal";

export interface InvoiceHeaderDraft {
  kind: InvoiceKind;
  title: string;
  taxId: string | null;
  addressPhone: string | null;
  bankAccount: string | null;
  email: string;
  isDefault: boolean;
}

export interface InvoiceHeaderView {
  id: number;
  kind: InvoiceKind;
  kindLabel: string;
  title: string;
  taxId: string | null;
  addressPhone: string | null;
  bankAccount: string | null;
  email: string;
  isDefault: boolean;
}

const LABELS: Record<InvoiceKind, string> = {
  company: "企业",
  personal: "个人",
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function optional(value: unknown): string | null {
  const trimmed = text(value);
  return trimmed ? trimmed : null;
}

export function readInvoiceHeaderDraft(
  body: Record<string, unknown>,
): InvoiceHeaderDraft {
  const kind =
    body.kind === "company" || body.kind === "personal" ? body.kind : undefined;
  if (!kind)
    throw new ApiProblem(400, "invalid_invoice_header", "请选择企业或个人");
  const title = text(body.title);
  if (!title) {
    throw new ApiProblem(
      400,
      "invalid_invoice_header",
      kind === "company" ? "请填写发票抬头" : "请填写个人姓名",
    );
  }
  const taxId = optional(body.taxId);
  if (kind === "company" && !taxId) {
    throw new ApiProblem(400, "invalid_invoice_header", "请填写税号");
  }
  const email = parseEmail(body.email);
  if (!email)
    throw new ApiProblem(400, "invalid_email", "请填写有效的邮箱地址");
  return {
    kind,
    title,
    taxId: kind === "company" ? taxId : null,
    addressPhone: kind === "company" ? optional(body.addressPhone) : null,
    bankAccount: kind === "company" ? optional(body.bankAccount) : null,
    email,
    isDefault: body.isDefault !== false,
  };
}

function view(row: typeof invoiceHeaders.$inferSelect): InvoiceHeaderView {
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: LABELS[row.kind],
    title: row.title,
    taxId: row.taxId,
    addressPhone: row.addressPhone,
    bankAccount: row.bankAccount,
    email: row.email,
    isDefault: row.isDefault === 1,
  };
}

export function listInvoiceHeaders(
  db: Executor,
  accountId: number,
): InvoiceHeaderView[] {
  return db
    .select()
    .from(invoiceHeaders)
    .where(eq(invoiceHeaders.accountId, accountId))
    .orderBy(desc(invoiceHeaders.isDefault), desc(invoiceHeaders.id))
    .all()
    .map(view);
}

function clearDefault(db: Executor, accountId: number): void {
  db.update(invoiceHeaders)
    .set({ isDefault: 0 })
    .where(eq(invoiceHeaders.accountId, accountId))
    .run();
}

export function createInvoiceHeader(
  db: Executor,
  clock: Clock,
  input: { accountId: number; draft: InvoiceHeaderDraft },
): InvoiceHeaderView {
  if (input.draft.isDefault) clearDefault(db, input.accountId);
  const row = db
    .insert(invoiceHeaders)
    .values({
      accountId: input.accountId,
      kind: input.draft.kind,
      title: input.draft.title,
      taxId: input.draft.taxId,
      addressPhone: input.draft.addressPhone,
      bankAccount: input.draft.bankAccount,
      email: input.draft.email,
      isDefault: input.draft.isDefault ? 1 : 0,
      createdAt: clock.now(),
    })
    .returning()
    .get();
  return view(row);
}

function owned(db: Executor, accountId: number, id: number) {
  const row = db
    .select()
    .from(invoiceHeaders)
    .where(
      and(eq(invoiceHeaders.id, id), eq(invoiceHeaders.accountId, accountId)),
    )
    .get();
  if (!row) throw new ApiProblem(404, "invoice_header_not_found", "抬头不存在");
  return row;
}

export function updateInvoiceHeader(
  db: Executor,
  input: { accountId: number; id: number; draft: InvoiceHeaderDraft },
): InvoiceHeaderView {
  owned(db, input.accountId, input.id);
  if (input.draft.isDefault) clearDefault(db, input.accountId);
  const row = db
    .update(invoiceHeaders)
    .set({
      kind: input.draft.kind,
      title: input.draft.title,
      taxId: input.draft.taxId,
      addressPhone: input.draft.addressPhone,
      bankAccount: input.draft.bankAccount,
      email: input.draft.email,
      isDefault: input.draft.isDefault ? 1 : 0,
    })
    .where(eq(invoiceHeaders.id, input.id))
    .returning()
    .get();
  return view(row);
}

export function deleteInvoiceHeader(
  db: Executor,
  input: { accountId: number; id: number },
): void {
  owned(db, input.accountId, input.id);
  db.delete(invoiceHeaders).where(eq(invoiceHeaders.id, input.id)).run();
}
