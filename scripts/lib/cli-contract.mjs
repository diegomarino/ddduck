/**
 * The shared CLI contract for every ddduck command surface: the usage-error
 * type, the option/positional parser, the per-command --help text (including
 * the documented exit codes: 0 success, 1 failure, 2 retryable busy), and the
 * single-format error writer that always emits `Error: ...` plus a `Next:`
 * action line. Consumed by ddduck.mjs, query-model.mjs, and
 * audit-fr-to-code.mjs so agents can rely on one stable error shape.
 */

/** Invalid CLI input; may carry a nextAction line for the error writer. */
export class CliUsageError extends Error {
  constructor(message, { nextAction } = {}) {
    super(message);
    this.name = "CliUsageError";
    if (nextAction !== undefined) this.nextAction = nextAction;
  }
}

/**
 * Parse command arguments against a declared option/positional shape,
 * supporting --name value and --name=value, boolean flags, repeatable
 * options, and duplicate rejection.
 * @param {string[]} args - Arguments after the command word.
 * @param {{positionals?: {min?: number, max?: number, syntax?: string}, options?: Record<string, {value?: boolean, repeatable?: boolean}>}} [spec] - Accepted positional bounds and option definitions.
 * @returns {{positionals: string[], options: Record<string, string|string[]|boolean>}} Parsed values (booleans default false, repeatables default []).
 */
export function parseCommandArgs(args, { positionals = {}, options = {} } = {}) {
  const minimum = positionals.min ?? 0;
  const maximum = positionals.max ?? minimum;
  const parsed = {};
  for (const [name, definition] of Object.entries(options)) {
    // isHelpRequest relies on this list to tell `-h` the flag from `-h` the value.
    if (!definition.value && !BOOLEAN_OPTIONS.has(`--${name}`)) {
      throw new Error(`Boolean option --${name} must be listed in BOOLEAN_OPTIONS (cli-contract.mjs)`);
    }
    if (!definition.value) parsed[name] = false;
    if (definition.repeatable) parsed[name] = [];
  }
  const values = [];

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument.startsWith("--")) {
      values.push(argument);
      continue;
    }
    const separatorIndex = argument.indexOf("=");
    const name = separatorIndex === -1 ? argument.slice(2) : argument.slice(2, separatorIndex);
    const inlineValue = separatorIndex === -1 ? undefined : argument.slice(separatorIndex + 1);
    const definition = options[name];
    if (!definition) throw new CliUsageError(`Unknown option --${name}`);
    if (!definition.repeatable && (definition.value ? parsed[name] !== undefined : parsed[name])) {
      throw new CliUsageError(`Duplicate option --${name}`);
    }
    if (!definition.value) {
      if (inlineValue !== undefined) throw new CliUsageError(`Option --${name} does not take a value`);
      parsed[name] = true;
      continue;
    }
    const value = inlineValue ?? args[index + 1];
    if (value === undefined || value === "") throw new CliUsageError(`Missing value for --${name}`);
    if (inlineValue === undefined && value.startsWith("--")) {
      throw new CliUsageError(`Missing value for --${name}; pass values starting with -- as --${name}=<value>`);
    }
    if (definition.repeatable) parsed[name].push(value);
    else parsed[name] = value;
    if (inlineValue === undefined) index += 1;
  }

  if (values.length < minimum || values.length > maximum) {
    const expected = minimum === maximum ? minimum : `${minimum}-${maximum}`;
    const usage = positionals.syntax ? `; usage: ${positionals.syntax}` : "";
    throw new CliUsageError(
      `Expected ${expected} positional argument${minimum === 1 && maximum === 1 ? "" : "s"}${usage}`,
    );
  }
  return { positionals: values, options: parsed };
}

export { renderHelp } from "./cli-help.mjs";

