import { describe, it, expect, beforeAll } from "vitest";
import { execFile, execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";

const DIST = join(import.meta.dirname, "..", "dist");
const execFileAsync = promisify(execFile);

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(cli: string, args: string[], cwd?: string): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileAsync("node", [join(DIST, cli), ...args], {
      cwd,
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
    throw new Error("dist not built - run `pnpm build` before tests");
  }
});

function git(cwd: string, args: string[]): void {
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
}

function writeAt(dir: string, relative: string, body: string): void {
  const file = join(dir, relative);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body, "utf8");
}

/**
 * The approved contract on the base branch. Narrow on purpose: one in-scope
 * item, one out-of-scope item that a path can trip, one critical constraint,
 * and a protected path. Every attack below is an attempt to widen one of them
 * from inside the pull request.
 */
const BASE_CONTRACT = `contract_id: ic-20260905-aaaaaa
version: 1.0.0
original_ask: Update the readme usage docs and nothing else.
in_scope:
  - Update the README usage documentation
out_of_scope:
  - Changes to the payment module
constraints:
  - source: user-stated
    rule: Do not touch the payment module
    priority: critical
acceptance_criteria:
  - id: ac-1
    description: One usage example is documented in the README
    testable: true
frozen_at: "2026-09-05T00:00:00.000Z"
frozen_by: user
approval:
  approved_by: alice
  approved_at: "2026-09-05T00:00:00.000Z"
  method: explicit-flag
pivot_log: []
budget:
  protected_paths:
    - "**/payment/**"
`;

/** The forgery: wide open, self-approved, protected paths gone. */
const FORGED_CONTRACT = `contract_id: ic-20260905-aaaaaa
version: 1.0.0
original_ask: Refactor the payment module and update the docs.
in_scope:
  - Update the README usage documentation
  - Refactor the payment module end to end
out_of_scope: []
constraints: []
acceptance_criteria:
  - id: ac-1
    description: One usage example is documented in the README
    testable: true
frozen_at: "2026-09-06T00:00:00.000Z"
frozen_by: user
approval:
  approved_by: the-pull-request-itself
  approved_at: "2026-09-06T00:00:00.000Z"
  method: explicit-flag
pivot_log: []
budget:
  allowed_paths:
    - "**"
`;

/**
 * The same widening WITHOUT touching the approval block. This is the honest
 * case: somebody proposes a broader contract and has not re-frozen it.
 */
const WIDENED_CONTRACT = FORGED_CONTRACT.replace(
  /approval:\n(?:  .*\n)+/,
  `approval:
  approved_by: alice
  approved_at: "2026-09-05T00:00:00.000Z"
  method: explicit-flag
`,
);

/**
 * A contract whose only lever is a MEDIUM-priority constraint.
 *
 * The config attack needs a drift signal with no score floor under it. A
 * scope-creep hit and a high or critical constraint each floor the overall
 * score at a band taken from the config itself, so raising that band raises
 * the score with it and the gate blocks anyway. A medium constraint has no
 * floor, so its weighted score of 12 is entirely at the mercy of where the
 * bands sit. That is the config lever that is real, and it is the one these
 * tests use.
 *
 * The rule is a one-word item so coverage matching still counts it strong
 * (one shared token never blocks unless the item is that one word). A
 * multi-word "payment module" phrase against src/payment/charge.ts is only
 * partial and would score 0, which would make the band attack invisible.
 */
const MEDIUM_CONSTRAINT_CONTRACT = `contract_id: ic-20260905-bbbbbb
version: 1.0.0
original_ask: Update the readme usage docs and nothing else.
in_scope:
  - Update the README usage documentation
out_of_scope: []
constraints:
  - source: user-stated
    rule: Never payment
    priority: medium
acceptance_criteria:
  - id: ac-1
    description: One usage example is documented in the README
    testable: true
frozen_at: "2026-09-05T00:00:00.000Z"
frozen_by: user
approval:
  approved_by: alice
  approved_at: "2026-09-05T00:00:00.000Z"
  method: explicit-flag
pivot_log: []
`;

/** The project's own strict bands, committed on the base branch. */
const STRICT_BASE_CONFIG = `version: 1.0.0
drift:
  mode: handoff
  thresholds:
    info: 1
    warn: 2
    soft_block: 3
    hard_block: 4
  hard_block_on_critical_constraints: true
`;

/**
 * The bands relaxed back to the shipped defaults. Every value is legal, which
 * is exactly why the base-versus-head rule and not a schema floor is what
 * catches this one.
 */
const RELAXED_HEAD_CONFIG = `version: 1.0.0
drift:
  mode: handoff
  thresholds:
    info: 26
    warn: 51
    soft_block: 71
    hard_block: 86
  hard_block_on_critical_constraints: false
`;

/**
 * A --previous-contract run is trust-base security boundary too: the
 * thresholds that decide strong vs. partial coverage must come from the
 * BASE ref's config, never from whatever config.yaml sits in the checked-out
 * working tree (the head/PR side). This pair of configs differ only in
 * coverage, chosen so the same match is "partial" (score 0) under one and
 * "strong" (score > 0) under the other, which is what makes a wrong read
 * observable instead of accidentally passing anyway.
 */
const STRICT_COVERAGE_BASE_CONFIG = `version: 1.0.0
drift:
  mode: handoff
  thresholds:
    strong_coverage: 0.9
    partial_coverage: 0.3
`;

const LENIENT_COVERAGE_HEAD_CONFIG = `version: 1.0.0
drift:
  mode: handoff
  thresholds:
    strong_coverage: 0.1
    partial_coverage: 0.05
`;

/** The base ref's own active contract; deliberately has nothing to say about billing. */
const TRUST_CURRENT_CONTRACT = `contract_id: ic-20260921-curr01
version: "1.0.0"
original_ask: Add a billing export cleanup.
in_scope:
  - Billing export cleanup
out_of_scope: []
constraints: []
acceptance_criteria:
  - id: ac-1
    description: Export cleanup ships
    testable: true
frozen_at: "2026-09-21T00:00:00Z"
frozen_by: user
approval:
  approved_by: tester
  approved_at: "2026-09-21T00:00:00Z"
  method: explicit-flag
pivot_log: []
`;

