// Regression tests for CLI diagnostics and authoring affordances from the
// 2026-11-30 audit backlog (F7, F8, F9, F17, F20, F21, F24, F36, F37, F40,
// F41, F52, F53): every failure names a file that exists and a Next: line the
// user can actually follow.

import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import test from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "scripts", "ddduck.mjs");

function fixture(context) {
  const directory = mkdtempSync(path.join(tmpdir(), "ddduck-diagnostics-"));
  cpSync(path.join(root, "examples/reminders/ddd"), path.join(directory, "ddd"), { recursive: true });
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  return { directory, product: path.join(directory, "ddd") };
}

function ddduck(args, cwd = root) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
}

function nextLine(stderr) {
  return stderr.match(/Next: (.*)$/m)?.[1] ?? "";
}

test("generate on invalid YAML names the real source file and the source-fix Next line (F7)", (context) => {
  const { product } = fixture(context);
  const broken = path.join(product, "model/concepts/broken.yaml");
  writeFileSync(broken, "id: [broken\n");
  const result = ddduck(["generate", "--root", product]);
  assert.equal(result.status, 1, result.stderr);
  assert.doesNotMatch(result.stderr, /\.ddduck-operation-stage-/);
  assert.ok(result.stderr.includes(broken), result.stderr);
  assert.ok(existsSync(broken));
  assert.equal(nextLine(result.stderr), "Fix the listed source files, then re-run ddduck check.");
});

test("create use-case --file reports the user's file and no upgrade hint for a field typo (F7)", (context) => {
  const { directory, product } = fixture(context);
  const source = readFileSync(path.join(product, "model/use-cases/create-reminder.yaml"), "utf8");
  writeFileSync(
    path.join(directory, "uc.yaml"),
    `${source.replace("use-case:create-reminder", "use-case:snooze")}colour: red\n`,
  );
  const result = ddduck(["create", "use-case", "--file", "uc.yaml", "--root", product], directory);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /^uc\.yaml: schema validation failed at \/: unknown field "colour"/m);
  assert.doesNotMatch(result.stderr, /model\/use-cases\/snooze\.yaml/);
  assert.doesNotMatch(result.stderr, /upgrade ddduck/);
});

test("environment failures get their own Next line instead of the --help fallback (F8)", (context) => {
  const { directory, product } = fixture(context);
  const diff = ddduck(["diff", "--base", path.join(directory, "missing"), "--root", product]);
  assert.equal(diff.status, 1);
  assert.match(diff.stderr, /--base .*missing does not exist/);
  assert.doesNotMatch(diff.stderr, /check --root .*missing/);
  assert.doesNotMatch(nextLine(diff.stderr), /--help/);

  const file = ddduck(["create", "use-case", "--file", "missing.yaml", "--root", product], directory);
  assert.equal(file.status, 1);
  assert.match(file.stderr, /--file missing\.yaml does not exist/);
  assert.doesNotMatch(file.stderr, /ENOENT/);
  assert.doesNotMatch(nextLine(file.stderr), /--help/);
});

test("a node-load failure is reported alone and a duplicate ID names both files (F9)", (context) => {
  const { product } = fixture(context);
  const copy = path.join(product, "model/concepts/member2.yaml");
  writeFileSync(copy, readFileSync(path.join(product, "model/concepts/member.yaml")));
  const result = ddduck(["check", "--root", product]);
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(path.join(product, "model/concepts/member.yaml")), result.stderr);
  assert.ok(result.stderr.includes(copy), result.stderr);
  assert.doesNotMatch(result.stderr, /product\.yaml|generated\//);
});

test("create guarantee is safe to retry (F17)", (context) => {
  const { product } = fixture(context);
  const create = (...extra) =>
    ddduck([
      "create",
      "guarantee",
      "--origin",
      "MEMBERS",
      "--classification",
      "invariant",
      "--owner",
      "domain:members",
      "--statement",
      "A member has one email address.",
      "--root",
      product,
      ...extra,
    ]);
  assert.equal(create().status, 0);
  const retry = create();
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /Active guarantee MEMBERS-INV-02 already has this owner/);
  assert.equal(existsSync(path.join(product, "model/guarantees/members-inv-03.yaml")), false);
  assert.equal(create("--allow-duplicate").status, 0);
  assert.ok(existsSync(path.join(product, "model/guarantees/members-inv-03.yaml")));

  assert.equal(create("--id", "MEMBERS-INV-07", "--allow-duplicate").status, 0);
  const taken = create("--id", "MEMBERS-INV-07", "--allow-duplicate");
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, /Guarantee MEMBERS-INV-07 already exists/);
  const mismatched = create("--id", "OTHER-AC-01");
  assert.equal(mismatched.status, 1);
  assert.match(mismatched.stderr, /--id must be MEMBERS-INV-<NN>/);
});

