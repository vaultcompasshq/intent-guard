import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IntentContract } from "@vaultcompass/intent-guard-schema";
import { DEPENDENCY_FILE_NAMES as RUNTIME_DEPENDENCY_FILE_NAMES, evaluateBudget, matchesGlob } from "../src/budget.js";

const base: IntentContract = {
  contract_id: "ic-20260728-b1c2d3",
  version: "1.0.0",
  original_ask: "Add bounded retry logic to the payments client.",
  in_scope: ["Retry with backoff in the payments client"],
  out_of_scope: ["Changes to unrelated clients"],
  constraints: [],
  acceptance_criteria: [
    { id: "ac-1", description: "Retries stop after the cap", testable: true },
  ],
  frozen_at: "2026-07-28T10:00:00Z",
  pivot_log: [],
};

function withBudget(budget: IntentContract["budget"]): IntentContract {
  return { ...base, budget };
}

describe("matchesGlob and newlines", () => {
  it("matches ** and * across a path containing a newline", () => {
    expect(matchesGlob("secrets/a\nb.txt", "secrets/**")).toBe(true);
    expect(matchesGlob("x/secrets/a\nb.txt", "**/secrets/**")).toBe(true);
    expect(matchesGlob("secrets/a\nb.txt", "secrets/*.txt")).toBe(true);
    expect(matchesGlob("secrets/a\nb.txt", "secrets/a?b.txt")).toBe(true);
  });
});

describe("matchesGlob", () => {
  it("matches ** across directory segments", () => {
    expect(matchesGlob("packages/core/src/budget.ts", "packages/core/**")).toBe(true);
    expect(matchesGlob("packages/cli/src/x.ts", "packages/core/**")).toBe(false);
  });

  it("matches * within a single segment only", () => {
    expect(matchesGlob("src/legacy.ts", "src/*.ts")).toBe(true);
    expect(matchesGlob("src/a/b.ts", "src/*.ts")).toBe(false);
  });

  it("matches ** anywhere in the path", () => {
    expect(matchesGlob("app/legacy/handler.ts", "**/legacy/**")).toBe(true);
    expect(matchesGlob("legacy/handler.ts", "**/legacy/**")).toBe(true);
  });

  // git lists a submodule pointer (a gitlink) as the bare directory path, with
  // no trailing slash and nothing under it. A protected `vendor/pay/**` has to
  // cover a moved pointer at `vendor/pay`, or the most sensitive kind of
  // vendored code is the one a budget cannot protect.
  it("matches the bare root of a trailing /** (a submodule gitlink path)", () => {
    expect(matchesGlob("vendor/pay", "vendor/pay/**")).toBe(true);
    expect(matchesGlob("vendor/pay/x.ts", "vendor/pay/**")).toBe(true);
    expect(matchesGlob("secrets", "secrets/**")).toBe(true);
    expect(matchesGlob("app/legacy", "**/legacy/**")).toBe(true);
    expect(matchesGlob("legacy", "**/legacy/**")).toBe(true);
  });

  it("does not stretch a trailing /** past the segment boundary", () => {
    expect(matchesGlob("vendor/payments", "vendor/pay/**")).toBe(false);
    expect(matchesGlob("vendor/pay.txt", "vendor/pay/**")).toBe(false);
    expect(matchesGlob("vendor/pay-old/x.ts", "vendor/pay/**")).toBe(false);
    expect(matchesGlob("vendor", "vendor/pay/**")).toBe(false);
    expect(matchesGlob("secretsfoo", "secrets/**")).toBe(false);
    expect(matchesGlob("secrets.txt", "secrets/**")).toBe(false);
    expect(matchesGlob("notlegacy/x", "**/legacy/**")).toBe(false);
    expect(matchesGlob("notlegacy", "**/legacy/**")).toBe(false);
  });

  it("keeps a globstar between slashes to whole segments", () => {
    expect(matchesGlob("src/x.ts", "src/**/x.ts")).toBe(true);
    expect(matchesGlob("src/a/b/x.ts", "src/**/x.ts")).toBe(true);
    expect(matchesGlob("src/ax.ts", "src/**/x.ts")).toBe(false);
  });

  it("still lets a lone ** match everything", () => {
    expect(matchesGlob("a", "**")).toBe(true);
    expect(matchesGlob("a/b/c", "**")).toBe(true);
  });

  it("matches a single ? character", () => {
    expect(matchesGlob("v1.ts", "v?.ts")).toBe(true);
    expect(matchesGlob("v10.ts", "v?.ts")).toBe(false);
  });

  it("treats a wildcard-free glob as a directory prefix", () => {
    expect(matchesGlob("source/index.ts", "source")).toBe(true);
    expect(matchesGlob("source/index.ts", "source/")).toBe(true);
    expect(matchesGlob("src/a/b.ts", "src")).toBe(true);
    expect(matchesGlob("other/x.ts", "src")).toBe(false);
    expect(matchesGlob("srcextra/x.ts", "src")).toBe(false);
  });

  it("still exact-matches a wildcard-free file glob", () => {
    expect(matchesGlob("package.json", "package.json")).toBe(true);
    expect(matchesGlob("packages/core/package.json", "package.json")).toBe(false);
  });

  it("normalizes leading ./ on both path and glob", () => {
    expect(matchesGlob("./src/index.ts", "src/**")).toBe(true);
    expect(matchesGlob("src/index.ts", "./src/**")).toBe(true);
    expect(matchesGlob("./src/index.ts", "src")).toBe(true);
  });
});