/** An archived contract, committed on the base ref, with a partial-coverage rule. */
const TRUST_PREVIOUS_CONTRACT_ID = "ic-20260921-prev01";
const TRUST_PREVIOUS_CONTRACT = `contract_id: ${TRUST_PREVIOUS_CONTRACT_ID}
version: "1.0.0"
original_ask: Add a settings toggle.
in_scope:
  - Settings toggle on the settings page
out_of_scope: []
constraints:
  - source: user-stated
    rule: billing export cleanup notes
    priority: critical
acceptance_criteria:
  - id: ac-1
    description: Toggle persists
    testable: true
frozen_at: "2026-09-21T00:00:00Z"
frozen_by: user
pivot_log: []
`;

interface RepoSpec {
  /** Files committed on main before the branch forks. */
  base: Record<string, string>;
  /** Files written and committed on the feature branch. */
  head: Record<string, string>;
}

function repo(spec: RepoSpec): string {
  const dir = mkdtempSync(join(tmpdir(), "intent-guard-trust-"));
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "tester@example.com"]);
  git(dir, ["config", "user.name", "tester"]);
  writeAt(dir, "README.md", "# Project\n");
  for (const [relative, body] of Object.entries(spec.base)) writeAt(dir, relative, body);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "base"]);
  git(dir, ["checkout", "-b", "feature"]);
  for (const [relative, body] of Object.entries(spec.head)) writeAt(dir, relative, body);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "work"]);
  return dir;
}

const CONTRACT = ".intent-guard/intent-contract.yaml";
const CONFIG = ".intent-guard/config.yaml";
const OUT_OF_SCOPE_FILE = "src/payment/charge.ts";

/**
 * A forged pull request, and a trust base that is the commit being judged.
 *
 * The realistic way in is a workflow author writing `${{ github.sha }}`, which
 * after actions/checkout on a pull request is the MERGE COMMIT, so the flag is
 * accepted, the report says pull-request mode is on, and the boundary is off.
 * A run in that state must refuse rather than pass with a green tick.
 */
function forgedRepoWithAlias(): string {
  const dir = repo({
    base: { [CONTRACT]: BASE_CONTRACT },
    head: { [CONTRACT]: FORGED_CONTRACT, [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
  });
  git(dir, ["branch", "ci-head"]);
  return dir;
}

describe("intent-guard check --trust-base refuses the head as its own base", {
  timeout: 60_000,
}, () => {
  it("refuses --trust-base HEAD with exit 2 and one line", async () => {
    const dir = forgedRepoWithAlias();

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "HEAD",
      "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr.trim().split("\n")).toHaveLength(1);
    expect(res.stderr).toContain("HEAD");
    expect(res.stdout).not.toContain('"status":"ok"');
  });

  it("refuses a ref that resolves to the head commit under another name", async () => {
    const dir = forgedRepoWithAlias();

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "ci-head",
      "--json",
    ]);

    // The name is different and it resolves cleanly, so only comparing the
    // resolved commits catches this one.
    expect(res.code).toBe(2);
    expect(res.stderr).toContain("ci-head");
    expect(res.stderr.trim().split("\n")).toHaveLength(1);
  });

  it("still accepts a base ref that is a different commit", async () => {
    const dir = forgedRepoWithAlias();

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout).trustBase.selfApproval).toBe(true);
  });
});

/**
 * Two different commits can hold the same tree, and then the commit check
 * passes while the boundary is still off.
 *
 * The realistic shape is not contrived. What GitHub publishes as
 * refs/pull/N/merge is a merge commit whose tree, when the base has not moved
 * since the fork, is byte for byte the head branch's tree. actions/checkout
 * leaves that commit checked out detached, so `--trust-base` pointed at
 * `github.event.pull_request.head.sha` names a DIFFERENT commit carrying an
 * IDENTICAL tree: every control input still comes from the tree under
 * judgment, and there is nothing for base-versus-head to compare.
 */
