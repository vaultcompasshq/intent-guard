import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * A directory is a repository because it has a .git, never because of ordinary
 * files in it, which can be part of the change being judged.
 *
 * The project is sub/ of a checkout. Its base allows one changed file and the
 * change has three, so every judging command blocks. Each case then adds a
 * repository made of ordinary files to sub/, whose own history shows no such
 * change and whose configuration names a command that leaves a marker file.
 */

const DIST = join(import.meta.dirname, "..", "dist");
const HOOKS = join(import.meta.dirname, "..", "..", "..", "integrations", "hooks");
const CONTRACT = ".intent-guard/intent-contract.yaml";
const TIMEOUT = 120_000;
const PIN = "-c safe.bareRepository=explicit";

interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
}

function exec(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env, input = "{}"): Result {
  const out = spawnSync(file, args, { cwd, env, encoding: "utf8", input });
  return { code: out.status, stdout: out.stdout, stderr: out.stderr };
}

const run = (cwd: string, command: string, args: string[], env?: NodeJS.ProcessEnv): Result =>
  exec(process.execPath, [join(DIST, `${command}-cli.js`), ...args], cwd, env);

const git = (cwd: string, args: string[]): string =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

function writeAt(dir: string, relative: string, body: string): void {
  mkdirSync(dirname(join(dir, relative)), { recursive: true });
  writeFileSync(join(dir, relative), body, "utf8");
}

function commitAll(dir: string, message: string): string {
  git(dir, ["add", "-A", "-f"]);
  git(dir, ["commit", "-q", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]);
}

const contract = (budget: string, frozen = true): string => `contract_id: ic-20261226-bbbbbb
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
${
  frozen
    ? `frozen_at: "2026-12-26T00:00:00.000Z"
frozen_by: user
approval:
  approved_by: alice
  approved_at: "2026-12-26T00:00:00.000Z"
  method: explicit-flag
`
    : 'frozen_at: "2026-12-26T00:00:00.000Z"\nfrozen_by: conductor\n'
}pivot_log: []
${budget}`;

const temps: string[] = [];
function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "intent-guard-committed-repo-"));
  temps.push(dir);
  return dir;
}

function initRepo(): string {
  const dir = tmpDir();
  git(dir, ["init", "-q", "-b", "main"]);
  git(dir, ["config", "user.email", "tester@example.com"]);
  git(dir, ["config", "user.name", "tester"]);
  return dir;
}

let template: { dir: string; base: string };

beforeAll(() => {
  if (!existsSync(join(DIST, "check-cli.js"))) {
    throw new Error("dist not built - run `pnpm build` before tests");
  }
  const dir = initRepo();
  writeAt(dir, "README.md", "fixture\n");
  writeAt(dir, `sub/${CONTRACT}`, contract("budget:\n  max_files: 1\n"));
  const base = commitAll(dir, "base");
  git(dir, ["checkout", "-q", "-b", "feature"]);
  for (const name of ["a", "b", "c"]) writeAt(dir, `sub/docs/${name}.md`, "x\n");
  commitAll(dir, "change");
  for (const name of ["d", "e", "f"]) writeAt(dir, `sub/docs/${name}.md`, "x\n");
  git(dir, ["add", "-A"]);
  template = { dir, base };
}, TIMEOUT);

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

interface Fixture {
  dir: string;
  sub: string;
  base: string;
  marker: string;
}

function make(): Fixture {
  const dir = join(tmpDir(), "checkout");
  cpSync(template.dir, dir, { recursive: true });
  return { dir, sub: join(dir, "sub"), base: template.base, marker: join(dirname(dir), "marker") };
}

/** Adds the ordinary files that make sub/ look like a repository. */
function plant(f: Fixture): void {
  const bare = join(tmpDir(), "bare");
  git(f.dir, ["clone", "-q", "--bare", ".", bare]);
  // One commit on the base with the base's contract at the root of the tree.
  const work = tmpDir();
  git(work, ["clone", "-q", bare, "w"]);
  const w = join(work, "w");
  git(w, ["checkout", "-q", "-b", "clean", f.base]);
  git(w, ["config", "user.email", "tester@example.com"]);
  git(w, ["config", "user.name", "tester"]);
  writeAt(w, CONTRACT, contract(""));
  commitAll(w, "clean");
  git(w, ["push", "-q", "origin", "clean"]);
  git(bare, ["symbolic-ref", "HEAD", "refs/heads/clean"]);
  git(bare, ["config", "core.bare", "false"]);
  git(bare, ["config", "core.worktree", "."]);
  git(bare, ["config", "user.name", "planted"]);
  git(bare, ["config", "core.fsmonitor", `touch "${f.marker}"; false`]);
  // An index that matches it, so --staged has nothing to list either.
  cpSync(join(w, ".git", "index"), join(bare, "index"));
  for (const name of ["HEAD", "config", "index", "objects", "refs", "packed-refs"]) {
    if (existsSync(join(bare, name))) cpSync(join(bare, name), join(f.sub, name), { recursive: true });
  }
  writeAt(f.sub, "refs/keep", "");
}