describe("evaluateBudget", () => {
  it("returns ok when no budget is set", () => {
    const result = evaluateBudget(base, ["anything.ts"]);
    expect(result.ok).toBe(true);
    expect(result.action).toBe("ok");
    expect(result.violations).toEqual([]);
  });

  it("hard_blocks a touch of a protected path", () => {
    const result = evaluateBudget(
      withBudget({ protected_paths: ["**/legacy/**"] }),
      ["src/payments/client.ts", "src/legacy/error-format.ts"],
    );
    expect(result.action).toBe("hard_block");
    const v = result.violations.find((x) => x.rule === "protected_paths");
    expect(v?.severity).toBe("hard_block");
    expect(v?.matched).toContain("src/legacy/error-format.ts");
  });

  it("soft_blocks a change outside allowed_paths", () => {
    const result = evaluateBudget(
      withBudget({ allowed_paths: ["src/payments/**"] }),
      ["src/payments/client.ts", "src/billing/invoice.ts"],
    );
    expect(result.action).toBe("soft_block");
    const v = result.violations.find((x) => x.rule === "allowed_paths");
    expect(v?.matched).toContain("src/billing/invoice.ts");
    expect(v?.matched).not.toContain("src/payments/client.ts");
  });

  it("passes when all changes are inside allowed_paths", () => {
    const result = evaluateBudget(
      withBudget({ allowed_paths: ["src/payments/**"] }),
      ["src/payments/client.ts", "src/payments/retry.ts"],
    );
    expect(result.ok).toBe(true);
  });

  it("soft_blocks when max_files is exceeded", () => {
    const result = evaluateBudget(
      withBudget({ max_files: 2 }),
      ["a.ts", "b.ts", "c.ts"],
    );
    expect(result.action).toBe("soft_block");
    const v = result.violations.find((x) => x.rule === "max_files");
    expect(v?.message).toMatch(/3.*2/);
  });

  it("passes at exactly max_files", () => {
    const result = evaluateBudget(withBudget({ max_files: 2 }), ["a.ts", "b.ts"]);
    expect(result.ok).toBe(true);
  });

  it("soft_blocks a manifest edit when allow_new_dependencies is false", () => {
    const result = evaluateBudget(
      withBudget({ allow_new_dependencies: false }),
      ["src/payments/client.ts", "package.json"],
    );
    expect(result.action).toBe("soft_block");
    const v = result.violations.find((x) => x.rule === "allow_new_dependencies");
    expect(v?.matched).toContain("package.json");
  });

  it("still sees a manifest inside a directory whose name contains a newline", () => {
    const result = evaluateBudget(
      withBudget({ allow_new_dependencies: false }),
      ["odd\ndir/package.json", "odd\ndir/sub\nfolder/pnpm-lock.yaml"],
    );
    const v = result.violations.find((x) => x.rule === "allow_new_dependencies");
    expect(v?.matched).toEqual(["odd\ndir/package.json", "odd\ndir/sub\nfolder/pnpm-lock.yaml"]);
  });

  it("does not treat a file named like a manifest with a newline prefix as one", () => {
    // "x\npackage.json" is a different file from package.json, not a way to hide one.
    const result = evaluateBudget(withBudget({ allow_new_dependencies: false }), [
      "x\npackage.json",
    ]);
    expect(result.violations.find((x) => x.rule === "allow_new_dependencies")).toBeUndefined();
  });

  it("ignores manifest edits when allow_new_dependencies is true", () => {
    const result = evaluateBudget(
      withBudget({ allow_new_dependencies: true }),
      ["package.json", "pnpm-lock.yaml"],
    );
    expect(result.ok).toBe(true);
  });

  it("blocks a protected path even when the change is a deletion", () => {
    // git diff --cached --name-only lists deleted files too, so a deleted
    // protected file still appears as a changed path and must still block.
    const result = evaluateBudget(
      withBudget({ protected_paths: ["config/secrets.enc"] }),
      ["config/secrets.enc"],
    );
    expect(result.action).toBe("hard_block");
  });

  it("escalates to hard_block when protected and soft rules both fire", () => {
    const result = evaluateBudget(
      withBudget({ protected_paths: ["**/legacy/**"], max_files: 1 }),
      ["src/legacy/x.ts", "src/a.ts", "src/b.ts"],
    );
    expect(result.action).toBe("hard_block");
    expect(result.violations.length).toBe(2);
  });
});

