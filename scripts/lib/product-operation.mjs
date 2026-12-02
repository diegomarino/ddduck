/**
 * The locked, staged mutation runner behind every product-changing ddduck
 * command (generate, create/move/split/retire). Holds the invariants: one
 * operation at a time per product root (.ddduck-operation.lock, reclaimable
 * only when its owner PID is dead), all edits validated in a staging copy
 * before any canonical or generated file is published, and canonical YAML
 * rewritten comment-preservingly. Also exports the generated-view list
 * (expectedGeneratedPaths, isGeneratedPath) and the busy/leftover-state probes
 * used by check and query.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isScalar, isSeq, parseDocument, stringify } from "yaml";
import { checkGeneratedDocs } from "../check-generated-docs.mjs";
import { checkGeneratedGraph } from "../check-generated-graph.mjs";
import { listMarkdownFiles, validateProduct } from "../check-model.mjs";
import {
  configCandidates,
  defaultConfigIgnore,
  findRepositoryRoot,
  resolveConfiguredIgnores,
} from "./ddduck-config.mjs";
import { shellQuote } from "./context-pack.mjs";
import { writeModelOverview } from "../generate-docs.mjs";
import { buildModelGraph, writeModelGraph } from "../generate-graph.mjs";
import { expectedGraphViewPaths, isGraphViewPath, unexpectedGraphViewPaths } from "../generate-graph-svg.mjs";
import { detectProductLayout, loadProductSnapshot } from "./product-layout.mjs";
import { resolveContainedOutput } from "./product-paths.mjs";
import { initStagingPrefix, nonProductSourceEntries } from "./product-root-resolver.mjs";

const lockRelativePath = ".ddduck-operation.lock";
const reclaimRelativePath = ".ddduck-operation.reclaim";
const stagingPrefix = ".ddduck-operation-stage-";
// The generated views with a fixed path. The SVG graph views follow them, one
// per domain plus the domain map, so their list comes from the model
// (expectedGeneratedPaths). The SVGs are rendered by the Graphviz WASM engine,
// which is async, so we produce them in a child process to keep this runner
// synchronous (mirrors the check subprocess).
export const staticGeneratedPaths = Object.freeze([
  "generated/docs/model-overview.md",
  "generated/graph/model-graph.json",
  "generated/graph/model-graph.ndjson",
]);

/**
 * Every generated view a product root should hold: the fixed views, then the
 * SVG graph views its model calls for. Read from the canonical source, so it
 * is right before generated/ exists.
 * @param {string} root - Product root (or staging root) path.
 * @returns {string[]} Product-relative, slash-separated paths in a stable order.
 */
export function expectedGeneratedPaths(root) {
  return [...staticGeneratedPaths, ...expectedGraphViewPaths(buildModelGraph(root))];
}

/**
 * Whether a product-relative path is a generated view ddduck owns (including
 * the obsolete single-graph SVG it removes), as opposed to canonical source.
 * @param {string} relativePath - Slash-separated, product-relative path.
 * @returns {boolean} True for a generated view path.
 */
export function isGeneratedPath(relativePath) {
  return staticGeneratedPaths.includes(relativePath) || isGraphViewPath(relativePath);
}
const svgGeneratorScript = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "generate-graph-svg.mjs");
const excludedSourceEntries = new Set([...nonProductSourceEntries, lockRelativePath, reclaimRelativePath]);

/**
 * Raised when a product root's operation lock is held; carries exitCode 2 when
 * the holder is a live process (the one retryable failure).
 */
export class ProductBusyError extends Error {
  constructor(root, lockPath, ownerPid, { starting = false } = {}) {
    const holder = ownerPid
      ? ` (held by running process ${ownerPid})`
      : starting
        ? " (another process is still writing its owner)"
        : "";
    super(`Product root is busy: ${root}; ${lockPath} exists${holder}`);
    this.name = "ProductBusyError";
    this.nextAction = ownerPid
      ? `Wait for process ${ownerPid} to finish and retry, or delete ${lockPath} and retry if that process is not a ddduck operation.`
      : starting
        ? "Retry in a few seconds."
        : `If no other ddduck operation is running on this product, delete ${lockPath} and retry.`;
    // Contention with a running ddduck operation is the one retryable failure;
    // exit code 2 lets callers retry it without string-matching stderr. Every
    // other failure, including a lock without a live owner, stays exit 1.
    if (ownerPid || starting) this.exitCode = 2;
  }
}

/**
 * Run one mutation against a product root: acquire the lock, sweep dead
 * reclaim claims and orphaned staging, copy the source into staging, apply the
 * transform's replacement plan, validate the staged product, regenerate every
 * generated view (SVG via subprocess), record a publish journal in staging,
 * then publish canonical and generated files back (each via a temporary file
 * and rename, parents before children). The lock is always released; staging
 * is removed unless a publish started and did not finish, in which case its
 * journal lets the next operation roll the publish forward.
 * @param {{root: string, transform: (snapshot: {nodes: object[], canonicalPaths: Record<string, string>}) => {operation: string, affectedIds: string[], replacements: {path: string, value: object}[], sourceFiles?: Record<string, string>}, copyFile?: (sourcePath: string, temporaryPath: string) => void}} params - Product root, plan-building transform, and an optional copy seam for publication (tests use it to interrupt a publish); a plan's optional sourceFiles maps a new canonical path to the user file it was read from, for diagnostics.
 * A publish that fails before any target was written is rolled back (staging
 * discarded, nothing published). One that fails after some targets were
 * written keeps its staging, and its error says so; the next operation
 * finishes it and reports the files in its result's `recovered` list.
 * @returns {{operation: string, root: string, affectedIds: string[], canonicalPaths: string[], generatedPaths: string[], removedGeneratedPaths?: string[], recovered?: {stage: string, canonicalPaths: string[], generatedPaths: string[]}[]}} The published operation result; removedGeneratedPaths lists the graph views it deleted (a removed domain's view, the obsolete model-graph.svg).
 */
