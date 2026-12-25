import { describe, it, expect, beforeAll } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { parse } from "yaml";
import { validateIntentContract } from "@vaultcompass/intent-guard-schema";

const DIST = join(import.meta.dirname, "..", "dist");
const execFileAsync = promisify(execFile);

// Written out here rather than imported, so that a change to the list in core
// has to be made on purpose in the test of what a user sees.
const NINE = [
  "**/AGENTS.md",
  "**/CLAUDE.md",
  "**/GEMINI.md",
  ".cursor/rules/**",
  ".continue/rules/**",
  ".kiro/steering/**",
  ".github/copilot-instructions.md",
  ".github/instructions/**",
  ".cursorrules",
];
const ASK = "Add a CSV export button in src/report/. No new API endpoints. Verify file downloads.";
const LINE_START = "suggestion: budget.protected_paths could be ";

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(cli: string, args: string[]): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileAsync("node", [join(DIST, cli), ...args], {
      encoding: "utf8",
      timeout: 30000,
    });
    return { code: 0, stdout: String(stdout), stderr: String(stderr ?? "") };
  } catch (err) {
    const e = err as { code?: number | string; stdout?: string; stderr?: string };
    return { code: typeof e.code === "number" ? e.code : 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}

function writeAt(dir: string, relative: string, body: string): void {
  const file = join(dir, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body, "utf8");
}

function tmpProject(): string {
  return mkdtempSync(join(tmpdir(), "ig-agent-files-cli-"));
}

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
}

/** The two values that differ on every run, the id and the time, fixed. */
function pinned(yaml: string): string {
  return yaml
    .replace(/^contract_id: ic-\d{8}-[a-z0-9]{6}$/m, "contract_id: ic-ID")
    .replace(/^frozen_at: \d{4}-\d\d-\d\dT[\d:.]+Z$/m, "frozen_at: TIME");
}

function suggestionLines(stderr: string): string[] {
  return stderr.split("\n").filter((line) => line.startsWith(LINE_START));
}

beforeAll(() => {
  if (!existsSync(join(DIST, "extract-cli.js"))) {
    throw new Error("dist not built -- run `pnpm build` before tests");
  }
});

// Both expected texts were printed by the CLI built from the commit before
// suggested_protected_paths existed.
const EXTRACT_DRAFT = `contract_id: ic-ID
version: 1.0.0
original_ask: Add a CSV export button in src/report/. No new API endpoints.
  Verify file downloads.
in_scope:
  - Add a CSV export button in src/report/
out_of_scope:
  - No new API endpoints
constraints:
  - source: AGENTS.md
    rule: Never commit secrets
    priority: critical
    file_path: AGENTS.md
acceptance_criteria:
  - id: ac-1
    description: Verify file downloads
    testable: true
frozen_at: TIME
prompt_quality:
  score: 100
  issues: []
  coaching_shown: false
pivot_log: []
`;

const IMPORT_DRAFT = `contract_id: ic-ID
version: 1.0.0
original_ask: Import superpowers spec "2026-09-02-csv-export-design" into an
  Intent Guard Intent Contract.
in_scope:
  - Add a CSV export button in src/report/
out_of_scope:
  - PDF export
constraints:
  - source: AGENTS.md
    rule: Never commit secrets
    priority: critical
    file_path: AGENTS.md
acceptance_criteria:
  - id: ac-1
    description: Verify Add a CSV export button in src/report/
    testable: true
frozen_at: TIME
prompt_quality:
  score: 85
  issues:
    - missing_acceptance_criteria
  coaching_shown: false
pivot_log: []
budget:
  protected_paths:
    - src/legacy/**
`;

function importProject(): string {
  const dir = tmpProject();
  writeAt(dir, "AGENTS.md", "- Never commit secrets\n");
  writeAt(
    dir,
    "docs/superpowers/specs/2026-09-02-csv-export-design.md",
    "# CSV export design\n\n## Scope\n\n- Add a CSV export button in src/report/\n\n## Out of scope\n\n- PDF export\n",
  );
  writeAt(
    dir,
    "docs/superpowers/plans/2026-09-02-csv-export.md",
    '# CSV export plan\n\n```yaml\nbudget:\n  protected_paths:\n    - "src/legacy/**"\n```\n',
  );
  return dir;
}

