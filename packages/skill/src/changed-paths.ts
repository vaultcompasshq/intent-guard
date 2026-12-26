/**
 * Shared changed-path collection for the gate CLIs (`check` and `report`).
 *
 * Both commands feed the same gate, so they must see the same paths for the
 * same flags. Keeping the collection here is the only way to guarantee that:
 * the two CLIs used to carry their own copy of the staged helper and were
 * already one edit away from disagreeing.
 */

import { isUtf8 } from "node:buffer";
import { execFileSync } from "node:child_process";
import {
  GIT_PINS,
  TrustBaseError,
  gitSpawnEnv,
  refuseCommittedRepository,
  resolveDiffBase,
  stagedBase,
  type ResolvedBase,
} from "@vaultcompass/intent-guard-core";

export interface ChangedPathOptions {
  projectRoot: string;
  /** Paths named explicitly with --paths. */
  paths: string[];
  /** Add the git index (--staged). */
  staged: boolean;
  /** Add everything changed since the merge base with this base (--base). */
  base?: string | ResolvedBase;
}

/**
 * Split `git ... -z` output. NUL is the only separator git never quotes or
 * escapes: without -z, git C-quotes any path holding a double quote, backslash,
 * tab or newline (core.quotePath=false does not stop that), so a file named
 * secrets/a"b.txt reached the budget as "secrets/a\"b.txt" and matched no glob.
 * No trimming either: a trailing space is part of the name.
 *
 * Read as bytes. A name that is not valid UTF-8 would be decoded with U+FFFD in
 * place of what it holds, so several files could become one path and be counted
 * and matched as one. Such a name is refused, not carried on.
 */
function splitPaths(output: Buffer, listing: string): string[] {
  const paths: string[] = [];
  for (let start = 0; start < output.length; ) {
    const nul = output.indexOf(0, start);
    const end = nul === -1 ? output.length : nul;
    const name = output.subarray(start, end);
    if (!isUtf8(name)) refuseName(escapedName(name), listing);
    if (name.length > 0) paths.push(name.toString("utf8"));
    start = end + 1;
  }
  return paths;
}

/** A name for a message, in printable ASCII only. */
function escapedName(name: Uint8Array): string {
  let out = "";
  for (const byte of name) {
    const plain = byte >= 0x20 && byte <= 0x7e && byte !== 0x5c && byte !== 0x22;
    out += plain ? String.fromCharCode(byte) : `\\x${byte.toString(16).padStart(2, "0")}`;
    if (out.length >= 240) return `${out}...`;
  }
  return out;
}

function refuseName(escaped: string, listing: string): never {
  console.error(
    `intent-guard: a path in ${listing} is not valid UTF-8: "${escaped}". Paths are compared as text, ` +
      "and this one cannot be told apart from another. Rename the file to a UTF-8 name, or remove it. " +
      "Nothing was checked.",
  );
  process.exit(2);
}

/** One git call whose output is read as bytes. */
function gitBytes(projectRoot: string, args: string[]): Buffer {
  return execFileSync("git", [...GIT_PINS, ...args], {
    cwd: projectRoot,
    env: gitSpawnEnv(),
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: GIT_MAX_BUFFER,
  });
}

/**
 * One line, the way the docs promise. Git is happy to answer a bad invocation
 * with its whole usage screen (128 lines outside a repository), and burying the
 * ref that failed under that is worse than saying nothing: the first line is
 * the reason, the rest is manual.
 */
function gitFailureReason(error: unknown): string {
  const raw = (error as { stderr?: string | Buffer }).stderr;
  const fromGit = typeof raw === "string" ? raw : raw ? raw.toString("utf8") : "";
  const firstLine = fromGit
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (firstLine) return firstLine;
  return error instanceof Error ? error.message.split("\n")[0].trim() : String(error);
}

/**
 * execFileSync defaults to a 1 MB output buffer, and a bigger name list throws
 * ENOBUFS. That used to be swallowed into an empty list, which passes. 256 MB
 * is far past any real change set.
 */