export function runProductOperation({ root, transform, copyFile = copyFileSync }) {
  if (typeof transform !== "function") throw new TypeError("product operation requires a transform function");
  const normalizedRoot = realpathSync(path.resolve(root));
  const lockPath = resolveContainedOutput(normalizedRoot, lockRelativePath);
  let lockAcquired = false;
  let stagingRoot;
  let publishPending = false;

  try {
    const reclaimed = [];
    const recovered = [];
    acquireLock(lockPath, normalizedRoot, reclaimed);
    lockAcquired = true;
    sweepDeadReclaimClaim(normalizedRoot, reclaimed);
    sweepOrphanedStaging(normalizedRoot, reclaimed, recovered);
    // Announce the sweep: check and query report this state as interrupted, so
    // the run that clears it says so instead of reclaiming silently.
    if (reclaimed.length > 0) {
      process.stderr.write(
        `Reclaimed interrupted ddduck operation state in ${normalizedRoot}: ${[...new Set(reclaimed)].join(", ")}\n`,
      );
    }
    for (const { stage, canonicalPaths: recoveredCanonical, generatedPaths: recoveredGenerated } of recovered) {
      const files = [...recoveredCanonical, ...recoveredGenerated];
      process.stderr.write(
        `Finished the interrupted publish from ${stage}: ${files.length > 0 ? files.join(", ") : "no file changes"}\n`,
      );
    }
    stagingRoot = mkdtempSync(resolveContainedOutput(normalizedRoot, stagingPrefix));
    copyProductSource(normalizedRoot, stagingRoot);

    const snapshot = loadStagedSnapshot(stagingRoot, normalizedRoot);
    const plan = validatePlan(transform(snapshot));
    const canonicalPaths = applyReplacements(stagingRoot, plan.replacements);
    stageEvidenceTargets(normalizedRoot, stagingRoot);
    validateStagedProduct(stagingRoot, normalizedRoot, plan.sourceFiles);
    writeModelOverview(stagingRoot);
    writeModelGraph(stagingRoot);
    renderModelGraphSvg(stagingRoot);
    checkGeneratedDocs(stagingRoot);
    checkGeneratedGraph(stagingRoot);

    // The staged model decides which graph views exist; a view the published
    // root still holds but the staged model no longer calls for (a removed or
    // renamed domain, the obsolete model-graph.svg) is published as a removal.
    const generatedPaths = expectedGeneratedPaths(stagingRoot);
    const removedGeneratedPaths = unexpectedGraphViewPaths(normalizedRoot, generatedPaths);
    const publication = orderParentsFirst([
      ...canonicalPaths.map((relativePath) => ({
        relativePath,
        targetPath: resolveContainedOutput(normalizedRoot, relativePath),
      })),
      ...generatedPaths.map((relativePath) => ({
        relativePath,
        targetPath: resolveContainedOutput(normalizedRoot, relativePath),
      })),
      ...removedGeneratedPaths.map((relativePath) => ({
        relativePath,
        targetPath: resolveContainedOutput(normalizedRoot, relativePath),
        remove: true,
      })),
    ]);
    preflightPublicationTargets(normalizedRoot, publication);
    writePublishJournal(stagingRoot, publication);
    publishPending = true;
    for (const { relativePath, targetPath, remove } of publication) {
      if (remove) removePublishedFile(targetPath);
      else publishFile(resolveContainedOutput(stagingRoot, relativePath), targetPath, copyFile);
    }
    publishPending = false;

    return {
      operation: plan.operation,
      root: normalizedRoot,
      affectedIds: [...plan.affectedIds],
      canonicalPaths,
      generatedPaths,
      ...(removedGeneratedPaths.length > 0 ? { removedGeneratedPaths } : {}),
      ...(recovered.length > 0 ? { recovered } : {}),
    };
  } catch (error) {
    if (publishPending && error !== null && typeof error === "object") {
      if (journaledTargetsUntouched(normalizedRoot, stagingRoot)) {
        // Nothing was written yet: roll back, so the failure means no change.
        publishPending = false;
        error.nextAction =
          "Nothing was published. Fix the cause (for example free space or file permissions), then retry.";
      } else {
        // Some targets were written: keep the validated staging and say so.
        // The message keeps its staging paths, since that directory survives.
        error.nextAction =
          `Files may be partly published; the validated copy is kept in ${stagingRoot}. ` +
          `Fix the cause (for example free space or file permissions), then run ` +
          `ddduck generate --root ${shellQuote(normalizedRoot)} to finish publishing.`;
        throw error;
      }
    }
    // Staging is deleted before the error is printed, so a diagnostic must name
    // the product file the staged copy mirrors, never the staged path.
    if (stagingRoot && typeof error?.message === "string") {
      error.message = error.message.split(stagingRoot).join(normalizedRoot);
    }
    throw error;
  } finally {
    try {
      // A publish that started and failed keeps its journaled staging so the
      // next operation can roll it forward instead of leaving it half done.
      if (stagingRoot && !publishPending) rmSync(stagingRoot, { recursive: true, force: true });
    } finally {
      if (lockAcquired) releasePidLock(lockPath);
    }
  }
}

