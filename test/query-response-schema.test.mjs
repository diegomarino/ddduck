import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import {
  loadQueryProduct,
  queryAnchors,
  queryImpact,
  queryNeighbors,
  queryNode,
  querySpec,
} from "../scripts/lib/product-query.mjs";

const frameworkRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const remindersRoot = path.join(frameworkRoot, "examples", "reminders", "ddd");
const schema = JSON.parse(readFileSync(path.join(frameworkRoot, "schemas", "query-response.schema.json"), "utf8"));
const validate = new Ajv2020({ allErrors: true, strict: true }).compile(schema);

function assertValid(document) {
  assert.equal(validate(document), true, JSON.stringify(validate.errors, null, 2));
}

test("every non-context query document conforms to the shipped query-response schema", () => {
  const current = loadQueryProduct(remindersRoot);
  const history = loadQueryProduct(remindersRoot, { history: true });
  const documents = [
    queryNode(current, "use-case:create-reminder"),
    queryNode(current, "rel:reminder-assigned-to-member"),
    queryNode(current, "MEMBERS-INV-00"),
    queryNeighbors(current, "concept:member"),
    queryNeighbors(current, "MEMBERS-INV-00"),
    queryImpact(current, "REMINDERS-INV-01"),
    queryImpact(current, "REMINDERS-INV-01", { includeRelationships: true }),
    queryImpact(current, "MEMBERS-INV-00"),
    queryImpact(history, "MEMBERS-INV-00", { history: true }),
    queryAnchors(current, "interface:create-reminder"),
    queryAnchors(current, "domain:members"),
    queryAnchors(current, "MEMBERS-INV-00"),
    querySpec(current),
    querySpec(history, { history: true }),
  ];

  for (const document of documents) assertValid(document);
  assert.ok(
    documents.some(({ result }) => result.lifecycleRedirect),
    "covers the lifecycle redirect result",
  );
  assert.ok(
    documents.some(({ query }) => query.includeRelationships === true),
    "covers --include-relationships",
  );
});

test("the query-response schema rejects a renamed or missing documented field", () => {
  const current = loadQueryProduct(remindersRoot);
  const redirect = globalThis.structuredClone(queryNode(current, "MEMBERS-INV-00"));
  redirect.result.redirect = redirect.result.lifecycleRedirect;
  delete redirect.result.lifecycleRedirect;
  assert.equal(validate(redirect), false);

  const impact = globalThis.structuredClone(queryImpact(current, "REMINDERS-INV-01"));
  delete impact.result.impacts[0].depth;
  assert.equal(validate(impact), false);

  const neighbors = globalThis.structuredClone(queryNeighbors(current, "concept:member"));
  neighbors.result.incoming[0].edge.kind = "depends-on";
  assert.equal(validate(neighbors), false);
});
