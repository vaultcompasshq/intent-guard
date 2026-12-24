# Invariants

Properties of the composite action and the public-repo hygiene gate, each
tied to the line that makes it true. This is not a complete list of the
repository. Open the cited line; the sentence is only as good as that line.

## The `version` input is an exact release, checked twice

The accepted shape is `^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`.
It is written in the input description at `action.yml:21`, and it is the
match at `action.yml:208` and again at `action.yml:278`. The second match
does not reuse `BASH_REMATCH` from the first: `action.yml:271` says the
array is read again on purpose. A leading-zero form does not match, which
is the point of `[1-9][0-9]*` rather than `[0-9]+`.

The drift check (`scripts/tests/action-hardening-drift.test.mjs`) parses
`action.yml`, takes the lines of every step's `run:` script, drops blank
lines and shell comments, and requires the whole line
`if [[ ! "${IG_VERSION}" =~ <shape> ]]; then` exactly twice. The copy in the
input description is not a `run:` line and does not count. Pinned by `goes
red when one of the version-shape lines is replaced by a commented copy` and
`goes red when the version-shape line gains a third copy`; every other pin
in that file has its own `goes red when this line is replaced by a commented
copy` test.

The default is `1.13.1` at `action.yml:41`.

## On a pull request, `version` may not pin older than this tag's scanner

`IG_TAG_SCANNER_MAJOR`, `IG_TAG_SCANNER_MINOR` and `IG_TAG_SCANNER_PATCH`
are `1`, `13` and `1` at `action.yml:257` through `action.yml:259`.
`IG_TAG_SCANNER` is assembled from those three at `action.yml:260`. The
comparison that refuses an older pin is `action.yml:299` through
`action.yml:308`, and the error that names both versions is
`action.yml:311`. The comparison runs only when `GITHUB_BASE_REF` is
non-empty (`action.yml:270`).

That constant is trusted only when the workflow names this action by owner
and ref (`vaultcompasshq/intent-guard@TAG`). A local-path reference, the
`./some/dir` form, reads `action.yml` out of the pull request's own tree, so
the constant is author-controlled and the rule protects nothing there.
`action.yml:251` through `action.yml:256` says so. Self-testing workflows
inside this repository are the usual reason to reference it that way. The
drift check pins the three assignment lines as executable lines, so a
comment that repeats `IG_TAG_SCANNER_MINOR=5` does not keep the pin green.

## npm older than 10.5.2 is refused before install

The floor is accept-only. `action.yml:559` accepts a major above 10.
`action.yml:561` accepts major 10, then `action.yml:562` accepts a minor
above 5, and `action.yml:564` accepts minor 5 with patch at least 2. Anything
else leaves `NPM_OK` at 0. The refusal text is `action.yml:570`: `npm 10.5.2
or newer`. The remediation is `action.yml:571`: Node 20.13.0 and later, and
22.1.0 and later, are fine; 22.0.0 ships npm 10.5.1.

README states the same floor at `README.md:249` and the same Node bound at
`README.md:252` through `README.md:253`. The drift check also pins the
remediation printf at `action.yml:571` as a whole `run:` line.

The drift check pins the four comparison lines (five comparisons) and the
printf carrying the `npm 10.5.2 or newer` sentence, each as a whole `run:`
line. The comment at `action.yml:511` says `OR NEWER` in capitals, and is a
comment, so it is not that sentence.

## The scanner is installed with `--ignore-scripts`

The install line is `action.yml:581`:

`npm install -g --ignore-scripts "@vaultcompass/intent-guard@${IG_VERSION}"`

The comment at `action.yml:575` names the flag. It is not that command. The
drift check pins the command.

## `npm audit signatures` runs in a subshell on the synthetic manifest

The invocation is `action.yml:623`:

`( cd "${npm_config_prefix}/lib" && npm audit signatures )`

`action.yml:514` and `action.yml:586` also contain the words `npm audit
signatures`. They are comments. The drift check pins the subshell, so those
comments do not keep it green. The synthetic manifest the command depends on
is written at `action.yml:596`.

## The action tag and the installed package can be different numbers

They are not right now: `README.md:234` pins `vaultcompasshq/intent-guard@v1.13.1`,
and `README.md:240` through `README.md:241` say that tag installs `@vaultcompass/intent-guard@1.13.1`,
because this release moved the action tag and the packages together. They
diverged briefly at 1.5.3, an action-only tag documented under the
CHANGELOG heading `[1.5.3] - 2026-09-20` that moved the workflow file without
publishing new packages; that same section still records that history,
naming `IG_TAG_SCANNER` as 1.5.2 on the 1.5.3 tag. The installed
version is the `version` input default at `action.yml:41`, the scanner
constant at `action.yml:257` through `action.yml:260`, and the package
version `1.13.1` in `package.json:4`, `packages/cli/package.json:3`,
`packages/core/package.json:3`, `packages/schema/package.json:3` and
`packages/skill/package.json:3`. Whenever a future action-only tag moves
`action.yml` without a package release, this section goes stale again the
same way, and the next package release is what re-converges it.

## Public repository hygiene is a lint, and CI runs it

`scripts/check-public-hygiene.mjs:20` through `scripts/check-public-hygiene.mjs:24`
name the union across dep-guard, vault-guard, intent-guard and conductor.
The dash rule is built from code points at `scripts/check-public-hygiene.mjs:85`
and applied at `scripts/check-public-hygiene.mjs:142`, before the allowlist
return at `scripts/check-public-hygiene.mjs:158`, so an allowlisted file is
not exempt from a non-ASCII dash. `package.json:11` wires the script as
`pnpm lint`. `.github/workflows/ci.yml:46` runs that script in the
build-test job.

## A bot co-author trailer fails the pull request

`.github/workflows/ci.yml:67` is the step `Refuse pull requests with bot
co-author trailers`. The pattern is `.github/workflows/ci.yml:75`.
`scripts/tests/coauthor-trailer.test.mjs` reads that pattern from the
executable line only, skipping lines that begin with `#`, and matches a
planted `cursoragent@cursor.com` trailer, a `noreply@anthropic.com` trailer,
and a `[bot]` trailer. A message with no trailer does not match. A comment
that copies the strong pattern does not keep the check green if the
executable line is weaker.

## Changed paths are collected NUL-separated

`packages/skill/src/changed-paths.ts:31` splits on NUL, and both git calls pass
`-z` (`packages/skill/src/changed-paths.ts:100` for `--staged`,
`packages/skill/src/changed-paths.ts:186` for `--base`). Without `-z`, git
C-quotes a name holding a double quote, backslash, tab or newline even with
`core.quotePath=false`, and the quoted string matches no protected glob. Pinned
by `packages/skill/tests/base-ref.test.ts`, the `NUL-separated path collection`
tests: `hard-blocks a double quote file name in a protected dir with --base`,
`... with --staged`, and the backslash and tab pairs of the same names. The
hook does the same, pinned by `passes a path with a double quote, a tab and
non-ASCII characters literally, and blocks on a backslash` and `passes a staged
backslash path to the gate through --staged` in
`examples/validate-integrations.test.ts`.

A newline in a name also has to match `**`. `packages/core/src/budget.ts:180`
builds the glob regexp with the `s` flag, so `.` (from `**`) matches a newline.
It is the only `RegExp` in `packages/*/src` built from a glob. Pinned by
`matches ** and * across a path containing a newline` in
`packages/core/tests/budget.test.ts`; by the `newline in a file name` tests in
`packages/skill/tests/base-ref.test.ts` (`hard-blocks --base`, `hard-blocks
--staged`, `hard-blocks --paths`, a staged rename and a committed rename out of
secrets/); and end to end through the hook by `blocks an untracked new file
with a newline in its name under secrets/`, `blocks a staged rename of such a
file out of secrets/` and `blocks a committed rename of such a file out of
secrets/` in `examples/validate-integrations.test.ts`.

`--staged` and `--base` never turn a git failure into an empty list.
`packages/skill/src/changed-paths.ts:56` raises `maxBuffer` to 256 MB (the 1 MB
default threw ENOBUFS, which used to pass), and `stagedPaths` returns empty only
when `git rev-parse --git-dir` says "not a git repository"
(`changed-paths.ts:71` through `:82`); every other failure exits 2
(`changed-paths.ts:115`). Pinned by `still blocks when the staged name list is
larger than 1 MB` (a real 1.3 MB list, not an injected size), `passes quietly
outside a git repository, as before` and `exits 2 on any other git failure`.

`--staged` and `--base` list a moved submodule pointer whatever `ignore`
setting the repository carries for it: both diffs pass
`--ignore-submodules=none` (`changed-paths.ts:98` and `changed-paths.ts:184`),
which overrides `.gitmodules` and git config alike. Pinned by the `a moved
submodule pointer is always listed` tests in
`packages/skill/tests/base-ref.test.ts`: `--base, when the branch sets ignore =
all and moves the pointer`, `--base, when the base already has ignore = all and
the branch only moves the pointer`, `--staged, with ignore = all in
.gitmodules` and `--staged, with diff.ignoreSubmodules = all in the repository
config`.

`--base` ends its revisions with `--` (`changed-paths.ts:190`), so a file named
like the range is not read as one. Pinned by `judges a branch that adds a file
named like the range it is diffed with`. `basePaths` refuses a ref that starts
with a dash itself, exit 2 (`changed-paths.ts:170` through `:174`), because git
reads `-Sxyz...HEAD` as an option and lists nothing. Pinned by `refuses a --base
value that starts with a dash (-Sxyz) as could-not-run` and its `-Gnomatch`,
`-O/dev/null`, `-p` and `-R` twins, by `refuses a dash-leading ref inside
basePaths itself, not only in the caller`, and for report by `refuses a --base
value that starts with a dash as could-not-run`, all in
`packages/skill/tests/base-ref.test.ts`. That refusal is exit 2 only for a
value with a single leading dash: the parser in `packages/skill/src/check-cli.ts`
reads a `--base` or `--trust-base` value that starts with `--` as a missing
value and answers with the usage text and exit 1, like any usage error.

## Every git call the TypeScript code makes runs with replace refs disabled

