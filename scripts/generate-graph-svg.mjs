#!/usr/bin/env node

/**
 * Renders generated/graph/model-graph.json to the SVG graph views:
 * generated/graph/domain-map.svg (one box per domain, one arrow per direction
 * between two domains) and generated/graph/domains/<slug>.svg (one detail view
 * per domain). The DOT comes from lib/model-graph-views.mjs; rendering uses the
 * Graphviz WASM engine (@hpcc-js/wasm): pure JS + WASM, no system binary, so it
 * stays offline and deterministic. Because rendering is async, init, the
 * operation runner, check, and query all invoke this script as a child process.
 * Writing also removes view files that no longer match a domain, and the
 * obsolete single-graph generated/graph/model-graph.svg.
 */

import { lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { graphViewPaths, modelGraphViewDots } from "./lib/model-graph-views.mjs";
import { resolveContainedOutput } from "./lib/product-paths.mjs";
import { resolveProductRoot } from "./lib/product-root-resolver.mjs";
import { standaloneOptionValue } from "./lib/cli-contract.mjs";

export const jsonInputPath = path.join("generated", "graph", "model-graph.json");

// Product-relative, slash-separated paths: the generated-view contract (check,
// query, operation results) speaks in these.
export const graphViewDirectory = "generated/graph";
export const domainMapPath = `${graphViewDirectory}/domain-map.svg`;
export const domainViewDirectory = `${graphViewDirectory}/domains`;
// Earlier ddduck versions drew the whole model as one SVG here. It is no
// longer generated; `generate` removes it and `check` reports it as stale.
export const obsoleteGraphViewPaths = Object.freeze([`${graphViewDirectory}/model-graph.svg`]);

const domainViewPattern = /^generated\/graph\/domains\/[a-z0-9][a-z0-9-]*\.svg$/;

/**
 * Whether a product-relative path is a graph view this script owns: the
 * domain map, a domain view, or the obsolete single-graph SVG.
 * @param {string} relativePath - Slash-separated, product-relative path.
 * @returns {boolean} True for a graph view path.
 */
export function isGraphViewPath(relativePath) {
  return (
    relativePath === domainMapPath ||
    domainViewPattern.test(relativePath) ||
    obsoleteGraphViewPaths.includes(relativePath)
  );
}

/**
 * The product-relative paths of every graph view the model should have.
 * @param {object} modelGraph - Parsed model-graph.json.
 * @returns {string[]} Domain map first, then one view per domain.
 */
export function expectedGraphViewPaths(modelGraph) {
  return graphViewPaths(modelGraph).map((viewPath) => `${graphViewDirectory}/${viewPath}`);
}

/**
 * Graph view files present below a root that the model no longer expects:
 * domain views of removed or renamed domains, and the obsolete single-graph
 * SVG. Only `*.svg` files directly in the domain view directory are
 * considered, so nothing else a user keeps there is ever touched.
 * @param {string} rootPath - Product root path.
 * @param {string[]} expectedPaths - From expectedGraphViewPaths.
 * @returns {string[]} Sorted product-relative paths of the stale files.
 */
export function unexpectedGraphViewPaths(rootPath, expectedPaths) {
  const expected = new Set(expectedPaths);
  const present = obsoleteGraphViewPaths.filter((relativePath) => isRegularFile(rootPath, relativePath));
  let entries = [];
  try {
    entries = readdirSync(path.join(rootPath, ...domainViewDirectory.split("/")), { withFileTypes: true });
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
  }
  for (const entry of entries) {
    const relativePath = `${domainViewDirectory}/${entry.name}`;
    if (entry.isFile() && domainViewPattern.test(relativePath)) present.push(relativePath);
  }
  return present.filter((relativePath) => !expected.has(relativePath)).sort();
}

function isRegularFile(rootPath, relativePath) {
  try {
    return lstatSync(path.join(rootPath, ...relativePath.split("/"))).isFile();
  } catch {
    return false;
  }
}

// Load the Graphviz WASM instance once and share it across renders. Loading is
// the only async step; `.dot()` is synchronous, so a single cached instance
// serves every call without re-initializing the WASM module.
let graphvizInstance;
function loadGraphviz() {
  if (!graphvizInstance) {
    graphvizInstance = import("@hpcc-js/wasm/graphviz").then(({ Graphviz }) => Graphviz.load());
  }
  return graphvizInstance;
}

/**
 * Render a DOT string to SVG with the Graphviz `dot` layout. Isolated so the
 * backend can be swapped without touching the view builders.
 * @param {string} dot - DOT source.
 * @returns {Promise<string>} The rendered SVG.
 */
export async function renderDotToSvg(dot) {
  const graphviz = await loadGraphviz();
  return graphviz.dot(dot);
}

/**
 * Build every graph view's bytes. Shared by the writer and the freshness check
 * so both agree byte-for-byte.
 * @param {object} modelGraph - Parsed model-graph.json.
 * @returns {Promise<Map<string, string>>} Product-relative path → SVG, in view order.
 */
export async function buildGraphViewSvgs(modelGraph) {
  const views = new Map();
  for (const view of modelGraphViewDots(modelGraph)) {
    views.set(`${graphViewDirectory}/${view.path}`, await renderDotToSvg(view.dot));
  }
  return views;
}

function readModelGraph(rootPath) {
  const inputPath = resolveContainedOutput(rootPath, jsonInputPath);
  try {
    return JSON.parse(readFileSync(inputPath, "utf8"));
  } catch (cause) {
    throw new Error(`cannot read ${jsonInputPath}; run \`generate-graph\` first (${cause.message})`, { cause });
  }
}

/**
 * Write every graph view below the product root and remove the view files the
 * model no longer expects.
 * @param {string} rootPath - Product root path.
 * @returns {Promise<{written: string[], removed: string[]}>} Product-relative paths written and removed.
 */
export async function writeGraphViews(rootPath) {
  const views = await buildGraphViewSvgs(readModelGraph(rootPath));
  for (const [relativePath, svg] of views) {
    const absolutePath = resolveContainedOutput(rootPath, relativePath);
    mkdirSync(path.dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, svg);
  }
  const removed = unexpectedGraphViewPaths(rootPath, [...views.keys()]);
  for (const relativePath of removed) rmSync(resolveContainedOutput(rootPath, relativePath), { force: true });
  return { written: [...views.keys()], removed };
}

function parseArgs(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--root") {
      parsed.root = standaloneOptionValue(args, index);
      index += 1;
      continue;
    }
    if (arg === "--verbose") {
      parsed.verbose = true;
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return parsed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = parseArgs(process.argv.slice(2));
  const root = resolveProductRoot({ explicitRoot: options.root });
  const { written, removed } = await writeGraphViews(root);
  if (options.verbose) {
    for (const writtenPath of written) console.log(`wrote ${writtenPath}`);
    for (const removedPath of removed) console.log(`removed ${removedPath}`);
  }
}
