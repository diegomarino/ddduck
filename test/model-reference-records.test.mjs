import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const frameworkRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(frameworkRoot, "scripts", "ddduck.mjs");
const reference = readFileSync(path.join(frameworkRoot, "docs", "model-reference.md"), "utf8");

// The values a reader substitutes for each placeholder in the model reference.
const placeholders = new Map([
  ["<product-slug>", "library"],
  ["<domain-slug>", "catalog"],
  ["<from-concept-slug>", "copy"],
  ["<to-concept-slug>", "book"],
  ["<relationship-slug>", "copy-of-book"],
  ["<interface-slug>", "register-book"],
  ["<use-case-slug>", "register-book"],
  ["<ORIGIN>", "CATALOG"],
  ["<origin>", "catalog"],
  ["<serial>", "01"],
  ["<other-serial>", "02"],
  ["ADR-NNN-<slug>", "ADR-001-catalog-identity"],
  ["ADR-NNN", "ADR-001"],
]);

function fill(text) {
  let filled = text;
  for (const [placeholder, value] of placeholders) filled = filled.replaceAll(placeholder, value);
  assert.doesNotMatch(filled, /<[a-zA-Z-]+>/, `unfilled placeholder in:\n${filled}`);
  return filled;
}

// Return the filled body of the fenced YAML block whose first line is "# <label>...".
function record(label) {
  for (const match of reference.matchAll(/```yaml\n([\s\S]*?)```/g)) {
    const [firstLine, ...rest] = match[1].split("\n");
    if (firstLine.startsWith(`# ${label}`)) return fill(rest.join("\n"));
  }
  assert.fail(`docs/model-reference.md has no YAML block labelled ${label}`);
}

test("every complete record in the model reference passes check once its placeholders are filled", (context) => {
  const repository = mkdtempSync(path.join(tmpdir(), "ddduck-model-reference-"));
  context.after(() => rmSync(repository, { recursive: true, force: true }));
  const root = path.join(repository, "ddd");
  const ddd = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args, "--root", root], { cwd: repository, encoding: "utf8" });
    assert.equal(result.status, 0, `ddduck ${args.join(" ")}\n${result.stderr}`);
    return result;
  };
  const createGuarantee = (statement) =>
    ddd(
      "create",
      "guarantee",
      "--origin",
      "catalog",
      "--classification",
      "invariant",
      "--owner",
      "domain:catalog",
      "--statement",
      statement,
    );
  mkdirSync(path.join(repository, ".git"));
  spawnSync(process.execPath, [cli, "init", "ddd", "--id", "model:library", "--yes"], { cwd: repository });
  ddd("create", "domain", "--id", "domain:catalog", "--name", "Catalog", "--purpose", "Organize the catalog.");
  ddd(
    "create",
    "concept",
    "--id",
    "concept:book",
    "--owner",
    "domain:catalog",
    "--name",
    "Book",
    "--purpose",
    "A book.",
  );
  ddd(
    "create",
    "concept",
    "--id",
    "concept:copy",
    "--owner",
    "domain:catalog",
    "--name",
    "Copy",
    "--purpose",
    "A copy.",
  );

  createGuarantee("State the rule the product enforces.");
  const activePath = path.join(root, "model/guarantees/catalog-inv-01.yaml");
  assert.equal(readFileSync(activePath, "utf8"), record("model/guarantees/<origin>-inv-<serial>.yaml"));

  writeFileSync(
    path.join(root, "model/relationships/copy-of-book.yaml"),
    record("model/relationships/<relationship-slug>.yaml"),
  );
  appendFileSync(path.join(root, "product.yaml"), "relationships: [ rel:copy-of-book ]\n");
  mkdirSync(path.join(root, "model/interfaces"), { recursive: true });
  writeFileSync(
    path.join(root, "model/interfaces/register-book.yaml"),
    record("model/interfaces/<interface-slug>.yaml") + record("fragment: add to a UseCase"),
  );
  writeFileSync(path.join(root, "decisions/ADR-001-catalog-identity.md"), "# ADR-001 - Catalog identity\n");
  const domainPath = path.join(root, "model/domains/catalog.yaml");
  const domain = readFileSync(domainPath, "utf8");
  writeFileSync(domainPath, domain.replace("interfaces: []", "interfaces: [ interface:register-book ]"));
  ddd("generate");

  const useCaseFile = path.join(repository, "register-book.yaml");
  writeFileSync(useCaseFile, record("model/use-cases/<use-case-slug>.yaml"));
  ddd("create", "use-case", "--file", useCaseFile);

  createGuarantee("State a rule that no longer applies.");
  ddd("retire", "guarantee", "CATALOG-INV-02", "--decision", "ADR-001");
  assert.equal(
    readFileSync(path.join(root, "model/guarantees/catalog-inv-02.yaml"), "utf8"),
    record("model/guarantees/<origin>-inv-<other-serial>.yaml after retirement"),
  );
  ddd("check");
});
