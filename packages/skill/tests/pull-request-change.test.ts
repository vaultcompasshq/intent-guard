import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * Which project a pull-request run judges, which paths it lists, and what it
 * does with a control file at the base that is not a file. Every case goes
 * through the built command line or the shipped hook scripts.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const DIST = join(import.meta.dirname, "..", "dist");
const HOOKS = join(ROOT, "integrations", "hooks");
const CONTRACT = ".intent-guard/intent-contract.yaml";
const BASE = "refs/remotes/origin/main";
const BOTH = ["--base", BASE, "--trust-base", BASE];
const TIMEOUT = 120_000;

interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
}

function exec(file: string, args: string[], cwd: string, env = process.env, input = "{}"): Result {
  const out = spawnSync(file, args, { cwd, env, encoding: "utf8", input });
  return { code: out.status, stdout: out.stdout, stderr: out.stderr };
}

const run = (cwd: string, command: string, args: string[], env?: NodeJS.ProcessEnv): Result =>
  exec(process.execPath, [join(DIST, `${command}-cli.js`), ...args], cwd, env);

const git = (cwd: string, args: string[], input?: string): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe", input }).trim();

const temps: string[] = [];
function tmpDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "intent-guard-pr-change-")));
  temps.push(dir);
  return dir;
}

function writeAt(dir: string, relative: string, body: string): void {
  mkdirSync(dirname(join(dir, relative)), { recursive: true });
  writeFileSync(join(dir, relative), body, "utf8");
}

function initRepo(): string {
  const dir = join(tmpDir(), "repo");
  git(tmpdir(), ["init", "-q", "-b", "main", dir]);
  git(dir, ["config", "user.email", "tester@example.com"]);
  git(dir, ["config", "user.name", "tester"]);
  return dir;
}

function commitAll(dir: string, message = "commit"): string {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]);
}

const setBase = (dir: string): string => git(dir, ["update-ref", BASE, "HEAD"]);

const contract = (budget = ""): string => `contract_id: ic-20261226-cccccc
version: 1.0.0
original_ask: Update the docs.
in_scope:
  - Update the docs
out_of_scope: []
constraints: []
acceptance_criteria:
  - id: ac-1
    description: The docs are updated
    testable: true
frozen_at: "2026-12-26T00:00:00.000Z"
frozen_by: user
approval:
  approved_by: alice
  approved_at: "2026-12-26T00:00:00.000Z"
  method: explicit-flag
pivot_log: []
${budget}`;

const PROTECTED = 'budget:\n  protected_paths:\n    - "**/secrets/**"\n    - "secrets/**"\n';

function expectRefused(result: Result, says: string): void {
  expect({ code: result.code, stdout: result.stdout }).toEqual({ code: 2, stdout: "" });
  expect(result.stderr).toContain(says);
  expect(result.stderr.trim().split("\n")).toHaveLength(1);
}

beforeAll(() => {
  if (!existsSync(join(DIST, "check-cli.js"))) {
    throw new Error("dist not built - run `pnpm build` before tests");
  }
});

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