test("create dispatches on kind and adds relationships and interfaces from files (F20)", (context) => {
  const { directory, product } = fixture(context);
  const bare = ddduck(["create"]);
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /supported kinds: domain, concept, use-case, relationship, interface, guarantee/);
  const unknown = ddduck(["create", "widget"]);
  assert.match(unknown.stderr, /Unknown create kind "widget"; supported kinds:/);
  const flags = ddduck(["create", "relationship", "--id", "rel:x", "--root", product]);
  assert.equal(flags.status, 1);
  assert.match(flags.stderr, /create relationship reads one complete Relationship YAML file/);
  const help = ddduck(["create", "interface", "--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage: ddduck create interface --file <yaml-file>/);

  writeFileSync(
    path.join(directory, "rel.yaml"),
    [
      'schemaVersion: "1"',
      "kind: Relationship",
      "id: rel:member-receives-reminder",
      "model: model:members-reminders",
      "from: concept:member",
      "to: concept:reminder",
      "relationshipType: receives",
      "mode: ordinary-flow",
      "ownedBy: domain:members",
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(directory, "if.yaml"),
    [
      'schemaVersion: "1"',
      "kind: DomainInterface",
      "id: interface:list-members",
      "model: model:members-reminders",
      "ownerDomain: domain:members",
      "name: List members",
      "operationKind: query",
      "",
    ].join("\n"),
  );
  const relationship = ddduck(["create", "relationship", "--file", "rel.yaml", "--root", product, "--json"], directory);
  assert.equal(relationship.status, 0, relationship.stderr);
  assert.deepEqual(JSON.parse(relationship.stdout).canonicalPaths, [
    "model/relationships/member-receives-reminder.yaml",
    "product.yaml",
  ]);
  const domainInterface = ddduck(["create", "interface", "--file", "if.yaml", "--root", product], directory);
  assert.equal(domainInterface.status, 0, domainInterface.stderr);
  assert.match(readFileSync(path.join(product, "product.yaml"), "utf8"), /rel:member-receives-reminder/);
  assert.match(readFileSync(path.join(product, "model/domains/members.yaml"), "utf8"), /interface:list-members/);
  assert.equal(ddduck(["check", "--root", product]).status, 0);
});

test("check accepts --docs-exclude and names both scoping tools for reference errors (F21)", (context) => {
  const { directory, product } = fixture(context);
  cpSync(product, path.join(directory, "nested", "ddd"), { recursive: true });
  writeFileSync(path.join(directory, "nested", "notes.md"), "See concept:not-in-this-model.\n");
  const unscoped = ddduck(["check", "--root", product, "--docs-root", directory]);
  assert.equal(unscoped.status, 1);
  assert.match(nextLine(unscoped.stderr), /--docs-exclude <dir>/);
  assert.match(nextLine(unscoped.stderr), /repository config ignore list/);
  const scoped = ddduck([
    "check",
    "--root",
    product,
    "--docs-root",
    directory,
    "--docs-exclude",
    path.join(directory, "nested"),
  ]);
  assert.equal(scoped.status, 0, scoped.stderr);
});

test("Domain mistakes get the same guidance on every command (F24)", (context) => {
  const { product } = fixture(context);
  const concept = ddduck(
    ["create", "concept", "--id", "concept:book", "--owner", "catalog", "--name", "Book", "--purpose", "P."].concat([
      "--root",
      product,
    ]),
  );
  assert.equal(concept.status, 1);
  assert.match(concept.stderr, /domain IDs use the domain: prefix; known domains: domain:members, domain:reminders/);
  const domain = ddduck(["create", "domain", "--id", "catalog", "--name", "C", "--purpose", "P.", "--root", product]);
  assert.equal(domain.status, 1);
  assert.match(domain.stderr, /expected domain:<lowercase-slug> \(for example domain:catalog\)/);
});

test("a leading --help or -h asks for the following command's help (F36)", () => {
  for (const flag of ["--help", "-h"]) {
    const result = ddduck([flag, "init"]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, ddduck(["init", "--help"]).stdout);
  }
  assert.equal(ddduck(["--help", "create", "domain"]).stdout, ddduck(["create", "domain", "--help"]).stdout);
  assert.equal(ddduck(["--help", "--help"]).status, 0);
  assert.match(ddduck(["--help", "nope"]).stderr, /Unknown command nope/);
});

test("standalone scripts refuse a --root without a value (F37)", () => {
  for (const script of [
    "check-model",
    "generate-docs",
    "generate-graph",
    "generate-graph-svg",
    "check-generated-docs",
    "check-generated-graph",
    "check-generated-graph-svg",
  ]) {
    const result = spawnSync(process.execPath, [path.join(root, "scripts", `${script}.mjs`), "--root"], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(result.status, 1, script);
    assert.match(result.stderr, /^Error: Missing value for --root\./, script);
  }
});

test("a missing decision points at the shipped decision-record template (F40)", (context) => {
  const { product } = fixture(context);
  const result = ddduck(["retire", "guarantee", "MEMBERS-INV-01", "--decision", "ADR-009", "--root", product]);
  assert.equal(result.status, 1);
  const template = nextLine(result.stderr).match(/template: (\S+\.md)\)/)?.[1];
  assert.ok(template && existsSync(template), result.stderr);
  assert.match(readFileSync(template, "utf8"), /^id: ADR-NNN$/m);
});

test("init help documents exit 130 for a cancelled prompt (F41)", () => {
  assert.match(ddduck(["init", "--help"]).stdout, /^ {2}130 +cancelled at a prompt/m);
});

test("a malformed --decision is quoted and the expected form stated (F52)", (context) => {
  const { product } = fixture(context);
  const result = ddduck(["retire", "guarantee", "MEMBERS-INV-01", "--decision", "ADR-1", "--root", product]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid --decision "ADR-1"; expected ADR-NNN/);
});

test("an unlisted owned node is filed under the owner Domain's file and field (F53)", (context) => {
  const { product } = fixture(context);
  const domainFile = path.join(product, "model/domains/members.yaml");
  writeFileSync(
    domainFile,
    readFileSync(domainFile, "utf8").replace("concepts:\n  - concept:member\n", "concepts: []\n"),
  );
  const result = ddduck(["check", "--root", product, "--source-only"]);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /^model\/domains\/members\.yaml: owner domain does not list node: concept:member .*add concept:member to concepts in model\/domains\/members\.yaml \(ddduck create concept maintains that list\)$/m,
  );
  assert.doesNotMatch(result.stderr, /^model\/concepts\/member\.yaml:/m);
  assert.ok(readdirSync(path.join(product, "model/concepts")).includes("member.yaml"));
});
