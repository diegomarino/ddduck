/**
 * Pure translation from model-graph.json to the DOT sources of the graph views:
 * one domain map (a box per domain, one arrow per direction between two
 * domains, labelled with how many relationships it groups) and one detail view
 * per domain (its related concepts plus the concepts of other domains they
 * touch, with a header and a legend). Each view answers one question and draws
 * only what answers it: guarantees, use cases and ownership edges are left to
 * model-overview.md and the JSON/NDJSON graph.
 *
 * Every function here is deterministic: inputs are sorted before they are
 * emitted, so the same model always yields byte-identical DOT.
 */

import { compareText } from "./compare-text.mjs";

// Pastel fill plus a darker stroke of the same hue, assigned to domains in
// sorted-id order and cycled, so a domain keeps its color in every view.
export const DOMAIN_PALETTE = Object.freeze([
  { fill: "#dbe9f8", stroke: "#5b8bc4" }, // blue
  { fill: "#dcf0dc", stroke: "#5f9e64" }, // green
  { fill: "#fbe6cc", stroke: "#c48a3f" }, // apricot
  { fill: "#e8def6", stroke: "#8a6cbf" }, // lavender
  { fill: "#f8dbe1", stroke: "#c06a80" }, // rose
  { fill: "#d5efee", stroke: "#4f9c99" }, // teal
  { fill: "#f3efc9", stroke: "#a39a3c" }, // butter
  { fill: "#e3e7ec", stroke: "#6b7785" }, // grey
]);
const UNASSIGNED = { fill: "#ffffff", stroke: "#9aa5b1" };

const FONT = 'fontname="Helvetica"';
const INK = "#323f4b";
const MUTE = "#616e7c";
const EDGE = "#7b8794";

function dotString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}

