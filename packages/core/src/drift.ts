import type {
  ConstraintPriority,
  ConstraintSource,
  IntentContract,
} from "@vaultcompass/intent-guard-schema";
import { askScopeSentences } from "./extract.js";
import { findingFingerprint } from "./fingerprint.js";
import { DRIFT_WEIGHTS, type DriftAction } from "./rubric.js";
import {
  driftActionForScore,
  type DriftThresholds,
} from "./config-types.js";
import {
  CONSTRAINT_NOISE_TOKENS,
  capLoneContainedWord,
  discriminatingTokens,
  evidenceTokens,
  mentionsChangedBasename,
  namesChangedFile,
  intersectingTokens,
  matchStrength,
  outOfScopeTouch,
  pathSegmentTokens,
  prohibitedSubject,
  slashJoinedPathHits,
  tokenize,
  tokensMatch,
} from "./tokenize.js";

export interface DriftSignals {
  /** Changed file paths since the last check (from git diff or session). */
  changedPaths?: string[];
  /**
   * Open-vocabulary signal phrases describing what the work did, e.g.
   * "new api route", "stubbed notification", "added websocket client".
   * Any descriptive text works -- it is tokenized and matched, not enumerated.
   */
  signals?: string[];
  /** Latest user message, used to detect undocumented pivots. */
  userMessage?: string;
}

export interface ScoreDriftOptions {
  thresholds?: DriftThresholds;
  /**
   * @deprecated since 1.13.1, removed in 2.0 (issue 96). Has no effect: a
   * score at or above `thresholds.hard_block` already hard-blocks.
   */
  hard_block_on_critical_constraints?: boolean;
}

export type DriftCategory =
  | "scope_creep"
  | "constraint_violation"
  | "ac_divergence"
  | "undocumented_pivot";

export interface DriftFinding {
  /**
   * Deterministic id: sha256 over the contract id, the rule id below, and the
   * sorted normalized matched set. Stable across runs and machines, and
   * unchanged by the order findings or matched tokens came out in. See
   * fingerprint.ts and docs/cli-reference.md.
   */
  fingerprint: string;
  category: DriftCategory;
  /**
   * What raised the finding, as a stable identifier rather than prose: the
   * category for the whole-score findings, and category plus the contract text
   * (the out-of-scope item, the constraint rule) for the per-item ones. It is
   * part of the fingerprint, so it must not carry a score, a count, or
   * anything else that moves between runs on the same input.
   */
  rule_id: string;
  /** Human-readable text. Not part of the fingerprint: rewording is not a new finding. */
  message: string;
  /** Tokens or paths the finding matched on. Order does not affect the fingerprint. */
  matched: string[];
  /**
   * Coverage-gate outcome. Derived from `matched`; not part of the fingerprint.
   * Only `strong` increments scopeHits / constraintViolation. `partial` is
   * advisory. `none` never becomes a finding.
   */
  strength?: "strong" | "partial";
  /**
   * True when a strong prose-sourced constraint match was capped and did
   * not raise the score. Absent on every other finding. Not part of the
   * fingerprint: consumers should read this field rather than the message
   * prefix, which is documented as unstable.
   */
  advisory?: true;
  /**
   * The rule word whose loose match was all the evidence, when that lowered
   * the finding from strong to partial (capLoneContainedWord): the finding
   * would have counted otherwise, or been advisory for a prose source. Absent
   * on every other finding, a partial one for any other reason included. Not
   * part of the fingerprint.
   */
  lowered_loose_word?: string;
}

export interface DriftScore {
  overall: number;
  action: DriftAction;
  categories: {
    scope_creep: number;
    constraint_violation: number;
    ac_divergence: number;
    undocumented_pivot: number;
  };
  /** Human-readable finding text, one per entry in finding_details. */
  findings: string[];
  /** The same findings with a stable fingerprint, category, and matched set. */
  finding_details: DriftFinding[];
}

export interface CrossSessionDriftScore {
  previous_contract_id: string;
  current_contract_id: string;
  previous: DriftScore;
  current: DriftScore;
  /**
   * Prose only. These are the prior contract's findings re-rendered with a
   * prefix, plus a summary line; the fingerprinted versions live on
   * `previous.finding_details` and `current.finding_details`, already keyed to
   * the contract each was raised against.
   */
  findings: string[];
}

