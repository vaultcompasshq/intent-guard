/**
 * What `check` prints, in text mode, when the only match on a rule was
 * lowered to partial for being one loosely contained word (issue 227). The
 * pre-commit hook and the GitHub Action default to text mode, so a finding
 * that is only in the JSON is one nobody sees.
 */

import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

const CHECK = join(import.meta.dirname, "..", "dist", "check-cli.js");
const RULE = "Do not change the authentication backends";
const HASHERS = "django/contrib/auth/hashers.py";
const OK = "✓ Intent Guard gate: ok\n";

function check(dir: string, args: string[]): { code: number | null; stdout: string; stderr: string } {
  const res = spawnSync("node", [CHECK, "--project", dir, ...args], { encoding: "utf8", timeout: 30000 });
  return { code: res.status, stdout: res.stdout, stderr: res.stderr };
}

function line(message: string, where: string, hint = ""): string {
  return `  lowered: ${message}. ${where} One word of the rule matched only loosely, as part of a longer word, which does not block.${hint}\n`;
}
const HINT = " To block changes there, add the path to budget.protected_paths in the contract.";
const RULE_MESSAGE = `possible critical constraint at risk: "${RULE}" (matched: authentication)`;

function project(rules: string[], outOfScope: string[] = [], budget = ""): string {
  const dir = mkdtempSync(join(tmpdir(), "intent-guard-lowered-"));
  mkdirSync(join(dir, ".intent-guard"));
  const items = outOfScope.map((item) => `\n  - ${JSON.stringify(item)}`).join("");
  const constraints = rules
    .map((rule) => `\n  - source: user-stated\n    rule: ${JSON.stringify(rule)}\n    priority: critical`)
    .join("");
  writeFileSync(
    join(dir, ".intent-guard", "intent-contract.yaml"),
    `contract_id: ic-20260921-lower1
version: "1.0.0"
original_ask: Add a settings toggle.
in_scope:
  - Settings toggle on the settings page
out_of_scope:${items || " []"}
constraints:${constraints || " []"}
acceptance_criteria:
  - id: ac-1
    description: Toggle persists
    testable: true
frozen_at: "2026-09-21T00:00:00Z"
frozen_by: user
approval:
  approved_by: tester
  approved_at: "2026-09-21T00:00:00Z"
  method: explicit-flag
pivot_log: []
${budget}`,
  );
  return dir;
}

beforeAll(() => {
  if (!existsSync(CHECK)) throw new Error("dist not built - run `pnpm build` before tests");
});

describe("check text output for a match lowered to partial", () => {
  it("names the rule, the staged path and the way to block, on an ok run", () => {
    const dir = project([RULE]);
    execFileSync("git", ["init", "-q"], { cwd: dir });
    mkdirSync(dirname(join(dir, HASHERS)), { recursive: true });
    writeFileSync(join(dir, HASHERS), "x = 1\n");
    execFileSync("git", ["add", HASHERS], { cwd: dir });

    const res = check(dir, ["--staged"]);
    expect(res.code).toBe(0);
    expect(res.stderr).toBe("");
    expect(res.stdout).toBe(OK + line(RULE_MESSAGE, `Changed path: ${HASHERS}.`, HINT));
  });

  it("prints one line per lowered rule, an out_of_scope item included, and only the paths that matched", () => {
    const dir = project([RULE], ["Changes to the administration panel"]);
    const res = check(dir, ["--paths", `${HASHERS},src/admin/users.ts,src/zebra.ts`]);
    expect(res.code).toBe(0);
    expect(res.stdout).toBe(
      OK +
        line(
          'possible Out-of-scope touched: "Changes to the administration panel" (matched: administration)',
          "Changed path: src/admin/users.ts.",
          HINT,
        ) +
        line(RULE_MESSAGE, `Changed path: ${HASHERS}.`, HINT),
    );
  });

  it("lists three paths and counts the rest", () => {
    const res = check(project([RULE]), ["--paths", "auth/a.py,auth/b.py,auth/c.py,auth/d.py,auth/e.py"]);
    expect(res.stdout).toBe(OK + line(RULE_MESSAGE, "Changed paths: auth/a.py, auth/b.py, auth/c.py and 2 more.", HINT));
  });

  it("says so when the match came from --signals and no path", () => {
    const res = check(project([RULE]), ["--paths", "src/zebra.ts", "--signals", "reworked auth"]);
    expect(res.code).toBe(0);
    expect(res.stdout).toBe(OK + line(RULE_MESSAGE, "Matched in --signals, not in a changed path."));
  });

  it("stays one line when the rule or the path holds a line break", () => {
    const res = check(project(["Do not change\nthe authentication backends"]), ["--paths", "auth/a\n::error::b.py"]);
    expect(res.code).toBe(0);
    expect(res.stdout).toBe(OK + line(RULE_MESSAGE, "Changed path: auth/a ::error::b.py.", HINT));
  });

  it("carries the loose word in --json and prints no text", () => {
    const res = check(project([RULE]), ["--paths", HASHERS, "--json"]);
    const out = JSON.parse(res.stdout);
    expect(res.code).toBe(0);
    expect(out.warnings).toEqual([]);
    expect(out.drift.findings).toEqual([RULE_MESSAGE]);
    expect(out.drift.finding_details[0].lowered_loose_word).toBe("authentication");
  });

  it("prints only the ok line when nothing was lowered, a partial match included", () => {
    // One word of three is partial by coverage, and was silent before.
    const partial = check(project(["Do not change the authentication backend adapters"]), ["--paths", HASHERS]);
    expect(partial).toEqual({ code: 0, stdout: OK, stderr: "" });
    expect(check(project([RULE]), ["--paths", "src/zebra.ts"])).toEqual({ code: 0, stdout: OK, stderr: "" });
  });

  it("leaves a blocked run as it was: the finding is in the drift list, or not printed when only the budget blocks", () => {
    const drift = check(project([RULE, "Never modify billing"]), ["--paths", `${HASHERS},src/billing/a.ts`]);
    expect(drift.code).toBe(1);
    expect(drift.stdout).toBe("");
    expect(drift.stderr).toBe(`✖ Intent Guard gate: BLOCKED
  - Drift soft_block (score 71/100). Resolve drift or log an acknowledged pivot before continuing.

**Drift guard -- confirm to continue**
Score: 71/100 (soft_block)

Categories:
- scope creep: 0
- constraint violation: 90
- AC divergence: 0
- undocumented pivot: 0

Findings:
- ${RULE_MESSAGE}
- critical constraint at risk: "Never modify billing" (matched: billing)

Resolve drift or log an acknowledged pivot in the intent contract before continuing.
`);

    const budget = check(project([RULE], [], 'budget:\n  protected_paths:\n    - "django/**"\n'), ["--paths", HASHERS]);
    expect(budget.code).toBe(1);
    expect(budget.stdout).toBe("");
    expect(budget.stderr).toBe(
      `✖ Intent Guard gate: BLOCKED\n  - Budget hard_block: Touched protected path(s): ${HASHERS}\n\n\n`,
    );
  });
});
