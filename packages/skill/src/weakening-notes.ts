/**
 * The check-weakening notes for `check --base` and `report --base`.
 *
 * Both commands take them from here, so the same change gets the same notes
 * from either one. A run with no --base has no diff to read lines from and
 * gets none.
 */

import { execFileSync } from "node:child_process";
import {
  WEAKENING_EXTENSIONS,
  WEAKENING_NOT_CHECKED_NOTE,
  checkWeakeningNotes,
  gitSpawnEnv,
} from "@vaultcompass/intent-guard-core";

const DIFF_MAX_BUFFER = 64 * 1024 * 1024;

/**
 * The lines changed since the merge base with `baseRef`, in the files this
 * rule family reads.
 *
 * The change under review can carry a .gitattributes that marks its own files
 * as binary or gives them a diff driver, which would leave their lines out, so
 * --text, --no-textconv and --no-ext-diff say how to read them here. The other
 * options pin the output format against git config.
 *
 * Renames are detected, unlike in the changed-path listing: there a rename
 * must name both sides for the budget, while here a renamed file read as all
 * new would report every skip that was already in it.
 */
function baseDiff(projectRoot: string, baseRef: string): string {
  return execFileSync(
    "git",
    [
      "-c",
      "core.quotePath=false",
      "diff",
      "--text",
      "--no-textconv",
      "--no-ext-diff",
      "--no-color",
      "--find-renames",
      "--unified=1",
      "--inter-hunk-context=0",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      `${baseRef}...HEAD`,
      "--",
      // From the repository root, as the changed paths are, whatever
      // directory --project names.
      ...WEAKENING_EXTENSIONS.map((extension) => `:(top)*.${extension}`),
    ],
    {
      cwd: projectRoot,
      env: gitSpawnEnv(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: DIFF_MAX_BUFFER,
    },
  );
}

/**
 * A diff that cannot be read is one note saying so, never an exit code: this
 * family only reports. The ref itself was already resolved, or refused with
 * exit 2, when the changed paths were listed.
 */
export function weakeningNotes(projectRoot: string, baseRef: string, now: Date): string[] {
  if (!baseRef) return [];
  // Git would read a leading dash as an option. basePaths refuses it first;
  // this holds for a caller that does not go through there.
  if (baseRef.startsWith("-")) return [WEAKENING_NOT_CHECKED_NOTE];
  let diff: string;
  try {
    diff = baseDiff(projectRoot, baseRef);
  } catch {
    return [WEAKENING_NOT_CHECKED_NOTE];
  }
  return checkWeakeningNotes(diff, now);
}
