# Architecture

ddduck keeps product facts separate from framework contracts. Canonical product YAML is the
source of truth. Schemas, policies, validation, generation, and query code interpret that source;
they do not become product nodes. Generated views flow outward and are never canonical input.

```mermaid
flowchart LR
  subgraph Product[Selected product root]
    Source[product.yaml and model YAML]
    Decisions[decisions]
    Derived[generated views]
  end
  subgraph Framework[ddduck framework]
    Resolver[Root and config resolution]
    Schemas[Schemas and policies]
    Check[Validation]
    Generate[Generators]
    Query[JSON query and diff]
  end
  Resolver --> Source
  Source --> Check
  Decisions --> Check
  Schemas --> Check
  Check --> Generate
  Generate --> Derived
  Source --> Query
  Decisions --> Query
```

Every product-facing command first resolves one product root. Writing commands then go through
the staged mutation runner under the operation lock; read commands validate in place and refuse
a root that a mutation holds or left half finished. The sections below follow that order.

## Where commands look

`--root` always wins, and so does a configured `productRoot`. A root selected either way only has
to be a directory holding a `product.yaml` file: an unsupported `schemaVersion` or a wrong `kind`
is reported by the command's own validation, not by the resolver. Without `--root`, ddduck walks
upward from the current directory for an enclosing product root, which must have the full shape
(a ddduck `product.yaml` beside a `model/` directory). Inside Git the walk stops at the
repository root, the nearest ancestor holding `.git`. Outside Git it continues to the filesystem
root, and the nearest ancestor holding a config file acts as the repository root. The repository
config, then discovery, are consulted only when no enclosing root is found. The ordered rules,
the config locations, and the discovery exclusions are specified in
[Product root resolution](cli.md#product-root-resolution) and
[Repository configuration](cli.md#repository-configuration); this diagram shows how they fit
together.

```mermaid
flowchart TD
  Start([ddduck command]) --> HasRoot{--root given?}
  HasRoot -->|yes| Selected{Directory holds product.yaml?}
  HasRoot -->|no| Walk[Walk up from the current directory]
  Walk -->|enclosing product root found| Use[Use that root]
  Walk -->|none| Repo[Repository root: nearest .git ancestor; outside Git, nearest ancestor with a config file]
  Repo --> Cfg{Config files at the repository root}
  Cfg -->|more than one| ErrMany[Error: multiple configuration files, exit 1]
  Cfg -->|exactly one| Selected
  Cfg -->|none| Scan[Discover product.yaml candidates under the repository]
  Scan -->|one primary| Use
  Scan -->|several primary| ErrAmb[Error: multiple product roots, candidates listed, exit 1]
  Scan -->|no primary, one example enclosing the current directory| Use
  Scan -->|none usable| ErrNone[Error: no product root found, exit 1]
  Selected -->|yes| Use
  Selected -->|no| ErrSel[Error: product root is invalid, exit 1]
  Use --> Validate[Command validates the root and reports its own errors]
```

`init` resolves where to create a product instead: its destination argument, then the configured
`productRoot`, then `ddd/` under the current directory. When no repository config exists, it
writes one at the Git repository root, or inside the new product root outside Git. Outside Git the
nearest ancestor config counts as the repository config, exactly as in root resolution.

## Authoring and verification

After manual canonical YAML edits, authors run `ddduck generate`, then default `ddduck check`;
`ddduck check --source-only` is an optional diagnostic before generate. Default `check` verifies source and that
required generated views are fresh, so it cannot precede generation after a source edit.

```mermaid
flowchart LR
  Edit[Author canonical YAML] --> SourceCheck[Optional: ddduck check --source-only]
  SourceCheck -->|valid| Generate[ddduck generate]
  SourceCheck -->|invalid| Fix[Fix diagnostics]
  Generate --> FreshCheck[ddduck check]
  FreshCheck --> Views[Fresh Markdown and graph views]
  Fix --> Edit
```

## Staged lifecycle mutation

Every mutation of an existing product (`generate`, `create domain`, `create concept`,
`create use-case`, `create relationship`, `create interface`, `create guarantee`,
`move guarantee`, `split guarantee`, and `retire guarantee`) runs through one staged runner. It takes the operation lock, sweeps or
finishes state left by an interrupted operation, and copies only the canonical inputs into a
`.ddduck-operation-stage-*` directory inside the product root: `product.yaml`, `model/`,
`decisions/`, a repository config file at the product root, the Markdown the documentation-reference check reads, and
the files evidence anchors point to. It then applies the change, validates the complete staged
product, and regenerates and checks the four views there. `generate` is the same pipeline with an
empty change.

Guarantee mutations run against a contained staging copy. The CLI validates the complete staged
product and regenerated views before publication. A rejected operation publishes no intended
canonical or generated change. Once validation passes, the staging copy records a publish journal
(each target's before and after digest), and each file is published through a temporary file and a
rename, parents before children, so no file is ever left truncated. A publish that fails before
any target was written (every target still holds its before version) is rolled back: the staging
copy is discarded and the command fails with nothing published. If some targets were written
before the process died or failed, the failing command says the files may be partly published and
names the kept staging copy, and the next mutation (for example `ddduck generate`) rolls the
journaled publish forward from the already-validated staged bytes before doing its own work. That
mutation reports the files it finished in its result's `recovered` list and on standard error. A
journal whose changed targets all hold their before version again (for example after
`git restore`) is discarded instead, so a deliberate revert is never undone. Roll-forward refuses,
and writes nothing, when a target matches neither its recorded before nor after version, so a
hand edit made after the interruption is never overwritten. This is crash recovery, not a database
transaction: readers that race a publish can still observe a partly published snapshot.

```mermaid
flowchart LR
  Cmd[generate, create domain/concept/use-case/relationship/interface/guarantee, move, split, or retire] --> Lock[Acquire or reclaim the operation lock]
  Lock --> Sweep[Sweep leftovers; discard an unwritten journaled publish, roll a partly written one forward and report it]
  Sweep --> Stage[Stage the canonical inputs]
  Stage --> Transform[Apply the change]
  Transform --> Validate[Schemas, references, lifecycle, policies, documentation references]
  Validate -->|valid| Gen[Regenerate and check the four views]
  Gen --> Journal[Write the publish journal]
  Journal --> Publish[Publish by temporary file and rename, parents first]
  Publish --> Release[Delete staging, release the lock, report the result]
  Publish -->|fails before any target is written| Rollback[Discard staging, release the lock, exit 1: nothing published]
  Publish -->|fails after some targets are written| Keep[Keep the journaled staging, release the lock, exit 1: run ddduck generate to finish]
  Validate -->|invalid| Discard[Discard staging, release the lock, exit 1]
  Init[init: no lock, no existing product] --> InitStage[Build root in .ddduck-init-stage-*]
  InitStage --> InitGen[Generate the four views]
  InitGen --> InitPublish[Publish by one rename, or in place for the current directory]
  InitPublish --> InitConfig[Write the repository config if none exists]
```

Publication order is `product.yaml`, then Domain files, then the other model files, then the
generated views. The staged model decides which SVG graph views exist, so a view the product
still holds but the staged model no longer calls for (a removed domain's view) is journaled and
published as a removal, after the writes. A publish that fails part-way keeps its journaled staging directory, while the
lock is still released, so the next mutation can finish it.

`init` does not use this runner, because there is no product to lock yet. It builds the new root
in a `.ddduck-init-stage-*` directory beside the destination, generates its views there, and
publishes it with one rename. The exception is a destination that is the current directory
(`ddduck init .`), which is filled in place so the invoking shell keeps a live directory. The next
`init` of the same destination removes staging left by an `init` whose process has exited.

## The operation lock

`.ddduck-operation.lock` records the PID of the mutation that holds it. The file is written under
a `.ddduck-operation.lock.<pid>.pending` name and linked into place, so a lock never exists
without its owner. On filesystems without hard links (exFAT, FAT, many SMB and FUSE mounts) the
link fails with `ENOTSUP`, `EPERM`, `ENOSYS` or `EXDEV`, and the lock is instead created
exclusively and its PID written and synced right after. An ownerless lock or claim younger than a
few seconds therefore counts as busy (exit 2, "another process is still writing its owner"), not as
debris: its owner may still be writing it, which also covers ddduck 0.6.0 and older, which write
the PID after creating the file. The Archify installation and export locks follow the same rules.
A second mutation that finds a dead owner, or an ownerless lock older than that grace period,
takes it over through the `.ddduck-operation.reclaim` claim and prints one
`Reclaimed interrupted ddduck operation state in <root>: <entries>` line on standard error. A PID
that answers as belonging to another user is treated as reused, and therefore dead, when the lock
file itself belongs to the current user.

```mermaid
stateDiagram
  [*] --> Idle
  Idle --> Locked: mutation writes .ddduck-operation.lock
  Locked --> Staged: copy canonical inputs to .ddduck-operation-stage-*
  Staged --> Idle: validation fails; discard staging, release lock
  Staged --> Publishing: validation passes; write publish journal
  Publishing --> Idle: all targets published; delete staging, release lock
  Publishing --> Idle: publish fails before any target is written; discard staging, release lock
  Publishing --> Journaled: publish fails after some targets are written; keep staging, release lock
  Locked --> Leftover: process dies
  Staged --> Leftover: process dies
  Publishing --> Leftover: process dies; journal remains
  Journaled --> Idle: next mutation rolls the publish forward and reports it as recovered
  Journaled --> Idle: changed targets all reverted to their before version; next mutation discards the journal
  Leftover --> Idle: next mutation reclaims the lock and sweeps, discards or rolls forward
  Journaled --> Refused: a target matches neither recorded version
  Leftover --> Refused: a target matches neither recorded version
  Refused --> Idle: reconcile by hand, delete the staging directory, run generate
  note right of Locked: check, query and diff exit 2 (busy, retryable)
  note right of Leftover: check, query and diff exit 1 until a mutation reclaims
```

`check`, `diff`, and every `query` take no lock. They refuse a lock held by a live process with
the busy diagnostic and exit 2, the only retryable failure. They refuse leftover state (a dead or
ownerless lock, a reclaim claim, or a staging directory) with exit 1, naming `ddduck generate` as
the reclaim. That includes `check --source-only`. A mutation that finds its own lock removed or
replaced when it finishes leaves the other lock alone and prints a warning instead of failing. The
[troubleshooting guide](troubleshooting.md) lists each of these messages with its remedy.

## Query boundary

Queries are read-only and always emit exactly one JSON document (`--json` is accepted as a
no-op). Each response conforms to the [query response contract](cli.md#query-response-contract).
A context query returns selected canonical records,
direct touching edges, one-hop summaries for unselected neighbors, and a source digest. The
source digest covers the canonical node YAML sources only — `product.yaml` and the files under
`model/` — so decision records under `decisions/` are outside its scope. It does
not recursively expand context or write canonical or generated files. `diff` reads two roots
through the same boundary and writes nothing.

```mermaid
sequenceDiagram
  participant Caller
  participant CLI as ddduck query
  participant Product as Canonical product root
  Caller->>CLI: query context --id ... --root ... --json
  CLI->>Product: Refuse a busy or interrupted root
  CLI->>Product: Validate, load and resolve the selected source
  CLI-->>Caller: Selected records, edges, summaries, digest
  Note over CLI,Caller: No source or generated output is written
```

## Commands outside the product model

Three commands act on the repository or the installation, not on a product root:

- `ddduck update` updates the executing CLI only when it is the npm global installation, and
  verifies the result by running the updated CLI ([update](cli.md#update)).
- `ddduck install skill` installs nothing itself: it prints and, after confirmation, runs the
  pinned `skills` CLI, which owns the installed layout
  ([Install an agent skill](cli.md#install-an-agent-skill)).
- The experimental Archify commands install a SHA-256-verified runtime under
  `.ddduck/tools/archify/` and export a static atlas from a validated product. They have their own
  PID locks, `.ddduck/tools/.archify-install.lock` for installation and `<output>.lock` for
  export, which are reclaimed from a dead owner the same way as the operation lock
  ([the Archify integration guide](archify.md)).
