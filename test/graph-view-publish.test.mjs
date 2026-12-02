// The SVG graph views are a model-dependent set of files: the staged operation
// runner publishes the views the staged model calls for and journals the
// removal of the ones it no longer does, so an interrupted publish finishes
// those removals too.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { buildAuthoringPlan } from "../scripts/lib/product-authoring.mjs";
import { runProductOperation } from "../scripts/lib/product-operation.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "scripts/ddduck.mjs");
const obsolete = "generated/graph/model-graph.svg";
const gone = "generated/graph/domains/gone.svg";

function fixtureWithStaleViews(context) {
  const directory = realpathSync(mkdtempSync(path.join(tmpdir(), "ddduck-graph-publish-")));
  cpSync(path.join(root, "examples/reminders/ddd"), directory, { recursive: true });
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  mkdirSync(path.join(directory, "generated/graph/domains"), { recursive: true });
  writeFileSync(path.join(directory, obsolete), "<svg>obsolete</svg>\n");
  writeFileSync(path.join(directory, gone), "<svg>gone</svg>\n");
  return directory;
}

const domainPlan = (snapshot) =>
  buildAuthoringPlan(snapshot, {
    kind: "Domain",
    id: "domain:billing",
    name: "Billing",
    purpose: "Charge members.",
  });

test("an operation publishes a new domain's view and removes the views no longer generated", (context) => {
  const directory = fixtureWithStaleViews(context);
  const result = runProductOperation({ root: directory, transform: domainPlan });

  assert.ok(result.generatedPaths.includes("generated/graph/domains/billing.svg"));
  assert.deepEqual(result.removedGeneratedPaths, [gone, obsolete]);
  assert.ok(existsSync(path.join(directory, "generated/graph/domains/billing.svg")));
  assert.equal(existsSync(path.join(directory, obsolete)), false);
  assert.equal(existsSync(path.join(directory, gone)), false);
  assert.equal(spawnSync(process.execPath, [cli, "check", "--root", directory]).status, 0);
});

test("an interrupted publish finishes its journaled removals on the next operation", (context) => {
  const directory = fixtureWithStaleViews(context);
  let copies = 0;
  assert.throws(() =>
    runProductOperation({
      root: directory,
      transform: domainPlan,
      copyFile: (source, target) => {
        copies += 1;
        if (copies === 2) throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
        cpSync(source, target);
      },
    }),
  );
  assert.ok(existsSync(path.join(directory, obsolete)), "the removal had not run yet");
  assert.equal(readdirSync(directory).filter((entry) => entry.startsWith(".ddduck-operation-stage-")).length, 1);

  const generated = spawnSync(process.execPath, [cli, "generate", "--root", directory, "--json"], { encoding: "utf8" });
  assert.equal(generated.status, 0, generated.stderr);
  const [recovered] = JSON.parse(generated.stdout).recovered;
  assert.ok(recovered.generatedPaths.includes(obsolete), JSON.stringify(recovered));
  assert.ok(recovered.generatedPaths.includes(gone), JSON.stringify(recovered));
  assert.equal(existsSync(path.join(directory, obsolete)), false);
  assert.equal(existsSync(path.join(directory, gone)), false);
  assert.ok(existsSync(path.join(directory, "generated/graph/domains/billing.svg")));
  assert.equal(spawnSync(process.execPath, [cli, "check", "--root", directory]).status, 0);
});
