/**
 * A schema and floors for `.intent-guard/config.yaml`.
 *
 * The config file used to be merged field by field with no validation at all:
 * anything the YAML parser accepted became config, and every unrecognised key
 * was silently dropped. Two consequences, and the second is the one that
 * matters. A typo in a key name did nothing and said nothing. And a drift
 * threshold could be set to any number, so `hard_block: 101` disabled blocking
 * outright, because the drift score is capped at 100 and every band is tested
 * with `>=`. A file that turns the gate off has to be refused rather than
 * merged, and it has to be refused on every load rather than in a validate
 * subcommand somebody has to remember to run.
 *
 * The floors here are deliberately narrow. They bound what a value may be, not
 * what a project may decide: a team that only wants to block on maximum drift
 * can still set every band to 100. What is refused is a value outside the
 * range the scorer can ever produce, which is never a policy anybody chose on
 * purpose.
 *
 * `hard_block_on_critical_constraints` is deprecated (1.13.1, removed in
 * 2.0). It is still checked to be a boolean so existing config files keep
 * loading, and it changes nothing: a score at or above the hard_block
 * threshold already hard-blocks (see the note in drift.ts, and
 * https://github.com/vaultcompasshq/intent-guard/issues/96). Setting it
 * draws a one-line notice on stderr from parseConfigText in config.ts.
 */

import { DRIFT_THRESHOLDS } from "./rubric.js";
import {
  DEFAULT_CONDUCTOR_CONFIG,
  type ConductorConfig,
  type DriftThresholds,
} from "./config-types.js";

/**
 * A config file this tool refuses to act on, described for a user rather than
 * as a stack trace. Every CLI entry point catches this class and prints one
 * line, the way it already does for a refused state directory.
 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** The highest value the drift scorer can ever produce. */
export const MAX_DRIFT_SCORE = 100;

const DRIFT_MODES = ["handoff", "file_write", "every_turn"] as const;

interface Ctx {
  /** What to name in a message: a file path, or `ref:path` for a base read. */
  origin: string;
}

function fail(ctx: Ctx, detail: string): never {
  throw new ConfigError(`Invalid ${ctx.origin}: ${detail}`);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describe(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "a list";
  if (typeof value === "object") return "a block";
  // JSON.stringify renders NaN and Infinity as the literal "null", so
  // `warn: .nan` used to be reported as "got null", sending a reader off to
  // look for an empty value that is not in their file. YAML's own tokens for
  // these are what they typed, so those are what the message says.
  if (typeof value === "number" && !Number.isFinite(value)) {
    if (Number.isNaN(value)) return ".nan";
    return value > 0 ? ".inf" : "-.inf";
  }
  return JSON.stringify(value);
}

/**
 * Every key the schema names, as a tree: a block maps to its own keys, a
 * value maps to null. validateConductorConfig takes each block's allowed keys
 * from here, so this tree and the keys the validator accepts cannot drift
 * apart.
 */
type KeyTree = { readonly [key: string]: KeyTree | null };

const SCHEMA_KEYS: KeyTree = {
  version: null,
  drift: {
    mode: null,
    thresholds: {
      info: null,
      warn: null,
      soft_block: null,
      hard_block: null,
      strong_coverage: null,
      partial_coverage: null,
    },
    hard_block_on_critical_constraints: null,
  },
  coach: { show_when_score_below: null, patterns_enabled: null },
  constraints: { priority_order: null },
  files: { active_contract: null, contracts_dir: null, drift_log: null },
  integrations: {
    superpowers: { require_contract_before: null },
    downstream_pipeline: { enabled: null, issue_tracker_team_id: null },
  },
};

/** The keys the block at `path` accepts ("" is the top level). */
function keysAt(path: string): string[] {
  let tree: KeyTree = SCHEMA_KEYS;
  if (path !== "") {
    for (const part of path.split(".")) {
      const next = tree[part];
      if (next === null || next === undefined) {
        throw new Error(`config schema has no block at ${path}`);
      }
      tree = next;
    }
  }
  return Object.keys(tree);
}

/**
 * Every key in the file the schema does not name, by full path, in file
 * order. Only descends into blocks that are blocks in the file too: a value
 * of the wrong shape is left to the typed checks below, which name it.
 */
function unknownKeyPaths(value: unknown, tree: KeyTree, path: string, out: string[]): string[] {
  if (!isPlainObject(value)) return out;
  for (const key of Object.keys(value)) {
    const full = path === "" ? key : `${path}.${key}`;
    if (!Object.prototype.hasOwnProperty.call(tree, key)) {
      out.push(full);
      continue;
    }
    const sub = tree[key];
    if (sub !== null) unknownKeyPaths(value[key], sub, full, out);
  }
  return out;
}

/**
 * A config file whose path is `.conductor/config.yaml`. `.conductor` is the
 * pre-1.3.0 name of the state directory, and also the name another tool in
 * the same family used, so a file there that the schema refuses is as likely
 * to be somebody else's config as a stale one of ours. The message says so.
 */
function isLegacyLocation(origin: string): boolean {
  return /(^|[\\/:])\.conductor[\\/]config\.yaml$/.test(origin);
}

/**
 * The one message for unknown keys. It lists every one in the file, not only
 * the first, so a file with several is fixed in one pass; says which keys
 * each affected block does accept; and ends with what to do. A file found in
 * the legacy `.conductor/` directory gets the extra line about where Intent
 * Guard's own config lives now.
 */
function unknownKeysMessage(origin: string, paths: string[]): string {
  const quoted = paths.map((p) => `"${p}"`).join(", ");
  const parents: string[] = [];
  for (const p of paths) {
    const dot = p.lastIndexOf(".");
    const parent = dot === -1 ? "" : p.slice(0, dot);
    if (!parents.includes(parent)) parents.push(parent);
  }
  const accepts = parents
    .map((parent) => {
      const where = parent === "" ? "The top level" : `"${parent}"`;
      return `${where} accepts only: ${keysAt(parent).join(", ")}.`;
    })
    .join(" ");
  const these = paths.length === 1 ? "that key" : "those keys";
  let fix =
    `Fix: remove or rename ${these} (the schema is in docs/cli-reference.md, ` +
    `"Project config"), and run the command again.`;
  if (isLegacyLocation(origin)) {
    fix =
      `This file is in .conductor/, the pre-1.3.0 name of Intent Guard's state ` +
      `directory, so Intent Guard read it as its own config. Fix: if it belongs ` +
      `to another tool, move it out of .conductor/ (settings for another tool ` +
      `belong in that tool's own config file); if it is Intent Guard's, remove ` +
      `${these} and move the directory to its current name with ` +
      `git mv .conductor .intent-guard, so the config is .intent-guard/config.yaml.`;
  }
  return (
    `unknown key${paths.length === 1 ? "" : "s"} ${quoted}. ${accepts} ${fix}`
  );
}

/**
 * Rejects any key the schema does not name. A dropped key is a setting the
 * user believes is in force and is not, which is the failure mode this whole
 * file exists to end, so an unknown key is an error rather than a warning.
 */
function object(ctx: Ctx, value: unknown, path: string, allowed: string[]): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (!isPlainObject(value)) {
    fail(ctx, `${path === "" ? "the file" : path} must be a block, got ${describe(value)}.`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      fail(ctx, `unknown key "${path === "" ? key : `${path}.${key}`}".`);
    }
  }
  return value;
}

