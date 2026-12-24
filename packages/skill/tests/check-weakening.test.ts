/**
 * The check-weakening notes through the real commands, on real git diffs.
 * The matching itself is pinned in packages/core/tests/check-weakening.test.ts.
 */

import { describe, it, expect, beforeAll } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { weakeningNotes } from "../src/weakening-notes.js";

const DIST = join(import.meta.dirname, "..", "dist");
const execFileAsync = promisify(execFile);

async function run(
  cli: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync("node", [join(DIST, cli), ...args], {
      encoding: "utf8",
      timeout: 30000,
      env: { ...process.env, ...env },
    });
    return { code: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === "number" ? e.code : 1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
    };
  }
}

beforeAll(() => {
  if (!existsSync(join(DIST, "check-cli.js"))) {
    throw new Error("dist not built - run `pnpm build` before tests");
  }
});

function git(cwd: string, args: string[], env: Record<string, string> = {}): void {
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env: { ...process.env, ...env },
  });
}

function writeAll(dir: string, files: Record<string, string>): void {
  for (const [relative, body] of Object.entries(files)) {
    const file = join(dir, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body, "utf8");
  }
}

const CONTRACT = `contract_id: ic-20261223-weaken
version: 1.0.0
original_ask: Update the sum module.
in_scope:
  - Update the sum module
out_of_scope:
  - Changes to the payment module
constraints: []
acceptance_criteria:
  - id: ac-1
    description: The sum module is updated
    testable: true
frozen_at: "2026-12-23T00:00:00.000Z"
frozen_by: user
approval:
  approved_by: alice
  approved_at: "2026-12-23T00:00:00.000Z"
  method: explicit-flag
pivot_log: []
budget:
  protected_paths:
    - "secrets/**"
`;

const CONTRACT_PATH = ".intent-guard/intent-contract.yaml";

function repo(
  base: Record<string, string>,
  head: Record<string, string>,
  commitEnv: Record<string, string> = {},
): string {
  const dir = mkdtempSync(join(tmpdir(), "intent-guard-weakening-"));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "tester@example.com"]);
  git(dir, ["config", "user.name", "tester"]);
  writeAll(dir, { "README.md": "# Project\n", ...base });
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "base"]);
  git(dir, ["checkout", "-b", "feature"]);
  writeAll(dir, head);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "work"], commitEnv);
  return dir;
}

const TEST_BODY = ["one", "two", "three", "four", "five"].map((n) => `it("${n}", run);\n`).join("");
const SKIP_NOTE =
  'check-weakening/test-skipped-or-focused: ".skip" added at `src/sum.test.ts` line 6, no waiver. Note only, does not block.';

/** A date some days from now by the real clock, as a waiver writes it. */
const dayFromNow = (days: number): string =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

describe("check-weakening notes through check and report", { timeout: 60_000 }, () => {
  const skipAdded = (): string =>
    repo(
      { [CONTRACT_PATH]: CONTRACT, "src/sum.test.ts": TEST_BODY },
      { "src/sum.test.ts": `${TEST_BODY}it.skip("six", run);\n` },
    );

  it("adds one warning and leaves status, exit code and every other field alone", async () => {
    const dir = skipAdded();
    const withNote = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"]);
    // The same changed path with no diff to read: the control for every field.
    const without = await run("check-cli.js", ["--project", dir, "--paths", "src/sum.test.ts", "--json"]);

    expect(withNote.code).toBe(0);
    expect(JSON.parse(withNote.stdout)).toEqual({
      ...JSON.parse(without.stdout),
      status: "ok",
      exitCode: 0,
      reasons: [],
      warnings: [SKIP_NOTE],
    });
  });

  it("does not let any number of notes change the exit code of check or report", async () => {
    const many = "// @ts-ignore\nit.only('a', run);\n".repeat(200);
    const dir = repo({ [CONTRACT_PATH]: CONTRACT }, { "src/sum.test.ts": many });
    const check = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"]);
    expect(check.code).toBe(0);
    expect(JSON.parse(check.stdout).status).toBe("ok");
    expect(JSON.parse(check.stdout).warnings).toHaveLength(51);

    const report = await run("report-cli.js", ["--project", dir, "--base", "main", "--json"]);
    expect(report.code).toBe(0);
    const out = JSON.parse(report.stdout);
    expect([out.status, out.exitCode, out.gate.status, out.gate.exitCode]).toEqual(["ok", 0, "ok", 0]);
    expect(out.gate.warnings).toHaveLength(51);
  });

  it("prints the note on a warning line, on a passing and on a blocked run", async () => {
    const dir = skipAdded();
    const ok = await run("check-cli.js", ["--project", dir, "--base", "main"]);
    expect(ok.code).toBe(0);
    expect(ok.stdout).toContain("Intent Guard gate: ok");
    expect(ok.stdout).toContain(`  warning: ${SKIP_NOTE}\n`);

    writeAll(dir, { "secrets/key.txt": "x\n" });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "secret"]);
    const blocked = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"]);
    expect(blocked.code).toBe(1);
    const out = JSON.parse(blocked.stdout);
    expect(out.warnings).toEqual([SKIP_NOTE]);
    expect(out.reasons.join("\n")).not.toContain("check-weakening");
  });

  it("lists the note under Gate warnings in the report", async () => {
    const res = await run("report-cli.js", ["--project", skipAdded(), "--base", "main"]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain(`## Gate warnings\n- ${SKIP_NOTE}`);
  });

  it("needs no contract: the notes sit beside the skip reason, or the missing-contract block", async () => {
    const dir = repo({}, { "src/sum.test.ts": `${TEST_BODY}it.skip("six", run);\n` });
    const args = ["--project", dir, "--base", "main", "--json"];

    const skipped = await run("check-cli.js", [...args, "--no-require-frozen"]);
    expect(skipped.code).toBe(0);
    expect(JSON.parse(skipped.stdout).skipReason).toBeDefined();
    expect(JSON.parse(skipped.stdout).warnings).toEqual([SKIP_NOTE]);

    const blocked = await run("check-cli.js", args);
    expect(blocked.code).toBe(1);
    expect(JSON.parse(blocked.stdout).reasons).toHaveLength(1);
    expect(JSON.parse(blocked.stdout).warnings).toEqual([SKIP_NOTE]);
  });

  it("is silent with no --base: --staged and --paths have no diff against a base", async () => {
    const dir = skipAdded();
    writeAll(dir, { "src/sum.test.ts": 'it.only("all", run);\n' });
    git(dir, ["add", "-A"]);
    for (const args of [["--staged"], ["--paths", "src/sum.test.ts"], []]) {
      const res = await run("check-cli.js", ["--project", dir, ...args, "--json"]);
      expect(res.code).toBe(0);
      expect(JSON.parse(res.stdout).warnings).toEqual([]);
    }
  });

  it("judges a waiver by the clock, not by a commit date or an environment variable", async () => {
    const past = "2020-01-01T00:00:00Z";
    const commitEnv = { GIT_AUTHOR_DATE: past, GIT_COMMITTER_DATE: past };
    const waived = (until: string): string =>
      `it.skip("six", run); // guard-waiver: until ${until}, restore after #412\n`;
    const dir = repo(
      { [CONTRACT_PATH]: CONTRACT },
      { "a.test.ts": waived("2020-01-10"), "b.test.ts": waived(dayFromNow(10)) },
      commitEnv,
    );
    const res = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"], {
      ...commitEnv,
      SOURCE_DATE_EPOCH: "1577836800",
    });
    const { warnings } = JSON.parse(res.stdout);
    expect(warnings[0]).toContain("`a.test.ts` line 1, waiver past its date 2020-01-10, issue #412.");
    expect(warnings[1]).toContain(`\`b.test.ts\` line 1, waived until ${dayFromNow(10)}, issue #412.`);
  });
});

