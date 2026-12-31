# Invariants

Properties of the composite action and the public-repo hygiene gate, each
tied to the code that makes it true. This is not a complete list of the
repository. Open the cited code; the sentence is only as good as that code.

Code is cited by name, not by line: `packages/core/src/gate.ts#checkGate`
is a top-level declaration, `integrations/hooks/conductor-lib.sh#intent_guard_bin`
a shell function or variable, and `action.yml#runs.steps.install` a dotted key
path in a YAML file, with a list entry named by its `id`. Where a claim is
about a line inside a function or a step, the function or step is cited. A
test is cited by its title in double quotes, before its file ("title" in
FILE) or after it (FILE ("title")). `pnpm lint`
(`scripts/check-invariant-citations.mjs`) fails a name or a title written in one
of these forms that its file does not have. Other wordings can pass unread, and
a name that exists is not proof that it is the right one. A test title in
backticks is not checked: either the test builds its title at run time, or the
sentence is a record of a mutation run.

## The `version` input is an exact release, checked twice

The accepted shape is `^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`.
It is written in the input description at
`action.yml#inputs.version.description`, and it is the match in
`action.yml#runs.steps.validate`, made there once and then again before the
two version comparisons, the pull-request rule and the floor. The second match does not reuse `BASH_REMATCH` from the
first: a comment beside it says the array is read again on purpose. A
leading-zero form does not match, which is the point of `[1-9][0-9]*` rather
than `[0-9]+`.

The drift check (`scripts/tests/action-hardening-drift.test.mjs`) parses
`action.yml`, takes the lines of every step's `run:` script, drops blank
lines and shell comments, and requires the whole line
`if [[ ! "${IG_VERSION}" =~ <shape> ]]; then` exactly twice. The copy in the
input description is not a `run:` line and does not count. Pinned by "goes
red when one of the version-shape lines is replaced by a commented copy" and
"goes red when the version-shape line gains a third copy" in
`scripts/tests/action-hardening-drift.test.mjs`; every other pin
in that file has its own `goes red when this line is replaced by a commented
copy` test.

The default is `1.14.0` at `action.yml#inputs.version.default`.

## On a pull request, `version` may not pin older than this tag's scanner

`IG_TAG_SCANNER_MAJOR`, `IG_TAG_SCANNER_MINOR` and `IG_TAG_SCANNER_PATCH`
are `1`, `14` and `0` in `action.yml#runs.steps.validate`. `IG_TAG_SCANNER`
is assembled from those three in the same step. The comparison that refuses an
older pin (it sets `IG_PR_VERSION_OK`) and the error that names both versions
are in that step too. The comparison runs only when `GITHUB_BASE_REF` is
non-empty.

That constant is trusted only when the workflow names this action by owner
and ref (`vaultcompasshq/intent-guard@TAG`). A local-path reference, the
`./some/dir` form, reads `action.yml` out of the pull request's own tree, so
the constant is author-controlled and the rule protects nothing there. The
comment above the constant in `action.yml#runs.steps.validate` says so. Self-testing workflows
inside this repository are the usual reason to reference it that way. The
drift check pins the three assignment lines as executable lines, so a
comment that repeats `IG_TAG_SCANNER_MINOR=5` does not keep the pin green.

## On every event, `version` may not be below 1.14.0

The pull-request rule above compares with the gate the tag ships and holds on
one event. It leaves a push, a schedule or a manual run free to pin any
published gate. 1.14.0 is the first gate that carries the checks the action
relies on: the closed list of names `--base` and `--trust-base` accept, each
resolved once to a commit id, and the check that the project directory is the
one that was named. An older gate chosen through the `version` input runs
without them, whatever the event. So `action.yml#runs.steps.validate` refuses
a `version` below `IG_SCANNER_FLOOR` (1.14.0) on every event, and nothing is
installed or run.

- `IG_SCANNER_FLOOR_MAJOR`, `IG_SCANNER_FLOOR_MINOR` and
  `IG_SCANNER_FLOOR_PATCH` are `1`, `14` and `0`. They are constants of their
  own and do not move with each release. They are raised only when a release
  adds a check an older gate must not be allowed to skip. A patch release
  moves `IG_TAG_SCANNER_*` and leaves the floor, so after a 1.14.1 a push run
  may pin 1.14.0 and a pull request may not.
- The floor is never above the tag scanner. If it were, the `version` default
  would be refused and every consumer with no `version` input would go red.
- The comparison is accept-only-if (it sets `IG_FLOOR_OK`) and component by
  component, for the reasons given in the comments on the pull-request rule,
  and both comparisons read the same re-match of the input, which sits outside
  the pull-request test.
- It comes after the pull-request rule in the step. A pull request below the
  tag scanner is answered by that rule, in its words, and the floor answers
  every other event.
- The refusal names the version asked for and the floor, says an older gate
  would run without the checks, and gives both remedies: remove the `version`
  input, or raise it to the floor or newer.

What it costs: a workflow that pins a `version` below 1.14.0 and moves to an
action tag at or above v1.14.0 fails at validate on every event, where it
failed only on a pull request before. A workflow that stays on an older action
tag is not reached: the floor is in `action.yml`, so it holds for the runs of
this tag and later ones only. It does not cover the workflow file itself,
which can still name an older action tag or drop the step, and a local-path
reference reads the constant from the tree being judged, as for the rule
above.