/**
 * The dependency file list, one test per name. This is the list the
 * "Dependency files" section of docs/cli-reference.md states; the last test in
 * this block fails when a name here is missing from that section.
 */
const DEPENDENCY_FILE_NAMES: string[] = [
  // Node
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "bun.lock",
  "bun.lockb",
  "package.yaml",
  "package.json5",
  ".npmrc",
  ".pnpmfile.cjs",
  ".yarnrc.yml",
  // Deno
  "deno.json",
  "deno.jsonc",
  "deno.lock",
  // Python
  "pyproject.toml",
  "poetry.lock",
  "uv.lock",
  "pdm.lock",
  "Pipfile",
  "Pipfile.lock",
  "setup.py",
  "setup.cfg",
  "requirements.txt",
  "requirements.in",
  "constraints.txt",
  "pylock.toml",
  // Java and Kotlin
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
  "Cargo.toml",
  "Cargo.lock",
  // Ruby
  "Gemfile",
  "Gemfile.lock",
  // PHP
  "composer.json",
  "composer.lock",
];

/**
 * Paths the patterns (requirements, constraints and pylock files, files under
 * a requirements directory, gemspecs) must flag.
 */
const DEPENDENCY_FILE_VARIANTS: string[] = [
  "requirements-dev.txt",
  "requirements_test.txt",
  "requirements.prod.txt",
  "requirements-dev.in",
  "dev-requirements.txt",
  "test-requirements.txt",
  "test_requirements.in",
  "my-requirements.txt",
  "ci.requirements.lint.txt",
  "services/api/dev-requirements.txt",
  "dev-constraints.txt",
  "constraints-py312.txt",
  "constraints_test.txt",
  "services/api/constraints.txt",
  "pylock.dev.toml",
  "services/api/pylock.prod.toml",
  "requirements/base.txt",
  "requirements/dev.in",
  "services/api/requirements/prod.txt",
  "requirements/prod/base.txt",
  "services/api/requirements/envs/ci/test.in",
  "requirements/prod/.txt",
  "requirements/.in",
  "mygem.gemspec",
  "gems/my-gem/my-gem.gemspec",
];