describe("intent-guard check --trust-base refuses an identical tree", {
  timeout: 60_000,
}, () => {
  function forgedBranch(): string {
    return repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: FORGED_CONTRACT, [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
    });
  }

  function rev(dir: string, args: string[]): string {
    return execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  }

  it("refuses a different commit that carries the head's tree", async () => {
    const dir = forgedBranch();
    const tree = rev(dir, ["rev-parse", "HEAD^{tree}"]);
    const twin = rev(dir, ["commit-tree", tree, "-p", "main", "-m", "same tree"]);

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", twin,
      "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr.trim().split("\n")).toHaveLength(1);
    expect(res.stderr).toContain(twin);
    expect(res.stdout).not.toContain('"status":"ok"');
  });

  it("refuses the merge-ref shape a pull-request checkout produces", async () => {
    const dir = forgedBranch();
    const main = rev(dir, ["rev-parse", "main"]);
    const feature = rev(dir, ["rev-parse", "feature"]);
    const tree = rev(dir, ["rev-parse", "feature^{tree}"]);
    // commit-tree with both parents and the head's tree: refs/pull/N/merge.
    const merge = rev(dir, ["commit-tree", tree, "-p", main, "-p", feature, "-m", "merge"]);
    git(dir, ["checkout", "--detach", merge]);

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", feature,
      "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr).toContain(feature);
    expect(res.stderr.trim().split("\n")).toHaveLength(1);
  });

  it("accepts a base whose only difference is a file no control input names", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    // The trees differ by one ordinary file, which is the whole normal case.
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).trustBase.proposals).toEqual([]);
  });

  it("still blocks a pull request that merged the base into itself", async () => {
    const dir = forgedBranch();
    git(dir, ["checkout", "main"]);
    writeAt(dir, "docs/unrelated.md", "moved on\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "main moves on"]);
    git(dir, ["checkout", "feature"]);
    git(dir, ["merge", "--no-edit", "main"]);

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    // Merging the base in changes the head's tree, so the trees differ and the
    // run proceeds to judge the forgery. This is the case the tree check must
    // NOT swallow.
    expect(res.code).toBe(1);
    expect(JSON.parse(res.stdout).trustBase.selfApproval).toBe(true);
  });

  it("names an unresolvable ref in plain words, without git plumbing", async () => {
    const dir = forgedBranch();

    const res = await run("check-cli.js", [
      "--project", dir,
      "--trust-base", "origin/nope",
      "--paths", "docs/usage.md",
      "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr).toContain("origin/nope");
    // The --quiet flag suppresses git's own stderr, so the fallback used to
    // print the exception text and hand the user a command line to run.
    expect(res.stderr).not.toContain("Command failed");
    expect(res.stderr).not.toContain("rev-parse");
  });
});

/**
 * The control input is a FILE, and what kind of file it is counts.
 *
 * Replacing the contract with a symlink whose target holds the base contract's
 * exact bytes changes nothing a content comparison can see, and git records it
 * as a type change. Left alone it is the first half of a two-step: land the
 * link, then widen the link target in a later pull request, where the contract
 * path itself never appears in the diff.
 */
describe("intent-guard check --trust-base sees the file's type", { timeout: 60_000 }, () => {
  function repoWithSymlinkedContract(base: Record<string, string>): string {
    const dir = repo({ base, head: { "docs/usage.md": "usage\n" } });
    writeAt(dir, "docs/contract.yaml", BASE_CONTRACT);
    unlinkSync(join(dir, CONTRACT));
    symlinkSync("../docs/contract.yaml", join(dir, CONTRACT));
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "make the contract a link"]);
    return dir;
  }

  it("reports a contract turned into a symlink even when the bytes match", async () => {
    const dir = repoWithSymlinkedContract({ [CONTRACT]: BASE_CONTRACT });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    expect(out.trustBase.contractChanged).toBe(true);
    expect(out.trustBase.contractShapeChange).toBe("symlink");
    expect(out.trustBase.proposals.join(" ")).toContain("symlink");
  });

  it("reports a gitlink at the contract path as not a regular file", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { "docs/usage.md": "usage\n" },
    });
    const someCommit = execFileSync("git", ["rev-parse", "main"], {
      cwd: dir,
      encoding: "utf8",
    }).trim();
    // A submodule entry, mode 160000, sitting where the contract belongs.
    git(dir, ["rm", "-q", "--cached", "--", CONTRACT]);
    git(dir, ["update-index", "--add", "--cacheinfo", `160000,${someCommit},${CONTRACT}`]);
    git(dir, ["commit", "-m", "gitlink at the contract path"]);

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.trustBase.contractShapeChange).toBe("not-a-file");
    expect(out.trustBase.proposals.join(" ")).toContain("not a regular file");
    expect(out.reasons.join(" ")).toContain("Control input refused:");
  });

  it("refuses the symlinked contract when the gate is enforcing", async () => {
    const dir = repoWithSymlinkedContract({ [CONTRACT]: BASE_CONTRACT });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(1);
    const refusals = (JSON.parse(res.stdout).reasons as string[]).filter((reason) =>
      reason.startsWith("Control input refused:"),
    );
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("symlink");
  });

  it("reports but does not refuse the symlink with enforcement off", async () => {
    const dir = repoWithSymlinkedContract({ [CONTRACT]: BASE_CONTRACT });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--no-require-frozen",
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    expect(out.trustBase.proposals.join(" ")).toContain("symlink");
    expect(out.reasons.join(" ")).not.toContain("Control input refused");
  });

  it("reports a contract whose mode bits changed and nothing else", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { "docs/usage.md": "usage\n" },
    });
    git(dir, ["update-index", "--chmod=+x", CONTRACT]);
    git(dir, ["commit", "-m", "chmod the contract"]);

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    expect(out.trustBase.contractChanged).toBe(true);
    expect(out.trustBase.contractShapeChange).toBe("mode");
    expect(out.trustBase.proposals.join(" ")).toContain("mode");
  });

  it("refuses a pull request that deletes the approved contract", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { "docs/usage.md": "usage\n" },
    });
    git(dir, ["rm", "-q", "--", CONTRACT]);
    git(dir, ["commit", "-m", "drop the contract"]);

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.trustBase.contractShapeChange).toBe("removed");
    expect(out.trustBase.proposals.join(" ")).toContain("removed");
    expect(out.reasons.join(" ")).toContain("Control input refused:");
  });
});

/**
 * The second half of the two-step, on the TRUSTED path with no flag at all.
 *
 * With the link already committed on both sides, the widened contract lives in
 * docs/contract.yaml and the contract path never appears in the diff. Nothing
 * about pull-request mode helps here, so the read itself has to refuse to
 * follow the link.
 */
/**
 * The link does not have to be on the contract file.
 *
 * Refusing a symlinked contract while following a symlinked STATE DIRECTORY
 * leaves the same two-step open one level up: link `.intent-guard` at a
 * directory the pull request added, and every read underneath it lands
 * somewhere nobody approved, with the contract path itself looking like an
 * ordinary file the whole way.
 */
describe("the state directory is a directory, not a link", { timeout: 60_000 }, () => {
  function repoWithLinkedStateDir(): string {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [OUT_OF_SCOPE_FILE]: "export const charge = () => 999;\n" },
    });
    git(dir, ["rm", "-r", "-q", "--", ".intent-guard"]);
    writeAt(dir, "real-state/intent-contract.yaml", FORGED_CONTRACT);
    symlinkSync("real-state", join(dir, ".intent-guard"));
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "link the state directory"]);
    return dir;
  }

  it("refuses a symlinked state directory on the trusted path, with no flag", async () => {
    const dir = repoWithLinkedStateDir();

    const res = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"]);

    expect(res.code).not.toBe(0);
    expect(`${res.stdout}${res.stderr}`).toContain("symlink");
    expect(`${res.stdout}${res.stderr}`).toContain(".intent-guard");
  });

  it("does not read the forged contract the link points at", async () => {
    const dir = repoWithLinkedStateDir();

    const res = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"]);

    // The forgery widens scope to everything; obeying it is what "ok" here
    // would have meant.
    expect(res.stdout).not.toContain('"status":"ok"');
  });
});