const DEFAULT_THRESHOLDS: DriftThresholds = {
  info: 26,
  warn: 51,
  soft_block: 71,
  hard_block: 86,
  strong_coverage: 0.5,
  partial_coverage: 0.3,
};

const PRIORITY_SEVERITY: Record<ConstraintPriority, number> = {
  critical: 90,
  high: 60,
  medium: 35,
  low: 15,
};

const KNOWN_PRIORITIES = new Set<string>(Object.keys(PRIORITY_SEVERITY));

// Exhaustive partition of ConstraintSource. Adding a source without
// classifying it here is a compile error, so a new prose location cannot
// silently skip the advisory cap (issue 95). The cap keys on the
// constraint's source, not on where it currently lives: extract writes a
// prose-sourced constraint into the frozen contract verbatim, and freezing
// does not change its source, so it stays capped after freeze. A strong
// match is still recorded, and it does not raise constraintViolation,
// criticalViolated, or the exit code. user-stated and the other contract
// sources keep priority severity. The only way to a blocking constraint
// from a prose rule is `intent-guard correct --promote`, which records
// source: user-correction.
const CONSTRAINT_SOURCE_IS_PROSE: Record<ConstraintSource, boolean> = {
  "AGENTS.md": true,
  "CLAUDE.md": true,
  "GEMINI.md": true,
  "cursor-rules": true,
  "continue-rules": true,
  "kiro-steering": true,
  "user-stated": false,
  "user-correction": false,
  "superpowers-spec": false,
  "project-spec": false,
};

function isProseConstraintSource(source: string): boolean {
  return (
    Object.hasOwn(CONSTRAINT_SOURCE_IS_PROSE, source) &&
    CONSTRAINT_SOURCE_IS_PROSE[source as ConstraintSource]
  );
}

function knownPriority(priority: string): ConstraintPriority | null {
  return KNOWN_PRIORITIES.has(priority) ? (priority as ConstraintPriority) : null;
}

