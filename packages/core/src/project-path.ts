/**
 * Whether a project directory is reached through a link the change could have
 * made.
 *
 * In pull-request mode the project directory says whose contract is read and
 * where git is started. A link inside a git working tree is a file of the
 * change being judged, so it must not pick that directory. A link outside any
 * repository (/var on macOS, a workspace on another volume) is the machine's.
 */

import { lstatSync, readlinkSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, parse } from "node:path";

/** More links than any real path has; past it, the links are a loop. */
const MAX_LINKS = 40;

function hasEntry(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Whether `dir`, a real path, is in a directory tree that has a .git. */
function insideWorkTree(dir: string): boolean {
  for (let at = dir; ; at = dirname(at)) {
    if (hasEntry(join(at, ".git"))) return true;
    if (dirname(at) === at) return false;
  }
}

function components(path: string): string[] {
  const separator = process.platform === "win32" ? /[\\/]/ : /\//;
  return path.slice(parse(path).root.length).split(separator);
}

/**
 * Why `path` is refused, or null. Followed one link at a time, so every link
 * on the way is looked at where it really is, those a link leads to included.
 */
function linkIssue(path: string): string | null {
  // Always a real path: a link is replaced by the components of its target.
  let at = isAbsolute(path) ? parse(path).root : realpathSync.native(process.cwd());
  const pending = components(path);
  let links = 0;
  while (pending.length > 0) {
    const name = pending.shift()!;
    if (name === "" || name === ".") continue;
    if (name === "..") {
      at = dirname(at);
      continue;
    }
    const next = join(at, name);
    let target: string;
    try {
      if (!lstatSync(next).isSymbolicLink()) {
        at = next;
        continue;
      }
      target = readlinkSync(next);
    } catch {
      // No such directory, or one that cannot be read: git cannot start there.
      return null;
    }
    if (insideWorkTree(at)) {
      return (
        `${JSON.stringify(next)} is a symlink inside a git working tree, and it can be part of the ` +
        "change being judged. Name the directory itself, by a path with no symlink in the checkout."
      );
    }
    links += 1;
    if (links > MAX_LINKS) return "there are too many symlinks on the way to it.";
    if (isAbsolute(target)) at = parse(target).root;
    pending.unshift(...components(target));
  }
  return null;
}

/** PWD, when it is another spelling of the working directory. */
function shellDirectory(env: NodeJS.ProcessEnv): string | null {
  const pwd = env.PWD;
  if (!pwd || !isAbsolute(pwd)) return null;
  try {
    return realpathSync.native(pwd) === realpathSync.native(process.cwd()) ? pwd : null;
  } catch {
    return null;
  }
}

/**
 * The line a pull-request run prints on stderr when the project is below the
 * top of the repository and PWD does not say how the working directory was
 * reached, or null. A link into it would not be seen then, so the directory
 * that is judged is named.
 */
export function judgedProjectNote(
  projectRoot: string,
  top: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (shellDirectory(env) !== null) return null;
  const real = realpathSync.native(projectRoot);
  if (real === realpathSync.native(top)) return null;
  return `intent-guard: judging the project directory ${JSON.stringify(real)}.`;
}

/**
 * Why a pull-request run does not judge this project directory, or null.
 *
 * The working directory itself only shows a link through PWD, which a shell
 * keeps. A run started in a linked directory with no such PWD is not seen.
 */
export function linkedProjectIssue(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const pwd = shellDirectory(env);
  return (pwd === null ? null : linkIssue(pwd)) ?? linkIssue(projectRoot);
}