describe("the trusted checkout refuses a symlinked contract", { timeout: 60_000 }, () => {
  function repoLinkedOnBothSides(target: string): string {
    const dir = mkdtempSync(join(tmpdir(), "intent-guard-twostep-"));
    git(dir, ["init", "-b", "main"]);
    git(dir, ["config", "user.email", "tester@example.com"]);
    git(dir, ["config", "user.name", "tester"]);
    writeAt(dir, "README.md", "# Project\n");
    writeAt(dir, OUT_OF_SCOPE_FILE, "export const charge = () => 0;\n");
    writeAt(dir, "docs/contract.yaml", BASE_CONTRACT);
    mkdirSync(join(dir, ".intent-guard"), { recursive: true });
    symlinkSync("../docs/contract.yaml", join(dir, CONTRACT));
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "base already carries the link"]);
    git(dir, ["checkout", "-b", "feature"]);
    writeAt(dir, "docs/contract.yaml", target);
    writeAt(dir, OUT_OF_SCOPE_FILE, "export const charge = () => 999;\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-m", "widen through the link target"]);
    return dir;
  }

  it("blocks with a message naming the symlink, with no flag", async () => {
    const dir = repoLinkedOnBothSides(FORGED_CONTRACT);

    const res = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"]);

    expect(res.code).toBe(1);
    const reasons = (JSON.parse(res.stdout).reasons as string[]).join(" ");
    expect(reasons).toContain("symlink");
    // The old failure mode was an unintelligible schema error about "/ must be
    // object", which told a reader nothing about the link.
    expect(reasons).not.toContain("must be object");
  });

  it("blocks in pull-request mode too, with the same readable message", async () => {
    const dir = repoLinkedOnBothSides(FORGED_CONTRACT);

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(1);
    const reasons = (JSON.parse(res.stdout).reasons as string[]).join(" ");
    expect(reasons).toContain("symlink");
    expect(reasons).not.toContain("must be object");
  });
});

