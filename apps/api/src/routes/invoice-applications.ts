import { Hono } from "hono";
import type { AppDeps } from "../app";
import { ApiProblem, readJsonObject, type AppEnv } from "../http";
import { idempotentWrite } from "../idempotency";
import {
  invoiceSummary,
  listInvoiceApplications,
  parseInvoiceAmount,
  submitInvoiceApplication,
} from "../invoice-applications";

export function invoiceApplicationRoutes(deps: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { database, clock } = deps;

  routes.get("/", (c) => {
    const accountId = c.get("account").id;
    return c.json({
      summary: invoiceSummary(database.db, accountId),
      applications: listInvoiceApplications(database.db, accountId),
    });
  });

  routes.post("/", async (c) => {
    const body = await readJsonObject(c);
    const headerId = Number(body.headerId);
    if (!Number.isInteger(headerId)) {
      throw new ApiProblem(400, "invalid_invoice_header", "请选择抬头");
    }
    const amountE4 = parseInvoiceAmount(body.amount);
    return idempotentWrite(c, deps, body, (tx) => ({
      status: 201,
      body: {
        application: submitInvoiceApplication(tx, clock, {
          accountId: c.get("account").id,
          headerId,
          amountE4,
        }),
      },
    }));
  });

  return routes;
}