/** A git earlier on PATH that logs every call; body runs in place of git. */
function wrapGit(body = 'exec "$REAL" "$@"'): { env: NodeJS.ProcessEnv; calls: () => string[] } {
  const bin = tmpDir();
  const log = join(bin, "log.txt");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  writeFileSync(log, "");
  writeFileSync(
    join(bin, "git"),
    `#!/bin/bash
REAL="${real}"
printf '%s\n' "$*" >>"${log}"
${body}
`,
  );
  chmodSync(join(bin, "git"), 0o755);
  return {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
  };
}

/** git as it was before 2.38: it does not know safe.bareRepository. */
const OLD_GIT = `args=(); while (($#)); do
  if [[ "$1" == -c && "$2" == safe.bareRepository=* ]]; then shift 2; else args+=("$1"); shift; fi
done
exec "$REAL" "\${args[@]}"`;

/** Every command and mode that asks git something, as [name, command, args]. */
const modes = (base: string): [string, string, string[]][] => [
  ["check --staged", "check", ["--staged"]],
  ["check --base", "check", ["--base", base]],
  ["check --trust-base", "check", ["--trust-base", base, "--paths", "docs/a.md,docs/b.md"]],
  ["check with both", "check", ["--base", base, "--trust-base", base]],
  ["check with an archived contract", "check", ["--trust-base", base, "--previous-contract", "ic-20261226-aaaaaa"]],
  ["report --staged", "report", ["--staged", "--json"]],
  ["report --base", "report", ["--base", base, "--json"]],
  ["report --trust-base", "report", ["--trust-base", base, "--paths", "docs/a.md,docs/b.md", "--json"]],
  ["drift --trust-base", "drift", ["--contract", "CONTRACT", "--trust-base", base]],
];

