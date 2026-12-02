# Development

This guide is the framework maintainer surface: the working gate, the agent-readiness evals,
the revision-scoped FR-to-code audits, the framework contracts, and publishing the framework
model. Consumer-facing command
contracts live in [the CLI reference](cli.md).

`scripts/` holds only the published runtime: everything in it is reachable from the
`ddduck` bin, and `test/package-identity.test.mjs` fails otherwise. Maintainer-only tools
(the eval runner, the readiness report, the FR-to-code audit, and the examples gate) live
in `tools/`, which is not published.

## Working gate

`npm install` installs the local Husky `commit-msg` hook. It validates Conventional
Commits with optional scopes and a 100-character header limit; subject case and
body/footer line lengths are unrestricted. Merge, revert, and fixup messages keep
commitlint's default exceptions. Husky installation is skipped in CI, production,
during packaging/publishing, and when `HUSKY=0` is set. After `npm ci --ignore-scripts`, run `npm run prepare`
to enable the hook locally.

`npm run check` is the gate that must pass before committing. It runs, in order:

- `check:model` — validates the canonical self-model at `docs/ddd`
  (`scripts/check-model.mjs --root docs/ddd --docs-root docs/ddd --docs-root . --docs-exclude examples`,
  so documentation references are enforced repository-wide against the self-model, except
  under `examples/`).
- `check:examples` — `tools/check-examples.mjs` validates every `examples/<name>/ddd` that
  holds a `product.yaml` and requires its generated views to be fresh. Markdown under
  `examples/<name>/` (outside `ddd/generated/`) is checked against that example's own
  product, so an example README can cite its own IDs in prose.
- `check:docs` — verifies the generated Markdown views are fresh.
- `check:graph` — verifies the generated graph views are fresh.
- `check:graph:svg` — verifies the SVG graph views (domain map and domain views) are fresh and
  that no view file is left over from a removed domain.
- `lint` — ESLint over the repository.
- `lint:md` — markdownlint over the repository's Markdown (audit reports and
  `docs/superpowers/` are excluded).
- `format:check` — Prettier formatting check.
- `test` — the full Node test suite (`node --test test/*.test.mjs`).

## Agent-readiness evals

The deterministic eval pack validates query-grounded structured evidence; it does not grade or
generate prose. Regenerate its result snapshot with:

```bash
node tools/run-agent-readiness-evals.mjs \
  --input test/evals/agent-readable-product-specs.jsonl \
  --repo-root . \
  --output test/evals/agent-readable-product-specs.result.json
```

`--output` must be relative to `--repo-root`; absolute output paths (and `..` traversal) are
rejected. The result snapshot is derived review evidence, not canonical product source or eval
input. To inspect readiness issues for an explicit product root, generate the canonical-data
report with:

```bash
node tools/generate-agent-readiness-report.mjs --root examples/reminders/ddd
```

Readiness establishes structural validity, available evidence roles, and valid links; it does
not establish behavioral coverage or execute the referenced tests. Product evidence anchors
remain contained within the product root. Missing evidence should stay visible, rather than
being hidden by fabricated bridge documents or broader filesystem access.

## Revision-scoped FR-to-code audits

An audit report is external verification evidence for one qualified delivery requirement, not a
canonical product node or input to a delivery tool. It reads only declared source-relative
anchors from pinned Git revisions and emits one JSON report. Supply every source-root mapping at
invocation time; the framework does not assume a local checkout layout.

The published example proof is limited to `FR-005#ordinary-member-list`: the default
`GET /api/members` list. It excludes member pickers, assignment and recipient targets, and the
admin archived-member management tab.

```text
node tools/audit-fr-to-code.mjs \
  --input examples/audit-reports/members-ordinary-list.yaml \
  --source-root source:example-app=<local-checkout> \
  --json
```

Audit record structure is declared by
[`tools/schemas/fr-to-code-audit.schema.json`](../tools/schemas/fr-to-code-audit.schema.json);
`verifyFrToCodeAudit` remains the normative semantic validator on top of it.

The report's three possible verdicts are `realized-and-tested`, `realized-untested`, and
`unrealized`. These are declared assessments from the input record, preserved alongside its
`reviewerDisposition` (`accepted` or `rejected`). A valid record with a rejected disposition
remains rejected. Successful verification checks record validity, source references, anchor
line ranges and excerpt digests, and consistency between the declared verdict and the supplied
anchor kinds. It does not determine whether those excerpts implement or test the requirement.

`FrToCodeAuditReport` version `"1"` includes this additive, report-only metadata:

```json
{
  "verificationScope": {
    "verdictSource": "input-record",
    "anchorIntegrityChecked": true,
    "testsExecuted": false,
    "behaviorVerified": false
  }
}
```

Consumers should accept this additional report field; existing verdict and reviewer-disposition
semantics are unchanged. The strict audit input schema is unchanged and rejects
`verificationScope` on an input record. Even `realized-and-tested` means only that the declared
assessment has consistent production and test anchors, not that this audit ran or passed tests.
Executable source and test files are read as text, never executed. Actual test results require
separate execution evidence identifying the revision, command, outcome, and tested scope.

The ordinary-member-list example above establishes anchor consistency within its stated scope;
its report alone does not prove the running endpoint excludes archived members. The audit does
not parse a delivery grammar, infer missing evidence, or read a working tree instead of the
declared revision.

## Self-model and decisions

ddduck models itself in `docs/ddd/`: the [self-model guide](ddd/model/README.md) describes its
layout and validation, and the [decision index](ddd/decisions/README.md) lists ddduck's own
ADRs and the rules for writing them.

## Framework contracts

Global `PolicySpec` declarations live in `policies/`, outside any product graph, and are
validated against the framework policy schema. They are loaded by the checker but never
rendered as product nodes.

## Publishing the framework model

This repository's [Model atlas workflow](../.github/workflows/pages.yml) exports
`docs/ddd` and deploys the complete output directory to GitHub Pages on pushes to
`main`, or a manual dispatch on `main`. Feature branches do not deploy. The build
installs the qualified runtime explicitly and uses the same export command as
users ([the Archify integration guide](archify.md)); a failed build does not replace the deployed site. Deployment uses the
`github-pages` environment with Pages/OIDC permissions scoped to its deploy job.

GitHub Pages must use **GitHub Actions** as its publishing source in repository
**Settings → Pages**. The repository's **About → Website** points to
`https://diegomarino.github.io/ddduck/`.

Consumer repositories can reuse the workflow with their own `--root` and Website
URL. Ordinary local export does not modify GitHub settings or publish a site.
The workflow follows [GitHub's custom Pages deployment guidance](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).