`gitSpawnEnv` (`packages/core/src/git-env.ts:22`) returns the environment for
every git child process the packages spawn: `GIT_NO_REPLACE_OBJECTS=1`, and
`core.useReplaceRefs=false` appended to the caller's `GIT_CONFIG_COUNT`
entries, so repository config cannot turn replace refs back on. No git
argument changes. It is passed as `env` at every `git` spawn in
`packages/skill/src/changed-paths.ts`, `packages/skill/src/weakening-notes.ts`,
`packages/skill/src/freeze-cli.ts`, `packages/core/src/trust-base.ts` and `packages/core/src/hook.ts`. A git older
than 2.31 ignores `GIT_CONFIG_COUNT`. On git 2.31 or newer, replace refs are
disabled for every git call the tool makes; on an older git only the first
variable applies, which repository configuration can override, so git 2.31 or
newer is required for that protection.
Pinned in `packages/skill/tests/base-ref.test.ts`, group `replace refs do not
change what the gate lists`: `--staged still lists a staged file when a
replace ref makes the cached diff empty`, `--staged still lists it when
repository config turns replace refs on` (red with only the first variable
set) and `--base still lists a committed file when a replace ref shows the tip
as the base`; all three go red with the environment removed from the helper.

## A trust-base read is never redirected by a dash or a file name

Every git call in `packages/core/src/trust-base.ts` that takes a ref refuses
one that starts with a dash before git sees it (`refuseDashRef` at
`trust-base.ts:101`, called at `trust-base.ts:120` for rev-parse,
`trust-base.ts:244` for show and `trust-base.ts:301` for ls-tree), with a
`TrustBaseError`, which every CLI turns into exit 2. Pinned by the `trust-base
git calls refuse a dash-leading ref` tests in
`packages/core/tests/trust-base-refs.test.ts` and by `refuses a --trust-base
value that starts with a dash, by name` in
`packages/skill/tests/trust-base.test.ts`.

`git show` ends its revision with `--` (`trust-base.ts:246`), so a file in the
tree named like `main:./.intent-guard/config.yaml` does not make the read fail.
A control file or archived contract that `ls-tree` lists but `git show` cannot
read is a `TrustBaseError` (`readListedBlob` at `trust-base.ts:360`, used at
`trust-base.ts:346` and `trust-base.ts:653`), never empty text and never "no
such file". So is an `ls-tree` that exits non-zero (`trust-base.ts:310`
through `:314`); only a listing that succeeds and names nothing means the base
carries no such file. Pinned in `packages/skill/tests/trust-base.test.ts`,
group `a file named like a revision does not change a trusted read`: `reads the
base config, not the defaults, when the head adds a file named after it`,
`reads the base contract when the head adds a file named after it`, `reads the
head control files when the head adds files named after them`, `reads an
archived contract at the base when the head adds a file named after it`, `is
could-not-run when a control file is listed at the base but cannot be read` and
`is could-not-run when the base tree cannot be listed at all`; and in
`packages/core/tests/trust-base-refs.test.ts` by `throws when the ref's tree
cannot be listed`, with `still returns null for a path the ref simply does not
carry` guarding the absent case.

## Under `--trust-base` the contract judged is the base's, and only the base's

With `--trust-base <ref>`, `checkGate` takes the contract from
`loadTrustedControls` (`packages/core/src/trust-base.ts`, called at
`packages/core/src/gate.ts:176`), which reads it from the commit `<ref>` names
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
  (`packages/core/src/gate.ts:251` through `:261`), with the frozen
  requirement on or off. It is exit 1 (blocked), not exit 2: an invalid base
  config is the could-not-run case, an invalid base contract is not. The
  head's valid copy is not used in its place.

Pinned in `packages/skill/tests/trust-base.test.ts`, group `intent-guard
check --trust-base with --no-require-frozen`: `passes a change inside the
unfrozen base contract's allowed paths`, `blocks a change outside the
unfrozen base contract's allowed paths, naming the file`, `judges by the base
draft when the head widens the draft to allow its own change`, `does not
judge a head-only unfrozen contract when the base has none, and says it
skipped`, `fails closed on an empty base contract, never falling back to the
head's valid one` and `fails closed on a schema-invalid base contract, never
falling back to the head's valid one`; the last two again with the frozen
requirement on, by `fails closed on an empty base contract with the frozen
requirement on as well` and `fails closed on a schema-invalid base contract
with the frozen requirement on as well`. `passes the same widened head
without --trust-base, which is the hole the flag closes` is the control: the
same repository passes when the head's contract is the one read. With the
frozen requirement on, the same property is pinned by `reports a widened
contract as a proposal and judges against the base scope` and `reports no
contract when the base has none, and treats the head's as a proposal` in the
group `intent-guard check --trust-base`.

Each of the new tests is built so that a gate reading the head's contract
would return the other exit code. No mutation run was made against them.

## The Stop hook judges untracked and session-committed work, and fails closed

What the Stop hook hands the gate is built by `intent_guard_gate_args`
(`integrations/hooks/conductor-lib.sh:402`). Committed work since the baseline
travels through the gate's own `--base` and staged work through its own
`--staged` (`conductor-lib.sh:458`), which read git with `-z`. The hook itself
lists only unstaged edits (`conductor-lib.sh:464`) and untracked files
(`conductor-lib.sh:465`), with `-z`, minus what the other two channels carry
(`conductor-lib.sh:462` and `:463`, subtracted by `intent_guard_subtract_sorted`
at `conductor-lib.sh:356`), and passes them as `--paths`, each as `./<path>`
(`conductor-lib.sh:320`) so a leading `-` is not read as a flag, in arguments
under `INTENT_GUARD_PATHS_CHUNK_BYTES` (`conductor-lib.sh:375`, 96 KiB). With
the empty tree as the baseline, where git refuses a three-dot range, every path
goes through `--paths` instead (`conductor-lib.sh:444` through `:452`). A git
failure returns non-zero (`conductor-lib.sh:247`), and so does a failed sort
of the listings (`conductor-lib.sh:480` through `:487`);
`conductor-stop-check.sh:97` routes either to `could_not_run` rather than an
empty list. Pinned in `examples/validate-integrations.test.ts` by `judges an
untracked new file`, `judges work committed since the session began`, `does not
judge work committed before the session began`, `sends committed and staged
work through --base and --staged, not --paths`, `does not repeat in --paths a
path the other two channels already carry`, `splits a long --paths list into
repeated arguments, each under 128 KiB`, `judges against an empty-tree baseline
record with the real gate`, `fails closed with a clear message when git cannot
list the changes`, `is could-not-run, not an empty list, when sorting the
changed paths fails`, `adds a leading ./ to every path so a name starting with
a dash is not read as a flag` and `does not block the stop on a dash-prefixed
name with the real gate`.

`intent_guard_path_reason` (`conductor-lib.sh:281`, under `LC_ALL=C`) names
three shapes a `--paths` entry cannot take: a comma, a backslash, and a
trailing `/` (an untracked directory holding its own repository). A list
longer than `intent_guard_paths_budget` (`conductor-lib.sh:381`, at most 256
KiB) is the fourth (`conductor-lib.sh:494`). The Stop check runs the gate on
the rest and names each one on stderr.

On the normal route, where only unstaged and untracked paths cross the
command line, such a path is a finding: the Stop check blocks
(`conductor-stop-check.sh:202` through `:204`) whatever the gate said, and
with no gate binary too (`conductor-stop-check.sh:184` and `:185`). Pinned in
the `stop hook loop policy` group by
`still blocks on a comma in an untracked path when stop_hook_active is true`,
`still blocks on a backslash in an untracked path, with the real gate when
stop_hook_active is true`, `judges the rest of the change when a comma path is
present (real gate)`, `judges the rest of the change when a backslash path is
present (real gate)`, `judges committed work when a comma path is present (real
gate)`, `passes neither unpassable path to the gate, and blocks though the gate
passed`, `blocks on an unpassable path even when the gate itself exits 2`,
`blocks on an unpassable path even when no gate binary resolves`, `clears the
block on an edited comma file once it is staged, even after a rename`, `blocks
every time on an untracked directory that holds its own repository` and `blocks
every time when the untracked list is too long to pass, and clears once
staged`; by `refuses a path containing a comma instead of splitting it`; and by
`sees a backslash that is the trail byte of a Shift-JIS character` in the
`stop hook path classification` group, which runs only where the `ja_JP.SJIS`
locale is installed.

On the empty-tree route (`INTENT_GUARD_ALL_IN_PATHS`, set at
`conductor-lib.sh:448`), committed and staged paths cross the command line
too, so such a path is could-not-run instead: once the gate has passed what
it was given, `unpassable_verdict` (`conductor-stop-check.sh:159`, reached at
`:217`) calls `could_not_run`, and the message says which paths were not
judged and that a new session after the first commit restores full judging.
The loud pass claims no more than was judged: when a `--paths` argument
reached the gate it says the gate judged and passed only the paths it was
given (`:171`); when none did (the whole list too long, or no path passable)
the gate was handed nothing, and it says that NOTHING in the change was
judged and how to get it judged (`:174`). A finding from the gate on this
route still blocks every time (`conductor-stop-check.sh:207` through `:209`,
before `:217`). Pinned in the `stop hook with an empty-tree baseline` group by
`still blocks a finding every time when a comma file is committed beside it`,
`blocks once on a committed comma file, then lets the active stop through
loudly` (which asserts the some-paths message), `blocks once on a list too
long to pass, then lets the active stop through loudly`, `says NOTHING was
judged when no path at all could be passed, though a protected file is
committed` and `hands the gate no path at all when the whole list is too
long`.