/**
 * Read the value of an option in a standalone script parser (scripts/*.mjs run
 * directly, as the npm gates do). A missing value exits 1 in the CLI error
 * shape instead of falling back to a default, so a trailing `--root` can never
 * validate or regenerate a different root than the one meant.
 * @param {string[]} args - The script's arguments.
 * @param {number} index - Index of the option whose value follows it.
 * @returns {string} The option value.
 */
export function standaloneOptionValue(args, index) {
  const value = args[index + 1];
  if (value === undefined || value === "" || value.startsWith("--")) {
    writeCliError(new CliUsageError(`Missing value for ${args[index]}`), {
      nextAction: `Pass ${args[index]} <value> and retry.`,
    });
    process.exit(1);
  }
  return value;
}

/**
 * Every option that takes no value, across all commands. Any other `--option`
 * written without `=` consumes the next argument as its value. parseCommandArgs
 * refuses a boolean definition missing from this list, so it cannot drift.
 */
const BOOLEAN_OPTIONS = new Set([
  "--json",
  "--yes",
  "--open",
  "--history",
  "--source-only",
  "--include-relationships",
  "--allow-duplicate",
]);

/**
 * Whether the arguments ask for help. `--help` always does: no option accepts a
 * value starting with `--` unless written as `--option=value`. `-h` does only
 * where it is not the value of the preceding option, so `init --name -h` names
 * the product `-h` instead of printing help.
 * @param {string[]} args - Arguments to inspect.
 * @returns {boolean} True when help was requested.
 */
export function isHelpRequest(args) {
  return args.some((argument, index) => argument === "--help" || (argument === "-h" && !expectsValue(args[index - 1])));
}

/**
 * The first positional argument (the help subject, such as `archify` in
 * `install --repo <dir> archify --help`), skipping options and their values
 * with the same rules as isHelpRequest.
 * @param {string[]} args - Arguments after the command word.
 * @returns {string | undefined} The subject, or undefined when there is none.
 */
export function helpSubject(args) {
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (expectsValue(argument)) index += 1;
    else if (!argument.startsWith("-")) return argument;
  }
  return undefined;
}

/**
 * Whether an argument is an option that consumes the next argument as its value.
 * @param {string | undefined} argument - The argument before a candidate `-h`.
 * @returns {boolean} True for `--option` without `=` that is not boolean.
 */
function expectsValue(argument) {
  return (
    argument !== undefined &&
    argument.startsWith("--") &&
    !argument.includes("=") &&
    argument !== "--help" &&
    !BOOLEAN_OPTIONS.has(argument)
  );
}

/**
 * Format any error into the CLI contract shape: `Error: <message>` (multi-line
 * diagnostics preserved) followed by a `Next: <action>` line, preferring the
 * error's own nextAction over the caller's fallback.
 * @param {unknown} error - The thrown error or value.
 * @param {{nextAction?: string}} [options] - Fallback next action.
 * @returns {string} The formatted error text (no trailing newline).
 */
export function formatCliError(error, { nextAction } = {}) {
  const message = error instanceof Error ? error.message : String(error);
  const action = error?.nextAction ?? nextAction ?? "Review the diagnostic, correct the input, and retry.";
  const lines = message
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0);
  if (lines.length <= 1) {
    const safeMessage = (lines[0] ?? "").replace(/[.\s]+$/, "");
    return `Error: ${safeMessage}. Next: ${action}`;
  }
  return [`Error: ${lines[0]}`, ...lines.slice(1), `Next: ${action}`].join("\n");
}

/**
 * Write a formatted error to stderr and set the process exit code.
 * @param {unknown} error - The thrown error or value.
 * @param {{stderr?: {write: (chunk: string) => unknown}, nextAction?: string}} [options] - Stream override and fallback next action.
 * @returns {void}
 */
export function writeCliError(error, { stderr = process.stderr, nextAction } = {}) {
  stderr.write(`${formatCliError(error, { nextAction })}\n`);
  // Exit 1 is the default failure code; an error may carry a distinct code
  // (exit 2 marks the retryable busy case, see ProductBusyError).
  process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
}
