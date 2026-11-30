/**
 * The --help text for every ddduck command surface. Help is declared as data
 * (one entry per command, optional per-subject variants) and rendered by a
 * single dependency-free formatter, so the overview, the per-command pages and
 * the focused subject pages (`ddduck create domain --help`) always agree.
 *
 * Every command page states the same operational contract: what it writes,
 * what it prints, its JSON behavior, and its exit statuses (0 success, 1
 * failure, 2 retryable busy product root). Output is plain text wrapped to a
 * fixed width so it reads the same in a terminal, a pipe, and an agent log.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { skillsPackageSpecifier } from "./skill-delegation.mjs";

const WIDTH = 80;
const DOCS_URL = "https://github.com/diegomarino/ddduck/blob/main/docs/cli.md";
const TROUBLESHOOTING_URL = "https://github.com/diegomarino/ddduck/blob/main/docs/troubleshooting.md";

const ROOT_OPTION = ["--root <dir>", "Product root (default: resolved automatically)"];
const JSON_OPTION = ["--json", "Emit one JSON object instead of text"];
const BUSY_EXIT = ["2", "product root busy: a running ddduck operation holds its lock (retryable)"];
const MUTATION_CONTRACT = {
  output: "one text result with affected IDs, root, canonical paths, and generated paths.",
  json: "--json emits the same result as one JSON object.",
  exit: [["0", "published"], ["1", "any other failure; no intended product changes are made"], BUSY_EXIT],
};

const COMMANDS = {
  "--version": {
    summary: "Print the installed ddduck version.",
    usage: ["ddduck --version [--json]", "ddduck -v [--json]"],
    options: [["--json", "Emit one object with name and version"]],
    notes: ["No product root is resolved and no product is read."],
    writes: "nothing.",
    output: "one text line naming the package and its installed version.",
    json: "--json emits one object with name and version.",
    exit: [
      ["0", "success"],
      ["1", "invalid input"],
    ],
    examples: ["ddduck --version"],
  },
  init: {
    brief: "Create a new product model",
    summary: "Create a new product model: product.yaml, model/, decisions/, and generated views.",
    usage: ["ddduck init [product-root] [--name <name>] [--id model:<slug>] [--yes] [--json]"],
    options: [
      ["product-root", "Empty directory to create (default: config productRoot, else ./ddd)"],
      ["--name <name>", "Display name (default: repository directory name, or the --id slug)"],
      ["--id model:<id>", "Root Model ID (default: model:<normalized-name>)"],
      ["--yes", "Accept defaults without prompting; required with --json or without a terminal"],
      JSON_OPTION,
    ],
    notes: [
      "Prompts for name, Model ID, and product root; Enter accepts each value and Ctrl+C cancels without creating files. Explicit arguments skip their prompts.",
      "Never overwrites a non-empty destination.",
    ],
    writes:
      "product.yaml, model/, decisions/, and generated views inside the product root; a commented repository config (.config/ddduck.jsonc when .config/ exists, else ddduck.config.jsonc) at the repository root if none exists, or inside the new product root outside Git when no ancestor holds one.",
    output:
      "a summary with full paths, Model ID, config location when created, the next command, and a recommendation to install the coding-agent skill.",
    json: "--json emits the same result as one JSON object.",
    exit: [
      ["0", "created"],
      ["1", "invalid input or non-empty product root"],
      ["130", "cancelled at a prompt (Ctrl+C or closed input); nothing was created"],
    ],
    examples: ["ddduck init", "ddduck init specs --name 'Reading Room' --id model:library --yes"],
  },
  check: {
    brief: "Validate the source and the generated views",
    summary: "Validate the product source and confirm the generated views are fresh.",
    usage: [
      "ddduck check [--root <dir>] [--base <dir>] [--docs-root <dir> ...] [--docs-exclude <dir> ...] [--source-only]",
    ],
    options: [
      ROOT_OPTION,
      ["--base <dir>", "Previous product root; also check historical Guarantee retention"],
      ["--docs-root <dir>", "Scan this directory for doc references instead of the product root (repeatable)"],
      ["--docs-exclude <dir>", "Skip this subtree in the doc-reference scan (repeatable)"],
      ["--source-only", "Skip the generated-view freshness check"],
    ],
    writes: "nothing.",
    output: "none on standard output; when --root is omitted, one standard-error note names the validated root.",
    json: "unavailable; --json is not accepted.",
    exit: [
      ["0", "valid and fresh"],
      ["1", "invalid source, stale views, leftover interrupted-operation state, or invalid input"],
      BUSY_EXIT,
    ],
    examples: [
      "ddduck check",
      "ddduck check --base ../previous/ddd",
      "ddduck check --docs-root . --docs-exclude examples",
    ],
  },
  generate: {
    brief: "Regenerate the docs and graph views",
    summary: "Regenerate the docs and graph views after validating the source.",
    usage: ["ddduck generate [--root <dir>] [--json]"],
    options: [ROOT_OPTION, JSON_OPTION],
    writes: "all required generated docs and graph views, after staged validation.",
    output: "one text result with the root and refreshed generated paths.",
    json: "--json emits the same result as one JSON object.",
    exit: MUTATION_CONTRACT.exit,
    examples: ["ddduck generate"],
  },
  query: {
    brief: "Ask the model a read-only question (JSON)",
    summary: "Answer a read-only question about the model as one JSON document.",
    usage: ["ddduck query <node|neighbors|impact|anchors|spec|context> [options]"],
    subjectLabel: "Operations",
    options: [ROOT_OPTION, ["--json", "Accepted for compatibility; output is always JSON"]],
    writes: "nothing.",
    output: "exactly one JSON query document.",
    json: "output is always JSON; --json is accepted and has no effect.",
    exit: [["0", "resolved"], ["1", "invalid input, product, or selection"], BUSY_EXIT],
    examples: ["ddduck query spec", "ddduck query impact --id concept:book"],
    subjects: {
      node: {
        summary: "The full canonical node and its product-relative source path.",
        usage: ["ddduck query node --id <model-node-id> [--root <dir>] [--history] [--json]"],
        options: [["--id <model-node-id>", "Node to read (required)"], historyOption()],
        examples: ["ddduck query node --id concept:book"],
      },
      neighbors: {
        summary: "Incoming and outgoing edges, deterministically sorted.",
        usage: ["ddduck query neighbors --id <model-node-id> [--root <dir>] [--history] [--json]"],
        options: [["--id <model-node-id>", "Node to inspect (required)"], historyOption()],
        examples: ["ddduck query neighbors --id concept:book"],
      },
      impact: {
        summary: "Reverse impact closure over ownership and behavioral references.",
        usage: [
          "ddduck query impact --id <model-node-id> [--root <dir>] [--history] [--include-relationships] [--json]",
        ],
        options: [
          ["--id <model-node-id>", "Node whose dependents to find (required)"],
          historyOption(),
          ["--include-relationships", "Also walk Relationship edges backwards"],
        ],
        examples: ["ddduck query impact --id concept:book"],
      },
      anchors: {
        summary: "Evidence, reachable decisions, policies, and view freshness.",
        usage: ["ddduck query anchors --id <model-node-id> [--root <dir>] [--history] [--json]"],
        options: [["--id <model-node-id>", "Node to inspect (required)"], historyOption()],
        examples: ["ddduck query anchors --id concept:book"],
      },
      spec: {
        summary: "Root, domains, view freshness, and verification commands.",
        usage: ["ddduck query spec [--id <model-id>] [--root <dir>] [--history] [--json]"],
        options: [["--id <model-id>", "Model to describe (default: the root Model)"], historyOption()],
        examples: ["ddduck query spec"],
      },
      context: {
        summary: "Selected records, touching edges, one-hop summaries, and source digest.",
        usage: ["ddduck query context --id <model-node-id> [--id <model-node-id> ...] [--root <dir>] [--json]"],
        options: [["--id <model-node-id>", "Node to select (required; repeatable, distinct IDs)"]],
        notes: ["--history is not accepted."],
        examples: ["ddduck query context --id concept:book"],
      },
    },
  },
  diff: {
    brief: "Compare with a previous version by stable ID",
    summary: "Compare this product with a previous version of the same Model by stable ID.",
    usage: ["ddduck diff --base <dir> [--root <dir>] [--json]"],
    options: [["--base <dir>", "Previous product root to compare against (required)"], ROOT_OPTION, JSON_OPTION],
    notes: [
      "Each root is validated independently; generated views may be absent or stale.",
      "Compares canonical YAML only; the result needs human interpretation and is not an approval.",
    ],
    writes: "nothing.",
    output: "added, removed, changed, and relocated canonical records, with source digests and explicit exclusions.",
    json: "--json emits one ModelDiff document.",
    exit: [
      ["0", "comparison completed, including when differences exist"],
      ["1", "invalid input or source, interrupted state, or different Model IDs"],
      BUSY_EXIT,
    ],
    examples: ["ddduck diff --base ../previous/ddd"],
  },
  install: {
    brief: "Install the agent skill or the Archify runtime",
    summary: "Install the coding-agent skill, or the optional Archify runtime.",
    usage: [
      "ddduck install skill [--repo <dir>] [--yes]",
      "ddduck install archify [--repo <dir>] [--yes] [--version <integration-version>]",
    ],
    subjectLabel: "Subjects",
    options: [
      ["--repo <dir>", "Repository to install into (default: nearest Git root, else current directory)"],
      ["--yes", "Skip the confirmation prompt"],
    ],
    writes:
      "skill: delegates to the skills CLI, which owns its installation state. archify: a verified runtime and lock in .ddduck/tools/archify.",
    output:
      "skill: the delegated command, then its streamed output. archify: the qualified version and the next export command.",
    json: "unavailable; --json is not accepted.",
    exit: [
      ["0", "installed"],
      ["1", "confirmation declined (nothing installed), invalid input, or npx could not start"],
      ["*", "otherwise, the exit status of the delegated command"],
    ],
    examples: ["ddduck install skill", "ddduck install archify --yes"],
    subjects: {
      skill: {
        summary: "Install the bundled coding-agent skills into a repository.",
        usage: ["ddduck install skill [--repo <dir>] [--yes]"],
        notes: [
          `Runs, in --repo: npx --yes '--package=${skillsPackageSpecifier}' -- skills add <ddduck>/skills --skill '*' -y`,
        ],
        writes: "nothing directly; the delegated skills CLI owns its installation state.",
        output: "the delegated command, then its streamed output.",
        examples: ["ddduck install skill"],
      },
      archify: {
        summary: "Install the experimental Archify runtime used by ddduck export archify.",
        usage: ["ddduck install archify [--repo <dir>] [--yes] [--version <integration-version>]"],
        options: [["--version <version>", "Integration version to install (only the qualified one is accepted)"]],
        notes: [
          "Downloads a pinned source and verifies every file's SHA-256. Re-running repairs the qualified version; there are no automatic upgrades.",
        ],
        writes: "a verified repository-local runtime and lock in .ddduck/tools/archify.",
        output: "the qualified version and the next export command.",
        exit: [
          ["0", "installed or repaired"],
          ["1", "confirmation declined, invalid input, or download or verification failure"],
        ],
        examples: ["ddduck install archify --yes"],
      },
    },
  },
  export: {
    brief: "Export an HTML atlas of the model",
    summary: "Export an HTML atlas of the model with Archify (experimental).",
    usage: ["ddduck export archify [--root <dir>] [--out <dir>] [--open] [--json]"],
    options: [
      ROOT_OPTION,
      ["--out <dir>", "Output directory (default: .ddduck/exports/archify in the product root)"],
      ["--open", "Open the atlas in the default browser"],
      JSON_OPTION,
    ],
    notes: ["Requires ddduck install archify. A missing runtime is reported; nothing is downloaded."],
    writes:
      "a staged HTML atlas with complete, Model/sublevel, and Domain views; source and generated views are unchanged.",
    output: "the atlas path.",
    json: "--json emits one result with root, output, index, and integration identity.",
    exit: [["0", "exported"], ["1", "missing or corrupt runtime, invalid source, or output failure"], BUSY_EXIT],
    examples: ["ddduck export archify --open"],
  },
  doctor: {
    brief: "Check the Archify installation",
    summary: "Report whether the Archify runtime is installed and intact.",
    usage: ["ddduck doctor archify [--repo <dir>] [--json]"],
    options: [
      ["--repo <dir>", "Repository to check (default: enclosing repository)"],
      ["--json", "Emit one status object"],
    ],
    notes: ["Checks offline, without loading the runtime."],
    writes: "nothing.",
    output: "installation status, expected integration and upstream revision, and a repair command when needed.",
    json: "--json emits one status object with integration identity and runtime path.",
    exit: [
      ["0", "ready"],
      ["1", "missing, corrupted, incompatible, or invalid input"],
    ],
    examples: ["ddduck doctor archify"],
  },
  update: {
    brief: "Update this global ddduck installation",
    summary: "Update this global ddduck installation through npm.",
    usage: ["ddduck update [--yes]"],
    options: [["--yes", "Skip the confirmation of the exact npm command"]],
    notes: [
      "Shows the installed and latest stable versions and never downgrades a newer installation.",
      "Only updates the npm global installation that is running; local dependencies and npm-linked checkouts are updated with their own package manager or Git.",
    ],
    writes: "the global ddduck installation, through npm, using its verified prefix and the displayed version.",
    output:
      "an already-current notice, or the verified new version and a reminder to refresh the agent skill separately.",
    json: "unavailable; --json is not accepted.",
    exit: [
      ["0", "already current, or updated and verified"],
      ["1", "declined, unsupported installation or version, npm failure, or failed verification"],
    ],
    examples: ["ddduck update --yes"],
  },
  create: {
    brief: "Add a domain, concept, guarantee, or another model node",
    summary: "Add a domain, concept, use case, relationship, interface, or guarantee to the model.",
    usage: [
      "ddduck create domain --id domain:<slug> --name <text> --purpose <text> [options]",
      "ddduck create concept --id concept:<slug> --owner domain:<slug> --name <text> --purpose <text> [options]",
      "ddduck create use-case --file <yaml-file> [options]",
      "ddduck create relationship --file <yaml-file> [options]",
      "ddduck create interface --file <yaml-file> [options]",
      "ddduck create guarantee --origin <origin> --classification <invariant|acceptance-criterion> --owner <domain-id> --statement <text> [options]",
    ],
    subjectLabel: "Kinds",
    options: [ROOT_OPTION, JSON_OPTION],
    writes: "the new node, its owning collection, and all generated views through staged publication.",
    ...MUTATION_CONTRACT,
    examples: ["ddduck create domain --id domain:catalog --name Catalog --purpose 'Organize the library catalog.'"],
    subjects: {
      domain: {
        summary: "Add a Domain to the Model.",
        usage: ["ddduck create domain --id domain:<slug> --name <text> --purpose <text> [--root <dir>] [--json]"],
        options: [
          ["--id domain:<slug>", "New Domain ID (required)"],
          ["--name <text>", "Display name (required)"],
          ["--purpose <text>", "What the Domain is for (required)"],
        ],
        examples: ["ddduck create domain --id domain:catalog --name Catalog --purpose 'Organize the library catalog.'"],
      },
      concept: {
        summary: "Add a Concept to an existing Domain.",
        usage: [
          "ddduck create concept --id concept:<slug> --owner domain:<slug> --name <text> --purpose <text> [--root <dir>] [--json]",
        ],
        options: [
          ["--id concept:<slug>", "New Concept ID (required)"],
          ["--owner domain:<slug>", "Owning Domain (required)"],
          ["--name <text>", "Display name (required)"],
          ["--purpose <text>", "What the Concept is for (required)"],
        ],
        examples: [
          "ddduck create concept --id concept:book --owner domain:catalog --name Book --purpose 'Identify a catalogued book.'",
        ],
      },
      "use-case": {
        summary: "Add a UseCase from a complete canonical YAML file.",
        usage: ["ddduck create use-case --file <yaml-file> [--root <dir>] [--json]"],
        options: [["--file <yaml-file>", "Complete UseCase mapping (required; read-only)"]],
        notes: ["Its model must match the product, and every referenced Guarantee and interface must already exist."],
        examples: ["ddduck create use-case --file use-case.yaml"],
      },
      relationship: {
        summary: "Add a Relationship from a complete canonical YAML file.",
        usage: ["ddduck create relationship --file <yaml-file> [--root <dir>] [--json]"],
        options: [["--file <yaml-file>", "Complete Relationship mapping (required; read-only)"]],
        notes: [
          "Its model must match the product, and its from, to, ownedBy, and Guarantee references must already exist; it is added to the Model's relationships list. Fields: docs/model-reference.md.",
        ],
        examples: ["ddduck create relationship --file relationship.yaml"],
      },
      interface: {
        summary: "Add a DomainInterface from a complete canonical YAML file.",
        usage: ["ddduck create interface --file <yaml-file> [--root <dir>] [--json]"],
        options: [["--file <yaml-file>", "Complete DomainInterface mapping (required; read-only)"]],
        notes: [
          "Its model must match the product, and its ownerDomain and Guarantee references must already exist; it is added to the owner Domain's interfaces list. Fields: docs/model-reference.md.",
        ],
        examples: ["ddduck create interface --file interface.yaml"],
      },
      guarantee: {
        summary: "Add a Guarantee; its ID is allocated automatically unless --id is given.",
        usage: [
          "ddduck create guarantee --origin <origin> --classification <invariant|acceptance-criterion> --owner <domain-id> --statement <text> [--id <guarantee-id>] [--allow-duplicate] [--root <dir>] [--json]",
        ],
        options: [
          ["--origin <origin>", "ID prefix, such as CAT (required)"],
          ["--classification <type>", "invariant or acceptance-criterion (required)"],
          ["--owner <domain-id>", "Owning Domain (required)"],
          ["--statement <text>", "The guaranteed behavior (required)"],
          ["--id <guarantee-id>", "Exact ID, such as CAT-INV-01; refused if it already exists"],
          ["--allow-duplicate", "Create even when an identical active Guarantee exists"],
        ],
        notes: [
          "Without --id, the ID is the next serial for the origin and classification, such as CAT-INV-01.",
          "Safe to retry: an existing --id, or without --id an active Guarantee with the same owner, classification, and statement, is refused and nothing is created.",
        ],
        examples: [
          "ddduck create guarantee --origin CAT --classification invariant --owner domain:catalog --statement 'A Book has a stable catalog identity.'",
        ],
      },
    },
  },
  move: {
    brief: "Move a guarantee to another domain",
    summary: "Move a Guarantee to another Domain.",
    usage: ["ddduck move guarantee <guarantee-id> --to <domain-id> [--root <dir>] [--json]"],
    options: [["--to <domain-id>", "Destination Domain (required)"], ROOT_OPTION, JSON_OPTION],
    notes: ["The Guarantee must be active; its previous owner is recorded in ownershipHistory."],
    writes: "the Guarantee, both affected Domains, and all generated views through staged publication.",
    ...MUTATION_CONTRACT,
    examples: ["ddduck move guarantee CAT-INV-01 --to domain:catalog"],
  },
  split: {
    brief: "Split a guarantee into successors (needs an ADR)",
    summary: "Split a Guarantee into successors, recorded by an ADR.",
    usage: [
      "ddduck split guarantee <guarantee-id> --into <successor-id,...> --decision ADR-NNN [--root <dir>] [--json]",
    ],
    options: [
      ["--into <id,id,...>", "One or more distinct active successor IDs (required)"],
      ["--decision ADR-NNN", "Registered decision that records the split (required)"],
      ROOT_OPTION,
      JSON_OPTION,
    ],
    notes: [
      "Refused while an active UseCase, DomainInterface, or Relationship still references the Guarantee.",
      "The decision is a decisions/ADR-NNN-<slug>.md file in the product root; docs/templates/decision-record.md is a template.",
    ],
    writes: "the source Guarantee's lifecycle state and all generated views through staged publication.",
    ...MUTATION_CONTRACT,
    examples: ["ddduck split guarantee CAT-INV-01 --into CAT-INV-02,CAT-INV-03 --decision ADR-001"],
  },
  retire: {
    brief: "Retire a guarantee (needs an ADR)",
    summary: "Retire a Guarantee, recorded by an ADR.",
    usage: ["ddduck retire guarantee <guarantee-id> --decision ADR-NNN [--root <dir>] [--json]"],
    options: [
      ["--decision ADR-NNN", "Registered decision that records the retirement (required)"],
      ROOT_OPTION,
      JSON_OPTION,
    ],
    notes: [
      "Refused while an active UseCase, DomainInterface, or Relationship still references the Guarantee.",
      "The decision is a decisions/ADR-NNN-<slug>.md file in the product root; docs/templates/decision-record.md is a template.",
    ],
    writes: "the Guarantee's lifecycle state and all generated views through staged publication.",
    ...MUTATION_CONTRACT,
    examples: ["ddduck retire guarantee CAT-INV-01 --decision ADR-001"],
  },
  "audit-fr-to-code": {
    program: "audit-fr-to-code",
    summary: "Verify an FR-to-code audit record against its pinned source checkouts.",
    usage: ["audit-fr-to-code --input <audit.yaml> --source-root <source-id>=<checkout> [--source-root ...] --json"],
    options: [
      ["--input <audit.yaml>", "Audit record to verify (required)"],
      ["--source-root <id>=<dir>", "Local Git checkout for a declared source (repeatable)"],
      ["--json", "Required; the report is always JSON"],
    ],
    writes: "nothing.",
    output: "one JSON report.",
    json: "--json is required.",
    exit: [
      ["0", "report written"],
      ["1", "invalid input, record, or source checkout"],
    ],
  },
};

/** Shared --history option row. */
function historyOption() {
  return ["--history", "Resolve split or retired Guarantees to their historical contract"];
}