const GIT_MAX_BUFFER = 256 * 1024 * 1024;

/**
 * Paths in the git index.
 *
 * Only "not a git repository" yields an empty list: --staged is used from a
 * pre-commit hook and a directory that is not a repository has nothing staged.
 * Every other failure (a corrupt index, an oversized listing, a git that will
 * not spawn) exits 2 like --base does, because an empty list makes the gate
 * pass.
 */
export function stagedPaths(projectRoot: string): string[] {
  refuseCommittedRepository(projectRoot);
  // Detected explicitly, up front: outside a repository `git diff --cached`
  // does not say "not a git repository", it falls into --no-index mode and
  // complains about the flag.
  try {
    execFileSync("git", [...GIT_PINS, "rev-parse", "--git-dir"], {
      cwd: projectRoot,
      env: gitSpawnEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const reason = gitFailureReason(error);
    if (/not a git repository/i.test(reason)) return [];
    console.error(`intent-guard: cannot list staged paths (--staged): ${reason}`);
    process.exit(2);
  }
  try {
    // core.quotePath=false keeps unicode/space paths literal instead of
    // octal-escaped and quoted, so budget globs match the real path.
    // --no-renames lists both sides of a rename, so moving a file out of a
    // protected directory still names the protected path. See basePaths, also
    // for --ignore-submodules=none. The commit is named by id: git's own
    // default is "HEAD", which before the first commit can be a tag.
    const out = gitBytes(projectRoot, [
      "-c",
      "core.quotePath=false",
      "diff",
      "--cached",
      "--no-renames",
      "--ignore-submodules=none",
      "--name-only",
      "-z",
      stagedBase(projectRoot),
      "--",
    ]);
    return splitPaths(out, "the staged files");
  } catch (error) {
    if (error instanceof TrustBaseError) {
      console.error(error.message);
      process.exit(2);
    }
    const reason = gitFailureReason(error);
    if (/not a git repository/i.test(reason)) return [];
    console.error(`intent-guard: cannot list staged paths (--staged): ${reason}`);
    process.exit(2);
  }
}

/**
 * Why an explicit --paths entry is refused, or null. The shapes mirror what
 * validateBudgetGlob refuses in a glob: the budget matches the string it is
 * given, so each of these can name a protected file the globs never match.
 * A real git path has none of them, except that a backslash is a legal file
 * name character; it is refused here only because the caller typed it, and
 * paths that come from git (--staged, --base) are never subject to this.
 * A single leading "./" and trailing slashes are accepted, as in a glob.
 */
function explicitPathIssue(path: string): string | null {
  if (path.startsWith("/")) return "it starts with '/' (paths are project-relative)";
  if (path.includes("\\")) return "it contains a backslash";
  const withoutLead = path.replace(/^\.\//, "");
  const trimmed = withoutLead.replace(/\/+$/, "");
  if (trimmed === "") return "it names nothing (only './' or slashes)";
  if (withoutLead.startsWith("/")) return "it contains an empty segment (consecutive '/')";
  if (trimmed.includes("//")) return "it contains an empty segment (consecutive '/')";
  for (const segment of trimmed.split("/")) {
    if (segment === "..") return 'it contains a ".." segment';
    if (segment === ".") return "it contains a '.' segment";
  }
  return null;
}

/**
 * Paths changed since the merge base of `base` and HEAD, both as the commit
 * ids the base was resolved to. A name is resolved here first, by the same
 * rule; the CLIs pass a base they have already resolved.
 *
 * From the merge base, not from the base: a pull request is judged on what the
 * branch added since it forked, not on the difference between two tips, so
 * commits that landed on the base after the fork must not be attributed to the
 * branch. A history with merges in both directions can have several merge
 * bases. git's own three-dot diff picks one and says nothing of the rest, so
 * every one is diffed here and the list is the union.
 *
 * --no-renames because rename detection reports only a rename's destination.
 * Moving a file out of a protected directory would otherwise never name the
 * protected path, and the budget it was meant to trip would pass. Both sides
 * are listed instead, which is why a rename counts as two paths.
 *
 * --ignore-submodules=none because `ignore = all` for a submodule, set in
 * .gitmodules (which the change itself can edit) or in git config, leaves a
 * moved submodule pointer out of a plain diff. The command-line value
 * overrides both.
 *
 * Fail-closed. An unknown ref, a missing repository, a shallow clone with no
 * merge base, or a git that will not spawn all exit 2 rather than yielding an
 * empty set, because an empty set makes the gate pass and this gate exists to
 * block.
 */
export function basePaths(projectRoot: string, base: string | ResolvedBase): string[] {
  let resolved: ResolvedBase;
  try {
    resolved = resolveDiffBase(projectRoot, base);
  } catch (error) {
    if (!(error instanceof TrustBaseError)) throw error;
    console.error(error.message);
    process.exit(2);
  }
  const cannotList = (why: string): never => {
    console.error(
      `intent-guard: cannot list paths changed since base ref "${resolved.name}": ${why}`,
    );
    process.exit(2);
  };
  let mergeBases: string[] = [];
  try {
    mergeBases = gitBytes(projectRoot, ["merge-base", "--all", resolved.commit, resolved.head])
      .toString("utf8")
      .split("\n")
      .filter((id) => id.length > 0);
  } catch (error) {
    // Exit 1 is git's answer for "none"; anything else is a failure.
    if ((error as { status?: unknown }).status !== 1) cannotList(gitFailureReason(error));
  }
  if (mergeBases.length === 0) cannotList(`${resolved.commit} and HEAD have no merge base`);
  const listing = `the change since "${resolved.name}"`;
  const paths = new Set<string>();
  try {
    for (const mergeBase of mergeBases) {
      const out = gitBytes(projectRoot, [
        "-c",
        "core.quotePath=false",
        "diff",
        "--no-renames",
        "--ignore-submodules=none",
        "--name-only",
        "-z",
        mergeBase,
        resolved.head,
        // Ends the revisions. Without it a file named exactly like one of them
        // makes git refuse with "ambiguous argument", and the run exits 2.
        "--",
      ]);
      for (const path of splitPaths(out, listing)) paths.add(path);
    }
  } catch (error) {
    cannotList(gitFailureReason(error));
  }
  return [...paths];
}

/**
 * The union of every source the caller asked for, de-duplicated and left in
 * first-seen order: explicit paths, then the index, then the base ref.
 */
export function collectChangedPaths(options: ChangedPathOptions): string[] {
  // Refused, not normalized: the budget matches globs against the string it is
  // given, so `src/../secrets/k` never matched `secrets/**` while naming a
  // protected file, and neither did `././secrets/k`, `secrets//k` or
  // `/secrets/k`. A real git path has none of these shapes, so a caller that
  // sends one is either buggy or probing, and exit 2 says which.
  for (const path of options.paths) {
    // An argument is decoded before this code sees it, with U+FFFD for what is
    // not UTF-8, so a name that holds one may stand for several files.
    if (path.includes("\u{fffd}")) refuseName(escapedName(Buffer.from(path)), "--paths");
    const issue = explicitPathIssue(path);
    if (issue) {
      console.error(
        `intent-guard: refusing changed path "${path}": ${issue}, so the budget globs may not match the file it names. Pass the path relative to the project root in its plain form.`,
      );
      process.exit(2);
    }
  }

  const collected = [...options.paths];
  if (options.staged) collected.push(...stagedPaths(options.projectRoot));
  if (options.base !== undefined) collected.push(...basePaths(options.projectRoot, options.base));

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const path of collected) {
    if (seen.has(path)) continue;
    seen.add(path);
    unique.push(path);
  }
  return unique;
}
