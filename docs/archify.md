# Archify integration (experimental)

This guide covers the optional Archify commands; the rest of the CLI is documented in
[the CLI reference](cli.md).

```text
ddduck install archify [--repo <repository-root>] [--yes] [--version <integration-version>]
ddduck doctor archify [--repo <repository-root>] [--json]
ddduck export archify [--root <product-root>] [--out <directory>] [--open] [--json]
```

These commands are always advertised by `--help`, including before installation.
Help does not read the repository config or load an installed runtime. Existing
commands work independently of Archify. After installation, the installer prints
`Next: ddduck export archify --open`.

The installer downloads only the qualified source files from upstream commit
`73aaa0696e8f72c232ea710e6fa94fd953f3e773`, whose package declares version 3.0.1.
Integration version `0.1.0-experimental` identifies this ddduck adapter, separately
from the upstream version. Each file is checked against a bundled SHA-256 manifest
before installation and before export. No installation scripts run. The upstream
MIT license is included. The integration does not use a published npm integration
package or a globally installed agent skill.

The runtime lives at `<repository>/.ddduck/tools/archify/runtime/`, with its pin in
the adjacent `lock.json`. Commit the lock and ignore the runtime directory:

```gitignore
**/.ddduck/tools/archify/runtime/
**/.ddduck/exports/
```

`--repo` defaults to the enclosing Git repository, or the current directory without
Git. The directory must already exist. Installation asks for confirmation unless
`--yes` is passed. Re-running installation reuses a valid copy offline, or repairs
corrupted files using the same qualified revision. A failed download leaves the
previous installation intact. Only the integration version qualified by this
ddduck is accepted by `--version`; unsupported versions are rejected. An unrelated
directory or incompatible lock is never replaced automatically.

Interrupted installations and exports retain any staging recovery directory. The
next attempt reclaims a lock whose recorded owner process has exited (or that names
no readable owner and is older than a few seconds) and says so on standard error; a lock held by a running process
fails with its owner PID and lock path. If that process is not a ddduck operation,
preserve recovery directories and remove only the reported lock before retrying.
See [Troubleshooting](troubleshooting.md).

`doctor archify` checks installation and integrity offline without executing the
runtime. It exits 0 when ready, 1 otherwise, and offers the install command for a
missing or corrupted installation. `--json` returns a single status object.

A fresh clone of a repository that follows the layout above has the committed
`lock.json` but no `runtime/`. `doctor archify` reports that as
`not installed on this machine` (`"status": "not-installed"` with `--json`), not
as `corrupt`, and `export archify` refuses with the same wording. Run the printed
`ddduck install archify` once per clone; it installs the revision the lock pins.
`corrupt` is reserved for a runtime whose files are missing or fail their digest.

Export resolves and validates the canonical product source, builds its graph in
staging, and produces a complete grouped view, a Model overview with separate
sublevel diagrams, and individual Domain views with external context. It does not
require fresh canonical generated views or regenerate them. A missing or corrupted
runtime fails with an install remedy and downloads nothing. Generation works
offline after installation and uses ddduck's existing Graphviz WASM dependency;
Chrome is needed only for browser verification, not generation.

The default output is `<product-root>/.ddduck/exports/archify/`. `--out` resolves
relative to the current directory and must remain inside the invoking repository.
An existing directory is replaced only when its manifest identifies an atlas from
this integration. Source validation or rendering failures preserve the previous
atlas. The bundle includes a graph snapshot, source digest, view hashes and
ddduck/integration/upstream identities. `manifest.json` records no absolute host
path: its `source` is relative to the atlas directory, so a published atlas does not
reveal the machine's directory layout or user name. `--json` emits one result with `root`,
`output`, `index` and `integration`. `--open` opens the resulting index in the system
browser; an opening failure reports the already generated path. Browser menus
provide SVG and PNG export. Publish the entire output directory so its relative
HTML links remain valid.

This is a static atlas: the grouped complete view does not collapse groups or
replace them interactively with aggregated nodes. The complete view uses a
compact two-dimensional layout with non-overlapping cards and Domain groups;
Model summaries and Domain details retain their hierarchical layout as separate
views. Release packaging and a supported-version upgrade
policy remain follow-up work before advertising a stable integration.

In the atlas index, **Show guarantees** switches the complete view between the
full graph and a compact layout without Guarantee nodes or their incident
connections. The node count and separate-view link follow the selection.
Domain details retain their guarantees, and source files are never modified by
this display control. **Model overview** shows only the Model, its Domains, and
relationships projected between those Domains. UseCases remain in the complete
graph and relevant Domain details; their participation in a guarantee does not
assign them to a Domain.

The passport displays the full node description in a wrapping text block before
the relationship list, outside the metadata chips. Long descriptions can be
scrolled within that block; canonical IDs remain compact metadata.

Diagram cards show a short title and the canonical ID, with the full description
reserved for the passport. A Guarantee without `name` shows only its ID on the
card; add an optional `name` for a readable title and keep `statement` unchanged.
Each view's JSON components expose `canonicalId`, `title`, and `description`,
derived from the existing model fields without changing the source format.
