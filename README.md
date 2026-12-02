# ddduck

ddduck defines a small, machine-readable product-spec format. The framework keeps
schemas, validators, policies, and generators separate from each consumer product.

Start with [the getting-started guide](docs/getting-started.md) for a working first product.
For an unsettled product question or a proposed change, use the optional
[definition-to-planning workflow](docs/definition-workflow.md) and reuse your existing brief.
Then use [the model guide](docs/model.md), [the model reference](docs/model-reference.md),
[the CLI reference](docs/cli.md), and [the architecture guide](docs/architecture.md) as needed.

## Model graph

Every product renders to deterministic, verified SVG views of its model. The
domain map draws one box per domain and one arrow per direction between two
domains, counting the relationships it groups. Each domain also gets its own
view: its concepts, the concepts of other domains they relate to, and every
relationship either way. `ddduck generate` writes them, and `ddduck check`
fails when one is stale. This framework's own domain map:

![ddduck domain map: the framework's Domains, their concept and guarantee counts, and the relationships between them](https://raw.githubusercontent.com/diegomarino/ddduck/main/docs/ddd/generated/graph/domain-map.svg)

Each domain view is in
[`docs/ddd/generated/graph/domains/`](docs/ddd/generated/graph/domains/), for
example the
[Metamodel view](https://raw.githubusercontent.com/diegomarino/ddduck/main/docs/ddd/generated/graph/domains/metamodel.svg).

[Explore the model atlas](https://diegomarino.github.io/ddduck/) for a grouped
complete view, Model/sublevel diagrams and individual Domain views with the
Archify viewer. GitHub Pages rebuilds this atlas from canonical source on pushes
to `main`.

## Product layout

A consumer product owns one product root. Documentation-centric repositories can use `docs/ddd/`;
small or dedicated product repositories can use `ddd/`:

```text
docs/ddd/
  product.yaml
  model/
    domains/
    concepts/
    relationships/
    use-cases/
    interfaces/
    guarantees/
  decisions/
  generated/
    docs/
    graph/
```

`product.yaml` and files under `model/` are canonical source. `generated/` is derived
output: never edit it by hand.

The repository configuration lives outside the product root, in one config file at the
repository root. When none exists, `ddduck init` writes a commented `ddduck.config.jsonc`
(or `.config/ddduck.jsonc` when `.config/` exists); outside Git it goes inside the new
product root instead. This framework repository stores its own model in `docs/ddd/` and
records that selection in its [`ddduck.config.jsonc`](ddduck.config.jsonc):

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

The locations, formats and options are documented in
[Repository configuration](docs/cli.md#repository-configuration).

## Authoring

```bash
npm install -g ddduck   # requires Node.js 22 or newer
ddduck init             # create a product root (ddd/ by default) and the repository config
ddduck generate         # after editing canonical YAML: validate it and refresh the views
ddduck check            # validate source and view freshness; suitable for CI
```

`init` prompts for editable defaults; scripts use `ddduck init ddd --id model:<slug> --yes`.
Without `--root`, commands resolve the product root automatically (see
[Product root resolution](docs/cli.md#product-root-resolution)). The
[getting-started guide](docs/getting-started.md) builds a first product step by step.

## Agent skill

Install the evidence-backed model maintenance skill in a consumer repository:

```bash
ddduck install skill
```

`--repo` defaults to the nearest Git repository root, or the current directory outside Git. ddduck installs nothing itself: it prints the exact
`npx --yes '--package=skills@1.9.1' -- skills add <ddduck-package>/skills --skill '*' -y`
command it will run, asks `[y/n]`, and
delegates the installation to the [`skills`](https://www.npmjs.com/package/skills) CLI, which
supports 79 agent hosts. Pass `--yes` to skip the confirmation in CI or when an agent runs the
command. See [the CLI reference](docs/cli.md#install-an-agent-skill) for the delegated flags,
exit statuses, host invocation, and plan-only behavior.

## Product queries

The bounded read API — `ddduck query node|neighbors|impact|anchors|spec|context` — emits JSON
only (`--json` is optional and a no-op) and never writes source or generated output. Default
queries expose only active Guarantees; pass `--history` to read a retired or split Guarantee's
historical record instead of its lifecycle redirect. The full query table and response contract
live in [the CLI reference](docs/cli.md#queries).

### Bounded context packs

`ddduck query context` is the agent-facing bounded read for an explicit selection: full
canonical records for the selected IDs, every direct edge that touches them, one-hop perimeter
summaries, and a SHA-256 `sourceDigest` identifying the source snapshot — authoritative only
for reads that did not race a mutation. Its boundaries and refusal rules are documented in
[the CLI reference](docs/cli.md#queries); responses conform to
[`schemas/context-pack.schema.json`](schemas/context-pack.schema.json).

## Contributing

Maintainers and contributors: see [the development guide](https://github.com/diegomarino/ddduck/blob/main/docs/development.md).