const OVERVIEW_GROUPS = [
  ["Get started", ["init", "install"]],
  ["Validate and build", ["check", "generate", "diff"]],
  ["Read the model", ["query"]],
  ["Edit the model", ["create", "move", "split", "retire"]],
  ["Archify, optional and experimental", ["export", "doctor"]],
  ["Maintenance", ["update"]],
];

/** Commands whose page is about one fixed subject word (`export archify`). */
const OVERVIEW_NAMES = { export: "export archify", doctor: "doctor archify" };

/**
 * Render the --help text for one command, or the top-level overview.
 * @param {string} [command] - Command name; unknown or absent yields the overview.
 * @param {string} [subject] - Optional subject (create kind, query operation, install target) to focus the help.
 * @returns {string} The help text, newline-terminated.
 */
export function renderHelp(command, subject) {
  const entry = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
  if (!entry) return renderOverview();
  const focused = entry.subjects && Object.hasOwn(entry.subjects, subject) ? entry.subjects[subject] : undefined;
  return renderCommand(command, entry, focused);
}

function renderOverview() {
  const { version, description } = packageIdentity();
  const names = OVERVIEW_GROUPS.flatMap(([, commands]) => commands.map((name) => OVERVIEW_NAMES[name] ?? name));
  const nameWidth = Math.max(...names.map((name) => name.length)) + 2;
  const out = [...wrap(`ddduck ${version}: ${description}.`, WIDTH), "", "Usage: ddduck <command> [options]"];
  for (const [title, commands] of OVERVIEW_GROUPS) {
    out.push("", `${title}:`);
    for (const name of commands) {
      out.push(...columns(OVERVIEW_NAMES[name] ?? name, COMMANDS[name].brief, nameWidth));
    }
  }
  out.push(
    "",
    "Common options:",
    ...optionRows([
      ROOT_OPTION,
      ["--json", "Emit one JSON object, where supported"],
      ["-h, --help", "Show help; works after any command or subject"],
      ["-v, --version", "Print the installed version"],
    ]),
    "",
    ...section("Product root", [
      "When --root is omitted, ddduck resolves the product root from the working directory and the repository config; see Product root resolution in the docs below.",
    ]),
    "",
    ...section("Exit status", [
      "0 success (and --help), 1 failure, 2 product root busy (retryable). Errors print a Next: line with a safe next step.",
    ]),
    "",
    "Typical flow: ddduck init, edit model/, ddduck generate, ddduck check.",
    "Run `ddduck <command> --help` for command details.",
    `Docs: ${DOCS_URL}`,
    "Troubleshooting:",
    `  ${TROUBLESHOOTING_URL}`,
  );
  return finish(out);
}