// Render the canonical SVG into staging via a child process (the Graphviz WASM
// engine is async; this keeps runProductOperation synchronous).
function renderModelGraphSvg(stagingRoot) {
  const result = spawnSync(process.execPath, [svgGeneratorScript, "--root", stagingRoot], {
    encoding: "utf8",
  });
  if (result.error) {
    throw new Error(`Failed to render the model graph SVG: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`Failed to render the model graph SVG: ${result.stderr.trim()}`);
  }
}

function preflightPublicationTargets(root, targets) {
  for (const { relativePath, targetPath } of targets) {
    const targetMetadata = lstatIfPresent(targetPath);
    if (targetMetadata?.isSymbolicLink()) {
      throw new Error(`Refusing to publish ${relativePath}: destination must not be a symbolic link`);
    }
    if (targetMetadata && !targetMetadata.isFile()) {
      throw new Error(`Refusing to publish ${relativePath}: destination must be a regular file`);
    }

    let parent = path.dirname(targetPath);
    while (parent !== root) {
      const parentMetadata = lstatIfPresent(parent);
      if (parentMetadata?.isSymbolicLink()) {
        throw new Error(`Refusing to publish ${relativePath}: destination parent must not be a symbolic link`);
      }
      if (parentMetadata && !parentMetadata.isDirectory()) {
        throw new Error(`Refusing to publish ${relativePath}: destination parent must be a directory`);
      }
      const next = path.dirname(parent);
      if (next === parent) break;
      parent = next;
    }
  }
}

function lstatIfPresent(targetPath) {
  try {
    return lstatSync(targetPath);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function acquireLock(lockPath, root, reclaimed) {
  const claimPath = path.join(path.dirname(lockPath), reclaimRelativePath);
  acquirePidLock(
    lockPath,
    claimPath,
    (busyPath, ownerPid, details) => new ProductBusyError(root, busyPath, ownerPid, details),
    reclaimed,
  );
}

/**
 * Exclusively create a PID lock file, reclaiming it first when its recorded
 * owner is dead or the file names no readable owner (an interrupted run, or a
 * file written by hand). Removal of a stale lock is serialized through a
 * reclaim claim file so concurrent reclaimers keep mutual exclusion.
 * @param {string} lockPath - Lock file to create.
 * @param {string} claimPath - Claim file that serializes stale-lock removal.
 * An ownerless file younger than the grace period counts as held: a live
 * process may still be writing its PID (the open-wx fallback on filesystems
 * without hard links, or a ddduck 0.6.0 or older writing the lock).
 * @param {(busyPath: string, ownerPid: number|null, details?: {starting: boolean}) => Error} busyError - Builds the error thrown when the lock or claim is held.
 * @param {string[]} [reclaimed] - Receives the base names of stale files this call removed.
 * @returns {void}
 */
export function acquirePidLock(lockPath, claimPath, busyError, reclaimed = []) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      createLockFile(lockPath);
      return;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const owner = readLockOwner(lockPath);
      assertNotHeld(owner, lockPath, busyError);
      if (attempt > 0) throw busyError(lockPath, null);
      if (owner.state !== "released") reclaimStaleLock(lockPath, claimPath, busyError, reclaimed);
    }
  }
}

function reclaimStaleLock(lockPath, claimPath, busyError, reclaimed) {
  acquireReclaimClaim(claimPath, busyError, reclaimed);
  try {
    const owner = readLockOwner(lockPath);
    assertNotHeld(owner, lockPath, busyError);
    if (owner.state === "released") return;
    removeLockIfPresent(lockPath);
    reclaimed.push(path.basename(lockPath));
  } finally {
    removeLockIfPresent(claimPath);
  }
}

function acquireReclaimClaim(claimPath, busyError, reclaimed) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      createLockFile(claimPath);
      return;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const owner = readLockOwner(claimPath);
      assertNotHeld(owner, claimPath, busyError);
      if (attempt > 0) throw busyError(claimPath, null);
      if (owner.state !== "released") takeOverDeadClaim(claimPath, owner, busyError, reclaimed);
    }
  }
}

function takeOverDeadClaim(claimPath, staleOwner, busyError, reclaimed) {
  // Rename is the atomic step: only one taker can move the dead claim aside,
  // so concurrent takers cannot both treat it as removed.
  const takeoverPath = `${claimPath}.${process.pid}`;
  try {
    renameSync(claimPath, takeoverPath);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const captured = readLockOwner(takeoverPath);
  const unchanged =
    staleOwner.state === "unknown"
      ? captured.state === "unknown"
      : captured.state === "held" && captured.pid === staleOwner.pid && !isProcessAlive(captured.pid, takeoverPath);
  if (unchanged) {
    removeLockIfPresent(takeoverPath);
    reclaimed.push(path.basename(claimPath));
    return;
  }
  // The claim changed hands between read and rename: restore it and yield.
  try {
    renameSync(takeoverPath, claimPath);
  } catch {
    removeLockIfPresent(takeoverPath);
  }
  throw busyError(claimPath, captured.state === "held" ? captured.pid : null);
}

function assertNotHeld(owner, recordPath, busyError) {
  if (isOwnerAlive(owner, recordPath)) throw busyError(recordPath, owner.pid);
  if (isFreshUnknownOwner(owner, recordPath)) throw busyError(recordPath, null, { starting: true });
}

// How long an ownerless lock or claim is presumed to belong to a live process
// that is still writing its PID, before it is treated as debris.
export const unknownOwnerGraceMs = 5000;

function isFreshUnknownOwner(owner, recordPath) {
  if (owner.state !== "unknown") return false;
  let metadata;
  try {
    metadata = lstatSync(recordPath);
  } catch {
    return false;
  }
  return Date.now() - metadata.mtimeMs < unknownOwnerGraceMs;
}

// Filesystems without hard links (exFAT, FAT, many SMB and FUSE mounts) refuse
// link(2) with one of these codes.
const noHardLinkCodes = new Set(["ENOTSUP", "EPERM", "ENOSYS", "EXDEV"]);

// The lock content is written to a private pending file and hard-linked into
// place, so a lock file never exists without its owner PID. Where hard links
// are unsupported, the lock is created exclusively and the PID written and
// synced right after; the grace period (isFreshUnknownOwner) keeps that brief
// ownerless window from being mistaken for debris.
function createLockFile(lockPath) {
  const pendingPath = `${lockPath}.${process.pid}.pending`;
  writeFileSync(pendingPath, `${process.pid}\n`, { mode: 0o600 });
  try {
    linkSync(pendingPath, lockPath);
  } catch (error) {
    if (!noHardLinkCodes.has(error.code)) throw error;
    createLockFileExclusively(lockPath);
  } finally {
    removeLockIfPresent(pendingPath);
  }
}

function createLockFileExclusively(lockPath) {
  const descriptor = openSync(lockPath, "wx", 0o600);
  try {
    writeSync(descriptor, `${process.pid}\n`);
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Release a PID lock this process created. If the lock was deleted or
 * replaced while the operation ran (for example by someone following the
 * busy-lock advice against a live run), leave the other owner's lock alone and
 * warn instead of failing an operation that already completed.
 * @param {string} lockPath - Lock file this process created.
 * @returns {void}
 */
export function releasePidLock(lockPath) {
  const owner = readLockOwner(lockPath);
  if (owner.state === "held" && owner.pid === process.pid) {
    removeLockIfPresent(lockPath);
    return;
  }
  process.stderr.write(
    `Warning: ${lockPath} was removed or replaced while this operation held it; another operation may have run concurrently.\n`,
  );
}

function readLockOwner(lockPath) {
  let content;
  try {
    content = readFileSync(lockPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return { state: "released" };
    throw error;
  }
  const recordedPid = content.trim();
  const pid = Number.parseInt(recordedPid, 10);
  if (Number.isInteger(pid) && pid > 0 && String(pid) === recordedPid) return { state: "held", pid };
  return { state: "unknown" };
}

function isOwnerAlive(owner, recordPath) {
  return owner.state === "held" && isProcessAlive(owner.pid, recordPath);
}

/**
 * Probe whether a PID belongs to a live process (signal 0). EPERM means the
 * process exists but belongs to another user; it counts as alive unless
 * recordPath names the lock or claim that recorded the PID and that file is
 * owned by the current user: a ddduck run by this user would be signalable,
 * so the PID has been reused by someone else's process and the record is stale.
 * @param {number} pid - Process ID recorded in a lock, claim, or init stage name.
 * @param {string} [recordPath] - The file that recorded the PID.
 * @returns {boolean} True unless the process is definitely gone or the PID was reused.
 */
export function isProcessAlive(pid, recordPath) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    if (error.code === "EPERM" && recordPath !== undefined) return !isOwnedByCurrentUser(recordPath);
    return true;
  }
}

function isOwnedByCurrentUser(filePath) {
  if (typeof process.getuid !== "function") return false;
  try {
    return lstatSync(filePath).uid === process.getuid();
  } catch {
    return false;
  }
}

function removeLockIfPresent(lockPath) {
  try {
    unlinkSync(lockPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

// Dead reclaim claims, takeover copies, and pending lock/claim files left by
// a crash between writing and linking them.
function isClaimOrPendingEntry(entry) {
  return (
    entry === reclaimRelativePath ||
    entry.startsWith(`${reclaimRelativePath}.`) ||
    (entry.startsWith(`${lockRelativePath}.`) && entry.endsWith(".pending"))
  );
}

// A pending file is judged by the PID in its name: its content may still be
// empty while its live creator is writing it.
function readClaimOrPendingOwner(root, entry) {
  const pendingPid = /\.(\d+)\.pending$/.exec(entry)?.[1];
  if (pendingPid === undefined) return readLockOwner(path.join(root, entry));
  return existsSync(path.join(root, entry)) ? { state: "held", pid: Number(pendingPid) } : { state: "released" };
}

function sweepDeadReclaimClaim(root, reclaimed) {
  for (const entry of readdirSync(root)) {
    if (!isClaimOrPendingEntry(entry)) continue;
    const claimPath = path.join(root, entry);
    const owner = readClaimOrPendingOwner(root, entry);
    if (owner.state === "released" || isOwnerAlive(owner, claimPath) || isFreshUnknownOwner(owner, claimPath)) {
      continue;
    }
    removeLockIfPresent(claimPath);
    reclaimed.push(entry);
  }
}

function sweepOrphanedStaging(root, reclaimed, recovered = []) {
  for (const entry of readdirSync(root).sort()) {
    if (!entry.startsWith(stagingPrefix)) continue;
    const stage = path.join(root, entry);
    // Staging with a journal was interrupted mid-publish. If no target was
    // written yet, nothing was published: discard it. Otherwise finish that
    // publish from its validated bytes first, so the root is whole again, and
    // report what it changed.
    if (lstatIfPresent(path.join(stage, publishJournalName)) && !journaledTargetsUntouched(root, stage)) {
      const changed = rollPublishForward(root, stage);
      recovered.push({
        stage,
        canonicalPaths: changed.filter((relativePath) => !isGeneratedPath(relativePath)),
        generatedPaths: changed.filter((relativePath) => isGeneratedPath(relativePath)),
      });
    }
    rmSync(stage, { recursive: true, force: true });
    reclaimed.push(entry);
  }
}

/**
 * Throw ProductBusyError if the product's operation lock is held by a live
 * process; used by read paths (check, query) that must not run mid-mutation.
 * @param {string} root - Product root path.
 * @returns {void}
 */
export function assertProductNotBusy(root) {
  const normalizedRoot = realpathSync(path.resolve(root));
  const lockPath = path.join(normalizedRoot, lockRelativePath);
  const owner = readLockOwner(lockPath);
  if (isOwnerAlive(owner, lockPath)) {
    throw new ProductBusyError(normalizedRoot, lockPath, owner.pid);
  }
  if (isFreshUnknownOwner(owner, lockPath)) {
    throw new ProductBusyError(normalizedRoot, lockPath, null, { starting: true });
  }
}

/**
 * List interrupted-operation debris (ownerless lock, dead reclaim claims,
 * staging directories) that a future operation would reclaim; live locks are
 * not leftovers.
 * @param {string} root - Product root path.
 * @returns {{root: string, entries: string[]}|null} The leftover entries, or null when the root is clean.
 */
export function findLeftoverOperationState(root) {
  const normalizedRoot = realpathSync(path.resolve(root));
  const lockPath = path.join(normalizedRoot, lockRelativePath);
  const owner = readLockOwner(lockPath);
  if (isOwnerAlive(owner, lockPath) || isFreshUnknownOwner(owner, lockPath)) return null;
  const entries = [];
  if (owner.state !== "released") entries.push(lockRelativePath);
  const claimEntries = readdirSync(normalizedRoot).filter(isClaimOrPendingEntry);
  for (const entry of claimEntries.sort()) {
    const claimPath = path.join(normalizedRoot, entry);
    const claimOwner = readClaimOrPendingOwner(normalizedRoot, entry);
    if (
      claimOwner.state !== "released" &&
      !isOwnerAlive(claimOwner, claimPath) &&
      !isFreshUnknownOwner(claimOwner, claimPath)
    ) {
      entries.push(entry);
    }
  }
  entries.push(
    ...readdirSync(normalizedRoot)
      .filter((entry) => entry.startsWith(stagingPrefix))
      .sort(),
  );
  return entries.length === 0 ? null : { root: normalizedRoot, entries };
}

// Mutations stage only what staged validation reads, never the whole product
// root (which is the whole repository for productRoot "."): the canonical
// inputs below, copied whole with symbolic links refused; the repository
// config and the Markdown files the documentation-reference scan reads; and,
// after the plan is applied, the evidence-anchor targets (stageEvidenceTargets).
const canonicalSourceEntries = Object.freeze(["product.yaml", "model", "decisions"]);

function copyProductSource(root, stagingRoot) {
  for (const entry of canonicalSourceEntries) {
    const sourcePath = path.join(root, entry);
    if (lstatIfPresent(sourcePath)) copySourceEntry(sourcePath, path.join(stagingRoot, entry), root);
  }
  for (const candidate of configCandidates) {
    if (existsSync(path.join(root, candidate))) stageAuxiliaryFile(root, stagingRoot, candidate);
  }
  let ignoredEntryNames;
  try {
    ignoredEntryNames = resolveConfiguredIgnores(findRepositoryRoot(root));
  } catch {
    // Staged validation reports the invalid config itself.
    ignoredEntryNames = [...defaultConfigIgnore];
  }
  for (const filePath of listMarkdownFiles(root, ignoredEntryNames)) {
    const relativePath = path.relative(root, filePath);
    const [firstSegment] = relativePath.split(path.sep);
    if (
      canonicalSourceEntries.includes(firstSegment) ||
      excludedSourceEntries.has(firstSegment) ||
      firstSegment.startsWith(stagingPrefix) ||
      firstSegment.startsWith(initStagingPrefix)
    ) {
      continue;
    }
    stageAuxiliaryFile(root, stagingRoot, relativePath);
  }
}

// Evidence anchors may point at any regular file below the product root (code,
// docs); stage the ones the planned product cites so validation sees them.
function stageEvidenceTargets(root, stagingRoot) {
  let nodes;
  try {
    ({ nodes } = loadProductSnapshot(detectProductLayout(stagingRoot)));
  } catch {
    return; // Staged validation reports the unreadable source.
  }
  for (const node of nodes) {
    for (const evidence of Array.isArray(node?.evidence) ? node.evidence : []) {
      if (typeof evidence?.path !== "string" || path.isAbsolute(evidence.path)) continue;
      const relativePath = path.relative(root, path.resolve(root, evidence.path));
      if (relativePath === "" || relativePath === ".." || relativePath.startsWith(`..${path.sep}`)) continue;
      if (lstatIfPresent(path.join(stagingRoot, relativePath))) continue;
      stageAuxiliaryFile(root, stagingRoot, relativePath);
    }
  }
}

// Copy a file validation only reads, resolving symbolic links the way the
// checker does: the real target must be a regular file below the product root,
// otherwise it is left out and staged validation reports it like check would.
function stageAuxiliaryFile(root, stagingRoot, relativePath) {
  let realSource;
  try {
    realSource = realpathSync(path.join(root, relativePath));
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const below = path.relative(root, realSource);
  if (below === "" || below.startsWith(`..${path.sep}`) || below === ".." || path.isAbsolute(below)) return;
  if (!lstatSync(realSource).isFile()) return;
  const destinationPath = path.join(stagingRoot, relativePath);
  mkdirSync(path.dirname(destinationPath), { recursive: true });
  copyFileSync(realSource, destinationPath);
}

function copySourceEntry(sourcePath, destinationPath, root) {
  const metadata = lstatSync(sourcePath);
  if (metadata.isSymbolicLink()) {
    throw new Error(`Refusing to stage symbolic link ${path.relative(root, sourcePath)}`);
  }
  if (metadata.isDirectory()) {
    mkdirSync(destinationPath);
    for (const entry of readdirSync(sourcePath).sort()) {
      copySourceEntry(path.join(sourcePath, entry), path.join(destinationPath, entry), root);
    }
    return;
  }
  if (!metadata.isFile()) throw new Error(`Refusing to stage non-file ${path.relative(root, sourcePath)}`);
  copyFileSync(sourcePath, destinationPath);
}

function validatePlan(plan) {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) {
    throw new TypeError("product transform must return an operation plan");
  }
  if (typeof plan.operation !== "string" || plan.operation.length === 0) {
    throw new TypeError("product operation plan requires operation");
  }
  if (!Array.isArray(plan.affectedIds) || !plan.affectedIds.every((id) => typeof id === "string")) {
    throw new TypeError("product operation plan requires affectedIds");
  }
  if (!Array.isArray(plan.replacements)) {
    throw new TypeError("product operation plan requires replacements");
  }
  return plan;
}

function applyReplacements(stagingRoot, replacements) {
  const canonicalPaths = [];
  const seenPaths = new Set();
  for (const replacement of replacements) {
    const relativePath = normalizeCanonicalPath(replacement?.path);
    if (seenPaths.has(relativePath)) throw new Error(`Duplicate canonical replacement ${relativePath}`);
    if (!replacement || typeof replacement.value !== "object" || replacement.value === null) {
      throw new TypeError(`Canonical replacement ${relativePath} requires a YAML mapping value`);
    }
    const target = resolveContainedOutput(stagingRoot, relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, serializeReplacement(target, relativePath, replacement.value));
    seenPaths.add(relativePath);
    canonicalPaths.push(relativePath);
  }
  return canonicalPaths.sort();
}

/**
 * Rewrite an existing canonical file by editing its parsed YAML document key by
 * key instead of re-serializing the plan value wholesale, so authored comments
 * and formatting outside the keys a mutation actually changes survive. New
 * files have no authored content to preserve and take the plain serialization.
 * Staged validation still covers the exact published bytes: this runs before
 * validateStagedProduct, and publication copies these staged bytes verbatim.
 * @param {string} target - Absolute staged path of the canonical file.
 * @param {string} relativePath - Root-relative canonical path (for diagnostics).
 * @param {object} value - The replacement YAML mapping from the operation plan.
 * @returns {string} The staged file's new YAML source.
 */
function serializeReplacement(target, relativePath, value) {
  let source;
  try {
    source = readFileSync(target, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return stringify(value);
  }
  const document = parseDocument(source, { keepSourceTokens: true, strict: true, uniqueKeys: true });
  if (document.errors.length > 0) {
    throw new Error(
      `invalid YAML in canonical replacement ${relativePath}: ${document.errors.map((error) => error.message).join("; ")}`,
    );
  }
  const current = document.toJSON();
  if (current === null || typeof current !== "object" || Array.isArray(current)) return stringify(value);
  for (const [key, next] of Object.entries(value)) {
    if (key in current && JSON.stringify(current[key]) === JSON.stringify(next)) continue;
    const existing = document.get(key, true);
    if (isScalar(existing) && (next === null || typeof next !== "object")) {
      existing.value = next;
    } else if (
      isSeq(existing) &&
      Array.isArray(next) &&
      next.length > existing.items.length &&
      next.every((item) => item === null || typeof item !== "object") &&
      existing.items.every((item, index) => isScalar(item) && item.value === next[index])
    ) {
      for (const item of next.slice(existing.items.length)) existing.add(document.createNode(item));
    } else {
      document.set(key, document.createNode(next));
    }
  }
  for (const key of Object.keys(current)) {
    if (!(key in value)) document.delete(key);
  }
  return document.toString();
}

function normalizeCanonicalPath(relativePath) {
  if (typeof relativePath !== "string") throw new TypeError("canonical replacement requires path");
  const normalized = relativePath.split(path.sep).join("/");
  if (
    normalized !== "product.yaml" &&
    !/^model\/(?:domains|concepts|relationships|use-cases|interfaces|guarantees)\/[^/]+\.yaml$/.test(normalized)
  ) {
    throw new Error(`Invalid canonical YAML replacement path ${JSON.stringify(relativePath)}`);
  }
  return normalized;
}

// A canonical file that fails to load (invalid YAML, duplicate ID) is a source
// fix, reported like any other validation failure against the real root.
function loadStagedSnapshot(stagingRoot, root) {
  try {
    return loadProductSnapshot(detectProductLayout(stagingRoot));
  } catch (error) {
    if (error.code !== undefined) throw error;
    throw validationFailureError(root, [error.message.split(stagingRoot).join(root)]);
  }
}

// sourceFiles maps a staged canonical path to the user-supplied file it came
// from (create --file): that canonical path was never published, so its
// diagnostics name the user's file instead.
function validateStagedProduct(stagingRoot, root, sourceFiles = {}) {
  const check = validateProduct(stagingRoot);
  if (check.errors.length === 0) return;
  const errors = check.errors.map((line) => {
    const file = line.slice(0, line.indexOf(": "));
    return Object.hasOwn(sourceFiles, file) ? `${sourceFiles[file]}${line.slice(file.length)}` : line;
  });
  throw validationFailureError(root, errors, { suppliedFiles: Object.values(sourceFiles) });
}

/**
 * Build the error for a failed product validation. Validation failures are
 * model failures, not CLI-input failures, so the Next: line must point at the
 * real unblock instead of the per-command usage hint: referential lifecycle
 * blockers name the referencing file and the edit-regenerate-retry path,
 * base-retention failures name the sanctioned remedies, unknown fields (often
 * a model written for a newer ddduck) name the field and the upgrade path with
 * the installed version, an unsupported schemaVersion names the supported value
 * and the same upgrade path, and everything else is a source-file fix.
 * @param {string} root - Product root the validation ran against.
 * @param {string[]} errors - Checker diagnostics, one per line.
 * @param {{suppliedFiles?: string[], check?: boolean}} [options] - Diagnostic file names that are user-supplied input files (no upgrade hint for their unknown fields), and whether the failure comes from `ddduck check` (the only command that accepts --docs-exclude).
 * @returns {Error} Error with a tailored nextAction property.
 */
export function validationFailureError(root, errors, { suppliedFiles = [], check = false } = {}) {
  const error = new Error(`Validation failed for ${root}:\n${errors.join("\n")}`);
  const referencingFiles = [
    ...new Set(
      errors
        .filter((line) => /: (?:non-effective guarantee|split successor must be) /.test(line))
        .map((line) => line.slice(0, line.indexOf(":"))),
    ),
  ];
  const unknownFieldLines = errors.filter((line) => unknownFieldPattern.test(line));
  const unknownFields = [...new Set(unknownFieldLines.map((line) => unknownFieldPattern.exec(line)[1]))];
  // A field typo in a file the user just wrote is not a newer-ddduck symptom.
  const suppliedOnly = unknownFieldLines.every((line) => suppliedFiles.includes(line.slice(0, line.indexOf(": "))));
  const schemaVersionFiles = [
    ...new Set(
      errors.filter((line) => schemaVersionPattern.test(line)).map((line) => line.slice(0, line.indexOf(":"))),
    ),
  ];
  if (referencingFiles.length > 0) {
    error.nextAction = `Edit ${referencingFiles.join(", ")} to remove or replace the blocking guarantee reference, run ddduck generate --root ${shellQuote(root)}, and retry.`;
  } else if (errors.some((line) => line.startsWith("guarantee disappeared from the product"))) {
    error.nextAction =
      "Restore the guarantee record from the base product, or record the transition with ddduck retire or ddduck split, then re-run ddduck check.";
  } else if (schemaVersionFiles.length > 0 && !errors.some((line) => retentionBlockerPattern.test(line))) {
    error.nextAction =
      `Set schemaVersion to "1" (a quoted string) in ${schemaVersionFiles.join(", ")}; ` +
      `if the model was written for a newer ddduck, upgrade ddduck (installed: ${installedDdduckVersion()}) and retry.`;
  } else if (unknownFields.length > 0 && !errors.some((line) => retentionBlockerPattern.test(line))) {
    const fields = `unknown field${unknownFields.length === 1 ? "" : "s"} ${unknownFields.join(", ")}`;
    error.nextAction = suppliedOnly
      ? `Remove or rename the ${fields} in the listed input file, then retry.`
      : `Remove or rename the ${fields} in the listed source files; ` +
        `if the model was written for a newer ddduck, upgrade ddduck (installed: ${installedDdduckVersion()}) and retry.`;
  } else if (errors.some((line) => / missing documentation reference /.test(line))) {
    // --docs-exclude scopes check alone; mutations honour only the config ignore list.
    error.nextAction = check
      ? "Fix the listed source files; to leave a directory out of the documentation-reference scan, " +
        "pass ddduck check --docs-exclude <dir> or add it to the repository config ignore list, then re-run ddduck check."
      : "Fix the listed source files, or add the directory name to the repository config ignore list " +
        "to leave it out of the documentation-reference scan, then retry.";
  } else {
    error.nextAction = "Fix the listed source files, then re-run ddduck check.";
  }
  return error;
}

// Base-retention diagnostics from validateGuaranteeHistory other than a
// disappeared guarantee. Fixing an unknown field cannot unblock them, so they
// keep the generic action instead of the unknown-field one.
const retentionBlockerPattern = /: (?:illegal guarantee status transition|closed guarantee must keep) |^base: /;

// Matches the checker's schemaVersion const diagnostic (see schemaErrorMessage
// in check-model.mjs): an unsupported or unquoted format version.
const schemaVersionPattern = /: schema validation failed at \/schemaVersion: must be equal to constant/;

// Matches the checker's named unknown-field schema diagnostic (see
// schemaErrorMessage in check-model.mjs) and captures the quoted field name.
const unknownFieldPattern = /: schema validation failed at [^\n]*?: unknown field ("(?:[^"\\]|\\.)*")/;

function installedDdduckVersion() {
  try {
    return JSON.parse(
      readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "package.json"), "utf8"),
    ).version;
  } catch {
    return "unknown";
  }
}

// Parents (the Model, then Domains) before the nodes they list, then the
// generated views. Every order leaves an invalid intermediate state for a
// create; the journal, not the order, is what makes recovery possible.
function orderParentsFirst(entries) {
  const rank = ({ relativePath }) => {
    if (relativePath === "product.yaml") return 0;
    if (relativePath.startsWith("model/domains/")) return 1;
    if (relativePath.startsWith("model/")) return 2;
    return 3;
  };
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((left, right) => rank(left.entry) - rank(right.entry) || left.index - right.index)
    .map(({ entry }) => entry);
}

const publishJournalName = "publish-journal.json";

function digestFile(filePath) {
  try {
    return createHash("sha256").update(readFileSync(filePath)).digest("hex");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Record, inside staging, every target's before-image and after-image digest.
// Written (atomically) only after staged validation passed, so its presence
// means the staged bytes are publishable as a whole.
function writePublishJournal(stagingRoot, publication) {
  const journal = {
    pid: process.pid,
    entries: publication.map(({ relativePath, targetPath }) => ({
      path: relativePath,
      before: digestFile(targetPath),
      after: digestFile(resolveContainedOutput(stagingRoot, relativePath)),
    })),
  };
  const journalPath = path.join(stagingRoot, publishJournalName);
  writeFileSync(`${journalPath}.tmp`, `${JSON.stringify(journal, null, 2)}\n`);
  renameSync(`${journalPath}.tmp`, journalPath);
}

// A journaled removal (after-image null): the generated view no longer exists.
function removePublishedFile(targetPath) {
  rmSync(targetPath, { force: true });
}

// Copy to a temporary sibling, then rename over the target: a reader or a
// crash sees the old file or the new one, never a truncated one.
function publishFile(sourcePath, targetPath, copyFile = copyFileSync) {
  mkdirSync(path.dirname(targetPath), { recursive: true });
  const temporaryPath = `${targetPath}.tmp-${process.pid}`;
  try {
    copyFile(sourcePath, temporaryPath);
    renameSync(temporaryPath, targetPath);
  } catch (error) {
    rmSync(temporaryPath, { force: true });
    throw error;
  }
}

/**
 * Finish a publish that an interrupted operation journaled. Each target must
 * still hold its before-image (not yet published) or its after-image (already
 * published); anything else is a hand edit made since, and the roll-forward is
 * refused without writing, so no edit is ever overwritten.
 * @param {string} root - Real product root.
 * @param {string} stage - Interrupted staging directory holding the journal.
 * @returns {string[]} The journaled paths the interrupted operation changed (before differs from after), now all published.
 */
function rollPublishForward(root, stage) {
  const journalPath = path.join(stage, publishJournalName);
  let journal;
  try {
    journal = JSON.parse(readFileSync(journalPath, "utf8"));
  } catch (error) {
    throw interruptedPublishError(root, stage, `its publish journal is unreadable (${error.message})`);
  }
  const entries = Array.isArray(journal?.entries) ? journal.entries : [];
  const pending = [];
  for (const entry of entries) {
    const relativePath = typeof entry?.path === "string" ? normalizePublishedPath(entry.path) : null;
    if (relativePath === null) throw interruptedPublishError(root, stage, "its publish journal names an invalid path");
    const targetPath = resolveContainedOutput(root, relativePath);
    const sourcePath = resolveContainedOutput(stage, relativePath);
    if (digestFile(sourcePath) !== entry.after) {
      throw interruptedPublishError(root, stage, `its staged copy of ${relativePath} does not match the journal`);
    }
    const current = digestFile(targetPath);
    if (current === entry.after) continue;
    if (current !== entry.before) {
      throw interruptedPublishError(
        root,
        stage,
        `${relativePath} changed after the interrupted operation (it matches neither the version before nor the version being published)`,
      );
    }
    pending.push({ relativePath, targetPath, sourcePath, remove: entry.after === null });
  }
  preflightPublicationTargets(
    root,
    pending.map(({ relativePath, targetPath }) => ({ relativePath, targetPath })),
  );
  for (const { targetPath, sourcePath, remove } of pending) {
    if (remove) removePublishedFile(targetPath);
    else publishFile(sourcePath, targetPath);
  }
  if (Number.isInteger(journal.pid)) {
    for (const entry of entries) {
      rmSync(`${resolveContainedOutput(root, normalizePublishedPath(entry.path))}.tmp-${journal.pid}`, { force: true });
    }
  }
  return entries.filter((entry) => entry.before !== entry.after).map((entry) => normalizePublishedPath(entry.path));
}

/**
 * Whether every target a publish journal names still holds its before-image,
 * so the interrupted publish wrote nothing and can be discarded. An unreadable
 * or malformed journal is not untouched: roll-forward reports it instead.
 * @param {string} root - Real product root.
 * @param {string} stage - Staging directory holding the journal.
 * @returns {boolean} True when no journaled target was written.
 */
function journaledTargetsUntouched(root, stage) {
  try {
    const journal = JSON.parse(readFileSync(path.join(stage, publishJournalName), "utf8"));
    const entries = Array.isArray(journal?.entries) ? journal.entries : [];
    return entries.every((entry) => {
      const relativePath = typeof entry?.path === "string" ? normalizePublishedPath(entry.path) : null;
      if (relativePath === null) return false;
      const before = entry.before ?? null;
      return before === entry.after || digestFile(resolveContainedOutput(root, relativePath)) === before;
    });
  } catch {
    return false;
  }
}

function normalizePublishedPath(relativePath) {
  if (isGeneratedPath(relativePath)) return relativePath;
  try {
    return normalizeCanonicalPath(relativePath);
  } catch {
    return null;
  }
}

function interruptedPublishError(root, stage, reason) {
  const error = new Error(`Cannot finish the interrupted publish recorded in ${stage}: ${reason}`);
  error.nextAction =
    `Reconcile the listed file by hand (the validated version is in ${stage}), delete ${stage}, ` +
    `then run ddduck generate --root ${shellQuote(root)}.`;
  return error;
}
