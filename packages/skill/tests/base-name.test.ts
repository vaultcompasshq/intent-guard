import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * One rule for naming the base, for --base and --trust-base alike.
 *
 * Every row says which COMMIT the run used, not only how it exited. The
 * fixture is one line of history and one side commit:
 *
 *   main (also refs/remotes/origin/main) -- first -- head (feature)
 *     \-- side
 *
 * - Under --trust-base the commit shows in the budget the run enforced: each
 *   commit's contract allows a different number of files, side's has no limit.
 * - Under --base it shows in the list of changed paths the report carries.
 *
 * "other" is the commit a planted ref points at: side under --trust-base,
 * first under --base. Judged from it, the same change passes, which the
 * control rows at the top show.
 */

const DIST = join(import.meta.dirname, "..", "dist");
const HOOKS = join(import.meta.dirname, "..", "..", "..", "integrations", "hooks");
const CONTRACT = ".intent-guard/intent-contract.yaml";
const TIMEOUT = 120_000;
const PINS = "-c core.useReplaceRefs=false -c core.commitGraph=false -c safe.bareRepository=explicit ";

/** Whether the temporary directory is on a disk that ignores case. */
const IGNORES_CASE = existsSync(tmpdir().toUpperCase()) && existsSync(tmpdir().toLowerCase());

type Flag = "--base" | "--trust-base";
const FLAGS: Flag[] = ["--base", "--trust-base"];

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function exec(
  file: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {},
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = execFile(
      file,
      args,
      { cwd: options.cwd, env: options.env ?? process.env, encoding: "utf8", timeout: 110_000 },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : -1;
        resolve({ code, stdout, stderr });
      },
    );
    child.stdin?.end(options.input ?? "");
  });
}

const run = (cli: string, args: string[], env?: NodeJS.ProcessEnv): Promise<RunResult> =>
  exec(process.execPath, [join(DIST, cli), ...args], { env });

function git(cwd: string, args: string[], input?: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe", input }).trim();
}

function writeAt(dir: string, relative: string, body: string): void {
  const file = join(dir, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body, "utf8");
}

function commitAll(dir: string, message: string): string {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]);
}

