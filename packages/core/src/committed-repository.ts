/**
 * Refuse a directory git would take for a repository because of FILES IN IT.
 *
 * Git looks for a .git in each directory on the way up, and then asks whether
 * the directory is itself a repository: a HEAD, with an objects and a refs. A
 * .git cannot be committed. Those three can, with a config beside them, so a change
 * could supply the repository, and the git configuration, it is judged through.
 *
 * Every git call also carries safe.bareRepository=explicit (GIT_PINS), which
 * git reads from 2.38. This check does not depend on the git version.
 */

import { lstatSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

/**
 * A project root that git would read through a repository made of ordinary
 * files. Every CLI entry point catches this class, prints the one line, and
 * exits 2.
 */
export class CommittedRepositoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommittedRepositoryError";
  }
}

function has(dir: string, name: string): boolean {
  try {
    lstatSync(join(dir, name));
    return true;
  } catch {
    return false;
  }
}

/**
 * The files that make git take `dir` for a repository, or null.
 *
 * Wider than objects and refs beside HEAD, because git looks for those two
 * elsewhere when there is a commondir file, or when GIT_COMMON_DIR or
 * GIT_OBJECT_DIRECTORY is set. A dangling link counts as an entry.
 */
function repositoryFiles(dir: string, env: NodeJS.ProcessEnv): string | null {
  if (!has(dir, "HEAD")) return null;
  if (has(dir, "commondir")) return "HEAD and commondir";
  if (env.GIT_COMMON_DIR) return "HEAD";
  return has(dir, "refs") ? "HEAD and refs" : null;
}

/**
 * Throws when git, started in `dir`, would use a repository made of ordinary
 * files. Called before a git call, with the environment that call gets. GIT_DIR
 * names a repository outright and git then looks for no other, so an
 * environment that carries it is left alone.
 */
export function refuseCommittedRepository(dir: string, env: NodeJS.ProcessEnv = process.env): void {
  if (env.GIT_DIR) return;
  let at: string;
  try {
    at = realpathSync.native(dir);
  } catch {
    // No such directory: git cannot start in it either.
    return;
  }
  for (;;) {
    if (has(at, ".git")) return;
    const files = repositoryFiles(at, env);
    if (files !== null) {
      const shown = relative(realpathSync.native(process.cwd()), at).split(sep).join("/") || ".";
      throw new CommittedRepositoryError(
        `intent-guard: ${JSON.stringify(shown)} holds ${files}, so git would read it as a repository of its own. ` +
          "A repository made of ordinary files can be part of the change being judged, so it is not used. " +
          "Remove those files, or run from the root of the checkout. Nothing was checked.",
      );
    }
    const parent = dirname(at);
    if (parent === at) return;
    at = parent;
  }
}