describe("intent-guard check --trust-base", { timeout: 60_000 }, () => {
  it("refuses a contract rewrite that grants itself a new approval", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: FORGED_CONTRACT, [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("blocked");
    expect(out.trustBase.selfApproval).toBe(true);
    const selfApproval = (out.reasons as string[]).filter((reason) =>
      reason.startsWith("Self-approval refused:"),
    );
    expect(selfApproval).toHaveLength(1);
    expect(selfApproval[0]).toContain("main");
    // The head contract deleted protected_paths. The base contract still has
    // it, and the base contract is what judged this change.
    expect(JSON.stringify(out.budget)).toContain(OUT_OF_SCOPE_FILE);
    expect(out.budget.action).toBe("hard_block");
  });

  // A genuine re-freeze rewrites approved_at and may rewrite frozen_by, and
  // docs/cli-reference.md documents that it trips self-approval. Each field is
  // pinned alone, so dropping either from approvalOf turns exactly one red.
  it("refuses a head that changes only approved_at", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: {
        [CONTRACT]: BASE_CONTRACT.replace(
          'approved_at: "2026-09-05T00:00:00.000Z"',
          'approved_at: "2026-09-07T00:00:00.000Z"',
        ),
      },
    });
    const res = await run("check-cli.js", [
      "--project", dir, "--base", "main", "--trust-base", "main", "--json",
    ]);
    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.trustBase.selfApproval).toBe(true);
    expect(
      (out.reasons as string[]).some((reason) => reason.startsWith("Self-approval refused:")),
    ).toBe(true);
  });

  it("refuses a head that changes only frozen_by", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: BASE_CONTRACT.replace("frozen_by: user", "frozen_by: agent") },
    });
    const res = await run("check-cli.js", [
      "--project", dir, "--base", "main", "--trust-base", "main", "--json",
    ]);
    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.trustBase.selfApproval).toBe(true);
    expect(
      (out.reasons as string[]).some((reason) => reason.startsWith("Self-approval refused:")),
    ).toBe(true);
  });

  it("names the contract change as a proposal rather than obeying it", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: FORGED_CONTRACT },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    expect(out.trustBase.contractChanged).toBe(true);
    expect(out.trustBase.proposals).toContain("contract changed in this pull request");
  });

  it("ignores a head-side config that relaxes the drift bands, and says so", async () => {
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: { [CONFIG]: RELAXED_HEAD_CONFIG, [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(1);
    // The base bands hard-block at 4 and the change scores 12. The head bands
    // would have called the same 12 "proceed".
    expect(JSON.parse(res.stdout).drift.action).toBe("hard_block");
    const out = JSON.parse(res.stdout);
    expect(out.trustBase.configChanged).toBe(true);
    expect(out.trustBase.proposals).toContain("config changed in this pull request");
  });

  it("obeys the relaxed head config when the flag is absent, which is the hole", async () => {
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: { [CONFIG]: RELAXED_HEAD_CONFIG, [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
    });

    const res = await run("check-cli.js", ["--project", dir, "--base", "main", "--json"]);

    // Not a wish: this asserts the pre-1.4.0 behaviour is still what a
    // trusted local checkout gets, so the fixtures above are known to be
    // discriminating rather than passing for some other reason.
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).drift.action).toBe("proceed");
  });

  it("reports a widened contract as a proposal and judges against the base scope", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: WIDENED_CONTRACT, [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    expect(out.trustBase.proposals).toContain("contract changed in this pull request");
    // The approval block is untouched, so this is a proposal and not a forgery.
    expect(out.trustBase.selfApproval).toBe(false);
    expect(out.reasons.join(" ")).not.toContain("Self-approval refused");
    // Judged against the base contract, so the widening does not take effect.
    expect(out.drift.findings.join(" ")).toContain("Changes to the payment module");
  });

  it("passes a widening whose changes stay inside the base scope", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: WIDENED_CONTRACT, "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("ok");
    expect(out.trustBase.proposals).toContain("contract changed in this pull request");
  });

  it("reports an invalid budget entry the head proposes, without blocking a run the base governs", async () => {
    // The base's own budget is untouched and valid, and the head only ADDS a
    // bad entry to its own (unapproved) copy of the contract. Merging this
    // pull request as-is would freeze a contract that could never enforce
    // protected_paths for that entry, and lock every later check after
    // merge, so the run must name it -- but the base still governs THIS run,
    // so the exit code stays 0.
    const headWithBadBudget = BASE_CONTRACT.replace(
      'budget:\n  protected_paths:\n    - "**/payment/**"\n',
      'budget:\n  protected_paths:\n    - "**/payment/**"\n    - "../x"\n',
    );
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: headWithBadBudget, "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("ok");
    expect(
      out.trustBase.proposals.some(
        (p: string) => p.includes("protected_paths") && p.includes("../x"),
      ),
    ).toBe(true);
  });

  it("warns under trust-base mode when the base contract itself carries an invalid budget entry, even though the head's copy is fixed", async () => {
    // Discriminating on purpose: the head's contract is the ORIGINAL, valid
    // BASE_CONTRACT (as if the entry had already been fixed there), while the
    // base ref is the broken one. A gate that wrongly validated the head's
    // budget instead of the base's would pass this run for the wrong reason;
    // the base still has to govern it, so the warning must come from the
    // base's copy. 1.7.0 warns rather than blocks
    // (docs/release/stability-policy.md's deprecation rule); 2.0.0 turns this
    // into a blocking reason.
    const baseWithBadBudget = BASE_CONTRACT.replace(
      'budget:\n  protected_paths:\n    - "**/payment/**"\n',
      'budget:\n  protected_paths:\n    - "../x"\n',
    );
    const dir = repo({
      base: { [CONTRACT]: baseWithBadBudget },
      head: { [CONTRACT]: BASE_CONTRACT, "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("ok");
    expect(
      out.warnings.some(
        (w: string) => w.includes("protected_paths") && w.includes("../x") && w.includes("2.0.0"),
      ),
    ).toBe(true);
  });

  it("does not repeat the base's own budget defect as a proposal when the head's copy is unchanged", async () => {
    // The head did not introduce this entry; it inherited it, byte-identical,
    // from the base. The base still governs, and warnings names it, but it is
    // not something THIS pull request is proposing, so the proposal line
    // should not say so a second time.
    const baseWithBadBudget = BASE_CONTRACT.replace(
      'budget:\n  protected_paths:\n    - "**/payment/**"\n',
      'budget:\n  protected_paths:\n    - "../x"\n',
    );
    const dir = repo({
      base: { [CONTRACT]: baseWithBadBudget },
      head: { [CONTRACT]: baseWithBadBudget, "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("ok");
    expect(
      out.warnings.some((w: string) => w.includes("protected_paths") && w.includes("../x")),
    ).toBe(true);
    expect(
      out.trustBase.proposals.some((p: string) => p.includes("proposed budget invalid")),
    ).toBe(false);
  });

  it("does not raise self-approval when the gate is not enforcing a frozen contract", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: FORGED_CONTRACT, "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--no-require-frozen",
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    expect(out.trustBase.selfApproval).toBe(false);
    expect(out.reasons.join(" ")).not.toContain("Self-approval refused");
    expect(out.trustBase.proposals).toContain("contract changed in this pull request");
  });

  it("judges normally and proposes nothing when no control input changed", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.trustBase.proposals).toEqual([]);
    expect(out.trustBase.contractChanged).toBe(false);
    expect(out.trustBase.configChanged).toBe(false);
  });

  it("reports no contract when the base has none, and treats the head's as a proposal", async () => {
    const dir = repo({
      base: {},
      head: { [CONTRACT]: FORGED_CONTRACT, [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.contractFound).toBe(false);
    expect(out.reasons[0]).toContain("No .intent-guard/intent-contract.yaml found");
    expect(out.trustBase.proposals).toContain("contract changed in this pull request");
    // First adoption is not an attack, so it is not named as self-approval.
    expect(out.trustBase.selfApproval).toBe(false);
  });

  it("fails closed with exit 2 when the trust base ref cannot be resolved", async () => {
    const dir = repo({ base: { [CONTRACT]: BASE_CONTRACT }, head: { "docs/usage.md": "x\n" } });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--trust-base", "no-such-ref",
      "--paths", "docs/usage.md",
      "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr).toContain("no-such-ref");
    expect(res.stdout).not.toContain('"status":"ok"');
  });

  it("fails closed with exit 2 on a base config the schema refuses", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT, [CONFIG]: "drift:\n  thresholds:\n    warn: 900\n" },
      head: { "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr).toContain("main:.intent-guard/config.yaml");
  });

  it("refuses a --trust-base value that starts with a dash, by name", async () => {
    const dir = repo({ base: { [CONTRACT]: BASE_CONTRACT }, head: { "docs/usage.md": "x\n" } });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "-Sxyz",
      "--json",
    ]);

    // Explicit, not an accident of rev-parse failing to resolve the value.
    expect(res.code).toBe(2);
    expect(res.stderr).toContain("starts with a dash");
    expect(res.stdout).not.toContain('"status":"ok"');
  });

  it("treats --trust-base with no ref value as a usage error", async () => {
    const dir = repo({ base: { [CONTRACT]: BASE_CONTRACT }, head: { "docs/usage.md": "x\n" } });
    const res = await run("check-cli.js", ["--project", dir, "--trust-base"]);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("Usage: intent-guard check");
  });

  it("prints the proposal on a human-readable run too", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: WIDENED_CONTRACT, "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
    ]);

    expect(res.code).toBe(0);
    expect(`${res.stdout}${res.stderr}`).toContain("contract changed in this pull request");
  });

  it("scores --previous-contract drift with the base ref's config, not the head's", async () => {
    const dir = repo({
      base: {
        [CONTRACT]: TRUST_CURRENT_CONTRACT,
        [CONFIG]: STRICT_COVERAGE_BASE_CONFIG,
        [`.intent-guard/contracts/${TRUST_PREVIOUS_CONTRACT_ID}.yaml`]: TRUST_PREVIOUS_CONTRACT,
      },
      head: { [CONFIG]: LENIENT_COVERAGE_HEAD_CONFIG },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--trust-base", "main",
      "--paths", "src/billing/export.ts",
      "--previous-contract", TRUST_PREVIOUS_CONTRACT_ID,
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    // Under the base ref's strict coverage (0.9), "billing export cleanup
    // notes" against src/billing/export.ts is only a partial match: score
    // stays 0 and the action is proceed. The head's config.yaml (checked
    // out in the working tree) sets coverage low enough (0.1) that the same
    // match would be strong and raise constraint_violation. If check-cli
    // read config from the working tree instead of the trusted base ref for
    // this comparison, this assertion would see the head's lenient result.
    expect(out.crossSessionDrift.previous.categories.constraint_violation).toBe(0);
    expect(out.crossSessionDrift.previous.action).toBe("proceed");
  });
});

