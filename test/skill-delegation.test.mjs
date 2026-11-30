import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import {
  buildSkillsAddCommand,
  delegateSkillInstall,
  renderSkillsAddCommand,
  skillsPackageSpecifier,
  skillsPackageVersion,
} from "../scripts/lib/skill-delegation.mjs";
import { renderHelp } from "../scripts/lib/cli-help.mjs";

test("the delegated CLI is pinned to one exact version, and every copy of the specifier is that constant", () => {
  // A range (skills@^1.7.0) lets any later release run as the consumer user:
  // npx fetches it at run time with no lockfile or integrity. Exact only.
  assert.match(skillsPackageVersion, /^\d+\.\d+\.\d+$/, "skillsPackageVersion must be an exact semver, not a range");
  assert.equal(skillsPackageSpecifier, `skills@${skillsPackageVersion}`);

  const specifierPattern = /skills@[~^]?\d+\.\d+\.\d+/g;
  for (const file of ["README.md", "docs/cli.md"]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const found = source.match(specifierPattern) ?? [];
    assert.ok(found.length > 0, `${file} must document the delegated specifier`);
    assert.deepEqual(
      found,
      found.map(() => skillsPackageSpecifier),
      `${file} must spell the specifier exactly as skillsPackageSpecifier`,
    );
  }
  const help = renderHelp("install", "skill");
  assert.match(
    help,
    new RegExp(`--package=${escapeRegExp(skillsPackageSpecifier)}`),
    "help is rendered from the constant",
  );
  assert.deepEqual(help.match(specifierPattern), [skillsPackageSpecifier]);
});

test("the delegated argv is pinned exactly: every bundled skill, project scope, registry resolution", () => {
  const { command, args } = buildSkillsAddCommand("/packages/ddduck/skills");

  assert.equal(command, "npx");
  // Pinned verbatim. --package= forces registry resolution: without it npx
  // runs the target repository's node_modules/.bin/skills, a generic name
  // an unrelated dependency can hoist there. -- keeps npx from reading the
  // command word as a second package specifier.
  assert.deepEqual(args, [
    "--yes",
    `--package=${skillsPackageSpecifier}`,
    "--",
    "skills",
    "add",
    "/packages/ddduck/skills",
    "--skill",
    "*",
    "-y",
  ]);
  assert.ok(!args.includes("-g"), "the delegated install must stay project-scoped");
  assert.ok(!args.includes("--copy"), "the delegated install must keep the canonical-copy-plus-symlink topology");
});

test("the printed command is the executed command, shell-quoted for copy-paste", () => {
  const { args } = buildSkillsAddCommand("/with space/skills");

  assert.equal(
    renderSkillsAddCommand("/with space/skills"),
    `npx --yes '--package=${skillsPackageSpecifier}' -- skills add '/with space/skills' --skill '*' -y`,
  );
  assert.equal(
    args[args.indexOf("add") + 1],
    "/with space/skills",
    "the executed path must stay unquoted; only the printout is quoted",
  );
});

test("confirmation runs the printed command in the repository and reports success", () => {
  const stdout = captureStream();
  const calls = [];
  const result = delegateSkillInstall({
    skillsDirectory: "/packages/ddduck/skills",
    repository: "/repo",
    stdout,
    operations: {
      readAnswer: () => "y",
      spawnSync: (command, args, options) => {
        calls.push({ command, args, options });
        return { status: 0 };
      },
    },
  });

  assert.deepEqual(result, { status: 0 });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "npx");
  assert.deepEqual(calls[0].args, buildSkillsAddCommand("/packages/ddduck/skills").args);
  assert.equal(calls[0].options.cwd, "/repo");
  assert.equal(calls[0].options.stdio, "inherit");
  // What the prompt shows must be what the child runs, --package included.
  assert.match(stdout.text, new RegExp(`^${escapeRegExp(renderSkillsAddCommand("/packages/ddduck/skills"))}$`, "m"));
  // The resolved version is stated before the prompt, so the person confirming knows what will run.
  const versionLine = stdout.text.indexOf(`skills CLI version: ${skillsPackageVersion}`);
  assert.notEqual(versionLine, -1, "the pinned version must be printed before confirmation");
  assert.ok(versionLine < stdout.text.indexOf("[y/n]"), "the version line must precede the prompt");
  assert.match(stdout.text, /\[y\/n\]/);
});

test("an uppercase Y confirms too", () => {
  let spawned = 0;
  delegateSkillInstall({
    skillsDirectory: "/skills",
    repository: "/repo",
    stdout: captureStream(),
    operations: {
      readAnswer: () => "Y",
      spawnSync: () => {
        spawned += 1;
        return { status: 0 };
      },
    },
  });

  assert.equal(spawned, 1);
});

test("any answer other than y aborts with no side effects and a next action naming --yes", () => {
  for (const answer of ["n", "N", "", "yes", "q"]) {
    const stdout = captureStream();
    assert.throws(
      () =>
        delegateSkillInstall({
          skillsDirectory: "/skills",
          repository: "/repo",
          stdout,
          operations: {
            readAnswer: () => answer,
            spawnSync: () => assert.fail(`answer ${JSON.stringify(answer)} must not run the delegated command`),
          },
        }),
      (error) => {
        assert.match(error.message, /declined/);
        assert.match(error.nextAction, /--yes/);
        return true;
      },
      `answer ${JSON.stringify(answer)} must abort`,
    );
    assert.ok(stdout.text.includes(renderSkillsAddCommand("/skills")), "the command must be printed before the prompt");
  }
});

test("--yes skips the confirmation so the command stays usable in CI and by agents", () => {
  const stdout = captureStream();
  let spawned = 0;
  const result = delegateSkillInstall({
    skillsDirectory: "/skills",
    repository: "/repo",
    assumeYes: true,
    stdout,
    operations: {
      readAnswer: () => assert.fail("--yes must not read stdin"),
      spawnSync: () => {
        spawned += 1;
        return { status: 0 };
      },
    },
  });

  assert.deepEqual(result, { status: 0 });
  assert.equal(spawned, 1);
  assert.ok(stdout.text.includes(renderSkillsAddCommand("/skills")), "--yes still prints the command it runs");
  assert.ok(!stdout.text.includes("[y/n]"));
});

test("the delegated exit status is propagated, including a signal-killed child", () => {
  const run = (outcome) =>
    delegateSkillInstall({
      skillsDirectory: "/skills",
      repository: "/repo",
      assumeYes: true,
      stdout: captureStream(),
      operations: { spawnSync: () => outcome },
    });

  assert.deepEqual(run({ status: 3 }), { status: 3 });
  assert.deepEqual(run({ status: null, signal: "SIGKILL" }), { status: 1 });
});

test("a delegated command that never starts names npx instead of reporting success", () => {
  assert.throws(
    () =>
      delegateSkillInstall({
        skillsDirectory: "/skills",
        repository: "/repo",
        assumeYes: true,
        stdout: captureStream(),
        operations: { spawnSync: () => ({ error: new Error("spawn npx ENOENT") }) },
      }),
    (error) => {
      assert.match(error.message, /npx/);
      assert.match(error.nextAction, /Node\.js|npx/);
      return true;
    },
  );
});

function escapeRegExp(value) {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function captureStream() {
  return {
    text: "",
    write(chunk) {
      this.text += chunk;
      return true;
    },
  };
}
