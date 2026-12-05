import { Hono } from "hono";
import type { AppDeps } from "../app";
import { ApiProblem, readJsonObject, type AppEnv } from "../http";
import { idempotentWrite } from "../idempotency";
import {
  createInvoiceHeader,
  deleteInvoiceHeader,
  listInvoiceHeaders,
  readInvoiceHeaderDraft,
  updateInvoiceHeader,
} from "../invoice-headers";

export function invoiceHeaderRoutes(deps: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const { database, clock } = deps;

  routes.get("/", (c) =>
    c.json({ headers: listInvoiceHeaders(database.db, c.get("account").id) }),
  );

  routes.post("/", async (c) => {
    const body = await readJsonObject(c);
    return idempotentWrite(c, deps, body, (tx) => ({
      status: 201,
      body: {
        header: createInvoiceHeader(tx, clock, {
          accountId: c.get("account").id,
          draft: readInvoiceHeaderDraft(body),
        }),
      },
    }));
  });

  routes.patch("/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id))
      throw new ApiProblem(404, "invoice_header_not_found", "抬头不存在");
    const body = await readJsonObject(c);
    return c.json({
      header: updateInvoiceHeader(database.db, {
        accountId: c.get("account").id,
        id,
        draft: readInvoiceHeaderDraft(body),
      }),
    });
  });

  routes.delete("/:id", (c) => {
    const id = Number(c.req.param("id"));
    if (!Number.isInteger(id))
      throw new ApiProblem(404, "invoice_header_not_found", "抬头不存在");
    deleteInvoiceHeader(database.db, { accountId: c.get("account").id, id });
    return c.body(null, 204);
  });

  return routes;
}
