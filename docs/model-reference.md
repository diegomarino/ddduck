# Model reference

Canonical YAML uses schema version `"1"`. IDs are lowercase, hyphenated after their structural
prefix, except stable Guarantee IDs and decision IDs such as `ADR-001`. A Guarantee ID is keyed
to its classification: `<ORIGIN>-INV-<serial>` for an `invariant`, `<ORIGIN>-AC-<serial>` for an
`acceptance-criterion`.
The checker requires exactly one Model root.

## Model root

`product.yaml` is the only `Model` node. Unlike every child node, it has no `model` field.
Required fields are `schemaVersion`, `kind`, `id`, `name`, `purpose`, and `domains`. Optional
top-level fields include `nameStatus`, `useCases`, `relationships`, `decisions`, and `notes`.
`nameStatus` is a free-form string describing how settled the model name is (for example
`stable` or `provisional`); generated views show it only when it is declared.

```yaml
schemaVersion: "1"
kind: Model
id: model:<product-slug>
name: A product name
purpose: Define the product.
domains:
  - domain:<domain-slug>
useCases: []
decisions: []
```

## Child-node fields

All child nodes include `schemaVersion`, `kind`, `id`, and `model`. `model` must name the root
Model ID. `Domain`, `Concept`, and `DomainInterface` respectively use `domain:`, `concept:`, and
`interface:` IDs. A child owned by a Domain uses `ownerDomain`; the owning Domain must also list
the child in the matching collection. Each node lives in its own `.yaml` file directly under its
kind's directory (`model/domains/`, `model/concepts/`, and so on); the checker reports a `.yml` file
or a sub-directory there instead of skipping it.

### Domain

Required: `name`, `purpose`. Optional owned lists: `concepts`, `interfaces`, `guarantees`, and
`decisions`. A Domain file must be listed in the Model's `domains`; an unlisted one fails the check.

Optional `excludedConcepts` lists Concepts that are explicitly not owned here because another
Domain owns them. It is not an owned list: each ID must name an existing Concept whose
`ownerDomain` is a different Domain, and the generated overview shows the list under the Domain.

```yaml
schemaVersion: "1"
kind: Domain
id: domain:<domain-slug>
model: model:<product-slug>
name: A domain name
purpose: Describe the domain responsibility.
concepts: []
interfaces: []
guarantees: []
```

### Concept

Required: `ownerDomain`, `name`, `purpose`. Optional: `decisions`.

```yaml
schemaVersion: "1"
kind: Concept
id: concept:<concept-slug>
model: model:<product-slug>
ownerDomain: domain:<domain-slug>
name: A concept name
purpose: Describe the concept responsibility.
```