Every diff the hook makes passes `--ignore-submodules=none`, except the
work-tree diffs, which pass `untracked` (`conductor-lib.sh:450`, `:451`,
`:462` through `:464`). `conductor-lib.sh:19` exports
`GIT_NO_REPLACE_OBJECTS=1`, and `conductor-lib.sh:25` through `:31` add
`core.useReplaceRefs=false` to the environment's `GIT_CONFIG_COUNT` entries,
after any already there, for every git call the hooks make and for the gate
they run. Revisions are ended with `--` (`conductor-lib.sh:450`, `:451` and
`:462`). Pinned in the `stop hook and repository git settings` group by `blocks
a pointer move committed during the session under ignore = all`, `blocks a
staged pointer move under ignore = all`, `blocks a pointer move not yet staged
under ignore = all`, `blocks an edit to a tracked file inside the submodule
checkout`, `blocks a committed pointer move under diff.ignoreSubmodules = all in
config`, `does not block on untracked build output inside a submodule checkout`
and `judges a committed change that a replace object maps onto the baseline`,
`judges a replaced commit even when repository config turns replace refs on`,
`keeps any git config the host already passes through the environment` and
`judges committed work when a file is named like the baseline range` (the
`--` at `conductor-lib.sh:462`); and by `judges a file named exactly like the
session baseline commit id`.

Stop hook loop policy, exactly. On the normal route a path the hook cannot
pass blocks first (above). Then the gate's exit status is split at
`conductor-stop-check.sh:207`: status 1 is a finding and always blocks
(`lifecycle_block`, exit 2), regardless of `stop_hook_active`; any other
non-zero status is could-not-run (`conductor-stop-check.sh:212`). Every
could-not-run condition (gate exit 2 or 127, no binary at `:187`, path
collection failure at `:97`, an unpassable path on the empty-tree route at
`:171` and `:174`, an unusable baseline at `:220`) calls `could_not_run` (`:60`): with
`stop_hook_active` not true (read at `:17` through `:23`, absent or
unparseable counts as not true) it blocks with exit 2, and with it true it
exits 0 (`:69`) after writing the cause and "CI `--base` is the enforcement
boundary" to stderr and a `systemMessage` JSON object to stdout (`:68`),
escaped by `intent_guard_json_escape` (`conductor-lib.sh:38`), which turns
every control character into a space.
Stdout is empty on a pass and on every block. Pinned by `blocks the stop when
the gate exits 2` and `blocks the stop when the gate exits 127`; by the `stop
hook loop policy` group, per could-not-run class: `blocks on <class> when
stop_hook_active is false`, `blocks on <class> when the field is absent or
unparseable`, `allows the stop with a loud message on <class> when
stop_hook_active is true`; with `still blocks a finding when stop_hook_active is
true (stub gate exits 1)` and `still blocks a real budget hard_block when
stop_hook_active is true` for findings; and by `parses when the message carries
control characters`.

The session baseline is written by `conductor-session-start.sh:27` through
`intent_guard_record_session_start` (`conductor-lib.sh:146`), which reads the
host's `source` (`conductor-session-start.sh:24`). `startup` and `clear` always
record a fresh baseline (`conductor-lib.sh:154`), first removing anything at
the record path that is not a regular file (`conductor-lib.sh:158` and
`:159`). Any other source, or none, leaves a record that exists untouched,
valid or not, and writes one only when there is none (`conductor-lib.sh:163`);
no contract id is compared. Pinned by `replaces a record path that is not a
regular file on a new session`, and by
`starts a fresh baseline on a new session (source startup), so a human commit
between sessions is not judged` (and the `clear` twin), `keeps the session
baseline when SessionStart fires again with source resume` (and `compact`,
`absent`), `keeps the session baseline when the contract id changes`, and in the
`baseline record across SessionStart sources` group by `leaves an invalid record
untouched on SessionStart with source <source>`, `keeps the old baseline when
the contract id changes before SessionStart with source <source>` and `writes a
record when none exists, on SessionStart with source <source>`, for `resume`,
`compact` and `absent`, and by `says to start a new session, not to run /clear,
about an invalid record`.

`intent_guard_baseline_valid` (`conductor-lib.sh:120`) accepts a recorded ref
only if it is a full object id naming the empty tree or a commit that is an
ancestor of HEAD. When it is not, or when there is no record and no upstream,
`intent_guard_baseline_ref` (`conductor-lib.sh:205`) returns 3 with a fallback
ref, the upstream or HEAD (`intent_guard_fallback_ref`, `conductor-lib.sh:185`).
The Stop check then judges staged, unstaged and untracked changes against it; a
finding there blocks every time, and only if nothing blocks is the unjudged
committed part reported through `could_not_run` (`conductor-stop-check.sh:219`
through `:222`). Pinned by the `baseline record integrity` tests (`refuses a
record that points at a tree, such as HEAD^{tree}`, `refuses a record that is a
name rather than an object id, such as HEAD`, `refuses a record for a commit
that is not an ancestor of HEAD`, `refuses a garbage record`, `accepts the empty
tree, the widest baseline`), by `blocks with no session-start record and no
upstream, and still judges the uncommitted work`, and in the `judging what can be judged without a usable baseline`
group by `blocks a finding in untracked work every time when the record is
invalid (real gate)`, `blocks a finding in staged work every time with no
record and no upstream (real gate)`, `judges the index, the work tree and
untracked files against HEAD when the record is invalid` and `reports the
committed part as not judged once the rest passes, and lets the second stop
through`. The operator escape `INTENT_GUARD_NO_BASELINE_OK=1` (`INTENT_GUARD_NO_BASELINE_OK=1
falls back to HEAD with a warning`) and the upstream stand-in (`with no record
but an upstream branch, judges changes since the upstream`) are unchanged.

A finding from the gate blocks every stop, whatever `stop_hook_active` says,
and so does a path the hook cannot pass on the normal route: both branches
call `lifecycle_block` with no check of it (`conductor-stop-check.sh:202`
through `:205` for a path it cannot pass and `:207` through `:209` for a
finding), and a collection that falls back
from an unusable baseline still runs the gate before anything is reported as
could-not-run.

`allow_new_dependencies` sees manifests under directories with a newline in
their name and does not mistake `x` NEWLINE `package.json` for one. Pinned by
`still sees a manifest inside a directory whose name contains a newline` and
`does not treat a file named like a manifest with a newline prefix as one` in
`packages/core/tests/budget.test.ts`. Which files the rule counts as a
manifest or lockfile is the closed list `DEPENDENCY_FILE_NAMES` plus the
requirements, constraints, pylock and gemspec patterns in `isManifestPath`
(`packages/core/src/budget.ts`), compared with the whole last path segment
and ignoring case; the "Dependency files" section of `docs/cli-reference.md`
states the same list. Pinned in `packages/core/tests/budget.test.ts`, group
`allow_new_dependencies: the dependency file list`: one `flags <name> at the
repository root` and one `flags <name> at any depth` test per name, `flags
the variant <path>` and `does not flag the near miss <path>` per pattern
case, `matches the name whatever its case`, and `is the list
docs/cli-reference.md states`, which fails when the documented table and the
tested list differ.

These hooks are a tripwire, not a boundary: the baseline file is writable by the
agent, and re-pointing it at a newer ancestor commit is not detectable. CI with
`--base` and `--trust-base` is the enforcement boundary.

## The hook runs the in-repo dist only on an operator opt-in

`integrations/hooks/conductor-lib.sh:60` uses `packages/skill/dist` only when the
hook's environment has `INTENT_GUARD_DEV_DIST=1`; otherwise it resolves the binary
on `PATH`. Nothing in the repository can set it (an earlier design keyed on the
root `package.json` name, which an agent can rename in the same edit that plants
the dist). Pinned by `does not run a planted in-repo dist by default`, `does not
run a planted dist when package.json is renamed to intent-guard`, `does not run
a planted dist when there is no package.json at all` and `runs the in-repo dist
only when the operator sets INTENT_GUARD_DEV_DIST=1` in
`examples/validate-integrations.test.ts`. An operator who sets the variable
trusts a gitignored dist the agent may be able to write.

## Explicit changed paths are refused when they could dodge a glob

`packages/skill/src/changed-paths.ts:220` calls `explicitPathIssue`
(`changed-paths.ts:128`) on every `--paths` entry and exits 2 (`changed-paths.ts:225`)
for a `..` segment, a `.` segment anywhere other than the one accepted leading
`./`, an empty segment (`a//b`, `.//x`), a leading `/`, or a backslash. They are
refused, not normalized, because `src/../secrets/k` never matched `secrets/**`
while naming a protected file. intent-guard's own git reads (`--staged`,
`--base`) are not subject to this. A caller that forwards paths through `--paths`
must read git with `-z` and never forward git's C-quoted form, which would
otherwise reach the budget quoted and match no glob. The shipped GitHub
Actions samples (`integrations/github-actions/*.yml.sample`) forward no
`--paths` list: they pass `--base`, so the gate lists the change itself;
`ships a GitHub Actions gate CI sample` in
`examples/validate-integrations.test.ts` asserts both samples carry `--base`
and neither `--paths` nor `--name-only`. Pinned in
`packages/skill/tests/base-ref.test.ts` by `refuses a --paths entry with a ..
segment instead of letting it slip past a protected glob`, `refuses a leading ..
segment too, in report`, and the `explicit path shapes are refused like budget
globs` tests (`refuses a leading ./ followed by another . segment`, `refuses an
empty segment after ./`, `refuses an internal empty segment`, `refuses a leading
slash`, `refuses a backslash`); `still accepts a name that merely contains dots`
and `still accepts a single leading ./ and a trailing slash` guard against
over-refusing.

## The action does not write its JSON result under `.github/`

The validate step takes the first segment of `json-output` that is neither
empty nor `.` (`action.yml:378` through `action.yml:385`), strips its
trailing dots and spaces (`action.yml:388` through `action.yml:390`), and
refuses it when, lower-cased, it is `.github` (`action.yml:391` and
`action.yml:392`), so `./.github/x`, `.//.github/x`, `.GITHUB/x` and
`.github./x` are refused like `.github/x`. Before the run step creates any
directory (`action.yml:751`), it walks every component of the path under the
workspace, the target included, and refuses the write when one is a symlink
(`action.yml:738` through `action.yml:746`).
Pinned in `examples/validate-action.test.ts` by `refuses the same directory
spelled another way`, `refuses to write through a symlinked directory the
checkout carries` and `refuses to write through a symlink at the target path
itself`; `still accepts a path that only starts with the same letters` guards
against over-refusing.

## A wildcard budget glob may not end in `/`