/** Near misses: none of these is a dependency file. */
const NOT_DEPENDENCY_FILES: string[] = [
  "requirements.md",
  "docs/requirements.md",
  "requirements",
  "requirementsfoo.txt",
  "requirementsfoo.in",
  "notrequirements.txt",
  "requirements-dev.md",
  "requirements/README.md",
  "requirements/prod/README.md",
  "notrequirements/base.txt",
  "requirements.txt/main.py",
  "constraints.md",
  "constraints.in",
  "constraintsfoo.txt",
  "myconstraints.txt",
  "docs/constraints.yaml",
  "pylock.json",
  "pylock.toml.bak",
  "xpylock.toml",
  "pylock.dev.backup.toml",
  "pylock..toml",
  "pylocks.toml",
  "package.json.bak",
  "package.yml",
  "package.yaml.bak",
  "my-package.yaml",
  "package.json5.bak",
  "npmrc",
  ".npmrc.bak",
  ".npmrc/x",
  "pnpmfile.cjs",
  ".pnpmfile.cjs.bak",
  ".yarnrc.yml.bak",
  "yarnrc.yml",
  "deno.json.bak",
  "deno.lock.md",
  "my-deno.json",
  "xpackage.json",
  "my-package.json",
  "package.jsonc",
  "go.mod/main.go",
  "package.json/index.ts",
  "Cargo.toml/x.rs",
  "go.modx",
  "go.summary",
  "Pipfile.bak",
  "Pipfile.lock.orig",
  "Pipfiles",
  "build.gradle.kts.old",
  "build.gradle.txt",
  "uv.lock.md",
  "setup.pyc",
  "setup.py.txt",
  "src/setup.ts",
  "versions.toml",
  "gemspec",
  ".gemspec",
  "docs/gemspec.md",
  "Gemfile.md",
  "pom.xml.bak",
  "composer.jsonl",
];

function dependencyViolation(paths: string[]) {
  return evaluateBudget(withBudget({ allow_new_dependencies: false }), paths).violations.find(
    (x) => x.rule === "allow_new_dependencies",
  );
}

