import { readFileSync } from "node:fs";
import { MoneyError, parseYuan, type AmountE4 } from "@ama/money";

/**
 * 模型目录 as data. The catalog is a JSON file an operator edits; the API serves it and
 * the gateway launcher routes by it, so a new model, type or provider needs no code change.
 */
export interface CatalogModel {
  /** 调用标识 */
  id: string;
  displayName: string;
  provider: string;
  type: string;
  typeLabel: string;
  capabilities: string[];
  contextWindow: number;
  supportsStreaming: boolean;
  billingSource: string;
  /** 目录价, CNY per million tokens. */
  listPrice: { inputPerMillionE4: AmountE4; outputPerMillionE4: AmountE4 };
  /** Where the gateway finds this model's upstream. Never shown to developers. */
  upstream: { envPrefix: string; mockModel: string };
}

export interface Catalog {
  models: CatalogModel[];
}

export class CatalogError extends Error {
  constructor(message: string) {
    super(`model catalog: ${message}`);
    this.name = "CatalogError";
  }
}

type Fields = Record<string, unknown>;

function object(value: unknown, where: string, allowedKeys: string[]): Fields {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new CatalogError(`${where} must be an object`);
  }
  // Unknown keys are refused, not ignored: a price or option nothing honours must not look configured.
  const unknown = Object.keys(value).filter(
    (key) => !allowedKeys.includes(key),
  );
  if (unknown.length)
    throw new CatalogError(
      `${where} has unsupported keys: ${unknown.join(", ")}`,
    );
  const missing = allowedKeys.filter((key) => !(key in value));
  if (missing.length)
    throw new CatalogError(`${where} is missing: ${missing.join(", ")}`);
  return value as Fields;
}

function text(
  fields: Fields,
  key: string,
  where: string,
  pattern = /\S/,
): string {
  const value = fields[key];
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new CatalogError(
      `${where}.${key} must be a non-empty string${pattern.source === "\\S" ? "" : ` matching ${pattern}`}`,
    );
  }
  return value;
}

function price(fields: Fields, key: string, where: string): AmountE4 {
  try {
    const amount = parseYuan(String(fields[key]));
    if (typeof fields[key] === "string" && amount >= 0) return amount;
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error;
  }
  throw new CatalogError(
    `${where}.${key} must be a yuan amount string such as "4.00", not negative`,
  );
}

function parseModel(raw: unknown, index: number): CatalogModel {
  const where = `models[${index}]`;
  const fields = object(raw, where, [
    "id",
    "displayName",
    "provider",
    "type",
    "typeLabel",
    "capabilities",
    "contextWindow",
    "supportsStreaming",
    "billingSource",
    "listPrice",
    "upstream",
  ]);
  const { capabilities, contextWindow, supportsStreaming } = fields;
  if (
    !Array.isArray(capabilities) ||
    capabilities.some((item) => typeof item !== "string")
  ) {
    throw new CatalogError(`${where}.capabilities must be a list of strings`);
  }
  if (!Number.isInteger(contextWindow) || (contextWindow as number) <= 0) {
    throw new CatalogError(`${where}.contextWindow must be a positive integer`);
  }
  if (typeof supportsStreaming !== "boolean") {
    throw new CatalogError(`${where}.supportsStreaming must be true or false`);
  }
  if (supportsStreaming) {
    // The call path does not stream yet, so no model may be advertised as streaming.
    throw new CatalogError(
      `${where}.supportsStreaming must be false: the platform does not implement streaming yet`,
    );
  }
  const listPrice = object(fields.listPrice, `${where}.listPrice`, [
    "inputPerMillionTokens",
    "outputPerMillionTokens",
  ]);
  const upstream = object(fields.upstream, `${where}.upstream`, [
    "envPrefix",
    "mockModel",
  ]);
  return {
    id: text(fields, "id", where, /^[a-z0-9][a-z0-9._-]*$/),
    displayName: text(fields, "displayName", where),
    provider: text(fields, "provider", where),
    type: text(fields, "type", where),
    typeLabel: text(fields, "typeLabel", where),
    capabilities: capabilities as string[],
    contextWindow: contextWindow as number,
    supportsStreaming,
    billingSource: text(fields, "billingSource", where),
    listPrice: {
      inputPerMillionE4: price(
        listPrice,
        "inputPerMillionTokens",
        `${where}.listPrice`,
      ),
      outputPerMillionE4: price(
        listPrice,
        "outputPerMillionTokens",
        `${where}.listPrice`,
      ),
    },
    upstream: {
      envPrefix: text(
        upstream,
        "envPrefix",
        `${where}.upstream`,
        /^[A-Z][A-Z0-9_]*$/,
      ),
      mockModel: text(upstream, "mockModel", `${where}.upstream`),
    },
  };
}

export function parseCatalog(raw: unknown): Catalog {
  const { models } = object(raw, "catalog", ["models"]);
  if (!Array.isArray(models)) throw new CatalogError("models must be a list");
  const parsed = models.map(parseModel);
  const ids = parsed.map((model) => model.id);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate)
    throw new CatalogError(`调用标识 "${duplicate}" appears more than once`);
  return { models: parsed };
}

export function loadCatalog(path: string): Catalog {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new CatalogError(`cannot read ${path}: ${(error as Error).message}`);
  }
  return parseCatalog(raw);
}

/** The environment variables that point one model at its upstream. */
export function upstreamEnvNames(model: CatalogModel) {
  const { envPrefix } = model.upstream;
  return {
    baseUrl: `${envPrefix}_BASE_URL`,
    apiKey: `${envPrefix}_API_KEY`,
    model: `${envPrefix}_MODEL`,
  };
}
