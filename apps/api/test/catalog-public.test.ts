import { expect, test } from "vitest";
import { json, practiceCatalog, startTestApp } from "./helpers";

test("the model ids on the public catalog are the ones the running app loaded", async () => {
  const app = startTestApp();
  const response = await app.request("/api/catalog");
  expect(response.status).toBe(200);
  const body = await json(response);
  expect(body.models.map((model: { id: string }) => model.id)).toEqual(
    practiceCatalog().models.map((model) => model.id),
  );
  expect(JSON.stringify(body)).not.toMatch(/apiKey|baseUrl|upstream|sk-/i);
});
