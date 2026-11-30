import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { schemaErrorMessage } from "../scripts/check-model.mjs";
import { validationFailureError } from "../scripts/lib/product-operation.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const frameworkProductRoot = path.join(root, "docs", "ddd");
const checker = path.join(root, "scripts", "check-model.mjs");

test("canonical product validates", () => {
  const result = runChecker(frameworkProductRoot);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "");
});

test("schema error messages name unknown fields and keep the ajv phrase", () => {
  assert.equal(
    schemaErrorMessage({
      keyword: "additionalProperties",
      message: "must NOT have additional properties",
      params: { additionalProperty: "guarantees" },
    }),
    'unknown field "guarantees" (must NOT have additional properties)',
  );
  assert.equal(
    schemaErrorMessage({ keyword: "pattern", message: 'must match pattern "^domain:"', params: {} }),
    'must match pattern "^domain:"',
  );
});

test("canonical product check reports details with verbose output", () => {
  const result = runChecker(frameworkProductRoot, ["--verbose"]);

  assert.equal(result.status, 0, result.stderr);
  // The summary counts what was loaded: product.yaml plus every model/<kind>/*.yaml file, and
  // every ADR file. Counting them here keeps self-model additions from failing this test.
  const modelDirectory = path.join(frameworkProductRoot, "model");
  const nodeFiles =
    1 +
    readdirSync(modelDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .reduce(
        (count, kind) =>
          count + readdirSync(path.join(modelDirectory, kind)).filter((file) => file.endsWith(".yaml")).length,
        0,
      );
  const decisionFiles = readdirSync(path.join(frameworkProductRoot, "decisions")).filter((file) =>
    /^ADR-[0-9]{3}-.*\.md$/.test(file),
  ).length;
  assert.match(
    result.stdout,
    new RegExp(`^nodes=${nodeFiles} decisions=${decisionFiles} refs=[0-9]+ policies=3 ok\\n$`),
  );
});

test("documentation reference validation can include repository-level Markdown", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "ddduck-docs-root-"));
  mkdirSync(path.join(repo, "docs"), { recursive: true });
  cpSync(frameworkProductRoot, path.join(repo, "docs", "ddd"), { recursive: true });
  writeFileSync(path.join(repo, "README.md"), "Missing reference: domain:not-real\n");

  const result = spawnSync(
    process.execPath,
    [
      checker,
      "--root",
      path.join(repo, "docs", "ddd"),
      "--docs-root",
      path.join(repo, "docs", "ddd"),
      "--docs-root",
      repo,
    ],
    { cwd: root, encoding: "utf8" },
  );

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /README\.md: missing documentation reference domain:not-real/);
});

test("documentation reference scan skips dot-directories and default artifact dirs", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "ddduck-scan-ignore-"));
  mkdirSync(path.join(repo, "docs"), { recursive: true });
  cpSync(frameworkProductRoot, path.join(repo, "docs", "ddd"), { recursive: true });
  mkdirSync(path.join(repo, ".remember"), { recursive: true });
  writeFileSync(path.join(repo, ".remember", "now.md"), "Buffer mentions domain:not-real\n");
  mkdirSync(path.join(repo, "dist"), { recursive: true });
  writeFileSync(path.join(repo, "dist", "notes.md"), "Output mentions domain:not-real\n");

  const result = spawnSync(
    process.execPath,
    [
      checker,
      "--root",
      path.join(repo, "docs", "ddd"),
      "--docs-root",
      path.join(repo, "docs", "ddd"),
      "--docs-root",
      repo,
    ],
    { cwd: root, encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
});