const contract = (budget: string): string => `contract_id: ic-20261226-aaaaaa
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

interface Fixture {
  dir: string;
  main: string;
  side: string;
  first: string;
  head: string;
  /** The commit a planted ref points at, for the flag under test. */
  other: string;
}

const temps: string[] = [];
let template: Fixture;

function tmpDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "intent-guard-base-name-"));
  temps.push(dir);
  return dir;
}

function initRepo(format = "sha1"): string {
  const dir = tmpDir();
  git(dir, ["init", "-q", "-b", "main", `--object-format=${format}`]);
  git(dir, ["config", "user.email", "tester@example.com"]);
  git(dir, ["config", "user.name", "tester"]);
  git(dir, ["remote", "add", "origin", dir]);
  return dir;
}

function buildFixture(format?: string): Fixture {
  const dir = initRepo(format);
  writeAt(dir, "README.md", "fixture\n");
  writeAt(dir, CONTRACT, contract("budget:\n  max_files: 1\n"));
  const main = commitAll(dir, "base");
  git(dir, ["update-ref", "refs/remotes/origin/main", main]);
  git(dir, ["checkout", "-q", "-b", "side"]);
  writeAt(dir, CONTRACT, contract(""));
  const side = commitAll(dir, "side");
  git(dir, ["checkout", "-q", "main"]);
  git(dir, ["checkout", "-q", "-b", "feature"]);
  git(dir, ["branch", "-q", "-D", "side"]);
  writeAt(dir, "docs/a.md", "a\n");
  writeAt(dir, "locked/key.txt", "key\n");
  writeAt(dir, CONTRACT, contract("budget:\n  max_files: 2\n"));
  const first = commitAll(dir, "first");
  writeAt(dir, "docs/b.md", "b\n");
  writeAt(dir, CONTRACT, contract("budget:\n  max_files: 3\n"));
  const head = commitAll(dir, "head");
  return { dir, main, side, first, head, other: side };
}

beforeAll(() => {
  if (!existsSync(join(DIST, "check-cli.js"))) {
    throw new Error("dist not built - run `pnpm build` before tests");
  }
  template = buildFixture();
}, TIMEOUT);

afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

function make(flag: Flag): Fixture {
  const dir = tmpDir();
  cpSync(template.dir, dir, { recursive: true });
  return { ...template, dir, other: flag === "--base" ? template.first : template.side };
}

/** One run of the built command line with the name under test. */
function judge(dir: string, flag: Flag, name: string, env?: NodeJS.ProcessEnv): Promise<RunResult> {
  return flag === "--base"
    ? run("report-cli.js", ["--project", dir, "--base", name, "--json"], env)
    : run(
        "check-cli.js",
        ["--project", dir, "--trust-base", name, "--paths", "docs/1,docs/2,docs/3,docs/4,docs/5", "--json"],
        env,
      );
}

const LIST_FROM: Record<string, string> = {
  [[CONTRACT, "docs/a.md", "docs/b.md", "locked/key.txt"].join()]: "main",
  [[CONTRACT, "docs/b.md"].join()]: "first",
  "": "head",
};

/** Which commit the run used, or the raw evidence when it is none of them. */
function commitUsed(flag: Flag, result: RunResult): string {
  if (result.stdout === "") return `no result, exit ${result.code}: ${result.stderr}`;
  const out = JSON.parse(result.stdout);
  if (flag === "--base") {
    const list = [...out.changed_paths].sort().join();
    return LIST_FROM[list] ?? list;
  }
  const limit = /budget allows (\d+)/.exec(JSON.stringify(out.reasons))?.[1] ?? "none";
  return { "1": "main", "2": "first", "3": "head", none: "side" }[limit] ?? limit;
}

/** Asserts the commit used and that the name given is what the output shows. */
function expectUsed(flag: Flag, name: string, result: RunResult, commit: string): void {
  expect(commitUsed(flag, result)).toBe(commit);
  if (flag === "--trust-base") expect(JSON.parse(result.stdout).trustBase.ref).toBe(name);
}

const NAMES_THE_FIX = /[Pp]ass (the full|refs\/|HEAD)/;

function expectRefused(result: RunResult, says?: string): void {
  expect({ code: result.code, stdout: result.stdout }).toEqual({ code: 2, stdout: "" });
  expect(result.stderr).toContain("Nothing was checked.");
  expect(result.stderr.trim().split("\n")).toHaveLength(1);
  if (says !== undefined) expect(result.stderr).toContain(says);
}

/** A git earlier on PATH that logs each call, then runs `body`. */
function wrapGit(dir: string, body: string): { env: NodeJS.ProcessEnv; log: string } {
  const bin = tmpDir();
  const log = join(bin, "log.txt");
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  const script = `#!/bin/sh
REAL="${real}"
REPO="${dir}"
MARK="${bin}/mark"
printf '%s\n' "$*" >>"${log}"
${body}
`;
  writeFileSync(join(bin, "git"), script, "utf8");
  chmodSync(join(bin, "git"), 0o755);
  return { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` }, log };
}