describe("extract without --protect-agent-files", () => {
  it("suggests the nine globs in JSON and in one stderr line that names the flag", async () => {
    const dir = tmpProject();
    const res = await run("extract-cli.js", ["--project", dir, "--text", ASK, "--dry-run"]);
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).suggested_protected_paths).toEqual(NINE);
    expect(suggestionLines(res.stderr)).toEqual([
      `${LINE_START}${NINE.join(", ")} (agent instruction files; not written; pass --protect-agent-files to write them)`,
    ]);
  });

  it("drafts a contract byte-identical to the one drafted before the suggestion existed", async () => {
    const dir = tmpProject();
    writeAt(dir, "AGENTS.md", "- Never commit secrets\n");
    const res = await run("extract-cli.js", ["--project", dir, "--text", ASK]);
    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(pinned(out.contract_yaml)).toBe(EXTRACT_DRAFT);
    expect(readFileSync(out.written_path, "utf8")).toBe(out.contract_yaml);
  });

  it("writes --protected-path values exactly as given, repeats included", async () => {
    const dir = tmpProject();
    writeAt(dir, "AGENTS.md", "- Never commit secrets\n");
    const res = await run("extract-cli.js", [
      "--project", dir,
      "--text", ASK,
      "--protected-path", "src/legacy/**",
      "--protected-path", "src/legacy/**",
    ]);
    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(pinned(out.contract_yaml)).toBe(
      `${EXTRACT_DRAFT}budget:\n  protected_paths:\n    - src/legacy/**\n    - src/legacy/**\n`,
    );
    expect(out.suggested_protected_paths).toEqual(NINE);
  });
});

describe("what the draft already protects is not suggested again", { timeout: 60_000 }, () => {
  async function extract(...paths: string[]) {
    const dir = tmpProject();
    const flags = paths.flatMap((path) => ["--protected-path", path]);
    const res = await run("extract-cli.js", ["--project", dir, "--text", ASK, "--dry-run", ...flags]);
    expect(res.code).toBe(0);
    return { suggested: JSON.parse(res.stdout).suggested_protected_paths, lines: suggestionLines(res.stderr) };
  }

  const line = (globs: string[], accept: string) =>
    `${LINE_START}${globs.join(", ")} (agent instruction files; not written; ${accept})`;
  const FLAG = "pass --protect-agent-files to write them";

  it("leaves a glob given as --protected-path out of the field and the line", async () => {
    const rest = NINE.filter((glob) => glob !== "**/AGENTS.md");
    expect(await extract("**/AGENTS.md")).toEqual({ suggested: rest, lines: [line(rest, FLAG)] });
  });

  it("suggests nothing and prints no line when all nine were given by hand", async () => {
    expect(await extract(...NINE)).toEqual({ suggested: [], lines: [] });
  });

  it.each(["src/legacy/**", "./**/AGENTS.md"])(
    "still suggests all nine when the protected path is %s",
    async (path) => {
      expect(await extract(path)).toEqual({ suggested: NINE, lines: [line(NINE, FLAG)] });
    },
  );

  it("leaves out of the import-spec suggestion a glob the spec's budget lists", async () => {
    const dir = importProject();
    writeAt(
      dir,
      "docs/superpowers/plans/2026-09-02-csv-export.md",
      '# CSV export plan\n\n```yaml\nbudget:\n  protected_paths:\n    - "**/CLAUDE.md"\n```\n',
    );
    const res = await run("import-spec-cli.js", ["--project", dir, "--from", "superpowers", "--dry-run"]);
    expect(res.code).toBe(0);
    const rest = NINE.filter((glob) => glob !== "**/CLAUDE.md");
    expect(JSON.parse(res.stdout).suggested_protected_paths).toEqual(rest);
    expect(suggestionLines(res.stderr)).toEqual([
      line(rest, "add them to the draft's budget before freeze to accept"),
    ]);
  });
});

