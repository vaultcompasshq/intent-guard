import { describe, it, expect, beforeAll } from "vitest";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

// A legacy .conductor/config.yaml with integration keys the schema does not
// name, in the shape found on a real repository, used to exit 2 with only
// the first key and no fix. The exit code is unchanged; the message now
// names the file, every rejected key path, and what to do.

const DIST = join(import.meta.dirname, "..", "dist");
const FIXTURE = join(
  import.meta.dirname,
  "..",
  "..",
  "core",
  "tests",
  "fixtures",
  "legacy-conductor-config",
  "config.yaml",
);
const execFileAsync = promisify(execFile);

async function run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync("node", [join(DIST, "check-cli.js"), ...args], {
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

describe("check on a legacy config with keys the schema refuses", () => {
  it("still exits 2, and says which file, which keys, and the fix", async () => {
    const dir = mkdtempSync(join(tmpdir(), "intent-guard-legacy-config-"));
    mkdirSync(join(dir, ".conductor"));
    const file = join(dir, ".conductor", "config.yaml");
    writeFileSync(file, readFileSync(FIXTURE, "utf8"), "utf8");

    const res = await run(["--project", dir]);

    expect(res.code).toBe(2);
    expect(res.stdout).toBe("");
    expect(res.stderr).toContain(`Invalid ${file}: `);
    expect(res.stderr).toContain('"integrations.example_product"');
    expect(res.stderr).toContain('"integrations.vault_guard"');
    expect(res.stderr).toContain("Fix: if it belongs to another tool, move it out of .conductor/");
    expect(res.stderr).toContain("git mv .conductor .intent-guard");
  });
});
