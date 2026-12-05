import type { CatalogModel } from "@ama/catalog";
import { toMoney } from "@ama/money";
import { Hono } from "hono";
import type { AppDeps } from "../app";
import type { AppEnv } from "../http";
import { createStatusReader } from "../status";

function toModelView(model: CatalogModel, callable: boolean) {
  // `upstream` is operator configuration and stays out of what developers see.
  const { upstream: _upstream, listPrice, ...shown } = model;
  return {
    ...shown,
    callable,
    listPrice: {
      unit: "per_million_tokens",
      input: toMoney(listPrice.inputPerMillionE4),
      output: toMoney(listPrice.outputPerMillionE4),
    },
  };
}

/** 模型目录 and 运行状态. */
export function modelRoutes(deps: Required<AppDeps>) {
  const routes = new Hono<AppEnv>();
  const readStatus = createStatusReader(deps);

  routes.get("/models", async (c) => {
    const status = await readStatus();
    const callable = new Set(
      status.models.filter((model) => model.callable).map((model) => model.id),
    );
    return c.json({
      models: deps.catalog.models.map((model) =>
        toModelView(model, callable.has(model.id)),
      ),
    });
  });

  routes.get("/status", async (c) => c.json(await readStatus()));

  return routes;
}
