#!/usr/bin/env node

/**
 * Entry point for the `ddduck` CLI (the package bin). Dispatches the commands
 * init, check, generate, query, install, update, --version, and the guarantee lifecycle
 * commands create/move/split/retire. Mutations run through the locked, staged operation
 * runner in lib/product-operation.mjs; init publishes a fresh product root via
 * PID-stamped staging; check delegates to check-model.mjs plus the generated
 * freshness gates. Errors leave through writeCliError with a Next: action line.
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { writeModelOverview } from "./generate-docs.mjs";
import { writeModelGraph } from "./generate-graph.mjs";
import { checkGeneratedDocs } from "./check-generated-docs.mjs";
import { checkGeneratedGraph } from "./check-generated-graph.mjs";
import {
  assertProductNotBusy,
  expectedGeneratedPaths,
  findLeftoverOperationState,
  isProcessAlive,
  runProductOperation,
  validationFailureError,
} from "./lib/product-operation.mjs";
import { resolveContainedOutput } from "./lib/product-paths.mjs";
import { initStagingPrefix, resolveProductRoot, resolveRepositoryRoot } from "./lib/product-root-resolver.mjs";
import { occupiedDestinationError, resolveInitInput } from "./lib/init-input.mjs";
import { shellQuote } from "./lib/context-pack.mjs";
import { findRepositoryRoot, loadDdduckConfig, writeInitConfigIfAbsent } from "./lib/ddduck-config.mjs";
import { delegateSkillInstall } from "./lib/skill-delegation.mjs";
import { updateCli } from "./lib/update-cli.mjs";
import { runQuery } from "./query-model.mjs";
import {
  CliUsageError,
  helpSubject,
  isHelpRequest,
  parseCommandArgs,
  renderHelp,
  writeCliError,
} from "./lib/cli-contract.mjs";
import { buildAuthoringPlan, unknownDomainMessage } from "./lib/product-authoring.mjs";
import { parseYamlMapping } from "./lib/product-layout.mjs";
import { compareProductRoots, renderProductDiff } from "./lib/product-diff.mjs";

const frameworkRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const topLevelCommands = [
  "init",
  "check",
  "generate",
  "query",
  "diff",
  "install",
  "export",
  "doctor",
  "update",
  "create",
  "move",
  "split",
  "retire",
  "--version",
];

// Every `create` kind; guarantee goes through the lifecycle path instead.
const createKinds = ["domain", "concept", "use-case", "relationship", "interface", "guarantee"];
// Kinds created from a complete user-written canonical YAML file.
const fileCreateKinds = { "use-case": "UseCase", relationship: "Relationship", interface: "DomainInterface" };

const cliArgs = process.argv.slice(2);

try {
  await run(cliArgs);
} catch (error) {
  writeCliError(error, { nextAction: nextActionFor(cliArgs) });
}

/**
 * Dispatch one parsed CLI invocation to its command handler.
 * @param {string[]} args - Raw CLI arguments (process.argv minus node and script).
 * @returns {Promise<void>}
 */
async function run(args) {
  // A bare `ddduck` is a request for orientation, not an error.
  if (args.length === 0 || (args.length === 1 && isHelpRequest(args))) {
    process.stdout.write(renderHelp());
    return;
  }
  // `ddduck --help <command> ...` (or -h) asks for that command's help page.
  if (isHelpRequest(args.slice(0, 1))) {
    const rest = args.slice(1);
    return run(isHelpRequest(rest.slice(0, 1)) ? rest : [...rest, "--help"]);
  }
  const [rawCommand, ...commandArgs] = args;
  // -v is the only short alias in the contract; normalizing it here keeps the
  // help lookup, the dispatch, and the error next action on one command name.
  const command = rawCommand === "-v" ? "--version" : rawCommand;
  if (!command || !topLevelCommands.includes(command)) {
    throw new CliUsageError(`Unknown command ${command ?? "(missing)"}`);
  }
  if (isHelpRequest(commandArgs)) {
    process.stdout.write(renderHelp(command, helpSubject(commandArgs)));
    return;
  }
  if (command === "--version") {
    reportVersion(commandArgs);
    return;
  }
  if (["export", "doctor"].includes(command)) {
    const { runArchifyCommand } = await import("./lib/archify-command.mjs");
    await runArchifyCommand(command, commandArgs);
    return;
  }
  if (command === "update") {
    const { options } = parseCommandArgs(commandArgs, { options: { yes: { value: false } } });
    updateCli({ frameworkRoot, assumeYes: options.yes });
    return;
  }
  if (command === "init") {
    const { result, json } = await initialize(commandArgs);
    writeProductOperationResult(result, json);
    return;
  }
  if (command === "check") {
    executeChecker(commandArgs);
    return;
  }
  if (command === "generate") {
    generate(commandArgs);
    return;
  }
  if (command === "query") {
    runQuery(commandArgs);
    return;
  }
  if (command === "diff") {
    const { options } = parseCommandArgs(commandArgs, {
      options: { base: { value: true }, root: { value: true }, json: { value: false } },
    });
    const base = requiredOption(options, "base", "diff requires --base <previous-product-root>");
    if (!existsSync(base)) {
      throw new CliUsageError(`diff --base ${base} does not exist`, {
        nextAction: "Pass --base <previous-product-root> naming an existing product root, and retry.",
      });
    }
    const root = resolveProductRoot({ explicitRoot: options.root });
    const report = compareProductRoots(path.resolve(base), root);
    process.stdout.write(`${options.json ? JSON.stringify(report) : renderProductDiff(report)}\n`);
    return;
  }
  if (command === "install") {
    await install(commandArgs);
    return;
  }
  if (command === "create" && helpSubject(commandArgs) !== "guarantee") {
    createNode(commandArgs);
    return;
  }
  if (["create", "move", "split", "retire"].includes(command)) {
    transitionGuarantee(command, commandArgs);
    return;
  }
}