describe("the project directory of a pull-request run", { timeout: TIMEOUT }, () => {
  /** app/ is strict, sample/ is not, and the head makes app a link to sample. */
  function linked(): string {
    const dir = initRepo();
    writeAt(dir, `app/${CONTRACT}`, contract(PROTECTED));
    writeAt(dir, "app/secrets/k", "a\n");
    writeAt(dir, `sample/${CONTRACT}`, contract());
    commitAll(dir);
    setBase(dir);
    git(dir, ["checkout", "-q", "-b", "pr"]);
    writeAt(dir, "app/secrets/k", "b\n");
    commitAll(dir);
    expect(run(dir, "check", ["--project", "app", ...BOTH]).code).toBe(1);
    git(dir, ["mv", "app", "moved"]);
    symlinkSync("sample", join(dir, "app"));
    commitAll(dir);
    return dir;
  }

  it("is refused when a link inside the checkout leads to it", () => {
    const dir = linked();
    const says = "is a symlink inside a git working tree";
    for (const project of ["app", "./app/", join(dir, "app"), "sample/../app"]) {
      expectRefused(run(dir, "check", ["--project", project, ...BOTH]), says);
    }
    expectRefused(run(dir, "report", ["--project", "app", "--trust-base", BASE]), says);
    expectRefused(
      run(dir, "drift", ["--project", "app", "--contract", join(dir, "app", CONTRACT), "--trust-base", BASE]),
      says,
    );
    // Started in the linked directory: only PWD still says so.
    const app = join(dir, "app");
    expectRefused(run(app, "check", BOTH, { ...process.env, PWD: app }), says);
    // Without --trust-base nothing about the project path changes.
    expect(run(dir, "check", ["--project", "app", "--base", BASE]).stderr).not.toContain(says);
  });

  it("is refused through a link outside that leads to a link inside, and in a loop of links", () => {
    const dir = linked();
    const out = tmpDir();
    symlinkSync(join(dir, "app"), join(out, "hop"));
    expectRefused(run(dir, "check", ["--project", join(out, "hop"), ...BOTH]), "is a symlink inside");
    symlinkSync("b", join(out, "a"));
    symlinkSync("a", join(out, "b"));
    expectRefused(run(dir, "check", ["--project", join(out, "a"), ...BOTH]), "too many symlinks");
  });

  it("is accepted through links outside any repository, and with no PWD or another PWD", () => {
    const dir = linked();
    git(dir, ["checkout", "-q", "HEAD~1"]);
    const out = tmpDir();
    symlinkSync(dirname(dir), join(out, "there"));
    const viaLink = join(out, "there", "repo", "app");
    const code = (cwd: string, args: string[], env?: NodeJS.ProcessEnv): number | null =>
      run(cwd, "check", [...args, ...BOTH], env).code;
    expect(code(dir, ["--project", viaLink])).toBe(1);
    expect(code(join(dir, "app"), [], { ...process.env, PWD: viaLink })).toBe(1);
    const { PWD: _pwd, ...noPwd } = process.env;
    expect(code(join(dir, "app"), [], noPwd)).toBe(1);
    expect(code(join(dir, "app"), [], { ...process.env, PWD: out })).toBe(1);
  });

  it("is refused when it is a submodule, at its root and below it", () => {
    const inner = initRepo();
    writeAt(inner, CONTRACT, contract());
    writeAt(inner, `pkg/${CONTRACT}`, contract());
    commitAll(inner);
    const dir = initRepo();
    writeAt(dir, "README.md", "x\n");
    commitAll(dir);
    git(dir, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", inner, "app"]);
    commitAll(dir);
    const app = join(dir, "app");
    setBase(app);
    git(app, ["config", "user.email", "tester@example.com"]);
    git(app, ["config", "user.name", "tester"]);
    writeAt(app, "pkg/a", "a\n");
    commitAll(app);
    for (const project of ["app", "app/pkg"]) {
      expectRefused(run(dir, "check", ["--project", project, ...BOTH]), "is a submodule");
    }
    expect(run(dir, "check", ["--project", "app", "--base", BASE]).code).toBe(0);
    // The question is not answered through ordinary files between the two.
    git(dir, ["mv", "app", "app2"]);
    mkdirSync(join(dir, "app"));
    git(dir, ["mv", "app2", "app/deep"]);
    for (const name of ["HEAD", "config"]) writeAt(dir, `app/${name}`, "ref: refs/heads/main\n");
    for (const name of ["objects/x", "refs/x"]) writeAt(dir, `app/${name}`, "");
    expectRefused(run(dir, "check", ["--project", "app/deep", ...BOTH]), '"app" holds HEAD');
  });

  it("is accepted in a linked worktree inside a bare repository", () => {
    const dir = initRepo();
    writeAt(dir, CONTRACT, contract(PROTECTED));
    commitAll(dir);
    const bare = join(tmpDir(), "bare");
    git(dir, ["clone", "-q", "--bare", ".", bare]);
    git(bare, ["worktree", "add", "-q", "-b", "pr", "tree", "main"]);
    const tree = join(bare, "tree");
    git(tree, ["config", "user.email", "tester@example.com"]);
    git(tree, ["config", "user.name", "tester"]);
    setBase(tree);
    writeAt(tree, "secrets/k", "a\n");
    commitAll(tree);
    expect(run(tree, "check", BOTH).code).toBe(1);
  });
});

describe("the list of changed paths", { timeout: TIMEOUT }, () => {
  /** Two merge bases, each hiding from a three-dot diff what the other shows. */
  function criss(): { dir: string; base: string } {
    const dir = initRepo();
    const at = (seconds: number, args: string[]): void => {
      const date = `${1_800_000_000 + seconds} +0000`;
      execFileSync("git", args, {
        cwd: dir,
        env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        stdio: "pipe",
      });
    };
    writeAt(dir, CONTRACT, contract(PROTECTED));
    writeAt(dir, "secrets/k", "old\n");
    commitAll(dir);
    git(dir, ["checkout", "-q", "-b", "pr"]);
    writeAt(dir, "feature", "f\n");
    git(dir, ["add", "-A"]);
    at(300, ["commit", "-q", "-m", "feature"]);
    git(dir, ["checkout", "-q", "main"]);
    writeAt(dir, "secrets/k", "new\n");
    git(dir, ["add", "-A"]);
    at(200, ["commit", "-q", "-m", "main"]);
    const fixed = git(dir, ["rev-parse", "HEAD"]);
    at(400, ["merge", "-q", "--no-ff", "-m", "merge", "pr"]);
    setBase(dir);
    const base = git(dir, ["rev-parse", "HEAD"]);
    git(dir, ["checkout", "-q", "pr"]);
    git(dir, ["merge", "-q", "--no-commit", "--no-ff", fixed]);
    writeAt(dir, "secrets/k", "old\n");
    git(dir, ["add", "-A"]);
    at(500, ["commit", "-q", "-m", "merge main"]);
    expect(git(dir, ["merge-base", "--all", BASE, "HEAD"]).split("\n")).toHaveLength(2);
    return { dir, base };
  }

  it("is the union over every merge base", () => {
    const { dir } = criss();
    for (const args of [BOTH, ["--base", BASE]]) {
      const report = run(dir, "report", [...args, "--json"]);
      expect(JSON.parse(report.stdout).changed_paths).toContain("secrets/k");
      expect(run(dir, "check", args).code).toBe(1);
    }
  });

  it("is the union in the Stop hook's own listing too", () => {
    const { dir, base } = criss();
    // Changed in the work tree as well. The gate's --base lists it, so the
    // hook does not hand it over a second time.
    writeAt(dir, "secrets/k", "third\n");
    const script = `source "$1/conductor-lib.sh"; intent_guard_baseline_ref() { printf %s "$BASELINE"; }
intent_guard_gate_args "$2" "$2/../args" "$2/../issues" && tr "\\0" "\\n" <"$2/../args"`;
    const out = exec("bash", ["-c", script, "bash", HOOKS, dir], dir, { ...process.env, BASELINE: base });
    expect(out.stdout.trim().split("\n")).toEqual(["--base", base, "--staged"]);
  });

  it("is could-not-run with no merge base at all", () => {
    const { dir } = criss();
    git(dir, ["checkout", "-q", "--orphan", "alone"]);
    commitAll(dir);
    expectRefused(run(dir, "check", ["--base", BASE]), "no merge base");
  });

  it("is refused when a name in it is not valid UTF-8", () => {
    const dir = initRepo();
    writeAt(dir, CONTRACT, contract("budget:\n  max_files: 2\n"));
    commitAll(dir);
    setBase(dir);
    const blob = git(dir, ["hash-object", "-w", "--stdin"], "x\n");
    const entries = [0xf1, 0xf2, 0xf3, 0xf4].map((byte) =>
      Buffer.concat([Buffer.from(`100644 ${blob}\tsrc/a`), Buffer.from([byte]), Buffer.from(".ts\0")]),
    );
    execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: dir, input: Buffer.concat(entries) });
    const says = 'is not valid UTF-8: "src/a\\xf1.ts"';
    expectRefused(run(dir, "check", ["--staged"]), says);
    git(dir, ["commit", "-q", "-m", "names"]);
    expectRefused(run(dir, "check", BOTH), says);
    expectRefused(run(dir, "report", ["--base", BASE]), says);
    // On the command line such a name has already been read as U+FFFD.
    const replaced = `src/a${String.fromCodePoint(0xfffd)}.ts`;
    expectRefused(run(dir, "check", ["--paths", replaced]), "is not valid UTF-8");
  });

  it("names such a path as one the Stop hook cannot pass", () => {
    const script = `source "$1/conductor-lib.sh"; printf "ok-\\303\\251\\0bad-\\361.ts\\0" | intent_guard_classify_paths "$2/issues" "$2/ok"; export LC_ALL=C; tr "\\0" "\\n" <"$2/issues" | LC_ALL=C sed -n 2p; tr "\\0" "\\n" <"$2/ok"`;
    const out = exec("bash", ["-c", script, "bash", HOOKS, tmpDir()], ROOT);
    const accented = `./ok-${String.fromCodePoint(0xe9)}`;
    expect(out.stdout.trim().split("\n")).toEqual([expect.stringContaining("not valid UTF-8"), accented]);
  });

  it("is refused in a shallow repository with --trust-base, and a warning without", () => {
    const { dir } = criss();
    const parent = tmpDir();
    git(parent, ["clone", "-q", "--depth", "3", "-b", "pr", `file://${dir}`, "w"]);
    const shallow = join(parent, "w");
    git(shallow, ["fetch", "-q", "--depth", "3", "origin", `+refs/heads/main:${BASE}`]);
    const result = run(shallow, "check", BOTH);
    expectRefused(result, "fetch-depth: 0");
    expect(result.stderr).toContain("shallow");
    const alone = run(shallow, "report", ["--base", BASE, "--json"]);
    expect(alone.stderr).toMatch(/shallow.*may be incomplete/);
    expect(() => JSON.parse(alone.stdout)).not.toThrow();
    // The rules alone need no history.
    expect(run(shallow, "check", ["--trust-base", BASE, "--paths", "docs/a"]).code).toBe(0);
  });
});