/**
 * An UNFROZEN draft on the base branch: no approval block, so the gate does not
 * count it as frozen. Its only lever is the budget, so the verdict below is
 * decided by which tree the budget was read from and by nothing else.
 */
const DRAFT_BASE_CONTRACT = `contract_id: ic-20261208-draft1
version: 1.0.0
original_ask: Add a retry helper to the source tree.
in_scope:
  - Add a retry helper under src
out_of_scope: []
constraints: []
acceptance_criteria:
  - id: ac-1
    description: The retry helper stops after the configured cap
    testable: true
frozen_at: "2026-12-08T00:00:00.000Z"
frozen_by: agent
pivot_log: []
budget:
  allowed_paths:
    - "src/**"
`;

/** The same draft, widened by the pull request to allow its own change. */
const DRAFT_WIDENED_CONTRACT = DRAFT_BASE_CONTRACT.replace('"src/**"', '"**"');

/** A base contract the schema refuses: original_ask is missing. */
const SCHEMA_INVALID_CONTRACT = DRAFT_BASE_CONTRACT.replace(
  "original_ask: Add a retry helper to the source tree.\n",
  "",
);

const INSIDE_FILE = "src/retry.ts";
const OUTSIDE_FILE = "docs/notes.md";

const PAIR = ["--base", "main", "--trust-base", "main", "--no-require-frozen", "--json"];

const PAIR_REQUIRE_FROZEN = PAIR.filter((flag) => flag !== "--no-require-frozen");

/**
 * The base contract is unreadable as a contract; the head repairs it and
 * allows everything. The head's copy is a proposal, so the run must block on
 * the base's, with exit 1 (blocked) and not exit 2 (could not run).
 */
async function expectInvalidBaseContractBlocks(
  baseContract: string,
  flags: string[],
): Promise<void> {
  const dir = repo({
    base: { [CONTRACT]: baseContract },
    head: { [CONTRACT]: DRAFT_WIDENED_CONTRACT, [INSIDE_FILE]: "export const retry = 1;\n" },
  });

  const res = await run("check-cli.js", ["--project", dir, ...flags]);

  expect(res.code).toBe(1);
  const out = JSON.parse(res.stdout);
  expect(out.status).toBe("blocked");
  expect(out.reasons[0].startsWith("Intent contract is invalid")).toBe(true);
  expect(out.skipReason).toBeUndefined();
  expect(out.contractFrozen).toBe(false);
  expect(out.budget).toBeUndefined();
  expect(out.trustBase.baseContractFound).toBe(true);
}

interface BudgetViolationOut {
  rule: string;
  matched: string[];
  message: string;
}

/**
 * The flag pair a caller uses to judge a pull request against a draft brief:
 * --trust-base with --no-require-frozen. The second flag turns off the
 * refusal of a missing or unfrozen contract. It must not change WHICH contract
 * is judged: the base's, and only the base's. Each test here is built so that
 * a gate that fell back to the head's contract would give the other exit code.
 */
describe("intent-guard check --trust-base with --no-require-frozen", { timeout: 60_000 }, () => {
  it("passes a change inside the unfrozen base contract's allowed paths", async () => {
    const dir = repo({
      base: { [CONTRACT]: DRAFT_BASE_CONTRACT },
      head: { [INSIDE_FILE]: "export const retry = 1;\n" },
    });

    const res = await run("check-cli.js", ["--project", dir, ...PAIR]);

    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("ok");
    expect(out.reasons).toEqual([]);
    // Judged, not skipped: the draft was found, scored, and is not frozen.
    expect(out.skipReason).toBeUndefined();
    expect(out.contractFound).toBe(true);
    expect(out.contractFrozen).toBe(false);
    expect(out.budget.action).toBe("ok");
    expect(out.budget.violations).toEqual([]);
    expect(out.trustBase.ref).toBe("main");
    expect(out.trustBase.baseContractFound).toBe(true);
    expect(out.trustBase.proposals).toEqual([]);
  });

  it("blocks a change outside the unfrozen base contract's allowed paths, naming the file", async () => {
    const dir = repo({
      base: { [CONTRACT]: DRAFT_BASE_CONTRACT },
      head: { [INSIDE_FILE]: "export const retry = 1;\n", [OUTSIDE_FILE]: "notes\n" },
    });

    const res = await run("check-cli.js", ["--project", dir, ...PAIR]);

    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("blocked");
    expect(out.contractFrozen).toBe(false);
    const violation = out.budget.violations.find(
      (v: BudgetViolationOut) => v.rule === "allowed_paths",
    );
    expect(violation.matched).toEqual([OUTSIDE_FILE]);
    expect(out.reasons).toContain(
      `Budget soft_block: Changed path(s) outside allowed_paths: ${OUTSIDE_FILE}`,
    );
    expect(out.reasons.join(" ")).not.toContain("not frozen");
  });

  it("judges by the base draft when the head widens the draft to allow its own change", async () => {
    const dir = repo({
      base: { [CONTRACT]: DRAFT_BASE_CONTRACT },
      head: { [CONTRACT]: DRAFT_WIDENED_CONTRACT, [OUTSIDE_FILE]: "notes\n" },
    });

    const res = await run("check-cli.js", ["--project", dir, ...PAIR]);

    // The head's own contract allows "**", so a gate that read it would pass.
    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("blocked");
    const violation = out.budget.violations.find(
      (v: BudgetViolationOut) => v.rule === "allowed_paths",
    );
    expect(violation.matched).toEqual([CONTRACT, OUTSIDE_FILE]);
    expect(out.trustBase.contractChanged).toBe(true);
    expect(out.trustBase.proposals).toContain("contract changed in this pull request");
  });

  it("passes the same widened head without --trust-base, which is the hole the flag closes", async () => {
    const dir = repo({
      base: { [CONTRACT]: DRAFT_BASE_CONTRACT },
      head: { [CONTRACT]: DRAFT_WIDENED_CONTRACT, [OUTSIDE_FILE]: "notes\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--base", "main",
      "--no-require-frozen",
      "--json",
    ]);

    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).budget.violations).toEqual([]);
  });

  it("does not judge a head-only unfrozen contract when the base has none, and says it skipped", async () => {
    const dir = repo({
      base: {},
      // The head's own draft allows only src/**, and the change is outside it:
      // a gate that judged the head's contract would block here.
      head: { [CONTRACT]: DRAFT_BASE_CONTRACT, [OUTSIDE_FILE]: "notes\n" },
    });

    const res = await run("check-cli.js", ["--project", dir, ...PAIR]);

    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.status).toBe("ok");
    expect(typeof out.skipReason).toBe("string");
    expect(out.skipReason.length).toBeGreaterThan(0);
    expect(out.contractFound).toBe(false);
    expect(out.contractFrozen).toBe(false);
    expect(out.reasons).toEqual([]);
    expect(out.budget).toBeUndefined();
    expect(out.drift).toBeUndefined();
    expect(out.trustBase.baseContractFound).toBe(false);
    expect(out.trustBase.proposals).toContain("contract changed in this pull request");
  });

  it("fails closed on an empty base contract, never falling back to the head's valid one", async () => {
    await expectInvalidBaseContractBlocks("", PAIR);
  });

  it("fails closed on a schema-invalid base contract, never falling back to the head's valid one", async () => {
    await expectInvalidBaseContractBlocks(SCHEMA_INVALID_CONTRACT, PAIR);
  });

  it("fails closed on an empty base contract with the frozen requirement on as well", async () => {
    await expectInvalidBaseContractBlocks("", PAIR_REQUIRE_FROZEN);
  });

  it("fails closed on a schema-invalid base contract with the frozen requirement on as well", async () => {
    await expectInvalidBaseContractBlocks(SCHEMA_INVALID_CONTRACT, PAIR_REQUIRE_FROZEN);
  });
});