/**
 * Implement `ddduck --version` (alias `-v`): print the installed package name
 * and version from the package's own manifest. It reads no product, so it also
 * serves as the probe that confirms a candidate executable really is ddduck.
 * @param {string[]} args - Arguments after the version flag.
 * @returns {void}
 */
function reportVersion(args) {
  const { options } = parseCommandArgs(args, { options: { json: { value: false } } });
  const { name, version } = readPackageManifest();
  process.stdout.write(options.json ? `${JSON.stringify({ name, version })}\n` : `${name} ${version}\n`);
}

function readPackageManifest() {
  return JSON.parse(readFileSync(path.join(frameworkRoot, "package.json"), "utf8"));
}

/**
 * Implement `ddduck install skill`: print the `npx skills add` command for the
 * bundled skills directory, confirm it unless --yes was passed, run it in
 * --repo, and propagate its exit status. ddduck installs nothing itself.
 * @param {string[]} args - Arguments after the `install` command word.
 * @returns {void}
 */
async function install(args) {
  const { positionals, options } = parseCommandArgs(args, {
    positionals: { min: 1, max: 1, syntax: "ddduck install skill [--repo <repository-root>] [--yes]" },
    options: { repo: { value: true }, yes: { value: false }, version: { value: true } },
  });
  if (positionals[0] === "archify") {
    const { runArchifyCommand } = await import("./lib/archify-command.mjs");
    await runArchifyCommand("install", args);
    return;
  }
  if (options.version !== undefined) throw new CliUsageError("Unknown option --version");
  if (positionals[0] !== "skill") {
    throw new CliUsageError(`install requires the subject skill, not ${JSON.stringify(positionals[0])}`);
  }
  const repository = options.repo ? path.resolve(options.repo) : findRepositoryRoot();
  // A typo'd --repo must fail instead of installing into the wrong directory
  // (npx would happily create it) while the real repository gets nothing.
  if (!existsSync(repository) || !statSync(repository).isDirectory()) {
    throw new CliUsageError(`install requires an existing repository directory: ${repository}`, {
      nextAction: "Pass --repo <existing-repository-root> and retry.",
    });
  }
  const skillsDirectory = path.join(frameworkRoot, "skills");
  if (!existsSync(skillsDirectory) || !statSync(skillsDirectory).isDirectory()) {
    const error = new Error(`Missing bundled skills directory: ${skillsDirectory}`);
    error.nextAction = "Reinstall ddduck so the packaged skills are present, then retry.";
    throw error;
  }
  const { status } = delegateSkillInstall({ skillsDirectory, repository, assumeYes: options.yes });
  if (status !== 0) process.exitCode = status;
}

/**
 * Implement `ddduck init`: build a new product root (canonical directories,
 * product.yaml, all generated views) in a PID-stamped staging directory beside
 * the destination, then publish it atomically via rename and write the
 * repository config if absent.
 * @param {string[]} args - Arguments after the `init` command word.
 * @returns {Promise<{result: object, json: boolean}>} The operation result and whether --json was requested.
 */
