import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { parse } from "yaml";

const decisionsDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "docs", "ddd", "decisions");

function loadDecisions() {
  return readdirSync(decisionsDirectory)
    .filter((file) => /^ADR-[0-9]{3}-.*\.md$/.test(file))
    .map((file) => {
      const source = readFileSync(path.join(decisionsDirectory, file), "utf8");
      const match = source.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
      assert.ok(match, `${file} has no frontmatter`);
      return { file, frontmatter: parse(match[1]) ?? {}, body: match[2] };
    });
}

test("ADR amendments are recorded as reciprocal amends/amendedBy frontmatter", () => {
  const decisions = loadDecisions();
  const byId = new Map(decisions.map((decision) => [decision.frontmatter.id, decision]));
  const list = (value) => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]);

  for (const { file, frontmatter, body } of decisions) {
    for (const amended of list(frontmatter.amends)) {
      assert.ok(byId.has(amended), `${file} amends unknown ${amended}`);
      assert.ok(
        list(byId.get(amended).frontmatter.amendedBy).includes(frontmatter.id),
        `${amended} lacks amendedBy ${frontmatter.id}`,
      );
    }
    for (const amending of list(frontmatter.amendedBy)) {
      assert.ok(byId.has(amending), `${file} is amended by unknown ${amending}`);
      assert.ok(
        list(byId.get(amending).frontmatter.amends).includes(frontmatter.id),
        `${amending} lacks amends ${frontmatter.id}`,
      );
    }
    assert.doesNotMatch(body, /\[editorial note: amended by/i, `${file} records an amendment inline`);
  }
  assert.deepEqual(list(byId.get("ADR-002").frontmatter.amendedBy), ["ADR-009"]);
});
