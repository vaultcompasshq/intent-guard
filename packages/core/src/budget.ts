import type { ChangeBudget, IntentContract } from "@vaultcompass/intent-guard-schema";
import { findingFingerprint } from "./fingerprint.js";
import { trimTrailing } from "./linear-text.js";

export type BudgetRule =
  | "protected_paths"
  | "allowed_paths"
  | "max_files"
  | "allow_new_dependencies";

export type BudgetSeverity = "soft_block" | "hard_block";

export interface BudgetViolation {
  /**
   * Deterministic id for this violation: sha256 over the contract id, the rule,
   * and the sorted normalized matched paths. Stable across runs and machines,
   * and unchanged by the order git happened to list the paths in. See
   * fingerprint.ts and docs/cli-reference.md.
   */
  fingerprint: string;
  rule: BudgetRule;
  severity: BudgetSeverity;
  message: string;
  /** Changed paths (or values) responsible for the violation. */
  matched: string[];
}

export interface BudgetResult {
  ok: boolean;
  action: "ok" | "soft_block" | "hard_block";
  violations: BudgetViolation[];
}

/**
 * Dependency manifests and lockfiles: an edit to one of these is what
 * `allow_new_dependencies: false` reports. The list is stated once for users,
 * in the "Dependency files" section of docs/cli-reference.md, and a test in
 * tests/budget.test.ts fails when that section and this list disagree, so a
 * name added here is added there in the same change.
 *
 * Names are lowercase because the comparison is case-insensitive: a file a
 * case-insensitive checkout would open as the manifest is treated as the
 * manifest. Every name is compared with the whole last segment of the path,
 * so `package.json.bak` is not a manifest and neither is anything under a
 * directory named `go.mod`.
 */
export const DEPENDENCY_FILE_NAMES: ReadonlySet<string> = new Set([
  // Node
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "bun.lock",
  "bun.lockb",
  // pnpm's alternative manifest names, read in place of package.json
  "package.yaml",
  "package.json5",
  // Package manager files that add, change or redirect what gets installed:
  // a registry or override (.npmrc), a readPackage hook (.pnpmfile.cjs),
  // packageExtensions or a registry (.yarnrc.yml)
  ".npmrc",
  ".pnpmfile.cjs",
  ".yarnrc.yml",
  // Deno
  "deno.json",
  "deno.jsonc",
  "deno.lock",
  // Python (requirements, constraints and pylock files are the patterns below)
  "pyproject.toml",
  "poetry.lock",
  "uv.lock",
  "pdm.lock",
  "pipfile",
  "pipfile.lock",
  "setup.py",
  "setup.cfg",
  // Java and Kotlin (Maven, Gradle)
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "settings.gradle",
  "settings.gradle.kts",
  "gradle.lockfile",
  "libs.versions.toml",
  // Go
  "go.mod",
  "go.sum",
  "go.work",
  "go.work.sum",
  // Rust
  "cargo.toml",
  "cargo.lock",
  // Ruby (gemspecs are the suffix below)
  "gemfile",
  "gemfile.lock",
  // PHP
  "composer.json",
  "composer.lock",
]);

/**
 * True when `name` ends in one of `extensions` and the stem before it contains
 * `word` as a whole word, that is with the start or end of the stem or a `-`,
 * `_` or `.` on each side. Written as a split, not a regular expression: a
 * path comes from the change under review, and the pattern for this backtracks
 * polynomially on a long name that repeats the word.
 */
function stemHasWord(name: string, word: string, extensions: readonly string[]): boolean {
  const extension = extensions.find((candidate) => name.endsWith(candidate));
  if (extension === undefined) return false;
  return name.slice(0, -extension.length).split(/[-_.]/).includes(word);
}

/**
 * A requirements file: a `.txt` or `.in` file whose stem contains
 * `requirements` as a whole word: `requirements.txt`, `requirements-dev.txt`,
 * `dev-requirements.txt`, `test_requirements.in`. `requirementsfoo.txt` and
 * `notrequirements.txt` are not.
 */
function isRequirementsFile(name: string): boolean {
  return stemHasWord(name, "requirements", [".txt", ".in"]);
}

/**
 * A pip constraints file: a `.txt` file whose stem contains `constraints` as a
 * whole word, by the same rule as requirements files (`constraints.txt`,
 * `dev-constraints.txt`, `constraints-py312.txt`).
 */
function isConstraintsFile(name: string): boolean {
  return stemHasWord(name, "constraints", [".txt"]);
}

/**
 * A PEP 751 lockfile: `pylock.toml` or `pylock.<name>.toml`, where the name
 * has no dot, as the PyPA file name rule `^pylock\.([^.]+)\.toml$` states.
 */
const PYLOCK_FILE_RE = /^pylock(?:\.[^./]+)?\.toml$/;

/** A `.txt` or `.in` file, checked against a `requirements` directory above it. */
const REQUIREMENTS_DIR_FILE_RE = /\.(?:txt|in)$/;

function isManifestPath(path: string): boolean {
  const segments = path.toLowerCase().split("/");
  const name = segments[segments.length - 1];
  if (DEPENDENCY_FILE_NAMES.has(name)) return true;
  if (isRequirementsFile(name)) return true;
  if (isConstraintsFile(name)) return true;
  if (PYLOCK_FILE_RE.test(name)) return true;
  if (name.length > ".gemspec".length && name.endsWith(".gemspec")) return true;
  // A `.txt` or `.in` file anywhere under a directory named `requirements`.
  return (
    REQUIREMENTS_DIR_FILE_RE.test(name) &&
    segments.slice(0, -1).includes("requirements")
  );
}