async function initialize(args) {
  const { destination, destinationSource, productId, name, json } = await resolveInitInput(args);

  mkdirSync(path.dirname(destination), { recursive: true });
  if (existsSync(destination) && readdirSync(destination).length > 0) {
    throw occupiedDestinationError(destinationSource);
  }

  // Stage names embed the destination so concurrent inits to sibling
  // destinations never sweep each other's live staging directories, and the
  // creating PID so concurrent inits to the SAME destination only sweep stages
  // whose creator is dead (mirroring the mutation lock's reclaim rule). Stages
  // without a parseable live PID are interrupted-init debris and get swept.
  const destinationStagePrefix = `${initStagingPrefix}${path.basename(destination)}-`;
  for (const entry of readdirSync(path.dirname(destination))) {
    if (!entry.startsWith(destinationStagePrefix)) continue;
    const stagePid = Number.parseInt(entry.slice(destinationStagePrefix.length).match(/^(\d+)-/)?.[1] ?? "", 10);
    if (Number.isInteger(stagePid) && stagePid > 0 && isProcessAlive(stagePid)) continue;
    rmSync(path.join(path.dirname(destination), entry), { recursive: true, force: true });
  }
  const stagingRoot = mkdtempSync(path.join(path.dirname(destination), `${destinationStagePrefix}${process.pid}-`));
  // Replacing the current directory (`ddduck init .`) would strand the invoking
  // shell in a deleted directory, so that destination is filled in place.
  const publishInPlace = existsSync(destination) && realpathSync(destination) === realpathSync(process.cwd());
  let publishedEntries = [];
  let config;
  try {
    for (const directory of ["domains", "concepts", "relationships", "use-cases", "interfaces", "guarantees"]) {
      mkdirSync(resolveContainedOutput(stagingRoot, path.join("model", directory)), { recursive: true });
    }
    mkdirSync(resolveContainedOutput(stagingRoot, "decisions"), { recursive: true });
    writeYaml(resolveContainedOutput(stagingRoot, "product.yaml"), {
      schemaVersion: "1",
      kind: "Model",
      id: productId,
      name,
      purpose: "Define this product.",
      domains: [],
      useCases: [],
      decisions: [],
    });
    refreshDerivedOutput(stagingRoot);
    try {
      if (publishInPlace) {
        publishedEntries = moveStagedEntries(stagingRoot, destination);
      } else {
        if (existsSync(destination)) rmdirSync(destination);
        renameSync(stagingRoot, destination);
      }
    } catch (error) {
      // A concurrent init to the same destination can publish between the
      // emptiness check above and this rename; name the collision instead of
      // surfacing the raw filesystem error.
      if (error.code === "ENOTEMPTY" || error.code === "EEXIST") {
        throw new Error(
          `Refusing to initialize non-empty directory ${destination}; another init published it concurrently`,
        );
      }
      throw error;
    }
    try {
      config = writeConfigIfAbsent(destination);
    } catch (error) {
      // Writing the config is the final publish step. If it fails (for example the
      // config directory is not writable), roll back the
      // freshly published product directory so a corrected retry is not refused
      // by the non-empty-directory guard above. A destination that is the
      // current directory is kept and only the published entries are removed.
      if (publishInPlace) removeEntries(destination, publishedEntries);
      else rmSync(destination, { recursive: true, force: true });
      throw error;
    }
  } finally {
    rmSync(stagingRoot, { recursive: true, force: true });
  }
  if (!config.created) warnPinnedRepositoryDefault(config, destination);
  return {
    json,
    result: {
      operation: "init",
      root: realpathSync(destination),
      affectedIds: [productId],
      canonicalPaths: ["product.yaml"],
      generatedPaths: expectedGeneratedPaths(realpathSync(destination)),
      ...(config.created ? { configPath: config.configPath } : {}),
    },
  };
}

// A pre-existing repository config keeps selecting its own product root; a
// second init must say so or every rootless command silently addresses the
// other product.
function warnPinnedRepositoryDefault(config, destination) {
  let configuredRoot;
  try {
    const loaded = loadDdduckConfig(config.repositoryRoot);
    if (!loaded) return;
    configuredRoot = path.resolve(config.repositoryRoot, loaded.productRoot);
  } catch {
    return; // An unreadable config surfaces on the next root resolution.
  }
  if (canonicalPath(configuredRoot) === canonicalPath(destination)) return;
  process.stderr.write(
    `init: ${config.configPath} still selects ${configuredRoot} as the repository default root; pass --root or update the config to select ${path.resolve(destination)}.\n`,
  );
}

function canonicalPath(candidate) {
  try {
    return realpathSync(candidate);
  } catch {
    return path.resolve(candidate);
  }
}

/**
 * Implement `ddduck check`: run check-model.mjs in a child process against the
 * resolved root, then gate generated-view freshness (docs, graph JSON/NDJSON,
 * and the SVG via a subprocess because rendering is async WASM) and refuse
 * leftover interrupted-operation state. Busy roots exit 2 via ProductBusyError.
 * @param {string[]} args - Arguments after the `check` command word.
 * @returns {void}
 */
