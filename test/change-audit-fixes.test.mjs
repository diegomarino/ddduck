// Regression tests for the 2026-11-30 change-audit findings X1-X6: publish
// rollback and recovery reporting, the no-hard-link lock fallback and the
// ownerless-lock grace period, and the documentation-reference scope.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildAuthoringPlan } from "../scripts/lib/product-authoring.mjs";
import { acquirePidLock, releasePidLock, runProductOperation } from "../scripts/lib/product-operation.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "scripts/ddduck.mjs");
const lockName = ".ddduck-operation.lock";
const longAgo = new Date(Date.now() - 60_000);

function fixture(context) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "ddduck-audit-fix-")));
  cpSync(path.join(root, "examples/reminders/ddd"), directory, { recursive: true });
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function ddd(args, options = {}) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", ...options });
}

function stages(directory) {
  return readdirSync(directory).filter((entry) => entry.startsWith(".ddduck-operation-stage-"));
}

const participantPlan = (snapshot) =>
  buildAuthoringPlan(snapshot, {
    kind: "Concept",
    id: "concept:participant",
    ownerDomain: "domain:members",
    name: "Participant",
    purpose: "Identify a participant.",
  });

// Run the participant creation with a copy seam that fails on the given copy.
function failingCreate(directory, failOnCopy) {
  let copies = 0;
  try {
    runProductOperation({
      root: directory,
      transform: participantPlan,
      copyFile: (source, target) => {
        copies += 1;
        if (copies === failOnCopy) {
          throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        }
        cpSync(source, target);
      },
    });
  } catch (error) {
    return error;
  }
  assert.fail("the operation was expected to fail");
}

test("X1: a publish that fails before writing any target is rolled back", (context) => {
  const directory = fixture(context);
  const domainPath = path.join(directory, "model/domains/members.yaml");
  const before = readFileSync(domainPath, "utf8");

  const error = failingCreate(directory, 1);
  assert.match(error.message, /ENOSPC/);
  assert.match(error.nextAction, /^Nothing was published\./);
  assert.deepEqual(stages(directory), [], "no staging is kept when nothing was published");
  assert.equal(readFileSync(domainPath, "utf8"), before);

  const generated = ddd(["generate", "--root", directory, "--json"]);
  assert.equal(generated.status, 0, generated.stderr);
  const result = JSON.parse(generated.stdout);
  assert.deepEqual(result.canonicalPaths, []);
  assert.equal(result.recovered, undefined);
  assert.equal(readFileSync(domainPath, "utf8"), before, "the failed edit must not come back");
  assert.equal(existsSync(path.join(directory, "model/concepts/participant.yaml")), false);
});

test("X1/X4: a partly published failure names the kept stage and the next mutation reports what it finished", (context) => {
  const directory = fixture(context);
  const error = failingCreate(directory, 2);
  const [stage] = stages(directory);
  assert.ok(stage, "the validated staging is kept");
  assert.match(error.nextAction, /^Files may be partly published; the validated copy is kept in /);
  assert.ok(error.nextAction.includes(path.join(directory, stage)));
  assert.match(error.nextAction, /ddduck generate --root .+ to finish publishing\.$/);

  const generated = ddd(["generate", "--root", directory, "--json"]);
  assert.equal(generated.status, 0, generated.stderr);
  const result = JSON.parse(generated.stdout);
  assert.deepEqual(result.recovered, [
    {
      stage: path.join(directory, stage),
      canonicalPaths: ["model/domains/members.yaml", "model/concepts/participant.yaml"],
      generatedPaths: result.recovered[0].generatedPaths,
    },
  ]);
  assert.ok(result.recovered[0].generatedPaths.includes("generated/graph/model-graph.json"));
  assert.match(
    generated.stderr,
    /Finished the interrupted publish from .*\.ddduck-operation-stage-.*: model\/domains\/members\.yaml, model\/concepts\/participant\.yaml/,
  );
  assert.ok(existsSync(path.join(directory, "model/concepts/participant.yaml")));
  assert.equal(ddd(["check", "--root", directory]).status, 0);
});