describe("the diff the notes are read from", { timeout: 60_000 }, () => {
  const NOW = new Date("2027-01-10T12:00:00Z");
  const skip = 'it.skip("a", run);\n';

  it("reads a file the change marks as binary or gives a diff driver", () => {
    for (const attribute of ["binary", "-diff", "diff=quiet"]) {
      const dir = repo({}, { ".gitattributes": `*.ts ${attribute}\n`, "a.test.ts": skip });
      git(dir, ["config", "diff.quiet.command", "true"]);
      git(dir, ["config", "diff.quiet.textconv", "true"]);
      expect(weakeningNotes(dir, "main", NOW)).toHaveLength(1);
    }
  });

  it("does not depend on the repository's diff config", () => {
    const dir = repo({}, { "a.test.ts": skip });
    git(dir, ["config", "diff.noprefix", "true"]);
    git(dir, ["config", "diff.mnemonicPrefix", "true"]);
    git(dir, ["config", "color.ui", "always"]);
    expect(weakeningNotes(dir, "main", NOW)).toHaveLength(1);
  });

  it("does not report the skips already in a renamed test file", () => {
    const body = TEST_BODY + skip;
    const dir = repo({ "old.test.ts": body }, { "README.md": "# Renamed\n" });
    git(dir, ["mv", "old.test.ts", "new.test.ts"]);
    writeAll(dir, { "new.test.ts": `${body}it.only("b", run);\n` });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "rename"]);
    const notes = weakeningNotes(dir, "main", NOW);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('".only" added at `new.test.ts` line 7,');
  });

  it("does not report what landed on the base after the fork", () => {
    const dir = repo({}, { "a.test.ts": skip });
    git(dir, ["checkout", "main"]);
    writeAll(dir, { "later.test.ts": skip });
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "later"]);
    git(dir, ["checkout", "feature"]);
    expect(weakeningNotes(dir, "main", NOW)).toHaveLength(1);
  });

  it("covers the whole repository when the project is a subdirectory", () => {
    const dir = repo({ "app/x.txt": "x\n" }, { "lib/a.test.ts": skip });
    expect(weakeningNotes(join(dir, "app"), "main", NOW)).toHaveLength(1);
  });

  it("prints a hostile file name from git as one inert ASCII line", () => {
    const dir = repo({}, { 'a\n::error::"\u202eb.test.ts': skip });
    const [note, ...rest] = weakeningNotes(dir, "main", NOW);
    expect(rest).toEqual([]);
    expect(note).toMatch(/^[\x20-\x7e]+$/);
    expect(note).toContain('at `a\\u{a}::error::"\\u{202e}b.test.ts` line 1,');
  });

  it("says it did not check when the diff cannot be read", () => {
    const dir = repo({}, { "a.test.ts": skip });
    const expected = [expect.stringContaining("check-weakening/not-checked: ")];
    expect(weakeningNotes(dir, "no-such-ref", NOW)).toEqual(expected);
    expect(weakeningNotes(dir, "--stat", NOW)).toEqual(expected);
  });
});