function optionalString(ctx: Ctx, value: unknown, path: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    fail(ctx, `${path} must be text, got ${describe(value)}.`);
  }
  return value;
}

function optionalBoolean(ctx: Ctx, value: unknown, path: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") {
    fail(ctx, `${path} must be true or false, got ${describe(value)}.`);
  }
  return value;
}

function optionalStringList(ctx: Ctx, value: unknown, path: string): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    fail(ctx, `${path} must be a list of text values, got ${describe(value)}.`);
  }
  return value as string[];
}

/**
 * A drift band. The ceiling is the whole point: the scorer caps the overall
 * score at 100 and compares with `>=`, so any band above 100 is a band that
 * can never be entered, and setting one is indistinguishable from turning the
 * gate off.
 */
function optionalScore(ctx: Ctx, value: unknown, path: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(ctx, `${path} must be a number from 0 to ${MAX_DRIFT_SCORE}, got ${describe(value)}.`);
  }
  if (value < 0 || value > MAX_DRIFT_SCORE) {
    fail(ctx, `${path} must be a number from 0 to ${MAX_DRIFT_SCORE}, got ${value}.`);
  }
  return value;
}

function optionalCoverage(ctx: Ctx, value: unknown, path: string): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    fail(ctx, `${path} must be a number from 0 to 1, got ${describe(value)}.`);
  }
  if (value < 0 || value > 1) {
    fail(ctx, `${path} must be a number from 0 to 1, got ${value}.`);
  }
  return value;
}

function thresholds(ctx: Ctx, raw: unknown): DriftThresholds {
  const block = object(ctx, raw, "drift.thresholds", keysAt("drift.thresholds"));
  const parsed: DriftThresholds = {
    info: optionalScore(ctx, block.info, "drift.thresholds.info") ?? DRIFT_THRESHOLDS.info,
    warn: optionalScore(ctx, block.warn, "drift.thresholds.warn") ?? DRIFT_THRESHOLDS.warn,
    soft_block:
      optionalScore(ctx, block.soft_block, "drift.thresholds.soft_block") ??
      DRIFT_THRESHOLDS.soft_block,
    hard_block:
      optionalScore(ctx, block.hard_block, "drift.thresholds.hard_block") ??
      DRIFT_THRESHOLDS.hard_block,
    strong_coverage: optionalCoverage(ctx, block.strong_coverage, "drift.thresholds.strong_coverage"),
    partial_coverage: optionalCoverage(
      ctx,
      block.partial_coverage,
      "drift.thresholds.partial_coverage",
    ),
  };
  const strongCoverage = parsed.strong_coverage ?? 0.5;
  const partialCoverage = parsed.partial_coverage ?? 0.3;
  if (partialCoverage > strongCoverage) {
    fail(
      ctx,
      `drift.thresholds.partial_coverage (${partialCoverage}) must not be greater than drift.thresholds.strong_coverage (${strongCoverage}).`,
    );
  }
  return parsed;
}

