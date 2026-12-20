import { describe, it, expect, beforeAll } from "vitest";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

// Issue 96: drift.hard_block_on_critical_constraints is deprecated in 1.13.1.
// Setting it prints one line on stderr and changes nothing else: not the exit
// code, not the JSON, not its shape.

const DIST = join(import.meta.dirname, "..", "dist");
const execFileAsync = promisify(execFile);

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
    return {
      code: typeof e.code === "number" ? e.code : 1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
    };
  }
}

beforeAll(() => {
  if (!existsSync(join(DIST, "check-cli.js"))) {
    throw new Error("dist not built -- run `pnpm build` before tests");
  }
});

async function frozenProject(): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "intent-guard-deprecation-cli-"));
  await run("extract-cli.js", [
    "--project", dir,
    "--text", "Add a CSV export button to the report table. No new API endpoints. Verify file downloads.",
  ]);
  await run("freeze-cli.js", ["--project", dir, "--approved-by", "tester"]);
  return dir;
}

function writeConfig(dir: string, body: string): void {
  mkdirSync(join(dir, ".intent-guard"), { recursive: true });
  writeFileSync(join(dir, ".intent-guard", "config.yaml"), body, "utf8");
}

const CHECK_ARGS = [
  "--paths", "src/app/api/export/route.ts",
  "--signals", "added new api endpoint for export",
  "--json",
];

describe("check with the deprecated hard_block_on_critical_constraints set", () => {
  it("prints one notice on stderr and leaves the exit code and JSON unchanged", async () => {
    const dir = await frozenProject();
    writeConfig(dir, "drift:\n  mode: handoff\n");
    const baseline = await run("check-cli.js", ["--project", dir, ...CHECK_ARGS]);
    expect(baseline.code).toBe(1);
    expect(baseline.stderr).not.toContain("hard_block_on_critical_constraints");
    const baselineJson = JSON.parse(baseline.stdout);

    for (const value of ["true", "false"]) {
      writeConfig(dir, `drift:\n  mode: handoff\n  hard_block_on_critical_constraints: ${value}\n`);
      const res = await run("check-cli.js", ["--project", dir, ...CHECK_ARGS]);
      expect(res.code, value).toBe(baseline.code);
      expect(JSON.parse(res.stdout), value).toEqual(baselineJson);
      const lines = res.stderr
        .split("\n")
        .filter((line) => line.includes("hard_block_on_critical_constraints"));
      expect(lines, value).toHaveLength(1);
      expect(lines[0], value).toContain("is deprecated and has no effect");
      expect(lines[0], value).toContain(join(dir, ".intent-guard", "config.yaml"));
    }
  });

  it("init writes a config that draws no notice", async () => {
    const dir = mkdtempSync(join(tmpdir(), "intent-guard-deprecation-cli-"));
    expect((await run("init-cli.js", ["--project", dir])).code).toBe(0);
    const res = await run("check-cli.js", ["--project", dir, "--no-require-frozen", "--paths", "src/a.ts", "--json"]);
    expect(res.code).toBe(0);
    expect(res.stderr).not.toContain("hard_block_on_critical_constraints");
  });
});
