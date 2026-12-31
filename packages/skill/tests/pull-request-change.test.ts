import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

  it("is refused when its git directory is one git keeps for submodules", () => {
    // The entry in the outer index is gone, so git names no superproject.
    const inner = initRepo();
    writeAt(inner, CONTRACT, contract());
    commitAll(inner);
    const dir = initRepo();
    git(dir, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", inner, "app"]);
    git(dir, ["rm", "-q", "--cached", "app"]);
    setBase(join(dir, "app"));
    expect(git(join(dir, "app"), ["rev-parse", "--show-superproject-working-tree"])).toBe("");
    expectRefused(run(dir, "check", ["--project", "app", ...BOTH]), "is a submodule");
  });

  it("is refused when git cannot say where it is", () => {
    const dir = linked();
    git(dir, ["checkout", "-q", "HEAD~1"]);
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    for (const question of ["--show-toplevel", "--absolute-git-dir", "--show-superproject-working-tree"]) {
      const bin = tmpDir();
      writeFileSync(
        join(bin, "git"),
        `#!/bin/sh\ncase " $* " in *" ${question} "*) exit 128 ;; esac\nexec "${real}" "$@"\n`,
        { mode: 0o755 },
      );
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
      expectRefused(run(dir, "check", ["--project", "app", ...BOTH], env), "could not say which repository");
    }
  });

  it("is accepted as a clone of its own inside another checkout", () => {
    const outer = initRepo();
    writeAt(outer, "README.md", "x\n");
    commitAll(outer);
    const dir = linked();
    git(dir, ["checkout", "-q", "HEAD~1"]);
    git(outer, ["clone", "-q", dir, "nested"]);
    const nested = join(outer, "nested");
    git(nested, ["update-ref", BASE, git(dir, ["rev-parse", BASE])]);
    expect(run(nested, "check", ["--project", "app", ...BOTH]).code).toBe(1);
  });

  it("is named on stderr when it is below the top and PWD does not say how it was reached", () => {
    const dir = linked();
    git(dir, ["checkout", "-q", "HEAD~1"]);
    const app = join(dir, "app");
    const note = `intent-guard: judging the project directory ${JSON.stringify(app)}`;
    const { PWD: _pwd, ...noPwd } = process.env;
    const quiet = run(app, "check", [...BOTH, "--json"], { ...process.env, PWD: app });
    expect(quiet.stderr).not.toContain("judging the project directory");
    for (const env of [noPwd, { ...process.env, PWD: tmpdir() }]) {
      const told = run(app, "check", [...BOTH, "--json"], env);
      expect(told.stderr.split("\n").filter((line) => line.startsWith(note))).toHaveLength(1);
      expect({ code: told.code, stdout: told.stdout }).toEqual({ code: quiet.code, stdout: quiet.stdout });
      expect(run(dir, "check", ["--no-require-frozen", ...BOTH], env).stderr).not.toContain("judging the project");
    }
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

describe("the control files read from the trust base", { timeout: TIMEOUT }, () => {
  it("are the ones the Action compares with the base branch", () => {
    // What the commands ask git for, at a base that has none of them, so that
    // every place a file could be is tried.
    const dir = initRepo();
    writeAt(dir, "a.txt", "a\n");
    const base = commitAll(dir);
    writeAt(dir, CONTRACT, contract());
    commitAll(dir);
    const bin = tmpDir();
    const log = join(bin, "log");
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    writeFileSync(
      join(bin, "git"),
      `#!/bin/sh\nfor arg in "$@"; do printf '%s\\0' "$arg"; done >> "${log}"\necho >> "${log}"\nexec "${real}" "$@"\n`,
      { mode: 0o755 },
    );
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const previous = ["--previous-contract", "ic-1"];
    for (const command of ["check", "report"]) run(dir, command, ["--base", base, "--trust-base", base, ...previous], env);
    run(dir, "drift", ["--trust-base", base], env);

    const read = new Set<string>();
    for (const call of readFileSync(log, "utf8").split("\n")) {
      const args = call.split("\0").slice(0, -1);
      // Listed by path, or named as <commit>:<path>.
      const at = args.indexOf(base);
      if (args.includes("ls-tree") && at !== -1) for (const path of args.slice(at + 1)) if (path !== "--") read.add(path);
      for (const arg of args) if (arg.startsWith(`${base}:`)) read.add(arg.slice(base.length + 1));
    }
    const compared = [...readFileSync(join(ROOT, "action.yml"), "utf8").matchAll(/':\(literal\)([^']+)'/g)].map((m) => m[1]);
    const covers = (listed: string, path: string): boolean => path === listed || path.startsWith(`${listed}/`);
    const paths = [...read].map((path) => path.replace(/^\.\//, ""));
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((path) => !compared.some((listed) => covers(listed, path)))).toEqual([]);
    expect(compared.filter((listed) => !paths.some((path) => covers(listed, path)))).toEqual([]);
  });
});

describe("a name the gate cannot judge blocks every stop", { timeout: TIMEOUT }, () => {
  const REPLACEMENT = String.fromCodePoint(0xfffd);

  /** A session in progress, with the real gate on PATH. */
  function session(): { dir: string; stop: (env?: NodeJS.ProcessEnv) => Result; bin: string } {
    const dir = initRepo();
    writeAt(dir, CONTRACT, contract(PROTECTED));
    commitAll(dir);
    const bin = tmpDir();
    const gate = join(DIST, "check-cli.js");
    writeFileSync(
      join(bin, "intent-guard-check"),
      `#!/bin/sh\nexec "${process.execPath}" "${gate}" "$@"\n`,
      { mode: 0o755 },
    );
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    exec("bash", [join(HOOKS, "conductor-session-start.sh")], dir, env, '{"source":"startup"}');
    const stop = (extra: NodeJS.ProcessEnv = {}): Result =>
      exec("bash", [join(HOOKS, "conductor-stop-check.sh")], dir, { ...env, ...extra }, '{"stop_hook_active":true}');
    return { dir, stop, bin };
  }

  function stageBytes(dir: string, name: Buffer): void {
    const blob = git(dir, ["hash-object", "-w", "--stdin"], "x\n");
    const input = Buffer.concat([Buffer.from(`100644 ${blob}\t`), name, Buffer.from([0])]);
    execFileSync("git", ["update-index", "-z", "--index-info"], { cwd: dir, input });
  }

  function expectBlocked(result: Result, says: RegExp): void {
    expect({ code: result.code, stdout: result.stdout }).toEqual({ code: 2, stdout: "" });
    expect(result.stderr).toMatch(says);
    expect(result.stderr).toMatch(/[Rr]ename/);
    expect(result.stderr).not.toContain("git add");
  }

  it("a staged and a committed name that is not valid UTF-8, with the other paths still judged", () => {
    const { dir, stop } = session();
    stageBytes(dir, Buffer.from([0x61, 0xf1, 0x62]));
    expectBlocked(stop(), /not valid UTF-8/);
    git(dir, ["commit", "-q", "-m", "name"]);
    const committed = stop();
    expectBlocked(committed, /not valid UTF-8/);
    expect(committed.stderr).not.toContain("secrets/k");
    writeAt(dir, "secrets/k", "x\n");
    git(dir, ["add", "secrets/k"]);
    const judged = stop();
    expectBlocked(judged, /not valid UTF-8/);
    expect(judged.stderr).toMatch(/BLOCKED[^]*secrets\/k/);
  });

  it("a name that holds U+FFFD itself, untracked, staged and committed", () => {
    const { dir, stop } = session();
    writeAt(dir, `docs/a${REPLACEMENT}`, "x\n");
    expectBlocked(stop(), /U\+FFFD/);
    git(dir, ["add", "-A"]);
    expectBlocked(stop(), /U\+FFFD/);
    commitAll(dir);
    expectBlocked(stop(), /U\+FFFD/);
  });

  it("a non-ASCII name when there is no iconv to check it", () => {
    const { dir, stop } = session();
    const name = `docs/caf${String.fromCodePoint(0xe9)}`;
    writeAt(dir, name, "x\n");
    expect(stop().code).toBe(0);
    // As on a machine without iconv, for the hook only.
    const hidden = join(tmpDir(), "no-iconv.sh");
    writeFileSync(
      hidden,
      'command() { if [[ "$*" == "-v iconv" ]]; then return 1; fi; builtin command "$@"; }\niconv() { return 127; }\n',
    );
    expectBlocked(stop({ BASH_ENV: hidden }), /iconv/);
    git(dir, ["add", "-A"]);
    expectBlocked(stop({ BASH_ENV: hidden }), /iconv/);
  });

  it("before the first commit too", () => {
    const dir = initRepo();
    writeAt(dir, CONTRACT, contract());
    git(dir, ["add", "-A"]);
    exec("bash", [join(HOOKS, "conductor-session-start.sh")], dir, process.env, '{"source":"startup"}');
    stageBytes(dir, Buffer.from([0x61, 0xf1, 0x62]));
    const { bin } = session();
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const again = exec("bash", [join(HOOKS, "conductor-stop-check.sh")], dir, env, '{"stop_hook_active":true}');
    expectBlocked(again, /not valid UTF-8/);
  });
});

describe("--staged before the first commit", { timeout: TIMEOUT }, () => {
  it("lists every staged path, whatever a tag named HEAD holds", () => {
    const dir = initRepo();
    writeAt(dir, CONTRACT, contract(PROTECTED));
    writeAt(dir, "secrets/k", "x\n");
    git(dir, ["add", "-A"]);
    expect(run(dir, "check", ["--staged"]).code).toBe(1);
    git(dir, ["update-ref", "refs/tags/HEAD", git(dir, ["commit-tree", git(dir, ["write-tree"]), "-m", "x"])]);
    for (const command of ["check", "report"]) {
      const result = run(dir, command, ["--staged"]);
      expect({ command, code: result.code }).toEqual({ command, code: 1 });
      expect(result.stdout + result.stderr).toContain("secrets/k");
    }
    git(dir, ["update-ref", "-d", "refs/tags/HEAD"]); // git will not commit beside it
    // After it, on a branch and detached, only what is staged.
    commitAll(dir);
    expect(run(dir, "check", ["--staged"]).code).toBe(0);
    git(dir, ["checkout", "-q", "--detach"]);
    expect(run(dir, "check", ["--staged"]).code).toBe(0);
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
