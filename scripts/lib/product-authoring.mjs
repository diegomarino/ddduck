const kinds = {
  Domain: { command: "domain", prefix: "domain", directory: "domains", collection: "domains" },
  Concept: { command: "concept", prefix: "concept", directory: "concepts", collection: "concepts", owned: true },
  UseCase: { command: "use-case", prefix: "use-case", directory: "use-cases", collection: "useCases" },
  Relationship: { command: "relationship", prefix: "rel", directory: "relationships", collection: "relationships" },
  DomainInterface: {
    command: "interface",
    prefix: "interface",
    directory: "interfaces",
    collection: "interfaces",
    owned: true,
  },
};

// Kinds created from a complete user-written YAML file rather than from flags.
const fileKinds = new Set(["UseCase", "Relationship", "DomainInterface"]);

export function buildAuthoringPlan(snapshot, request) {
  const definition = kinds[request.kind];
  if (!definition) throw new Error(`Unsupported creation kind ${request.kind}`);
  const models = snapshot.nodes.filter(({ kind }) => kind === "Model");
  if (models.length !== 1) throw new Error("Creation requires exactly one Model");
  const [model] = models;
  const node = fileKinds.has(request.kind)
    ? globalThis.structuredClone(request.node)
    : {
        schemaVersion: "1",
        kind: request.kind,
        id: request.id,
        model: model.id,
        ...(request.kind === "Concept" ? { ownerDomain: request.ownerDomain } : {}),
        name: request.name,
        purpose: request.purpose,
        ...(request.kind === "Domain" ? { concepts: [], interfaces: [], guarantees: [] } : {}),
      };
  if (node?.kind !== request.kind) throw new Error(`create ${definition.command} requires kind ${request.kind}`);
  if (node.model !== model.id) throw new Error(`New node model must be ${model.id}`);
  if (typeof node.id !== "string" || !new RegExp(`^${definition.prefix}:[a-z0-9][a-z0-9-]*$`).test(node.id)) {
    throw new Error(invalidIdMessage(request.kind, definition.prefix, node.id));
  }
  if (snapshot.nodes.some(({ id }) => id === node.id)) throw new Error(`Model node ${node.id} already exists`);
  const destination = `model/${definition.directory}/${node.id.slice(definition.prefix.length + 1)}.yaml`;
  if (Object.values(snapshot.canonicalPaths).includes(destination)) {
    throw new Error(`Canonical destination already occupied: ${destination}`);
  }
  const parent = definition.owned
    ? snapshot.nodes.find(({ id, kind }) => kind === "Domain" && id === node.ownerDomain)
    : model;
  if (!parent) throw new Error(unknownDomainMessage(snapshot, node.ownerDomain));
  return {
    operation: `create ${definition.command}`,
    affectedIds: [node.id, parent.id],
    replacements: [
      { path: destination, value: node },
      {
        path: snapshot.canonicalPaths[parent.id],
        value: { ...parent, [definition.collection]: [...(parent[definition.collection] ?? []), node.id] },
      },
    ],
  };
}

/**
 * The diagnostic for a Domain ID that names no Domain in the snapshot: the
 * domain: prefix rule and the known Domain IDs, shared by every command that
 * takes a Domain ID so the same mistake always gets the same guidance.
 * @param {{nodes: readonly object[]}} snapshot - Product snapshot.
 * @param {unknown} id - The Domain ID as given.
 * @returns {string} Error message text.
 */
export function unknownDomainMessage(snapshot, id) {
  const known = snapshot.nodes
    .filter((candidate) => candidate.kind === "Domain")
    .map((candidate) => candidate.id)
    .sort();
  return `Unknown domain ${id}; domain IDs use the domain: prefix${known.length > 0 ? `; known domains: ${known.join(", ")}` : ""}`;
}

function invalidIdMessage(kind, prefix, id) {
  const suggestion =
    typeof id === "string" && new RegExp(`^[a-z0-9][a-z0-9-]*$`).test(id)
      ? `${prefix}:${id}`
      : `${prefix}:${kind === "Domain" ? "catalog" : "example"}`;
  return `Invalid ${kind} ID ${JSON.stringify(id)}; expected ${prefix}:<lowercase-slug> (for example ${suggestion})`;
}