describe("extract --protect-agent-files", { timeout: 60_000 }, () => {
  async function draft(...flags: string[]) {
    const dir = tmpProject();
    const res = await run("extract-cli.js", ["--project", dir, "--text", ASK, ...flags]);
    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    const written = parse(readFileSync(out.written_path, "utf8"));
    return { dir, res, out, written };
  }

  it("writes all nine globs for a repository that has none of the files, and suggests nothing", async () => {
    const { res, out, written } = await draft("--protect-agent-files");
    expect(out.loaded_constraint_files).toEqual([]);
    expect(out.valid).toBe(true);
    expect(written.budget).toEqual({ protected_paths: NINE });
    expect(out.suggested_protected_paths).toEqual([]);
    expect(suggestionLines(res.stderr)).toEqual([]);
  });

  it("puts --protected-path values first, whichever flag came first", async () => {
    const paths = ["--protected-path", "src/legacy/**", "--protected-path", "config/**"];
    const expected = { protected_paths: ["src/legacy/**", "config/**", ...NINE] };
    expect((await draft("--protect-agent-files", ...paths)).written.budget).toEqual(expected);
    expect((await draft(...paths, "--protect-agent-files")).written.budget).toEqual(expected);
  });

  it("writes each glob once when the flag is given twice or a --protected-path repeats one", async () => {
    const twice = await draft("--protect-agent-files", "--protect-agent-files");
    expect(twice.written.budget.protected_paths).toEqual(NINE);
    const repeated = await draft("--protected-path", "**/CLAUDE.md", "--protect-agent-files");
    expect(repeated.written.budget.protected_paths).toEqual([
      "**/CLAUDE.md",
      ...NINE.filter((glob) => glob !== "**/CLAUDE.md"),
    ]);
  });

  it("survives freeze and stays valid against the schema with the list unchanged", async () => {
    const { dir, out } = await draft("--protect-agent-files");
    const frozen = await run("freeze-cli.js", ["--project", dir, "--approved-by", "tester"]);
    expect(frozen.code).toBe(0);
    const contract = parse(readFileSync(out.written_path, "utf8"));
    expect(validateIntentContract(contract)).toMatchObject({ valid: true });
    expect(contract.frozen_by).toBe("user");
    expect(contract.budget).toEqual({ protected_paths: NINE });
  });

  /** A frozen contract from `flags`, and a branch whose one commit adds `file`. */
  async function checkAdding(file: string, ...flags: string[]) {
    const dir = tmpProject();
    git(dir, ["init", "-b", "main"]);
    git(dir, ["config", "user.email", "tester@example.com"]);
    git(dir, ["config", "user.name", "tester"]);
    writeAt(dir, "README.md", "# Project\n");
    git(dir, ["add", "--", "README.md"]);
    git(dir, ["commit", "-m", "initial"]);
    git(dir, ["checkout", "-b", "feature"]);
    writeAt(dir, file, "# Notes\n");
    git(dir, ["add", "--", file]);
    git(dir, ["commit", "-m", "work"]);
    expect((await run("extract-cli.js", ["--project", dir, "--text", ASK, ...flags])).code).toBe(0);
    expect((await run("freeze-cli.js", ["--project", dir, "--approved-by", "tester"])).code).toBe(0);
    const res = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"]);
    return { code: res.code, violations: JSON.parse(res.stdout).budget?.violations ?? [] };
  }

  it("blocks a change that only adds a new nested AGENTS.md, through freeze and check", async () => {
    // Not under packages/api: that directory alone is drift on this ask's
    // "No new API endpoints".
    const file = "packages/widgets/AGENTS.md";
    const blocked = await checkAdding(file, "--protect-agent-files");
    expect(blocked.code).toBe(1);
    expect(blocked.violations).toMatchObject([
      { rule: "protected_paths", severity: "hard_block", matched: [file] },
    ]);
    // The same change under the contract drafted without the flag passes, so
    // the block above is the list's doing.
    expect(await checkAdding(file)).toEqual({ code: 0, violations: [] });
  });

  it("does not block a new Gemini.md, which is not the canonical spelling", async () => {
    expect(await checkAdding("Gemini.md", "--protect-agent-files")).toEqual({ code: 0, violations: [] });
  });
});

describe("import-spec and agent instruction files", () => {
  it("suggests the nine globs in JSON and in one stderr line, and names no flag it does not have", async () => {
    const dir = importProject();
    const res = await run("import-spec-cli.js", ["--project", dir, "--from", "superpowers", "--dry-run"]);
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).suggested_protected_paths).toEqual(NINE);
    expect(suggestionLines(res.stderr)).toEqual([
      `${LINE_START}${NINE.join(", ")} (agent instruction files; not written; add them to the draft's budget before freeze to accept)`,
    ]);
  });

  it("drafts a contract byte-identical to the one drafted before the suggestion existed", async () => {
    const res = await run("import-spec-cli.js", ["--project", importProject(), "--from", "superpowers"]);
    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(pinned(out.contract_yaml)).toBe(IMPORT_DRAFT);
    expect(readFileSync(out.written_path, "utf8")).toBe(out.contract_yaml);
  });

  it("refuses --protect-agent-files as an unknown option and writes nothing", async () => {
    const dir = importProject();
    const res = await run("import-spec-cli.js", [
      "--project", dir,
      "--from", "superpowers",
      "--protect-agent-files",
    ]);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("error: unknown option '--protect-agent-files'");
    expect(res.stdout).toBe("");
    expect(existsSync(join(dir, ".intent-guard"))).toBe(false);
  });
});