The records below are complete: with every `<placeholder>` replaced by a real value, each
passes `ddduck check`. Each file goes under the directory shown in its first comment, and the
Model or Domain list named next to each record must also list its ID. Records that reference a
Guarantee assume the active Guarantee shown under [Guarantee](#guarantee).

### Relationship

| Field              | Required | Meaning                                                                                 |
| ------------------ | -------- | --------------------------------------------------------------------------------------- |
| `from`, `to`       | yes      | IDs of the two canonical nodes it connects; the edge points from `from` to `to`.        |
| `relationshipType` | yes      | What `from` does with `to`, as a verb; see [the vocabulary](#relationship-vocabulary).  |
| `mode`             | yes      | The flow or mechanism through which the relationship acts; see the vocabulary.          |
| `ownedBy`          | yes      | The Domain ID that owns and maintains this record.                                      |
| `name`             | no       | A short descriptive label.                                                              |
| `description`      | no       | What crosses the connection.                                                            |
| `constraints`      | no       | Free-text limits of this one connection.                                                |
| `guarantees`       | no       | Active Guarantee IDs whose rule governs the relationship (drawn as `guarantees` edges). |
| `decisions`        | no       | Decision IDs that justify the relationship.                                             |

Both endpoints must exist; here they are two Concepts. List the Relationship's ID in
`product.yaml` under `relationships`.

```yaml
# model/relationships/<relationship-slug>.yaml
schemaVersion: "1"
kind: Relationship
id: rel:<relationship-slug>
model: model:<product-slug>
from: concept:<from-concept-slug>
to: concept:<to-concept-slug>
relationshipType: references
mode: ordinary-flow
ownedBy: domain:<domain-slug>
name: A relationship name
description: Describe what crosses the connection.
constraints:
  - State one limit of this connection.
guarantees:
  - <ORIGIN>-INV-<serial>
```

#### Relationship vocabulary

The schema accepts any non-empty string for `relationshipType` and `mode`; use these
recommended values so that relationships read the same way across products.

| `relationshipType` | Use when `from`...                                                           |
| ------------------ | ---------------------------------------------------------------------------- |
| `references`       | refers to a `to` record by identity, while the owner of `to` keeps its data. |
| `reads`            | reads `to`'s records or definitions without changing them.                   |
| `writes`           | creates or changes records whose rules `to` defines.                         |
| `validates`        | checks `to` and reports violations.                                          |
| `executes`         | runs logic whose meaning `to` owns.                                          |

Between two Concepts, a verb from the product's own language (for example `assigns`,
`targets`, or `about`) may replace `references` when it says more; state the meaning in
`description`.

| `mode`           | The relationship acts...                                              |
| ---------------- | --------------------------------------------------------------------- |
| `ordinary-flow`  | during the product's normal operation.                                |
| `exception-flow` | only during recovery, failure handling, or another non-ordinary flow. |
| `source-write`   | by writing canonical source.                                          |
| `source-read`    | by reading canonical source or the model graph, without writing.      |
| `derived-output` | by producing or presenting derived output, such as generated views.   |
| `verification`   | by running or applying checks and reporting diagnostics.              |

### UseCase

Required: `name`, `goal`, `preconditions`, and `success`. `preconditions.requires` is required;
`success` requires `preserves` and `establishes` lists. Optional: `interfaces` and evidence
anchors.

| Field                    | Required | Meaning                                                                       |
| ------------------------ | -------- | ----------------------------------------------------------------------------- |
| `name`, `goal`           | yes      | A short name and the actor's goal.                                            |
| `preconditions.requires` | yes      | Guarantee IDs that must already hold before the use case starts; may be `[]`. |
| `success.preserves`      | yes      | Guarantee IDs that still hold after success; may be `[]`.                     |
| `success.establishes`    | yes      | Guarantee IDs that success makes true; may be `[]`.                           |
| `interfaces`             | no       | DomainInterface IDs the use case goes through.                                |
| `evidence`               | no       | Evidence anchors (see below).                                                 |

Every referenced Guarantee must be active and every interface must exist. This file is a
valid input for `ddduck create use-case --file`, which adds its ID to `product.yaml#useCases`;
when written by hand, list it there yourself.

```yaml
# model/use-cases/<use-case-slug>.yaml
schemaVersion: "1"
kind: UseCase
id: use-case:<use-case-slug>
model: model:<product-slug>
name: A use case name
goal: Describe the actor's goal.
preconditions:
  requires: []
success:
  preserves:
    - <ORIGIN>-INV-<serial>
  establishes: []
interfaces:
  - interface:<interface-slug>
```

### DomainInterface

| Field           | Required | Meaning                                                             |
| --------------- | -------- | ------------------------------------------------------------------- |
| `ownerDomain`   | yes      | The owning Domain ID; that Domain must list the ID in `interfaces`. |
| `name`          | yes      | The command or query name.                                          |
| `operationKind` | yes      | `command` (changes state) or `query` (reads state).                 |
| `guarantees`    | no       | Active Guarantee IDs the boundary upholds.                          |
| `evidence`      | no       | Evidence anchors (see below).                                       |

```yaml
# model/interfaces/<interface-slug>.yaml (list it in the owning Domain's interfaces)
schemaVersion: "1"
kind: DomainInterface
id: interface:<interface-slug>
model: model:<product-slug>
ownerDomain: domain:<domain-slug>
name: An interface name
operationKind: command
guarantees:
  - <ORIGIN>-INV-<serial>
```

### Guarantee

| Field               | Required             | Meaning                                                                     |
| ------------------- | -------------------- | --------------------------------------------------------------------------- |
| `ownerDomain`       | yes                  | The owning Domain ID; that Domain must list the ID in `guarantees`.         |
| `classification`    | yes                  | `invariant` (always holds) or `acceptance-criterion` (a checkable outcome). |
| `statement`         | yes                  | The full normative text.                                                    |
| `status`            | yes                  | `active`, `split`, or `retired`.                                            |
| `lifecycleDecision` | for split or retired | The ADR that authorized the transition; forbidden while `active`.           |
| `successors`        | for split            | The active Guarantee IDs that replace a split Guarantee.                    |
| `ownershipHistory`  | no                   | Former owning Domains, recorded by `ddduck move guarantee`.                 |
| `name`              | no                   | A short descriptive title; existing Guarantees without one stay valid.      |
| `evidence`          | no                   | Evidence anchors (see below).                                               |

`ddduck create guarantee` allocates the ID and writes an active record:

```yaml
# model/guarantees/<origin>-inv-<serial>.yaml
schemaVersion: "1"
kind: Guarantee
id: <ORIGIN>-INV-<serial>
model: model:<product-slug>
ownerDomain: domain:<domain-slug>
classification: invariant
statement: State the rule the product enforces.
status: active
```

`ddduck retire guarantee <guarantee-id> --decision ADR-NNN` keeps the ID and records the
decision, which must exist as `decisions/ADR-NNN-<slug>.md`. It refuses while an active
UseCase, DomainInterface, or Relationship still references the Guarantee, so this retired
record is a second Guarantee that nothing references:

```yaml
# model/guarantees/<origin>-inv-<other-serial>.yaml after retirement
schemaVersion: "1"
kind: Guarantee
id: <ORIGIN>-INV-<other-serial>
model: model:<product-slug>
ownerDomain: domain:<domain-slug>
classification: invariant
statement: State a rule that no longer applies.
status: retired
lifecycleDecision: ADR-NNN
```

A split Guarantee has `status: split`, the same `lifecycleDecision`, and `successors`
naming its active replacements; only a split Guarantee may carry `successors`.

### Evidence anchors

Evidence anchors contain a product-relative `path`, `anchor`, and `role` (`source`, `decision`,
or `verification`). The path must resolve to a regular file inside the selected product root.
For Markdown (`.md`) paths the checker also verifies that the `anchor` string occurs in the
file content; for non-Markdown paths the anchor is a free-form label and is not content-checked.
UseCase, DomainInterface, and Guarantee records accept them under `evidence`:

```yaml
# fragment: add to a UseCase, DomainInterface, or Guarantee record
evidence:
  - path: decisions/ADR-NNN-<slug>.md
    anchor: ADR-NNN
    role: decision
```

For full schema constraints, inspect the shipped files under `schemas/product/`; use
[the getting-started guide](getting-started.md) for the minimal working path.