test("X1: a kept stage whose published targets were reverted is discarded, not rolled forward", (context) => {
  const directory = fixture(context);
  const domainPath = path.join(directory, "model/domains/members.yaml");
  const before = readFileSync(domainPath, "utf8");
  failingCreate(directory, 2);
  assert.notEqual(readFileSync(domainPath, "utf8"), before, "the first target was published");
  writeFileSync(domainPath, before); // the user reverts, as with git restore

  const generated = ddd(["generate", "--root", directory, "--json"]);
  assert.equal(generated.status, 0, generated.stderr);
  assert.equal(JSON.parse(generated.stdout).recovered, undefined);
  assert.equal(readFileSync(domainPath, "utf8"), before, "the reverted change must not come back");
  assert.deepEqual(stages(directory), []);
});

function withLinkSync(stub, run) {
  const original = fs.linkSync;
  fs.linkSync = stub;
  syncBuiltinESMExports();
  try {
    return run();
  } finally {
    fs.linkSync = original;
    syncBuiltinESMExports();
  }
}

test("X2: without hard links the lock falls back to an exclusive create", (context) => {
  const directory = fixture(context);
  for (const code of ["ENOTSUP", "EPERM", "ENOSYS", "EXDEV"]) {
    let calls = 0;
    const result = withLinkSync(
      () => {
        calls += 1;
        throw Object.assign(new Error(`${code}: operation not supported, link`), { code });
      },
      () =>
        runProductOperation({
          root: directory,
          transform: () => ({ operation: "generate", affectedIds: [], replacements: [] }),
        }),
    );
    assert.ok(calls > 0, "the stub must have been reached");
    assert.equal(result.operation, "generate");
    assert.deepEqual(
      readdirSync(directory).filter((entry) => entry.startsWith(".ddduck-operation")),
      [],
      `${code}: lock, pending file and staging are all cleaned up`,
    );
  }
});

test("X2: the fallback lock records its owner and still excludes a second holder", (context) => {
  const directory = fixture(context);
  const lockPath = path.join(directory, lockName);
  const claimPath = path.join(directory, ".ddduck-operation.reclaim");
  const busy = (busyPath, ownerPid) => Object.assign(new Error(`busy ${busyPath}`), { ownerPid });
  withLinkSync(
    () => {
      throw Object.assign(new Error("ENOTSUP"), { code: "ENOTSUP" });
    },
    () => {
      acquirePidLock(lockPath, claimPath, busy);
      assert.equal(readFileSync(lockPath, "utf8"), `${process.pid}\n`);
      assert.throws(() => acquirePidLock(lockPath, claimPath, busy), { ownerPid: process.pid });
      releasePidLock(lockPath);
    },
  );
  assert.equal(existsSync(lockPath), false);
});

test("X5: an ownerless lock inside the grace period is busy, and reclaimed once older", (context) => {
  const directory = fixture(context);
  const lockPath = path.join(directory, lockName);
  writeFileSync(lockPath, "");
  const generate = () =>
    runProductOperation({
      root: directory,
      transform: () => ({ operation: "generate", affectedIds: [], replacements: [] }),
    });
  assert.throws(generate, (error) => {
    assert.equal(error.name, "ProductBusyError");
    assert.equal(error.exitCode, 2);
    assert.match(error.message, /still writing its owner/);
    assert.equal(error.nextAction, "Retry in a few seconds.");
    return true;
  });
  assert.equal(readFileSync(lockPath, "utf8"), "", "a fresh ownerless lock is left alone");
  const checked = ddd(["check", "--root", directory]);
  assert.equal(checked.status, 2, checked.stderr);

  utimesSync(lockPath, longAgo, longAgo);
  assert.equal(generate().operation, "generate");
  assert.equal(existsSync(lockPath), false);
});

