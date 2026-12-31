/**
 * One rule for naming the base, used by --trust-base and --base alike.
 *
 * A run is given a NAME (origin/main) and has to judge against a COMMIT. git's
 * own lookup tries the git directory, tags, branches, remote branches and
 * shortened commit ids in turn, so what a name means there depends on which
 * other refs exist. This file accepts a closed list of names, each of which
 * can mean one thing only, and refuses the rest with exit 2.
 *
 * Each flag is resolved once, before anything else is read. After that only
 * the commit id reaches git; the name is kept for messages, reports and JSON.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { refuseCommittedRepository } from "./committed-repository.js";
import { gitSpawnEnv } from "./git-env.js";
import { judgedProjectNote, linkedProjectIssue } from "./project-path.js";

/**
 * Configuration set on the command line of every git call. The command line
 * outranks every file and variable git reads configuration from. A replace ref
 * stands in for another object, and a commit-graph file holds parents of its
 * own; neither is recorded by a commit. safe.bareRepository=explicit stops git
 * from taking a directory of ordinary files for a repository; git before 2.38
 * does not know it, and committed-repository.ts covers those.
 */
export const GIT_PINS: readonly string[] = [
  "-c",
  "core.useReplaceRefs=false",
  "-c",
  "core.commitGraph=false",
  "-c",
  "safe.bareRepository=explicit",
];

/**
 * A base this tool cannot judge against, described for a user. Every CLI
 * entry point catches this class, prints the one line, and exits 2.
 */
export class TrustBaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TrustBaseError";
  }
}

/** A commit id with the name the run was given for it. */
export interface NamedCommit {
  /** The name the run was given, for messages, reports and JSON. */
  name: string;
  /** The full commit id. The only one of the two that reaches git. */
  commit: string;
}

/** The base of one run, resolved once. */
export interface ResolvedBase extends NamedCommit {
  /** The full ref name the name stood for, or null for an id or HEAD. */
  refName: string | null;
  /** The commit id HEAD was at when the base was resolved. */
  head: string;
  /** Set when the base is HEAD itself, or another commit with HEAD's tree. */
  sameAsHead: "commit" | "tree" | null;
  /** Set for a --base in a shallow repository: history, and with it a merge base, may be missing. */
  shallow?: boolean;
}

/** Which flag a name came from; only the wording and the HEAD rule differ. */
type BaseFlag = "--trust-base" | "--base";

export interface GitOutcome {
  ok: boolean;
  status: number | null;
  stdout: string;
  /** The first line git wrote to stderr, or the reason it did not run. */
  reason: string;
}

const GIT_MAX_BUFFER = 32 * 1024 * 1024;