test("documentation reference scan honors a product ignore list that overrides defaults", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "ddduck-scan-ignore-override-"));
  mkdirSync(path.join(repo, ".git"), { recursive: true });
  cpSync(frameworkProductRoot, path.join(repo, "docs", "ddd"), { recursive: true });
  mkdirSync(path.join(repo, ".ddduck"), { recursive: true });
  writeFileSync(
    path.join(repo, ".ddduck", "config.json"),
    `${JSON.stringify({ schemaVersion: "1", productRoot: "docs/ddd", ignore: ["vendored-docs"] }, null, 2)}\n`,
  );
  mkdirSync(path.join(repo, "vendored-docs"), { recursive: true });
  writeFileSync(path.join(repo, "vendored-docs", "a.md"), "mentions domain:not-real\n");
  mkdirSync(path.join(repo, "dist"), { recursive: true });
  writeFileSync(path.join(repo, "dist", "b.md"), "mentions domain:not-real\n");

  const result = spawnSync(process.execPath, [checker, "--root", path.join(repo, "docs", "ddd"), "--docs-root", repo], {
    cwd: root,
    encoding: "utf8",
  });

  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stderr, /vendored-docs/);
  assert.match(result.stderr, /dist\/b\.md: missing documentation reference domain:not-real/);
});

test("--docs-exclude skips a subtree of a documentation root", () => {
  const repo = mkdtempSync(path.join(tmpdir(), "ddduck-docs-exclude-"));
  mkdirSync(path.join(repo, "docs"), { recursive: true });
  cpSync(frameworkProductRoot, path.join(repo, "docs", "ddd"), { recursive: true });
  mkdirSync(path.join(repo, "examples", "demo"), { recursive: true });
  writeFileSync(path.join(repo, "examples", "demo", "README.md"), "Cites `domain:not-real`.\n");
  writeFileSync(path.join(repo, "README.md"), "Cites `domain:also-not-real`.\n");
  const args = ["--docs-root", path.join(repo, "docs", "ddd"), "--docs-root", repo];

  const unscoped = runChecker(path.join(repo, "docs", "ddd"), args);
  assert.match(unscoped.stderr, /examples\/demo\/README\.md: missing documentation reference domain:not-real/);

  const excluded = runChecker(path.join(repo, "docs", "ddd"), [...args, "--docs-exclude", path.join(repo, "examples")]);
  assert.notEqual(excluded.status, 0);
  assert.doesNotMatch(excluded.stderr, /examples\/demo/);
  assert.match(excluded.stderr, /README\.md: missing documentation reference domain:also-not-real/);
});

function runChecker(checkRoot, extraArgs = []) {
  return spawnSync(process.execPath, [checker, "--root", checkRoot, ...extraArgs], {
    cwd: root,
    encoding: "utf8",
  });
}

test("schema const errors name the supported and the found value", () => {
  assert.equal(
    schemaErrorMessage({
      keyword: "const",
      message: "must be equal to constant",
      params: { allowedValue: "1" },
      data: "2",
    }),
    'must be equal to constant "1" (found "2")',
  );
  assert.equal(
    schemaErrorMessage({ keyword: "const", message: "must be equal to constant", params: { allowedValue: "1" } }),
    'must be equal to constant "1"',
  );
});

test("a schemaVersion mismatch names the supported value and the upgrade path", () => {
  const mismatch =
    'product.yaml: schema validation failed at /schemaVersion: must be equal to constant "1" (found "2")';
  assert.match(
    validationFailureError("ddd", [mismatch]).nextAction,
    /^Set schemaVersion to "1" \(a quoted string\) in product\.yaml; .*upgrade ddduck \(installed: [^)]+\) and retry\.$/,
  );
});

test("unknown-field next action yields to retention blockers it cannot unblock", () => {
  const unknown =
    'model/relationships/a-b.yaml: schema validation failed at /: unknown field "sla" (must NOT have additional properties)';
  assert.match(validationFailureError("ddd", [unknown]).nextAction, /unknown field "sla".*upgrade ddduck/);
  for (const blocker of [
    "model/guarantees/a-inv-01.yaml: illegal guarantee status transition retired -> active",
    "model/guarantees/a-inv-01.yaml: closed guarantee must keep lifecycleDecision ADR-001 from base",
    "model/guarantees/a-inv-01.yaml: closed guarantee must keep successors A-INV-02 from base",
  ]) {
    const { nextAction } = validationFailureError("ddd", [unknown, blocker]);
    assert.doesNotMatch(nextAction, /unknown field/, blocker);
    assert.match(nextAction, /Fix the listed source files/, blocker);
  }
});