function renderCommand(command, entry, focused) {
  const page = focused
    ? { ...entry, ...focused, options: [...(focused.options ?? []), ...(entry.options ?? [])], subjects: undefined }
    : entry;
  const out = [];
  if (page.usage.length === 1) {
    out.push(...wrapUsage(page.usage[0], "Usage: "));
  } else {
    out.push("Usage:");
    for (const usage of page.usage) out.push(...wrapUsage(usage, "  "));
  }
  out.push("", ...wrap(page.summary, WIDTH));
  if (page.subjects) {
    const names = Object.keys(page.subjects);
    const width = Math.max(...names.map((name) => name.length)) + 2;
    out.push("", `${page.subjectLabel}:`);
    for (const name of names) out.push(...columns(name, stripPeriod(page.subjects[name].summary), width));
  }
  if (page.options?.length) out.push("", "Options:", ...optionRows(page.options));
  if (page.notes?.length) out.push("", "Notes:", ...page.notes.flatMap((note) => wrap(note, WIDTH, "    ", "  - ")));
  out.push("", ...field("Writes", page.writes), ...field("Output", page.output), ...field("JSON", page.json));
  const codeWidth = Math.max(3, ...page.exit.map(([code]) => code.length + 2));
  out.push("Exit status:", ...page.exit.flatMap(([code, meaning]) => columns(code, meaning, codeWidth)));
  if (page.examples?.length) {
    out.push("", page.examples.length === 1 ? "Example:" : "Examples:");
    for (const example of page.examples) out.push(...wrapUsage(example, "  "));
  }
  if (page.subjects) {
    const program = page.program ?? "ddduck";
    const label = page.subjectLabel.toLowerCase().replace(/s$/, "");
    out.push("", `Run \`${program} ${command} <${label}> --help\` for one ${label}'s options.`);
  }
  return finish(out);
}