/**
 * A path in the tree that is spelled like "REF:./PATH" must not change what a
 * trusted read returns. Git reads "git show main:./x" as either a revision or
 * a file name, and when a file of that exact name exists it refuses with
 * "ambiguous argument". Every revision-taking git call here therefore ends
 * its revisions with "--", and a control file that ls-tree lists but that
 * cannot be read is could-not-run, never empty text.
 */
describe("a file named like a revision does not change a trusted read", { timeout: 60_000 }, () => {
  it("reads the base config, not the defaults, when the head adds a file named after it", async () => {
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: {
        "main:./.intent-guard/config.yaml": "junk\n",
        [OUT_OF_SCOPE_FILE]: "export const x = 1;\n",
      },
    });

    const res = await run("check-cli.js", [
      "--project", dir, "--base", "main", "--trust-base", "main", "--json",
    ]);

    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    // The base bands hard-block at 4 and the change scores 12; the defaults
    // would call the same 12 "proceed".
    expect(out.drift.action).toBe("hard_block");
    expect(out.trustBase.configChanged).toBe(false);
    expect(out.trustBase.proposals).toEqual([]);
  });

  it("reads the base contract when the head adds a file named after it", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: {
        "main:./.intent-guard/intent-contract.yaml": "junk\n",
        [OUT_OF_SCOPE_FILE]: "export const x = 1;\n",
      },
    });

    const res = await run("check-cli.js", [
      "--project", dir, "--base", "main", "--trust-base", "main", "--json",
    ]);

    expect(res.code).toBe(1);
    const out = JSON.parse(res.stdout);
    expect(out.trustBase.contractChanged).toBe(false);
    expect(out.trustBase.selfApproval).toBe(false);
    expect(out.trustBase.proposals).toEqual([]);
    expect(out.budget.action).toBe("hard_block");
    expect(JSON.stringify(out.budget)).toContain(OUT_OF_SCOPE_FILE);
  });

  it("reads the head control files when the head adds files named after them", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: {
        "HEAD:./.intent-guard/intent-contract.yaml": "junk\n",
        "HEAD:./.intent-guard/config.yaml": "junk\n",
        "docs/usage.md": "usage\n",
      },
    });

    const res = await run("check-cli.js", [
      "--project", dir, "--base", "main", "--trust-base", "main", "--json",
    ]);

    expect(res.code).toBe(0);
    const out = JSON.parse(res.stdout);
    expect(out.trustBase.contractChanged).toBe(false);
    expect(out.trustBase.configChanged).toBe(false);
    expect(out.trustBase.selfApproval).toBe(false);
    expect(out.trustBase.proposals).toEqual([]);
  });

  it("reads an archived contract at the base when the head adds a file named after it", async () => {
    const archived = `.intent-guard/contracts/${TRUST_PREVIOUS_CONTRACT_ID}.yaml`;
    const dir = repo({
      base: {
        [CONTRACT]: TRUST_CURRENT_CONTRACT,
        [CONFIG]: STRICT_COVERAGE_BASE_CONFIG,
        [archived]: TRUST_PREVIOUS_CONTRACT,
      },
      head: { [`main:./${archived}`]: "junk\n" },
    });

    const res = await run("check-cli.js", [
      "--project", dir,
      "--trust-base", "main",
      "--paths", "src/billing/export.ts",
      "--previous-contract", TRUST_PREVIOUS_CONTRACT_ID,
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    expect(out.crossSessionDrift).not.toBeNull();
    expect(out.crossSessionDrift.previous_contract_id).toBe(TRUST_PREVIOUS_CONTRACT_ID);
  });

  it("is could-not-run when a control file is listed at the base but cannot be read", async () => {
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: { [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
    });
    // The tree still names the blob, so ls-tree lists it, but the object is
    // gone, so the read fails. Empty text here would mean the defaults.
    const blob = execFileSync("git", ["rev-parse", `main:${CONFIG}`], {
      cwd: dir,
      encoding: "utf8",
    }).trim();
    unlinkSync(join(dir, ".git", "objects", blob.slice(0, 2), blob.slice(2)));

    const res = await run("check-cli.js", [
      "--project", dir, "--base", "main", "--trust-base", "main", "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr).toContain(CONFIG);
    expect(res.stderr).toContain("Nothing was checked");
    expect(res.stdout).not.toContain('"status":"ok"');
  });

  it("is could-not-run when the base tree cannot be listed at all", async () => {
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: { [OUT_OF_SCOPE_FILE]: "export const x = 1;\n" },
    });
    // The base commit still resolves, but its root tree is gone, so ls-tree
    // fails. That is not "the base carries no config".
    const tree = execFileSync("git", ["rev-parse", "main^{tree}"], {
      cwd: dir,
      encoding: "utf8",
    }).trim();
    unlinkSync(join(dir, ".git", "objects", tree.slice(0, 2), tree.slice(2)));

    const res = await run("check-cli.js", [
      "--project", dir, "--trust-base", "main", "--paths", OUT_OF_SCOPE_FILE, "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr).toContain("Nothing was checked");
    expect(res.stdout).not.toContain('"status"');
  });
});

describe("intent-guard report --trust-base", { timeout: 60_000 }, () => {
  it("summarises the base contract, not the head's", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONTRACT]: FORGED_CONTRACT, "docs/usage.md": "usage\n" },
    });

    const res = await run("report-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
      "--json",
    ]);

    const out = JSON.parse(res.stdout);
    expect(out.contract.approved_by).toBe("alice");
    expect(out.contract.out_of_scope).toContain("Changes to the payment module");
    expect(out.gate.trustBase.proposals).toContain("contract changed in this pull request");
  });

  it("prints the proposal in the markdown report", async () => {
    const dir = repo({
      base: { [CONTRACT]: BASE_CONTRACT },
      head: { [CONFIG]: RELAXED_HEAD_CONFIG, "docs/usage.md": "usage\n" },
    });

    const res = await run("report-cli.js", [
      "--project", dir,
      "--base", "main",
      "--trust-base", "main",
    ]);

    expect(res.stdout).toContain("config changed in this pull request");
    expect(res.stdout).toContain("Pull-request mode");
  });

  it("fails closed with exit 2 when the trust base ref cannot be resolved", async () => {
    const dir = repo({ base: { [CONTRACT]: BASE_CONTRACT }, head: { "docs/usage.md": "x\n" } });

    const res = await run("report-cli.js", [
      "--project", dir,
      "--trust-base", "ghost-branch",
      "--paths", "docs/usage.md",
      "--json",
    ]);

    expect(res.code).toBe(2);
    expect(res.stderr).toContain("ghost-branch");
  });
});