describe("a control file at the base that is not a regular file", { timeout: TIMEOUT }, () => {
  it("config.yaml is refused the way it is without --trust-base", () => {
    for (const shape of ["directory", "symlink"]) {
      const dir = initRepo();
      writeAt(dir, CONTRACT, contract());
      if (shape === "directory") writeAt(dir, ".intent-guard/config.yaml/x", "x\n");
      else symlinkSync("other.yaml", join(dir, ".intent-guard", "config.yaml"));
      commitAll(dir);
      setBase(dir);
      writeAt(dir, "a", "a\n");
      commitAll(dir);
      const kind = shape === "symlink" ? "it is a symlink" : "it is not a regular file";
      expectRefused(run(dir, "check", BOTH), kind);
      expectRefused(run(dir, "check", ["--base", BASE]), kind);
      expect(run(dir, "check", BOTH).stderr).toContain(`Invalid ${BASE}:.intent-guard/config.yaml: `);
    }
  });

  it("an archived contract that cannot be used is one line and exit 2", () => {
    const dir = initRepo();
    writeAt(dir, CONTRACT, contract());
    writeAt(dir, ".intent-guard/contracts/directory.yaml/x", "x\n");
    symlinkSync("../intent-contract.yaml", join(dir, ".intent-guard/contracts/link.yaml"));
    writeAt(dir, ".intent-guard/contracts/bad.yaml", "a: [\n");
    writeAt(dir, ".intent-guard/contracts/schema.yaml", "a: 1\n");
    commitAll(dir);
    setBase(dir);
    writeAt(dir, "a", "a\n");
    commitAll(dir);
    for (const id of ["directory", "link", "bad", "schema"]) {
      for (const command of ["check", "report"]) {
        expectRefused(
          run(dir, command, [...BOTH, "--previous-contract", id]),
          `.intent-guard/contracts/${id}.yaml`,
        );
      }
    }
    expect(run(dir, "check", [...BOTH, "--previous-contract", "none"]).code).toBe(0);
  });
});

describe("the session hooks before the first commit", { timeout: TIMEOUT }, () => {
  it("do not take a tag named HEAD for the commit", () => {
    const dir = initRepo();
    writeAt(dir, CONTRACT, contract(PROTECTED));
    git(dir, ["add", "-A"]);
    const empty = git(dir, ["hash-object", "-t", "tree", "-w", "/dev/null"]);
    const tag = git(dir, ["commit-tree", empty, "-m", "x"]);
    git(dir, ["update-ref", "refs/tags/HEAD", tag]);
    exec("bash", [join(HOOKS, "conductor-session-start.sh")], dir, process.env, '{"source":"startup"}');
    const record = execFileSync("head", ["-1", join(dir, ".git", "intent-guard-session-start")], { encoding: "utf8" });
    expect(record.trim()).toBe(empty);
    const script =
      'source "$1/conductor-lib.sh"; intent_guard_baseline_ref "$2"; echo; ' +
      'intent_guard_baseline_valid "$2" "$3" || echo refused; intent_guard_fallback_ref "$2"';
    const out = exec("bash", ["-c", script, "bash", HOOKS, dir, tag], dir);
    expect(out.stdout.trim().split("\n")).toEqual([empty, "refused", empty]);
  });
});