/** A labeled one-paragraph field: `Writes: text`, continuation lines aligned under the text. */
function field(label, text) {
  const head = `${label}:`.padEnd(8);
  return wrap(text, WIDTH, " ".repeat(head.length), head);
}

/** A titled paragraph section. */
function section(title, paragraphs) {
  return [`${title}:`, ...paragraphs.flatMap((paragraph) => wrap(paragraph, WIDTH, "  "))];
}

/** Two-column option rows, with the description column aligned across the block. */
function optionRows(rows) {
  const widest = Math.max(...rows.map(([flag]) => flag.length));
  return rows.flatMap(([flag, meaning]) => columns(flag, meaning, Math.min(widest, 24) + 2));
}

/** One indented `name  description` row; a name wider than the column puts the text on the next line. */
function columns(name, text, nameWidth) {
  const indent = " ".repeat(2 + nameWidth);
  if (name.length + 2 > nameWidth) return [`  ${name}`, ...wrap(text, WIDTH, indent)];
  return wrap(text, WIDTH, indent, `  ${name.padEnd(nameWidth)}`);
}

/**
 * Wrap a command line, continuing with a deeper indent. Optional groups
 * (`[--yes]`), option/value pairs (`--name <text>`), and quoted strings are
 * never split across lines.
 */
