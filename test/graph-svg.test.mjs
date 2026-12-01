import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { compareText } from "../scripts/lib/compare-text.mjs";
import {
  DOMAIN_PALETTE,
  domainMapDot,
  domainSlugs,
  domainViewDot,
  graphViewPaths,
  modelGraphViewDots,
} from "../scripts/lib/model-graph-views.mjs";
import {
  buildGraphViewSvgs,
  domainMapPath,
  expectedGraphViewPaths,
  isGraphViewPath,
  renderDotToSvg,
  unexpectedGraphViewPaths,
  writeGraphViews,
} from "../scripts/generate-graph-svg.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const remindersRoot = path.join(here, "..", "examples", "reminders", "ddd");
const remindersGraph = JSON.parse(
  readFileSync(path.join(remindersRoot, "generated", "graph", "model-graph.json"), "utf8"),
);

// Two domains with concept-level relationships both ways plus one internal one,
// two isolated concepts, guarantees, and a use case that must not be drawn.
const shopGraph = {
  modelId: "model:shop",
  modelName: "Shop",
  nodes: [
    { id: "model:shop", kind: "Model", name: "Shop" },
    { id: "domain:sales", kind: "Domain", name: "Sales", purpose: "Sell things." },
    { id: "domain:catalog", kind: "Domain", name: "Catalog" },
    { id: "concept:order", kind: "Concept", name: "Order", ownerDomain: "domain:sales" },
    { id: "concept:line", kind: "Concept", name: "Line", ownerDomain: "domain:sales" },
    { id: "concept:coupon", kind: "Concept", name: "Coupon", ownerDomain: "domain:sales" },
    { id: "concept:product", kind: "Concept", name: "Product", ownerDomain: "domain:catalog" },
    { id: "concept:brand", kind: "Concept", name: "Brand", ownerDomain: "domain:catalog" },
    { id: "SALES-INV-01", kind: "Guarantee", ownerDomain: "domain:sales" },
    { id: "SALES-INV-02", kind: "Guarantee", ownerDomain: "domain:sales" },
    { id: "use-case:checkout", kind: "UseCase", name: "Checkout" },
  ],
  edges: [
    { from: "model:shop", to: "domain:sales", kind: "owns" },
    { from: "concept:order", to: "concept:line", kind: "relationship", relationshipType: "has" },
    { from: "concept:line", to: "concept:product", kind: "relationship", relationshipType: "refers-to" },
    { from: "concept:order", to: "concept:product", kind: "relationship", relationshipType: "lists" },
    { from: "concept:product", to: "concept:order", kind: "relationship", relationshipType: "appears-in" },
    { from: "use-case:checkout", to: "SALES-INV-01", kind: "establishes" },
  ],
};

test("graphViewPaths lists the domain map then one view per domain, by domain id", () => {
  assert.deepEqual(graphViewPaths(shopGraph), ["domain-map.svg", "domains/catalog.svg", "domains/sales.svg"]);
  assert.deepEqual(
    modelGraphViewDots(shopGraph).map((view) => view.path),
    graphViewPaths(shopGraph),
  );
  assert.deepEqual(expectedGraphViewPaths(shopGraph), [
    "generated/graph/domain-map.svg",
    "generated/graph/domains/catalog.svg",
    "generated/graph/domains/sales.svg",
  ]);
});

test("domainSlugs strips the domain prefix and keeps colliding slugs distinct", () => {
  const slugs = domainSlugs([{ id: "domain:Order_Flow" }, { id: "domain:order-flow" }, { id: "domain:order--flow" }]);
  assert.deepEqual([...slugs.values()], ["order-flow", "order-flow-2", "order-flow-3"]);
});

