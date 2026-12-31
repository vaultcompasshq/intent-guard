import { readFileSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import {
  DEFAULT_CONDUCTOR_CONFIG,
  type ConductorConfig,
} from "./config-types.js";
import { ConfigError, validateConductorConfig } from "./config-schema.js";
import { stateDir } from "./state-dir.js";

export const CONFIG_FILE = "config.yaml";

export { ConfigError };

export function configPath(projectRoot: string): string {
  return join(stateDir(projectRoot), CONFIG_FILE);
}

/**
 * Parse and validate config text that has already been fetched.
 *
 * Split out from loadConfig so a pull-request run can validate the config it
 * read from the base ref through the same schema and the same messages,
 * naming `ref:path` as the origin instead of a file on disk.
 */
export function parseConfigText(text: string, origin: string): ConductorConfig {
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (error) {
    throw new ConfigError(
      `Invalid ${origin}: ${(error as Error).message.split("\n")[0].trim()}`,
    );
  }
  const config = validateConductorConfig(raw, origin);
  noticeDeprecatedKeys(raw, origin);
  return config;
}

/** The refusal of a config path that is not a regular file, on disk or at a ref. */
export function configNotAFile(origin: string, isSymlink: boolean): ConfigError {
  return new ConfigError(
    `Invalid ${origin}: it is ${isSymlink ? "a symlink" : "not a regular file"}. ` +
      "Intent Guard reads its config from a file at that path, not through a " +
      "link to somewhere else. Replace it with a regular file.",
  );
}

const noticedOrigins = new Set<string>();

/** Test seam: the deprecation notice is once per file per process. */
export function resetConfigNotices(): void {
  noticedOrigins.clear();
}

/**
 * One line on stderr for a config file that sets a deprecated key. Not a
 * finding, and it changes no output and no exit code, the same way the
 * notice for a legacy `.conductor/` state directory does not. Once per file
 * per process, so a pull-request run that reads both the base and the head
 * config names each file at most once.
 *
 * `drift.hard_block_on_critical_constraints` is deprecated as of 1.13.1 and
 * goes in 2.0 (issue 96): `true` and `false` have always given the same
 * score, action and exit code, because a score at or above
 * `drift.thresholds.hard_block` already hard-blocks. Only called after the
 * file validated, so the value here is a boolean.
 */
function noticeDeprecatedKeys(raw: unknown, origin: string): void {
  if (typeof raw !== "object" || raw === null) return;
  const drift = (raw as Record<string, unknown>).drift;
  if (typeof drift !== "object" || drift === null) return;
  const value = (drift as Record<string, unknown>).hard_block_on_critical_constraints;
  if (value === undefined || value === null) return;
  if (noticedOrigins.has(origin)) return;
  noticedOrigins.add(origin);
  process.stderr.write(
    `Intent Guard: drift.hard_block_on_critical_constraints in ${origin} is ` +
      `deprecated and has no effect: a drift score at or above ` +
      `drift.thresholds.hard_block already hard-blocks, whatever the constraint's ` +
      `priority. Remove the line; to change when a change hard-blocks, set ` +
      `drift.thresholds.hard_block. 2.0 removes the setting.\n`,
  );
}

/**
 * The project's config, validated.
 *
 * Validation happens HERE and not in a validate subcommand, because a check
 * somebody has to remember to run is not a check. Every command that loads
 * config now refuses a config file that would put a drift band out of the
 * scorer's reach.
 *
 * The path must also be a regular file. The schema floors already bound what
 * a linked config could do, so this is the smaller of the two risks, but
 * having the contract read refuse a link while the config read followed one
 * would be a rule with a hole in it that nobody could remember the shape of.
 * One rule: a control input is a file at the path it is named at.
 */
export function loadConfig(projectRoot: string): ConductorConfig {
  const path = configPath(projectRoot);
  let stat;
  try {
    stat = lstatSync(path);
  } catch {
    return { ...DEFAULT_CONDUCTOR_CONFIG };
  }
  if (!stat.isFile()) {
    throw configNotAFile(path, stat.isSymbolicLink());
  }
  return parseConfigText(readFileSync(path, "utf8"), path);
}

/**
 * The config `init` writes. It leaves out the deprecated
 * `drift.hard_block_on_critical_constraints`, so a new project does not start
 * with a line that draws a deprecation notice on every command.
 */
export function defaultConfigYaml(): string {
  const { hard_block_on_critical_constraints: _deprecated, ...drift } =
    DEFAULT_CONDUCTOR_CONFIG.drift;
  return stringify({ ...DEFAULT_CONDUCTOR_CONFIG, drift }).trim();
}