function wrapUsage(line, prefix) {
  const tokens = line.match(USAGE_TOKEN) ?? [];
  return wrapWords(tokens, WIDTH, `${" ".repeat(prefix.length)}    `, prefix);
}

const USAGE_TOKEN = /\[[^\]]*\](?: \.\.\.)?|'[^']*'|--[\w-]+(?:[ =](?:<[^>]*>\S*|'[^']*'|[^\s[\]'-]\S*))?|\S+/g;

/**
 * Greedy word wrap. Words longer than the line are kept whole rather than split.
 * @param {string} text - Text to wrap; whitespace runs collapse to one space.
 * @param {number} width - Maximum line width.
 * @param {string} [indent] - Prefix for continuation lines.
 * @param {string} [firstIndent] - Prefix for the first line.
 * @returns {string[]} The wrapped lines.
 */
function wrap(text, width, indent = "", firstIndent = indent) {
  return wrapWords(text.split(/\s+/).filter(Boolean), width, indent, firstIndent);
}

/** Greedy wrap over pre-split words; see wrap. */
function wrapWords(words, width, indent = "", firstIndent = indent) {
  const lines = [];
  let line = firstIndent;
  let empty = true;
  for (const word of words) {
    if (!empty && line.length + 1 + word.length > width) {
      lines.push(line);
      line = indent + word;
    } else {
      line += empty ? word : ` ${word}`;
    }
    empty = false;
  }
  lines.push(line);
  return lines;
}

function stripPeriod(text) {
  return text.replace(/\.$/, "");
}

function finish(lines) {
  return `${lines.map((line) => line.trimEnd()).join("\n")}\n`;
}

let identity;
function packageIdentity() {
  identity ??= JSON.parse(
    readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "package.json"), "utf8"),
  );
  return { version: identity.version, description: identity.description.replace(/\.$/, "") };
}