test("X5: a fresh ownerless reclaim claim is busy, not debris", (context) => {
  const directory = fixture(context);
  const lockPath = path.join(directory, lockName);
  const claimPath = path.join(directory, ".ddduck-operation.reclaim");
  writeFileSync(lockPath, "interrupted");
  utimesSync(lockPath, longAgo, longAgo);
  writeFileSync(claimPath, "");
  const busy = (busyPath, ownerPid, details) => Object.assign(new Error(`busy ${busyPath}`), { details });
  assert.throws(
    () => acquirePidLock(lockPath, claimPath, busy),
    (error) => {
      assert.match(error.message, /reclaim/);
      assert.deepEqual(error.details, { starting: true });
      return true;
    },
  );
  assert.equal(readFileSync(claimPath, "utf8"), "");
  assert.equal(readFileSync(lockPath, "utf8"), "interrupted");
});

test("X5: a fresh ownerless Archify installation lock is busy", async (t) => {
  const { installRuntime } = await import("../scripts/lib/archify-install.mjs");
  const repo = mkdtempSync(path.join(tmpdir(), "ddduck-archify-grace-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  mkdirSync(path.join(repo, ".ddduck/tools"), { recursive: true });
  const lock = path.join(repo, ".ddduck/tools/.archify-install.lock");
  writeFileSync(lock, "");
  let downloaded = false;
  await assert.rejects(
    installRuntime(repo, { version: "unused" }, async () => {
      downloaded = true;
      return new Uint8Array();
    }),
    /Archify operation lock exists \(PID unknown\)/,
  );
  assert.equal(downloaded, false);
  assert.equal(readFileSync(lock, "utf8"), "");
});

// A product outside Git whose product-root docs reference an unknown node.
function brokenDocsProduct(context) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "ddduck-docs-scope-")));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const initialized = ddd(["init", ".", "--yes", "--id", "model:p"], { cwd: directory });
  assert.equal(initialized.status, 0, initialized.stderr);
  mkdirSync(path.join(directory, "notes"));
  writeFileSync(path.join(directory, "notes/n.md"), "See domain:nope.\n");
  return directory;
}

test("X3: the mutation Next line names the config ignore list, not check's --docs-exclude", (context) => {
  const directory = brokenDocsProduct(context);
  const checked = ddd(["check", "--root", directory]);
  assert.equal(checked.status, 1, checked.stderr);
  assert.match(checked.stderr, /Next: .*--docs-exclude/);

  const generated = ddd(["generate", "--root", directory]);
  assert.equal(generated.status, 1, generated.stderr);
  assert.match(generated.stderr, /missing documentation reference/);
  assert.doesNotMatch(generated.stderr, /--docs-exclude/);
  assert.match(generated.stderr, /Next: .*repository config ignore list/);

  // Follow that advice literally: the mutation then succeeds.
  const configPath = readdirSync(directory).find((entry) => entry.startsWith("ddduck.config"));
  assert.ok(configPath, "init wrote a repository config");
  writeFileSync(
    path.join(directory, configPath),
    `${JSON.stringify({ schemaVersion: "1", productRoot: ".", ignore: ["notes"] })}\n`,
  );
  const retried = ddd(["generate", "--root", directory]);
  assert.equal(retried.status, 0, retried.stderr);
});

test("X6: --docs-exclude matches a symlinked spelling and warns about a missing directory", (context) => {
  const directory = brokenDocsProduct(context);
  const alias = `${directory}-alias`;
  symlinkSync(directory, alias);
  context.after(() => rmSync(alias, { force: true }));

  const excluded = ddd(["check", "--root", directory, "--docs-exclude", path.join(alias, "notes")]);
  assert.equal(excluded.status, 0, excluded.stderr);

  const missing = ddd(["check", "--root", directory, "--docs-exclude", path.join(directory, "nowhere")]);
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /Warning: --docs-exclude .*nowhere does not exist; it excludes nothing\./);
});