`validateBudgetGlob` refuses a glob that contains `*` or `?` and ends in `/`
(`packages/core/src/budget-paths.ts:81`). Such a glob is matched as written,
and no git path ends in `/`, so it matches no file. `freeze` and `import-spec`
refuse it; `check` and `report` warn on an already-frozen contract that
carries one, saying it protects nothing, on the same path to blocking in
2.0.0 as the other contract-level rules. Pinned by `rejects a wildcard glob
that ends in '/', which no git path can match` in
`packages/core/tests/budget-paths.test.ts`, `refuses to freeze a contract whose
protected_paths carries a wildcard glob ending in '/'` in
`packages/core/tests/freeze-budget-paths.test.ts`, and `warns without blocking
when a frozen contract carries a wildcard glob ending in '/', and says it
protects nothing` in `packages/core/tests/gate-budget.test.ts`.

## The shipped Actions samples read the rules from the base

Both `integrations/github-actions/*.yml.sample` files pass `--base
"origin/$BASE_REF"` and `--trust-base "origin/$BASE_REF"`
(`conductor-drift-ci.yml.sample:63`, `conductor-vault-guard-ci.yml.sample:60`)
and pin an exact intent-guard version rather than `@latest`
(`conductor-drift-ci.yml.sample:60`, `conductor-vault-guard-ci.yml.sample:57`).
`ships a GitHub Actions gate CI sample` in
`examples/validate-integrations.test.ts` asserts both flags and the absence of
`guard@latest`. `pins every intent-guard version in the samples to the action
default, and vault-guard to one version` in the same file parses every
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
`packages/core/src/gate.ts:117`), the gate adds a warning naming each file
and the missing flag (`packages/core/src/gate.ts:187` through
`packages/core/src/gate.ts:189`, wording at `packages/core/src/gate.ts:137`).
A warning never changes the status or exit code. Pinned in
`packages/skill/tests/base-ref.test.ts` by `warns, naming the contract and
the flag, and keeps the exit code`, `carries the same warning in --json`,
`names config.yaml too`, `names an edited contracts archive entry too`,
`still blocks the same change with --trust-base, and does not warn there`,
and `does not warn when the change leaves every control file alone`; the
legacy directory, the archive in both directories, a `--project`
subdirectory, and the paths that must NOT count are pinned in
`packages/core/tests/gate-control-paths.test.ts`.

## A trailing `/**` covers the bare directory path

`matchesGlob` compiles a trailing `/**` after a directory as that directory
OR anything under it (`packages/core/src/budget.ts:154`), because git lists a
submodule pointer as the bare path. The slash stays mandatory before anything
further. Pinned in `packages/core/tests/budget.test.ts` by `matches the bare
root of a trailing /** (a submodule gitlink path)` and `does not stretch a
trailing /** past the segment boundary`, and end to end, with a real
submodule at the protected root, in `packages/skill/tests/base-ref.test.ts`
by `--staged, when the pointer is moved and staged` and `--base HEAD~1, after
the moved pointer is committed`.

## Spec extraction is heading-aware