test("the domain map draws one box per domain and one counted arrow per direction", () => {
  const dot = domainMapDot(shopGraph);
  assert.match(dot, /^digraph "Shop" \{/);
  assert.match(dot, /"domain:sales" \[shape=box/);
  assert.match(dot, /"domain:catalog" \[shape=box/);
  // Sales → Catalog groups two relationships (refers-to, lists); Catalog → Sales one.
  assert.match(dot, /"domain:sales" -> "domain:catalog" \[label="2"/);
  assert.match(dot, /"domain:catalog" -> "domain:sales" \[label="1"/);
  // The internal relationship (Order has Line) is counted in the box, not drawn.
  assert.match(dot, /3 concepts · 2 guarantees<BR\/>[^>]*>?1 internal relationship/);
  // Boxes link to their domain view; nothing else from the model is drawn.
  assert.match(dot, /href="domains\/sales.svg"/);
  assert.doesNotMatch(dot, /use-case:checkout|SALES-INV-01|model:shop/);
});

test("a domain view draws its related concepts, the other domain's dashed, and every touching relationship", () => {
  const dot = domainViewDot(shopGraph, "domain:sales");
  const [sales, catalog] = [DOMAIN_PALETTE[1], DOMAIN_PALETTE[0]]; // sorted ids: catalog, sales
  assert.match(dot, new RegExp(`"concept:order" \\[[^\\]]*style="rounded,filled", fillcolor="${sales.fill}"`));
  assert.match(
    dot,
    new RegExp(`"concept:product" \\[[^\\]]*style="rounded,filled,dashed", fillcolor="${catalog.fill}"`),
  );
  for (const type of ["has", "refers-to", "lists", "appears-in"]) assert.match(dot, new RegExp(`label="${type}"`));
  // The header matches the domain map's numbers and names the isolated concept.
  assert.match(dot, /3 concepts · 4 relationships · 2 guarantees \(see model-overview.md\)/);
  assert.match(dot, /Outgoing: Catalog 2 — Incoming: Catalog 1/);
  assert.match(dot, /Concepts without relationships: Coupon/);
  assert.doesNotMatch(dot, /"concept:coupon" \[/);
  // The legend lists this domain, then the related domains, once each.
  assert.match(dot, /THIS DOMAIN.*Sales.*RELATED DOMAINS.*Catalog.*ARROWS/);
  assert.doesNotMatch(dot, /other domain/);
});

test("a domain view gives its most-related concept a heavier border, and nobody when all tie", () => {
  const dot = domainViewDot(shopGraph, "domain:sales");
  assert.match(dot, /"concept:order" \[[^\]]*penwidth=2.8/); // 3 relationships
  assert.match(dot, /"concept:line" \[[^\]]*penwidth=1.4/); // 2 relationships

  const tied = {
    nodes: [
      { id: "domain:a", kind: "Domain", name: "A" },
      { id: "concept:x", kind: "Concept", name: "X", ownerDomain: "domain:a" },
      { id: "concept:y", kind: "Concept", name: "Y", ownerDomain: "domain:a" },
    ],
    edges: [{ from: "concept:x", to: "concept:y", kind: "relationship", relationshipType: "pairs" }],
  };
  assert.doesNotMatch(domainViewDot(tied, "domain:a"), /penwidth=2.8/);
});

test("a domain related only at domain level lists its concepts without calling them unrelated", () => {
  const graph = {
    nodes: [
      { id: "domain:docs", kind: "Domain", name: "Docs" },
      { id: "domain:model", kind: "Domain", name: "Model" },
      { id: "concept:page", kind: "Concept", name: "Page", ownerDomain: "domain:docs" },
    ],
    edges: [{ from: "domain:docs", to: "domain:model", kind: "relationship", relationshipType: "reads" }],
  };
  const dot = domainViewDot(graph, "domain:docs");
  assert.match(dot, /Concepts: Page/);
  assert.doesNotMatch(dot, /without relationships/);
  assert.match(dot, /"domain:model" \[label=<Model <FONT POINT-SIZE="8">\(domain\)<\/FONT>>/);
  assert.match(domainMapDot(graph), /"domain:docs" -> "domain:model" \[label="1"/);
});

test("views escape names as HTML and DOT text", () => {
  const graph = {
    modelName: 'Q&A "shop"',
    nodes: [
      { id: "domain:a", kind: "Domain", name: "A <b>" },
      { id: "concept:x", kind: "Concept", name: 'X & "Y"', ownerDomain: "domain:a" },
    ],
    edges: [],
  };
  assert.match(domainMapDot(graph), /^digraph "Q&A \\"shop\\""/);
  assert.match(domainMapDot(graph), /A &lt;b&gt;/);
  assert.match(domainViewDot(graph, "domain:a"), /Concepts without relationships: X &amp; &quot;Y&quot;/);
});

test("a model without domains still renders a domain map and no domain views", async () => {
  const graph = { modelName: "Empty", nodes: [{ id: "model:e", kind: "Model", name: "Empty" }], edges: [] };
  assert.deepEqual(graphViewPaths(graph), ["domain-map.svg"]);
  assert.match(domainMapDot(graph), /this model has no domains yet/);
  assert.match(await renderDotToSvg(domainMapDot(graph)), /<svg /);
});

test("every view renders to a deterministic SVG", async () => {
  const first = await buildGraphViewSvgs(remindersGraph);
  const second = await buildGraphViewSvgs(remindersGraph);
  assert.deepEqual([...first.keys()], expectedGraphViewPaths(remindersGraph));
  for (const [viewPath, svg] of first) {
    assert.match(svg, /^<\?xml[\s\S]*<svg /, `${viewPath} is not an SVG document`);
    assert.equal(second.get(viewPath), svg, `${viewPath} differs between renders`);
  }
});

test("isGraphViewPath recognizes the map, domain views and the obsolete single graph only", () => {
  assert.equal(isGraphViewPath(domainMapPath), true);
  assert.equal(isGraphViewPath("generated/graph/domains/members.svg"), true);
  assert.equal(isGraphViewPath("generated/graph/model-graph.svg"), true);
  assert.equal(isGraphViewPath("generated/graph/domains/nested/members.svg"), false);
  assert.equal(isGraphViewPath("generated/graph/domains/members.png"), false);
  assert.equal(isGraphViewPath("generated/graph/model-graph.json"), false);
});

test("writeGraphViews writes every view and removes the stale ones, leaving other files alone", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "ddduck-graph-views-"));
  try {
    cpSync(remindersRoot, root, { recursive: true });
    const domains = path.join(root, "generated", "graph", "domains");
    mkdirSync(domains, { recursive: true });
    writeFileSync(path.join(root, "generated", "graph", "model-graph.svg"), "<svg>old</svg>\n");
    writeFileSync(path.join(domains, "gone.svg"), "<svg>gone</svg>\n");
    writeFileSync(path.join(domains, "notes.md"), "kept\n");

    assert.deepEqual(unexpectedGraphViewPaths(root, expectedGraphViewPaths(remindersGraph)), [
      "generated/graph/domains/gone.svg",
      "generated/graph/model-graph.svg",
    ]);
    const { written, removed } = await writeGraphViews(root);
    assert.deepEqual(written, expectedGraphViewPaths(remindersGraph));
    assert.deepEqual(removed, ["generated/graph/domains/gone.svg", "generated/graph/model-graph.svg"]);
    for (const relativePath of written) assert.ok(existsSync(path.join(root, relativePath)), relativePath);
    assert.equal(existsSync(path.join(domains, "gone.svg")), false);
    assert.equal(existsSync(path.join(root, "generated", "graph", "model-graph.svg")), false);
    assert.equal(readFileSync(path.join(domains, "notes.md"), "utf8"), "kept\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ordering is locale independent, so generated bytes match on every machine", () => {
  // Without a pinned locale, Swedish puts Zebra first and Czech sorts "ch"
  // after "h"; the pinned English collation answers the same everywhere.
  assert.deepEqual(["Zebra", "Äpple", "Ångström"].sort(compareText), ["Ångström", "Äpple", "Zebra"]);
  assert.deepEqual(["concept:house", "concept:chat"].sort(compareText), ["concept:chat", "concept:house"]);
  const graph = {
    nodes: [
      { id: "domain:a", kind: "Domain", name: "A" },
      { id: "concept:z", kind: "Concept", name: "Zebra", ownerDomain: "domain:a" },
      { id: "concept:o", kind: "Concept", name: "Ångström", ownerDomain: "domain:a" },
      { id: "concept:p", kind: "Concept", name: "Äpple", ownerDomain: "domain:a" },
    ],
    edges: [],
  };
  assert.match(domainViewDot(graph, "domain:a"), /Concepts without relationships: Ångström, Äpple, Zebra/);
});

test("the generated views do not change with the machine's locale", () => {
  const render = (locale) =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { readFileSync } from "node:fs";
         import { modelGraphViewDots } from ${JSON.stringify(path.join(here, "..", "scripts", "lib", "model-graph-views.mjs"))};
         const graph = JSON.parse(readFileSync(${JSON.stringify(path.join(remindersRoot, "generated", "graph", "model-graph.json"))}, "utf8"));
         graph.nodes.push(
           { id: "concept:chat", kind: "Concept", name: "Chat", ownerDomain: "domain:members" },
           { id: "concept:house", kind: "Concept", name: "Ångström", ownerDomain: "domain:members" },
         );
         process.stdout.write(JSON.stringify(modelGraphViewDots(graph)));`,
      ],
      { encoding: "utf8", env: { ...process.env, LANG: locale, LC_ALL: locale } },
    );
  const [english, swedish, czech] = ["en_US.UTF-8", "sv_SE.UTF-8", "cs_CZ.UTF-8"].map(render);
  assert.equal(english.status, 0, english.stderr);
  assert.equal(swedish.stdout, english.stdout);
  assert.equal(czech.stdout, english.stdout);
});