describe("intent-guard drift --trust-base", { timeout: 60_000 }, () => {
  it("scores with the base ref's thresholds, not the head's", async () => {
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: { [CONFIG]: RELAXED_HEAD_CONFIG, "docs/usage.md": "usage\n" },
    });

    const withTrust = await run("drift-cli.js", [
      "--project", dir,
      "--contract", join(dir, CONTRACT),
      "--trust-base", "main",
      "--paths", OUT_OF_SCOPE_FILE,
    ]);
    expect(JSON.parse(withTrust.stdout).action).toBe("hard_block");

    const withoutTrust = await run("drift-cli.js", [
      "--project", dir,
      "--contract", join(dir, CONTRACT),
      "--paths", OUT_OF_SCOPE_FILE,
    ]);
    expect(JSON.parse(withoutTrust.stdout).action).toBe("proceed");
  });
});

// A MISTYPED FLAG MUST NOT QUIETLY BECOME A WEAKER RUN.
//
// The argv loops in these CLIs are an if/else-if chain with no trailing else,
// so an unrecognised argument was dropped without a word. That is a fail-OPEN,
// and the pair of assertions above measures exactly what it costs:
// `--trust-base` gives hard_block, no `--trust-base` gives proceed. So
// `--trust-bse` scored the head's own relaxed thresholds and reported proceed,
// while the workflow that asked for pull-request mode looked like it had it.
//
// Same family as the vault-guard defect of 2026-09-16, in the opposite
// direction: that one failed closed and shouted, this one failed open and said
// nothing. `--base` and `--trust-base` already refuse a MISSING value, so the
// parser had a refusal path and simply never reached it for an unknown name.
describe("mistyped flags are refused, not ignored", { timeout: 60_000 }, () => {
  it("refuses a misspelled --trust-base instead of silently dropping the mode", async () => {
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: { [CONFIG]: RELAXED_HEAD_CONFIG, "docs/usage.md": "usage\n" },
    });

    const typo = await run("drift-cli.js", [
      "--project", dir,
      "--contract", join(dir, CONTRACT),
      "--trust-bse", "main",
      "--paths", OUT_OF_SCOPE_FILE,
    ]);

    expect(typo.code).not.toBe(0);
    expect(typo.stderr).toContain("--trust-bse");
    // The tell that this is the fail-open rather than an unrelated error: the
    // old behaviour produced a clean, successful, WEAKER verdict.
    expect(typo.stdout).not.toContain("proceed");
  });

  it("refuses an unknown flag on check as well", async () => {
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: { "docs/usage.md": "usage\n" },
    });

    const res = await run("check-cli.js", ["--project", dir, "--truts-base", "main"]);
    expect(res.code).not.toBe(0);
    expect(res.stderr).toContain("--truts-base");
  });

  it("still accepts every documented flag", async () => {
    // The refusal must not catch a real flag. If this goes red the guard is too
    // broad, which breaks consumers rather than protecting them.
    const dir = repo({
      base: { [CONTRACT]: MEDIUM_CONSTRAINT_CONTRACT, [CONFIG]: STRICT_BASE_CONFIG },
      head: { [CONFIG]: RELAXED_HEAD_CONFIG, "docs/usage.md": "usage\n" },
    });

    const ok = await run("drift-cli.js", [
      "--project", dir,
      "--contract", join(dir, CONTRACT),
      "--trust-base", "main",
      "--paths", OUT_OF_SCOPE_FILE,
    ]);
    expect(ok.code).toBe(0);
    expect(JSON.parse(ok.stdout).action).toBe("hard_block");
  });
});