for (const flag of FLAGS) {
  const plant = (f: Fixture, ref: string, at = f.other): void => {
    git(f.dir, ["update-ref", ref, at]);
  };

  describe(`${flag} takes one commit from one name`, { timeout: TIMEOUT }, () => {
    it("control: the other commit, given by id, gives the other answer", async () => {
      const f = make(flag);
      const result = await judge(f.dir, flag, f.other);
      expectUsed(flag, f.other, result, flag === "--base" ? "first" : "side");
      expect(result.code).toBe(0);
    });

    it("accepts main, origin/main, the full names and a full id", async () => {
      const f = make(flag);
      for (const name of [
        "main",
        "origin/main",
        "refs/heads/main",
        "refs/remotes/origin/main",
        f.main,
        f.main.toUpperCase(),
      ]) {
        const result = await judge(f.dir, flag, name);
        expectUsed(flag, name, result, "main");
        expect(result.code).toBe(1);
      }
    });

    it("applies parent steps to the commit", async () => {
      const f = make(flag);
      for (const name of ["HEAD~2", "HEAD~1^", "HEAD^^1", "main~0", `${f.first}~1^{commit}`]) {
        expectUsed(flag, name, await judge(f.dir, flag, name), "main");
      }
      expectUsed(flag, "HEAD~1", await judge(f.dir, flag, "HEAD~1"), "first");
      expectRefused(await judge(f.dir, flag, "main~1"), "does not resolve to a commit");
    });

    it("refuses origin/main, with or without parent steps, when a tag has the name too", async () => {
      const f = make(flag);
      plant(f, "refs/tags/origin/main");
      for (const name of ["origin/main", "origin/main~1", "origin/main~0"]) {
        const result = await judge(f.dir, flag, name);
        expectRefused(result, "the name is ambiguous");
        expect(result.stderr).toContain("refs/remotes/origin/main, refs/tags/origin/main");
        expect(result.stderr).toMatch(NAMES_THE_FIX);
      }
      const full = "refs/remotes/origin/main";
      expectUsed(flag, full, await judge(f.dir, flag, full), "main");
    });

    it("refuses a name only a tag has, and takes the tag by its full name", async () => {
      const f = make(flag);
      git(f.dir, ["branch", "-q", "-D", "main"]);
      plant(f, "refs/tags/main");
      expectRefused(await judge(f.dir, flag, "main"), "pass refs/tags/main");
      git(f.dir, ["tag", "-a", "-m", "release", "v1.2.0", f.main]);
      expectRefused(await judge(f.dir, flag, "v1.2.0"), "pass refs/tags/v1.2.0");
      const full = "refs/tags/v1.2.0";
      expectUsed(flag, full, await judge(f.dir, flag, full), "main");
    });

    it("does not look for a full ref name anywhere else", async () => {
      const f = make(flag);
      plant(f, "refs/tags/refs/remotes/origin/x");
      expectRefused(await judge(f.dir, flag, "refs/remotes/origin/x"), "does not resolve to a commit");
    });

    it("refuses origin/main when a local branch has the name, with and without the remote one", async () => {
      const f = make(flag);
      plant(f, "refs/heads/origin/main");
      expectRefused(await judge(f.dir, flag, "origin/main"), "the name is ambiguous");
      git(f.dir, ["update-ref", "-d", "refs/remotes/origin/main"]);
      expectRefused(await judge(f.dir, flag, "origin/main"), "pass refs/heads/origin/main");
      git(f.dir, ["remote", "remove", "origin"]);
      expectRefused(await judge(f.dir, flag, "origin/main"), "pass refs/heads/origin/main");
    });

    it("does not take a ref nested below the name for the name", async () => {
      const f = make(flag);
      plant(f, "refs/remotes/origin/release/x");
      for (const name of ["origin/release", "refs/remotes/origin/release"]) {
        expectRefused(await judge(f.dir, flag, name), "does not resolve to a commit");
      }
    });

    it("names the remote branch when only that one has the short name", async () => {
      const f = make(flag);
      git(f.dir, ["branch", "-q", "-D", "main"]);
      expectRefused(await judge(f.dir, flag, "main"), "pass refs/remotes/origin/main");
      expect((await judge(f.dir, flag, "absent")).stderr).not.toContain("refs/remotes/origin/absent");
    });

    it("refuses reserved names whatever refs carry them", async () => {
      const f = make(flag);
      git(f.dir, ["update-ref", "ORIG_HEAD", f.other]);
      const reserved = ["remotes/origin/main", "heads/main", "tags/x", "origin", "FETCH_HEAD", "ORIG_HEAD", "X2_HEAD"];
      for (const name of reserved) {
        plant(f, `refs/heads/${name}`);
        const result = await judge(f.dir, flag, name);
        expectRefused(result, "refusing");
        expect(result.stderr).toMatch(NAMES_THE_FIX);
      }
    });

    it("refuses FETCH_HEAD for a branch, a tag, an empty file and a real one", async () => {
      const f = make(flag);
      writeFileSync(join(f.dir, ".git", "FETCH_HEAD"), `${f.other}\t\tbranch 'x' of y\n`);
      expectRefused(await judge(f.dir, flag, "FETCH_HEAD"), "refusing");
      writeFileSync(join(f.dir, ".git", "FETCH_HEAD"), "");
      plant(f, "refs/tags/FETCH_HEAD");
      expectRefused(await judge(f.dir, flag, "FETCH_HEAD"), "refusing");
    });

    it("HEAD is where HEAD points, not a branch or tag of that name", async () => {
      const f = make(flag);
      plant(f, "refs/heads/HEAD");
      plant(f, "refs/tags/HEAD");
      expectUsed(flag, "HEAD~2", await judge(f.dir, flag, "HEAD~2"), "main");
      git(f.dir, ["checkout", "-q", "--detach", f.head]);
      expectUsed(flag, "HEAD~2", await judge(f.dir, flag, "HEAD~2"), "main");
    });

    it.skipIf(!IGNORES_CASE)("HEAD may spell its branch in another case on a disk that ignores case", async () => {
      const f = make(flag);
      git(f.dir, ["symbolic-ref", "HEAD", "refs/heads/Feature"]);
      expectUsed(flag, "origin/main", await judge(f.dir, flag, "origin/main"), "main");
      expectUsed(flag, "HEAD~2", await judge(f.dir, flag, "HEAD~2"), "main");
    });

    it("HEAD with no commit is refused even when a tag is named HEAD", async () => {
      const f = make(flag);
      plant(f, "refs/tags/HEAD");
      git(f.dir, ["symbolic-ref", "HEAD", "refs/heads/unborn"]);
      expectRefused(await judge(f.dir, flag, "HEAD"), "no commit at HEAD");
      expectRefused(await judge(f.dir, flag, "refs/remotes/origin/main"), "no commit at HEAD");
    });

    it("takes origin/HEAD only when it is a symbolic ref", async () => {
      const f = make(flag);
      git(f.dir, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
      expectUsed(flag, "origin/HEAD", await judge(f.dir, flag, "origin/HEAD"), "main");
      git(f.dir, ["symbolic-ref", "-d", "refs/remotes/origin/HEAD"]);
      plant(f, "refs/remotes/origin/HEAD");
      expectRefused(await judge(f.dir, flag, "origin/HEAD"), "is not a symbolic ref");
      expectRefused(await judge(f.dir, flag, "refs/remotes/origin/HEAD"), "is not a symbolic ref");
    });

    it("refuses a shortened commit id", async () => {
      const f = make(flag);
      // A commit object written by hand, its message counted up until the id
      // starts with the four digits, which also spell a word.
      const head =
        `tree ${git(f.dir, ["rev-parse", `${f.other}^{tree}`])}\nparent ${f.main}\n` +
        "author t <t@example.com> 1700000000 +0000\ncommitter t <t@example.com> 1700000000 +0000\n\n";
      let body = "";
      for (let n = 0; ; n++) {
        body = `${head}${n}\n`;
        const id = createHash("sha1").update(`commit ${body.length}\0${body}`).digest("hex");
        if (id.startsWith("feed")) break;
      }
      expect(git(f.dir, ["hash-object", "-t", "commit", "-w", "--stdin"], body)).toMatch(/^feed/);
      expectRefused(await judge(f.dir, flag, "feed"), "A shortened commit id is not accepted");
      expectRefused(await judge(f.dir, flag, f.main.slice(0, 12)), "A shortened commit id is not accepted");
    });

    it("refuses a git describe name, whether or not a tag carries it", async () => {
      const f = make(flag);
      const described = `v1.0-3-g${f.main.slice(0, 7)}`;
      expectRefused(await judge(f.dir, flag, described), "does not resolve to a commit");
      plant(f, "refs/tags/v1.0-3-g0000000");
      expectRefused(await judge(f.dir, flag, "v1.0-3-g0000000"), "the only match is the tag");
    });

    it("refuses an id of the other length in a SHA-1 and in a SHA-256 repository", async () => {
      const f = make(flag);
      const long = "a".repeat(64);
      plant(f, `refs/tags/${long}`);
      expectRefused(await judge(f.dir, flag, long), "has 64 digits");

      const wide = buildFixture("sha256");
      const short = "a".repeat(40);
      plant(wide, `refs/tags/${short}`);
      expectRefused(await judge(wide.dir, flag, short), "has 40 digits");
      expectUsed(flag, wide.main, await judge(wide.dir, flag, wide.main), "main");
    });

    it("takes a branch named with hex digits", async () => {
      const f = make(flag);
      plant(f, "refs/heads/2026", f.main);
      expectUsed(flag, "2026", await judge(f.dir, flag, "2026"), "main");
    });

    it("uses one commit throughout when the refs move during the run", async () => {
      for (const name of ["origin/main", "refs/remotes/origin/main", "main"]) {
        const f = make(flag);
        // After the first call that carries the name, every ref it could mean
        // points somewhere else.
        const { env, log } = wrapGit(
          f.dir,
          `"$REAL" "$@"; status=$?
case "$*" in *main*)
  if [ ! -e "$MARK" ]; then
    : >"$MARK"
    for ref in refs/remotes/origin/main refs/heads/main refs/tags/main refs/tags/origin/main; do
      "$REAL" -C "$REPO" update-ref "$ref" ${f.other}
    done
  fi ;;
esac
exit $status`,
        );
        expectUsed(flag, name, await judge(f.dir, flag, name, env), "main");
        const calls = readFileSync(log, "utf8").trim().split("\n");
        const named = calls.filter((call) => call.includes("main"));
        expect(named).toHaveLength(1);
        expect(named[0]).toContain("for-each-ref");
        const reads = calls.filter((call) => / (ls-tree|diff) /.test(call));
        expect(reads.length).toBeGreaterThan(0);
        for (const call of reads) {
          expect(call).toMatch(new RegExp(`${f.main}|${f.head}`));
          expect(call).not.toMatch(/HEAD/);
        }
        for (const call of calls) {
          expect(call.startsWith(PINS)).toBe(true);
        }
      }
    });

    it("a git call that fails is exit 2, never a missing ref", async () => {
      const f = make(flag);
      const steps: [string, string][] = [
        ["symbolic-ref", "git could not read HEAD"],
        ["show-ref", "no commit at HEAD"],
        ["remote", "git could not list the remotes"],
        ["for-each-ref", "git could not list the refs"],
        ["rev-parse", "Nothing was checked."],
        ...(flag === "--base"
          ? [["diff", "cannot list paths changed"] satisfies [string, string]]
          : [
              ["ls-tree", "git ls-tree failed"] satisfies [string, string],
              ["cat-file", "would not return its contents"] satisfies [string, string],
            ]),
      ];
      for (const [failing, says] of steps) {
        const { env } = wrapGit(
          f.dir,
          `case " $* " in *" ${failing} "*) exit 128 ;; esac
exec "$REAL" "$@"`,
        );
        const result = await judge(f.dir, flag, "origin/main", env);
        expect({ failing, code: result.code, stdout: result.stdout }).toEqual({ failing, code: 2, stdout: "" });
        expect(result.stderr).toContain(says);
      }
    });

    it("a replace ref and a graft change nothing", async () => {
      const f = make(flag);
      git(f.dir, ["config", "core.useReplaceRefs", "true"]);
      git(f.dir, ["replace", f.main, f.side]);
      writeAt(f.dir, ".git/info/grafts", `${f.first} ${f.side}\n`);
      expectUsed(flag, "main", await judge(f.dir, flag, "main"), "main");
      expectUsed(flag, "HEAD~2", await judge(f.dir, flag, "HEAD~2"), "main");
    });

    const refuseForms = async (forms: string[]): Promise<void> => {
      const f = make(flag);
      for (const form of forms) {
        const result = await judge(f.dir, flag, form);
        expect({ form, code: result.code, stdout: result.stdout }).toEqual({ form, code: 2, stdout: "" });
        expect(result.stderr).toMatch(NAMES_THE_FIX);
        expect(result.stderr.trim().split("\n")).toHaveLength(1);
      }
    };

    it("refuses an empty value, a dash, a colon, a range, white space and a backslash", async () => {
      await refuseForms([
        "", "-Sxyz", "main:README.md", ":/base", "main..feature", "main...feature", "main x", " main", "main\n",
        "main\\x",
      ]);
    });

    it("refuses @, an upstream and a reflog position", async () => {
      const f = make(flag);
      for (const name of ["@", "@~1"]) {
        expectRefused(await judge(f.dir, flag, name), "Pass HEAD, with a parent step such as HEAD~1");
      }
      await refuseForms(["@", "@~1", "@{u}", "main@{u}", "main@{0}", "@{-1}"]);
    });

    it("refuses every suffix but parent steps and a peel to a commit", async () => {
      await refuseForms(["main^{tree}", "main^{}", "main^{/base}", "main^@", "main^!", "main^-", "~1"]);
    });
  });
}

describe("a file named like a read of the base changes nothing", { timeout: TIMEOUT }, () => {
  it("under both flags, for a name and an id", async () => {
    const f = make("--trust-base");
    const names = ["refs/remotes/origin/main", f.main];
    for (const name of names) writeAt(f.dir, `${name}:./${CONTRACT}`, "x\n");
    writeAt(f.dir, `${f.main}...${f.head}`, "x\n");
    commitAll(f.dir, "files named like reads");
    for (const name of names) {
      expectUsed("--trust-base", name, await judge(f.dir, "--trust-base", name), "main");
      const listed = JSON.parse((await judge(f.dir, "--base", name)).stdout).changed_paths;
      expect(listed).toContain("locked/key.txt");
      expect(listed).toContain(`${f.main}...${f.head}`);
    }
  });
});

describe("which base may be HEAD", { timeout: TIMEOUT }, () => {
  /** A commit other than HEAD that holds HEAD's tree. */
  const sameTree = (f: Fixture): string =>
    git(f.dir, ["commit-tree", `${f.head}^{tree}`, "-p", f.main, "-m", "same tree"]);

  it("--trust-base: refused, by commit and by tree", async () => {
    const f = make("--trust-base");
    for (const name of ["HEAD", "feature", f.head]) {
      expectRefused(await judge(f.dir, "--trust-base", name), "the same commit as HEAD");
    }
    expectRefused(await judge(f.dir, "--trust-base", sameTree(f)), "carries an identical tree");
  });

  it("--base with --trust-base: refused, by commit and by tree", async () => {
    const f = make("--base");
    for (const cli of ["check-cli.js", "report-cli.js"]) {
      for (const [name, says] of [
        ["HEAD", "the same commit as HEAD"],
        [f.head, "the same commit as HEAD"],
        [sameTree(f), "carries an identical tree"],
      ]) {
        const result = await run(cli, [
          "--project", f.dir, "--base", name, "--trust-base", "origin/main", "--json",
        ]);
        expectRefused(result, says);
        expect(result.stderr).toContain(`refusing "${name}" as the base`);
      }
    }
  });

  it("--base alone: allowed, said on stderr, and --json stays one JSON document", async () => {
    const f = make("--base");
    for (const name of ["HEAD", f.head]) {
      const result = await judge(f.dir, "--base", name);
      expectUsed("--base", name, result, "head");
      expect(result.code).toBe(0);
      expect(result.stderr).toContain(`--base "${name}" is the same commit as HEAD`);
    }
    const twin = sameTree(f);
    const result = await judge(f.dir, "--base", twin);
    expect(result.code).toBe(1);
    expectUsed("--base", twin, result, "main");
    expect(result.stderr).toContain("the same tree as HEAD");
    expect((await judge(f.dir, "--base", "HEAD~1")).stderr).not.toContain("as HEAD");
  });

  it("the Stop hook still works when the session has committed nothing", async () => {
    const f = make("--base");
    const bin = tmpDir();
    const shim = join(bin, "intent-guard-check");
    writeFileSync(shim, `#!/bin/sh
exec "${process.execPath}" "${join(DIST, "check-cli.js")}" "$@"
`, "utf8");
    chmodSync(shim, 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const hook = (name: string, input: string): Promise<RunResult> =>
      exec("bash", [join(HOOKS, name)], { cwd: f.dir, env, input });

    await hook("conductor-session-start.sh", '{"source":"startup"}');
    const recorded = readFileSync(join(f.dir, ".git", "intent-guard-session-start"), "utf8");
    expect(recorded.split("\n")[0]).toBe(f.head);

    const pass = await hook("conductor-stop-check.sh", "{}");
    expect({ code: pass.code, stdout: pass.stdout }).toEqual({ code: 0, stdout: "" });
    expect(pass.stderr).toContain("the same commit as HEAD");

    for (const n of [1, 2, 3, 4]) writeAt(f.dir, `docs/new-${n}.md`, "x\n");
    const block = await hook("conductor-stop-check.sh", "{}");
    expect({ code: block.code, stdout: block.stdout }).toEqual({ code: 2, stdout: "" });
    expect(block.stderr).toContain("budget allows 3");
  });
});

describe("every git call that reads the base, the head or the change is pinned", { timeout: TIMEOUT }, () => {
  it("with both flags, --staged and an archived contract", async () => {
    const f = make("--trust-base");
    const { env, log } = wrapGit(f.dir, 'exec "$REAL" "$@"');
    await run("check-cli.js", [
      "--project", f.dir, "--base", "main", "--trust-base", "origin/main", "--staged",
      "--previous-contract", "ic-20261226-aaaaaa", "--json",
    ], env);
    const calls = readFileSync(log, "utf8").trim().split("\n");
    expect(calls.some((call) => call.includes("--cached"))).toBe(true);
    expect(calls.some((call) => call.includes("/contracts/"))).toBe(true);
    expect(calls.filter((call) => !call.startsWith(PINS))).toEqual([]);
  });

  it("in the session hooks, through the environment", async () => {
    const f = make("--base");
    const { env, log } = wrapGit(
      f.dir,
      'printf "seen %s %s %s\\n" "$("$REAL" config --get core.useReplaceRefs)" "$("$REAL" config --get core.commitGraph)" "$GIT_GRAFT_FILE" >>"$MARK"\nexec "$REAL" "$@"',
    );
    const hookEnv = { ...env, INTENT_GUARD_DEV_DIST: "" };
    await exec("bash", [join(HOOKS, "conductor-session-start.sh")], { cwd: f.dir, env: hookEnv, input: "{}" });
    await exec("bash", [join(HOOKS, "conductor-stop-check.sh")], { cwd: f.dir, env: hookEnv, input: "{}" });
    const seen = readFileSync(join(dirname(log), "mark"), "utf8").trim().split("\n");
    expect(readFileSync(log, "utf8")).toContain("merge-base --all");
    expect([...new Set(seen)]).toEqual([
      expect.stringMatching(/^seen false false \/dev\/null\/intent-guard-no-grafts$/),
    ]);
  });
});

describe("both commands, both flags", { timeout: TIMEOUT }, () => {
  it("an empty value is exit 2 in check and in report", async () => {
    const f = make("--base");
    for (const cli of ["check-cli.js", "report-cli.js"]) {
      for (const flag of FLAGS) {
        expectRefused(await run(cli, ["--project", f.dir, flag, ""]), "it is not a branch");
      }
    }
  });

  it("one name given to both flags is one commit, also when the ref moves in between", async () => {
    const f = make("--base");
    const { env, log } = wrapGit(
      f.dir,
      `"$REAL" "$@"; status=$?
case "$*" in *main*) "$REAL" -C "$REPO" update-ref refs/heads/main ${f.first} ;; esac
exit $status`,
    );
    const result = await run(
      "report-cli.js",
      ["--project", f.dir, "--base", "main", "--trust-base", "main", "--json"],
      env,
    );
    expectUsed("--base", "main", result, "main");
    // The rules are main's as well: it allows one file.
    expect(result.stdout).toContain("budget allows 1");
    expect(readFileSync(log, "utf8").split("\n").filter((call) => call.includes("main"))).toHaveLength(1);
  });

  it("a tree that cannot be read in the comparison with HEAD is exit 2", async () => {
    for (const flag of FLAGS) {
      const f = make(flag);
      for (const commit of [f.main, f.head]) {
        const { env } = wrapGit(
          f.dir,
          `case "$*" in *"${commit}^{tree}"*) exit 128 ;; esac
exec "$REAL" "$@"`,
        );
        expectRefused(await judge(f.dir, flag, "main", env), "could not read the tree");
      }
    }
  });
});

describe("the other readers of the trust base", { timeout: TIMEOUT }, () => {
  it("drift and an archived contract follow the same rule", async () => {
    const f = make("--trust-base");
    const contractFile = join(f.dir, CONTRACT);
    git(f.dir, ["update-ref", "refs/tags/origin/main", f.side]);
    const drift = (name: string): Promise<RunResult> =>
      run("drift-cli.js", ["--contract", contractFile, "--project", f.dir, "--trust-base", name]);
    expectRefused(await drift("origin/main"), "the name is ambiguous");
    expectRefused(await drift(""), "refusing");
    expect((await drift("refs/remotes/origin/main")).code).toBe(0);

    const archived = await run("check-cli.js", [
      "--project", f.dir, "--trust-base", "origin/main", "--paths", "docs/a.md",
      "--previous-contract", "ic-20261226-aaaaaa", "--json",
    ]);
    expectRefused(archived, "the name is ambiguous");
  });
});