function executeChecker(args) {
  const { options } = parseCommandArgs(args, {
    options: {
      root: { value: true },
      base: { value: true },
      "docs-root": { value: true, repeatable: true },
      "docs-exclude": { value: true, repeatable: true },
      "source-only": { value: false },
    },
  });
  const root = resolveProductRoot({ explicitRoot: options.root });
  // Name the validated root when it was resolved implicitly, so a config-pinned
  // root can never be validated invisibly. stderr keeps stdout script-safe.
  if (!options.root) {
    process.stderr.write(`check: validating ${root} (root resolved automatically; pass --root to override)\n`);
  }
  assertProductNotBusy(root);
  const checkerArgs = [path.join(frameworkRoot, "scripts", "check-model.mjs"), "--root", root];
  if (options.base) checkerArgs.push("--base", path.resolve(options.base));
  for (const docsRoot of options["docs-root"]) checkerArgs.push("--docs-root", path.resolve(docsRoot));
  for (const excluded of options["docs-exclude"]) {
    if (!existsSync(path.resolve(excluded))) {
      process.stderr.write(`Warning: --docs-exclude ${excluded} does not exist; it excludes nothing.\n`);
    }
    checkerArgs.push("--docs-exclude", path.resolve(excluded));
  }
  if (options["source-only"]) checkerArgs.push("--source-only");
  const result = spawnSync(process.execPath, checkerArgs, {
    encoding: "utf8",
  });
  if (result.error) {
    throw new Error(`Failed to run the model checker for ${root}: ${result.error.message}`);
  }
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.status !== 0) {
    const diagnostic = result.stderr.trim();
    if (!diagnostic) throw new CliUsageError(`Validation failed for ${root}`);
    throw validationFailureError(root, diagnostic.split("\n"), { check: true });
  }
  // Leftover interrupted-operation state fails every check mode, --source-only
  // included: it only skips the generated-view freshness checks.
  const leftover = findLeftoverOperationState(root);
  if (leftover) {
    throw new CliUsageError(
      `Validation failed for ${root}: an interrupted ddduck operation left ${leftover.entries.join(", ")}`,
      {
        nextAction: `Run ddduck generate --root ${root} to reclaim the interrupted operation state, then re-run ddduck check.`,
      },
    );
  }
  if (options["source-only"]) return;
  try {
    checkGeneratedDocs(root);
    checkGeneratedGraph(root);
  } catch (error) {
    throw new CliUsageError(`Validation failed for ${root}: ${error.message}`, {
      nextAction: `Run ddduck generate --root ${root}, then re-run ddduck check.`,
    });
  }
  // The SVG check runs in a child process because rendering is async (WASM).
  const svgCheck = spawnSync(
    process.execPath,
    [path.join(frameworkRoot, "scripts", "check-generated-graph-svg.mjs"), "--root", root],
    { encoding: "utf8" },
  );
  if (svgCheck.error) {
    // The child never started (e.g. EMFILE/ENOMEM); this is not a stale artifact.
    throw new Error(`Failed to run the model graph SVG check for ${root}: ${svgCheck.error.message}`);
  }
  if (svgCheck.status !== 0) {
    // The standalone gate prints its own regenerate remedy; strip it here so
    // the remedy appears exactly once, in the Next: line below.
    const diagnostic =
      (svgCheck.stderr || "").trim().replace(/; run ddduck generate --root [^\n]*/g, "") ||
      "the SVG graph views are missing or stale";
    throw new CliUsageError(`Validation failed for ${root}: ${diagnostic}`, {
      nextAction: `Run ddduck generate --root ${root}, then re-run ddduck check.`,
    });
  }
}

/**
 * Implement `ddduck generate`: refresh every generated view through the locked
 * staged operation runner with an empty (no canonical replacement) plan.
 * @param {string[]} args - Arguments after the `generate` command word.
 * @returns {void}
 */
function generate(args) {
  const { options } = parseCommandArgs(args, { options: { root: { value: true }, json: { value: false } } });
  const root = resolveProductRoot({ explicitRoot: options.root });
  const result = runProductOperation({
    root,
    transform: () => ({ operation: "generate", affectedIds: [], replacements: [] }),
  });
  writeProductOperationResult(result, options.json);
}