function htmlText(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

const byId = (left, right) => compareText(left.id, right.id);
const byName = (left, right) => compareText(displayName(left), displayName(right)) || compareText(left.id, right.id);

function displayName(node) {
  return node.name ?? node.id;
}

/**
 * The file-name slug of a domain view: the domain id without its `domain:`
 * prefix, reduced to lowercase alphanumerics and dashes. Collisions get the
 * first free numeric suffix in sorted-id order, so the mapping is stable.
 * @param {object[]} domains - Domain nodes sorted by id.
 * @returns {Map<string, string>} Domain id → slug.
 */
export function domainSlugs(domains) {
  const slugs = new Map();
  const taken = new Set();
  for (const domain of domains) {
    const base =
      domain.id
        .replace(/^domain:/, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || "domain";
    let slug = base;
    for (let suffix = 2; taken.has(slug); suffix += 1) slug = `${base}-${suffix}`;
    taken.add(slug);
    slugs.set(domain.id, slug);
  }
  return slugs;
}

/**
 * Index the graph once for every view: domains, their colors and slugs, the
 * concepts and guarantee counts each owns, and the relationship edges with the
 * domain each endpoint belongs to (a Domain endpoint belongs to itself, so
 * domain-to-domain relationships are drawn like concept ones).
 * @param {{modelId?: string, modelName?: string, nodes?: object[], edges?: object[]}} modelGraph - Parsed model-graph.json.
 * @returns {object} The shared index.
 */
export function indexModelGraph(modelGraph) {
  const nodes = [...(modelGraph.nodes ?? [])].sort(byId);
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const domains = nodes.filter((node) => node.kind === "Domain");
  const domainIds = new Set(domains.map((domain) => domain.id));
  const color = new Map(domains.map((domain, index) => [domain.id, DOMAIN_PALETTE[index % DOMAIN_PALETTE.length]]));
  const domainOf = (node) => {
    if (!node) return undefined;
    if (node.kind === "Domain") return node.id;
    return domainIds.has(node.ownerDomain) ? node.ownerDomain : undefined;
  };
  const relationships = (modelGraph.edges ?? [])
    .filter((edge) => edge.kind === "relationship" && nodeById.has(edge.from) && nodeById.has(edge.to))
    .map((edge) => ({
      ...edge,
      type: edge.relationshipType ?? edge.label ?? "relates-to",
      fromDomain: domainOf(nodeById.get(edge.from)),
      toDomain: domainOf(nodeById.get(edge.to)),
    }))
    .sort(
      (left, right) =>
        compareText(left.from, right.from) ||
        compareText(left.to, right.to) ||
        compareText(left.type, right.type) ||
        compareText(String(left.id), String(right.id)),
    );
  const concepts = (domainId) =>
    nodes.filter((node) => node.kind === "Concept" && node.ownerDomain === domainId).sort(byName);
  const guaranteeCount = (domainId) =>
    nodes.filter((node) => node.kind === "Guarantee" && node.ownerDomain === domainId).length;

  return {
    title: modelGraph.modelName ?? modelGraph.modelId ?? "model",
    nodeById,
    domains,
    slugs: domainSlugs(domains),
    colorOf: (domainId) => color.get(domainId) ?? UNASSIGNED,
    domainOf,
    relationships,
    concepts,
    guaranteeCount,
  };
}

function graphHeader(name, label, attrs) {
  return [
    `digraph ${dotString(name)} {`,
    `  graph [${FONT}, pad=0.35, bgcolor="white", labelloc="t", labeljust="l", ${attrs}, label=<${label}>];`,
    `  node [${FONT}, fontsize=11];`,
    `  edge [${FONT}, fontsize=9, color="${EDGE}", fontcolor="${MUTE}", arrowsize=0.6, penwidth=1.1];`,
  ];
}

// Title plus subtitle lines in ONE cell (left-aligned line breaks): separate
// rows would be stretched apart when a taller legend sits beside them.
function titleCell(title, lines) {
  const body = lines.map((line) => `<FONT POINT-SIZE="10" COLOR="${MUTE}">${line}</FONT><BR ALIGN="LEFT"/>`).join("");
  return (
    `<TD ALIGN="LEFT" VALIGN="TOP" BALIGN="LEFT"><FONT POINT-SIZE="18" COLOR="${INK}"><B>${htmlText(title)}</B></FONT>` +
    `<BR ALIGN="LEFT"/>${body}</TD>`
  );
}

/**
 * The domain map: one box per domain (concept, internal-relationship and
 * guarantee counts) and one arrow per direction between two domains, labelled
 * with the number of relationships it groups and thicker as that number grows.
 * Each box links to its domain view.
 * @param {object} modelGraph - Parsed model-graph.json.
 * @param {{viewHref?: (slug: string) => string}} [options] - Link target of each box.
 * @returns {string} The DOT source.
 */
export function domainMapDot(modelGraph, { viewHref = (slug) => `domains/${slug}.svg` } = {}) {
  const index = indexModelGraph(modelGraph);
  const pairs = new Map();
  const internal = new Map();
  for (const edge of index.relationships) {
    if (!edge.fromDomain || !edge.toDomain) continue;
    if (edge.fromDomain === edge.toDomain) {
      internal.set(edge.fromDomain, (internal.get(edge.fromDomain) ?? 0) + 1);
      continue;
    }
    const key = `${edge.fromDomain}\u0000${edge.toDomain}`;
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }

  const subtitle = index.domains.length
    ? "Domain map · each number counts the relationships from one domain to another"
    : "Domain map · this model has no domains yet";
  const lines = graphHeader(
    index.title,
    `<TABLE BORDER="0" CELLSPACING="0" CELLPADDING="1"><TR>${titleCell(index.title, [htmlText(subtitle)])}</TR></TABLE>`,
    "rankdir=LR, nodesep=0.6, ranksep=1.2",
  );
  for (const domain of index.domains) {
    const { fill, stroke } = index.colorOf(domain.id);
    const counts = [
      `${plural(index.concepts(domain.id).length, "concept")} · ${plural(index.guaranteeCount(domain.id), "guarantee")}`,
      plural(internal.get(domain.id) ?? 0, "internal relationship"),
    ].join("<BR/>");
    lines.push(
      `  ${dotString(domain.id)} [shape=box, style="rounded,filled", fillcolor="${fill}", color="${stroke}", penwidth=1.6, ` +
        `margin="0.25,0.12", href=${dotString(viewHref(index.slugs.get(domain.id)))}, tooltip=${dotString(domain.purpose ?? displayName(domain))}, ` +
        `label=<<FONT POINT-SIZE="14" COLOR="${INK}"><B>${htmlText(displayName(domain))}</B></FONT><BR/>` +
        `<FONT POINT-SIZE="9" COLOR="${MUTE}">${counts}</FONT>>];`,
    );
  }
  for (const [key, count] of [...pairs].sort(([left], [right]) => compareText(left, right))) {
    const [from, to] = key.split("\u0000");
    const width = (1 + Math.min(count, 6) * 0.45).toFixed(2);
    lines.push(`  ${dotString(from)} -> ${dotString(to)} [label=${dotString(String(count))}, penwidth=${width}];`);
  }
  lines.push("}", "");
  return lines.join("\n");
}

// The legend reads as two sections: the domain's own concepts, then the
// related domains whose concepts appear dashed. Each swatch is drawn with the
// real fill and border, so it always matches the nodes.
function legendTable(domainName, colorOf, ownDomainId, otherDomainIds, nodeById) {
  const swatch = ({ fill, stroke }, dashed) =>
    `<TD WIDTH="30" HEIGHT="14" FIXEDSIZE="TRUE" BGCOLOR="${fill}" COLOR="${stroke}" BORDER="1" ` +
    `STYLE="rounded${dashed ? ",dashed" : ""}"></TD>`;
  const text = (value, color = INK) => `<TD ALIGN="LEFT"><FONT POINT-SIZE="10" COLOR="${color}">${value}</FONT></TD>`;
  const section = (title) =>
    `<TR><TD COLSPAN="2" ALIGN="LEFT" CELLPADDING="3"><FONT POINT-SIZE="8" COLOR="${MUTE}"><B>${title}</B></FONT></TD></TR>`;
  const rows = [section("THIS DOMAIN"), `<TR>${swatch(colorOf(ownDomainId), false)}${text(htmlText(domainName))}</TR>`];
  if (otherDomainIds.length) {
    rows.push(
      section("RELATED DOMAINS"),
      ...otherDomainIds.map(
        (domainId) =>
          `<TR>${swatch(colorOf(domainId), true)}${text(htmlText(displayName(nodeById.get(domainId))))}</TR>`,
      ),
    );
  }
  rows.push(
    section("ARROWS"),
    `<TR><TD WIDTH="30" ALIGN="CENTER"><FONT POINT-SIZE="12" COLOR="${EDGE}">→</FONT></TD>${text("relationship, labelled with its type", MUTE)}</TR>`,
  );
  return `<TABLE BORDER="0" CELLSPACING="3" CELLPADDING="1">${rows.join("")}</TABLE>`;
}

// Join names into lines of at most `budget` characters, so a long list wraps
// instead of widening the whole diagram.
function wrapList(names, budget = 90) {
  const lines = [];
  let current = "";
  for (const name of names) {
    const next = current ? `${current}, ${name}` : name;
    if (current && next.length > budget) {
      lines.push(`${current},`);
      current = name;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function directionSummary(counts, nodeById) {
  return [...counts]
    .sort(([leftId, left], [rightId, right]) => right - left || compareText(leftId, rightId))
    .map(([domainId, count]) => `${htmlText(displayName(nodeById.get(domainId)))} ${count}`)
    .join(" · ");
}

/**
 * One domain's detail view: its concepts that take part in a relationship
 * (solid, in the domain's color), the concepts of other domains they relate to
 * (dashed, in their domain's color, with the domain named under them), and
 * every relationship touching the domain in either direction. The header
 * counts concepts, relationships and guarantees, sums the relationships per
 * neighbouring domain (matching the domain map's numbers), and lists the
 * concepts without relationships (just "Concepts" when the domain relates to
 * others only at domain level); the legend shows only the domains drawn.
 * @param {object} modelGraph - Parsed model-graph.json.
 * @param {string} domainId - The domain to draw.
 * @returns {string} The DOT source.
 */
export function domainViewDot(modelGraph, domainId) {
  const index = indexModelGraph(modelGraph);
  const domain = index.nodeById.get(domainId);
  if (!domain || domain.kind !== "Domain") throw new Error(`unknown domain ${domainId}`);
  const name = displayName(domain);
  const concepts = index.concepts(domainId);
  const touching = index.relationships.filter((edge) => edge.fromDomain === domainId || edge.toDomain === domainId);
  const endpointIds = new Set(touching.flatMap((edge) => [edge.from, edge.to]));
  const ownIds = [...endpointIds].filter((id) => index.domainOf(index.nodeById.get(id)) === domainId).sort();
  const otherIds = [...endpointIds].filter((id) => index.domainOf(index.nodeById.get(id)) !== domainId).sort();
  const isolated = concepts.filter((concept) => !endpointIds.has(concept.id));
  const otherDomains = [
    ...new Set(otherIds.map((id) => index.domainOf(index.nodeById.get(id))).filter(Boolean)),
  ].sort();

  const outgoing = new Map();
  const incoming = new Map();
  for (const edge of touching) {
    if (edge.fromDomain === domainId && edge.toDomain && edge.toDomain !== domainId) {
      outgoing.set(edge.toDomain, (outgoing.get(edge.toDomain) ?? 0) + 1);
    }
    if (edge.toDomain === domainId && edge.fromDomain && edge.fromDomain !== domainId) {
      incoming.set(edge.fromDomain, (incoming.get(edge.fromDomain) ?? 0) + 1);
    }
  }
  const headerLines = [
    htmlText(
      [
        plural(concepts.length, "concept"),
        plural(touching.length, "relationship"),
        index.guaranteeCount(domainId)
          ? `${plural(index.guaranteeCount(domainId), "guarantee")} (see model-overview.md)`
          : plural(0, "guarantee"),
      ].join(" · "),
    ),
  ];
  if (outgoing.size || incoming.size) {
    headerLines.push(
      [
        `Outgoing: ${outgoing.size ? directionSummary(outgoing, index.nodeById) : "none"}`,
        `Incoming: ${incoming.size ? directionSummary(incoming, index.nodeById) : "none"}`,
      ].join(" — "),
    );
  }
  if (isolated.length) {
    // When the domain relates to others only as a whole (domain-level
    // relationships) and none of its concepts takes part, listing them as
    // "without relationships" would read as a gap; they are simply its concepts.
    const domainLevelOnly = endpointIds.has(domainId) && isolated.length === concepts.length;
    const lead = domainLevelOnly ? "Concepts" : "Concepts without relationships";
    const [first, ...rest] = wrapList(isolated.map(displayName));
    headerLines.push(htmlText(`${lead}: ${first}`), ...rest.map((line) => htmlText(line)));
  }
  if (!touching.length && !concepts.length) headerLines.push("This domain has no concepts yet.");

  const header =
    `<TABLE BORDER="0" CELLSPACING="0" CELLPADDING="2"><TR>` +
    titleCell(name, headerLines) +
    (touching.length
      ? `<TD WIDTH="30"></TD><TD ALIGN="LEFT" VALIGN="TOP" BGCOLOR="#fafbfc" COLOR="#e4e7eb" BORDER="1" STYLE="rounded">` +
        `${legendTable(name, index.colorOf, domainId, otherDomains, index.nodeById)}</TD>`
      : "") +
    `</TR></TABLE>`;

  const lines = graphHeader(name, header, "rankdir=LR, nodesep=0.35, ranksep=0.9, splines=true");
  lines[2] = `  node [${FONT}, fontsize=11, margin="0.18,0.08"];`;
  const nodeLabel = (node, suffix) =>
    `label=<${htmlText(displayName(node))}${node.kind === "Domain" ? ` <FONT POINT-SIZE="8">(domain)</FONT>` : ""}${suffix}>`;
  // The domain's hub: its most-related node(s) get a heavier border. When every
  // own node ties there is no hub, so nothing is singled out.
  const degree = new Map(
    ownIds.map((id) => [id, touching.filter((edge) => edge.from === id || edge.to === id).length]),
  );
  const maxDegree = Math.max(0, ...degree.values());
  const hubs = new Set([...degree].filter(([, count]) => count === maxDegree && maxDegree > 0).map(([id]) => id));
  if (hubs.size === ownIds.length && ownIds.length > 1) hubs.clear();
  for (const id of ownIds) {
    const node = index.nodeById.get(id);
    const { fill, stroke } = index.colorOf(domainId);
    const hub = hubs.has(id);
    lines.push(
      `  ${dotString(id)} [${nodeLabel(node, "")}, shape=box, style="rounded,filled", fillcolor="${fill}", ` +
        `color="${stroke}", penwidth=${hub ? "2.8" : "1.4"}, fontcolor="${INK}"${hub ? ', fontsize=12, margin="0.22,0.1"' : ""}, ` +
        `tooltip=${dotString(node.purpose ?? displayName(node))}];`,
    );
  }
  for (const id of otherIds) {
    const node = index.nodeById.get(id);
    const otherDomainId = index.domainOf(node);
    const { fill, stroke } = index.colorOf(otherDomainId);
    const owner =
      otherDomainId && node.kind !== "Domain"
        ? `<BR/><FONT POINT-SIZE="8">${htmlText(displayName(index.nodeById.get(otherDomainId)))}</FONT>`
        : "";
    lines.push(
      `  ${dotString(id)} [${nodeLabel(node, owner)}, shape=box, style="rounded,filled,dashed", fillcolor="${fill}", ` +
        `color="${stroke}", penwidth=1.2, fontcolor="${MUTE}", tooltip=${dotString(node.purpose ?? displayName(node))}];`,
    );
  }
  for (const edge of touching) {
    lines.push(`  ${dotString(edge.from)} -> ${dotString(edge.to)} [label=${dotString(edge.type)}];`);
  }
  lines.push("}", "");
  return lines.join("\n");
}

/**
 * The paths of every graph view, relative to the graph output directory, in
 * the same order as modelGraphViewDots. Cheap and synchronous: it builds no
 * DOT, so the operation runner and query can list the expected views.
 * @param {object} modelGraph - Parsed model-graph.json.
 * @returns {string[]} `domain-map.svg`, then `domains/<slug>.svg` per domain.
 */
export function graphViewPaths(modelGraph) {
  const index = indexModelGraph(modelGraph);
  return ["domain-map.svg", ...index.domains.map((domain) => `domains/${index.slugs.get(domain.id)}.svg`)];
}

/**
 * Every graph view of a model as DOT, keyed by its path relative to the graph
 * output directory: `domain-map.svg` plus `domains/<slug>.svg` per domain.
 * @param {object} modelGraph - Parsed model-graph.json.
 * @returns {{path: string, dot: string}[]} The views in a stable order.
 */
export function modelGraphViewDots(modelGraph) {
  const index = indexModelGraph(modelGraph);
  return graphViewPaths(modelGraph).map((viewPath, position) => ({
    path: viewPath,
    dot: position === 0 ? domainMapDot(modelGraph) : domainViewDot(modelGraph, index.domains[position - 1].id),
  }));
}