function escapeRegExp(segment: string): string {
  return segment.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

/**
 * Minimal, dependency-free glob matcher. Supports `**` (any number of path
 * segments, including zero), `*` (any run of characters within one segment),
 * and `?` (a single character). A glob with no wildcard is treated as a
 * directory prefix. Matching is anchored to the whole path and case-sensitive.
 */
/** Strip a leading `./` so contract globs and git paths compare on equal footing. */
function normalizePath(p: string): string {
  return p.replace(/^\.\//, "");
}

export function matchesGlob(rawPath: string, rawGlob: string): boolean {
  const path = normalizePath(rawPath);
  const glob = normalizePath(rawGlob);

  // A glob with no wildcards is treated as a directory prefix (or an exact
  // file). This matches how people naturally write `src` or `legacy/` and
  // avoids a protected directory silently failing to protect.
  if (!/[*?]/.test(glob)) {
    // Not glob.replace(/\/+$/, ""): that retries from every slash of a long
    // run and is quadratic in it.
    const base = trimTrailing(glob, "/");
    return path === base || path.startsWith(`${base}/`);
  }

  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        // `**` spans any number of path segments.
        i++;
        const slashBefore = re === "" || re.endsWith("/");
        const slashAfter = glob[i + 1] === "/";
        const trailing = i + 1 === glob.length;
        if (slashAfter) i++;
        if (trailing && re.endsWith("/")) {
          // A trailing `/**` after a directory: everything under it, AND the
          // bare directory path itself. git lists a submodule pointer (a
          // gitlink) as `vendor/pay`, with no slash and nothing under it, so
          // `vendor/pay/**` compiled to `vendor/pay/.*` never matched a moved
          // pointer. The slash stays mandatory before anything further, so
          // `vendor/pay/**` still never matches `vendor/payments` or
          // `vendor/pay.txt`.
          re = `${re.slice(0, -1)}(?:/.*)?`;
        } else {
          // Between two slashes it may match zero or more whole segments;
          // otherwise (a lone `**`, or `**` glued to other characters) it
          // matches any run of characters.
          re += slashBefore && slashAfter ? "(?:.*/)?" : ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += escapeRegExp(c);
    }
  }
  // The `s` flag lets `.` (built from `**`) match a newline. A file name may
  // contain one, and without the flag secrets/a\nb.txt matched no secrets/**.
  return new RegExp(`^${re}$`, "s").test(path);
}

function matchesAny(path: string, globs: string[]): boolean {
  return globs.some((g) => matchesGlob(path, g));
}

/**
 * Evaluate a contract's change budget against the set of changed paths.
 * Deterministic and path-only: no file contents, no network, no model.
 * `protected_paths` breaches hard_block; every other rule soft_blocks.
 */
export function evaluateBudget(
  contract: IntentContract,
  changedPaths: string[],
): BudgetResult {
  const budget: ChangeBudget | undefined = contract.budget;
  const violations: BudgetViolation[] = [];

  if (!budget || changedPaths.length === 0) {
    return { ok: true, action: "ok", violations };
  }

  const violation = (
    rule: BudgetRule,
    severity: BudgetSeverity,
    message: string,
    matched: string[],
  ): BudgetViolation => ({
    fingerprint: findingFingerprint({
      contractId: contract.contract_id,
      ruleId: rule,
      matched,
    }),
    rule,
    severity,
    message,
    matched,
  });

  if (budget.protected_paths && budget.protected_paths.length > 0) {
    const matched = changedPaths.filter((p) =>
      matchesAny(p, budget.protected_paths!),
    );
    if (matched.length > 0) {
      violations.push(
        violation(
          "protected_paths",
          "hard_block",
          `Touched protected path(s): ${matched.join(", ")}`,
          matched,
        ),
      );
    }
  }

  if (budget.allowed_paths && budget.allowed_paths.length > 0) {
    const matched = changedPaths.filter(
      (p) => !matchesAny(p, budget.allowed_paths!),
    );
    if (matched.length > 0) {
      violations.push(
        violation(
          "allowed_paths",
          "soft_block",
          `Changed path(s) outside allowed_paths: ${matched.join(", ")}`,
          matched,
        ),
      );
    }
  }

  if (typeof budget.max_files === "number") {
    if (changedPaths.length > budget.max_files) {
      violations.push(
        violation(
          "max_files",
          "soft_block",
          `Changed ${changedPaths.length} files, budget allows ${budget.max_files}`,
          changedPaths,
        ),
      );
    }
  }

  if (budget.allow_new_dependencies === false) {
    const matched = changedPaths.filter(isManifestPath);
    if (matched.length > 0) {
      violations.push(
        violation(
          "allow_new_dependencies",
          "soft_block",
          `Edited dependency file(s) while allow_new_dependencies is false: ${matched.join(", ")}`,
          matched,
        ),
      );
    }
  }

  const action = violations.some((v) => v.severity === "hard_block")
    ? "hard_block"
    : violations.length > 0
      ? "soft_block"
      : "ok";

  return { ok: violations.length === 0, action, violations };
}