function createNode(args) {
  const kind = helpSubject(args);
  if (!createKinds.includes(kind)) {
    throw new CliUsageError(
      `${kind === undefined ? "create requires a kind" : `Unknown create kind ${JSON.stringify(kind)}`}; supported kinds: ${createKinds.join(", ")}`,
      { nextAction: "Run ddduck create --help for the usage of each kind, and retry." },
    );
  }
  const shared = { root: { value: true }, json: { value: false } };
  const fileKind = fileCreateKinds[kind];
  const fields = fileKind
    ? { file: { value: true } }
    : {
        id: { value: true },
        name: { value: true },
        purpose: { value: true },
        ...(kind === "concept" ? { owner: { value: true } } : {}),
      };
  let options;
  try {
    ({ options } = parseCommandArgs(args, { positionals: { min: 1, max: 1 }, options: { ...shared, ...fields } }));
  } catch (error) {
    if (fileKind && error instanceof CliUsageError && error.message.startsWith("Unknown option")) {
      error.message += `; create ${kind} reads one complete ${fileKind} YAML file: ddduck create ${kind} --file <yaml-file>`;
    }
    throw error;
  }
  const required = (field) => requiredOption(options, field, `create ${kind} requires --${field} <value>`);
  const request = fileKind
    ? { kind: fileKind, node: readCreateFile(kind, required("file")) }
    : {
        kind: kind === "domain" ? "Domain" : "Concept",
        id: required("id"),
        name: required("name"),
        purpose: required("purpose"),
        ...(kind === "concept" ? { ownerDomain: required("owner") } : {}),
      };
  const root = resolveProductRoot({ explicitRoot: options.root });
  const result = runProductOperation({
    root,
    transform: (snapshot) => {
      const plan = buildAuthoringPlan(snapshot, request);
      // The new canonical file is never published on failure: its diagnostics
      // must name the file the user wrote.
      return fileKind ? { ...plan, sourceFiles: { [plan.replacements[0].path]: options.file } } : plan;
    },
  });
  writeProductOperationResult(result, options.json);
}

function readCreateFile(kind, file) {
  if (!existsSync(file) || !statSync(file).isFile()) {
    throw new CliUsageError(`create ${kind} --file ${file} does not exist or is not a file`, {
      nextAction: `Pass --file <path to a complete ${fileCreateKinds[kind]} YAML file> and retry.`,
    });
  }
  try {
    return parseYamlMapping(path.resolve(file));
  } catch (error) {
    error.nextAction ??= `Fix ${file}, then retry.`;
    throw error;
  }
}

/**
 * Implement the guarantee lifecycle commands create, move, split, and retire:
 * parse per-command options, require a registered decision for split/retire,
 * and run the resulting plan through the staged operation runner.
 * @param {"create"|"move"|"split"|"retire"} command - Lifecycle command name.
 * @param {string[]} args - Arguments after the command word.
 * @returns {void}
 */
function transitionGuarantee(command, args) {
  const optionDefinitions = {
    create: {
      origin: { value: true },
      classification: { value: true },
      owner: { value: true },
      statement: { value: true },
      id: { value: true },
      "allow-duplicate": { value: false },
      root: { value: true },
      json: { value: false },
    },
    move: { to: { value: true }, root: { value: true }, json: { value: false } },
    split: { into: { value: true }, decision: { value: true }, root: { value: true }, json: { value: false } },
    retire: { decision: { value: true }, root: { value: true }, json: { value: false } },
  };
  const positionalSyntax = {
    create:
      "ddduck create guarantee --origin <origin> --classification <invariant|acceptance-criterion> --owner <domain-id> --statement <text> [--id <guarantee-id>] [--allow-duplicate]",
    move: "ddduck move guarantee <guarantee-id> --to <domain-id>",
    split: "ddduck split guarantee <guarantee-id> --into <successor-id,successor-id> --decision ADR-NNN",
    retire: "ddduck retire guarantee <guarantee-id> --decision ADR-NNN",
  };
  const { positionals, options } = parseCommandArgs(args, {
    positionals: {
      min: command === "create" ? 1 : 2,
      max: command === "create" ? 1 : 2,
      syntax: positionalSyntax[command],
    },
    options: optionDefinitions[command],
  });
  const [kind, id] = positionals;
  if (kind !== "guarantee") throw new Error(`${command} requires the entity kind guarantee`);
  const root = resolveProductRoot({ explicitRoot: options.root });
  if (command === "split" || command === "retire") {
    requireRegisteredDecision(root, requiredDecision(options, command), command);
  }
  const result = runProductOperation({
    root,
    transform: (snapshot) => buildGuaranteePlan(command, snapshot, id, options),
  });
  writeProductOperationResult(result, options.json);
}

