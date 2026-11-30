# Troubleshooting

Each entry starts with the text ddduck prints, so you can search this page for the first words of
your error. `<root>`, `<path>`, `<pid>`, `<stage>`, and `<version>` stand for the values in your
message. Every ddduck failure exits 1, except a busy product root, which exits 2 and is the only
retryable failure. [How the operation lock works](architecture.md#the-operation-lock) explains the
lock entries below.

## Locks and interrupted operations

### `Error: Product root is busy: <root>; <root>/.ddduck-operation.lock exists (held by running process <pid>).`

- **Exit:** 2 (retryable), from `check`, `diff`, every `query`, and every mutation.
- **Cause:** another ddduck mutation (`generate`, `create`, `move`, `split`, or `retire`) is
  running on this product root.
- **Fix:** wait for that process to finish and retry. Retry logic can rely on exit 2 without
  reading the message. Delete the lock only if process `<pid>` is not a ddduck operation, as the
  `Next:` line says.

### `Error: Product root is busy: <root>; <root>/.ddduck-operation.lock exists (another process is still writing its owner).`

- **Exit:** 2 (retryable), from `check`, `diff`, every `query`, and every mutation.
- **Cause:** the lock names no owner yet and was created in the last few seconds. Another process
  is most likely still writing its PID: on a filesystem without hard links, or with ddduck 0.6.0
  or older.
- **Fix:** retry in a few seconds. Once the lock is older than the grace period it is treated as
  left by an interrupted run and reclaimed (see the next entry).

### `Error: Validation failed for <root>: an interrupted ddduck operation left .ddduck-operation.lock, …`

The query and `diff` form is `Error: An interrupted ddduck operation left <entries> in <root>.`

- **Exit:** 1, from `check` (including `check --source-only`), `diff`, and every `query`.
- **Cause:** a mutation stopped before it finished. It left a lock whose owner has exited or
  cannot be read, a `.ddduck-operation.reclaim` claim, a `.ddduck-operation.lock.<pid>.pending`
  file, or a `.ddduck-operation-stage-*` staging directory. Read commands refuse the root because
  its files may be partly published.
- **Fix:** run any mutation, normally `ddduck generate --root <root>`, then re-run the command. Do
  not delete these entries by hand. The mutation reclaims the lock, removes stale claims and
  staging, and finishes an interrupted publish from its journal. It then prints one line on
  standard error:
  `Reclaimed interrupted ddduck operation state in <root>: <entries>`. When it finished a publish,
  it also prints `Finished the interrupted publish from <stage>: <paths>` and lists those paths in
  the `recovered` field of its `--json` result.

### `Next: Files may be partly published; the validated copy is kept in <stage>. …`

- **Exit:** 1, from any mutation.
- **Cause:** publishing failed (for example `ENOSPC`, `EACCES` or `EIO`) after some files were
  already written. ddduck keeps the validated staging directory `<stage>` and its publish journal.
- **Fix:** free space or fix the permissions, then run `ddduck generate --root <root>`. It finishes
  the publish from `<stage>` and reports the finished files (see the previous entry). If you would
  rather undo the change, restore the written files (for example with `git restore`). When every
  changed file is back at its earlier version, the next mutation discards `<stage>` instead.

### `Next: Nothing was published. Fix the cause (for example free space or file permissions), then retry.`

- **Exit:** 1, from any mutation.
- **Cause:** publishing failed before any file was written. ddduck discarded its staging copy, so
  the product is unchanged.
- **Fix:** fix the reported error and run the same command again.

### `Error: Cannot finish the interrupted publish recorded in <stage>: <path> changed after the interrupted operation (it matches neither the version before nor the version being published)`

- **Exit:** 1, from any mutation.
- **Cause:** a mutation was interrupted while it published files, and `<path>` was edited before
  the next mutation tried to finish it. ddduck writes nothing rather than overwrite that edit, and
  keeps `<stage>`.
- **Fix:** compare `<path>` with the validated copy under `<stage>` and reconcile them by hand.
  Then delete `<stage>` and run `ddduck generate --root <root>`.

### `Warning: <root>/.ddduck-operation.lock was removed or replaced while this operation held it; another operation may have run concurrently.`

- **Exit:** 0. The operation completed, and this is only a warning.
- **Cause:** something deleted the lock, or replaced it with another process's lock, while the
  mutation ran. ddduck leaves the other lock in place.
- **Fix:** make sure nothing deletes `.ddduck-operation.lock` while ddduck runs, then run
  `ddduck check --root <root>` to confirm the root is consistent.

### `Error: Archify operation lock exists (PID <pid>): <lock>`

- **Exit:** 1, from `install archify` and `export archify`.
- **Cause:** another Archify installation or export is running. Installation locks
  `.ddduck/tools/.archify-install.lock`; export locks `<output>.lock` next to the output directory.
- **Fix:** wait for process `<pid>` to finish and retry. A lock whose owner has exited, or that
  names no readable owner and is older than a few seconds, is reclaimed automatically on the next attempt, which prints
  `Reclaimed interrupted Archify operation lock: <lock>`. Remove the lock by hand only when the
  process is not a ddduck operation. Even then, keep any staging or recovery directories and remove
  only the reported lock. See [the Archify integration guide](archify.md).

### `Error: ENOTSUP: operation not supported on socket, link '<root>/.ddduck-operation.lock.<pid>.pending' -> '<root>/.ddduck-operation.lock'`

- **Exit:** 1, from every mutation and from `install archify` and `export archify`.
- **Cause:** a ddduck build without the no-hard-link fallback ran on a filesystem without hard
  links (exFAT, FAT, many SMB/CIFS shares, some FUSE mounts).
- **Fix:** upgrade ddduck. Current versions fall back to creating the lock exclusively when the link
  fails with `ENOTSUP`, `EPERM`, `ENOSYS` or `EXDEV`. On macOS, non-native volumes such as exFAT also
  store extended attributes in `._*` sidecar files, which ddduck currently reads as model files
  (`model node file must contain a YAML mapping: …/._<name>.yaml`); keep the product on an APFS or
  HFS+ volume until that is handled.

## Product root and configuration

### `Error: Multiple ddduck product roots found; pass --root <product-root>. Candidates: …`

- **Exit:** 1.
- **Cause:** `--root` was omitted, the current directory is not inside a product root, no
  repository config names one, and discovery found more than one primary `product.yaml`.
- **Fix:** pass `--root` with one of the listed candidates, or record the default as
  `productRoot` in the repository config
  ([Repository configuration](cli.md#repository-configuration)).

### `Error: No ddduck product root found; pass --root <product-root>.`

- **Exit:** 1.
- **Cause:** no enclosing product root, no repository config, and no `product.yaml` candidate
  under the repository.
- **Fix:** run the command from inside the product root, pass `--root`, or create a product with
  `ddduck init`.

### `Error: Explicit product root is invalid: <path> contains no product.yaml.`

The config form is `Error: Configured product root is invalid: <productRoot> contains no product.yaml; pass --root <product-root>.`

- **Exit:** 1.
- **Cause:** the `--root` directory, or the config's `productRoot`, has no `product.yaml`. A
  selected root needs only that file. Any other problem in it, such as a bad `schemaVersion`, is
  reported by validation instead.
- **Fix:** correct the path. For the config form, edit `productRoot` or pass `--root`.

### `Error: Multiple ddduck configuration files found in <repository>: <files>; keep exactly one.`

- **Exit:** 1, from rootless commands and from commands that scan the repository, such as
  `check --root`.
- **Cause:** more than one of the documented config locations exists. ddduck never picks one
  silently.
- **Fix:** merge the settings into one of the listed files and delete the others.

### `Error: Refusing to initialize non-empty directory <path>`

When the directory came from the config or the `ddd/` default, the message says which, for
example `(selected by productRoot "ddd" in <config>)`.

- **Exit:** 1, from `init`.
- **Cause:** `init` never writes into a non-empty directory, an existing product included.
- **Fix:** pass an empty or new destination (`ddduck init <empty-directory>`), or change
  `productRoot` in the named config. In an interactive terminal, `init` flags an occupied
  directory and asks again.

## Validation

### `missing documentation reference …`

- **Exit:** 1, from `check` and from every mutation (the documentation-reference scan runs before
  anything is written).
- **Cause:** a Markdown file in the scanned scope mentions a model ID that does not exist.
- **Fix:** correct the reference. To leave a directory out of the scan, add its name to the
  repository config `ignore` list, which every command honours. `ddduck check --docs-exclude <dir>`
  also skips a subtree, but only for that `check` run: mutations do not accept it.

### `schema validation failed at /: unknown field "<field>" (must NOT have additional properties)`

- **Exit:** 1, from `check` and from every command that validates before writing.
- **Cause:** the record has a field that the installed schemas do not define. Usually this is a
  typo, or a model written for a newer ddduck.
- **Fix:** follow the `Next:` line: remove or rename the field, or upgrade ddduck
  (`Next: … upgrade ddduck (installed: <version>) and retry.`).

### `product.yaml: schema validation failed at /schemaVersion: must be equal to constant "1" (found …)`

- **Exit:** 1.
- **Cause:** `schemaVersion` is not the quoted string `"1"`. Either it was written unquoted
  (`schemaVersion: 1`), or the model was written for a newer ddduck (`"2"`).
- **Fix:** set `schemaVersion: "1"`. If the model comes from a newer ddduck, upgrade ddduck
  instead.

### `generated/<view> is missing or stale.`

The full message is
`Error: Validation failed for <root>: generated/docs/model-overview.md is missing or stale.`

- **Exit:** 1, from default `check`.
- **Cause:** canonical YAML changed after the views were last generated, or a generated file was
  edited by hand.
- **Fix:** run `ddduck generate --root <root>`, then `ddduck check --root <root>`. Never edit
  `generated/` by hand. To validate source without checking freshness, use `check --source-only`.
