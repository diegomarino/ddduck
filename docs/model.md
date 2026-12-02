# Product model

ddduck models a product from canonical YAML. A product root contains one `product.yaml`,
its model nodes, decision records, and derived views. The root can live wherever the repository
chooses; `docs/ddd/` works well when the model is part of the repository's documentation, while
`ddd/` remains a compact default for a dedicated product root.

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
    docs/model-overview.md
    graph/model-graph.json
    graph/model-graph.ndjson
    graph/domain-map.svg
    graph/domains/<domain-slug>.svg
```

`product.yaml` and `model/**/*.yaml` are canonical. `generated/` is derived output and
must be regenerated through `ddduck generate` rather than edited directly.
The repository config file (for example `ddduck.config.jsonc`) may point commands at the selected
root, but it and `.ddduck/` are tool metadata, not product source.

## Graph views

Each SVG view answers one question and draws only what answers it. Guarantees, use cases, and
ownership edges are listed in `model-overview.md` and kept in the JSON/NDJSON graph instead.

- `domain-map.svg` shows which domains exist and how they depend on each other: one box per
  domain, with its concept, guarantee, and internal-relationship counts, and one arrow per
  direction between two domains. The arrow's number is how many relationships it groups. Each box
  links to its domain view when the SVG is opened directly.
- `domains/<domain-slug>.svg` shows what one domain contains and what it relates to: its concepts
  that take part in a relationship, drawn solid in the domain's color, and the concepts of other
  domains they relate to, drawn dashed in their own domain's color with that domain named under
  them. Every relationship touching the domain is drawn, in either direction, labelled with its
  type. The domain's most-related concept gets a heavier border; when every concept ties, none
  does. The header counts concepts, relationships, and guarantees. It sums the relationships per
  neighbouring domain (`Outgoing` / `Incoming`, the same numbers as the domain map), and it lists
  the concepts without relationships. When the domain relates to others only as a whole, through
  domain-level relationships, they are listed simply as `Concepts`. The legend shows this domain,
  then the related domains drawn.

Each domain keeps one pastel color in every view. Colors are assigned in sorted domain-ID order
from a fixed palette of eight, which repeats after the eighth domain.

## Nodes

Every canonical node declares a `schemaVersion`, `kind`, and `id`. The product root is the
one `Model` node; it does **not** declare `model`. Its `domains`, `useCases`,
`relationships`, and `decisions` list the owned top-level records. Every child node declares
`model` with that Model ID; domain-owned children also declare `ownerDomain`.

| Kind              | Purpose                                                               |
| ----------------- | --------------------------------------------------------------------- |
| `Domain`          | Owns concepts, interfaces, and guarantees.                            |
| `Concept`         | Names a domain-owned product idea.                                    |
| `Relationship`    | Records an explicit connection between canonical nodes.               |
| `UseCase`         | States a goal, its guarantee preconditions, outcomes, and interfaces. |
| `DomainInterface` | Declares a command or query boundary and its guarantees.              |
| `Guarantee`       | States an invariant or acceptance criterion with lifecycle state.     |

### Domain boundaries

A ddduck `Domain` owns a distinct product responsibility, expressed through its purpose,
Concepts, interfaces, and Guarantees. It does not automatically correspond to a DDD
subdomain (a part of the problem space), a bounded context (the scope of a particular model
and language), a package, or a deployable unit. Those boundaries may align when evidence
supports that choice; the node kind alone establishes none of them.

Choose boundaries from differences in meaning and responsibility, using concrete actor
scenarios and accepted obligations. Shared names do not establish shared meanings, and
separate packages or services do not establish separate product responsibilities. Keep
unresolved boundaries in the existing brief until there is enough evidence or an accepted
decision to model them.

### Guarantee lifecycle

Guarantee IDs are stable. An active Guarantee can be moved, split into existing active
successors, or retired only when an ADR authorizes that lifecycle transition. Use cases,
interfaces, and relationships cannot retain references to non-effective Guarantees.

```mermaid
flowchart LR
  Active -->|move; preserve ID and prior owner| Active
  Active -->|split; active successors and ADR-NNN| Split
  Active -->|retire; ADR-NNN| Retired
  Reference[Active UseCase, DomainInterface, and Relationship references] -. block .-> Split
  Reference -. block .-> Retired
```

### Boundary relationships

For a cross-domain `Relationship`, use `description` to explain what crosses the boundary
and `constraints` to state supported obligations or limits, including which party constrains
the other when known. Cite accepted decisions through `decisions` where appropriate.
The `from`/`to` direction and `ownedBy` record ownership do not by themselves establish
business authority or organizational influence. Keep unknown collaboration patterns in
the brief rather than guessing them from a call graph or relationship name.

### Relationship rules: constraints or guarantees

A `Relationship` can carry rules in two places:

- `constraints` is free text for the limits of that one connection: what crosses a
  boundary, which party constrains the other, what the relationship does not imply.
- `guarantees` lists Guarantee IDs for rules the product enforces and can show evidence
  for. Use it when the rule has code or tests behind it, or when several relationships
  share the rule.

A Relationship has a single `to`. When one field can point to different kinds of concept
(for example, a party that is either a person or an organization), model one Relationship
per target and record the shared rule once, as an invariant Guarantee that every sibling
lists in `guarantees`:

```yaml
# Fragment of model/relationships/party-is-person.yaml: other required fields omitted.
# The model reference shows a complete Relationship record.
kind: Relationship
id: rel:party-is-person
from: concept:party
to: concept:person
guarantees: [DEALS-INV-05] # A party references exactly one of a person or an organization.
```

`check` requires each listed Guarantee to exist and be active. The graph draws a
`guarantees` edge from the Relationship to each Guarantee, so `query impact` on the
Guarantee lists every relationship that depends on it. ddduck records the rule and its
evidence; whether the code honors "exactly one" stays the job of the code's own tests.
The [polymorphic references example](https://github.com/diegomarino/ddduck/tree/main/examples/polymorphic-references)
models an exactly-one field and an any-number field this way.

## Decisions and evidence

Decision records live in `decisions/` and use the `ADR-NNN-*.md` filename convention.
Nodes may cite decisions. Interfaces, UseCases, and Guarantees may also declare evidence
anchors with a product-relative path, anchor name, and role (`source`, `decision`, or
`verification`); `ddduck query anchors` reports which roles each of them still lacks. The checker rejects an
anchor that escapes the selected product root or does not resolve to a regular file.

## Derived views and validation

`ddduck generate --root <product-root>` creates the model overview and graph views. `ddduck
check --root <product-root>` validates schemas, node ownership, references, decisions,
Guarantee lifecycle, evidence anchors, global policies, and documentation references. With
`--base <previous-product-root>`, it also verifies that historical Guarantee IDs were not
silently removed.

Use [the model reference](model-reference.md) for fields and minimal YAML, and
[the CLI reference](cli.md) for exact commands and JSON query contracts.