Pinned by `examples/validate-action.test.ts` (describe block "action.yml
validates its inputs, the gate floor on every event", "refuses a version below
the floor off a pull request, and says why and what to do", "accepts the
floor, the default and anything above it off a pull request", "does not move
when the tag does", "is never above the gate this tag ships", "refuses when a
comparison cannot be made, instead of letting the version through" and "writes
the floor accept-only-if, after the pull-request rule"). 1.9.0 is among the
refused versions: it sorts above 1.14.0 as text. The drift check pins the
three assignment lines, `IG_FLOOR_OK=0` and the line that tests it, as
executable lines.

## npm older than 10.5.2 is refused before install

The floor is accept-only, in `action.yml#runs.steps.install`. It accepts a
major above 10. It accepts major 10, then a minor above 5, and minor 5 with
patch at least 2. Anything
else leaves `NPM_OK` at 0. The refusal text says `npm 10.5.2
or newer`. The remediation printed after it says Node 20.13.0 and later, and
22.1.0 and later, are fine; 22.0.0 ships npm 10.5.1.

README states the same floor and the same Node bound in its "GitHub Action"
section, in the paragraph that starts "The install step refuses npm". The
drift check also pins the remediation printf as a whole `run:` line.

The drift check pins the four comparison lines (five comparisons) and the
printf carrying the `npm 10.5.2 or newer` sentence, each as a whole `run:`
line. The comment at the top of that step says `OR NEWER` in capitals, and is a
comment, so it is not that sentence.

## The scanner is installed with `--ignore-scripts`

The install line is in `action.yml#runs.steps.install`:

`npm install -g --ignore-scripts "@vaultcompass/intent-guard@${IG_VERSION}"`

The comment above it names the flag. It is not that command. The
drift check pins the command.

## `npm audit signatures` runs in a subshell on the synthetic manifest

The invocation is the last line of `action.yml#runs.steps.install`:

`( cd "${npm_config_prefix}/lib" && npm audit signatures )`

Two other places in that step also contain the words `npm audit
signatures`. They are comments. The drift check pins the subshell, so those
comments do not keep it green. The synthetic manifest the command depends on
is written earlier in the same step.

## The action tag and the installed package can be different numbers

They are not right now: the workflow example in README's "GitHub Action"
section pins `vaultcompasshq/intent-guard` by commit SHA, with `# v1.13.1` as
a comment, and the paragraph after it says that
`vaultcompasshq/intent-guard@v1.13.1` installs
`@vaultcompass/intent-guard@1.13.1`,
because this release moved the action tag and the packages together. They
diverged briefly at 1.5.3, an action-only tag documented under the
CHANGELOG heading `[1.5.3] - 2026-09-20` that moved the workflow file without
publishing new packages; that same section still records that history,
naming `IG_TAG_SCANNER` as 1.5.2 on the 1.5.3 tag. The installed
version is the `version` input default (`action.yml#inputs.version.default`),
the scanner constant in `action.yml#runs.steps.validate`, and the package
version `1.14.0`, the `version` key of `package.json`,
`packages/cli/package.json`, `packages/core/package.json`,
`packages/schema/package.json` and `packages/skill/package.json`. Whenever a future action-only tag moves
`action.yml` without a package release, this section goes stale again the
same way, and the next package release is what re-converges it.

## Public repository hygiene is a lint, and CI runs it

`scripts/check-public-hygiene.mjs#BANNED_HASHES` holds SHA-256 digests only.
It began as the union across dep-guard, vault-guard, intent-guard and
conductor. The six entries dated 2026-12-25 came from a sibling repository's
list; the other family repositories receive them in their own changes, so the
lists may differ until those land. `scripts/validate-no-portfolio-names.mjs`
holds a second copy, kept equal by "keeps the two copies equal" in
`scripts/tests/hash-blocklist.test.mjs`.

Single tokens are compared, and so are two and three neighbouring words joined
with nothing (`scripts/check-public-hygiene.mjs#wordRuns`), over the text as
written and over a copy split at underscores and camelCase humps, so one entry
finds a name in its usual spellings on one line (CONTRIBUTING.md lists what is
not found). Pinned by "flags a two-word or three-word name however it is spaced
or cased, from one entry" in `scripts/tests/check-public-hygiene.test.mjs`.

The dash rule is built from code points at `scripts/check-public-hygiene.mjs#DASH`.
`scripts/check-public-hygiene.mjs#ALLOWLIST` exempts two files from the two path
rules only: `scripts/check-public-hygiene.mjs#scanFile` applies the dash rule and
the token scan to every file. Pinned by "skips only the path rules for allowlisted
files: the dash rule and the token scan still apply" and "flags a blocked token in
the body of an allowlisted file" in `scripts/tests/check-public-hygiene.test.mjs`.
Every tracked file is checked, one under `node_modules/` included, pinned by
"checks a tracked file under node_modules like any other" in
`scripts/tests/check-public-hygiene.test.mjs`.

The guard fails closed: a tracked file it cannot read, a commit range that names
no commits, and a git log it cannot parse each exit 2, never 0. The first is
pinned by "exits 2 when a tracked file cannot be read, and still checks its name"
in `scripts/tests/check-public-hygiene.test.mjs`, the other two by the
`it.each` tables in the describe block for `--commits` and `--text` there.

The `lint` script in `package.json` wires the guard as `pnpm lint`. The "Lint
(public repository hygiene guard)" step of
`.github/workflows/ci.yml#jobs.build-test` runs that script. The commit-message
and pull-request-text modes (`pnpm lint:commits` and `--text`) are not run by CI
at all.

## A bot co-author trailer fails the pull request

The first step of `.github/workflows/ci.yml#jobs.guardrails` is `Refuse pull
requests with bot co-author trailers`. The pattern is that step's `pattern`
variable.
`scripts/tests/coauthor-trailer.test.mjs` reads that pattern from the
executable line only, skipping lines that begin with `#`, and matches a
planted `cursoragent@cursor.com` trailer, a `noreply@anthropic.com` trailer,
and a `[bot]` trailer. A message with no trailer does not match. A comment
that copies the strong pattern does not keep the check green if the
executable line is weaker.

## Changed paths are collected NUL-separated

`packages/skill/src/changed-paths.ts#splitPaths` splits on NUL, and both git
calls pass `-z` (`packages/skill/src/changed-paths.ts#stagedPaths` for `--staged`,
`packages/skill/src/changed-paths.ts#basePaths` for `--base`). Without `-z`, git
C-quotes a name holding a double quote, backslash, tab or newline even with
`core.quotePath=false`, and the quoted string matches no protected glob. Pinned
by `packages/skill/tests/base-ref.test.ts` (describe block "NUL-separated path
collection"): `hard-blocks a double quote file name in a protected dir with --base`,
`... with --staged`, and the backslash and tab pairs of the same names. The
hook does the same, pinned by "passes a path with a double quote, a tab and
non-ASCII characters literally, and blocks on a backslash" and "passes a staged
backslash path to the gate through --staged" in
`examples/validate-integrations.test.ts`.

A newline in a name also has to match `**`. `packages/core/src/budget.ts#matchesGlob`
builds the glob regexp with the `s` flag, so `.` (from `**`) matches a newline.
It is the only `RegExp` in `packages/*/src` built from a glob. Pinned by
"matches ** and * across a path containing a newline" in
`packages/core/tests/budget.test.ts`; by
`packages/skill/tests/base-ref.test.ts` (describe block "newline in a file name",
"hard-blocks --base", "hard-blocks --staged", "hard-blocks --paths",
"hard-blocks a staged rename of such a file out of secrets/" and "hard-blocks a
committed rename of such a file out of secrets/ with --base"); and end to end
through the hook by "blocks an untracked new file
with a newline in its name under secrets/", "blocks a staged rename of such a
file out of secrets/" and "blocks a committed rename of such a file out of
secrets/" in `examples/validate-integrations.test.ts`.

`--staged` and `--base` never turn a git failure into an empty list.
`packages/skill/src/changed-paths.ts#GIT_MAX_BUFFER` raises `maxBuffer` to 256 MB (the 1 MB
default threw ENOBUFS, which used to pass), and `stagedPaths` returns empty only
when `git rev-parse --git-dir` says "not a git repository"; every other failure
exits 2 (both in `packages/skill/src/changed-paths.ts#stagedPaths`). Pinned by
`packages/skill/tests/base-ref.test.ts` ("still blocks when the staged name list is
larger than 1 MB", "passes quietly outside a git repository, as before" and
"exits 2 on any other git failure"); the first uses a real 1.3 MB list, not an
injected size.

`--staged` compares the index with the commit HEAD is at, by id, and with the empty
tree before the first commit (`packages/core/src/base-ref.ts#stagedBase`), so a tag
named HEAD is never read. Pinned by "lists every staged path, whatever a tag named
HEAD holds" in `packages/skill/tests/pull-request-change.test.ts`.

`--staged` and `--base` list a moved submodule pointer whatever `ignore`
setting the repository carries for it: both diffs pass
`--ignore-submodules=none` (`packages/skill/src/changed-paths.ts#stagedPaths` and
`packages/skill/src/changed-paths.ts#basePaths`),
which overrides `.gitmodules` and git config alike. Pinned by
`packages/skill/tests/base-ref.test.ts` (describe block "a moved
submodule pointer is always listed", "--base, when the branch sets ignore =
all and moves the pointer", "--base, when the base already has ignore = all and
the branch only moves the pointer", "--staged, with ignore = all in
.gitmodules" and "--staged, with diff.ignoreSubmodules = all in the repository
config").

`--base` ends its revisions with `--` (`packages/skill/src/changed-paths.ts#basePaths`),
so a file named like the range is not read as one. Pinned by "judges a branch
that adds a file named like the range it is diffed with" in
`packages/skill/tests/base-ref.test.ts`. A name that starts
with a dash is refused before git sees it, exit 2, in `basePaths` too when it is
handed a name rather than a resolved base. Pinned by `refuses a --base
value that starts with a dash (-Sxyz) as could-not-run` and its `-Gnomatch`,
`-O/dev/null`, `-p` and `-R` twins, by "refuses a dash-leading ref inside
basePaths itself, not only in the caller" in
`packages/skill/tests/base-ref.test.ts`, and for report by "refuses a --base
value that starts with a dash as could-not-run" in the same file. That refusal is exit 2 only for a
value with a single leading dash: the parser in `packages/skill/src/check-cli.ts`
reads a `--base` or `--trust-base` value that starts with `--` as a missing
value and answers with the usage text and exit 1, like any usage error. An
empty value is a name, and is refused with exit 2.

## Every git call the TypeScript code makes runs with replace refs disabled

`packages/core/src/git-env.ts#gitSpawnEnv` returns the environment for
every git child process the packages spawn: `GIT_NO_REPLACE_OBJECTS=1`, and
`core.useReplaceRefs=false` appended to the caller's `GIT_CONFIG_COUNT`
entries, so repository config cannot turn replace refs back on. It also names
a graft file that cannot exist, so a commit's parents are the ones it records.
It is passed as `env` at every `git` spawn in
`packages/skill/src/changed-paths.ts`, `packages/skill/src/freeze-cli.ts`,
`packages/core/src/base-ref.ts` and `packages/core/src/hook.ts`. Every one of
those calls also passes `-c core.useReplaceRefs=false`, `-c core.commitGraph=false`
and `-c safe.bareRepository=explicit` (`packages/core/src/base-ref.ts#GIT_PINS`),
which hold on a git older than 2.31, where `GIT_CONFIG_COUNT` is ignored.
Pinned by `packages/skill/tests/base-ref.test.ts` (describe block "replace refs
do not change what the gate lists", "--staged still lists a staged file when a
replace ref makes the cached diff empty", "--staged still lists it when
repository config turns replace refs on" and "--base still lists a committed
file when a replace ref shows the tip as the base"), and by "a replace ref and a
graft change nothing", "uses one commit throughout when the refs move during
the run" and "with both flags, --staged and an archived contract" in `packages/skill/tests/base-name.test.ts`.

## A directory of ordinary files is never the repository

git takes a directory for a repository when it holds a `HEAD`, an `objects` and
a `refs`, and those can be ordinary files of the change being judged. Neither
the CLI nor the session hooks use such a directory, by two independent means:

- `-c safe.bareRepository=explicit` on every git call
  (`packages/core/src/base-ref.ts#GIT_PINS`), and the same setting through
  `GIT_CONFIG_COUNT` in `integrations/hooks/conductor-lib.sh`. git reads it from
  2.38.
- A check before git is started in a directory
  (`packages/core/src/committed-repository.ts#refuseCommittedRepository`, and
  `integrations/hooks/conductor-lib.sh#intent_guard_refuse_committed_repository`
  in the hooks), whatever the git version. From the real path of the project it
  walks up to the first directory with a `.git`; a directory before that with a
  `HEAD` and a `refs` or a `commondir`, or a `HEAD` alone when `GIT_COMMON_DIR` is
  set, is exit 2 with one line that names it. The check is skipped when `GIT_DIR`
  is set, because git then looks for no other repository.

A command or mode that asks git nothing (`check` with only `--paths`, `doctor`
and `hook install` below the checkout root) is not refused and starts no git.
The Stop hook blocks every time, in a loop or not; SessionStart records nothing.

Pinned by `packages/skill/tests/committed-repository.test.ts`: "is refused in
every command and mode, by --project and by working directory", "is refused the
same way by a git that does not know safe.bareRepository", "is refused when
committed, and when the project is further below it", "is refused when a
commondir file says where the objects and refs are", "is refused wherever the
environment says the objects and refs are, and with dangling links", "freeze does
not take the approver name from it", "report --with-secrets does not start
vault-guard in it", "the commands and modes that ask git nothing start no git",
"the session hooks refuse it, also with a git that does not know
safe.bareRepository", "in every command and mode, hook install, freeze and
doctor included", "in the session hooks, through the environment", "a linked
worktree and a submodule checkout, at the root and below it", "files named HEAD,
objects and refs at the checkout root, and either alone below it" and "a GIT_DIR
in the environment is used, as git itself does" in
`packages/skill/tests/committed-repository.test.ts`.

## The base is resolved once, from a name that can mean one thing only

`--trust-base` and `--base` follow one rule
(`packages/core/src/base-ref.ts#resolveRunBases`, called by `check` and `report`
before anything else is read; `drift` has only `--trust-base`, through
`packages/core/src/trust-base.ts#loadTrustedControls`). Each name is resolved
once, to a commit id, and only commit ids reach git after that: the tree
listings, and both ends of the `--base` diff. One name given to both flags is
one lookup. The name stays in messages, reports and JSON.

What is accepted is a closed list
(`packages/core/src/base-ref.ts#resolveName`), and everything else is exit 2 with
a line that says what to pass:

- a full commit id, of the length this repository uses;
- a full ref name (`refs/...`) that `git for-each-ref` lists under exactly that
  name;
- a short name that is one local branch or one remote branch, and no tag;
- `HEAD`, taken from `git symbolic-ref` and `git show-ref --verify` on the full
  ref name it gives, or from the detached id
  (`packages/core/src/base-ref.ts#headCommit`).

Each may be followed by parent steps (`~1`, `^2`) or `^{commit}`, applied to the
object id and never to the name. Refused by shape before git is asked anything
(`packages/core/src/base-ref.ts#splitName`): an empty value, a leading dash, a
colon, `..`, `@{`, a backslash, white space, a control character and any other
`^` form. Refused whatever refs exist: `@`, `FETCH_HEAD` and its kind, a name
starting `heads/`, `tags/` or `remotes/`, and the name of a remote alone. Also
refused: a name only a tag has, a local branch written like a remote one when
the remote one is missing (`origin/x` counts as one with no remote configured),
and `refs/remotes/<remote>/HEAD` when it is not a
symbolic ref. A git call that fails is exit 2, never "no such ref".

A base that is `HEAD`, or another commit with `HEAD`'s tree, is refused for
`--trust-base`, and for `--base` when `--trust-base` is given too
(`packages/core/src/base-ref.ts#refuseHead`). `--base` alone may be `HEAD`; the
run says so on stderr (`packages/core/src/base-ref.ts#diffBaseNote`), and stdout
does not change.

Pinned by `packages/skill/tests/base-name.test.ts`, which runs each row for both
flags through the built CLI and checks which commit was used: "accepts main,
origin/main, the full names and a full id", "applies parent steps to the
commit", "refuses origin/main, with or without parent steps, when a tag has the
name too", "refuses a name only a tag has, and takes the tag by its full name",
"does not look for a full ref name anywhere else", "refuses origin/main when a
local branch has the name, with and without the remote one", "does not take a
ref nested below the name for the name", "names the remote branch when only that
one has the short name", "refuses reserved
names whatever refs carry them", "HEAD is where HEAD points, not a branch or tag
of that name", "HEAD with no commit is refused even when a tag is named HEAD",
"takes origin/HEAD only when it is a symbolic ref", "refuses a shortened commit
id", "refuses an id of the other length in a SHA-1 and in a SHA-256 repository",
"uses one commit throughout when the refs move during the run", "a git call that
fails is exit 2, never a missing ref", "refuses an empty value, a dash, a colon,
a range, white space and a backslash", "refuses @, an upstream and a reflog
position" and "refuses every suffix but parent steps and a peel to a commit", "an empty value is
exit 2 in check and in report", "one name given to both flags is one commit, also
when the ref moves in between" and "a tree that cannot be read in the comparison
with HEAD is exit 2" in `packages/skill/tests/base-name.test.ts`; and for the HEAD table
by "--trust-base: refused, by commit and by tree", "--base with --trust-base:
refused, by commit and by tree", "--base alone: allowed, said on stderr, and
--json stays one JSON document" and "the Stop hook still works when the session
has committed nothing" in the same file.

Known limits. On a disk that ignores case (macOS by default), two remote
branches whose names differ only in case share one file, so after a fetch either
name can show the other's commit; only a full commit id is safe there. Two
remotes where one name begins with the other can write the same remote-tracking
ref. `HEAD~1` on a pull request is a commit the pull request chose; it is for
local use.

## The change list covers every merge base, and only names it can tell apart

`--base` lists the union of the diffs from every commit `git merge-base --all`
gives to the head commit (`packages/skill/src/changed-paths.ts#basePaths`). No
merge base is exit 2. git's output is read as bytes, and a name that is not valid
UTF-8 is exit 2 with the name escaped, for `--staged` too
(`packages/skill/src/changed-paths.ts#splitPaths`); `--paths` refuses a name that
holds U+FFFD. In a shallow repository `--base` with `--trust-base` is exit 2
(`packages/core/src/base-ref.ts#isShallow`), and `--base` alone says on stderr that
the list may be incomplete (`packages/core/src/base-ref.ts#diffBaseNote`). Pinned
by `packages/skill/tests/pull-request-change.test.ts` ("is the union over every
merge base", "is could-not-run with no merge base at all", "is refused when a name
in it is not valid UTF-8" and "is refused in a shallow repository with
--trust-base, and a warning without").

## In pull-request mode the project directory is the one that was named

With `--trust-base` (`packages/core/src/base-ref.ts#refuseMovedProject`, before
the ref is looked up) exit 2 is the answer when:

- a symlink on the way to the project directory lies inside a git working tree
  (`packages/core/src/project-path.ts#linkedProjectIssue`). Both the `--project`
  value and `PWD`, when it names the working directory, are followed one link at a
  time, up to 40 links. A link outside any repository is fine;
- the project is in a submodule, by `git rev-parse
  --show-superproject-working-tree`. The directories above the submodule are
  first held to the rule in "A directory of ordinary files is never the
  repository". A git directory under `.git/modules/` counts as a submodule too. A
  `.git` in a parent directory does not: a clone or a worktree kept inside a
  checkout is ordinary;
- git cannot answer one of these questions.

The Action walks its `project` input before the tool starts, when the run has a
trust base (`action.yml#runs.steps.run`). It refuses a symlink on it. When the
event has a pull request head, the repository the project is in has to contain
that commit (see "On a pull request the Action passes the base commit, by id"), so
a checkout below the workspace root is accepted, also beside another one, and a
submodule is not: its commit is part of the pull request's own tree, so it cannot
have the head in its history. A submodule moved to another commit after checkout
can, and is left to the CLI's own refusal above. When the event has no pull
request head, a directory with a `.git` entry is refused if a directory above it,
up to the workspace root, has one too. Pinned by `examples/validate-action.test.ts`
("is found in a checkout below the workspace root", "is found in a second
checkout, beside the base branch at the workspace root", "is not looked for in a
submodule of a fork" and "refuses a project inside another repository when the
event has no pull request to look for"). Without `--trust-base`
nothing changes.

NOT claimed: that a linked working directory is always seen. When a CI runner
starts the step inside a linked directory and `PWD` does not say so, the tool
cannot tell. Name the project as an argument from the root of the checkout. When
the project is below the top of the repository and `PWD` does not name the working
directory, one line on stderr names the directory that was judged
(`packages/core/src/project-path.ts#judgedProjectNote`).

Pinned by `packages/skill/tests/pull-request-change.test.ts` ("is refused when a
link inside the checkout leads to it", "is refused through a link outside that
leads to a link inside, and in a loop of links", "is accepted through links
outside any repository, and with no PWD or another PWD", "is refused when it is a
submodule, at its root and below it", "is refused when its git directory is one
git keeps for submodules", "is refused when git cannot say where it is", "is
accepted as a clone of its own inside another checkout", "is named on stderr when
it is below the top and PWD does not say how it was reached" and "is accepted in a
linked worktree inside a bare repository") and by "refuses a project reached through a symlink in the
checkout on a pull request" in `examples/validate-action.test.ts`.

## A trust-base read is by object id, and a failed read is not an absent file

A control file or archived contract is looked up with `git ls-tree` on the
resolved commit (`packages/core/src/trust-base.ts#treeEntry`) and read with `git
cat-file blob` by the object id the listing gives
(`packages/core/src/trust-base.ts#readListedBlob`, used in
`packages/core/src/trust-base.ts#readControlFileAtRef` and
`packages/core/src/trust-base.ts#readArchivedContractAtRef`), so no file name in
the checkout is part of the read. A listed file that cannot be read, and an
`ls-tree` that exits non-zero, are a `TrustBaseError`, which every CLI turns into
exit 2; only a listing that succeeds and names nothing means the base carries no
such file. A base `config.yaml` that is not a regular file is the same
`ConfigError` as without `--trust-base`, and an archived contract that is not a
regular file, not YAML or not a contract is one line and exit 2; pinned by
"config.yaml is refused the way it is without --trust-base" and "an archived
contract that cannot be used is one line and exit 2" in
`packages/skill/tests/pull-request-change.test.ts`. Pinned by `packages/skill/tests/trust-base.test.ts`
(describe block "a file named like a revision does not change a trusted read", "reads the
base config, not the defaults, when the head adds a file named after it",
"reads the base contract when the head adds a file named after it", "reads the
head control files when the head adds files named after them", "reads an
archived contract at the base when the head adds a file named after it", "is
could-not-run when a control file is listed at the base but cannot be read" and
"is could-not-run when the base tree cannot be listed at all"); and by
"throws when the ref's tree cannot be listed" in
`packages/core/tests/trust-base-refs.test.ts`, with "still returns null for a
path the ref simply does not carry" in the same file guarding the absent case.

The exported readers that take a ref on its own resolve it by the rule above
(`packages/core/src/base-ref.ts#namedCommit`), so each refuses a name that starts
with a dash. Pinned by `packages/core/tests/trust-base-refs.test.ts` (describe
block "trust-base git calls refuse a dash-leading ref") and by "refuses a
--trust-base value that starts with a dash, by name" in
`packages/skill/tests/trust-base.test.ts`.

## Under `--trust-base` the contract judged is the base's, and only the base's

With `--trust-base <ref>`, `checkGate` takes the contract from
`packages/core/src/trust-base.ts#loadTrustedControls` (called in
`packages/core/src/gate.ts#checkGate`), which reads it from the commit `<ref>` names
and never from the head or the working tree. The contract carries the budget,
so `allowed_paths`, `protected_paths` and every other budget field come from
the base with it. The head's copy is read only to say what the pull request
proposes (`trustBase.proposals`); it is never the contract a change is judged
by, whether it is frozen or not, and whether the base has a contract or not.

`--no-require-frozen` does not change which contract is judged. It turns off
the refusal of a missing or unfrozen contract and the self-approval and
contract-shape refusals; drift and the budget are scored against the base
contract exactly as without it. So, with both flags:

- an unfrozen base contract is scored, and a change outside its
  `allowed_paths` blocks with exit 1;
- a head that rewrites that contract to allow its own change is still judged
  by the base's copy;
- a contract that exists only on the head is not judged at all: the run exits
  0 with a `skipReason`, as in the section on a gate with no contract;
- a base contract that is empty or that the schema refuses blocks with exit 1
  and a reason beginning `Intent contract is invalid`
  (`packages/core/src/gate.ts#checkGate`), with the frozen
  requirement on or off. It is exit 1 (blocked), not exit 2: an invalid base
  config is the could-not-run case, an invalid base contract is not. The
  head's valid copy is not used in its place.

Pinned by `packages/skill/tests/trust-base.test.ts` (describe block "intent-guard
check --trust-base with --no-require-frozen", "passes a change inside the
unfrozen base contract's allowed paths", "blocks a change outside the
unfrozen base contract's allowed paths, naming the file", "judges by the base
draft when the head widens the draft to allow its own change", "does not
judge a head-only unfrozen contract when the base has none, and says it
skipped", "fails closed on an empty base contract, never falling back to the
head's valid one" and "fails closed on a schema-invalid base contract, never
falling back to the head's valid one"); the last two again with the frozen
requirement on, by "fails closed on an empty base contract with the frozen
requirement on as well" and "fails closed on a schema-invalid base contract
with the frozen requirement on as well" in the same file. "passes the same widened head
without --trust-base, which is the hole the flag closes" in the same file is the control: the
same repository passes when the head's contract is the one read. With the
frozen requirement on, the same property is pinned by
`packages/skill/tests/trust-base.test.ts` (describe block "intent-guard check
--trust-base", "reports a widened
contract as a proposal and judges against the base scope" and "reports no
contract when the base has none, and treats the head's as a proposal").

Each of the new tests is built so that a gate reading the head's contract
would return the other exit code. No mutation run was made against them.

## The Stop hook judges untracked and session-committed work, and fails closed

What the Stop hook hands the gate is built by
`integrations/hooks/conductor-lib.sh#intent_guard_gate_args`. Committed work since the baseline
travels through the gate's own `--base` and staged work through its own
`--staged`, which read git with `-z`. The hook itself
lists only unstaged edits and untracked files, with `-z`, minus what the other
two channels carry (all in that function; the subtraction is
`integrations/hooks/conductor-lib.sh#intent_guard_subtract_sorted`), and passes
them as `--paths`, each as `./<path>`
(`integrations/hooks/conductor-lib.sh#intent_guard_classify_paths`) so a leading
`-` is not read as a flag, in arguments under
`integrations/hooks/conductor-lib.sh#INTENT_GUARD_PATHS_CHUNK_BYTES` (96 KiB). With
the empty tree as the baseline, which `--base` cannot take, every path
goes through `--paths` instead (`integrations/hooks/conductor-lib.sh#intent_guard_gate_args`). A git
failure returns non-zero (`integrations/hooks/conductor-lib.sh#intent_guard_collect`),
and so does a failed sort of the listings
(`integrations/hooks/conductor-lib.sh#intent_guard_gate_args`);
`conductor-stop-check.sh`, where it calls that function, routes either to
`integrations/hooks/conductor-stop-check.sh#could_not_run` rather than an
empty list. Pinned by `examples/validate-integrations.test.ts` ("judges an
untracked new file", "judges work committed since the session began", "does not
judge work committed before the session began", "sends committed and staged
work through --base and --staged, not --paths", "does not repeat in --paths a
path the other two channels already carry", "splits a long --paths list into
repeated arguments, each under 128 KiB", "judges against an empty-tree baseline
record with the real gate", "fails closed with a clear message when git cannot
list the changes", "is could-not-run, not an empty list, when sorting the
changed paths fails", "adds a leading ./ to every path so a name starting with
a dash is not read as a flag" and "does not block the stop on a dash-prefixed
name with the real gate").

`integrations/hooks/conductor-lib.sh#intent_guard_path_reason` (under `LC_ALL=C`) names
three shapes a `--paths` entry cannot take: a comma, a backslash, and a
trailing `/` (an untracked directory holding its own repository). A list
longer than `integrations/hooks/conductor-lib.sh#intent_guard_paths_budget` (at most 256
KiB) is the fourth (`integrations/hooks/conductor-lib.sh#intent_guard_gate_args`).

A path whose name the gate cannot judge blocks every stop, on every route, with
a message that says to rename the file
(`integrations/hooks/conductor-lib.sh#intent_guard_name_reason`): a name that is
not valid UTF-8, one that holds U+FFFD, and one with non-ASCII characters when
there is no `iconv` to check it. Committed and staged names are checked too
(`integrations/hooks/conductor-lib.sh#intent_guard_list_has_bad_name`). When one
is found, every path goes through `--paths` for that stop, so the rest is still
judged. Pinned by `packages/skill/tests/pull-request-change.test.ts` ("a staged
and a committed name that is not valid UTF-8, with the other paths still
judged", "a name that holds U+FFFD itself, untracked, staged and committed", "a
non-ASCII name when there is no iconv to check it", "before the first commit too"
and "names such a path as one the Stop hook cannot pass").

The hooks read HEAD the way the CLI does
(`integrations/hooks/conductor-lib.sh#intent_guard_head_commit`), and list
committed work from every merge base. Pinned by "do not take a tag named HEAD for
the commit" and "is the union in the Stop hook's own listing too" in the same file.

The Stop check runs the gate on
the rest and names each one on stderr.

On the normal route, where only unstaged and untracked paths cross the
command line, such a path is a finding: the Stop check blocks
(`integrations/hooks/conductor-stop-check.sh#UNPASSABLE`, read after the gate
has run) whatever the gate said, and
with no gate binary too (read again where
`integrations/hooks/conductor-stop-check.sh#CHECK_CMD` is empty). Pinned in
`examples/validate-integrations.test.ts` (describe block "stop hook loop
policy") by
`still blocks on a comma in an untracked path when stop_hook_active is true` and
`still blocks on a backslash in an untracked path, with the real gate when
stop_hook_active is true`, and by `examples/validate-integrations.test.ts`
(describe block "stop hook loop policy", "judges the rest of the change when a comma path is
present (real gate)", "judges the rest of the change when a backslash path is
present (real gate)", "judges committed work when a comma path is present (real
gate)", "passes neither unpassable path to the gate, and blocks though the gate
passed", "blocks on an unpassable path even when the gate itself exits 2",
"blocks on an unpassable path even when no gate binary resolves", "clears the
block on an edited comma file once it is staged, even after a rename", "blocks
every time on an untracked directory that holds its own repository" and "blocks
every time when the untracked list is too long to pass, and clears once
staged"); by "refuses a path containing a comma instead of splitting it" in
the same file; and by
`examples/validate-integrations.test.ts` (describe block "stop hook path
classification", "sees a backslash that is the trail byte of a Shift-JIS
character"), which runs only where the `ja_JP.SJIS`
locale is installed.

On the empty-tree route (`INTENT_GUARD_ALL_IN_PATHS`, set in
`integrations/hooks/conductor-lib.sh#intent_guard_gate_args`), committed and
staged paths cross the command line
too, so such a path is could-not-run instead: once the gate has passed what
it was given, `integrations/hooks/conductor-stop-check.sh#unpassable_verdict`
calls `could_not_run`, and the message says which paths were not
judged and that a new session after the first commit restores full judging.
The loud pass claims no more than was judged: when a `--paths` argument
reached the gate it says the gate judged and passed only the paths it was
given; when none did (the whole list too long, or no path passable)
the gate was handed nothing, and it says that NOTHING in the change was
judged and how to get it judged (both messages are in `unpassable_verdict`). A
finding from the gate on this
route still blocks every time: `integrations/hooks/conductor-stop-check.sh#status`
is tested for 1 before `unpassable_verdict` is called. Pinned by
`examples/validate-integrations.test.ts` (describe block "stop hook with an
empty-tree baseline",
"still blocks a finding every time when a comma file is committed beside it",
"blocks once on a committed comma file, then lets the active stop through
loudly", "blocks once on a list too
long to pass, then lets the active stop through loudly", "says NOTHING was
judged when no path at all could be passed, though a protected file is
committed" and "hands the gate no path at all when the whole list is too
long"); the second of them asserts the some-paths message.

Every diff the hook makes passes `--ignore-submodules=none`, except the
work-tree diffs, which pass `untracked`
(`integrations/hooks/conductor-lib.sh#intent_guard_gate_args`).
`integrations/hooks/conductor-lib.sh#GIT_NO_REPLACE_OBJECTS` is exported as 1,
and the lines from
`integrations/hooks/conductor-lib.sh#intent_guard_config_index` to
`integrations/hooks/conductor-lib.sh#GIT_CONFIG_COUNT` add
`core.useReplaceRefs=false` and `core.commitGraph=false` to the environment's
`GIT_CONFIG_COUNT` entries, after any already there, for every git call the
hooks make and for the gate they run.
`integrations/hooks/conductor-lib.sh#GIT_GRAFT_FILE` names a path that cannot
exist, so no graft file is read. "in the session hooks, through the environment"
in `packages/skill/tests/base-name.test.ts` pins all three. Revisions are ended with `--`
(`integrations/hooks/conductor-lib.sh#intent_guard_gate_args`). Pinned by
`examples/validate-integrations.test.ts` (describe block "stop hook and
repository git settings", "blocks
a pointer move committed during the session under ignore = all", "blocks a
staged pointer move under ignore = all", "blocks a pointer move not yet staged
under ignore = all", "blocks an edit to a tracked file inside the submodule
checkout", "blocks a committed pointer move under diff.ignoreSubmodules = all in
config", "does not block on untracked build output inside a submodule checkout",
"judges a committed change that a replace object maps onto the baseline",
"judges a replaced commit even when repository config turns replace refs on",
"keeps any git config the host already passes through the environment" and
"judges committed work when a file is named like the baseline range"), the last
for the `--` that ends the baseline range; and by "judges a file named exactly like the
session baseline commit id" in the same file.

Stop hook loop policy, exactly. On the normal route a path the hook cannot
pass blocks first (above). Then the gate's exit status is split on
`integrations/hooks/conductor-stop-check.sh#status`: status 1 is a finding and always blocks
(`integrations/hooks/conductor-stop-check.sh#lifecycle_block`, exit 2),
regardless of `stop_hook_active`; any other
non-zero status is could-not-run. Every
could-not-run condition (gate exit 2 or 127, no binary in
`integrations/hooks/conductor-stop-check.sh#CHECK_CMD`, path
collection failure, an unpassable path on the empty-tree route in
`integrations/hooks/conductor-stop-check.sh#unpassable_verdict`, an unusable
baseline in `integrations/hooks/conductor-stop-check.sh#PARTIAL`) calls
`integrations/hooks/conductor-stop-check.sh#could_not_run`: with
`stop_hook_active` not true (read into
`integrations/hooks/conductor-stop-check.sh#STOP_HOOK_ACTIVE`, absent or
unparseable counts as not true) it blocks with exit 2, and with it true it
exits 0 after writing the cause and "CI `--base` is the enforcement
boundary" to stderr and a `systemMessage` JSON object to stdout,
escaped by `integrations/hooks/conductor-lib.sh#intent_guard_json_escape`, which turns
every control character into a space.
Stdout is empty on a pass and on every block. Pinned by "blocks the stop when
the gate exits 2" and "blocks the stop when the gate exits 127" in
`examples/validate-integrations.test.ts`; by
`examples/validate-integrations.test.ts` (describe block "stop
hook loop policy"), per could-not-run class: `blocks on <class> when
stop_hook_active is false`, `blocks on <class> when the field is absent or
unparseable`, `allows the stop with a loud message on <class> when
stop_hook_active is true`; with "still blocks a finding when stop_hook_active is
true (stub gate exits 1)" and "still blocks a real budget hard_block when
stop_hook_active is true" in `examples/validate-integrations.test.ts` for
findings; and by "parses when the message carries
control characters" in the same file.

The session baseline is written by `conductor-session-start.sh` through
`integrations/hooks/conductor-lib.sh#intent_guard_record_session_start`, which reads the
host's `source` (`integrations/hooks/conductor-session-start.sh#SOURCE`).
`startup` and `clear` always
record a fresh baseline, first removing anything at
the record path that is not a regular file. Any other source, or none, leaves a
record that exists untouched,
valid or not, and writes one only when there is none (all in that function);
no contract id is compared. Pinned by "replaces a record path that is not a
regular file on a new session" in `examples/validate-integrations.test.ts`, and by
`starts a fresh baseline on a new session (source startup), so a human commit
between sessions is not judged` (and the `clear` twin), `keeps the session
baseline when SessionStart fires again with source resume` (and `compact`,
`absent`), "keeps the session baseline when the contract id changes" in
`examples/validate-integrations.test.ts`, and in
`examples/validate-integrations.test.ts` (describe block "baseline record across
SessionStart sources") by `leaves an invalid record
untouched on SessionStart with source <source>`, `keeps the old baseline when
the contract id changes before SessionStart with source <source>` and `writes a
record when none exists, on SessionStart with source <source>`, for `resume`,
`compact` and `absent`, and by "says to start a new session, not to run /clear,
about an invalid record" in `examples/validate-integrations.test.ts`.

`integrations/hooks/conductor-lib.sh#intent_guard_baseline_valid` accepts a recorded ref
only if it is a full object id naming the empty tree or a commit that is an
ancestor of HEAD. When it is not, or when there is no record and no upstream,
`integrations/hooks/conductor-lib.sh#intent_guard_baseline_ref` returns 3 with a fallback
ref, the upstream or HEAD (`integrations/hooks/conductor-lib.sh#intent_guard_fallback_ref`).
The Stop check then judges staged, unstaged and untracked changes against it; a
finding there blocks every time, and only if nothing blocks is the unjudged
committed part reported through `could_not_run`
(`integrations/hooks/conductor-stop-check.sh#PARTIAL`). Pinned by
`examples/validate-integrations.test.ts` (describe block "baseline record
integrity", "refuses a
record that points at a tree, such as HEAD^{tree}", "refuses a record that is a
name rather than an object id, such as HEAD", "refuses a record for a commit
that is not an ancestor of HEAD", "refuses a garbage record" and "accepts the empty
tree, the widest baseline"), by "blocks with no session-start record and no
upstream, and still judges the uncommitted work" in the same file, and by
`examples/validate-integrations.test.ts` (describe block "judging what can be
judged without a usable baseline",
"blocks a finding in untracked work every time when the record is
invalid (real gate)", "blocks a finding in staged work every time with no
record and no upstream (real gate)", "judges the index, the work tree and
untracked files against HEAD when the record is invalid" and "reports the
committed part as not judged once the rest passes, and lets the second stop
through"). The operator escape `INTENT_GUARD_NO_BASELINE_OK=1`
("INTENT_GUARD_NO_BASELINE_OK=1 falls back to HEAD with a warning" in
`examples/validate-integrations.test.ts`) and the upstream stand-in ("with no record
but an upstream branch, judges changes since the upstream" in the same file)
are unchanged.

A finding from the gate blocks every stop, whatever `stop_hook_active` says,
and so does a path the hook cannot pass on the normal route: both branches
call `lifecycle_block` with no check of it (the branch on
`integrations/hooks/conductor-stop-check.sh#UNPASSABLE` after the gate has run
for a path it cannot pass, and the branch on
`integrations/hooks/conductor-stop-check.sh#status` for a
finding), and a collection that falls back
from an unusable baseline still runs the gate before anything is reported as
could-not-run.

`allow_new_dependencies` sees manifests under directories with a newline in
their name and does not mistake `x` NEWLINE `package.json` for one. Pinned by
"still sees a manifest inside a directory whose name contains a newline" and
"does not treat a file named like a manifest with a newline prefix as one" in
`packages/core/tests/budget.test.ts`. Which files the rule counts as a
manifest or lockfile is the closed list
`packages/core/src/budget.ts#DEPENDENCY_FILE_NAMES` plus the
requirements, constraints, pylock and gemspec patterns in
`packages/core/src/budget.ts#isManifestPath`, compared with the whole last path segment
and ignoring case; the "Dependency files" section of `docs/cli-reference.md`
states the same list. Pinned by `packages/core/tests/budget.test.ts` (describe
block "allow_new_dependencies: the dependency file list"): one "flags %s at the
repository root" and "flags %s at any depth" in
`packages/core/tests/budget.test.ts` per name, "flags
the variant %s" and "does not flag the near miss %s" in
`packages/core/tests/budget.test.ts` per pattern
case, and "matches the name whatever its case" and "is the list
docs/cli-reference.md states" in the same file; the last fails when the documented table and the
tested list differ.

These hooks are a tripwire, not a boundary: the baseline file is writable by the
agent, and re-pointing it at a newer ancestor commit is not detectable. CI with
`--base` and `--trust-base` is the enforcement boundary.

## The hook runs the in-repo dist only on an operator opt-in

`integrations/hooks/conductor-lib.sh#intent_guard_bin` uses `packages/skill/dist` only when the
hook's environment has `INTENT_GUARD_DEV_DIST=1`; otherwise it resolves the binary
on `PATH`. Nothing in the repository can set it (an earlier design keyed on the
root `package.json` name, which an agent can rename in the same edit that plants
the dist). Pinned by "does not run a planted in-repo dist by default", "does not
run a planted dist when package.json is renamed to intent-guard", "does not run
a planted dist when there is no package.json at all" and "runs the in-repo dist
only when the operator sets INTENT_GUARD_DEV_DIST=1" in
`examples/validate-integrations.test.ts`. An operator who sets the variable
trusts a gitignored dist the agent may be able to write.

## Explicit changed paths are refused when they could dodge a glob

`packages/skill/src/changed-paths.ts#collectChangedPaths` calls
`packages/skill/src/changed-paths.ts#explicitPathIssue` on every `--paths` entry and exits 2
for a `..` segment, a `.` segment anywhere other than the one accepted leading
`./`, an empty segment (`a//b`, `.//x`), a leading `/`, or a backslash. They are
refused, not normalized, because `src/../secrets/k` never matched `secrets/**`
while naming a protected file. intent-guard's own git reads (`--staged`,
`--base`) are not subject to this. A caller that forwards paths through `--paths`
must read git with `-z` and never forward git's C-quoted form, which would
otherwise reach the budget quoted and match no glob. The shipped GitHub
Actions samples (`integrations/github-actions/*.yml.sample`) forward no
`--paths` list: they pass `--base`, so the gate lists the change itself;
"ships a GitHub Actions gate CI sample" in
`examples/validate-integrations.test.ts` asserts both samples carry `--base`
and neither `--paths` nor `--name-only`. Pinned by
`packages/skill/tests/base-ref.test.ts` ("refuses a --paths entry with a ..
segment instead of letting it slip past a protected glob", "refuses a leading ..
segment too, in report" and "explicit path shapes are refused like budget
globs"); the last is a group (`refuses a leading ./ followed by another . segment`, `refuses an
empty segment after ./`, `refuses an internal empty segment`, `refuses a leading
slash`, `refuses a backslash`). "still accepts a name that merely contains dots"
and "still accepts a single leading ./ and a trailing slash" in
`packages/skill/tests/base-ref.test.ts` guard against
over-refusing.

## The action does not write its JSON result under `.github/`

The validate step (`action.yml#runs.steps.validate`) takes the first segment of
`json-output` that is neither
empty nor `.`, strips its trailing dots and spaces, and
refuses it when, lower-cased, it is `.github`, so `./.github/x`, `.//.github/x`, `.GITHUB/x` and
`.github./x` are refused like `.github/x`. Before the run step
(`action.yml#runs.steps.run`) creates any
directory, it walks every component of the path under the
workspace, the target included, and refuses the write when one is a symlink.
Pinned by `examples/validate-action.test.ts` ("refuses the same directory
spelled another way", "refuses to write through a symlinked directory the
checkout carries" and "refuses to write through a symlink at the target path
itself"); "still accepts a path that only starts with the same letters" in the
same file guards
against over-refusing.

## A wildcard budget glob may not end in `/`

`packages/core/src/budget-paths.ts#validateBudgetGlob` refuses a glob that
contains `*` or `?` and ends in `/`. Such a glob is matched as written,
and no git path ends in `/`, so it matches no file. `freeze` and `import-spec`
refuse it; `check` and `report` warn on an already-frozen contract that
carries one, saying it protects nothing, on the same path to blocking in
2.0.0 as the other contract-level rules. Pinned by "rejects a wildcard glob
that ends in '/', which no git path can match" in
`packages/core/tests/budget-paths.test.ts`; by "refuses to freeze a contract whose
protected_paths carries a wildcard glob ending in '/'" in
`packages/core/tests/freeze-budget-paths.test.ts`; and by "warns without blocking
when a frozen contract carries a wildcard glob ending in '/', and says it
protects nothing" in `packages/core/tests/gate-budget.test.ts`.

## On a pull request the Action passes the base commit, by id

When the `base` or the `trust-base` input is empty on a pull request, the run step
(`action.yml#runs.steps.run`) fills it with a full commit id. On `pull_request`
with GitHub's own merge checked out (HEAD is `github.sha`, two parents, the second
the pull request's head) it is the first parent; otherwise it is the event's base
commit. Either has to be in the checkout. A ref in the checkout never chooses it,
since `origin` is the author's own repository when a fork is checked out:
`refs/remotes/origin/<base branch>` is only compared with it. That ref has to be
in the checkout too, and a contract, `config.yaml` or contracts archive that
differs there, under `.intent-guard/` or `.conductor/` of the project, is exit 2.

Before that, and with explicit inputs too, the event's pull request head has to be
in the checkout: the commit checked out, a parent recorded in that commit (read
from the commit object, so a shallow checkout has it), or an ancestor of it.
Anything else is exit 2, since there is no change there to judge. The step runs
git in the project directory, only after the `project` input has passed the check
for links, and refuses a directory laid out as a repository without a `.git`,
as the CLI does. An explicit input is passed as it is, and the comparison is
skipped when `trust-base` is one. Events that carry no pull request are unchanged. One
that carries a pull request and no base ref (`pull_request_review`) gets the check
for the head and no default base ("is not needed on an event with a pull request
and no base ref, but the pull request is").

Pinned by `examples/validate-action.test.ts` (describe block "action.yml: the base
commit of a pull request"). The list of files compared is held to what the
commands read from the base by "are the ones the Action compares with the base
branch" in `packages/skill/tests/pull-request-change.test.ts`.

Known limits. The files are compared with the base branch as the checkout has it,
so a rule that changes after the checkout is not seen until the next run. When a
workflow checks out a fork, that comparison looks at the fork's branch: the run
still uses the event's base commit, but a rule added to the base branch after it
is not noticed, a limit the default checkout does not have. With the head checked
out instead of GitHub's merge, the event's base commit can be older than the base
branch the head was last merged with, and changes of the base branch then count as
the pull request's; use the default merge checkout. An explicit `base` or
`trust-base` input is only as good as the remote it was fetched from.

## The shipped Actions samples read the rules from the base

Both `integrations/github-actions/*.yml.sample` files pass `--base
"refs/remotes/origin/$BASE_REF"` and `--trust-base
"refs/remotes/origin/$BASE_REF"` in their "Check
intent + budget" step, and pin an exact intent-guard version rather than
`@latest` in their install step
(`integrations/github-actions/conductor-drift-ci.yml.sample#jobs.intent-guard-drift.steps`,
`integrations/github-actions/conductor-vault-guard-ci.yml.sample#jobs.guardrails.steps`).
"ships a GitHub Actions gate CI sample" in
`examples/validate-integrations.test.ts` asserts both flags and the absence of
`guard@latest`. "pins every intent-guard version in the samples to the action
default, and vault-guard to one version" in the same file parses every
`intent-guard@` reference in both samples (the install line, the check step
and the comment naming the action tag) and requires each to equal the
`version` default in `action.yml`, so a release that bumps one and not the
other goes red. vault-guard has no default in this repository to follow: the
same test only requires every `vault-guard@` pin in the paired sample and in
`integrations/github-actions/README.md` to be one exact release.

## `check --base` without `--trust-base` names an edited control file

When a run has `--base` and no `--trust-base`, and the changed set includes
`.intent-guard/intent-contract.yaml`, `.intent-guard/config.yaml` or a path
under `.intent-guard/contracts/` (or the legacy `.conductor/` equivalents,
`packages/core/src/gate.ts#changedControlPaths`), the gate adds a warning naming each file
and the missing flag (`packages/core/src/gate.ts#checkGate`, wording in
`packages/core/src/gate.ts#unanchoredControlWarning`).
A warning never changes the status or exit code. Pinned by
`packages/skill/tests/base-ref.test.ts` ("warns, naming the contract and
the flag, and keeps the exit code", "carries the same warning in --json",
"names config.yaml too", "names an edited contracts archive entry too",
"still blocks the same change with --trust-base, and does not warn there",
and "does not warn when the change leaves every control file alone"); the
legacy directory, the archive in both directories, a `--project`
subdirectory, and the paths that must NOT count are pinned in
`packages/core/tests/gate-control-paths.test.ts`.

## A trailing `/**` covers the bare directory path

`packages/core/src/budget.ts#matchesGlob` compiles a trailing `/**` after a directory as that directory
OR anything under it, because git lists a
submodule pointer as the bare path. The slash stays mandatory before anything
further. Pinned by `packages/core/tests/budget.test.ts` ("matches the bare
root of a trailing /** (a submodule gitlink path)" and "does not stretch a
trailing /** past the segment boundary"), and end to end, with a real
submodule at the protected root, by `packages/skill/tests/base-ref.test.ts`
("--staged, when the pointer is moved and staged" and "--base HEAD~1, after
the moved pointer is committed").

## Spec extraction is heading-aware

`packages/core/src/extract.ts#segmentForExtraction` runs before any
clause is parsed. Out-of-scope headings (`packages/core/src/extract.ts#OUT_OF_SCOPE_PREFIX_RE`
and `packages/core/src/extract.ts#OUT_OF_SCOPE_EXACT_RE`) route their bullets and sentences to
`out_of_scope` only. A child heading with no kind of its own is neutral, and a
classified bold or colon pseudo-heading covers only the list under it
(`packages/core/src/extract.ts#segmentForExtraction`). In a problem section
(`packages/core/src/extract.ts#PROBLEM_HEADING_RE`; Introduction is not one) only explicit
prohibitions survive (`packages/core/src/extract.ts#PROBLEM_KEEP_RE`, applied by
`packages/core/src/extract.ts#problemProhibitions`). User story lines yield no prohibitions
(`packages/core/src/extract.ts#USER_STORY_RE`). Table rows are skipped
(`packages/core/src/extract.ts#TABLE_ROW_RE`). The positive-modal exemption is judged
per clause (`packages/core/src/extract.ts#CLAUSE_SPLIT_RE`) and covers only a "with no
<resource>" phrase (`packages/core/src/extract.ts#hasProhibitiveNo`,
`packages/core/src/extract.ts#isModifierOnlyNegation`). out_of_scope is ranked routed non-goals,
then explicit prohibitions, then the rest, and capped at the schema's 12
(`packages/core/src/extract.ts#OUT_OF_SCOPE_CAP`, applied in
`packages/core/src/extract.ts#draftContractDetailed`);
pinned by "ranks routed non-goals first, then explicit prohibitions, then the
rest" in `packages/core/tests/extract-headings.test.ts`. At that cap a long spec can lose explicit rules past the twelfth item;
see the CHANGELOG known limits.
import-spec keeps heading markers and opens each file with a level-1 heading
so a section never crosses a file boundary
(`packages/core/src/spec-bridge.ts#buildImportText`). Pinned by
`packages/core/tests/extract-headings.test.ts` (describe block "every
prohibition the base build kept is still kept"), which runs the
2026-10-13 reviewer probe cases against the base build's recorded output, and
by the rest of that file, where every rule has its own `describe`; and
by `packages/core/tests/spec-bridge.test.ts` ("routes a Kiro Non-goals
section to out_of_scope, never to in_scope", "ends a section at the file
boundary, so the next file is not swallowed", and "does not turn the
importer's own review reminder into an out_of_scope item").

This makes polarity right more often; it does not make it verified.
`import-spec` prints every item with a review notice
(`packages/skill/src/import-spec-cli.ts#REVIEW_NOTICE`, pinned by "lists every extracted
in_scope and out_of_scope item with a polarity warning" in
`packages/skill/tests/cli.test.ts`).

## A rule is never a sentence fragment

`packages/core/src/constraints.ts#extractConstraintsFromMarkdown` judges units from
`packages/core/src/constraints.ts#markdownUnits`, never physical lines: a line that
is not blank, a heading, a fence, a list marker or a switch into or out of a
table or blockquote continues the open unit. A unit over the schema's
300-character rule limit is judged one whole sentence at a time, and an
abbreviation such as "e.g."
ends no sentence. A unit ending in a colon right before a list is not a rule
(both in `extractConstraintsFromMarkdown`). So every rule is a whole paragraph,
a whole list item, or a whole sentence of one. Pinned by
`packages/core/tests/extraction-review-fixes.test.ts` ("does not turn an
intro line ending in a colon before a list into a rule" and "does not end a
sentence at e.g. when splitting a long paragraph"), and by
`packages/core/tests/extraction-quality.test.ts` ("joins a hard-wrapped
paragraph into one rule, never a fragment", "joins a wrapped list item and
keeps the next item separate", "does not mark the continuation line of a
wrapped rule critical on its own" and "splits a paragraph too long to be one
rule into whole sentences only").

Near-duplicates merge in `packages/core/src/constraints.ts#dedupeBy`
only with the same polarity, and a
superset absorbs a rule only when both carry the same drift tokens, because
folding a narrower rule into
a wider one lowers drift coverage. Pinned by "never merges rules of opposite
polarity" and "keeps both when the superset has words of its own, so the
narrower matcher survives" in `packages/core/tests/extraction-quality.test.ts`.

## import-spec never builds a contract from unlabelled text

`packages/core/src/spec-bridge.ts#selectLabelledSections` passes on
only the lines of labelled sections
(`packages/core/src/extract.ts#isLabelledScopeHeading`, over
`packages/core/src/extract.ts#LABELLED_SCOPE_RE` and the out-of-scope spellings); every
other line is dropped, and a file
with no labelled section contributes nothing
(`packages/core/src/spec-bridge.ts#buildImportText`; pinned by "does not read an
unlabelled file whole beside a labelled one" in
`packages/core/tests/extraction-review-fixes.test.ts`). Inside a
section, table rows (inside a scenario heading's body too) and Gherkin
scenarios and steps are dropped, all in
`packages/core/src/spec-bridge.ts#selectLabelledSections`, except that a Gherkin
line carrying an explicit prohibition marker is kept (next paragraph). The
scenario-body table guard is pinned by "drops a table row inside a scenario
heading's body, even one carrying a marker" in
`packages/core/tests/extraction-quality.test.ts` (2026-10-27: keeping table rows
inside a scenario turns it red; before that test the mutant survived). With
no labelled section in any file, the draft is emptied to one placeholder
in_scope item, no out_of_scope and one placeholder acceptance criterion, and
a warning names the headings looked for
(`packages/core/src/spec-bridge.ts#importSpecContract`;
printed by `packages/skill/src/import-spec-cli.ts`). Pinned by
`packages/core/tests/extraction-quality.test.ts` ("ignores prose outside a
labelled section, such as a competitor survey" and "yields an empty contract
and a warning naming the headings it looked for when nothing is labelled"),
and by "warns on
stderr and in JSON, names the headings, and lists the sections it read" in
`packages/skill/tests/extraction-quality-cli.test.ts`.

An explicit prohibition written as a Gherkin line is never dropped.
`packages/core/src/spec-bridge.ts#gherkinProhibitions` keeps a Then,
And or But step, or a non-step line of a scenario body, when it carries one
of the markers in
`packages/core/src/prohibition-markers.ts#EXPLICIT_PROHIBITION_MARKERS` (SHALL NOT, MUST NOT, never,
do not, don't), matched after
`packages/core/src/prohibition-markers.ts#normalizeMarkerText` (curly apostrophes and
whitespace runs). `packages/core/src/spec-bridge.ts#fromMarker`
normalises the kept line and splits it at semicolons; every clause that
carries a marker is kept as its own rule, cut at its own first marker, so
no subject in front of a marker becomes an in_scope item, and a clause with
no marker is dropped. Through the third fix round only the first clause was
kept, which lost "it must never call the ledger service" after a semicolon,
a rule 1.9.0 enforced (the review's g7). A Given or When step is always dropped, and so is an outcome written
with no, cannot, can't, should not, will not, won't, avoid or without; a
dropped Given or When step that carries a marker becomes an import warning
(`packages/core/src/spec-bridge.ts#droppedStepWarning`, added in
`packages/core/src/spec-bridge.ts#importSpecContract`). 1.10.0 dropped every Gherkin line,
which turned "Then the system SHALL NOT email the file" from a block in
1.9.0 into a pass. A dropped Then, And or But step (or scenario body line)
with a clause that carries should not, shouldn't, cannot, can't or avoid
(`packages/core/src/prohibition-markers.ts#SOFT_PROHIBITION_RE`) and
no kept marker, which 1.9.0 imported, becomes an import warning too
(`packages/core/src/spec-bridge.ts#hasUnkeptSoftClause`; message
`packages/core/src/spec-bridge.ts#unkeptStepWarning`, added in
`packages/core/src/spec-bridge.ts#buildImportText`). Such a line stays dropped: the
warning makes the drop visible, it does not import the line. No and without
are not warned about. Pinned by "warns, naming the step, when it drops a Then or
And step written with
should not or cannot" in `packages/core/tests/extraction-quality.test.ts`
(2026-10-27: emitting no such warning turns it red).

Kept lines are routed by heading, never by extraction re-reading their
marker: each file's kept lines are emitted as bullets under a level-1
`packages/core/src/spec-bridge.ts#GHERKIN_RULES_HEADING` ("Out of scope",
emitted in
`packages/core/src/spec-bridge.ts#selectLabelledSections`), the same path a spec's own Out of
scope section takes, and `packages/core/src/extract.ts#routedItemsFrom`
keeps each bullet's first sentence. The second fix round instead relied on
extraction reading the marker again, which needed a mid-sentence don't
pattern in extraction; that pattern blocked an ask such as "Add a mobile
toolbar. Users don't see the export button on mobile today." against
`src/export/button.ts` (1.9.0 and 1.10.0 pass it), and is reverted:
extraction's out_of_scope markers are the 1.10.0 list again.

No out_of_scope capture crosses a line.
`packages/core/src/extract.ts#expandProhibitionLists` reads the list after a prohibition verb
with `[^.!?\n]` and spaces and tabs only; with `[^.!?]` a comma list on one
line swallowed the prohibition on the next, which was then deduped away
(the 2026-10-18 review's g3). `packages/core/src/extract.ts#extractOutOfScope`
uses a space-and-tab tail as well, but
that change is defence in depth: its patterns run on `splitSentences`
output, which is already split at newlines, and restoring `\s` there leaves
every test green by construction.

Pinned by `packages/core/tests/extraction-quality.test.ts` ("keeps an
explicit prohibition written as a Then or And step, as out_of_scope", "keeps
an explicit prohibition in a scenario heading's body and in a bold Then
step", "still imports nothing from a scenario whose steps are all positive",
"drops a Given or When step even when it says never", "drops a bold When
segment that says never and keeps the Then segment of the same line" and "warns,
naming the step, when it drops a Given or When step that carries a
prohibition marker"), every case of `routes a kept Gherkin Then step with
... to out_of_scope, never to in_scope` (19 marker spellings with the
expected kept set written out in the test, not derived from the marker
module, in a spec with bullets and in one without; the keep must accept
exactly that set), and by `packages/core/tests/extraction-quality.test.ts`
("imports each kept Gherkin line as its own
out_of_scope item and blocks on it: %s", "routes
kept Gherkin lines through an Out of scope section, not through prohibition
re-extraction", "keeps every marked clause of a kept line
split at semicolons, so %s blocks", "keeps a
kept line's marked clauses only, so a following positive clause is not
forbidden", "keeps the 1.10.0 out_of_scope reading of
an ask with a mid-sentence don't" and "keeps the prohibition on the next line
its own item when a comma list ends a line"), every case of the two with a
`%s` (the review's g1, g3 and g4 for the first, its g7, four paths, for the
second); and end to end by "imports Then SHALL NOT and And
must never as out_of_scope, and check blocks on them" in
`packages/cli/tests/intent-guard.test.ts`.

Mutations run on 2026-10-18. First round: making `gherkinProhibitions`
return nothing turns the two keep tests red; keeping Given and When steps
turns `drops a Given or When step even when it says never` and `strips plain
Given, When, Then, And and But steps from a labelled section` red; removing
the marker filter turns `strips a scenario heading and its body from a
labelled section`, `strips a Feature block from a labelled section` and
`still imports nothing from a scenario whose steps are all positive` red.
Second round (those that still apply to the code as it stands): a local
keep list that adds "will not" turns the "will not" case red; not cutting
kept text at the marker turns all 12 kept-marker cases of the no-bullet
spec red; removing the Given and When check from the bold-step branch turns
`drops a bold When segment ...` and the warning test red; dropping the
warnings turns the warning test red. Third round: making
`normalizeMarkerText` a no-op turns 11 cases red (both shapes of `SHALL
NOT` with two spaces, must and not with a tab, `Do` and not with two spaces,
and both curly don'ts, plus the g1 case); emitting kept lines in place
instead of under the Out of scope heading turns the three straight and
curly don't bullet-shape cases, the g1 case and the routing test red;
restoring `[^.!?]` and `\s+` in `expandProhibitionLists` turns `keeps the
prohibition on the next line its own item ...` red. Fourth round: keeping
only the first semicolon clause turns all four g7 cases red; keeping a
marker-less clause too turns the four g7 cases and `keeps a kept line's
marked clauses only ...` red.

Known open: on the first fix round a kept And line also became an
acceptance criterion ("the exporter must never write to the audit log"), as
in 1.9.0. Kept lines now sit in an Out of scope section, which extraction
does not read acceptance criteria from, and the g1, g3 and g4 cases assert
that no acceptance criterion carries a kept line; but no mutation has been
shown to turn that assertion red on its own, so this stays open.

Path budgets an ask names are suggested only, never written: the
suggestion is computed in `packages/core/src/spec-bridge.ts#importSpecContract` and printed
from `packages/skill/src/extract-cli.ts#suggestedAllowedPaths`; pinned by "never writes a
suggestion into the draft" in `packages/core/tests/extraction-quality.test.ts`
and "extract prints suggested allowed_paths and
writes no budget" in `packages/skill/tests/extraction-quality-cli.test.ts`.

## A file-name keyword match alone is not drift, for out_of_scope only

Drift reads only the changed paths and the caller's `--signals`. The
pre-commit hook runs `check --staged` with no signals
(`packages/core/src/hook.ts#renderPreCommitHook`), and the GitHub Action builds its `check`
arguments with `--paths` and no signals (`action.yml#runs.steps.run`),
so where the gate blocks, a path is the only evidence there is.

`packages/core/src/drift.ts#targetTokens` builds a second token set
without the tokens that come only from a changed file's own name: directory
segments, path-category tokens and signal
tokens are in it. For an out_of_scope item, the match is demoted to partial
and not counted only when it has no evidence at all outside the file name: no
token in that second set, no slash path, no word of the item naming the
file under the closed rule in
`packages/core/src/tokenize.ts#namesChangedFile` (exactly the basename, the basename
without its final extension, or a `*.ext` word, case-sensitive), and no
whole basename under the safety net
`packages/core/src/tokenize.ts#mentionsChangedBasename` (called in
`packages/core/src/drift.ts#scoreDrift`).

The closed rule's words come from several readings of the whole item
(`packages/core/src/tokenize.ts#ruleReadings`): as written, with
markdown backslash escapes before ASCII punctuation undone
(`packages/core/src/tokenize.ts#MARKDOWN_ESCAPE_RE`), and with HTML
tags removed (every tag, `packages/core/src/tokenize.ts#HTML_TAG_RE`, and separately
only paired elements, `packages/core/src/tokenize.ts#HTML_ELEMENT_RE`), each also with
emphasis that spans more than one word removed
(`packages/core/src/tokenize.ts#stripMultiwordOnce`, a single linear
scan per marker; at most `packages/core/src/tokenize.ts#MAX_NESTING_PASSES`
layers of nested emphasis or HTML elements). The escape
is undone before any backslash is read as a slash, so `payment\_methods`
is payment_methods (1.10.1 read it as the path `payment/_methods`), while
the as-written reading keeps a real Windows path (`.\Dockerfile`). Each
word of every reading is compared in every form
`packages/core/src/tokenize.ts#wordForms` reaches: from the word as written,
each single-step reduction in `packages/core/src/tokenize.ts#reductions`
is applied to every form found so far
until no new form appears, and every form is a candidate. The reductions
are: backslashes read as slashes; a markdown link's text and target; a
leading `./`, `../` or lone `/`; a trailing footnote or reference marker;
a `*.ext` glob out of its emphasis stars; one layer of paired emphasis
(`packages/core/src/tokenize.ts#stripEmphasisOnce`); the same layer with code spans read
as literal text (`packages/core/src/tokenize.ts#stripEmphasisOutsideCode`); a
trailing possessive, a glyph of
`packages/core/src/tokenize.ts#POSSESSIVE_APOSTROPHES` and `s` or `S`, each followed by any combining
marks (`packages/core/src/tokenize.ts#POSSESSIVE_RE`), and a trailing glyph of the same set alone, the
plural possessive (`packages/core/src/tokenize.ts#TRAILING_APOSTROPHE_RE`), both
applied in `reductions`; every star,
when a star touches a
letter or digit, for emphasis inside a word such as `**Docker**file`
(in `reductions` itself); and `packages/core/src/tokenize.ts#trimEdges`,
which trims characters in the
Unicode punctuation, symbol and format classes
(`packages/core/src/tokenize.ts#EDGE_CHAR_RE`) from the ends, except `_`, `/`, `\`,
a leading `.` or `~` (`packages/core/src/tokenize.ts#KEEP_LEADING`,
`packages/core/src/tokenize.ts#KEEP_TRAILING`), and a leading star with a `.` right
after it, the star of a `*.ext` glob (`packages/core/src/tokenize.ts#edgeLeading`).
It gives three forms: the word trimmed all the way at both ends, and the
word with one character trimmed at the start only or at the end only.
Because every reduction is applied again to every form, the one-character
steps reach every partial trim too, each count off the start with each
count off the end, so a name that itself starts or ends with a symbol
(`+layout`, `!important`, `init.el~`, `#init.el#`) is still a form of
`"+layout".` or `(init.el~)`, not only its fully trimmed `layout` (the
2026-10-28 audit's B1: 1.10.2 trimmed all the way in one step only, and
SvelteKit route stems in quotes, parens or before a full stop passed where
1.10.1 blocked). A partial trim sits L + T steps deep, for L trimmable
characters at the start and T at the end, and the search stops at the
`packages/core/src/tokenize.ts#MAX_WORD_FORMS` cap of 512 forms per word, which is also what keeps one long
word linear. Deep wrapping reaches the cap first: in 44e4cd7, `+layout` in
21 quotes on each side, in 14 parens around backticks, or in 10 `*"` pairs
passed (the review of 44e4cd7, M1; 1.10.1 blocked the first two). So a word
whose search stops at the cap with forms still unread is not read as naming
nothing. `wordForms` reports it, and `namesChangedFile` also tests every
form that word did reach with `packages/core/src/tokenize.ts#edgeWraps`: true when the form is the basename or
stem with only leading-trimmable characters before it and only
trailing-trimmable characters after it, the same answer the one-character
trims give, computed directly in time linear in the word. A name wrapped
only in edge characters is therefore matched at any depth: `+layout` in 200
quotes, 100 parens around backticks, 100 `*"` pairs, `+++layout` in 60
quotes, `[+layout](./x)` in 60 quotes, and `_+layout_` or `__+layout__` in
200 quotes (the paired underscores come off at depth one) all block.

Cost: each reached form is scanned once, not once per changed path, and
before any scan a path is rejected unless its basename or stem contains the
form's core (what the full trim leaves), or, for a form made only of edge
characters, unless the name is made only of them too. Without that test a
rule holding one 1 KB symbol word took 47.7 s against 2000 changed paths
(the re-review of 7a081fc, R2); with it, the test below of that shape takes
about 240 ms.

The limit that remains, measured (the re-review of 7a081fc, R1): a name
that needs a footnote or reference marker stripped after a partial trim the
search never reached. `Do not edit` followed by `+layout[^1]` or
`+layout[1]` inside N quotes on each side, then a full stop, blocks with N
= 25 and passes with N = 60, against `src/routes/+layout.svelte`. 1.10.1
blocked both at any depth. Both are pinned as they stand, so a change in
either direction shows up as a test diff.
The trim is a class, never a list of wrappers: curly and low-9 quotes,
guillemets, CJK corner brackets, `$`, `@`, `#`, an ideographic full stop,
an ellipsis, a fullwidth or Arabic question mark, a danda and a zero-width
space are all trimmed without being named anywhere. Every intermediate form
is kept, so no reduction discards a form an earlier one reached. That does
not make the rule safe by construction: a name matches only if some chain
of reductions reaches it exactly. The first version of this rewrite
trimmed a glob's own star along with the quote or bracket in front of it,
so `'*.pem'.` reached only `.pem` and named nothing, a block-to-pass against
both 1.9.0 and 1.10.1 that no test caught because the property tests held
no glob. The property tests now cover four globs, and they, not this
paragraph, are the evidence. So a name written in markdown, typographic
quotes, an HTML code tag, by a relative path or link, or ending a sentence
in any script (`` `Dockerfile`. ``, `**CHANGELOG.md**.`,
`**payment**_methods`, `**Docker**file`, `'*.pem'.`, `(*.pem).`,
`./Dockerfile`, `[changelog](CHANGELOG.md)`, `{Dockerfile}`, `*.pem*`,
the curly-quoted Makefile, `<code>Makefile</code>`, `id\_rsa`,
`**Never touch the Dockerfile.**`) names the file. A dunder is both a
Python name and markdown bold, so both readings are kept: `__init__.py`
names `__init__.py` and also `init.py` (as its `init` token did in 1.9.0),
and `__Makefile__` names `Makefile`. 1.10.1 never stripped a dunder, which
made `__payment_methods__` a block-to-pass against 1.9.0. A
slash fragment reads backslashes as slashes and drops trailing sentence
punctuation from each segment
(`packages/core/src/tokenize.ts#slashJoinedFragments`), so `src\Dockerfile` and
`src/Dockerfile.` are the path `src/Dockerfile`. A home-directory path
(`~/Dockerfile`) names nothing, by ruling: it is outside the repository,
which is why a leading `~` is never trimmed.

The safety net `mentionsChangedBasename` folds the item and each changed
basename the same way (NFKC, format characters removed, markdown escapes
undone, lower case, `packages/core/src/tokenize.ts#foldForNet`) and is true when
the whole basename, extension included, occurs with no letter, digit, `_`,
`-` or path separator on either side and no `.` before it
(`packages/core/src/tokenize.ts#NET_NAME_CHAR_RE`, read in
`packages/core/src/tokenize.ts#mentionsChangedBasename`).
It never matches a basename without its extension, so `billing` against
`src/Billing.tsx` stays a pass (ruled case-sensitive), and never a name
behind a path separator (`~/Dockerfile`, `infra/Dockerfile`). It only stops
two demotions, this one and the cap in the next section, and both run only on
a match the tokens already made at full
strength, so it cannot create a block 1.9.0 did not have; it does make
`dockerfile` against `Dockerfile` and `codeowners` against `CODEOWNERS`
block again, as they did in 1.9.0. That check is in
`packages/core/src/drift.ts#scoreDrift`, in the out_of_scope loop; when there is
other evidence, the full
strength counts, name tokens included, subject to the cap in the next section.
Constraints are never demoted for a file name (the constraint loop of the same
function). The cap does apply to them, with the same named-file and slash-path
exemptions.

Matchers are built from `packages/core/src/tokenize.ts#prohibitedSubject`, the
rule without its leading negation;
`packages/core/src/tokenize.ts#stripEmphasis` removes only paired
emphasis markers and backticks, never an underscore inside an identifier:
`packages/core/src/tokenize.ts#EMPHASIS_RE` requires a non-alphanumeric
character on both sides of the markers, so `payment_method_ids` stays whole.
From `original_ask`, only sentences with no prohibition marker are
candidates for subtraction (`packages/core/src/extract.ts#askScopeSentences`),
and an ask
token that an out_of_scope item or a constraint uses is never subtracted
(`packages/core/src/drift.ts#scopeTokens`).

The second guard alone already implies the first, so the sentence filter in
`askScopeSentences` is defence in depth and has no test of its own. Proof:
every token drift scores a rule on is a token of `prohibitedSubject` of an
out_of_scope item or a constraint (`packages/core/src/drift.ts#scoreDrift`, once
in each loop), and each such token is in `ruleTokens`
(`packages/core/src/drift.ts#scopeTokens`). An ask token joins the scope set only
when no token of `ruleTokens` matches it (same function),
and `packages/core/src/tokenize.ts#tokensMatch` is symmetric, so no
ask token can match, and subtract, any token a rule is scored on, whether or
not its sentence was filtered. The scope set has no other reader in
drift.ts. The 2026-10-18 audit's mutant M1 (drop the filter) is therefore
equivalent and survives every test by construction (re-run 2026-10-18: all
459 core tests stay green with it applied). A consequence worth
knowing: as drift.ts stands, the ask's sentences subtract nothing from any
rule at all; only in_scope tokens do.

This changes what blocks: an out_of_scope match whose only evidence was a
file-name keyword used to soft-block. Pinned by
`packages/core/tests/extraction-quality.test.ts` ("does not count a match
on the file name only, and says why", "still counts a match on a directory of
the path", "still counts a keyword match in the content signals", "still
counts a rule that names the path itself", "counts a word that names the
changed file under the closed rule, and a *.ext word" and "does not demote a
constraint: a file name is often a constraint's only evidence"); by every case
of four groups of
`packages/core/tests/extraction-review-fixes.test.ts` ("a rule token equal to a
changed file's name is a path match", "constraints
keep their full strength; the name-only demotion is out_of_scope only", "an
underscore inside an identifier is part of the identifier" and "a
prohibition in the ask is never subtracted as agreed scope"); and
by "is strong when Never commit
.env files is touched by apps/web/.env.local" in
`packages/core/tests/match-strength.test.ts`.

The markdown-wrapped and punctuated forms are pinned by
`packages/core/tests/file-name-rule.test.ts` ("names the
file: %s against %s", "reduces until the word stops changing: %s against %s",
"strips emphasis inside an
identifier: %s against %s", "never strips an underscore that is part of an identifier",
"still names a dunder file whose underscores look like emphasis", "stays
closed: case-sensitive, no substring, no other extension" and
"counts the match in drift, not as file name only: %s against %s"), every case
of each; and end to end by the first two cases of
"extract %j, freeze, stage %s: check --staged exits 1" in
`packages/cli/tests/intent-guard.test.ts`. The two-underscore boundary is
pinned by "leaves an identifier with two underscores whole" and "still blocks
a rule naming a two-underscore directory" in
`packages/core/tests/file-name-rule.test.ts`. Mutations run on 2026-10-18: a
single trim-and-strip pass instead of the loop turns both `reduces until the
word stops changing` cases red; dropping `stripEmphasis` from the reduction
turns 11 cases red, and both end-to-end cases; stripping every underscore
from the word turns the three `strips emphasis inside an identifier` cases
and the `**payment**_methods.` drift case red; dropping the word-boundary
lookarounds from `EMPHASIS_RE` turns `leaves an identifier with two
underscores whole`, `still blocks a rule naming a two-underscore directory`
and the `_payment_methods_` case red.

The second fix round's forms are pinned by every case of
"blocks: %s against %s" and "stays a pass, as in 1.9.0 or closed by rule: %s
against %s" in `packages/core/tests/file-name-rule.test.ts` (the 2026-10-18
review's probes, and its negative controls), every case of
"namesChangedFile reads %s as naming %s" in
`packages/core/tests/file-name-rule.test.ts`, and "keeps a dunder name whole
and also reads its underscores as emphasis" in the same file (renamed 2026-10-27, when the
dunder guard below was removed). Mutations run on
2026-10-18: no leading `./` strip turns `/Dockerfile` and the three `./`
cases of `namesChangedFile reads` red (the `./` drift cases also block
through the slash-fragment path); no link handling turns five link cases
red; no brace trimming turns both `{Dockerfile}` cases red; no starred-glob
form turns both `*.pem*` cases red; keeping trailing punctuation on slash
segments turns `src/Dockerfile.` and `config/.env.local.` red; no dunder
guard turns `pkg/init.py` and the dunder test red; a single pass instead of
the loop still turns both `reduces until the word stops changing` cases red.
Third round (backslash paths, `../`, footnote and reference markers, the
review's cases5): no backslash conversion in `wordForms` turns the `.\` and
`..\` cases of `namesChangedFile reads` red; no backslash conversion in
`slashJoinedFragments` turns `src\Dockerfile` red; no trailing-marker strip
turns the three marker cases of both `blocks` and `namesChangedFile reads`
red; `LEADING_PATH_RE` without `../` turns the `..\` and `../` cases of
`namesChangedFile reads` red. Those 2026-10-18 rows ran against the
1.10.1 loop and its closed trim lists, which the 2026-10-27 rewrite
replaced; the rows that still name live code are re-run below.

The 2026-10-27 forms (B1 of that audit: the sixth block-to-pass in this
function) are pinned by `packages/core/tests/file-name-rule.test.ts` (describe
block "the closed file-name rule reads typographic, escaped and sentence-wide
wrapping (B1)", "namesChangedFile reads %s as naming %s", "blocks in
drift: %s against %s", "still
reads a real Windows path, whose backslash is not an escape", "removes
emphasis that spans words without reading a dunder's underscores as its
close", "removes a lone HTML tag as well as a paired one, and keeps <Name>
itself", "never trims the characters that are part of a name" and "keeps
the dunder form and the emphasis-stripped form as candidates"), the two `%s`
tests with every case (each audit reproduction); by every
case of "blocks where the closed rule does not read the name: %s against %s"
and "does not fire: %s against %s" in
`packages/core/tests/file-name-rule.test.ts` and by "leaves the ruled
case-sensitive stem cases a pass in
drift" in the same file for the safety net; by the three property tests, "names the file
through every pair of wrappers, escaped or not, with a suffix", "names the
file inside emphasis that spans the whole rule" and "blocks in drift through
every single wrapper and suffix" in the same file, which wrap 24 protected names and four
`*.ext` globs in every pair of 25 wrappers (14 of the names, added on
2026-10-28, start or end with a symbol of their own: `+layout`,
`+layout.svelte`, `+page.server`, `+page.server.ts`, `!important`,
`!important.css`, `%env`, `@modal`, `#init.el#`, `$payments`,
`~$report.docx`, `init.el~`, `notes+` and `migrate!`); by every case of two
groups of `packages/core/tests/file-name-rule.test.ts` ("a *.ext glob beside
punctuation, quotes, backticks or parens" and
"emphasis inside a word"); by every case of two more groups of
`packages/core/tests/file-name-rule.test.ts` ("reading a long adversarial rule
stays fast" and "reading time grows linearly
with the rule's length"), the first with each case bounded at 15 s and a 30 s
test timeout (see below for
what that bound does and does not catch); by "leaves an identifier with a trailing
underscore segment whole" in `packages/core/tests/file-name-rule.test.ts` for the
`EMPHASIS_RE` lookbehind; and end to end
by the seven B1 cases and the three glob cases of "extract %j, freeze,
stage %s: check --staged exits 1" in `packages/cli/tests/intent-guard.test.ts`. Mutations run on 2026-10-27 after the
fix round for the review of c5532a3, each against `file-name-rule.test.ts`
only unless named: `trimEdges` trimming a glob's own star again turns 33 red
(and the three glob end-to-end cases); no intraword star reduction turns
the 3 `emphasis inside a word` cases red; the old multi-word emphasis regex
in place of `stripMultiwordOnce` makes the timing tests run for more than
20 minutes before being killed (the bound was 2 s then; the 2026-10-28 audit
re-measured this row at the 15 s bound: `repeated underscore pairs` took
328738 ms); no `MAX_NESTING_PASSES` cap on the emphasis passes runs `deeply
nested emphasis` for more than 5 minutes before being killed; a multi-word
close that may sit beside its own character turns 2 red; no multi-word
emphasis strip turns 2 red; `EDGE_CHAR_RE` as the old closed ASCII list
turns 21 red. One survivor is recorded, not fixed: dropping the whitespace
requirement of a multi-word pair survives, an equivalent mutant now that
both readings of single-word emphasis are kept anyway.

What the 15 s bound catches, as measured on 2026-10-28: the cubic regex and
the uncapped emphasis loop, each slower by a factor of more than 20. What it
does not catch: a constant-factor or mildly quadratic slowdown. The deeply
nested emphasis case takes about 1.3 s, so a tenfold slowdown still passes,
and the uncapped HTML element loop (`deeply nested HTML elements` near 1 to
3 s against 33 ms capped) passed it, which left that cap unpinned through
1.10.2. The release raised the bound from 2 s because the deeply nested case
ran over 7 s on a heavily loaded machine. The scaling group,
`packages/core/tests/file-name-rule.test.ts` (describe block "reading time
grows linearly with the rule's length"), pins growth instead of a wall-clock
time: a rule four times as long must take under ten times as long, taking
the fastest of three runs at each size. Linear measured 4.2 to 5.9 here;
quadratic is about 16. The HTML element loop without its
`MAX_NESTING_PASSES` cap measured 23 and turns `deeply nested HTML elements`
red there, so that cap is now pinned. A quadratic mutant that revisits closes
(resetting the close cursor per open in `stripMultiwordOnce`) is equivalent on
these inputs, which never revisit a close, and survives both groups. The rows below were
measured on c5532a3 before that round and were not re-run, except those
just listed (that round's `EDGE_CHAR_RE` row was recorded as 19 red; the
review measured 20 on c5532a3, and with the safety net also removed the two
curly-quote end-to-end cases go red); no
markdown unescape turns 6 red (the `id\_rsa` and escaped dunder drift cases
stay green through the safety net, which unescapes on its own); no tag
readings at all turns 4 red; no every-tag reading turns the lone-tag test
red; no paired-element reading turns 2 red; no multi-word emphasis strip
turns 2 red; no emphasis reduction in `reductions` turns 14 red;
reinstating the 1.10.1 dunder guard turns 4 red; a multi-word close that
may sit beside its own character turns 2 red; the safety net removed from
drift turns its 4 block cases red (and none of the B1 drift cases, so the
closed rule carries them alone); the net without its path-separator
boundary turns 3 red; the net case-sensitive turns 3 red; the net without
its left `.` boundary turns `prod.Dockerfile` red; trimming a leading `.`
turns 5 red, a leading `~` 2, a leading `_` 3 and a trailing `_` 1; the
`EMPHASIS_RE` lookbehind removed turns 1 red. One mutant survived and was
removed as equivalent: a second trim that kept emphasis stars, since
`stripEmphasisOnce` reads a pair anywhere in a word and the untrimmed form
is always kept. The 1.10.0 compatibility reduction in `wordForms` (the
2026-10-27 audit's N4c) went with the rewrite, on the stated ground that it
trimmed a subset of what `trimEdges` trims, from a form that is still kept.
That inference was wrong. Trimming a subset of the characters gives a
different form, not one the wider trim dominates: the old reduction stopped
at a character it did not list, so `"+layout".` reduced to `+layout`, while
the 1.10.2 trim went straight on to `layout`. That was the 2026-10-28 audit's
B1, a block-to-pass against 1.10.1 for SvelteKit route stems. Since then
`trimEdges` also gives the one-character trims, so every partial trim is a
form up to the 512-form cap, and past the cap `edgeWraps` finds the same
partial trims directly (above). Pinned by
`packages/core/tests/file-name-rule.test.ts` (describe block "a name that itself
starts or ends with a symbol (2026-10-28 B1)",
"namesChangedFile reads %s as naming %s" and "blocks in drift: %s against %s"),
every case of both (each audit reproduction, plus symbol-ended and symbol-led-and-ended
names), and by the property tests above. The safety net's right-hand `.`
(the audit's N3: `Dockerfile.prod` fires the net, and drift still proceeds
because no token matches) is pinned by both cases of "fires on a right-hand
dot and a letter, yet drift proceeds: %s against %s" in the same file. Mutations re-run on
2026-11-01 against `file-name-rule.test.ts` only, which has grown since the
2026-10-28 counts of 31, 21 and 31: `trimEdges` giving only its full trim
(the 1.10.2 behaviour) turns 62 red (60 before the two 2026-11-01 property
tests were added, the 2026-11-01 audit's own count); no one-character trim
at the start turns 51 red; none at the end turns 60 red. Not re-run on
2026-11-01, so still the 2026-10-28 counts: the safety net refusing a right-hand `.`
turns 4 red (its two `codeowners.` and soft-hyphen `Makefile.` block cases
and the two right-hand-dot cases); the HTML element loop uncapped turns the
HTML scaling case red (ratio 23). Every property case passes with the cap at
128 and one fails at 32, but that is headroom for the property test's
shallow wrapping only; deep wrapping is what the cap fallback is for.

The cap fallback (the review of 44e4cd7, M1) is pinned by
`packages/core/tests/file-name-rule.test.ts` (describe block "a
symbol-led name is matched at any wrapping depth (review of 44e4cd7, M1)",
"names the file: %s", "blocks in drift: %s",
"names the file: 60 quotes around intraword emphasis" and
"stays closed on a deeply wrapped word that is not the name"), every case of the
two with a `%s`. The cap
itself is pinned by "reads three long symbol words in a child process within
15 s" in the same file, which runs the built module in a child process killed at 15 s,
because an uncapped search is a synchronous loop the test timeout cannot
interrupt; and by the two one-word rows of the scaling group. Mutations run
on 2026-10-28 against `file-name-rule.test.ts` only, and re-run for the
first one on 2026-11-01: no fallback (the 44e4cd7 behaviour) turns 24 red
(20 on 2026-10-28, before later tests were added), the reviewer's three
cases among them;
`edgeWraps` ignoring the trailing side, or the
leading side, turns `stays closed on a deeply wrapped word that is not the
name` red; `MAX_WORD_FORMS` at 512000000 turns the child-process test red
at 15 s (SIGTERM) instead of hanging. The cost precheck is pinned by
"reads a capped word against 2000 changed paths in well under the timing
bound" in the same file (removing it: 10.7 s against a 5 s bound, red, and every correctness
test stays green, so it changes cost only) and by "still names an
all-symbol file past the cap" in the same file (an all-edge form always rejected: red). The
two known limits are pinned by both cases of "known limit: %s blocks at 25
quotes and passes at 60" in the same file, and the underscore cases by both cases of "blocks
at any depth: %s" in the same file. One reviewer option was tried and
dropped: emitting the full trim with up to two trimmed characters kept at
each end survived every test with the fallback in place (an equivalent
mutant), and covers only names with at most two own edge symbols, so the
fallback alone carries the claim.

The pin in this repository's own CI is pinned by "pins the
@vaultcompass/intent-guard devDependency to ci.yml's intent-guard-version"
in `examples/validate-integrations.test.ts`; setting the devDependency back
to 1.2.1 turns it red. The other three gate devDependencies have no test,
because their pins live in the conductor action's defaults; CONTRIBUTING
says each pin change moves them.

## One loosely contained word of a longer rule is a partial match

`packages/core/src/tokenize.ts#tokensMatch` accepts containment either way
from four characters, so the path word `auth` matches the rule word
`authentication`. Until issue 227 that one word was coverage 0.5 of a
two-word rule, a strong match, and blocked.
`packages/core/src/tokenize.ts#capLoneContainedWord` now runs on the result of
`packages/core/src/tokenize.ts#matchStrength`, in both loops of
`packages/core/src/drift.ts#scoreDrift`, and returns partial for a strong
match when both of these hold:

- the only evidence is one word of the rule, and every target word it matches
  is a loose match (`packages/core/src/tokenize.ts#matchesClosely` is false):
  the target word does not start with the whole rule word, and is not a
  prefix of it with at most
  `packages/core/src/tokenize.ts#MAX_STEM_LEFTOVER` characters left over, not
  counting a regular plural ending of the rule word
  (`packages/core/src/tokenize.ts#pluralEndingLength`), so "lockfiles" is
  judged as "lockfile" on `lock`;
- the rule has two or more words that are not in
  `packages/core/src/tokenize.ts#UNCOUNTED_WORDS`, a closed list of leftover
  negation and modal words, action words and generic nouns. That list is read
  for this count and nowhere else. So "Authentication cannot change" and
  "Authentication will not change" have one counted word and still block. A
  contraction is listed both as the fragment the tokenizer leaves ("isn") and
  as the word without its apostrophe ("isnt"), from
  `packages/core/src/tokenize.ts#NEGATION_FRAGMENTS`.

The plural ending is judged by spelling: "s", or "es" after ss, x, sh, a
consonant and ch, or a consonant and i, and none for a word ending in ss, us,
is, ics, series or species. A word outside those endings that is not a plural
("sometimes") still loses its "s". That can only keep a match strong that was
strong before issue 227: `tokensMatch` decides what matches, and it does not
read the ending.

Any word outside `UNCOUNTED_WORDS` counts, whether or not it names a second
thing, so right blocks are lost: "Do not migrate authentication", "Do not change the
authentication service", "Do not change the authentication component" and
"Authentication is frozen" pass on `src/auth/session.ts`. The known ones are
listed as costs in the README, the CHANGELOG and docs/cli-reference.md, and
pinned by the first title below.

A match this lowers is not silent. The `lowered_loose_word` field of
`packages/core/src/drift.ts#DriftFinding` holds the rule word, on that finding
and no other, and when the run passes
`packages/skill/src/check-cli.ts` prints one line for each from
`packages/core/src/format-drift.ts#loweredMatchLines`: the rule, the changed
paths and `protected_paths` as the way to block. A run that blocks prints what
it did before, so one blocked by the budget or the contract state while the
drift action is `proceed` names no lowered finding in text. An out_of_scope
match that is also file-name-only is partial without the cap and is not
marked.

The first condition is directional on purpose. In `billingservice` the
evidence is the whole of "billing", so "billing totals" stays strong; in
"authentication" the evidence is only the four letters of `auth`. The accepted
cost is a coincidence: "port mapping" on `portfolio` still blocks, as before.

The words counted are the ones left after in_scope subtraction, the same set
coverage is measured on. A constraint or an out_of_scope item with a slash
hit, or one that names the changed file under
`packages/core/src/tokenize.ts#namesChangedFile` or
`packages/core/src/tokenize.ts#mentionsChangedBasename`, has more evidence
than the word and is not capped.

It only narrows. It returns its input unless that is strong, and then it
returns strong or partial, whatever the thresholds are. The per-rule finding
stays, with the same `matched` and the same fingerprint. The one finding that
can go is `ac_divergence`, which is derived from strong out_of_scope matches.
`tokensMatch` is unchanged, because it also decides in_scope subtraction, and
a stricter match there would subtract less and could block what passed.

One exact word of a two-word rule is still strong: "Never add a runtime
dependency" blocks on a directory named `runtime`. That is the second question
of issue 227 and is not decided.

Pinned by `packages/core/tests/match-strength.test.ts`: "no longer blocks, and
says which word was loose: %s against %s", "marks only a match this rule
lowered", "reports a critical
constraint as possible and does not block: %s against %s", "reports an
out_of_scope item as possible and does not block: %s against %s", "does not
block on the out_of_scope item extract drafts from the ask of issue 227",
"applies whatever strong_coverage is set to", "still blocks a critical
constraint on %s: %s against %s", "still blocks an out_of_scope item on %s: %s
against %s", "keeps the block of a critical constraint: %s against %s", "keeps
the block of an out_of_scope item: %s against %s", "counts no action word,
generic noun or leftover negation, in any listed form, wherever it stands",
"counts no contraction that is stripped from the start of a rule when it stands
inside one", "counts only words
left after in_scope subtraction", "still blocks a constraint and an
out_of_scope item that name the changed file: %s against %s", "still blocks an
out_of_scope item that writes out the changed path", "does not count a
constraint noise word as a second piece of evidence", "sets a leading %s
aside, so a rule with one word after it still blocks" and "only narrows: over
the dogfood corpus and these pairs, no finding appears, disappears or gets
stronger". Mutations run on 2026-12-24 against that file as it was then: a
stem leftover of 1
turns 3 red, and of 5 turns 2 red; reading a rule word anywhere in the path
word as close turns 2 red, and only an equal one 17; no slash-path exemption
for an out_of_scope item turns 1 red; no named-file exemption for a constraint
turns 2 red; an empty `UNCOUNTED_WORDS` turns 65 red. On 2026-12-29, taking
"will" out of `UNCOUNTED_WORDS` turns 3 red, and taking "isn" out of
`NEGATION_FRAGMENTS`, which also drops "isnt", turns 5 red. On 2026-12-30,
taking "can" out of it turns 6 red; counting a plural ending as left over
turns 17 red; reading every word that ends in "s" as a plural turns 12 red;
and dropping "ss", "x" or "sh" from
`packages/core/src/tokenize.ts#ES_PLURAL_RE`, or "species" from
`packages/core/src/tokenize.ts#NOT_A_PLURAL_RE`, turns 2 red each.

The text output is pinned by `packages/skill/tests/lowered-match-text.test.ts`,
which runs the built CLI: "names the rule, the staged path and the way to
block, on an ok run", "prints one line per lowered rule, an out_of_scope item
included, and only the paths that matched", "carries the loose word in --json
and prints no text", "prints only the ok line when nothing was lowered, a
partial match included" and "leaves a blocked run as it was: the finding is in
the drift list, or not printed when only the budget blocks". Not printing the
lines turns 5 of its 8 tests red (2026-12-29).

## SKILL.md commands run from an installed package

Every intent-guard command in `packages/skill/*/SKILL.md` is `npx --no-install
@vaultcompass/intent-guard <command>`, which exits non-zero naming the package
where it is not installed, and each skill tells the agent that a failed or
empty run did not happen. `packages/skill/tests/skill-docs.test.ts` lints the
four files and runs the documented form in a temp project without the package
("exits non-zero with a message naming the package in a project that does not
have it" in `packages/skill/tests/skill-docs.test.ts`) and with it installed
("runs the published CLI in a project that has
it installed" in the same file), on a PATH and npm prefix stripped of any other intent-guard.
On an ordinary machine npx may run an intent-guard already on PATH or in a
global install instead, which can be stale; each skill says to check `--version`
(pinned by `warns that npx may run a stale global copy and says to check the
version`).

## A possessive and an italic code span reach the bare name

Two classes of name blocked in 1.9.0 and passed in every 1.10 release
until the 2026-11-01 audit's B1, and the 1.10.2 "Not restored" list named
neither. Both are now reductions in `packages/core/src/tokenize.ts#reductions`, so each only adds a candidate form
and never removes one, and the closed rule still needs some form to equal
a changed file's basename or stem exactly.

- A possessive. The apostrophe is one glyph of the fixed set
  `packages/core/src/tokenize.ts#POSSESSIVE_APOSTROPHES`, 31 glyphs:
  ASCII, U+2019, U+2018, U+02BC (modifier letter apostrophe), U+00B4
  (acute accent, a German keyboard's apostrophe key), U+2032 (prime),
  U+FF07 (fullwidth), a backtick, U+201B (reversed-9 quote), U+02B9
  (modifier prime), U+055A (Armenian apostrophe), U+A78C (saltillo),
  U+2035 (reversed prime), U+FF40 (fullwidth grave), U+02C8 (modifier
  vertical line), U+02BB (modifier turned comma), U+02BD (modifier
  reversed comma), U+05F3 (Hebrew geresh), U+1FBF (Greek psili), U+1FBD
  (Greek koronis), U+02EE (modifier double apostrophe), U+0313 (combining
  comma above), U+2033 (double prime), U+275C (heavy comma quote ornament)
  and U+FE10 (vertical comma presentation form), plus U+1FFD (Greek oxia),
  U+1FEF (Greek varia), U+0343 (combining koronis) and U+0374 (Greek
  numeral sign), the canonical equivalents of U+00B4, the backtick, U+0313
  and U+02B9, U+A78B (capital saltillo) and U+275B (heavy turned comma
  quote ornament). It is a set, not a Unicode
  property: a glyph outside it is not read as an apostrophe, and a
  combining mark between the name and the glyph is not read past. Two
  reductions in `reductions` use it. `POSSESSIVE_RE` gives the form without
  a trailing glyph of the set, any combining marks, an `s` or `S` (ASCII,
  or fullwidth U+FF53 and U+FF33) and any combining marks, after at least
  one other character; the glyph may close a quote of its own
  (`'Dockerfile''s`). `TRAILING_APOSTROPHE_RE` gives the form without a
  trailing glyph of the set and any combining marks after it, the plural
  possessive (`Payments'`). `trimEdges` already removed the glyphs that are
  punctuation or symbols there, but not the nine that are Unicode letters
  (U+02BC, U+02B9, U+02C8, U+A78C, U+A78B, U+02BB, U+02BD, U+02EE,
  U+0374), the combining U+0313 and U+0343, or any glyph followed by a
  combining mark. History: 1.10.4 took
  only ASCII and U+2019 with a lowercase `s` (the 2026-11-06 audit's B1);
  1.10.5 took the first fifteen glyphs above, a combining acute after ASCII
  only, and no plural for the letter glyphs (the 2026-11-08 re-grade's B1);
  each of those passed where 1.9.0 blocked. The pattern is built from code
  points, so the source holds no invisible glyph. The form it
  came from is kept, so a file whose own name ends in `'s` is still read
  whole. Because every reduction is applied again to every form, the
  possessive comes off before or after the edge trim, a backtick span, a
  quote or a paren: `PaymentProcessor's`, `` `router`'s ``, `'+layout's`,
  `(PaymentProcessor's)` and `PaymentProcessor's.` all reach the stem.
  Pinned in `packages/core/tests/file-name-rule.test.ts`, whose own list of
  the class is written apart from the source: "holds the same glyph set as
  the class this file lists, no wider and no narrower" in the same file compares the two;
  "names the file with every generated singular possessive: %s" and "names the
  file with every generated plural possessive: %s" in the same file cross every glyph, bare and
  with each of three combining marks, and every `s` with and without a
  mark, with plain, code span, italic, bold, sentence-end, CRLF and
  uppercase contexts; "keeps every generated look-alike a pass" in the same file holds the
  controls (`router's` against `routers.ts`, `Payments'` against
  `Payment.ts`, a glyph followed by `x` or `ss`).
- A code span is literal. `packages/core/src/tokenize.ts#stripEmphasisOutsideCode`
  (its form is pushed in `packages/core/src/tokenize.ts#reductions`) masks each backtick pair with a
  private-use character, removes one layer of paired emphasis with
  `EMPHASIS_RE`, and puts each span back with its backticks. So in
  `` _`__init__`_ `` only the outer underscores are emphasis, the form
  `` `__init__` `` is reached, and the edge trim takes it to `__init__`.
  `stripEmphasisOnce`, which removes the backticks first and so pairs the
  dunder's own underscores, still runs and its forms are kept. A lone
  backtick with no pair is literal too, so `` _Dockerfile`s_ `` loses its
  emphasis with the backtick kept and the possessive then reaches
  `Dockerfile`. A word that already holds a private-use character is left
  to `stripEmphasisOnce` alone (`packages/core/src/tokenize.ts#PRIVATE_USE_RE`): read
  back as a span that does not exist, it would come out as `undefined`.
  The exported `stripEmphasis`, which builds the matchers'
  tokens, is unchanged: `__init__` and `init` tokenize the same.

Neither can create a block that 1.9.0 did not have: `namesChangedFile`
only stops the file-name-only demotion of a match the tokens already made
(`packages/core/src/drift.ts#scoreDrift`). Look-alikes stay a pass: `the router's`
against `src/routers.ts` or `src/Router.ts`, `the sync's` against
`src/SyncStatus.tsx`, `` _`init`_ `` and `` `_init_` `` against
`pkg/__init__.py`, `the router` with each new apostrophe glyph but the
backtick against `src/routers.ts`, and `the ROUTER'S` against
`src/Router.ts`. The backtick is the exception because removing a lone
backtick is its own reduction, which reads `` router`s `` as `routers`,
as it did before this change.

Pinned by every case of "blocks %j against %s" in
`packages/core/tests/audit-2026-11-01.test.ts`, in its groups
`packages/core/tests/audit-2026-11-01.test.ts` ("a possessive name blocks as it did in 1.9.0
(2026-11-01 audit B1)" and "an italic code span around a dunder blocks as it
did in 1.9.0 (2026-11-01 audit B1)"), each asserting soft_block at 71,
the published 1.9.0 result; by
`packages/core/tests/audit-2026-11-01.test.ts` ("never reads a possessive's remainder as a
name the file does not have", "only stops a demotion, so a possessive with
no token match still proceeds", "still names a file whose own name ends in
an apostrophe and s", "keeps the controls that blocked in every release
blocking" and "proceeds on %j against %s"), every case of the last; by
`packages/core/tests/file-name-rule.test.ts` ("names the file with a
possessive after every wrapper (2026-11-01 audit B1)" and "names the file
inside an italic code span, underscore-led names included (2026-11-01 audit
B1)"); and end to end by `packages/cli/tests/audit-2026-11-01.test.ts`
("blocks a dunder in an italic code span through extract, freeze and check"
and "blocks a possessive in a hand-edited contract through drift --ci
--contract"). Mutations run on 2026-11-01 against
`audit-2026-11-01.test.ts`, `file-name-rule.test.ts` and `drift.test.ts`:
no possessive reduction turns 19 red; no code-span reading turns 6 red.

The 2026-11-06 widening is pinned by `packages/core/tests/file-name-rule.test.ts`
(describe block "a possessive with any apostrophe glyph or an uppercase S blocks
(2026-11-06 audit B1)", "blocks PaymentProcessor's with
the %s", "blocks the router's with the %s", "blocks a possessive with an
uppercase S: %j against
%s", "reads a lone backtick as literal inside emphasis, so an italic backtick
possessive blocks", "leaves a word that already holds a private-use character
to the plain emphasis strip (2026-11-06 audit N7)" and "keeps a
look-alike a pass: %j against %s"): every case of each, the first two with one
per glyph, each soft_block at 71. Mutations run on 2026-11-06 against
`file-name-rule.test.ts`, `audit-2026-11-01.test.ts` and `drift.test.ts`: the
1.10.4 pattern turns 18 red (the 15 glyph and uppercase cases, the italic
backtick case, the N7 case's positive half and the property test); dropping
the lone-backtick reading turns the italic case and the property test red;
dropping the private-use guard turns the N7 case red.

The 2026-11-08 widening (the ten further glyphs, combining marks, and the
trailing-glyph reduction) is pinned by
`packages/core/tests/file-name-rule.test.ts` (describe block "a possessive
with any glyph of the apostrophe class names the file (2026-11-08 re-grade
B1, generated)"), described above, by "holds the same glyph set as the
class this file lists, no wider and no narrower" in the same file, and by the property test
"names the file with a possessive after every wrapper (2026-11-01 audit
B1)" in the same file, which now runs, after every wrapper, every glyph of the class with an
`s`, with a combining mark and an `s` with a dot above, and bare; the `s`
and the mark rotate with the wrapper, so across the wrappers every glyph
meets each `s` and each mark. Mutations run on 2026-11-08 against
`file-name-rule.test.ts`: dropping the ten glyphs turns 39 red; dropping the
combining marks from `POSSESSIVE_RE` turns 10 red (every singular context
and the property test); dropping them from `TRAILING_APOSTROPHE_RE` turns 7
red (every plural context); dropping the trailing-glyph reduction turns 9
red (every plural context, the end-to-end case and the property test).
The review of that fix added the six glyphs U+1FFD, U+1FEF, U+0343,
U+0374, U+A78B and U+275B to the source set and to the test's own list;
dropping those six from the source turns 31 red (each glyph's two named
cases, the set comparison, every generated singular and plural context,
the end-to-end case and the property test).

## A gate with no contract and require-frozen off says nothing was checked

With require-frozen off and no contract, `packages/core/src/gate.ts#checkGate` scores nothing,
because there is nothing to score against. It returns status `ok` and exit
code 0, as before, plus `skipReason` set to
`packages/core/src/gate.ts#NO_CONTRACT_SKIP_REASON`, which names both the current and the
legacy contract path the gate searches. No other result carries
`skipReason`. `check` prints `Intent Guard gate: skipped, no contract to
check against` with no check mark, never the ok line, whenever
`skipReason` is set on `packages/skill/src/check-cli.ts#result`.
`report` prints `Status: ok` and
then `Skipped:` with the reason
(`packages/core/src/report.ts#renderConductorReportMarkdown`), and
`report --json` carries it as `gate.skipReason`. With a contract present,
frozen or not, status is `ok` or `blocked` as before, with no `skipReason`
key. When at least one path changed, the ok line is the same as before, byte
for byte: `Intent Guard gate: ok` after the check mark. When no path changed,
that line reads `Intent Guard gate: ok, 0 changed paths judged` instead. With
require-frozen on, a missing contract still blocks.

The status stays `ok` on purpose. Conductor 0.16.0 reads only `ok` and
`blocked` from this gate's `status` and raises
`conductor/gate-output-unparseable` on anything else, and on a push run
with no base it spawns this gate directly with `--no-require-frozen`, so a
new status value would break every such run. `GateStatus` is still `"ok" |
"blocked"` (`packages/core/src/gate.ts#GateStatus`). A distinct status waits for an
umbrella release that accepts it.

Pinned by `packages/core/tests/audit-2026-11-01.test.ts` ("returns status
ok with a skipReason, exit 0, and nothing scored", "still blocks a missing
contract when require-frozen is on, with no skip reason" and "leaves a run
with a contract present exactly as before, require-frozen on or off"); by
`packages/core/tests/empty-scope-fail-closed.test.ts` ("returns status ok
/ exitCode 0 with a skipReason when no contract resolves and requireFrozen
is false"); by `packages/skill/tests/cli.test.ts` ("--no-require-frozen
allows a missing contract and says nothing was checked" and "says ok with 0
changed paths judged when no path was given, consistent with the JSON
(2026-11-08 re-grade N2)"); by
`packages/skill/tests/gate-parity.test.ts` ("passes a missing contract
under --no-require-frozen as before, plus a skipReason"); and by
`packages/cli/tests/audit-2026-11-01.test.ts` ("prints a skipped line,
never ok, when there is no contract, and keeps the JSON status ok with a
skipReason", "says nothing was checked in the report, text and JSON alike"
and "prints the same ok line as before when a contract is present").
Mutations run on 2026-11-01: no `skipReason` on the result turns 6 of
those red; the CLI printing the ok line when `skipReason` is set turns 2
red; the report text without its `Skipped:` line turns 1 red.

## The Action never says gate ok when nothing was checked

The Action's run step (`action.yml#runs.steps.run`) records a skip reason
beside the exit code, and the
report step (`action.yml#runs.steps.report`) reads it before the exit code's
ok branch. On exit 0, in
`json-output` mode the reason is the result's own `skipReason`, read with
node; in text mode the run
step tees the gate's stdout into the runner temp and the
reason is set when that copy holds the CLI's fixed skip line exactly,
which the CLI prints exactly when the result carries a
`skipReason` (see the entry above). The run step writes it as
`skip_reason`. The report step then prints
`intent-guard: skipped, nothing was checked. Reason: ...` and exits 0
instead of `intent-guard: gate ok.` A skip is not a failure, so the step still exits 0,
matching conductor 0.18.0's nothing-checked verdict. No CLI flag was added:
the Action installs a published CLI, and 1.10.4, the default when this
landed, already printed the skip line and wrote `skipReason`.

Pinned by "says skipped, never ok,
when the run recorded a skip reason (2026-11-06 audit B2)" in
`examples/validate-action.test.ts`, and, with the
repository's own built CLI as the gate binary, by
`examples/validate-action.test.ts` (describe block "action.yml never
reports ok when the gate checked nothing (2026-11-06 audit B2)",
"says skipped in text mode, with the CLI's own skip line still in the log",
"says skipped in json-output mode, naming the JSON result's own
skipReason", "still says gate ok when a frozen contract was checked, in
both modes" and "still blocks a missing contract when require-frozen is on,
and says nothing of a skip"). Mutations run on 2026-11-06: before the
change, all five were red; one character off the text-mode skip line turns
the text-mode test red.

## hook install refuses before it changes anything

A pre-commit hook is the tool's own only when its second line, right after
the shebang, is `# conductor-managed-pre-commit`
(`packages/core/src/hook.ts#isManagedHook`); a hand-written hook that mentions the marker
anywhere else is foreign. A managed hook is rewritten only when its bytes
equal the script this version renders, with or without vault-guard
(`packages/core/src/hook.ts#isUneditedManagedHook`); anything else,
including a hook an older version rendered differently, differs from what
this version writes and is refused as `managed_hook_edited` unless
`--force`, which rewrites it and sets `discardedEdits`. A hook whose header
is there only once CRLF is read as LF and a leading byte-order mark is
dropped is refused the same way, as `managed_hook_line_endings`, so the
message says the line endings differ rather than calling it foreign.

Whether to localize a `core.hooksPath` outside the repository is decided
first but acted on only after the ownership check
has passed, and after the hook is written, all in
`packages/core/src/hook.ts#installPreCommitHook`.
So a refusal, foreign or edited, changes neither the hook file nor
`core.hooksPath`. A write that fails (a read-only hooks directory or hook
file, or a hooks path that runs through a file, `--force` included) is a
refusal too, `hook_write_failed`, before `core.hooksPath` is touched, and
the result's `error` carries the file system's own message, which `--human`
prints, so the user is told the real cause; and when localizing fails after
the write, the hook file is put back as it was (`restoreHook`) and the
result is `hooks_path_localize_failed`. So `core.hooksPath` never points at
a directory install left without its hook. When it does
localize, the result carries `previousHooksPath`
(`packages/core/src/hook.ts#installPreCommitHook`),
and `--human` names the shared `pre-commit` that no longer runs in the
repository (from `packages/skill/src/hook-cli.ts#result`). The managed hook does not
chain to the shared one.

The hooks directory comes from git, not from joining `.git/hooks` onto the
project root (the 2026-11-08 re-grade's N1). With no `core.hooksPath`,
`resolveGitHooksDir` asks `git rev-parse --git-path hooks`
(`packages/core/src/hook.ts#defaultGitHooksDir`), which is `.git/hooks`
in a main checkout and the common git directory's `hooks` in a linked
worktree, whose `.git` is a file; `doctor` reads the same function. A
`core.hooksPath` that is set is read and resolved against the project root
as before. Localizing targets the repository's own hooks directory,
`git rev-parse --git-common-dir` plus `hooks` (`ownGitHooksDir`), and sets
`core.hooksPath` to `.git/hooks` when that is where it is relative to the
project root (a main checkout) and to its absolute path otherwise (a linked
worktree, where a relative value would be read against the worktree). A
`core.hooksPath` that already names that directory is not localized again.
Not handled: a relative `core.hooksPath` of `.git/hooks`, as a main-checkout
install writes it, names a path through the `.git` file in every linked
worktree, so git runs no hook there and install from a linked worktree is
refused as `hook_write_failed` with `ENOTDIR` as the cause. There is no
`hook uninstall`; removal is deleting the hook file.

Pinned, on real `git worktree
add` repositories, by `packages/core/tests/hook.test.ts` (describe block "hook
install and doctor
in a linked worktree (2026-11-08 re-grade N1)", "installs into the common hooks
directory, where git runs
it from the linked worktree", "lets doctor see
the hook install wrote from the linked worktree", "refuses a foreign hook in
the common hooks directory from the linked worktree", "localizes a
machine-wide core.hooksPath to the common hooks directory, which runs in both
checkouts" and "names the real cause when the configured hooks directory
cannot exist in the linked worktree"); in the first, a commit in the linked
worktree with no
intent-guard on PATH is then refused by the installed hook. The controls are
"still installs into
.git/hooks in the main checkout of the same repository" and "installs into an
in-repo core.hooksPath of the linked worktree without localizing" in
`packages/core/tests/hook.test.ts`. Pinned
through the binary by `packages/skill/tests/cli.test.ts` ("installs from a
linked worktree into the common hooks directory (2026-11-08 re-grade N1)",
"says the core.hooksPath value it set from a linked worktree (2026-11-08
re-grade N1)" and "names the real cause, not read-only permissions, when the
hooks path runs through the worktree's .git file (2026-11-08 re-grade N1)").
Mutations run on 2026-11-08 against `hook.test.ts`: falling back to
`.git/hooks` instead of asking git turns 3 red; dropping the own-directory
check turns the localize test red (a second install localizes again); a
relative `.git/hooks` value from a linked worktree turns the localize test
red; a guessed error message turns the real-cause test red. The two
real-cause tests also pin the Not handled refusal itself, which is a known
gap and not a property; each is marked so in a comment, and a fix that
repairs a relative `.git/hooks` from a linked worktree is meant to change
them. Also not handled: the absolute value is a path, so moving or renaming
the repository directory leaves `core.hooksPath` naming the old one and git
runs no hook until `hook install` is re-run from a linked worktree; doctor
does not warn about it.

Pinned by "names the shared hooks
directory it stops using when it localizes" in
`packages/core/tests/hook.test.ts` and by
`packages/core/tests/hook.test.ts` (describe block "installPreCommitHook
refuses before it changes anything (2026-11-06 audit B3, N1)", "leaves
core.hooksPath and both hooks alone when a foreign local hook refuses the
install", "treats a hook that only mentions the marker in a comment as foreign",
"refuses to rewrite a managed hook edited after install, and --force rewrites it
and says so", "does not localize core.hooksPath when an edited managed local hook
refuses the install" and "reinstalls over an unedited managed hook idempotently,
with or without vault-guard"), where the control of the first shows the same
repository shape does localize; and through the binary by
`packages/skill/tests/cli.test.ts` ("names the shared pre-commit that no longer
runs when it localizes core.hooksPath", "refuses over a foreign local hook with
core.hooksPath and both hooks unchanged", "refuses a managed hook edited after
install, and --force says the edits are discarded" and "reinstalls over an
unedited managed hook with exit 0"). Mutations run on 2026-11-06: localizing
before the ownership check turns the two hooksPath-unchanged core tests red; a
substring ownership test turns the marker-in-a-comment test red; treating every
managed hook as unedited turns the two edited-hook core tests red.

The write-first order and the line-ending reason (the review of the
2026-11-06 fix, N-A and N-E) are pinned in the same core group by
`packages/core/tests/hook.test.ts` ("changes
nothing when the hook cannot be written into a read-only hooks directory
(review N-A)", "changes nothing when
--force cannot overwrite a read-only foreign hook (review N-A)", "takes the
written hook back out when core.hooksPath cannot be localized (review N-A)",
"puts a foreign hook back when --force wrote over it and core.hooksPath
cannot be localized (review N-A)" and "refuses a managed hook with %s as a
line-ending difference, not as foreign"), where the control of the first then
makes the directory writable and shows the
same repository does localize and get the hook; and through the binary by
`packages/skill/tests/cli.test.ts` ("refuses
with a plain message and changes nothing when the hooks directory is
read-only (review N-A)" and "says the line endings differ, not that the hook
is foreign, for a CRLF managed hook (review N-E)"). The read-only tests probe
a write first and skip where chmod cannot make a directory read-only for the
process (root, or a file system that ignores the mode). Mutations run on
2026-11-07: localizing before the write turns the two read-only core tests
red; dropping the restore after a failed localize turns the two restore
tests red.

## Eleven text scanners are linear and match the patterns they replaced

Eleven regular expressions that backtracked polynomially (CodeQL
js/polynomial-redos) on text a gate reads from a diff, a spec or an
agent-written file are single linear passes in
`packages/core/src/linear-text.ts`:
`packages/core/src/linear-text.ts#trimTrailing` for the segment trim in
`packages/core/src/tokenize.ts#slashJoinedFragments`, the token
trim (`packages/core/src/path-suggestions.ts#suggestPathBudgets`), the trailing-slash trim
(`packages/core/src/budget.ts#matchesGlob`) and the item trim
(`packages/core/src/extract.ts#normalizeItem`);
`packages/core/src/linear-text.ts#slashFragmentMatches` for the path-fragment scan
(`packages/core/src/tokenize.ts#slashJoinedFragments`);
`packages/core/src/linear-text.ts#stripTrailingParenthetical` and
`packages/core/src/linear-text.ts#stripTrailingColon` for the heading-key trims
(`packages/core/src/extract.ts#headingKey`);
`packages/core/src/linear-text.ts#matchAtxHeading`,
`packages/core/src/linear-text.ts#matchBoldHeading` and
`packages/core/src/linear-text.ts#matchBoldLabel` for the heading and label patterns
(`packages/core/src/extract.ts#segmentForExtraction`). The eleventh stays a regular
expression: `packages/core/src/extract.ts#NEW_CLAUSE_PROHIBITION_RE` now requires its target to start with a
non-space character, so the whitespace before it splits one way; its only
caller trims each part first, so it captures what the old pattern did.
Other patterns that read user text were not changed.

What each one matches is unchanged. `packages/core/tests/linear-text.test.ts`
runs each scanner against the pattern it replaced on 20,000 generated
strings per comparison, over alphabets that carry every character the
pattern treats specially plus line terminators and non-ASCII whitespace:
"trimTrailing is text.replace(/[chars]+$/, '')", "slashFragmentMatches is the
fragment pattern's matchAll", "stripTrailingParenthetical and
stripTrailingColon are the headingKey replaces" and
"NEW_CLAUSE_PROHIBITION_RE captures what the old pattern did on trimmed
parts" in `packages/core/tests/linear-text.test.ts`, and the three
`matchAtxHeading
is`, `matchBoldHeading is` and `matchBoldLabel is` tests there.

Each is bounded at 2000 ms on a 50,000-character adversarial input shaped
after its CodeQL alert, by every test of
`packages/core/tests/redos-timing.test.ts` (describe block "linear-time text
scanning on adversarial
input"), whose bound is `packages/core/tests/redos-timing.test.ts#LIMIT_MS`, and
by "NEW_CLAUSE_PROHIBITION_RE is linear on a long run of
spaces before a line separator" in `packages/core/tests/linear-text.test.ts`. Before the change
these inputs took 1 to 8 s, and the two heading inputs did not finish.

Mutations: the 2026-11-01 audit measured seven, all red (its mutation table
rows 1 to 7: an off-by-one loop guard, CR dropped from the line terminators,
an ASCII-only whitespace set, the parenthetical search from 0, an ATX title
allowed to be empty, the bold-label rest floor dropped, and the item trim
put back to `/[,:;.\s]+$/`). Re-run here on 2026-11-01: the off-by-one
guard in `trimTrailing` turns `trimTrailing is text.replace(/[chars]+$/,
'')` red, and the old item-trim pattern turns `a bullet item with a long
run of ', ' before its end (extract.ts normalizeItem)` red at 7661 ms
against 2000.