const PIVOT_PHRASES = /\b(actually|also|while we're at it|and another thing)\b/i;

function pathSemanticTokens(path: string): string[] {
  const normalized = path.toLowerCase();
  const tokens: string[] = [];

  if (/(^|\/)(src|lib|app|server|client|packages?)\//.test(normalized)) {
    tokens.push("source");
  }
  if (/(^|\/)(readme|docs?|documentation)(\/|\.|$)/.test(normalized)) {
    tokens.push("readme", "documentation");
  }
  if (
    /(^|\/)(package\.json|pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?|cargo\.toml|cargo\.lock|go\.mod|go\.sum|pyproject\.toml|requirements\.txt|poetry\.lock|gemfile|gemfile\.lock|composer\.json|pom\.xml|build\.gradle|gradle\.lockfile)(\/|$)?/.test(
      normalized,
    )
  ) {
    tokens.push("metadata", "dependency", "manifest");
  }
  if (/(^|\/)(api|routes?|controllers?|server)(\/|\.|$)/.test(normalized)) {
    tokens.push("api", "endpoint");
  }
  if (/(^|\/)(tests?|specs?|__tests__)(\/|\.|$)/.test(normalized)) {
    tokens.push("test");
  }

  return tokens;
}

/**
 * Union of tokens describing what the work touched (paths + signals).
 * `beyondName` is the same union without the tokens that come only from a
 * changed file's own name: a directory segment, a path-category token and a
 * signal all count, the file name alone does not.
 */
export function targetTokens(input: DriftSignals): {
  all: Set<string>;
  pathSegs: Set<string>;
  beyondName: Set<string>;
  beyondNameSegs: Set<string>;
} {
  const all = new Set<string>();
  const pathSegs = new Set<string>();
  const beyondName = new Set<string>();
  const beyondNameSegs = new Set<string>();
  for (const path of input.changedPaths ?? []) {
    const normalized = path.replace(/\\/g, "/");
    const dir = normalized.includes("/") ? normalized.slice(0, normalized.lastIndexOf("/")) : "";
    for (const t of tokenize(path)) all.add(t);
    for (const t of pathSemanticTokens(path)) {
      all.add(t);
      // A category is read from the path's shape (package.json is a
      // manifest), not a keyword in a name, so it counts.
      beyondName.add(t);
    }
    for (const t of pathSegmentTokens(path)) {
      all.add(t);
      pathSegs.add(t);
    }
    for (const t of tokenize(dir)) beyondName.add(t);
    for (const t of pathSegmentTokens(dir)) {
      beyondName.add(t);
      beyondNameSegs.add(t);
    }
  }
  for (const signal of input.signals ?? []) {
    for (const t of tokenize(signal)) {
      all.add(t);
      beyondName.add(t);
    }
  }
  return { all, pathSegs, beyondName, beyondNameSegs };
}

const FILE_NAME_ONLY = " (file name only, not counted)";

/** Tokens describing the agreed work -- used to subtract non-discriminating tokens. */
function scopeTokens(contract: IntentContract): Set<string> {
  const all = new Set<string>();
  for (const item of contract.in_scope) {
    for (const t of tokenize(item)) all.add(t);
  }
  // An ask token joins only when no rule token matches it, so as written the
  // ask subtracts nothing from any rule (proof: docs/INVARIANTS.md, "A
  // file-name keyword match alone is not drift"). Kept as defence in depth;
  // in_scope is what narrows a rule.
  const ruleTokens = new Set<string>();
  for (const text of [...contract.out_of_scope, ...contract.constraints.map((c) => c.rule)]) {
    for (const t of tokenize(prohibitedSubject(text))) ruleTokens.add(t);
  }
  for (const sentence of askScopeSentences(contract.original_ask)) {
    for (const t of tokenize(sentence)) {
      if (![...ruleTokens].some((r) => tokensMatch(r, t))) all.add(t);
    }
  }
  return all;
}

export function scoreDrift(
  contract: IntentContract,
  input: DriftSignals,
  options: ScoreDriftOptions = {},
): DriftScore {
  const details: DriftFinding[] = [];
  const addFinding = (
    category: DriftCategory,
    ruleId: string,
    message: string,
    matched: string[],
    strength?: "strong" | "partial",
    advisory?: true,
    loweredLooseWord?: string,
  ): void => {
    details.push({
      fingerprint: findingFingerprint({
        contractId: contract.contract_id,
        ruleId,
        matched,
      }),
      category,
      rule_id: ruleId,
      message,
      matched,
      ...(strength ? { strength } : {}),
      ...(advisory ? { advisory } : {}),
      ...(loweredLooseWord ? { lowered_loose_word: loweredLooseWord } : {}),
    });
  };

  const thresholds = { ...DEFAULT_THRESHOLDS, ...options.thresholds };
  const hardBlockCritical = options.hard_block_on_critical_constraints ?? true;

  const { all: target, pathSegs, beyondName, beyondNameSegs } = targetTokens(input);
  const scope = scopeTokens(contract);
  const namesAChangedFile = (rule: string): boolean =>
    namesChangedFile(rule, input.changedPaths ?? []) ||
    mentionsChangedBasename(rule, input.changedPaths ?? []);

  // Scope creep: out-of-scope items touched by the work.
  let scopeHits = 0;
  let touchedAcWhileOutOfScope = 0;
  const acTokenSets = contract.acceptance_criteria.map((ac) =>
    tokenize(ac.description),
  );

  for (const item of contract.out_of_scope) {
    // Matchers come from what the item prohibits, not its negation word.
    const discriminating = discriminatingTokens(prohibitedSubject(item), scope);
    const slashHits = slashJoinedPathHits(item, input.changedPaths ?? []);
    const tokenHits =
      discriminating.size === 0
        ? []
        : outOfScopeTouch(discriminating, target, pathSegs);
    // A slash hit is strong on its own, but the fingerprint stays on the
    // token overlap whenever that overlap is non-empty. The fragment is
    // matched only when the overlap is empty.
    const matched = tokenHits.length > 0 ? tokenHits : slashHits;
    if (matched.length === 0) continue;
    const coverageStrength =
      slashHits.length > 0
        ? "strong"
        : matchStrength(discriminating, matched, thresholds);
    if (coverageStrength === "none") continue;
    // An item that writes out a path or names the changed file has more
    // evidence than the one word, so the cap on a lone contained word is not
    // for it. The path is tested first, because reading file names is slow.
    const namesPath = slashHits.length > 0 || namesAChangedFile(item);
    const fullStrength = namesPath
      ? coverageStrength
      : capLoneContainedWord(coverageStrength, discriminating, matched, target);
    // Path matches are preferred over file-name keywords, for out_of_scope
    // items only. When the changed file's own name is the SOLE evidence
    // ("SyncStatus.tsx" against "Do not change sync"), the finding is
    // reported as partial and not counted. Any other evidence (a directory
    // segment, a path category, a slash path, a word of the item that names
    // the file under the closed rule in namesChangedFile, the whole basename
    // under the mentionsChangedBasename safety net, a signal) and the full
    // strength counts, name tokens included.
    const otherEvidence =
      namesPath ||
      (discriminating.size > 0 &&
        outOfScopeTouch(discriminating, beyondName, beyondNameSegs).length > 0);
    const nameOnly = !otherEvidence;
    const strength = nameOnly ? "partial" : fullStrength;
    if (strength === "strong") {
      scopeHits += 1;
      // Overlap with an acceptance criterion amplifies divergence.
      if (
        acTokenSets.some((ac) => intersectingTokens(discriminating, ac).length > 0)
      ) {
        touchedAcWhileOutOfScope += 1;
      }
    }
    addFinding(
      "scope_creep",
      `scope_creep:${item}`,
      strength === "partial"
        ? `possible Out-of-scope touched: "${item}" (matched: ${matched.join(", ")})${nameOnly ? FILE_NAME_ONLY : ""}`
        : `Out-of-scope touched: "${item}" (matched: ${matched.join(", ")})`,
      matched,
      strength,
      undefined,
      // A file-name-only match is partial with or without the cap.
      !nameOnly && fullStrength !== coverageStrength ? evidenceTokens(matched)[0] : undefined,
    );
  }
  const scopeCreep = Math.min(100, scopeHits * 40);

  // Constraint violations.
  let constraintViolation = 0;
  let criticalViolated = false;
  for (const c of contract.constraints) {
    const discriminating = discriminatingTokens(prohibitedSubject(c.rule), scope);
    const slashHits = slashJoinedPathHits(c.rule, input.changedPaths ?? []);
    const tokenHits =
      discriminating.size === 0 ? [] : intersectingTokens(discriminating, target);
    // A slash fragment on a constraint is one evidence token, then the
    // coverage gate decides. Only an out-of-scope item's slash hit is
    // strong on its own.
    const matched = [...tokenHits];
    for (const hit of slashHits) {
      if (!matched.includes(hit)) matched.push(hit);
    }
    if (matched.length === 0) continue;
    // Constraints have no file-name demotion. The hook and the Action pass
    // no signals, so for a constraint a file name is often the only evidence
    // there is ("Never modify billing" against src/billing.ts).
    const coverageStrength = matchStrength(
      discriminating,
      matched,
      thresholds,
      CONSTRAINT_NOISE_TOKENS,
    );
    if (coverageStrength === "none") continue;
    const lowered = capLoneContainedWord(
      coverageStrength,
      discriminating,
      matched,
      target,
      CONSTRAINT_NOISE_TOKENS,
    );
    // The same two exemptions as for an out_of_scope item. The file name is
    // read only when the cap lowered the match, because reading it is slow.
    const exempt =
      lowered !== coverageStrength && (slashHits.length > 0 || namesAChangedFile(c.rule));
    const strength = exempt ? coverageStrength : lowered;
    const prose = isProseConstraintSource(c.source);
    const priority = knownPriority(c.priority);
    // An unvalidated priority outside the schema enum is not a real
    // priority. Fail closed: score it as critical rather than falling
    // through to low, and never interpolate the raw value into a message
    // that would start with "advisory " (issue 114). A contract file with
    // such a priority is rejected when it is loaded.
    const scoredPriority: ConstraintPriority = priority ?? "critical";
    if (strength === "strong" && !prose) {
      const severity = PRIORITY_SEVERITY[scoredPriority];
      if (severity > constraintViolation) constraintViolation = severity;
      if (scoredPriority === "critical") criticalViolated = true;
    }
    // The priority is in the message but not in the rule id: raising a
    // constraint from high to critical is the same finding about the same
    // rule, and a stored id should survive that edit. A prose source is
    // capped at advisory even when the match is strong: the message names
    // that, and the matched term, and the score is left alone. The
    // machine-readable mark is finding.advisory, not the prefix.
    const matchedText = matched.join(", ");
    const priorityLabel = priority ?? "invalid priority";
    const capped = prose && strength === "strong";
    const message = capped
      ? `advisory ${priorityLabel} constraint at risk: "${c.rule}" (matched: ${matchedText})`
      : strength === "partial"
        ? `possible ${priorityLabel} constraint at risk: "${c.rule}" (matched: ${matchedText})`
        : `${priorityLabel} constraint at risk: "${c.rule}" (matched: ${matchedText})`;
    addFinding(
      "constraint_violation",
      `constraint_violation:${c.rule}`,
      message,
      matched,
      strength,
      capped ? true : undefined,
      strength !== coverageStrength
        ? evidenceTokens(matched, CONSTRAINT_NOISE_TOKENS)[0]
        : undefined,
    );
  }

  // Acceptance-criteria divergence.
  const acDivergence = Math.min(100, touchedAcWhileOutOfScope * 80);
  if (acDivergence > 0) {
    addFinding(
      "ac_divergence",
      "ac_divergence",
      "Out-of-scope change overlaps defined acceptance criteria",
      [],
    );
  }

  // Undocumented pivot from user message.
  let undocumentedPivot = 0;
  if (
    input.userMessage &&
    PIVOT_PHRASES.test(input.userMessage) &&
    contract.pivot_log.every((p) => p.acknowledged_by !== "user")
  ) {
    undocumentedPivot = 70;
    addFinding(
      "undocumented_pivot",
      "undocumented_pivot",
      "User message suggests a pivot with no acknowledged pivot_log entry",
      [],
    );
  }

  const categories = {
    scope_creep: scopeCreep,
    constraint_violation: constraintViolation,
    ac_divergence: acDivergence,
    undocumented_pivot: undocumentedPivot,
  };

  const weighted = Math.round(
    categories.scope_creep * DRIFT_WEIGHTS.scope_creep +
      categories.constraint_violation * DRIFT_WEIGHTS.constraint_violation +
      categories.ac_divergence * DRIFT_WEIGHTS.ac_divergence +
      categories.undocumented_pivot * DRIFT_WEIGHTS.undocumented_pivot,
  );

  // Floor score so a single severe signal can still block.
  let floor = 0;
  if (scopeHits >= 1) floor = Math.max(floor, thresholds.soft_block);
  if (constraintViolation >= PRIORITY_SEVERITY.critical) {
    floor = Math.max(floor, thresholds.soft_block);
  } else if (constraintViolation >= PRIORITY_SEVERITY.high) {
    floor = Math.max(floor, thresholds.warn);
  }

  const overall = Math.min(100, Math.max(weighted, floor));
  let action = driftActionForScore(overall, thresholds);

  // No observable effect today: driftActionForScore has already returned
  // "hard_block" for any overall at or above thresholds.hard_block, so neither
  // hard_block_on_critical_constraints nor criticalViolated changes the
  // result. Issue 96 was ruled on 2026-12-19: the setting is deprecated in
  // 1.13.1 (a notice when a config file sets it, no change to any verdict)
  // and removed in 2.0, together with this branch.
  // https://github.com/vaultcompasshq/intent-guard/issues/96
  if (hardBlockCritical && criticalViolated && overall >= thresholds.hard_block) {
    action = "hard_block";
  }

  return {
    overall,
    action,
    categories,
    findings: details.map((detail) => detail.message),
    finding_details: details,
  };
}

export function crossSessionDrift(
  previousContract: IntentContract,
  currentContract: IntentContract,
  input: DriftSignals,
  options: ScoreDriftOptions = {},
): CrossSessionDriftScore {
  const previous = scoreDrift(previousContract, input, options);
  const current = scoreDrift(currentContract, input, options);
  const findings = previous.findings.map(
    (finding) =>
      `Prior contract ${previousContract.contract_id}: ${finding}`,
  );

  if (previous.overall > current.overall) {
    findings.push(
      `Current contract ${currentContract.contract_id} is more aligned (${current.overall}/100) than prior contract ${previousContract.contract_id} (${previous.overall}/100).`,
    );
  }

  return {
    previous_contract_id: previousContract.contract_id,
    current_contract_id: currentContract.contract_id,
    previous,
    current,
    findings,
  };
}