`segmentForExtraction` (`packages/core/src/extract.ts:796`) runs before any
clause is parsed. Out-of-scope headings (`packages/core/src/extract.ts:563`
and `packages/core/src/extract.ts:565`) route their bullets and sentences to
`out_of_scope` only. A child heading with no kind of its own is neutral, and a
classified bold or colon pseudo-heading covers only the list under it
(`packages/core/src/extract.ts:826`). In a problem section
(`packages/core/src/extract.ts:574`; Introduction is not one) only explicit
prohibitions survive (`packages/core/src/extract.ts:706`, applied at
`packages/core/src/extract.ts:880`). User story lines yield no prohibitions
(`packages/core/src/extract.ts:885`). Table rows are skipped
(`packages/core/src/extract.ts:832`). The positive-modal exemption is judged
per clause (`packages/core/src/extract.ts:712`) and covers only a "with no
<resource>" phrase (`packages/core/src/extract.ts:733`,
`packages/core/src/extract.ts:753`). out_of_scope is ranked routed non-goals,
then explicit prohibitions, then the rest, and capped at the schema's 12
(`packages/core/src/extract.ts:951`, `packages/core/src/extract.ts:1002`);
pinned by `ranks routed non-goals first, then explicit prohibitions, then the
rest`. At that cap a long spec can lose explicit rules past the twelfth item;
see the CHANGELOG known limits.
import-spec keeps heading markers and opens each file with a level-1 heading
so a section never crosses a file boundary
(`packages/core/src/spec-bridge.ts:819`). Pinned in
`packages/core/tests/extract-headings.test.ts` (every rule has its own
`describe`, and `every prohibition the base build kept is still kept` runs the
2026-10-13 reviewer probe cases against the base build's recorded output) and
in `packages/core/tests/spec-bridge.test.ts` by `routes a Kiro Non-goals
section to out_of_scope, never to in_scope`, `ends a section at the file
boundary, so the next file is not swallowed`, and `does not turn the
importer's own review reminder into an out_of_scope item`.

This makes polarity right more often; it does not make it verified.
`import-spec` prints every item with a review notice
(`packages/skill/src/import-spec-cli.ts:192`, pinned by `lists every extracted
in_scope and out_of_scope item with a polarity warning` in
`packages/skill/tests/cli.test.ts`).

## A rule is never a sentence fragment

`extractConstraintsFromMarkdown` judges units from `markdownUnits`
(`packages/core/src/constraints.ts:231`), never physical lines: a line that
is not blank, a heading, a fence, a list marker or a switch into or out of a
table or blockquote continues the open unit
(`packages/core/src/constraints.ts:283`). A unit over the schema's
300-character rule limit is judged one whole sentence at a time
(`packages/core/src/constraints.ts:343`), and an abbreviation such as "e.g."
ends no sentence. A unit ending in a colon right before a list is not a rule
(`packages/core/src/constraints.ts:336`). So every rule is a whole paragraph,
a whole list item, or a whole sentence of one. Pinned in
`packages/core/tests/extraction-review-fixes.test.ts` by `does not turn an
intro line ending in a colon before a list into a rule` and `does not end a
sentence at e.g. when splitting a long paragraph`, and in
`packages/core/tests/extraction-quality.test.ts` by `joins a hard-wrapped
paragraph into one rule, never a fragment`, `joins a wrapped list item and
keeps the next item separate`, `does not mark the continuation line of a
wrapped rule critical on its own` and `splits a paragraph too long to be one
rule into whole sentences only`.

Near-duplicates merge in `dedupeBy` (`packages/core/src/constraints.ts:94`)
only with the same polarity (`packages/core/src/constraints.ts:110`), and a
superset absorbs a rule only when both carry the same drift tokens
(`packages/core/src/constraints.ts:113`), because folding a narrower rule into
a wider one lowers drift coverage. Pinned by `never merges rules of opposite
polarity` and `keeps both when the superset has words of its own, so the
narrower matcher survives`.

## import-spec never builds a contract from unlabelled text

`selectLabelledSections` (`packages/core/src/spec-bridge.ts:668`) passes on
only the lines of labelled sections (`isLabelledScopeHeading`,
`packages/core/src/extract.ts:616`, over `LABELLED_SCOPE_RE` at
`packages/core/src/extract.ts:605` and the out-of-scope spellings); every
other line is dropped (`packages/core/src/spec-bridge.ts:746`), and a file
with no labelled section contributes nothing
(`packages/core/src/spec-bridge.ts:805`; pinned by `does not read an
unlabelled file whole beside a labelled one`). Inside a
section, table rows (`packages/core/src/spec-bridge.ts:748`, and inside a
scenario heading's body `packages/core/src/spec-bridge.ts:724`) and Gherkin
scenarios and steps (`packages/core/src/spec-bridge.ts:723`,
`packages/core/src/spec-bridge.ts:753`) are dropped, except that a Gherkin
line carrying an explicit prohibition marker is kept (next paragraph). The
scenario-body table guard is pinned by `drops a table row inside a scenario
heading's body, even one carrying a marker` (2026-10-27: keeping table rows
inside a scenario turns it red; before that test the mutant survived). With
no labelled section in any file, the draft is emptied to one placeholder
in_scope item, no out_of_scope and one placeholder acceptance criterion, and
a warning names the headings looked for
(`packages/core/src/spec-bridge.ts:884`;
printed at `packages/skill/src/import-spec-cli.ts:193`). Pinned in
`packages/core/tests/extraction-quality.test.ts` by `ignores prose outside a
labelled section, such as a competitor survey` and `yields an empty contract
and a warning naming the headings it looked for when nothing is labelled`,
and in `packages/skill/tests/extraction-quality-cli.test.ts` by `warns on
stderr and in JSON, names the headings, and lists the sections it read`.

An explicit prohibition written as a Gherkin line is never dropped.
`gherkinProhibitions` (`packages/core/src/spec-bridge.ts:611`) keeps a Then,
And or But step, or a non-step line of a scenario body, when it carries one
of the markers in `EXPLICIT_PROHIBITION_MARKERS`
(`packages/core/src/prohibition-markers.ts:14`: SHALL NOT, MUST NOT, never,
do not, don't), matched after `normalizeMarkerText`
(`packages/core/src/prohibition-markers.ts:26`: curly apostrophes and
whitespace runs). `fromMarker` (`packages/core/src/spec-bridge.ts:560`)
normalises the kept line and splits it at semicolons; every clause that
carries a marker is kept as its own rule, cut at its own first marker, so
no subject in front of a marker becomes an in_scope item, and a clause with
no marker is dropped. Through the third fix round only the first clause was
kept, which lost "it must never call the ledger service" after a semicolon,
a rule 1.9.0 enforced (the review's g7). A Given or When step is always dropped, and so is an outcome written
with no, cannot, can't, should not, will not, won't, avoid or without; a
dropped Given or When step that carries a marker becomes an import warning
(`packages/core/src/spec-bridge.ts:835`, added at
`packages/core/src/spec-bridge.ts:882`). 1.10.0 dropped every Gherkin line,
which turned "Then the system SHALL NOT email the file" from a block in
1.9.0 into a pass. A dropped Then, And or But step (or scenario body line)
with a clause that carries should not, shouldn't, cannot, can't or avoid
(`SOFT_PROHIBITION_RE`, `packages/core/src/prohibition-markers.ts:49`) and
no kept marker, which 1.9.0 imported, becomes an import warning too
(`hasUnkeptSoftClause`, `packages/core/src/spec-bridge.ts:596`; message
`packages/core/src/spec-bridge.ts:849`, added at
`packages/core/src/spec-bridge.ts:807`). Such a line stays dropped: the
warning makes the drop visible, it does not import the line. No and without
are not warned about. Pinned in `packages/core/tests/extraction-quality.test.ts`
by `warns, naming the step, when it drops a Then or And step written with
should not or cannot` (2026-10-27: emitting no such warning turns it red).

Kept lines are routed by heading, never by extraction re-reading their
marker: each file's kept lines are emitted as bullets under a level-1
`GHERKIN_RULES_HEADING` ("Out of scope",
`packages/core/src/spec-bridge.ts:588`, emitted at
`packages/core/src/spec-bridge.ts:771`), the same path a spec's own Out of
scope section takes, and `routedItemsFrom` (`packages/core/src/extract.ts:672`)
keeps each bullet's first sentence. The second fix round instead relied on
extraction reading the marker again, which needed a mid-sentence don't
pattern in extraction; that pattern blocked an ask such as "Add a mobile
toolbar. Users don't see the export button on mobile today." against
`src/export/button.ts` (1.9.0 and 1.10.0 pass it), and is reverted:
extraction's out_of_scope markers are the 1.10.0 list again.

No out_of_scope capture crosses a line. `expandProhibitionLists`
(`packages/core/src/extract.ts:371`) reads the list after a prohibition verb
with `[^.!?\n]` and spaces and tabs only; with `[^.!?]` a comma list on one
line swallowed the prohibition on the next, which was then deduped away
(the 2026-10-18 review's g3). `extractOutOfScope`
(`packages/core/src/extract.ts:477`) uses a space-and-tab tail as well, but
that change is defence in depth: its patterns run on `splitSentences`
output, which is already split at newlines, and restoring `\s` there leaves
every test green by construction.

Pinned in `packages/core/tests/extraction-quality.test.ts` by `keeps an
explicit prohibition written as a Then or And step, as out_of_scope`, `keeps
an explicit prohibition in a scenario heading's body and in a bold Then
step`, `still imports nothing from a scenario whose steps are all positive`,
`drops a Given or When step even when it says never`, `drops a bold When
segment that says never and keeps the Then segment of the same line`, `warns,
naming the step, when it drops a Given or When step that carries a
prohibition marker`, every case of `routes a kept Gherkin Then step with
... to out_of_scope, never to in_scope` (19 marker spellings with the
expected kept set written out in the test, not derived from the marker
module, in a spec with bullets and in one without; the keep must accept
exactly that set), every case of `imports each kept Gherkin line as its own
out_of_scope item and blocks on it` (the review's g1, g3 and g4), `routes
kept Gherkin lines through an Out of scope section, not through prohibition
re-extraction`, every case of `keeps every marked clause of a kept line
split at semicolons, so %s blocks` (the review's g7, four paths), `keeps a
kept line's marked clauses only, so a following positive clause is not
forbidden`, `keeps the 1.10.0 out_of_scope reading of
an ask with a mid-sentence don't` and `keeps the prohibition on the next line
its own item when a comma list ends a line`; and end to end in
`packages/cli/tests/intent-guard.test.ts` by `imports Then SHALL NOT and And
must never as out_of_scope, and check blocks on them`.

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
suggestion is computed at `packages/core/src/spec-bridge.ts:913` and printed
at `packages/skill/src/extract-cli.ts:149`; pinned by `never writes a
suggestion into the draft` and `extract prints suggested allowed_paths and
writes no budget`.

## A file-name keyword match alone is not drift, for out_of_scope only

Drift reads only the changed paths and the caller's `--signals`. The
pre-commit hook runs `check --staged` with no signals
(`packages/core/src/hook.ts:284`), and the GitHub Action builds its `check`
arguments with `--paths` and no signals (`action.yml:675`, `action.yml:723`),
so where the gate blocks, a path is the only evidence there is.

`targetTokens` (`packages/core/src/drift.ts:172`) builds a second token set
without the tokens that come only from a changed file's own name: directory
segments (`packages/core/src/drift.ts:196`), path-category tokens and signal
tokens are in it. For an out_of_scope item, the match is demoted to partial
and not counted only when it has no evidence at all outside the file name: no
token in that second set, no slash path, no word of the item naming the
file under the closed rule in `namesChangedFile`
(`packages/core/src/tokenize.ts:702`: exactly the basename, the basename
without its final extension, or a `*.ext` word, case-sensitive), and no
whole basename under the safety net `mentionsChangedBasename`
(`packages/core/src/tokenize.ts:751`, called at
`packages/core/src/drift.ts:304`).

The closed rule's words come from several readings of the whole item
(`ruleReadings`, `packages/core/src/tokenize.ts:653`): as written, with
markdown backslash escapes before ASCII punctuation undone
(`MARKDOWN_ESCAPE_RE`, `packages/core/src/tokenize.ts:390`), and with HTML
tags removed (every tag, `packages/core/src/tokenize.ts:393`, and separately
only paired elements, `packages/core/src/tokenize.ts:397`), each also with
emphasis that spans more than one word removed
(`stripMultiwordOnce`, `packages/core/src/tokenize.ts:592`, a single linear
scan per marker; at most `MAX_NESTING_PASSES` layers of nested emphasis or
HTML elements, `packages/core/src/tokenize.ts:577`). The escape
is undone before any backslash is read as a slash, so `payment\_methods`
is payment_methods (1.10.1 read it as the path `payment/_methods`), while
the as-written reading keeps a real Windows path (`.\Dockerfile`). Each
word of every reading is compared in every form `wordForms`
(`packages/core/src/tokenize.ts:555`) reaches: from the word as written,
each single-step reduction in `reductions`
(`packages/core/src/tokenize.ts:499`) is applied to every form found so far
until no new form appears, and every form is a candidate. The reductions
are: backslashes read as slashes; a markdown link's text and target; a
leading `./`, `../` or lone `/`; a trailing footnote or reference marker;
a `*.ext` glob out of its emphasis stars; one layer of paired emphasis
(`packages/core/src/tokenize.ts:513`); the same layer with code spans read
as literal text (`stripEmphasisOutsideCode`,
`packages/core/src/tokenize.ts:93`, pushed at
`packages/core/src/tokenize.ts:516`); a trailing possessive, a glyph of
`POSSESSIVE_APOSTROPHES` and `s` or `S`, each followed by any combining
marks (`POSSESSIVE_RE`), and a trailing glyph of the same set alone, the
plural possessive (`TRAILING_APOSTROPHE_RE`), both in
`packages/core/src/tokenize.ts` and applied in `reductions`; every star,
when a star touches a
letter or digit, for emphasis inside a word such as `**Docker**file`
(`packages/core/src/tokenize.ts:531`); and `trimEdges`
(`packages/core/src/tokenize.ts:421`), which trims characters in the
Unicode punctuation, symbol and format classes (`EDGE_CHAR_RE`,
`packages/core/src/tokenize.ts:380`) from the ends, except `_`, `/`, `\`,
a leading `.` or `~` (`packages/core/src/tokenize.ts:385`,
`packages/core/src/tokenize.ts:386`), and a leading star with a `.` right
after it, the star of a `*.ext` glob (`packages/core/src/tokenize.ts:432`).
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
`MAX_WORD_FORMS` cap of 512 forms per word
(`packages/core/src/tokenize.ts:400`), which is also what keeps one long
word linear. Deep wrapping reaches the cap first: in 44e4cd7, `+layout` in
21 quotes on each side, in 14 parens around backticks, or in 10 `*"` pairs
passed (the review of 44e4cd7, M1; 1.10.1 blocked the first two). So a word
whose search stops at the cap with forms still unread is not read as naming
nothing. `wordForms` reports it, and `namesChangedFile` also tests every
form that word did reach with `edgeWraps`
(`packages/core/src/tokenize.ts:482`, called at
`packages/core/src/tokenize.ts:719`): true when the form is the basename or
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
punctuation from each segment (`slashJoinedFragments`,
`packages/core/src/tokenize.ts:305`), so `src\Dockerfile` and
`src/Dockerfile.` are the path `src/Dockerfile`. A home-directory path
(`~/Dockerfile`) names nothing, by ruling: it is outside the repository,
which is why a leading `~` is never trimmed.

The safety net `mentionsChangedBasename` folds the item and each changed
basename the same way (NFKC, format characters removed, markdown escapes
undone, lower case, `packages/core/src/tokenize.ts:732`) and is true when
the whole basename, extension included, occurs with no letter, digit, `_`,
`-` or path separator on either side and no `.` before it
(`packages/core/src/tokenize.ts:729`, `packages/core/src/tokenize.ts:759`).
It never matches a basename without its extension, so `billing` against
`src/Billing.tsx` stays a pass (ruled case-sensitive), and never a name
behind a path separator (`~/Dockerfile`, `infra/Dockerfile`). It only stops
the demotion, which runs only on a match the tokens already made at full
strength, so it cannot create a block 1.9.0 did not have; it does make
`dockerfile` against `Dockerfile` and `codeowners` against `CODEOWNERS`
block again, as they did in 1.9.0. That check is
`packages/core/src/drift.ts:301`; when there is other evidence, the full
strength counts, name tokens included (`packages/core/src/drift.ts:308`).
Constraints are never demoted and keep the 1.9.0 strength
(`packages/core/src/drift.ts:346`).

Matchers are built from `prohibitedSubject`
(`packages/core/src/tokenize.ts:152`), the rule without its leading negation;
`stripEmphasis` (`packages/core/src/tokenize.ts:61`) removes only paired
emphasis markers and backticks, never an underscore inside an identifier:
`EMPHASIS_RE` (`packages/core/src/tokenize.ts:55`) requires a non-alphanumeric
character on both sides of the markers, so `payment_method_ids` stays whole.
From `original_ask`, only sentences with no prohibition marker are
candidates for subtraction (`askScopeSentences`,
`packages/core/src/extract.ts:114`), and an ask
token that an out_of_scope item or a constraint uses is never subtracted
(`packages/core/src/drift.ts:229`).

The second guard alone already implies the first, so the sentence filter in
`askScopeSentences` is defence in depth and has no test of its own. Proof:
every token drift scores a rule on is a token of `prohibitedSubject` of an
out_of_scope item or a constraint (`packages/core/src/drift.ts:277`,
`packages/core/src/drift.ts:334`), and each such token is in `ruleTokens`
(`packages/core/src/drift.ts:225`). An ask token joins the scope set only
when no token of `ruleTokens` matches it (`packages/core/src/drift.ts:229`),
and `tokensMatch` is symmetric (`packages/core/src/tokenize.ts:190`), so no
ask token can match, and subtract, any token a rule is scored on, whether or
not its sentence was filtered. The scope set has no other reader in
drift.ts. The 2026-10-18 audit's mutant M1 (drop the filter) is therefore
equivalent and survives every test by construction (re-run 2026-10-18: all
459 core tests stay green with it applied). A consequence worth
knowing: as drift.ts stands, the ask's sentences subtract nothing from any
rule at all; only in_scope tokens do.

This changes what blocks: an out_of_scope match whose only evidence was a
file-name keyword used to soft-block. Pinned in
`packages/core/tests/extraction-quality.test.ts` by `does not count a match
on the file name only, and says why`, `still counts a match on a directory of
the path`, `still counts a keyword match in the content signals`, `still
counts a rule that names the path itself`, `counts a word that names the
changed file under the closed rule, and a *.ext word` and `does not demote a
constraint: a file name is often a constraint's only evidence`; in
`packages/core/tests/extraction-review-fixes.test.ts` by every case of the
`a rule token equal to a changed file's name is a path match`, `constraints
keep their full strength; the name-only demotion is out_of_scope only`, `an
underscore inside an identifier is part of the identifier` and `a
prohibition in the ask is never subtracted as agreed scope` groups; and in
`packages/core/tests/match-strength.test.ts` by `is strong when Never commit
.env files is touched by apps/web/.env.local`.

The markdown-wrapped and punctuated forms are pinned in
`packages/core/tests/file-name-rule.test.ts` by every case of `names the
file`, `reduces until the word stops changing` and `strips emphasis inside an
identifier`, by `never strips an underscore that is part of an identifier`,
`still names a dunder file whose underscores look like emphasis`, `stays
closed: case-sensitive, no substring, no other extension` and every case of
`counts the match in drift, not as file name only`; and end to end in
`packages/cli/tests/intent-guard.test.ts` by the first two cases of
`extract %j, freeze, stage %s: check --staged exits 1`. The two-underscore boundary is
pinned by `leaves an identifier with two underscores whole` and `still blocks
a rule naming a two-underscore directory`. Mutations run on 2026-10-18: a
single trim-and-strip pass instead of the loop turns both `reduces until the
word stops changing` cases red; dropping `stripEmphasis` from the reduction
turns 11 cases red, and both end-to-end cases; stripping every underscore
from the word turns the three `strips emphasis inside an identifier` cases
and the `**payment**_methods.` drift case red; dropping the word-boundary
lookarounds from `EMPHASIS_RE` turns `leaves an identifier with two
underscores whole`, `still blocks a rule naming a two-underscore directory`
and the `_payment_methods_` case red.

The second fix round's forms are pinned in the same file by every case of
`blocks` and `stays a pass, as in 1.9.0 or closed by rule` (the 2026-10-18
review's probes, and its negative controls), every case of
`namesChangedFile reads %s as naming %s`, and `keeps a dunder name whole
and also reads its underscores as emphasis` (renamed 2026-10-27, when the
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
function) are pinned in `packages/core/tests/file-name-rule.test.ts` by
every case of `namesChangedFile reads %s as naming %s` and `blocks in
drift: %s against %s` in the B1 group (each audit reproduction), by `still
reads a real Windows path, whose backslash is not an escape`, `removes
emphasis that spans words without reading a dunder's underscores as its
close`, `removes a lone HTML tag as well as a paired one, and keeps <Name>
itself`, `never trims the characters that are part of a name` and `keeps
the dunder form and the emphasis-stripped form as candidates`; by every
case of `blocks where the closed rule does not read the name` and `does
not fire` and by `leaves the ruled case-sensitive stem cases a pass in
drift` for the safety net; by the three property tests (`names the file
through every pair of wrappers, escaped or not, with a suffix`, `names the
file inside emphasis that spans the whole rule`, `blocks in drift through
every single wrapper and suffix`), which wrap 24 protected names and four
`*.ext` globs in every pair of 25 wrappers (14 of the names, added on
2026-10-28, start or end with a symbol of their own: `+layout`,
`+layout.svelte`, `+page.server`, `+page.server.ts`, `!important`,
`!important.css`, `%env`, `@modal`, `#init.el#`, `$payments`,
`~$report.docx`, `init.el~`, `notes+` and `migrate!`); by every case of the
`a *.ext glob beside punctuation, quotes, backticks or parens` group and of
`emphasis inside a word`; by every case of `reading a long adversarial rule
stays fast` (each bounded at 15 s, with a 30 s test timeout; see below for
what that bound does and does not catch) and of `reading time grows linearly
with the rule's length`; by `leaves an identifier with a trailing
underscore segment whole` for the `EMPHASIS_RE` lookbehind; and end to end
by the seven B1 cases and the three glob cases of `extract %j, freeze,
stage %s: check --staged exits 1`. Mutations run on 2026-10-27 after the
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
ran over 7 s on a heavily loaded machine. The scaling group `reading time
grows linearly with the rule's length` pins growth instead of a wall-clock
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
partial trims directly (above). Pinned in
`packages/core/tests/file-name-rule.test.ts` by every case of
`namesChangedFile reads %s as naming %s` and `blocks in drift: %s against %s`
in the `a name that itself starts or ends with a symbol (2026-10-28 B1)`
group (each audit reproduction, plus symbol-ended and symbol-led-and-ended
names), and by the property tests above. The safety net's right-hand `.`
(the audit's N3: `Dockerfile.prod` fires the net, and drift still proceeds
because no token matches) is pinned by both cases of `fires on a right-hand
dot and a letter, yet drift proceeds: %s against %s`. Mutations re-run on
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

The cap fallback (the review of 44e4cd7, M1) is pinned in the same file by
every case of `names the file: %s` and `blocks in drift: %s` in the `a
symbol-led name is matched at any wrapping depth (review of 44e4cd7, M1)`
group, by `names the file: 60 quotes around intraword emphasis`, and by
`stays closed on a deeply wrapped word that is not the name`. The cap
itself is pinned by `reads three long symbol words in a child process within
15 s`, which runs the built module in a child process killed at 15 s,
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
`reads a capped word against 2000 changed paths in well under the timing
bound` (removing it: 10.7 s against a 5 s bound, red, and every correctness
test stays green, so it changes cost only) and by `still names an
all-symbol file past the cap` (an all-edge form always rejected: red). The
two known limits are pinned by both cases of `known limit: %s blocks at 25
quotes and passes at 60`, and the underscore cases by both cases of `blocks
at any depth: %s`. One reviewer option was tried and
dropped: emitting the full trim with up to two trimmed characters kept at
each end survived every test with the fallback in place (an equivalent
mutant), and covers only names with at most two own edge symbols, so the
fallback alone carries the claim.

The pin in this repository's own CI is pinned by `pins the
@vaultcompass/intent-guard devDependency to ci.yml's intent-guard-version`
in `examples/validate-integrations.test.ts`; setting the devDependency back
to 1.2.1 turns it red. The other three gate devDependencies have no test,
because their pins live in the conductor action's defaults; CONTRIBUTING
says each pin change moves them.

## SKILL.md commands run from an installed package

Every intent-guard command in `packages/skill/*/SKILL.md` is `npx --no-install
@vaultcompass/intent-guard <command>`, which exits non-zero naming the package
where it is not installed, and each skill tells the agent that a failed or
empty run did not happen. `packages/skill/tests/skill-docs.test.ts` lints the
four files and runs the documented form in a temp project without the package
(`exits non-zero with a message naming the package in a project that does not
have it`) and with it installed (`runs the published CLI in a project that has
it installed`), on a PATH and npm prefix stripped of any other intent-guard.
On an ordinary machine npx may run an intent-guard already on PATH or in a
global install instead, which can be stale; each skill says to check `--version`
(pinned by `warns that npx may run a stale global copy and says to check the
version`).

## A possessive and an italic code span reach the bare name

Two classes of name blocked in 1.9.0 and passed in every 1.10 release
until the 2026-11-01 audit's B1, and the 1.10.2 "Not restored" list named
neither. Both are now reductions in `reductions`
(`packages/core/src/tokenize.ts:499`), so each only adds a candidate form
and never removes one, and the closed rule still needs some form to equal
a changed file's basename or stem exactly.

- A possessive. The apostrophe is one glyph of the fixed set
  `POSSESSIVE_APOSTROPHES` in `packages/core/src/tokenize.ts`, 31 glyphs:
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
  the class is written apart from the source: `holds the same glyph set as
  the class this file lists, no wider and no narrower` compares the two;
  `names the file with every generated singular possessive` and `names the
  file with every generated plural possessive` cross every glyph, bare and
  with each of three combining marks, and every `s` with and without a
  mark, with plain, code span, italic, bold, sentence-end, CRLF and
  uppercase contexts; `keeps every generated look-alike a pass` holds the
  controls (`router's` against `routers.ts`, `Payments'` against
  `Payment.ts`, a glyph followed by `x` or `ss`).
- A code span is literal. `stripEmphasisOutsideCode`
  (`packages/core/src/tokenize.ts:93`, pushed at
  `packages/core/src/tokenize.ts:516`) masks each backtick pair with a
  private-use character, removes one layer of paired emphasis with
  `EMPHASIS_RE`, and puts each span back with its backticks. So in
  `` _`__init__`_ `` only the outer underscores are emphasis, the form
  `` `__init__` `` is reached, and the edge trim takes it to `__init__`.
  `stripEmphasisOnce`, which removes the backticks first and so pairs the
  dunder's own underscores, still runs and its forms are kept. A lone
  backtick with no pair is literal too, so `` _Dockerfile`s_ `` loses its
  emphasis with the backtick kept and the possessive then reaches
  `Dockerfile`. A word that already holds a private-use character is left
  to `stripEmphasisOnce` alone (`packages/core/src/tokenize.ts:94`): read
  back as a span that does not exist, it would come out as `undefined`.
  The exported `stripEmphasis`, which builds the matchers'
  tokens, is unchanged: `__init__` and `init` tokenize the same.

Neither can create a block that 1.9.0 did not have: `namesChangedFile`
only stops the file-name-only demotion of a match the tokens already made
(`packages/core/src/drift.ts:303`). Look-alikes stay a pass: `the router's`
against `src/routers.ts` or `src/Router.ts`, `the sync's` against
`src/SyncStatus.tsx`, `` _`init`_ `` and `` `_init_` `` against
`pkg/__init__.py`, `the router` with each new apostrophe glyph but the
backtick against `src/routers.ts`, and `the ROUTER'S` against
`src/Router.ts`. The backtick is the exception because removing a lone
backtick is its own reduction, which reads `` router`s `` as `routers`,
as it did before this change.

Pinned in `packages/core/tests/audit-2026-11-01.test.ts` by every case of
`blocks %j against %s` in the `a possessive name blocks as it did in 1.9.0
(2026-11-01 audit B1)` and `an italic code span around a dunder blocks as it
did in 1.9.0 (2026-11-01 audit B1)` groups (each asserts soft_block at 71,
the published 1.9.0 result), by `never reads a possessive's remainder as a
name the file does not have`, `only stops a demotion, so a possessive with
no token match still proceeds`, `still names a file whose own name ends in
an apostrophe and s`, `keeps the controls that blocked in every release
blocking`, and every case of `proceeds on %j against %s`; in
`packages/core/tests/file-name-rule.test.ts` by `names the file with a
possessive after every wrapper (2026-11-01 audit B1)` and `names the file
inside an italic code span, underscore-led names included (2026-11-01 audit
B1)`; and end to end in `packages/cli/tests/audit-2026-11-01.test.ts` by
`blocks a dunder in an italic code span through extract, freeze and check`
and `blocks a possessive in a hand-edited contract through drift --ci
--contract`. Mutations run on 2026-11-01 against
`audit-2026-11-01.test.ts`, `file-name-rule.test.ts` and `drift.test.ts`:
no possessive reduction turns 19 red; no code-span reading turns 6 red.

The 2026-11-06 widening is pinned in `packages/core/tests/file-name-rule.test.ts`
by the `a possessive with any apostrophe glyph or an uppercase S blocks
(2026-11-06 audit B1)` group: every case of `blocks PaymentProcessor's with
the %s` and `blocks the router's with the %s` (one per glyph, each soft_block
at 71), every case of `blocks a possessive with an uppercase S: %j against
%s`, `reads a lone backtick as literal inside emphasis, so an italic backtick
possessive blocks`, `leaves a word that already holds a private-use character
to the plain emphasis strip (2026-11-06 audit N7)`, and every case of `keeps a
look-alike a pass: %j against %s`. Mutations run on 2026-11-06 against
`file-name-rule.test.ts`, `audit-2026-11-01.test.ts` and `drift.test.ts`: the
1.10.4 pattern turns 18 red (the 15 glyph and uppercase cases, the italic
backtick case, the N7 case's positive half and the property test); dropping
the lone-backtick reading turns the italic case and the property test red;
dropping the private-use guard turns the N7 case red.

The 2026-11-08 widening (the ten further glyphs, combining marks, and the
trailing-glyph reduction) is pinned in the same file by the `a possessive
with any glyph of the apostrophe class names the file (2026-11-08 re-grade
B1, generated)` group described above, by `holds the same glyph set as the
class this file lists, no wider and no narrower`, and by the property test
`names the file with a possessive after every wrapper (2026-11-01 audit
B1)`, which now runs, after every wrapper, every glyph of the class with an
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

With require-frozen off and no contract, `checkGate` scores nothing,
because there is nothing to score against. It returns status `ok` and exit
code 0, as before, plus `skipReason` set to `NO_CONTRACT_SKIP_REASON`
(`packages/core/src/gate.ts:29`, returned at `packages/core/src/gate.ts:285`
and `packages/core/src/gate.ts:288`), which names both the current and the
legacy contract path the gate searches. No other result carries
`skipReason`. `check` prints `Intent Guard gate: skipped, no contract to
check against` with no check mark, never the ok line, whenever
`skipReason` is set (`packages/skill/src/check-cli.ts:297`,
`packages/skill/src/check-cli.ts:299`). `report` prints `Status: ok` and
then `Skipped:` with the reason (`packages/core/src/report.ts:260`), and
`report --json` carries it as `gate.skipReason`. With a contract present,
frozen or not, nothing changed: status `ok` or `blocked` as before, the
same ok line byte for byte, and no `skipReason` key. With require-frozen
on, a missing contract still blocks.

The status stays `ok` on purpose. Conductor 0.16.0 reads only `ok` and
`blocked` from this gate's `status` and raises
`conductor/gate-output-unparseable` on anything else, and on a push run
with no base it spawns this gate directly with `--no-require-frozen`, so a
new status value would break every such run. `GateStatus` is still `"ok" |
"blocked"` (`packages/core/src/gate.ts:20`). A distinct status waits for an
umbrella release that accepts it.

Pinned in `packages/core/tests/audit-2026-11-01.test.ts` by `returns status
ok with a skipReason, exit 0, and nothing scored`, `still blocks a missing
contract when require-frozen is on, with no skip reason` and `leaves a run
with a contract present exactly as before, require-frozen on or off`; in
`packages/core/tests/empty-scope-fail-closed.test.ts` by `returns status ok
/ exitCode 0 with a skipReason when no contract resolves and requireFrozen
is false`; in `packages/skill/tests/cli.test.ts` by `--no-require-frozen
allows a missing contract and says nothing was checked`; in
`packages/skill/tests/gate-parity.test.ts` by `passes a missing contract
under --no-require-frozen as before, plus a skipReason`; and in
`packages/cli/tests/audit-2026-11-01.test.ts` by `prints a skipped line,
never ok, when there is no contract, and keeps the JSON status ok with a
skipReason`, `says nothing was checked in the report, text and JSON alike`
and `prints the same ok line as before when a contract is present`.
Mutations run on 2026-11-01: no `skipReason` on the result turns 6 of
those red; the CLI printing the ok line when `skipReason` is set turns 2
red; the report text without its `Skipped:` line turns 1 red.

## The Action never says gate ok when nothing was checked

The Action's run step records a skip reason beside the exit code, and the
report step reads it before the exit code's ok branch. On exit 0, in
`json-output` mode the reason is the result's own `skipReason`, read with
node (`action.yml:796` through `action.yml:797`); in text mode the run
step tees the gate's stdout into the runner temp (`action.yml:768`) and the
reason is set when that copy holds the CLI's fixed skip line exactly
(`action.yml:798`), which the CLI prints exactly when the result carries a
`skipReason` (see the entry above). The run step writes it as
`skip_reason` (`action.yml:805`). The report step then prints
`intent-guard: skipped, nothing was checked. Reason: ...` and exits 0
instead of `intent-guard: gate ok.` (`action.yml:860` through
`action.yml:861`). A skip is not a failure, so the step still exits 0,
matching conductor 0.18.0's nothing-checked verdict. No CLI flag was added:
the Action installs a published CLI, and 1.10.4, the default when this
landed, already printed the skip line and wrote `skipReason`.

Pinned in `examples/validate-action.test.ts` by `says skipped, never ok,
when the run recorded a skip reason (2026-11-06 audit B2)`, and with the
repository's own built CLI as the gate binary, in the `action.yml never
reports ok when the gate checked nothing (2026-11-06 audit B2)` group, by
`says skipped in text mode, with the CLI's own skip line still in the log`,
`says skipped in json-output mode, naming the JSON result's own
skipReason`, `still says gate ok when a frozen contract was checked, in
both modes` and `still blocks a missing contract when require-frozen is on,
and says nothing of a skip`. Mutations run on 2026-11-06: before the
change, all five were red; one character off the text-mode skip line turns
the text-mode test red.

## hook install refuses before it changes anything

A pre-commit hook is the tool's own only when its second line, right after
the shebang, is `# conductor-managed-pre-commit` (`isManagedHook`,
`packages/core/src/hook.ts:73`); a hand-written hook that mentions the marker
anywhere else is foreign. A managed hook is rewritten only when its bytes
equal the script this version renders, with or without vault-guard
(`isUneditedManagedHook`, `packages/core/src/hook.ts:83`); anything else,
including a hook an older version rendered differently, differs from what
this version writes and is refused as `managed_hook_edited` unless
`--force`, which rewrites it and sets `discardedEdits`. A hook whose header
is there only once CRLF is read as LF and a leading byte-order mark is
dropped is refused the same way, as `managed_hook_line_endings`, so the
message says the line endings differ rather than calling it foreign.

Whether to localize a `core.hooksPath` outside the repository is decided
first (`packages/core/src/hook.ts:376`) but acted on only after the ownership
check (`packages/core/src/hook.ts:402` through `packages/core/src/hook.ts:436`)
has passed, and after the hook is written, at `packages/core/src/hook.ts:463`.
So a refusal, foreign or edited, changes neither the hook file nor
`core.hooksPath`. A write that fails (a read-only hooks directory or hook
file, or a hooks path that runs through a file, `--force` included) is a
refusal too, `hook_write_failed`, before `core.hooksPath` is touched, and
the result's `error` carries the file system's own message, which `--human`
prints, so the user is told the real cause; and when localizing fails after
the write, the hook file is put back as it was (`restoreHook`) and the
result is `hooks_path_localize_failed`. So `core.hooksPath` never points at
a directory install left without its hook. When it does
localize, the result carries `previousHooksPath` (`packages/core/src/hook.ts:486`),
and `--human` names the shared `pre-commit` that no longer runs in the
repository (`packages/skill/src/hook-cli.ts:111`). The managed hook does not
chain to the shared one.

The hooks directory comes from git, not from joining `.git/hooks` onto the
project root (the 2026-11-08 re-grade's N1). With no `core.hooksPath`,
`resolveGitHooksDir` asks `git rev-parse --git-path hooks`
(`defaultGitHooksDir` in `packages/core/src/hook.ts`), which is `.git/hooks`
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

Pinned in `packages/core/tests/hook.test.ts`, in the `hook install and doctor
in a linked worktree (2026-11-08 re-grade N1)` group, on real `git worktree
add` repositories: `installs into the common hooks directory, where git runs
it from the linked worktree` (a commit in the linked worktree with no
intent-guard on PATH is then refused by the installed hook), `lets doctor see
the hook install wrote from the linked worktree`, `refuses a foreign hook in
the common hooks directory from the linked worktree`, `localizes a
machine-wide core.hooksPath to the common hooks directory, which runs in both
checkouts`, and `names the real cause when the configured hooks directory
cannot exist in the linked worktree`, with the controls `still installs into
.git/hooks in the main checkout of the same repository` and `installs into an
in-repo core.hooksPath of the linked worktree without localizing`; and
through the binary in `packages/skill/tests/cli.test.ts` by `installs from a
linked worktree into the common hooks directory (2026-11-08 re-grade N1)`,
`says the core.hooksPath value it set from a linked worktree (2026-11-08
re-grade N1)` and `names the real cause, not read-only permissions, when the
hooks path runs through the worktree's .git file (2026-11-08 re-grade N1)`.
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

Pinned in `packages/core/tests/hook.test.ts` by `names the shared hooks
directory it stops using when it localizes` and, in the `installPreCommitHook
refuses before it changes anything (2026-11-06 audit B3, N1)` group, by `leaves
core.hooksPath and both hooks alone when a foreign local hook refuses the
install` (whose control first shows the same repository shape does localize),
`treats a hook that only mentions the marker in a comment as foreign`,
`refuses to rewrite a managed hook edited after install, and --force rewrites it
and says so`, `does not localize core.hooksPath when an edited managed local hook
refuses the install` and `reinstalls over an unedited managed hook idempotently,
with or without vault-guard`; and through the binary in
`packages/skill/tests/cli.test.ts` by `names the shared pre-commit that no longer
runs when it localizes core.hooksPath`, `refuses over a foreign local hook with
core.hooksPath and both hooks unchanged`, `refuses a managed hook edited after
install, and --force says the edits are discarded` and `reinstalls over an
unedited managed hook with exit 0`. Mutations run on 2026-11-06: localizing
before the ownership check turns the two hooksPath-unchanged core tests red; a
substring ownership test turns the marker-in-a-comment test red; treating every
managed hook as unedited turns the two edited-hook core tests red.

The write-first order and the line-ending reason (the review of the
2026-11-06 fix, N-A and N-E) are pinned in the same core group by `changes
nothing when the hook cannot be written into a read-only hooks directory
(review N-A)` (whose control then makes the directory writable and shows the
same repository does localize and get the hook), `changes nothing when
--force cannot overwrite a read-only foreign hook (review N-A)`, `takes the
written hook back out when core.hooksPath cannot be localized (review N-A)`,
`puts a foreign hook back when --force wrote over it and core.hooksPath
cannot be localized (review N-A)` and `refuses a managed hook with %s as a
line-ending difference, not as foreign`; and through the binary by `refuses
with a plain message and changes nothing when the hooks directory is
read-only (review N-A)` and `says the line endings differ, not that the hook
is foreign, for a CRLF managed hook (review N-E)`. The read-only tests probe
a write first and skip where chmod cannot make a directory read-only for the
process (root, or a file system that ignores the mode). Mutations run on
2026-11-07: localizing before the write turns the two read-only core tests
red; dropping the restore after a failed localize turns the two restore
tests red.

## Check-weakening notes never reach the verdict

`check` and `report` settle the gate result first and then add the notes to
its `warnings` with `withWeakeningNotes`
(`packages/core/src/check-weakening.ts:550`, called at
`packages/skill/src/check-cli.ts:206` and
`packages/skill/src/report-cli.ts:178`), which copies every other field as it
is. The family reads no config key and no flag. It runs only with `--base`;
without one `weakeningNotes` returns nothing
(`packages/skill/src/weakening-notes.ts:70`). A diff git cannot produce is the
one note `check-weakening/not-checked`, never an exit code
(`packages/skill/src/weakening-notes.ts:77`). Pinned in
`packages/skill/tests/check-weakening.test.ts` by `adds one warning and leaves
status, exit code and every other field alone`, `does not let any number of
notes change the exit code of check or report`, `prints the note on a warning
line, on a passing and on a blocked run`, `needs no contract: the notes sit
beside the skip reason, or the missing-contract block`, `is silent with no
--base: --staged and --paths have no diff against a base` and `says it did not
check when the diff cannot be read`.

Only added lines are reported, by the counts in each hunk header
(`packages/core/src/check-weakening.ts:335`), so added text shaped like a
header stays text. The diff is asked for with `--text`, `--no-textconv` and
`--no-ext-diff` (`packages/skill/src/weakening-notes.ts:39` through `:41`), so
a `.gitattributes` in the change cannot leave its own files out. Pinned in
`packages/core/tests/check-weakening.test.ts` by `does not report an unchanged
or a removed line`, `does not report a line moved or reindented within the
file` and `is not misled by added text that looks like a diff header`, and in
the skill tests by `reads a file the change marks as binary or gives a diff
driver` and `does not report the skips already in a renamed test file`.

A waiver's date is compared with the `Date` the caller hands in
(`packages/core/src/check-weakening.ts:485`), and both callers hand in
`new Date()`. Pinned by `is good through its date and past it the day after,
by the clock it is given` and, with a 2020 commit date and `SOURCE_DATE_EPOCH`
set, by `judges a waiver by the clock, not by a commit date or an environment
variable`.

A note is printable ASCII. It holds the rule, a token from a fixed list, the
file name through `inertPath` (`packages/core/src/check-weakening.ts:504`),
the line number, and a waiver's date and issue number; never the line and
never the waiver's action. No other text this gate prints goes through
`inertPath`. Pinned by `prints a hostile file name as inert ASCII`, `bounds a
long file name`, `never prints the line or the waiver's action text` and
`prints a hostile file name from git as one inert ASCII line`. At most 2000
characters of a line are matched (`packages/core/src/check-weakening.ts:72`),
pinned by `reads only the first part of a very long line, after its indent`,
and hostile lines are bounded in time by the `finishes quickly` tests.

Mutations run on 2026-12-23, one at a time: reporting unchanged lines too
turns 1 red; dropping the test-file condition 1; dropping `.todo` 1; dropping
`nolint` 2; reading a malformed waiver as good 8; the commit date as the clock
1; `SOURCE_DATE_EPOCH` as the clock 1; a note setting the exit code 3;
printing the raw file name 2; dropping the line bound 1; reporting moved lines
2; dropping `--text` 1; dropping `--no-textconv` and `--no-ext-diff` 1;
`--no-renames` 1.

What the detectors match is pinned against hand-written lines only. That says
the code does what its author meant, not that the detection is right on real
changes; the known limits are in `docs/cli-reference.md`.

## Eleven text scanners are linear and match the patterns they replaced

Eleven regular expressions that backtracked polynomially (CodeQL
js/polynomial-redos) on text a gate reads from a diff, a spec or an
agent-written file are single linear passes in
`packages/core/src/linear-text.ts`: `trimTrailing`
(`packages/core/src/linear-text.ts:34`) for the segment trim in
`slashJoinedFragments` (`packages/core/src/tokenize.ts:315`), the token
trim (`packages/core/src/path-suggestions.ts:52`), the trailing-slash trim
(`packages/core/src/budget.ts:139`) and the item trim
(`packages/core/src/extract.ts:202`); `slashFragmentMatches`
(`packages/core/src/linear-text.ts:71`) for the path-fragment scan
(`packages/core/src/tokenize.ts:310`); `stripTrailingParenthetical` and
`stripTrailingColon` (`packages/core/src/linear-text.ts:83`,
`packages/core/src/linear-text.ts:95`) for the heading-key trims
(`packages/core/src/extract.ts:556`); `matchAtxHeading`, `matchBoldHeading`
and `matchBoldLabel` (`packages/core/src/linear-text.ts:102`,
`packages/core/src/linear-text.ts:136`,
`packages/core/src/linear-text.ts:156`) for the heading and label patterns
(`packages/core/src/extract.ts:842`, `packages/core/src/extract.ts:843`,
`packages/core/src/extract.ts:859`). The eleventh stays a regular
expression: `NEW_CLAUSE_PROHIBITION_RE`
(`packages/core/src/extract.ts:333`) now requires its target to start with a
non-space character, so the whitespace before it splits one way; its only
caller trims each part first, so it captures what the old pattern did.
Other patterns that read user text were not changed.

What each one matches is unchanged. `packages/core/tests/linear-text.test.ts`
runs each scanner against the pattern it replaced on 20,000 generated
strings per comparison, over alphabets that carry every character the
pattern treats specially plus line terminators and non-ASCII whitespace:
`trimTrailing is text.replace(/[chars]+$/, '')`, `slashFragmentMatches is the
fragment pattern's matchAll`, `stripTrailingParenthetical and
stripTrailingColon are the headingKey replaces`, the three `matchAtxHeading
is`, `matchBoldHeading is` and `matchBoldLabel is` tests, and
`NEW_CLAUSE_PROHIBITION_RE captures what the old pattern did on trimmed
parts`.

Each is bounded at 2000 ms on a 50,000-character adversarial input shaped
after its CodeQL alert, in `packages/core/tests/redos-timing.test.ts`
(`LIMIT_MS`, every test of the `linear-time text scanning on adversarial
input` group) and by `NEW_CLAUSE_PROHIBITION_RE is linear on a long run of
spaces before a line separator` in `linear-text.test.ts`. Before the change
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
