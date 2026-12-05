import { randomInt } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { parseYuan, subtractAmounts, toMoney, type AmountE4 } from "@ama/money";
import type { Clock } from "./app";
import type { Executor } from "./db";
import { ApiProblem } from "./http";
import { invoiceApplications, invoiceHeaders, ledgerEntries } from "./schema";

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export interface InvoiceSummary {
  consumed: ReturnType<typeof toMoney>;
  requested: ReturnType<typeof toMoney>;
  available: ReturnType<typeof toMoney>;
}

export interface InvoiceApplicationView {
  applicationNo: string;
  amount: ReturnType<typeof toMoney>;
  status: "submitted";
  statusLabel: "已提交";
  header: {
    kind: "company" | "personal";
    kindLabel: string;
    title: string;
    taxId: string | null;
    addressPhone: string | null;
    bankAccount: string | null;
    email: string;
  };
  submittedAt: string;
}

function sumE4(rows: { amountE4: number }[]): number {
  return rows.reduce((sum, row) => sum + row.amountE4, 0);
}

/** 累计已消费 is the sum of settle entries. Unspent balance cannot be invoiced. */
export function invoiceSummary(
  db: Executor,
  accountId: number,
): InvoiceSummary {
  const consumedE4 = sumE4(
    db
      .select({ amountE4: ledgerEntries.amountE4 })
      .from(ledgerEntries)
      .where(
        and(
          eq(ledgerEntries.accountId, accountId),
          eq(ledgerEntries.action, "settle"),
        ),
      )
      .all(),
  );
  const requestedE4 = sumE4(
    db
      .select({ amountE4: invoiceApplications.amountE4 })
      .from(invoiceApplications)
      .where(eq(invoiceApplications.accountId, accountId))
      .all(),
  );
  return {
    consumed: toMoney(consumedE4),
    requested: toMoney(requestedE4),
    available: toMoney(subtractAmounts(consumedE4, requestedE4)),
  };
}

function view(
  row: typeof invoiceApplications.$inferSelect,
): InvoiceApplicationView {
  return {
    applicationNo: row.applicationNo,
    amount: toMoney(row.amountE4),
    status: "submitted",
    statusLabel: "已提交",
    header: {
      kind: row.headerKind,
      kindLabel: row.headerKind === "company" ? "企业" : "个人",
      title: row.headerTitle,
      taxId: row.headerTaxId,
      addressPhone: row.headerAddressPhone,
      bankAccount: row.headerBankAccount,
      email: row.headerEmail,
    },
    submittedAt: row.submittedAt.toISOString(),
  };
}

export function listInvoiceApplications(
  db: Executor,
  accountId: number,
): InvoiceApplicationView[] {
  return db
    .select()
    .from(invoiceApplications)
    .where(eq(invoiceApplications.accountId, accountId))
    .orderBy(desc(invoiceApplications.id))
    .all()
    .map(view);
}

function applicationNo(clock: Clock): string {
  const day = clock.now().toISOString().slice(0, 10).replaceAll("-", "");
  let suffix = "";
  for (let index = 0; index < 8; index += 1)
    suffix += ALPHABET[randomInt(ALPHABET.length)];
  return `INV${day}${suffix}`;
}

export function parseInvoiceAmount(input: unknown): AmountE4 {
  if (typeof input !== "string") {
    throw new ApiProblem(400, "invalid_invoice_amount", "请填写开票金额");
  }
  try {
    const amount = parseYuan(input);
    if (amount <= 0) throw new Error("not positive");
    return amount;
  } catch {
    throw new ApiProblem(
      400,
      "invalid_invoice_amount",
      "开票金额须大于 0，最多两位小数",
    );
  }
}

/**
 * Records one application. The header is copied onto the row. The amount is refused when it
 * would make 已申请 exceed 累计已消费. Identity verification is not consulted.
 */
export function submitInvoiceApplication(
  db: Executor,
  clock: Clock,
  input: { accountId: number; headerId: number; amountE4: AmountE4 },
): InvoiceApplicationView {
  const header = db
    .select()
    .from(invoiceHeaders)
    .where(
      and(
        eq(invoiceHeaders.id, input.headerId),
        eq(invoiceHeaders.accountId, input.accountId),
      ),
    )
    .get();
  if (!header)
    throw new ApiProblem(404, "invoice_header_not_found", "抬头不存在");
  const available = invoiceSummary(db, input.accountId).available.amountE4;
  if (input.amountE4 > available) {
    throw new ApiProblem(
      400,
      "invoice_amount_exceeds_available",
      "开票金额不能超过可开票金额",
    );
  }
  const row = db
    .insert(invoiceApplications)
    .values({
      accountId: input.accountId,
      applicationNo: applicationNo(clock),
      amountE4: input.amountE4,
      status: "submitted",
      headerKind: header.kind,
      headerTitle: header.title,
      headerTaxId: header.taxId,
      headerAddressPhone: header.addressPhone,
      headerBankAccount: header.bankAccount,
      headerEmail: header.email,
      submittedAt: clock.now(),
    })
    .returning()
    .get();
  return view(row);
}
