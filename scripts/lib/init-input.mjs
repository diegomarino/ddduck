import { readdirSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { CliUsageError, parseCommandArgs } from "./cli-contract.mjs";
import { findRepositoryRoot } from "./ddduck-config.mjs";
import { describeInitDestination } from "./product-root-resolver.mjs";

/** Resolve init answers before any filesystem mutation. */
export async function resolveInitInput(
  args,
  { cwd = process.cwd(), input = process.stdin, output = process.stderr } = {},
) {
  const { positionals, options } = parseCommandArgs(args, {
    positionals: { min: 0, max: 1 },
    options: { id: { value: true }, name: { value: true }, yes: { value: false }, json: { value: false } },
  });
  if (!options.yes) {
    if (!input.isTTY || !output.isTTY || options.json) {
      throw new CliUsageError("init requires --yes when prompts are unavailable", {
        nextAction: "Run ddduck init --yes to accept defaults, or supply --name, --id, and a destination with --yes.",
      });
    }
  }
  let name = (options.name ?? options.id?.slice("model:".length) ?? path.basename(findRepositoryRoot(cwd))).trim();
  let target = describeInitDestination({ cwd, explicitDestination: positionals[0] });
  let productId;
  if (!options.yes && (!options.name || !options.id || !positionals[0])) {
    const controller = new globalThis.AbortController();
    const readline = createInterface({ input, output, terminal: true });
    readline.on("SIGINT", () => controller.abort());
    readline.on("close", () => controller.abort());
    const ask = async (label, value) => {
      const answer = readline.question(`${label}: `, { signal: controller.signal });
      readline.write(value);
      return (await answer).trim();
    };
    try {
      output.write("Press Enter to accept each value, edit it to change it, or Ctrl+C to cancel.\n");
      if (!options.name) name = await ask("Product name", name);
      productId = options.id ?? (await ask("Model ID", inferredId(name)));
      if (!positionals[0]) {
        // Validate the directory answer in place: a non-empty choice (often the
        // configured or default destination) is flagged and asked again instead
        // of failing after every answer was given.
        while (true) {
          if (isNonEmptyDirectory(target.destination)) {
            output.write(`${occupiedDestinationNote(target)}; enter an empty or new directory.\n`);
          }
          const answer = await ask("Product root", path.relative(cwd, target.destination) || ".");
          if (!answer) throw new CliUsageError("Product root must not be empty");
          target = describeInitDestination({ cwd, explicitDestination: answer });
          if (!isNonEmptyDirectory(target.destination)) break;
        }
      }
      controller.signal.throwIfAborted();
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      const cancelled = new CliUsageError("init cancelled; nothing was created", {
        nextAction: "Run ddduck init when you are ready.",
      });
      cancelled.exitCode = 130;
      throw cancelled;
    } finally {
      readline.close();
    }
  }
  productId ??= options.id ?? inferredId(name);
  if (!name) throw new CliUsageError("Product name must not be empty; supply --name <name>");
  if (!/^model:[a-z0-9][a-z0-9-]*$/.test(productId)) {
    throw new CliUsageError(
      `Invalid Model ID ${JSON.stringify(productId)}; expected model:<lowercase-slug> (for example model:library); supply --id model:<slug>`,
    );
  }
  return { name, productId, destination: target.destination, destinationSource: target, json: options.json };
}

/**
 * Build the refusal for a non-empty init destination: name where the
 * directory came from (argument, repository config, or the ddd/ default) and
 * how to choose another one.
 * @param {{destination: string, source: string, configPath?: string, productRoot?: string}} target - Destination and its provenance.
 * @returns {Error} Error with a tailored nextAction.
 */
export function occupiedDestinationError(target) {
  const error = new Error(`Refusing to initialize non-empty directory ${target.destination}${provenance(target)}`);
  error.nextAction =
    target.source === "config"
      ? `Pass another destination (ddduck init <empty-directory>), or change productRoot in ${target.configPath}, and retry.`
      : "Pass an empty or new destination (ddduck init <empty-directory>) and retry.";
  return error;
}

function occupiedDestinationNote(target) {
  return `Product root ${target.destination} is not empty${provenance(target)}`;
}

function provenance(target) {
  if (target.source === "config") {
    return ` (selected by productRoot ${JSON.stringify(target.productRoot)} in ${target.configPath})`;
  }
  if (target.source === "default") return " (the default ddd/ destination under the current directory)";
  return "";
}

function isNonEmptyDirectory(directory) {
  try {
    return readdirSync(directory).length > 0;
  } catch {
    return false;
  }
}

function inferredId(name) {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return `model:${slug}`;
}
