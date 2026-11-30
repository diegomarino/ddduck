---
id: ADR-NNN
title: Short decision title
status: accepted
date: YYYY-MM-DD
---

# ADR-NNN - Short decision title

Copy this file to `decisions/ADR-NNN-<slug>.md` in the product root, replacing `NNN` with the
next unused three-digit number in the file name, the `id`, and the heading. `ddduck split` and
`ddduck retire` require `--decision ADR-NNN` to name such a file.

## Context

What forced the decision: the situation, the constraints, and the trade-off.

## Decision

The rule that was chosen, stated directly. For a Guarantee split or retirement, name the
Guarantee, its successors if any, and why its contract no longer holds as written.

## Consequences

What becomes easier or harder, what must be regenerated or validated, and what is deferred.