/** One read-only git call with the pinned configuration and environment. */
export function runBaseGit(cwd: string, args: string[]): GitOutcome {
  const env = gitSpawnEnv();
  refuseCommittedRepository(cwd, env);
  const result = spawnSync("git", [...GIT_PINS, ...args], {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: GIT_MAX_BUFFER,
  });
  const firstLine = (result.stderr ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return {
    ok: result.error === undefined && result.status === 0,
    status: result.status,
    stdout: result.stdout ?? "",
    reason: firstLine ?? result.error?.message ?? `git exited ${result.status}`,
  };
}

/** A full object id, SHA-1 or SHA-256. */
const FULL_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i;

/** What may follow the name: parent steps and a peel to a commit, in any number. */
const ACCEPTED_SUFFIX = /^(?:~\d*|\^\d*|\^\{commit\})*$/;

const PASS_A_FULL_NAME =
  "Pass the full ref name (for example refs/remotes/origin/main) or the full commit id.";

/** The name as a message shows it: on one line, whatever is in it. */
function shown(ref: string): string {
  return ref.replace(
    /\p{Cc}/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function refuse(flag: BaseFlag, ref: string, why: string): TrustBaseError {
  const role = flag === "--trust-base" ? "the trust base" : "the base";
  return new TrustBaseError(
    `intent-guard: refusing "${shown(ref)}" as ${role}: ${why} Nothing was checked.`,
  );
}

function cannot(flag: BaseFlag, ref: string, why: string): TrustBaseError {
  const what =
    flag === "--trust-base"
      ? "cannot read control inputs from base ref"
      : "cannot list paths changed since base ref";
  return new TrustBaseError(`intent-guard: ${what} "${shown(ref)}": ${why}`);
}

/** What a rev resolves to, or null when it does not resolve here. */
function resolve(cwd: string, rev: string, kind: "commit" | "tree"): string | null {
  const out = runBaseGit(cwd, ["rev-parse", "--verify", "--quiet", `${rev}^{${kind}}`]);
  return out.ok ? out.stdout.trim() : null;
}

interface ListedRef {
  refName: string;
  oid: string;
  /** The ref this one points at, or empty when it is not a symbolic ref. */
  symref: string;
}

/**
 * Those of the full ref names in `wanted` that exist, spelled exactly so.
 *
 * From the listing, never by looking a name up. Throws when git cannot list,
 * which is not the same as no such ref.
 */
function listRefs(cwd: string, flag: BaseFlag, ref: string, wanted: string[]): ListedRef[] {
  const out = runBaseGit(cwd, [
    "for-each-ref",
    "--format=%(objectname) %(refname) %(symref)",
    ...wanted,
  ]);
  if (!out.ok) {
    throw cannot(
      flag,
      ref,
      `git could not list the refs of this repository (${out.reason}). Nothing was checked.`,
    );
  }
  const found: ListedRef[] = [];
  for (const line of out.stdout.split("\n")) {
    const [oid, refName, symref = ""] = line.split(" ");
    // A pattern also matches refs below it (refs/heads/a matches refs/heads/a/b).
    if (oid && refName && wanted.includes(refName)) found.push({ refName, oid, symref });
  }
  return found;
}

/**
 * The commit HEAD is at, or null when there is none. Not a plain lookup of
 * "HEAD": before the first commit that falls through to a tag of that name.
 * `failure` is set when git could not read HEAD at all.
 *
 * The ref HEAD points at is read by its full name, not looked for in the
 * listing. On a disk that ignores case HEAD can say refs/heads/Feature where
 * the listing says refs/heads/feature, and the checkout is a valid one.
 */
function readHead(cwd: string): { commit: string | null; detached: boolean; failure?: string } {
  const branch = runBaseGit(cwd, ["symbolic-ref", "-q", "HEAD"]);
  if (branch.ok) {
    const target = runBaseGit(cwd, ["show-ref", "--verify", "--hash", branch.stdout.trim()]);
    const commit = target.ok ? resolve(cwd, target.stdout.trim(), "commit") : null;
    return { commit, detached: false };
  }
  // Exit 1 is git's answer for "HEAD is detached"; anything else is a failure.
  if (branch.status === 1) return { commit: resolve(cwd, "HEAD", "commit"), detached: true };
  return { commit: null, detached: false, failure: branch.reason };
}

/**
 * What the index is compared with for --staged: the commit HEAD is at, or the
 * empty tree before the first commit, where every staged path is new.
 */
export function stagedBase(cwd: string): string {
  const head = readHead(cwd);
  if (head.commit !== null) return head.commit;
  // Asked for rather than written down, so it is right for SHA-256 too. The
  // child's stdin is empty.
  const empty =
    head.failure === undefined && !head.detached
      ? runBaseGit(cwd, ["hash-object", "-t", "tree", "--stdin"])
      : null;
  if (empty?.ok) return empty.stdout.trim();
  throw new TrustBaseError(
    "intent-guard: cannot list staged paths (--staged): git could not read HEAD" +
      `${head.failure ? ` (${head.failure})` : ""}. Nothing was checked.`,
  );
}

/** The head commit of a run with a base, which cannot do without one. */
function headCommit(cwd: string, flag: BaseFlag, ref: string): string {
  const { commit: head, failure } = readHead(cwd);
  if (failure !== undefined) {
    throw cannot(flag, ref, `git could not read HEAD (${failure}). Nothing was checked.`);
  }
  if (head === null) {
    // Without a head commit the base cannot be compared with it, so this is
    // could-not-run, never a quiet downgrade to trusting the head.
    throw new TrustBaseError(
      `intent-guard: cannot resolve HEAD to compare against base ref "${shown(ref)}": ` +
        "this repository has no commit at HEAD, and the run needs both a base " +
        "commit and a head commit. Nothing was checked.",
    );
  }
  return head;
}

/** `refs/remotes/<remote>/HEAD` as a plain ref is a branch somebody named HEAD. */
function refusePlainRemoteHead(flag: BaseFlag, ref: string, found: ListedRef): void {
  if (/^refs\/remotes\/.+\/HEAD$/.test(found.refName) && found.symref === "") {
    throw refuse(
      flag,
      ref,
      `${found.refName} is not a symbolic ref, so it is a branch named HEAD and not the ` +
        `default branch. ${PASS_A_FULL_NAME}`,
    );
  }
}

/**
 * The object the name part stands for and the ref it came from, or null when
 * there is no such thing. What is accepted is listed here; everything else is
 * refused.
 */
function resolveName(
  cwd: string,
  flag: BaseFlag,
  ref: string,
  name: string,
  head: string,
): { oid: string; refName: string | null } | null {
  if (name === "HEAD") return { oid: head, refName: null };

  if (FULL_OBJECT_ID.test(name)) {
    // The other length is not an id here, and git would look it up as a name.
    if (name.length !== head.length) {
      throw refuse(
        flag,
        ref,
        `it has ${name.length} digits, and commit ids in this repository have ${head.length}. ` +
          PASS_A_FULL_NAME,
      );
    }
    return { oid: name.toLowerCase(), refName: null };
  }

  if (name.startsWith("refs/")) {
    const [exact] = listRefs(cwd, flag, ref, [name]);
    if (exact === undefined) return null;
    refusePlainRemoteHead(flag, ref, exact);
    return { oid: exact.oid, refName: exact.refName };
  }

  // Before any ref is listed: a branch may carry any of these names, and must
  // not be what they mean.
  if (name === "@") {
    throw refuse(
      flag,
      ref,
      "git reads it as another way to write HEAD. Pass HEAD, with a parent step such as HEAD~1.",
    );
  }
  if (/^[A-Z0-9_]*_HEAD$/.test(name) || /^(?:heads|tags|remotes)\//.test(name)) {
    throw refuse(
      flag,
      ref,
      `git looks for "${name}" in more than one place. ${PASS_A_FULL_NAME}`,
    );
  }
  const remoteList = runBaseGit(cwd, ["remote"]);
  if (!remoteList.ok) {
    throw cannot(
      flag,
      ref,
      `git could not list the remotes of this repository (${remoteList.reason}). Nothing was checked.`,
    );
  }
  const remotes = remoteList.stdout.split("\n").filter((remote) => remote.length > 0);
  if (remotes.includes(name)) {
    throw refuse(
      flag,
      ref,
      `it is the name of a remote, not of a branch. ${PASS_A_FULL_NAME}`,
    );
  }

  const found = listRefs(cwd, flag, ref, [
    `refs/heads/${name}`,
    `refs/remotes/${name}`,
    `refs/tags/${name}`,
  ]);
  if (found.length > 1) {
    throw refuse(
      flag,
      ref,
      `the name is ambiguous in this repository. It matches ${found.length} refs ` +
        `(${found.map((f) => f.refName).join(", ")}), and git picks between them by namespace ` +
        `order, not by which one is the base branch. ${PASS_A_FULL_NAME}`,
    );
  }
  // origin/ is how a remote branch is written whether or not a remote of that
  // name is configured.
  const remotePrefixes = [...new Set([...remotes, "origin"])];
  const [only] = found;
  if (only === undefined) {
    const candidates = remotePrefixes.map((remote) => `refs/remotes/${remote}/${name}`);
    const [remoteBranch] = listRefs(cwd, flag, ref, candidates);
    if (remoteBranch === undefined) return null;
    throw refuse(
      flag,
      ref,
      "it does not resolve to a commit in this repository: no local branch has the name. " +
        `If you mean the remote branch, pass ${remoteBranch.refName}.`,
    );
  }
  const notFetched =
    "In CI, fetch the base branch (actions/checkout with fetch-depth: 0). " +
    `If that is the one you mean, pass ${only.refName}.`;
  if (only.refName.startsWith("refs/tags/")) {
    throw refuse(
      flag,
      ref,
      `the only match is the tag ${only.refName}, and a tag can stand in for a branch that ` +
        `was not fetched. ${notFetched}`,
    );
  }
  const likeRemote = remotePrefixes.some((remote) => name.startsWith(`${remote}/`));
  if (only.refName.startsWith("refs/heads/") && likeRemote) {
    throw refuse(
      flag,
      ref,
      "it is written like a remote branch, and the only match is the local branch " +
        `${only.refName}. ${notFetched}`,
    );
  }
  refusePlainRemoteHead(flag, ref, only);
  return { oid: only.oid, refName: only.refName };
}

/** The spellings refused before git is asked anything, then name and suffix. */
function splitName(flag: BaseFlag, ref: string): { name: string; suffix: string } {
  if (ref.startsWith("-")) {
    throw refuse(
      flag,
      ref,
      "it starts with a dash, so git would read it as an option rather than a revision. " +
        PASS_A_FULL_NAME,
    );
  }
  if (ref.includes(":")) {
    throw refuse(
      flag,
      ref,
      "a revision with a colon names a path or a commit-message search, not a base " +
        `commit. ${PASS_A_FULL_NAME}`,
    );
  }
  const cut = ref.search(/[\^~]/);
  const name = cut === -1 ? ref : ref.slice(0, cut);
  const suffix = cut === -1 ? "" : ref.slice(cut);
  if (name === "" || /[\s\p{Cc}\\]|\.\.|@\{/u.test(ref) || !ACCEPTED_SUFFIX.test(suffix)) {
    throw refuse(
      flag,
      ref,
      "it is not a branch, a full ref name or a full commit id, with at most parent " +
        `steps such as ~1 after it. ${PASS_A_FULL_NAME}`,
    );
  }
  return { name, suffix };
}

function resolveBase(cwd: string, flag: BaseFlag, ref: string, knownHead?: string): ResolvedBase {
  const { name, suffix } = splitName(flag, ref);
  const head = knownHead ?? headCommit(cwd, flag, ref);
  const named = resolveName(cwd, flag, ref, name, head);
  // The suffix goes on the object id, never on the name.
  const commit = named === null ? null : resolve(cwd, `${named.oid}${suffix}`, "commit");
  if (named === null || commit === null) {
    throw cannot(
      flag,
      ref,
      "it does not resolve to a commit in this repository. Nothing was checked. In CI, " +
        "fetch the base branch (actions/checkout with fetch-depth: 0) before " +
        "running the gate. A shortened commit id is not accepted: pass the full one.",
    );
  }
  let sameAsHead: ResolvedBase["sameAsHead"] = null;
  if (commit === head) {
    sameAsHead = "commit";
  } else {
    // By commit id on both sides: the names are not looked up again.
    const baseTree = resolve(cwd, commit, "tree");
    const headTree = resolve(cwd, head, "tree");
    if (baseTree === null || headTree === null) {
      throw cannot(
        flag,
        ref,
        "git could not read the tree of the base commit or of HEAD. Nothing was checked.",
      );
    }
    if (baseTree === headTree) sameAsHead = "tree";
  }
  return { name: ref, commit, refName: named.refName, head, sameAsHead };
}

/**
 * Refuse a base that is the commit being judged, or that carries its tree.
 *
 * As the trust base, such a commit puts every control input back in the tree
 * under judgment while the run still reports pull-request mode as on. A
 * workflow passing `${{ github.sha }}` gets exactly this: on a pull_request event
 * with the default checkout that is the merge commit, which is HEAD. As the
 * --base of a pull-request run it leaves no committed change to judge.
 *
 * Trees as well as commits, because two commits can carry one tree: what
 * GitHub publishes as refs/pull/N/merge has the head branch's tree whenever
 * the base has not moved since the fork. Merging the base into the branch
 * changes the head's tree, so a pull request that does that is judged
 * normally.
 *
 * A branch with no commits ahead of its base resolves to the same commit and
 * is refused too. It has nothing in it for the gate to judge either way.
 */
function refuseHead(flag: BaseFlag, base: ResolvedBase): void {
  if (base.sameAsHead === null) return;
  const effect =
    flag === "--trust-base"
      ? "every control input would come from the tree being judged"
      : "a pull-request run would have no committed change to judge";
  if (base.sameAsHead === "commit") {
    throw refuse(
      flag,
      base.name,
      `it resolves to ${base.head}, the same commit as HEAD, so ${effect} ` +
        (flag === "--trust-base"
          ? "and pull-request mode would be off while still reporting as on. "
          : "while still reporting on one. ") +
        "Pass the base branch (for example refs/remotes/origin/main), not the head commit: " +
        "on a pull_request event github.sha is the merge commit, which is HEAD.",
    );
  }
  throw refuse(
    flag,
    base.name,
    `it is a different commit from HEAD but carries an identical tree, so ${effect}. ` +
      "A pull request's merge ref looks exactly like this when the base has not moved. " +
      "Pass the base branch (for example refs/remotes/origin/main), not the head or merge commit.",
  );
}

/**
 * Refuse a project directory that the change could have pointed elsewhere: one
 * reached through a link in a checkout, and one that is a submodule. Either
 * way the contract, the base and the change list would be another project's.
 */
function refuseMovedProject(projectRoot: string): void {
  const refuseProject = (why: string): TrustBaseError =>
    new TrustBaseError(
      `intent-guard: refusing the project directory ${JSON.stringify(projectRoot)} with --trust-base: ` +
        `${why} Nothing was checked.`,
    );
  const linked = linkedProjectIssue(projectRoot);
  if (linked !== null) throw refuseProject(linked);

  const ask = (question: string): string => {
    const out = runBaseGit(projectRoot, ["rev-parse", question]);
    if (!out.ok) {
      throw refuseProject(`git could not say which repository it is in (${out.reason}).`);
    }
    return out.stdout.replace(/\r?\n$/, "");
  };
  // git answers the last question from the directory above the checkout, so
  // that one has to be in a real repository too. A linked worktree has no
  // superproject by where it sits, and may sit in a bare repository.
  const top = ask("--show-toplevel");
  const gitDir = ask("--absolute-git-dir");
  if (!existsSync(join(gitDir, "commondir"))) {
    refuseCommittedRepository(dirname(top), gitSpawnEnv());
  }
  // Where git keeps a submodule's git directory says so too, also when the
  // outer index no longer lists it. A .git in a parent directory does not: a
  // clone or a worktree kept inside a checkout is ordinary.
  const kept = /[\\/]\.git[\\/]modules[\\/]/.test(gitDir);
  if (ask("--show-superproject-working-tree") !== "" || kept) {
    throw refuseProject(
      "it is a submodule, and the change being judged can point a submodule at any repository. " +
        "Run intent-guard in that repository's own pull requests.",
    );
  }
  // stderr, so stdout and --json output stay as they are.
  const note = judgedProjectNote(projectRoot, top);
  if (note !== null) process.stderr.write(`${note}\n`);
}

/**
 * The trust base, resolved once, and refused when it is HEAD or has HEAD's
 * tree. A base that is already resolved is not looked up again.
 */
export function resolveTrustBase(projectRoot: string, ref: string | ResolvedBase): ResolvedBase {
  if (typeof ref !== "string") {
    refuseHead("--trust-base", ref);
    return ref;
  }
  // The spelling first: it needs no repository.
  splitName("--trust-base", ref);
  refuseMovedProject(projectRoot);
  const base = resolveBase(projectRoot, "--trust-base", ref);
  refuseHead("--trust-base", base);
  return base;
}

/**
 * Whether history is cut off here. A diff from the merge base then starts at
 * the newest one still present, which can be older or newer than the real one.
 */
function isShallow(cwd: string, ref: string): boolean {
  const out = runBaseGit(cwd, ["rev-parse", "--is-shallow-repository"]);
  const answer = out.stdout.trim();
  if (!out.ok || (answer !== "true" && answer !== "false")) {
    throw cannot(
      "--base",
      ref,
      `git could not say whether this repository is shallow (${out.reason}). Nothing was checked.`,
    );
  }
  return answer === "true";
}

/** The --base of a run without --trust-base, resolved once. It may be HEAD. */
export function resolveDiffBase(projectRoot: string, ref: string | ResolvedBase): ResolvedBase {
  if (typeof ref !== "string") return ref;
  const base = resolveBase(projectRoot, "--base", ref);
  return { ...base, shallow: isShallow(projectRoot, ref) };
}

/**
 * Both flags of one run, each resolved once and against one HEAD. An absent
 * flag is undefined; an empty string is a name, and is refused.
 *
 * With --trust-base the --base follows the same HEAD rule. One name given to
 * both flags is one lookup, so the two can never be two commits.
 */
export function resolveRunBases(
  projectRoot: string,
  names: { base?: string; trustBase?: string },
): { base?: ResolvedBase; trustBase?: ResolvedBase } {
  const trustBase =
    names.trustBase === undefined ? undefined : resolveTrustBase(projectRoot, names.trustBase);
  if (names.base === undefined) return { trustBase };
  if (trustBase === undefined) return { base: resolveDiffBase(projectRoot, names.base) };
  let base = trustBase;
  if (names.base !== names.trustBase) {
    base = resolveBase(projectRoot, "--base", names.base, trustBase.head);
    refuseHead("--base", base);
  }
  if (isShallow(projectRoot, names.base)) {
    throw cannot(
      "--base",
      names.base,
      "this repository is shallow, so the merge base may be missing and the list of changed " +
        "paths incomplete. Fetch the whole history (actions/checkout with fetch-depth: 0). " +
        "Nothing was checked.",
    );
  }
  return { base, trustBase };
}

/**
 * What a run says on stderr when --base alone is HEAD or has HEAD's tree, or
 * when the repository is shallow: one line for each, or null. Allowed, because
 * a session that has committed nothing is judged that way, but never silent.
 */
export function diffBaseNote(base: ResolvedBase): string | null {
  const lines: string[] = [];
  if (base.sameAsHead === "commit") {
    lines.push(
      `intent-guard: --base "${shown(base.name)}" is the same commit as HEAD, so no committed change is listed.`,
    );
  } else if (base.sameAsHead === "tree") {
    lines.push(`intent-guard: --base "${shown(base.name)}" is another commit with the same tree as HEAD.`);
  }
  if (base.shallow === true) {
    lines.push(
      "intent-guard: this repository is shallow, so the list of paths changed since " +
        `"${shown(base.name)}" may be incomplete. Fetch the whole history to be sure of it.`,
    );
  }
  return lines.length === 0 ? null : lines.join("\n");
}

/**
 * A name turned into a commit id with no comparison to HEAD, for the exported
 * readers that take one ref on its own.
 */
export function namedCommit(projectRoot: string, ref: string | NamedCommit): NamedCommit {
  return typeof ref === "string" ? resolveBase(projectRoot, "--trust-base", ref) : ref;
}