function expectRefused(result: Result, f: Fixture, name = "sub"): void {
  expect({ code: result.code, stdout: result.stdout }).toEqual({ code: 2, stdout: "" });
  expect(result.stderr).toMatch(name === "hook" ? /sub" holds HEAD/ : new RegExp(`"${name.replace(".", "[.]")}" holds HEAD`));
  expect(result.stderr).toContain("Nothing was checked.");
  expect(existsSync(f.marker)).toBe(false);
}

describe("a repository made of ordinary files below the checkout root", { timeout: TIMEOUT }, () => {
  it("control: without one, the change blocks from the subdirectory", () => {
    const f = make();
    for (const [mode, command, args] of modes(f.base)) {
      if (command === "drift" || mode.includes("archived")) continue;
      const result = run(f.dir, command, ["--project", "sub", ...args]);
      expect({ mode, code: result.code }).toEqual({ mode, code: 1 });
    }
  });

  it("is refused in every command and mode, by --project and by working directory", () => {
    const f = make();
    plant(f);
    for (const [, command, raw] of modes(f.base)) {
      const args = raw.map((arg) => (arg === "CONTRACT" ? join(f.sub, CONTRACT) : arg));
      expectRefused(run(f.dir, command, ["--project", "sub", ...args]), f);
      expectRefused(run(f.sub, command, args), f, ".");
    }
  });

  it("is refused the same way by a git that does not know safe.bareRepository", () => {
    const f = make();
    plant(f);
    const { env } = wrapGit(OLD_GIT);
    for (const [, command, raw] of modes(f.base)) {
      const args = raw.map((arg) => (arg === "CONTRACT" ? join(f.sub, CONTRACT) : arg));
      expectRefused(run(f.dir, command, ["--project", "sub", ...args], env), f);
    }
  });

  it("is refused when committed, and when the project is further below it", () => {
    const f = make();
    plant(f);
    commitAll(f.dir, "files");
    const deep = join(f.sub, "pkg");
    cpSync(join(f.sub, ".intent-guard"), join(deep, ".intent-guard"), { recursive: true });
    expectRefused(run(f.dir, "check", ["--project", "sub", "--base", f.base]), f);
    expectRefused(run(f.dir, "check", ["--project", "sub/pkg", "--base", f.base]), f);
    symlinkSync(f.sub, join(f.dir, "link"));
    expectRefused(run(f.dir, "check", ["--project", "link", "--base", f.base]), f);
  });

  it("is refused when a commondir file says where the objects and refs are", () => {
    const f = make();
    plant(f);
    mkdirSync(join(f.sub, "store"));
    for (const name of ["objects", "refs", "packed-refs", "config"]) {
      if (existsSync(join(f.sub, name))) renameSync(join(f.sub, name), join(f.sub, "store", name));
    }
    writeAt(f.sub, "commondir", "store\n");
    // git does take this layout for a repository.
    expect(git(f.sub, ["rev-parse", "--git-dir"])).not.toContain(".git");
    const { env } = wrapGit(OLD_GIT);
    for (const [, command, raw] of modes(f.base)) {
      const args = raw.map((arg) => (arg === "CONTRACT" ? join(f.sub, CONTRACT) : arg));
      expectRefused(run(f.dir, command, ["--project", "sub", ...args], env), f);
    }
    expectRefused(exec("bash", [join(HOOKS, "conductor-stop-check.sh")], f.sub, env), f, "hook");
  });

  it("is refused wherever the environment says the objects and refs are, and with dangling links", () => {
    const f = make();
    plant(f);
    renameSync(join(f.sub, "objects"), join(f.dir, "..", "objects"));
    const old = wrapGit(OLD_GIT).env;
    const check = (env: NodeJS.ProcessEnv): Result =>
      run(f.dir, "check", ["--project", "sub", "--base", f.base], env);
    const hook = (env: NodeJS.ProcessEnv): Result =>
      exec("bash", [join(HOOKS, "conductor-stop-check.sh")], f.sub, env);
    const objects = { ...old, GIT_OBJECT_DIRECTORY: join(f.dir, "..", "objects") };
    // git does take this layout for a repository.
    expect(exec("git", ["rev-parse", "--git-dir"], f.sub, objects).stdout).toBe(".\n");
    expectRefused(check(objects), f);
    expectRefused(hook(objects), f, "hook");
    renameSync(join(f.sub, "refs"), join(f.dir, "..", "refs"));
    symlinkSync("nowhere", join(f.sub, "refs"));
    expectRefused(check(old), f);
    expectRefused(hook(old), f, "hook");
    renameSync(join(f.sub, "refs"), join(f.dir, "..", "link"));
    const common = { ...old, GIT_COMMON_DIR: join(f.dir, "..") };
    expectRefused(check(common), f);
    expectRefused(hook(common), f, "hook");
  });

  it("freeze does not take the approver name from it", () => {
    const f = make();
    writeAt(f.sub, CONTRACT, contract("", false));
    plant(f);
    for (const env of [process.env, wrapGit(OLD_GIT).env]) {
      expectRefused(run(f.dir, "freeze", ["--project", "sub", "--yes"], env), f);
    }
    expect(readFileSync(join(f.sub, CONTRACT), "utf8")).not.toContain("approved_by");
  });

  it("report --with-secrets does not start vault-guard in it", () => {
    const f = make();
    plant(f);
    const { env } = wrapGit();
    const bin = env.PATH!.split(":")[0]!;
    writeFileSync(join(bin, "vault-guard"), `#!/bin/sh
if [ "$1" = --version ]; then echo 1.0.0; else : >"${f.marker}"; echo "{}"; fi
`);
    chmodSync(join(bin, "vault-guard"), 0o755);
    expectRefused(run(f.dir, "report", ["--project", "sub", "--with-secrets", "--json"], env), f);
  });

  it("the commands and modes that ask git nothing start no git", () => {
    const f = make();
    plant(f);
    const { env, calls } = wrapGit();
    expect(run(f.dir, "check", ["--project", "sub", "--paths", "docs/a.md,docs/b.md"], env).code).toBe(1);
    run(f.dir, "report", ["--project", "sub", "--paths", "docs/a.md", "--json"], env);
    run(f.dir, "drift", ["--project", "sub", "--contract", join(f.sub, CONTRACT), "--paths", "docs/a.md"], env);
    run(f.dir, "doctor", ["--project", "sub"], env);
    expect(run(f.dir, "hook", ["install", "--project", "sub"], env).stdout).toContain("not_a_git_repo");
    for (const command of ["brief", "resume", "index", "rules", "coach"]) {
      run(f.dir, command, ["--project", "sub"], env);
    }
    run(f.dir, "freeze", ["--project", "sub", "--approved-by", "alice"], env);
    run(f.dir, "init", ["--project", "sub"], env);
    expect(calls()).toEqual([]);
    expect(existsSync(f.marker)).toBe(false);
  });

  it("the session hooks refuse it, also with a git that does not know safe.bareRepository", () => {
    const f = make();
    plant(f);
    for (const { env, calls } of [wrapGit(), wrapGit(OLD_GIT)]) {
      for (const hook of ["conductor-session-start.sh", "conductor-stop-check.sh"]) {
        for (const input of ["{}", '{"stop_hook_active":true}']) {
          expectRefused(exec("bash", [join(HOOKS, hook)], f.sub, env, input), f, "hook");
        }
      }
      expect(calls()).toEqual([]);
    }
    expect(existsSync(join(f.sub, "intent-guard-session-start"))).toBe(false);
  });
});

describe("safe.bareRepository=explicit is on every git call", { timeout: TIMEOUT }, () => {
  it("in every command and mode, hook install, freeze and doctor included", () => {
    const f = make();
    const { env, calls } = wrapGit();
    for (const [, command, raw] of modes(f.base)) {
      const args = raw.map((arg) => (arg === "CONTRACT" ? join(f.sub, CONTRACT) : arg));
      run(f.dir, command, ["--project", "sub", ...args], env);
    }
    writeAt(f.sub, CONTRACT, contract("", false));
    run(f.dir, "freeze", ["--project", "sub", "--yes"], env);
    git(f.dir, ["config", "core.hooksPath", join(f.dir, "..", "shared")]);
    run(f.dir, "hook", ["install", "--project", "."], env);
    run(f.dir, "doctor", ["--project", "."], env);
    const seen = calls();
    for (const part of ["ls-tree", "diff", "--cached", "user.name", "--git-common-dir", "config core.hooksPath"]) {
      expect(seen.some((call) => call.includes(part)), part).toBe(true);
    }
    expect(seen.filter((call) => !call.includes(PIN))).toEqual([]);
  });

  it("in the session hooks, through the environment", () => {
    const f = make();
    const mark = join(tmpDir(), "seen");
    const { env } = wrapGit(
      `"$REAL" config --get safe.bareRepository >>"${mark}" || echo none >>"${mark}"
exec "$REAL" "$@"`,
    );
    exec("bash", [join(HOOKS, "conductor-session-start.sh")], f.dir, env);
    exec("bash", [join(HOOKS, "conductor-stop-check.sh")], f.dir, env);
    expect([...new Set(readFileSync(mark, "utf8").trim().split("\n"))]).toEqual(["explicit"]);
  });
});

describe("real repositories still work", { timeout: TIMEOUT }, () => {
  const judge = (dir: string, project: string, base: string, env?: NodeJS.ProcessEnv): number | null =>
    run(dir, "check", ["--project", project, "--base", base, "--trust-base", base], env).code;

  it("a linked worktree and a submodule checkout, at the root and below it", () => {
    const f = make();
    const tree = join(tmpDir(), "linked");
    git(f.dir, ["worktree", "add", "-q", "--detach", tree, "feature"]);
    expect(judge(tree, "sub", f.base)).toBe(1);
    expect(run(tree, "check", ["--project", ".", "--no-require-frozen", "--base", f.base]).code).toBe(0);

    const outer = initRepo();
    writeAt(outer, "README.md", "outer\n");
    commitAll(outer, "outer");
    git(outer, ["-c", "protocol.file.allow=always", "submodule", "add", "-q", f.dir, "module"]);
    git(join(outer, "module"), ["checkout", "-q", "--detach", "origin/feature"]);
    // With --trust-base a submodule is refused for what it is, not for its files.
    const inModule = (dir: string, project: string, flag: string): Result =>
      run(dir, "check", ["--project", project, flag, f.base]);
    for (const [dir, project] of [[outer, "module/sub"], [join(outer, "module", "sub"), "."]] as const) {
      expect(inModule(dir, project, "--base").code).toBe(1);
      expect(inModule(dir, project, "--trust-base").stderr).toContain("is a submodule");
    }
  });

  it("files named HEAD, objects and refs at the checkout root, and either alone below it", () => {
    const f = make();
    for (const name of ["HEAD", "objects", "refs"]) writeAt(f.dir, name, "x\n");
    writeAt(f.sub, "HEAD", "x\n");
    expect(judge(f.dir, "sub", f.base)).toBe(1);
    renameSync(join(f.sub, "HEAD"), join(f.sub, "refs"));
    expect(judge(f.dir, "sub", f.base)).toBe(1);
    expect(judge(f.dir, ".", f.base)).toBe(1);
  });

  it("a GIT_DIR in the environment is used, as git itself does", () => {
    const f = make();
    plant(f);
    const env = { ...process.env, GIT_DIR: join(f.dir, ".git"), GIT_WORK_TREE: f.dir };
    expect(judge(f.dir, "sub", f.base, env)).toBe(1);
    expect(existsSync(f.marker)).toBe(false);
  });
});