function requireRegisteredDecision(root, decision, command) {
  let files;
  try {
    files = readdirSync(path.join(root, "decisions"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    files = [];
  }
  if (files.some((file) => file.startsWith(`${decision}-`) && file.endsWith(".md"))) return;
  throw new CliUsageError(
    `${command} requires a registered decision ${decision}: no decisions/${decision}-*.md found in ${root}`,
    {
      nextAction: `Create ${path.join(root, "decisions", `${decision}-<slug>.md`)} recording the decision (template: ${path.join(frameworkRoot, "docs", "templates", "decision-record.md")}), then retry.`,
    },
  );
}

/**
 * Print an operation result as text (a path summary for init) or one JSON object.
 * @param {{operation: string, root: string, affectedIds: string[], canonicalPaths: string[], generatedPaths: string[], removedGeneratedPaths?: string[], configPath?: string}} result - Result from the operation runner or init.
 * @param {boolean} json - Emit JSON instead of the text form.
 * @returns {void}
 */
function writeProductOperationResult(result, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (result.operation === "init") {
    process.stdout.write(
      `Initialized product in ${result.root}\nModel: ${result.affectedIds[0]}\n` +
        `Created:\n${[...result.canonicalPaths, "model/", "decisions/", ...result.generatedPaths].map((entry) => `  ${path.join(result.root, entry)}`).join("\n")}\n` +
        (result.configPath ? `Saved configuration: ${result.configPath}\n` : "") +
        `Next: edit ${path.join(result.root, "product.yaml")}, then run:\n  ddduck generate --root ${shellQuote(result.root)}\n` +
        `\nHighly recommended for coding agents: install the ddduck skill for model authoring and maintenance.\n` +
        `  ddduck install skill\n`,
    );
    return;
  }
  const affected = result.affectedIds.length > 0 ? ` ${result.affectedIds.join(", ")}` : "";
  const canonical = result.canonicalPaths.length > 0 ? result.canonicalPaths.join(", ") : "none";
  const config = result.configPath ? `; config: ${result.configPath} (created)` : "";
  const removed = result.removedGeneratedPaths?.length ? `; removed: ${result.removedGeneratedPaths.join(", ")}` : "";
  process.stdout.write(
    `${result.operation}${affected} in ${result.root}; canonical: ${canonical}; generated: ${summarizeGeneratedPaths(result.generatedPaths)}${removed}${config}\n`,
  );
}

// One line stays readable however many domains a model has: the per-domain
// graph views are folded into one `generated/graph/domains/*.svg (N)` entry.
// The JSON form always lists every path.
function summarizeGeneratedPaths(generatedPaths) {
  const domainViews = generatedPaths.filter((entry) => entry.startsWith("generated/graph/domains/"));
  const others = generatedPaths.filter((entry) => !entry.startsWith("generated/graph/domains/"));
  return [...others, ...(domainViews.length ? [`generated/graph/domains/*.svg (${domainViews.length})`] : [])].join(
    ", ",
  );
}

/**
 * Build the operation plan for one guarantee lifecycle command from a frozen
 * product snapshot; move/split/retire require the source guarantee to be active.
 * @param {"create"|"move"|"split"|"retire"} command - Lifecycle command name.
 * @param {{nodes: object[], canonicalPaths: Record<string, string>}} snapshot - Frozen staged product snapshot.
 * @param {string|undefined} id - Target guarantee ID (absent for create).
 * @param {Record<string, string|boolean>} options - Parsed command options.
 * @returns {{operation: string, affectedIds: string[], replacements: {path: string, value: object}[]}} Plan for the operation runner.
 */
function buildGuaranteePlan(command, snapshot, id, options) {
  if (command === "create") return createGuarantee(snapshot, options);
  const guarantee = requireGuarantee(snapshot, id);
  if (guarantee.status !== "active") {
    throw new Error(`${command} requires an active guarantee; ${id} is ${guarantee.status}`);
  }
  if (command === "move") {
    return moveGuarantee(snapshot, guarantee, requiredOption(options, "to", "move requires --to domain:<id>"));
  }
  if (command === "split") {
    return splitGuarantee(
      snapshot,
      guarantee,
      requiredOption(options, "into", "split requires --into <id,id>"),
      requiredDecision(options, "split"),
    );
  }
  return retireGuarantee(snapshot, guarantee, requiredDecision(options, "retire"));
}

function createGuarantee(snapshot, options) {
  const origin = requiredOption(options, "origin", "create guarantee requires --origin <origin>").toUpperCase();
  const classification = requiredOption(
    options,
    "classification",
    "create guarantee requires --classification invariant|acceptance-criterion",
  );
  const ownerDomain = requiredOption(options, "owner", "create guarantee requires --owner domain:<id>");
  const statement = requiredOption(options, "statement", "create guarantee requires --statement <text>");
  if (!/^[A-Z][A-Z0-9-]+$/.test(origin)) {
    throw new Error(
      `Invalid guarantee origin ${JSON.stringify(origin)}; --origin requires two or more characters matching [A-Z][A-Z0-9-]+`,
    );
  }
  const classificationPrefix =
    classification === "invariant" ? "INV" : classification === "acceptance-criterion" ? "AC" : null;
  if (!classificationPrefix) throw new Error(`Invalid guarantee classification ${JSON.stringify(classification)}`);
  requireDomain(snapshot, ownerDomain);

  const prefix = `${origin}-${classificationPrefix}-`;
  // Creation must be safe to retry: an explicit --id is refused once taken, and
  // without one an identical active guarantee is refused unless the caller
  // asks for a duplicate.
  if (options.id !== undefined) {
    if (!new RegExp(`^${prefix}[0-9]{2,}$`).test(options.id)) {
      throw new CliUsageError(
        `Invalid guarantee ID ${JSON.stringify(options.id)}; with --origin ${origin} and --classification ${classification}, --id must be ${prefix}<NN> (for example ${prefix}01)`,
      );
    }
    if (snapshot.nodes.some((node) => node.id === options.id)) {
      throw new CliUsageError(`Guarantee ${options.id} already exists`, {
        nextAction: `If an earlier create of ${options.id} succeeded, keep it; otherwise pass an unused --id and retry.`,
      });
    }
  } else if (!options["allow-duplicate"]) {
    const duplicate = snapshot.nodes.find(
      (node) =>
        node.kind === "Guarantee" &&
        node.status === "active" &&
        node.ownerDomain === ownerDomain &&
        node.classification === classification &&
        node.statement === statement,
    );
    if (duplicate) {
      throw new CliUsageError(
        `Active guarantee ${duplicate.id} already has this owner, classification, and statement; nothing was created`,
        {
          nextAction: `Keep ${duplicate.id} if an earlier create succeeded; pass --allow-duplicate to create another anyway.`,
        },
      );
    }
  }
  const serial =
    Math.max(
      0,
      ...snapshot.nodes.flatMap(({ id }) => {
        const match = id.match(new RegExp(`^${prefix}(\\d+)$`));
        return match ? [Number(match[1])] : [];
      }),
    ) + 1;
  const id = options.id ?? `${prefix}${String(serial).padStart(2, "0")}`;
  const fileName = `${id.toLowerCase()}.yaml`;
  const model = requireModel(snapshot);
  const guarantee = {
    schemaVersion: "1",
    kind: "Guarantee",
    id,
    model: model.id,
    ownerDomain,
    classification,
    statement,
    status: "active",
  };
  return {
    operation: "create guarantee",
    affectedIds: [id],
    replacements: [
      { path: `model/guarantees/${fileName}`, value: guarantee },
      updateDomainGuarantees(snapshot, ownerDomain, (ids) => [...ids, id]),
    ],
  };
}

function moveGuarantee(snapshot, guarantee, destinationDomain) {
  requireDomain(snapshot, destinationDomain);
  if (guarantee.ownerDomain === destinationDomain)
    throw new Error(`${guarantee.id} is already owned by ${destinationDomain}`);
  const previousOwner = guarantee.ownerDomain;
  // ownershipHistory lists former owning Domains only (model-reference.md), so
  // an owner that regains the guarantee leaves the history again.
  const updated = {
    ...guarantee,
    ownerDomain: destinationDomain,
    ownershipHistory: [...new Set([...(guarantee.ownershipHistory ?? []), previousOwner])].filter(
      (domainId) => domainId !== destinationDomain,
    ),
  };
  return {
    operation: "move guarantee",
    affectedIds: [guarantee.id],
    replacements: [
      { path: snapshot.canonicalPaths[guarantee.id], value: updated },
      updateDomainGuarantees(snapshot, previousOwner, (ids) => ids.filter((id) => id !== guarantee.id)),
      updateDomainGuarantees(snapshot, destinationDomain, (ids) => [...ids, guarantee.id]),
    ],
  };
}

function splitGuarantee(snapshot, guarantee, into, lifecycleDecision) {
  const successors = into
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (successors.length === 0 || new Set(successors).size !== successors.length) {
    throw new Error("split requires one or more distinct successor guarantee IDs");
  }
  for (const successorId of successors) {
    if (successorId === guarantee.id) throw new Error("split successor cannot be the source guarantee");
    const successor = requireGuarantee(snapshot, successorId);
    if (successor.status !== "active") throw new Error(`split successor must be active: ${successorId}`);
  }
  return {
    operation: "split guarantee",
    affectedIds: [guarantee.id, ...successors],
    replacements: [
      {
        path: snapshot.canonicalPaths[guarantee.id],
        value: { ...guarantee, status: "split", successors, lifecycleDecision },
      },
    ],
  };
}

function retireGuarantee(snapshot, guarantee, lifecycleDecision) {
  return {
    operation: "retire guarantee",
    affectedIds: [guarantee.id],
    replacements: [
      {
        path: snapshot.canonicalPaths[guarantee.id],
        value: { ...guarantee, status: "retired", lifecycleDecision },
      },
    ],
  };
}

function updateDomainGuarantees(snapshot, domainId, update) {
  const domain = requireDomain(snapshot, domainId);
  return {
    path: snapshot.canonicalPaths[domainId],
    value: { ...domain, guarantees: update(domain.guarantees ?? []) },
  };
}

function requireModel(snapshot) {
  const models = snapshot.nodes.filter((node) => node.kind === "Model");
  if (models.length !== 1) throw new Error(`Expected one Model node, found ${models.length}`);
  return models[0];
}

function requireGuarantee(snapshot, id) {
  const node = snapshot.nodes.find((candidate) => candidate.id === id);
  if (!node || node.kind !== "Guarantee") throw new Error(`Unknown guarantee ${id}`);
  return node;
}

function requireDomain(snapshot, id) {
  const node = snapshot.nodes.find((candidate) => candidate.id === id);
  if (!node || node.kind !== "Domain") throw new Error(unknownDomainMessage(snapshot, id));
  return node;
}

function requiredOption(options, name, message) {
  if (!options[name]) throw new Error(message);
  return options[name];
}

function requiredDecision(options, command) {
  const decision = requiredOption(options, "decision", `${command} requires --decision ADR-NNN`);
  if (!/^ADR-[0-9]{3}$/.test(decision)) {
    throw new CliUsageError(
      `Invalid --decision ${JSON.stringify(decision)}; expected ADR-NNN with three digits (for example ADR-001)`,
    );
  }
  return decision;
}

function refreshDerivedOutput(root) {
  writeModelOverview(root);
  writeModelGraph(root);
  renderModelGraphSvg(root);
}

// Render the canonical SVG via a child process (the WASM renderer is async;
// this keeps the init path synchronous, mirroring the operation runner).
function renderModelGraphSvg(root) {
  const result = spawnSync(
    process.execPath,
    [path.join(frameworkRoot, "scripts", "generate-graph-svg.mjs"), "--root", root],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    throw new Error(`Failed to render the model graph SVG: ${(result.stderr || result.error?.message || "").trim()}`);
  }
}

function writeYaml(filePath, value) {
  writeFileSync(filePath, stringify(value));
}

/**
 * Publish a staged init into an existing empty destination by moving its
 * entries, keeping the destination directory itself (and every process whose
 * working directory it is) intact. model/ moves first: renaming a non-empty
 * directory onto the one a concurrent init already published fails, which
 * makes it the claim. product.yaml moves last, so an interrupted move never
 * leaves a directory with the shape of a product root. A failure after the
 * claim removes the entries this call already moved.
 * @param {string} stagingRoot - Fully built staging directory.
 * @param {string} destination - Existing empty destination directory.
 * @returns {string[]} The entry names moved into the destination.
 */
function moveStagedEntries(stagingRoot, destination) {
  const staged = readdirSync(stagingRoot);
  const order = [
    "model",
    ...staged.filter((entry) => entry !== "model" && entry !== "product.yaml").sort(),
    "product.yaml",
  ];
  const moved = [];
  try {
    for (const entry of order) {
      renameSync(path.join(stagingRoot, entry), path.join(destination, entry));
      moved.push(entry);
    }
  } catch (error) {
    removeEntries(destination, moved);
    throw error;
  }
  return moved;
}

function removeEntries(directory, entries) {
  for (const entry of entries) rmSync(path.join(directory, entry), { recursive: true, force: true });
}

/**
 * Write the repository config for a freshly published product root unless one
 * already exists; see writeInitConfigIfAbsent for location and concurrency.
 * @param {string} destination - Absolute path of the freshly published product root.
 * @returns {{configPath: string, repositoryRoot: string, created: boolean}} Where the config lives and whether it was created.
 */
function writeConfigIfAbsent(destination) {
  // Outside Git an ancestor config marks the repository root, so init keeps
  // that config instead of writing a second one inside the destination.
  const repositoryRoot = resolveRepositoryRoot(destination);
  const relativeProductRoot = path.relative(repositoryRoot, destination).split(path.sep).join("/");
  // Without .git or an ancestor config the repository root falls back to the
  // destination itself, which makes the relative path empty; "." keeps
  // productRoot a valid non-empty string that still resolves to the same directory.
  return writeInitConfigIfAbsent(repositoryRoot, relativeProductRoot === "" ? "." : relativeProductRoot);
}

function nextActionFor(args) {
  const command = args[0] === "-v" ? "--version" : args[0];
  if (topLevelCommands.includes(command)) {
    return `Run ddduck ${command} --help, correct the input, and retry.`;
  }
  return "Run ddduck --help, choose a command, and retry.";
}
