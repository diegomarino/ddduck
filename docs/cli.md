# CLI reference

`ddduck` operates on a selected product root. Run `ddduck` (or `ddduck --help`), or pass `--help` (alias `-h`) anywhere
after a command name (including `ddduck <command> <subcommand> --help`) or just before it (`ddduck --help init`), for the built-in help:
`ddduck --help` lists every command by task, and each command page shows its usage, options, and
what it writes, prints, emits as JSON, and exits with. Option values may be written as `--option value` or `--option=value`; a value that begins
with `--` must use the `--option=value` form. Every command rejects unknown options, duplicate
options, missing option values, and unexpected positional arguments. Expected failures write a
concise diagnostic (multi-error validation reports keep one line per error) plus a safe next
action to standard error and exit nonzero; errors without a specific next action fall back to a
command-specific hint. Help exits zero. Exit codes are part of the contract: the one retryable
failure — a busy product root, whose operation lock is held by a running process — exits 2, so
retry logic never has to string-match standard error; every other failure exits 1. The
[troubleshooting guide](troubleshooting.md) lists each common error with its cause and fix.

This package is published to npm as `ddduck`; install the CLI globally with `npm install -g ddduck`
(see [the getting-started guide](getting-started.md#install-ddduck)).

## `--version`

```text
ddduck --version [--json]
ddduck -v [--json]
```

| Option   | Default | Meaning                                        |
| -------- | ------- | ---------------------------------------------- |
| `--json` | false   | Emit one JSON object instead of the text line. |

`--version` (alias `-v`) prints the installed package name and version taken from the package's
own `package.json`, as one text line — `ddduck <version>` — or, with `--json`, one object:
`{"name":"ddduck","version":"<version>"}`. It resolves no product root and reads no product, so
it is the cheapest way to confirm that a candidate executable really is ddduck and which version
is installed. `ddduck --version --help` prints the flag's contract like every other command.
Exit status: 0 on success or help; 1 on invalid input (an unknown option, for example). The
retryable busy exit 2 cannot occur, because no product root is touched.

## Product root resolution

Product-facing commands accept `--root <product-root>`. When `--root` is omitted, ddduck resolves
the root in this order:

1. An enclosing product root found by walking upward from the current directory.
2. The repository config `productRoot` (see [Repository configuration](#repository-configuration)),
   when present and the current directory is not inside a product root.
3. A unique primary `product.yaml` candidate under the repository boundary.
4. A relevant example candidate only when no primary candidate exists.

Discovery admits a candidate by shape — a ddduck `product.yaml` with a sibling `model/`
directory — not by full validation, so a broken product still resolves and the command's own
validation reports its errors. A root you select — `--root` or the config `productRoot` — needs
only a `product.yaml` file, so an unsupported `schemaVersion` (for example a model written for a
newer ddduck) or a wrong `kind` is reported by the command's own validation, not by the resolver.
Discovery excludes `.git/`, `.ddduck/`, `node_modules/`,
`generated/`, `.superpowers/`, `.worktrees/`, `.ddduck-init-stage-*` staging left by an
interrupted `init` (the next `init` of the same destination sweeps that debris; staging for
other destinations is never touched), and test fixtures. Multiple
viable primary roots
fail and ask for `--root`, listing every candidate and flagging any that fail validation; the
resolver never uses an arbitrary first match. The
[architecture guide](architecture.md#where-commands-look) draws the whole decision.

### Repository configuration

A repository default lives in one config file at the repository root (the nearest ancestor
containing `.git`; without one, the nearest ancestor of the current directory that holds a
config file). Outside Git the upward walk for an enclosing product root also continues to the
filesystem root, so rootless commands work from any directory inside the product tree. ddduck
looks for these
locations, in this documented order:

1. `.config/ddduck.json`, `.config/ddduck.jsonc`, `.config/ddduck.yaml`, `.config/ddduck.yml`
2. `ddduck.config.json`, `ddduck.config.jsonc`, `ddduck.config.yaml`, `ddduck.config.yml`
3. `.ddduck/config.json`, `.ddduck/config.jsonc`, `.ddduck/config.yaml`, `.ddduck/config.yml`

At most one may exist. Several config files are an error that lists every one of them in
the order above; ddduck never picks the first silently. `.json` is strict JSON, `.jsonc`
allows comments and trailing commas, and `.yaml`/`.yml` is strict YAML with unique keys.
Every format has the same content and validation; errors name the actual file. ADR-009
records these choices.

```jsonc
{
  // Configuration format version. Must be "1".
  "schemaVersion": "1",
  // Default product root, relative to the repository root. --root always overrides it.
  "productRoot": "docs/ddd",
  // Extra directory names every ddduck scanner skips.
  "ignore": ["vendor", "target", "build", "dist", "__pycache__"],
}
```

`ignore` lists extra directory names (basenames only, no globs) that
every ddduck scanner skips, in addition to the always-skipped dot-directories
and `node_modules`. Omit the key to accept the defaults shown above; set it to
`[]` to skip nothing beyond the built-in defaults. `--root` overrides `productRoot`, but
`ignore` still applies, so an invalid or conflicting config still fails a command that scans.

When no config exists, `ddduck init` writes a commented JSONC template that documents every
option: `.config/ddduck.jsonc` when the repository already has a `.config/` directory,
otherwise `ddduck.config.jsonc`. It never creates `.ddduck/` only for configuration. `init`
reports the write in its result (`config: <path> (created)` in text, `configPath` in
`--json`; omitted when a config pre-existed). Without an enclosing `.git` or an ancestor
config, the file lives inside the new product root with `"productRoot": "."`. Outside Git,
`init` run from any subdirectory uses the nearest ancestor config like every other command:
its `productRoot` is the default destination, and no second config is written. When a config already exists and
selects a different product root, `init` prints a standard-error note that the repository
default still selects that other root.

## Common behavior

Product writes are `init`, `generate`, `create`, `move`, `split`, and `retire`; successful
mutations regenerate all required views. `check`, `diff`, and every `query` are read-only. A successful
`check` writes nothing to standard output; when `--root` was omitted, it prints one standard-error
note naming the validated root so an implicitly resolved (for example config-pinned) root is never
validated invisibly. Successful product mutations print one concise result line, or one JSON result
object when `--json` is available.

Command help includes minimal examples. For one kind or operation's options, use
`ddduck create domain --help` or `ddduck query node --help`; these keep the same operational and
JSON contracts.

## `update`

```text
ddduck update [--yes]
```

Updates the executing CLI only when it is the actual npm global installation. It resolves
the global prefix and package directory through npm, refuses a linked checkout or a different
installation, and reads the latest stable release version from the configured npm registry.
The target is the executing CLI, not a dependency discovered in the current directory:
running the global executable updates the global package even inside a project with a local
ddduck dependency; running that local dependency refuses the update.
It displays the installed and available versions, leaves an equal or newer installed release
alone, and prints the exact command before asking `[y/n]`. `--yes` skips this confirmation;
closed input declines it. `--json` and `--force` are not accepted.

The installation command pins the verified prefix and displayed version, requires compatible
Node.js engines, and disables npm's configured force override. After npm succeeds, the command
executes the updated package's CLI with `--version --json` and verifies its package name and
version. Only then does it report success and remind you to refresh project skills separately
with `ddduck install skill`. It does not modify product models or install agent skills.

Global stable releases are supported on macOS and Linux. Local dependencies, linked checkouts,
other installation methods, and prerelease builds should be updated through their package
manager or Git. A failed installation may require repairing the global package with npm;
the command does not attempt an automatic rollback.

Exit status is 0 when already current/newer or after a verified update; 1 on invalid input,
unsupported installation/version, declined confirmation, npm failure, or failed verification.

## `init`

```text
ddduck init [product-root] [--name <name>] [--id model:<slug>] [--yes] [--json]
```

| Option or argument | Required       | Default                                        | Meaning                                                                     |
| ------------------ | -------------- | ---------------------------------------------- | --------------------------------------------------------------------------- |
| `product-root`     | no             | config, then `ddd/` directory                  | Empty directory to create as the product root.                              |
| `--name`           | no             | repository directory name, or explicit ID slug | Product display name.                                                       |
| `--id`             | no             | `model:<normalized-name>`                      | Root Model ID, matching `model:<lowercase-slug>`.                           |
| `--yes`            | for automation | false                                          | Accept defaults without prompting; never overwrite a non-empty destination. |
| `--json`           | no             | false                                          | Emit one JSON result object instead of text.                                |

In an interactive terminal, `init` pre-fills editable product name, Model ID, and destination
answers. Enter accepts the value; Ctrl+C or closed input cancels before any filesystem write.
Explicit arguments skip their prompts. Editing the name changes the proposed ID unless
`--id` was supplied. The destination affects storage only, never product identity.

Without `--name`, the name comes from the explicit ID slug or the repository directory name
(the current directory outside Git). ID inference lowercases the name, removes diacritics,
replaces runs of other characters with hyphens, and removes leading/trailing hyphens.
An unusable inferred ID fails with an instruction to supply `--id`.

`--yes` is required without an interactive terminal and with `--json`, including when all
values are explicit. Existing scripts using `init --id` must add `--yes`. For example:

```bash
ddduck init --yes
ddduck init specs --name "Reading Room" --id model:library --yes --json
```

`init` writes the canonical directory layout, `product.yaml`, and the fresh generated views
(`generated/docs/model-overview.md`, `generated/graph/model-graph.json`,
`generated/graph/model-graph.ndjson`, and the domain map `generated/graph/domain-map.svg`; a new
product has no domains, so no domain views yet). It refuses a
non-empty destination, including an already initialized product; the refusal names where the
destination came from (the config `productRoot` or the `ddd/` default), and interactively an
occupied directory answer is flagged and asked again. An empty destination that is
the current directory (`ddduck init .`) is filled in place, so the shell stays in a live
directory; any other destination is published by one rename. Product files live inside
the destination (`ddd/` by default). When no repository config exists, `init` writes one as
described in [Repository configuration](#repository-configuration); existing configuration
is preserved. `--force` is not supported.

On success it reports the Model ID, normalized root, full created paths, configuration
location when created, a next command to regenerate views after manual edits, and a strong recommendation for coding agents to
install the ddduck skill for model authoring and maintenance. The printed
`ddduck install skill` command detects the repository root from the working directory,
or uses the working directory outside Git; installation is a separate explicit action.
Use `--repo <repository-root>` to choose another installation target.
With `--json`, it emits the unchanged object containing
`operation`, `root`, `affectedIds`, `canonicalPaths`, and `generatedPaths`. On failure it exits
nonzero without reporting success: 1 for invalid input or a non-empty destination, and 130 when
a prompt is cancelled (Ctrl+C or closed input), with nothing created.

## `check`

```text
ddduck check [--root <product-root>] [--base <previous-product-root>] \
  [--docs-root <docs-root> ...] [--docs-exclude <dir> ...] [--source-only]
```

| Option           | Default       | Meaning                                                                                                                   |
| ---------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `--root`         | resolved root | Product root to validate.                                                                                                 |
| `--base`         | none          | Previous product root used to check historical Guarantee retention.                                                       |
| `--docs-root`    | product root  | Directory scanned for documentation references; repeatable. Passing it replaces the default product-root scope.           |
| `--docs-exclude` | none          | Subtree skipped by the documentation-reference scan (for example nested example products); repeatable.                    |
| `--source-only`  | false         | Validate canonical source only; skip derived-view freshness checks and skip documentation references inside `generated/`. |

By default, `check` validates canonical source, then requires fresh generated Markdown and graph
views. Documentation references are validated only inside the product root; pass one or more
`--docs-root` directories to widen (and replace) that scope, and `--docs-exclude` to leave a
subtree out, mirroring the framework's own repository-wide gate
(`ddduck check --root docs/ddd --docs-root . --docs-exclude examples`). `--docs-exclude` scopes
`check` only: mutations (`generate`, `create`, `move`, `split`, `retire`) scan the product root and
honour only the config `ignore` list, so a missing-reference failure from a mutation names that
list, and one from `check` names both remedies. Each exclude is matched by its physical path as well
as its spelling, so a symlinked spelling such as `$PWD/notes` works; an exclude that does not exist
prints a warning on standard error. Documentation-reference scanning always skips the `docs/audits` and
`docs/superpowers` directories (paths relative to each scanned root). It writes nothing and keeps standard output empty on success; when `--root`
was omitted, one standard-error note names the validated root. It exits 2 for a busy root
(`.ddduck-operation.lock` held by a live ddduck operation — the retryable case), and 1 for
invalid source, stale views, invalid roots, invalid options, or leftover state from an
interrupted operation
(`.ddduck-operation.lock`, `.ddduck-operation.reclaim`, or `.ddduck-operation-stage-*` with no
live owning process); running any mutation, such as `ddduck generate`, reclaims that leftover
state.

A field the installed schemas do not define is reported by name — for example
`model/relationships/x.yaml: schema validation failed at /: unknown field "guarantees" (must NOT
have additional properties)` — because it usually means the model was written for a newer
ddduck ([ADR-005](ddd/decisions/ADR-005-model-format-evolution-and-additive-compatibility.md)). Whenever such a line is present, `check` and every command
that validates the product before writing end with
`Next: Remove or rename the unknown field "<field>" in the listed source files; if the model was
written for a newer ddduck, upgrade ddduck (installed: <version>) and retry.`, unless a
lifecycle-reference or retention blocker takes precedence.

## `generate`

```text
ddduck generate [--root <product-root>] [--json]
```

| Option   | Default       | Meaning                                                               |
| -------- | ------------- | --------------------------------------------------------------------- |
| `--root` | resolved root | Product root to validate and regenerate.                              |
| `--json` | false         | Emit one JSON mutation-result object instead of the text result line. |

`generate` validates canonical source before writing `generated/docs/model-overview.md`,
`generated/graph/model-graph.json`, `generated/graph/model-graph.ndjson`, and the SVG graph
views: `generated/graph/domain-map.svg` plus one `generated/graph/domains/<slug>.svg` per domain,
where the slug is the domain ID without its `domain:` prefix. It also removes graph views the
model no longer calls for: the view of a removed or renamed domain, and the single-graph
`generated/graph/model-graph.svg` that earlier versions wrote. A successful text result identifies
the root, canonical paths (none for generate), and generated paths, folding the domain views into
one `generated/graph/domains/*.svg (N)` entry; the JSON result lists every path, and a
`removedGeneratedPaths` field lists the views it removed. A `recovered`
field lists files finished from an interrupted publish (see
[Creating domains, concepts, use cases, relationships, and interfaces](#creating-domains-concepts-use-cases-relationships-and-interfaces)). It exits
nonzero without an intended product mutation if validation or contained-output checks fail.

## `diff`

```text
ddduck diff --base <previous-product-root> [--root <product-root>] [--json]
```

Compare two independently valid versions of the same Model by stable node ID. `--base` is
required and `--root` uses normal root resolution. Generated output may be absent or stale.
The command does not apply historical retention validation first: removing a Guarantee must
remain visible in the comparison even when a subsequent `check --base` rejects that removal.

The text report shows IDs, field changes, and path relocations. `--json` emits one
`ModelDiff` version `"1"` document conforming to `schemas/model-diff.schema.json`:

- `before` and `after` contain `modelId` and canonical `sourceDigest`.
- `added` and `removed` contain full records with their product-relative source paths.
- `changed` contains field changes keyed by escaped JSON Pointer paths. `beforePresent` and
  `afterPresent` distinguish absent fields from explicit null values.
- `relocated` records path changes without treating the same ID as a new record.
- `scope` is `canonical-yaml-only`; `excludedScopes` names decision content, evidence content,
  delivery artifacts, and runtime.

Object-key order, comments, and YAML formatting are not record differences. Array order is
preserved, so a reordered list is reported. Raw canonical-file changes still affect digests.
Neither the digests nor an empty comparison establish ADR/evidence freshness or semantic
equivalence. Source reads are not atomic snapshots; run comparisons while neither root is
being edited. Busy and interrupted roots are refused.

Exit 0 means comparison completed, including when changes exist; it is not an approval.
Exit 2 means busy, and exit 1 covers invalid or incompatible inputs. Use existing `impact`
and `neighbors` queries on both roots to inspect changed/removed context, then review meaning
and run historical retention checking separately.

## Creating domains, concepts, use cases, relationships, and interfaces

```text
ddduck create domain --id domain:<slug> --name <text> --purpose <text> [--root <product-root>] [--json]
ddduck create concept --id concept:<slug> --owner domain:<slug> --name <text> --purpose <text> [--root <product-root>] [--json]
ddduck create use-case --file <yaml-file> [--root <product-root>] [--json]
ddduck create relationship --file <yaml-file> [--root <product-root>] [--json]
ddduck create interface --file <yaml-file> [--root <product-root>] [--json]
```

Domain creation writes the node and adds its ID to the Model's `domains` list. Concept creation
writes the node and adds its ID to the owning Domain's `concepts` list. These forms require
every displayed field; they take model identity from the selected product.

Use-case creation reads a complete canonical `UseCase` YAML mapping. Its `model` must match
the selected product and all Guarantee/interface references must already resolve. It writes
the new node and adds its ID to the Model's `useCases` list without changing the input file.
An empty prerequisite or outcome list is allowed; the tool does not invent obligations.

Relationship and interface creation work the same way from a complete canonical `Relationship`
or `DomainInterface` mapping (fields in the [model reference](model-reference.md)). A
Relationship's `from`, `to`, `ownedBy`, and Guarantee references must resolve; it is added to the
Model's `relationships` list. A DomainInterface's `ownerDomain` must be an existing Domain; it is
added to that Domain's `interfaces` list. A diagnostic about the new record names the input file,
since the canonical file is never published on failure. `ddduck create` without a kind, or with
an unknown one, lists the supported kinds.

All five forms derive the destination filename from the validated ID. Duplicate IDs,
occupied canonical paths, unknown fields, invalid references, or validation/generation
failures reject the operation without intended publication. Successful operations update
the owning collection and generate all views through the existing staged mutation runner.
There is no overwrite mode. Existing YAML comments and unrelated parent fields are retained.
The result has `operation`, `root`, `affectedIds` (new node and parent), `canonicalPaths`, and
`generatedPaths`; append `--json` for one JSON document. A publication that fails before any file
is written is rolled back, and its `Next:` line says nothing was published. One that fails after
some files are written says they may be partly published and names the kept staging directory;
the next mutation rolls it forward, as described in the
[architecture guide](architecture.md#staged-lifecycle-mutation). That mutation's result then also
has `recovered`, a list of `{stage, canonicalPaths, generatedPaths}` objects naming the files it
finished (in `--json`, and as a `Finished the interrupted publish from <stage>: <paths>` line on
standard error). Every mutation's result can carry `recovered`; it is absent when nothing was
recovered.

## Guarantee mutations

All mutation results identify the selected root, affected Guarantee IDs, canonical paths, and
fresh generated paths. Append `--json` to any command below for one JSON result object.

### `create guarantee`

```text
ddduck create guarantee --origin <origin> --classification <invariant|acceptance-criterion> \
  --owner <domain-id> --statement <text> [--id <guarantee-id>] [--allow-duplicate] \
  [--root <product-root>] [--json]
```

`--origin`, `--classification`, `--owner`, and `--statement` are required. The root is resolved
through the common product-root rules. `create` allocates the next stable ID for the origin and
classification (or uses `--id`, which must be `<ORIGIN>-<INV|AC>-<NN>` for the given origin and
classification), writes its canonical Guarantee YAML, updates the owning Domain, and regenerates
views. It exits nonzero if the owner is unknown or any input or staged product is invalid.

Creation is safe to retry after an ambiguous result: an `--id` that already exists is refused,
and without `--id` an active Guarantee with the same owner, classification, and statement is
refused (nothing is created; the message names the existing ID). Pass `--allow-duplicate` to
create such a Guarantee anyway. A Guarantee created by mistake can only leave the model through
`retire` with a decision, so prefer `--id` in scripts.

### `move guarantee`

```text
ddduck move guarantee <guarantee-id> --to <domain-id> [--root <product-root>] [--json]
```

`<guarantee-id>` and `--to` are required. `move` requires an active Guarantee and an existing
destination Domain. It changes ownership, records the prior owner in `ownershipHistory`, updates
both Domain records, and regenerates views. It exits nonzero without an intended mutation when
the Guarantee is inactive, missing, already owned by the destination, or the staged product fails.

### `split guarantee`

```text
ddduck split guarantee <guarantee-id> --into <successor-id[,successor-id ...]> \
  --decision ADR-NNN [--root <product-root>] [--json]
```

`<guarantee-id>`, `--into`, and `--decision` are required. `--into` accepts one or more distinct
active successor IDs; the decision must resolve in the product decision registry.
`split` preserves the source ID, marks it `split`, records its successors and lifecycle decision,
then regenerates views. It exits nonzero without an intended mutation if an active UseCase,
DomainInterface, or Relationship would retain a reference to the non-effective Guarantee.

### `retire guarantee`

```text
ddduck retire guarantee <guarantee-id> --decision ADR-NNN [--root <product-root>] [--json]
```

`<guarantee-id>` and `--decision` are required. A registered decision is a
`decisions/ADR-NNN-<slug>.md` file in the product root; the package ships a starting point at
`docs/templates/decision-record.md`, and the missing-decision error prints its installed path.
`retire` requires an active Guarantee and a registered decision, marks the Guarantee `retired`, records `lifecycleDecision`, and regenerates
views. The same active UseCase, DomainInterface, and Relationship safety gate applies. Invalid input or a failed
staged validation exits nonzero without an intended mutation.

## Queries

Every query emits exactly one JSON document and writes no source or generated output. While a
live ddduck mutation holds `.ddduck-operation.lock`, queries and `check` fail with a busy
diagnostic (exit code 2, the retryable case) instead of reading a partially published snapshot.
Queries also refuse leftover state from an interrupted operation — the same
`.ddduck-operation.lock`, `.ddduck-operation.reclaim`, or `.ddduck-operation-stage-*` entries
`check` reports — with exit code 1 and the reclaim next action (run any mutation, such as
`ddduck generate`, to reclaim), because the snapshot may be partially published. A read racing the very start of a
mutation, before the lock exists, may still observe a partial snapshot, so `sourceDigest` is
authoritative only for reads that did not race a mutation. `sourceDigest` covers the canonical
node YAML sources only — `product.yaml` and the files under `model/` — not decision records:
editing a file under `decisions/` does not change the digest. JSON is
the only output format, so `--json` is optional and accepted as a no-op for compatibility. The
document contains `schemaVersion`, `query`, `rootModelId`, `result`, and
`diagnostics`. Every query root is resolved through the common product-root rules.
Non-context queries accept optional `--history`; without it, a split or retired
Guarantee resolves to its lifecycle redirect rather than its historical contract.

The [architecture guide](architecture.md#query-boundary) shows the read path, and
[the operation lock](architecture.md#the-operation-lock) explains when a query exits 2 or 1.

| Command                                                                                        | Required options | Result                                                                  |
| ---------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------- |
| `ddduck query node --id <id> [--root <root>] [--history] [--json]`                             | `--id`           | Full canonical node and product-relative source path.                   |
| `ddduck query neighbors --id <id> [--root <root>] [--history] [--json]`                        | `--id`           | Deterministically sorted incoming and outgoing edges.                   |
| `ddduck query impact --id <id> [--root <root>] [--history] [--include-relationships] [--json]` | `--id`           | Reverse impact closure over ownership and behavioral references.        |
| `ddduck query anchors --id <id> [--root <root>] [--history] [--json]`                          | `--id`           | Evidence, reachable decisions, policies, and view freshness.            |
| `ddduck query spec [--id <model-id>] [--root <root>] [--history] [--json]`                     | none             | Root, domains, view freshness, and verification commands.               |
| `ddduck query context --id <id> [--id <id> ...] [--root <root>] [--json]`                      | `--id`           | Selected records, touching edges, one-hop summaries, and source digest. |

`impact` also accepts `--include-relationships`, which additionally walks Relationship edges
backwards (`to` to `from`); those hits carry the edge's `relationshipType`, and the query
envelope records `includeRelationships: true`. It is opt-in because relationship direction
alone does not establish dependency. Other operations reject the flag.

`context` accepts one or more distinct, repeatable `--id` options; it rejects `--history`.
Its selected records are complete, while unselected endpoints appear only as one-hop summaries.
The command does not recursively expand the perimeter.

### Query response contract

`node`, `neighbors`, `impact`, `anchors`, and `spec` documents conform to
[`schemas/query-response.schema.json`](../schemas/query-response.schema.json), with one
`oneOf` branch per operation; `context` documents conform to
[`schemas/context-pack.schema.json`](../schemas/context-pack.schema.json). The envelope is
`{schemaVersion: "1", query: {operation, id, history}, rootModelId, result, diagnostics}`;
`impact` adds `query.includeRelationships: true` only when the flag was passed. `result` holds:

| Operation   | `result` keys                                                                                                    |
| ----------- | ---------------------------------------------------------------------------------------------------------------- |
| `node`      | `node`: the full canonical record plus its product-relative `sourcePath`.                                        |
| `neighbors` | `node` (summary), `incoming` and `outgoing`: arrays of `{edge, node}`, sorted by edge `id`.                      |
| `impact`    | `source` (summary), `impacts`: array of `{depth, edge, node}`, breadth first; `depth` 1 is a direct dependent.   |
| `anchors`   | `node`, `declaredAnchors`, `decisions`, `policies`, `generatedViews`, `verificationCommands`, `missingEvidence`. |
| `spec`      | `root` (full Model record), `ownedDomains` (summaries), `generatedViews`, `verificationCommands`.                |

A node summary is `{id, kind, name, sourcePath}`, with `name` null when the node declares
none. An `edge` is the same object as in `generated/graph/model-graph.json`:
`{id, from, to, kind, label, source, relationshipType, mode}`, where `kind` is `owns`,
`requires`, `preserves`, `establishes`, `uses`, `guarantees`, or `relationship`, and
`relationshipType`/`mode` are null except on `relationship` edges. Each `generatedViews` entry is
`{path, freshness}` with `freshness` `fresh` or `stale`: the model overview, the JSON and NDJSON
graph, the domain map and every domain view, then any graph view file the model no longer calls
for, reported `stale` (`ddduck generate` removes it). When the ID names a split or retired
Guarantee and `--history` was not passed, `node`, `neighbors`, `impact`, and `anchors` return
`result: {lifecycleRedirect: {id, status, lifecycleDecision, successors}}` instead.
`diagnostics` is reserved for non-fatal findings and is currently always empty.

## Install an agent skill

```text
ddduck install skill [--repo <repository-root>] [--yes]
```

`--repo` defaults to the nearest Git repository root, or the current directory outside Git. ddduck installs nothing itself: it delegates to the
[`skills`](https://www.npmjs.com/package/skills) CLI, which supports 79 agent hosts and owns the
installed layout and its own state. The command prints the exact command it will run, on its own
line, and then runs it in `--repo`:

```text
npx --yes '--package=skills@1.9.1' -- skills add <ddduck-package>/skills --skill '*' -y
```

The bundled skills directory is resolved inside the installed ddduck package
(`./node_modules/ddduck/skills` from a consumer repository, or the repository's own `skills/`
when the repository under analysis is ddduck itself). `--skill '*'` installs every bundled skill,
the absent `-g` keeps the install project-scoped, and `-y` answers the delegated CLI's own
prompts, because the command it applies has already been shown and confirmed here. `skills`
writes one canonical copy (by default `.agents/skills/<skill-name>/`) and symlinks it into the
agent directories that exist in the project.

`--package=` pins the delegated package to one exact version, so npx resolves that release from
the registry and never a later one; npx keeps no lockfile or integrity for it, so a version bump
is a reviewed ddduck change. The command also prints `skills CLI version: <version>` before the
confirmation, so whoever answers `[y/n]` knows which release will run. Without `--package=`, npx
resolves the bare name `skills` against `--repo`'s own `node_modules/.bin` first, so an unrelated
binary under that generic name — a sibling package hoisted to a monorepo root, for example —
would run instead of the CLI the printed command names. The `--` separator keeps npx from
reading the command word as a second package specifier.

Before running it, ddduck asks `[y/n]` on standard input. Only `y` or `Y` proceeds; any other
answer — including an empty line and a closed standard input — aborts, installs nothing, and
exits 1. `--yes` skips that confirmation and keeps the command usable in CI and by agents; the
command is still printed. The delegated command's output streams through unchanged and its exit
status is propagated. `--json` is not accepted.

Invoke the skill from the relevant host:

```text
Codex:  $update-ddduck-specs
Claude: /update-ddduck-specs
```

The skill defaults to plan-only; changing a product model requires explicit apply authorization.
Its workflow behavior is defined by the installed skill bundle (see its packaged
[canonical entrypoint](../skills/update-ddduck-specs/SKILL.md)).

## Optional Archify integration (experimental)

```text
ddduck install archify [--repo <repository-root>] [--yes] [--version <integration-version>]
ddduck doctor archify [--repo <repository-root>] [--json]
ddduck export archify [--root <product-root>] [--out <directory>] [--open] [--json]
```

These experimental commands install a verified Archify runtime, check it offline, and export
the product as a static atlas of diagrams. Their installation, recovery, export, and atlas
contracts are documented in [the Archify integration guide](archify.md).