/**
 * Validate raw parsed YAML and merge it over the defaults.
 *
 * This replaces the old merge-only path entirely, so validation cannot be
 * skipped by calling the merge directly.
 */
export function validateConductorConfig(raw: unknown, origin: string): ConductorConfig {
  const ctx: Ctx = { origin };
  // Every unknown key, before any other check, so a file with several is
  // named in full in one message rather than one key per run.
  const unknown = unknownKeyPaths(raw, SCHEMA_KEYS, "", []);
  if (unknown.length > 0) fail(ctx, unknownKeysMessage(origin, unknown));
  const root = object(ctx, raw, "", keysAt(""));

  const driftBlock = object(ctx, root.drift, "drift", keysAt("drift"));
  const mode = optionalString(ctx, driftBlock.mode, "drift.mode");
  if (mode !== undefined && !DRIFT_MODES.includes(mode as (typeof DRIFT_MODES)[number])) {
    fail(ctx, `drift.mode must be one of ${DRIFT_MODES.join(", ")}, got ${JSON.stringify(mode)}.`);
  }

  const coachBlock = object(ctx, root.coach, "coach", keysAt("coach"));
  let patternsEnabled: ConductorConfig["coach"]["patterns_enabled"] | undefined;
  if (coachBlock.patterns_enabled !== undefined && coachBlock.patterns_enabled !== null) {
    if (coachBlock.patterns_enabled === "all") {
      patternsEnabled = "all";
    } else {
      patternsEnabled = optionalStringList(
        ctx,
        coachBlock.patterns_enabled,
        "coach.patterns_enabled",
      );
    }
  }

  const constraintsBlock = object(ctx, root.constraints, "constraints", keysAt("constraints"));
  const filesBlock = object(ctx, root.files, "files", keysAt("files"));
  const integrationsBlock = object(ctx, root.integrations, "integrations", keysAt("integrations"));
  const superpowersBlock = object(
    ctx,
    integrationsBlock.superpowers,
    "integrations.superpowers",
    keysAt("integrations.superpowers"),
  );
  const pipelineBlock = object(
    ctx,
    integrationsBlock.downstream_pipeline,
    "integrations.downstream_pipeline",
    keysAt("integrations.downstream_pipeline"),
  );

  const defaults = DEFAULT_CONDUCTOR_CONFIG;
  return {
    version: optionalString(ctx, root.version, "version") ?? defaults.version,
    drift: {
      mode: (mode as ConductorConfig["drift"]["mode"] | undefined) ?? defaults.drift.mode,
      thresholds: thresholds(ctx, driftBlock.thresholds),
      hard_block_on_critical_constraints:
        optionalBoolean(
          ctx,
          driftBlock.hard_block_on_critical_constraints,
          "drift.hard_block_on_critical_constraints",
        ) ?? defaults.drift.hard_block_on_critical_constraints,
    },
    coach: {
      show_when_score_below:
        optionalScore(ctx, coachBlock.show_when_score_below, "coach.show_when_score_below") ??
        defaults.coach.show_when_score_below,
      patterns_enabled: patternsEnabled ?? defaults.coach.patterns_enabled,
    },
    constraints: {
      priority_order:
        optionalStringList(ctx, constraintsBlock.priority_order, "constraints.priority_order") ??
        defaults.constraints.priority_order,
    },
    files: {
      active_contract:
        optionalString(ctx, filesBlock.active_contract, "files.active_contract") ??
        defaults.files.active_contract,
      contracts_dir:
        optionalString(ctx, filesBlock.contracts_dir, "files.contracts_dir") ??
        defaults.files.contracts_dir,
      drift_log:
        optionalString(ctx, filesBlock.drift_log, "files.drift_log") ??
        defaults.files.drift_log,
    },
    integrations: {
      superpowers: {
        require_contract_before:
          optionalStringList(
            ctx,
            superpowersBlock.require_contract_before,
            "integrations.superpowers.require_contract_before",
          ) ?? defaults.integrations.superpowers.require_contract_before,
      },
      downstream_pipeline: {
        enabled:
          optionalBoolean(
            ctx,
            pipelineBlock.enabled,
            "integrations.downstream_pipeline.enabled",
          ) ?? defaults.integrations.downstream_pipeline.enabled,
        issue_tracker_team_id:
          optionalString(
            ctx,
            pipelineBlock.issue_tracker_team_id,
            "integrations.downstream_pipeline.issue_tracker_team_id",
          ) ?? defaults.integrations.downstream_pipeline.issue_tracker_team_id,
      },
    },
  };
}

/**
 * Merge a partially specified config over the defaults, validating it.
 *
 * Kept for the name it has always had in the public API. Before 1.4.0 it was a
 * merge with no validation, so this now throws where it used to silently
 * accept; that is the point, and it is why 1.4.0 is a minor rather than a
 * patch. There is exactly one merge path, and it is this one.
 */
export function mergeConductorConfig(raw: Partial<ConductorConfig>): ConductorConfig {
  return validateConductorConfig(raw, "config");
}