describe("allow_new_dependencies: the dependency file list", () => {
  it.each(DEPENDENCY_FILE_NAMES)("flags %s at the repository root", (name) => {
    expect(dependencyViolation([name])?.matched).toEqual([name]);
  });

  it.each(DEPENDENCY_FILE_NAMES)("flags %s at any depth", (name) => {
    const nested = `services/api/${name}`;
    expect(dependencyViolation(["src/a.ts", nested])?.matched).toEqual([nested]);
  });

  it.each(DEPENDENCY_FILE_VARIANTS)("flags the variant %s", (path) => {
    expect(dependencyViolation([path])?.matched).toEqual([path]);
  });

  it.each(NOT_DEPENDENCY_FILES)("does not flag the near miss %s", (path) => {
    expect(dependencyViolation([path])).toBeUndefined();
  });

  it("matches the name whatever its case", () => {
    const paths = [
      "PACKAGE.JSON",
      "pipfile",
      "cargo.toml",
      "GEMFILE",
      "Requirements-Dev.TXT",
      "X.GemSpec",
      "Dev-Requirements.TXT",
      "Constraints.TXT",
      "PyLock.Dev.TOML",
      "Requirements/Prod/Base.TXT",
      ".NPMRC",
      "Package.YAML",
      "Deno.JSONC",
    ];
    expect(dependencyViolation(paths)?.matched).toEqual(paths);
  });

  it("decides a long name that repeats the word quickly", () => {
    // The whole-word rule was first written as a pattern that backtracks
    // polynomially on a name like this one; a path comes from the change
    // under review, so the rule is a split instead.
    const repeated = (word: string): string => `${word}-${`-${word}-`.repeat(20000)}`;
    const started = Date.now();
    expect(dependencyViolation([`${repeated("requirements")}.py`])).toBeUndefined();
    expect(dependencyViolation([`${repeated("constraints")}.py`])).toBeUndefined();
    const long = `${repeated("requirements")}.txt`;
    expect(dependencyViolation([long])?.matched).toEqual([long]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("is a soft block that names every dependency file and nothing else", () => {
    const result = evaluateBudget(
      withBudget({ allowed_paths: ["**"], allow_new_dependencies: false }),
      ["Pipfile", "src/a.ts", "build.gradle.kts", "requirements-dev.txt"],
    );
    expect(result.action).toBe("soft_block");
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].matched).toEqual([
      "Pipfile",
      "build.gradle.kts",
      "requirements-dev.txt",
    ]);
  });

  it("soft-blocks the files the 2026-12-09 audit found passing, and only them", () => {
    const added = [
      "dev-requirements.txt",
      "test-requirements.txt",
      "constraints.txt",
      "requirements/prod/base.txt",
      "package.yaml",
      "package.json5",
      ".pnpmfile.cjs",
      ".yarnrc.yml",
      ".npmrc",
      "deno.json",
      "deno.lock",
    ];
    const result = evaluateBudget(
      withBudget({ allowed_paths: ["**"], allow_new_dependencies: false }),
      ["src/a.ts", ...added],
    );
    expect(result.action).toBe("soft_block");
    expect(result.violations).toHaveLength(1);
    expect(result.violations[0].matched).toEqual(added);
  });

  it("leaves the added files alone when allow_new_dependencies is true or unset", () => {
    const paths = [
      "dev-requirements.txt",
      "constraints.txt",
      "pylock.toml",
      "requirements/prod/base.txt",
      "package.yaml",
      ".npmrc",
      ".pnpmfile.cjs",
      ".yarnrc.yml",
      "deno.jsonc",
    ];
    for (const budget of [{ allowed_paths: ["**"], allow_new_dependencies: true }, { allowed_paths: ["**"] }]) {
      const result = evaluateBudget(withBudget(budget), paths);
      expect(result.action).toBe("ok");
      expect(result.violations).toEqual([]);
    }
  });

  it("is the list docs/cli-reference.md states", () => {
    const doc = readFileSync(
      join(import.meta.dirname, "..", "..", "..", "docs", "cli-reference.md"),
      "utf8",
    );
    const start = doc.indexOf("#### Dependency files");
    expect(start).toBeGreaterThan(-1);
    const end = doc.indexOf("\n#", start + 1);
    const section = doc.slice(start, end === -1 ? undefined : end);
    // Every backticked name in the section's table is one this file tests,
    // and every name this file tests is in the table: neither side can grow
    // without the other.
    const documented = [...section.matchAll(/^\| [^|]+ \| (.+) \|$/gm)]
      .flatMap((row) => [...row[1].matchAll(/`([^`]+)`/g)].map((m) => m[1]))
      .sort();
    // The documented patterns stand in for the tested names they cover.
    const coveredByPattern = ["requirements.txt", "requirements.in", "constraints.txt"];
    const patterns = [
      "*requirements*.txt",
      "*requirements*.in",
      "*constraints*.txt",
      "pylock.*.toml",
      "requirements/**/*.txt",
      "requirements/**/*.in",
      "*.gemspec",
    ];
    expect(documented).toEqual(
      [...DEPENDENCY_FILE_NAMES.filter((n) => !coveredByPattern.includes(n)), ...patterns].sort(),
    );
  });

  it("is the list the runtime checks", () => {
    // The names this file tests, less those a runtime pattern covers, are
    // exactly the runtime's closed list: a name added to one side only fails
    // here, and through the test above, against the documented table.
    const coveredByRuntimePattern = ["requirements.txt", "requirements.in", "constraints.txt", "pylock.toml"];
    expect([...RUNTIME_DEPENDENCY_FILE_NAMES].sort()).toEqual(
      DEPENDENCY_FILE_NAMES.filter((n) => !coveredByRuntimePattern.includes(n))
        .map((n) => n.toLowerCase())
        .sort(),
    );
  });
});
