# Changelog

All notable changes to Intent Guard (published as Conductor through 1.1.0) will
be documented in this file.

Format based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

## [1.15.0] - 2026-12-30

This is a minor release (1.15.0) under docs/release/stability-policy.md, not
a patch, for two reasons: the JSON a check writes gains an optional field,
`lowered_loose_word`, and some rules that used to block a change no longer
do. A critical constraint or an out_of_scope item that matched only by one
loosely contained word of a longer rule is now reported as a possible match
instead of blocking. Nothing new blocks, the contract schema does not change,
and no command, flag or field is removed. Before upgrading, read the entry
below for the rules that stop blocking: one you rely on belongs in
`protected_paths`. The Action's `version` default moves to 1.15.0, so on a
pull request a `version` input below 1.15.0 is refused. The oldest gate it
runs on any other event is still 1.14.0.

### Changed

- **Behavior change:** a critical constraint or an out_of_scope item matched only by one loosely contained word of a longer rule no longer blocks (issue 227). "Do not change the authentication backends" used to soft-block a change to `django/contrib/auth/hashers.py`, because the path word `auth` is found inside `authentication`; it is now a possible match (`strength: "partial"`, score 0, exit 0). It is still reported: a passing `check` prints a `lowered:` line with the rule, the changed path and how to block on it, and the finding in the JSON carries a new optional field, `lowered_loose_word`, holding the rule word. No other field changes, and a run that blocks prints what it printed before. A path word that starts with the whole rule word counts as before ("Do not change the billing logic" still blocks on `src/billingservice/`), and so does a rule word that adds at most four characters to the path word ("lockfile" on `lock`), where a regular plural is treated as its singular ("Do not commit lockfiles", as a constraint, still blocks on `pnpm-lock.yaml`). The rule must have two or more words besides negations ("cannot", "won't", "isn't", with or without the apostrophe), action words ("modify", "refactor") and generic nouns ("flow", "logic"), so "Do not modify authentication", "Authentication cannot change" and "Authentication will not change" still block on `src/auth/`. **What this costs:** any other second word counts, whether or not it names a second thing, a filler noun such as "component" included, so these rules no longer block on a loose match; use `protected_paths`. On `src/auth/session.ts`: "Do not change payments or authentication", "Do not migrate authentication", "Do not rename authentication", "Protect authentication", "Do not change the authentication service", "Do not change the authentication middleware", "Do not change the authentication component", "Authentication is frozen" and "Do not change AuthenticationProvider" (camelCase is two words). On `src/auth/policy.ts`: "Do not change authorization rules". On `src/admin/users.ts`: "Do not change the administration panel". On `src/crypto/aes.ts`: "Do not change the cryptography primitives". On `infra/main.tf`: "Do not change infrastructure settings". On `deploy/prod/values.yaml`: "Do not change production secrets". On `src/repo/a.ts`: "Do not change the repository settings". A rule that names the changed file or writes out its path is not affected. The same match on a constraint of any other priority, or from a prose rules file, is lowered to partial too, and an `ac_divergence` finding that rested on such an out_of_scope match goes with it. Nothing new blocks, and finding fingerprints do not change. One exact word of a two-word rule still blocks. docs/cli-reference.md now says which words match.

## [1.14.0] - 2026-12-30

This release is numbered 1.14.0, a minor, as a stated exception to
docs/release/stability-policy.md: by that policy's table part of it is a
major, and the paragraph after this one says which part and why it ships as
a minor anyway. It is not a patch, because it changes what is accepted and
what a pull request is judged against. `--trust-base` and `--base` accept fewer names: a full
commit id, a full ref name, a short name that is one branch and no tag, and
`HEAD`, and every other spelling is exit 2 with a message that says what to
pass. On a pull request the Action passes a commit id for both flags, and an
open pull request goes red when the intent-guard rules on its base branch
change, until it is updated from that branch. A project that is a submodule
can no longer be judged from the outer repository's pull requests. The
Action also refuses a `version` input below 1.14.0, on every event. The
contract schema does not change, every contract that was valid stays valid,
and no command or flag is removed. The ref shown in reports and JSON on a
pull request is now a commit id.

On the stability policy: its table gives a minor to new commands, flags and
optional fields, and a major to removed commands, a breaking contract schema
and a breaking programmatic API. This release does not fit the minor row:

- Exported functions of `@vaultcompass/intent-guard-core` change in a
  breaking way. `checkGate`, and `buildConductorReport` with it, refuse an
  empty `trustBase` name, which used to mean ordinary mode, and
  `readFileAtRef` throws where it returned null. By the table that is a
  breaking programmatic API, and the release would be a major.
- The spellings of `--base` and `--trust-base` that are now refused, and
  the Action's `base` and `trust-base` inputs that carry them, are refused
  with no release that warned first. The policy's Deprecation section gives
  a deprecated flag one minor release of warnings; no flag is removed here,
  so the table does not name this case, but the warning step was skipped.

It ships as a minor anyway, and the policy is not changed to fit it. These
are security fixes: each one narrows what the gate can be told to trust. A
major would leave every caret range (`^1.13.1`) and every pin to the 1.x
line on versions without them. Nothing else departs from the policy: no
command or flag is removed and the contract schema is untouched.

What a caller of the core API must do: for ordinary mode, leave `trustBase`
out or pass `undefined`, never an empty string; and catch what
`readFileAtRef` throws when git cannot read, taking null to mean only that
the path is not a file at that ref. Both changes are in bold under Changed.
Read the bold entries under Changed and Fixed before upgrading.

Upgrading from 1.13.1: a workflow that uses the Action on `pull_request`
with the default checkout, `fetch-depth: 0` and no `base`, `trust-base` or
`version` input needs no change, and its open pull requests have to be
updated from the base branch after the intent-guard rules there change. A
workflow or script that calls the CLI should pass
`refs/remotes/origin/<base branch>` or a full commit id for both flags; the
first entry under Changed lists every spelling that is now refused and what
to pass instead. A workflow that sets the Action's `version` input below
1.14.0 should remove the input or raise it. A project that is a submodule
runs intent-guard in the submodule's own repository.

### Added

- `pnpm dogfood:local`, a maintainer script that runs `check --paths` from the CLI built in the working tree over a checked-in corpus (changed paths from ten public commits, plus hand-written edges) and, with `--compare`, exits non-zero with a per-case difference when a verdict, a judged path or a message differs from the recorded baseline (issue 94). It installs nothing and only reads the corpus. Nothing shipped in the package changes.

### Changed

- **`--trust-base` and `--base` accept fewer names, and each is resolved once, to a commit id.** Accepted: a full commit id, a full ref name (`refs/remotes/origin/main`), a short name that is one branch and no tag (`origin/main`, `main`), and `HEAD`, each with parent steps after it (`~1`, `^2`). Everything else is now exit 2 with a message that says what to pass. Reports and JSON still show the name you gave. **If you pass one of these, change it.** This is every spelling the two flags refuse, with an example of each:
  - A bare tag name: `v1.2.0`. Pass `refs/tags/v1.2.0`.
  - A shortened commit id: `3f2a91c`. Pass the full id.
  - A `git describe` name: `v1.2.0-3-g3f2a91c`. Pass the full commit id.
  - `FETCH_HEAD`, `ORIG_HEAD`, `MERGE_HEAD`, `CHERRY_PICK_HEAD` and every other name in capitals that ends in `_HEAD`. Pass the full commit id; `git rev-parse FETCH_HEAD` prints it.
  - `@` alone. Pass `HEAD`.
  - Anything with `@{` in it, which covers upstreams and reflog positions: `@{u}`, `main@{upstream}`, `main@{1}`, `@{-1}`.
  - The name of a remote alone: `origin`. Pass `refs/remotes/origin/main`.
  - A name that starts with `heads/`, `tags/` or `remotes/`: `heads/main`, `tags/v1.2.0`, `remotes/origin/main`. Put `refs/` in front.
  - A short branch name that only a remote has in this checkout: `main` where there is `refs/remotes/origin/main` and no local branch `main`. Pass `refs/remotes/origin/main`.
  - A name written like a remote branch that is a local branch only: `origin/x` where the one match is `refs/heads/origin/x`. Pass `refs/heads/origin/x` if that branch is the one you mean.
  - `origin/HEAD` or `refs/remotes/origin/HEAD` when it is an ordinary ref and not a symbolic one. Pass the full ref name of the branch.
  - A short name more than one ref has: `release` where both `refs/heads/release` and `refs/tags/release` exist. The message lists them; pass the full ref name of one.
  - A range, or anything else with `..` in it: `main..HEAD`, `origin/main...HEAD`.
  - Anything with a colon in it: `main:config.yaml`, `:/fix typo`.
  - Anything after the name other than parent steps (`~1`, `^2`) and `^{commit}`: `v1.2.0^{}`, `main^{tree}`, `main^{/fix}`, `main^@`, `main^!`.
  - A name that starts with a dash: `-main`.
  - A name with a blank, a control character or a backslash in it: `origin/ main`, `origin\main`.
  - A commit id of the other hash length: 64 hex digits in a repository whose commit ids have 40, or 40 where they have 64.
  - An empty value: `--base ""`. It was a usage error, exit 1, and is now exit 2.
- **`--base` together with `--trust-base` is refused, exit 2, when the base is `HEAD` or has `HEAD`'s tree**, as `--trust-base` already was. `--base` alone may still be `HEAD`, and the run now says so in one line on stderr.
- **On a pull request the Action passes a commit id for both flags**: the commit GitHub merged the pull request onto, or the event's base commit when that merge is not checked out, and no longer whatever the base branch is when the job runs. If the contract, `config.yaml` or the contracts archive on the base branch has changed since, the step exits 2 and asks for the branch to be updated. **An open pull request goes red when the intent-guard rules on its base branch change, until it is updated from that branch.** The ref shown in reports and JSON is that commit id. A workflow that sets no `base` or `trust-base` input needs no change, and an explicit input means what it did.
- **The Action refuses a `version` input below 1.14.0 on every event**, where it refused one below the gate the tag ships on a pull request only. 1.14.0 is the first gate with the checks above, and an older one chosen through the input would run without them. The validate step exits 1 and names both numbers. Remove the `version` input, since the default is the gate the tag ships, or raise it to 1.14.0 or newer. The pull-request rule is unchanged. A workflow that stays on an older Action tag is not affected.
- SECURITY.md names 1.14.x as the supported minor.
- The sample workflows pass `refs/remotes/origin/<base branch>` instead of `origin/<base branch>` for both flags.
- The control files and archived contracts of the trust base are read by the object id the tree listing gives. The git calls that read the base or list the change ignore replace refs, graft files and the commit-graph file, in the CLI and in the session hooks.
- **`@vaultcompass/intent-guard-core`: an empty `trustBase` name is refused, and `readFileAtRef` throws when git cannot read.** `checkGate` and `buildConductorReport` take a `trustBase` that is a name or an already resolved base (`resolveRunBases`, `resolveTrustBase`). An empty `trustBase` name used to mean ordinary mode; leave the option out or pass `undefined` for that. `readFileAtRef` returns null only for a path that is not a file at that ref, where it returned null for every failure.
- The CI gate pin and the intent-guard devDependency move to intent-guard 1.13.1, and the README Action example pins the v1.13.1 commit.
- The guardrails job in CI runs the conductor Action at v1.3.1 (from v1.2.0), and the other family devDependencies move to what that release defaults to: conductor 1.3.1, dep-guard 0.23.1 and vault-guard 1.15.4. Nothing shipped in the package changes.
- The guardrails job in CI runs the conductor Action at v1.4.0 (from v1.3.1), the conductor devDependency moves to 1.4.0, and the vault-guard devDependency moves to 1.15.5, one patch past the 1.15.4 that conductor 1.4.0 defaults to. dep-guard stays at 0.23.1. Nothing shipped in the package changes.
- The development-only vite floor moves to 7.3.8 (GHSA-p4f5-76q4-ffq7, a network-exposed dev server permits remote code execution); the lockfile resolves vite 7.3.8. vite is used only by the test runner. Nothing shipped in the package changes.
- `pnpm lint` checks the citations in docs/INVARIANTS.md (issue 172). Code there is now cited by name and tests by title instead of by line number, and in the citation forms CONTRIBUTING.md lists, a name or title that its file does not have, or a line number, fails the lint. Other wordings can pass unread, and the check shows that a cited name exists, not that it is the right one. Citations that had drifted to the wrong line now name the code their sentence describes. Nothing shipped in the package changes.

### Fixed

- **Only a directory with a `.git` is taken for the repository.** With a project root below the checkout root, every command that uses git (`check`, `report`, `drift --trust-base`, `freeze --yes`) and both session hooks now refuse, exit 2, a directory whose ordinary files are laid out like a repository, and name it. Every git call also passes `safe.bareRepository=explicit`. A linked worktree, a submodule checkout and a `GIT_DIR` in the environment work as before.
- **With `--trust-base`, the project directory has to be the one that was named.** One reached through a symlink inside a git working tree, or one in a submodule, is exit 2. A symlink outside any repository is fine, and runs without `--trust-base` do not change. The Action checks its `project` input the same way; a checkout below the workspace root (`actions/checkout` with a `path`) is fine. **A project that is a submodule can no longer be judged from the outer repository's pull requests:** run intent-guard in the submodule's own repository. When the project is below the top of the repository and `PWD` does not name the working directory, one line on stderr names the directory that was judged.
- **`--base` lists the changes since every merge base, not only one.** A history with merges in both directions can have several; the list is now the union, in the CLI and in the Stop hook. It can name more paths than before.
- **A changed path whose name is not valid UTF-8 is exit 2**, printed escaped, for `--base` and `--staged`; `--paths` refuses a name that holds U+FFFD. Several such names used to count as one path. In the Stop hook such a name blocks every stop until the file is renamed, committed and staged files included, and the other paths are still judged. A non-ASCII name also blocks there when `iconv` is not on `PATH`.
- **`--base` with `--trust-base` in a shallow repository is exit 2.** Check out with `fetch-depth: 0`. With `--base` alone the run says on stderr that the list may be incomplete.
- A `config.yaml` at the trust base that is a symlink or a directory is refused, exit 2, as it is without `--trust-base`; it was read as the defaults or as text. An archived contract at the trust base that is not a usable file is one line and exit 2; it was a stack trace and exit 1.
- **On an event with a pull request, the Action requires the checkout that `project` is in to contain the pull request's head commit**: as the commit checked out, as one of its parents, or in its history. Otherwise the step exits 2, with explicit `base` and `trust-base` inputs too.
- `--staged` and the session hooks no longer take a tag named `HEAD` for the commit in a repository with no commit yet.

## [1.13.1] - 2026-12-20

This is a patch release (1.13.1) under docs/release/stability-policy.md.
Nothing changes what blocks: every change that passed on 1.13.0 passes,
every change that blocked still blocks, with the same exit code. No JSON
output changes shape, the contract schema does not change, and every
config file that was accepted is still accepted. What a user can see:
a config file refused for unknown keys now gets one message naming every
unknown key and the fix (still exit 2); a config file that sets
`drift.hard_block_on_critical_constraints` gets one deprecation notice on
stderr, once per file per run; and `intent-guard init` no longer writes
that key. The rest of the release is tests and the 1.13.0 pin follow-up.

On the deprecation and the stability policy: the policy says a deprecated
flag or command gets one minor release with warnings, then removal in the
next major. This deprecation starts warning in a patch, 1.13.1, rather
than at the start of a minor. The key is not removed before 2.0, and every
release from 1.13.1 until then carries the warning, so it still warns for
at least one minor release line before removal. Upgrading from 1.13.0
needs no change; to silence the notice, delete the key, which never had an
effect.

### Changed

- The CI gate pin and the intent-guard devDependency move to intent-guard 1.13.0, and the README Action example pins the v1.13.0 commit, with the README and docs/INVARIANTS.md lines that name it. The conductor, dep-guard and vault-guard pins are unchanged.

- Four match-strength tests asserted inside a loop over a findings list that was empty, so those assertions never ran (issue 208). The partial-constraint test now uses an input with a real partial finding on a blocking source (`user-stated`) and pins it exactly; the three "not strong" tests now pin the empty list itself. A sweep of the other core tests for the same shape found no other loop over a list that is empty. No source change.

### Fixed

- A config file the schema refuses for unknown keys now says, in one message, the file, every unknown key by full path (not only the first), the keys each affected block accepts, and the fix. A refused `.conductor/config.yaml`, the pre-1.3.0 state directory name, also says that Intent Guard read it as its own config and how to resolve that: move it out of `.conductor/` if it belongs to another tool, or remove the keys and `git mv .conductor .intent-guard` if it is Intent Guard's. Found on a repository whose legacy `.conductor/config.yaml` carried integration blocks for other tools. Which files are accepted and the exit code (2) are unchanged.

### Deprecated

- `drift.hard_block_on_critical_constraints` in `.intent-guard/config.yaml` is deprecated and will be removed in 2.0 (issue 96, owner's ruling 2026-12-19). It never had an effect: `true` and `false` give the same score, action and exit code, because a score at or above `drift.thresholds.hard_block` already hard-blocks. It is still accepted and still checked to be a boolean; a config file that sets it now prints one line on stderr, once per file per run, saying so and pointing at `drift.thresholds.hard_block`. The notice is not a finding and changes no JSON output and no exit code. `intent-guard init` no longer writes the key, and the example config no longer sets it. The `ConductorConfig` field and the `scoreDrift` option keep their types and are marked `@deprecated`.

## [1.13.0] - 2026-12-18

This is a minor release (1.13.0) under docs/release/stability-policy.md,
not a patch, because it changes what blocks and adds an optional output
field. A strong constraint match whose source is `continue-rules` or
`kiro-steering` used to soft-block (exit 1) and is now reported as
advisory, as the other prose sources already were. Nothing that passed
before now blocks, the contract schema does not change, and every
contract that was valid stays valid. No loader writes those two sources
into a contract today, so only a contract that lists one by hand is
affected. The new field is `advisory: true` on a capped finding in
`finding_details`. The rest of the release is tests, one Action step
version move, and CI pin moves.

Upgrading from 1.12.0: if a contract lists a constraint with
`source: continue-rules` or `source: kiro-steering` that you rely on to
block, re-record it as `user-stated`, or promote it with
`intent-guard correct --promote`, which records `source: user-correction`.
A consumer that told a capped finding from a blocking one by the
`advisory ` message prefix can read `advisory: true` on the finding
instead; the prefix is unchanged in this release.

### Changed

- SECURITY.md names 1.13.x as the supported minor.

- Tests now pin the blocking half of the prose-source table (`user-stated`, `user-correction`, `superpowers-spec`, `project-spec`), check that table against the contract schema's `source` enum, and pin that an unknown or inherited-name source handed to `scoreDrift` still blocks and that a partial prose match carries no `advisory` mark. No source change.

- A strong constraint match from `continue-rules` or `kiro-steering` is capped at advisory, the same as `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, and cursor rules. A contract that already lists such a constraint stops blocking on it; re-record it as `user-stated` or promote it with `correct --promote` to keep it blocking. The prose-source table is an exhaustive partition of `ConstraintSource`, so a source that is not classified there fails to compile. A capped finding now carries `advisory: true` on `finding_details`, so a consumer does not have to key on the message prefix. `scoreDrift`, when handed a contract that was not schema-validated, scores a priority outside `critical`, `high`, `medium`, and `low` as critical, and never writes it into a message that starts with `advisory `. A contract file with such a priority is still rejected when it is loaded (issues 95 and 114).

- The composite Action's setup-node step moves from v6.4.0 to v7.2.0 (pinned by SHA). Both run on node24 and the step still installs Node 22, so callers see no change in inputs, outputs or runner requirements.
- The CI gate pin and the intent-guard devDependency move to intent-guard 1.12.0, and the README Action example pins the v1.12.0 commit, with the README and docs/INVARIANTS.md lines that name it. The conductor, dep-guard and vault-guard pins are unchanged.

## [1.12.0] - 2026-12-13

This is a minor release (1.12.0) under docs/release/stability-policy.md,
not a patch, because it can newly block a change that passed before:
`allow_new_dependencies: false` "reports more dependency files, so it can
newly block you". A contract with that field set to false that passed a
change to one of the files 1.11.0 missed (the list is in the Fixed entry
below) now soft-blocks it (exit 1). Every name matched before still
matches, nothing that blocked stops blocking, and the contract schema does
not change. The rest of the release is CI hardening, documentation, and CI
pin moves.

### Changed

- SECURITY.md names 1.12.x as the supported minor.

- The CI conductor action pin and the @vaultcompass/conductor devDependency move to 1.2.0. The gate devDependencies stay at dep-guard 0.22.1, vault-guard 1.15.0 and intent-guard 1.11.0, the versions conductor 1.2.0 installs by default.
- The CI `guardrails` job no longer sets up pnpm, restores a dependency cache or runs `pnpm install` before the conductor action, so no code from the pull request runs in that job before the gates (the 2026-12-09 audit's M2). The action installs the gates itself; dependencies are installed in the build-test job, which this job does not share a runner with. A workflow test now fails if a step that is not a checkout, a setup-node with no cache, or the co-author trailer check comes before the conductor action in any job.
- The CI conductor action pin and the @vaultcompass/conductor devDependency move to 1.0.0, and the gate devDependencies move to dep-guard 0.22.1, vault-guard 1.15.0 and intent-guard 1.11.0, the versions conductor 1.0.0 installs by default.
- The CI gate pin and the intent-guard devDependency move to intent-guard 1.11.0. The conductor, dep-guard and vault-guard pins are unchanged.
- Documentation only, from the 2026-12-09 docs audit (no behaviour change). The README's workflow example pins the Action by full commit SHA with the tag as a comment, as conductor's README advises. SECURITY.md names 1.11.x as the supported minor. One link in an old CHANGELOG entry follows the renamed CONTRIBUTING.md heading.

### Fixed

- **`allow_new_dependencies: false` reports more dependency files, so it can
  newly block you (the 2026-12-09 audit's L1).** 1.11.0 still passed, with no
  violation and no note, the split requirements files named the other way
  round, pip constraints files, files further down a `requirements/`
  directory, pnpm's alternative manifest names, the package manager files
  that can add or redirect a dependency without touching a manifest, and
  Deno's manifest and lockfile. It now also reports any `.txt` or `.in` file
  whose stem contains `requirements` as a whole word (`dev-requirements.txt`,
  `test-requirements.txt`, `test_requirements.in`); any `.txt` file whose
  stem contains `constraints` the same way (`constraints.txt`,
  `dev-constraints.txt`); `pylock.toml` and `pylock.<name>.toml` with no
  dot in the name, as the PyPA file name rule states; a `.txt`
  or `.in` file at any depth under a `requirements/` directory
  (`requirements/prod/base.txt`), where 1.11.0 matched only a file directly
  inside it; `package.yaml` and `package.json5`; `.npmrc`, `.pnpmfile.cjs`
  and `.yarnrc.yml`; and `deno.json`, `deno.jsonc` and `deno.lock`. Every
  name matched before still matches. A contract with
  `allow_new_dependencies: false` that passed a change to one of these files
  now soft-blocks it (exit 1); an edit to `.npmrc` that changes nothing about
  dependencies is reported too. Approve the change by setting the field to
  true or leaving it out, as for any other dependency file. Nothing changes
  when the field is true or unset, the contract schema does not change, and
  the violation is the same `allow_new_dependencies` soft block naming the
  files, its message now saying "dependency file(s)" where it said
  "dependency manifest(s)". Other ecosystems (.NET, Swift, Dart, Elixir, conda, vcpkg) and other
  package manager configuration (`pip.conf`, `uv.toml`, `bunfig.toml`, Yarn
  1's `.yarnrc`) are still not on the list, and
  [the reference](./docs/cli-reference.md#dependency-files) says so. Each
  name and pattern has a test, with near-miss names that must not match, and
  the test that pins the documented table to the tested list covers the new
  rows.

## [1.11.0] - 2026-12-08

This is a minor release (1.11.0) under docs/release/stability-policy.md,
not a patch, because it can newly block a change that passed before:
`allow_new_dependencies: false` now reports more dependency files. A
contract with that field set to false that passed an edit to one of the
manifests or lockfiles the rule missed (the list is in the first entry
below) now soft-blocks it (exit 1). The 20 file names matched before still
match, nothing that blocked stops blocking, and the contract schema does not
change. The rest of the release is documentation, tests that pin existing
behaviour, and CI pin moves.

### Fixed

- **`allow_new_dependencies: false` now reports the dependency files it
  passed before, so it can newly block you.** The rule matched a closed set
  of 20 file names, and an edit to any other manifest or lockfile of the same
  ecosystems passed with no violation and no note, while the reference said
  any manifest edit flags. It now also reports `npm-shrinkwrap.json` and
  `pnpm-workspace.yaml`; `Pipfile`, `Pipfile.lock`, `uv.lock`, `pdm.lock`,
  `setup.py`, `setup.cfg`, `requirements-dev.txt` and every other
  `requirements*.txt` or `requirements*.in`, and a `.txt` or `.in` file
  directly inside a `requirements/` directory; `build.gradle.kts`,
  `settings.gradle`, `settings.gradle.kts` and `libs.versions.toml`;
  `go.work` and `go.work.sum`; and `*.gemspec`. The 20 names matched before
  still match. A contract with `allow_new_dependencies: false` that passed a
  change to one of these files now soft-blocks it (exit 1); approve the
  change by setting the field to true or leaving it out, as for any other
  dependency file. The name is still compared with the whole last path
  segment at any depth, ignoring case, so `package.json.bak` and a directory
  named `go.mod` are not matched. No ecosystem was added: .NET, Deno, Swift
  and others are not on the list, and the reference now says so. Each name
  has a test, at the repository root and nested, with near-miss names that
  must not match.

### Documentation

- **The files `allow_new_dependencies` watches are listed, in one place.**
  `docs/cli-reference.md` has a "Dependency files" section with the exact
  list and how a path is compared with it; the README, the budget table and
  the contract schema's field description point to it. A test fails when the
  documented table and the tested list differ.
- **`hard_block_on_critical_constraints` is documented as what it is: a
  setting that is accepted and currently changes nothing.** A drift score at
  or above the `hard_block` threshold already hard-blocks whatever the
  constraint's priority, and a critical constraint violation that scores
  lower is not raised to a hard block, so `true` and `false` give the same
  result. `docs/cli-reference.md`, the drift-guard `SKILL.md` (its
  description and its score table) and
  `examples/intent-guard.config.example.yaml` each said or implied that the
  setting controls a hard block on critical constraints; they now say it does
  nothing and link to
  [issue 96](https://github.com/vaultcompasshq/intent-guard/issues/96),
  where giving it an effect or removing it is still open. No behaviour
  changed, and the key is still accepted, so existing config files load as
  before.
- `docs/INVARIANTS.md` gains a section for the pull-request property that
  under `--trust-base` the contract judged is the base's and only the base's,
  with and without `--no-require-frozen`, and names the list
  `allow_new_dependencies` matches.

### Tests

- The verdict of `check --base <ref> --trust-base <ref> --no-require-frozen`
  is pinned. No test asserted the exit code, or which contract was judged,
  for that flag pair. Nine tests in `packages/skill/tests/trust-base.test.ts`
  now do: an unfrozen base contract passes a change inside its
  `allowed_paths` and blocks one outside, naming the file; a head that widens
  that contract is still judged by the base's; a contract that exists only
  on the head is not judged (exit 0 with a `skipReason`); and an empty or
  schema-invalid base contract blocks with exit 1 and a reason beginning
  `Intent contract is invalid`, with the frozen requirement on or off. No
  behaviour changed.

### Changed

- The CI conductor action pin and the @vaultcompass/conductor devDependency move to 0.19.2, and the CI gate pin and the gate devDependencies move to dep-guard 0.21.0 and vault-guard 1.13.6, the versions conductor 0.19.2 installs by default.
- The CI conductor action pin and the @vaultcompass/conductor devDependency move to 0.19.1, and the vault-guard devDependency moves to 1.13.5 where the repository carries one. conductor 0.19.1 installs vault-guard 1.13.5 by default.
- The CI conductor action pin and the @vaultcompass/conductor devDependency move to 0.19.0, and the CI gate pin and the gate devDependencies move to dep-guard 0.20.1, vault-guard 1.13.4 and intent-guard 1.10.6, the versions conductor 0.19.0 expects.
- The CI gate pin and the intent-guard devDependency move to intent-guard 1.10.6. The conductor, dep-guard and vault-guard pins are unchanged.
- The CI conductor action pin and the @vaultcompass/conductor devDependency move to 0.18.1, and the dep-guard and vault-guard devDependencies move to 0.20.0 and 1.13.3, the versions conductor 0.18.1 expects on a push run.

## [1.10.6] - 2026-11-09

### Fixed

- **A possessive with any of 31 apostrophe glyphs names the file, with
  combining marks and in the plural.** Each of these blocked in 1.9.0 and
  blocks again, so it can newly block you: `Do not change the Payments`
  followed by U+02BC, U+02B9, U+A78C, U+02C8, U+0374 or U+A78B and
  ` ledger` against `src/Payments.ts` (a plural possessive whose glyph is
  a Unicode letter); `Do not change PaymentProcessor` followed by U+02BB,
  U+02BD, U+05F3, U+1FBF, U+1FBD, U+02EE, U+0313, U+2033, U+275C, U+FE10,
  U+1FFD, U+1FEF, U+0343, U+0374, U+A78B or U+275B and `s retry logic`
  against `src/PaymentProcessor.ts`, also in a code span, italic, bold,
  uppercase or a CRLF line (U+1FFD, U+1FEF, U+0343 and U+0374 are the
  canonical equivalents of U+00B4, the backtick, U+0313 and U+02B9; U+A78B
  is the capital saltillo); and any of the 31 glyphs followed by a
  combining mark, or by an `s` followed by one (`'` with U+0300 or
  U+0307, U+2019 with U+0301). The 1.10.5 entry said a possessive names
  the file "with any apostrophe glyph people type for one"; it named the
  file only with the fifteen glyphs it listed, a combining acute only after
  ASCII, and for four of those glyphs never in the plural. That entry now
  says which glyphs it covered. The test of the glyph class is now generated
  from the test's own list of the class: every glyph, bare and with each of
  three combining marks, with every `s`, singular and plural, in plain,
  code span, italic, bold, sentence-end, CRLF and uppercase contexts, plus
  generated look-alike controls; and the source's set must equal that list.
  Not restored in this release, as in the 1.10.2 list, still a pass where
  1.9.0 blocked: a possessive whose apostrophe is a glyph outside the 31
  (U+2034 triple prime, U+02BE and U+02BF half rings, a combining mark
  written alone, among others), and a combining mark between the name and
  the apostrophe.
- **`hook install` works in a linked worktree.** In a worktree made with
  `git worktree add`, whose `.git` is a file, install now asks git for the
  hooks directory (`git rev-parse --git-path hooks`) and writes the hook
  into the common hooks directory that every worktree of the repository
  shares, where git runs it; `doctor` reads the same directory. It used to
  refuse there as `hook_write_failed` and blame read-only permissions. With
  a machine-wide `core.hooksPath`, install from a linked worktree sets
  `core.hooksPath` to the absolute common hooks directory, which works from
  every checkout, and says the value it set (`hooksPathSetTo` in the JSON).
  Because that value is absolute, moving or renaming the repository
  directory leaves `core.hooksPath` naming the old path, and git then runs
  no hook; after a move, run `git worktree repair` if the worktrees need it
  and re-run `hook install` from a linked worktree, which sets the new
  path. A write that still fails reports the file system's own error
  (`error` in the JSON, and in the `--human` message) instead of guessing
  at permissions. Not handled: a relative `core.hooksPath` of `.git/hooks`
  (what a main-checkout install sets) runs no hook in a linked worktree,
  and install there is refused with `ENOTDIR` as the cause.
- **`check` says when it judged no changed path.** A run with a contract
  and nothing to judge (no `--paths`, an empty `--staged`, or a `--base`
  with no difference) prints `Intent Guard gate: ok, 0 changed paths
  judged` instead of the bare ok line. The `--json` output is unchanged.

## [1.10.5] - 2026-11-07

### Changed

- The CI and devDependency gate pins move to dep-guard 0.18.2 (the version
  conductor 0.18.0 expects on a push run), intent-guard 1.10.4 and vault-guard
  1.13.1, and the vault-guard integration sample and its README now install
  vault-guard 1.13.1.
- The CI conductor action pin and the @vaultcompass/conductor devDependency move to 0.18.0.
- The release workflow creates the GitHub Release in its own job,
  `github-release`, which runs after the publish job succeeds and holds
  `contents: write` and nothing else. The publish job drops to
  `contents: read` plus `id-token: write`. A failed Release step can now
  be re-run on its own, without re-running the publish job, whose artifact
  download fails once the packed tarballs' one-day retention has passed.

### Security

- A dependency build script runs only when that package is named in
  `onlyBuiltDependencies` in `pnpm-workspace.yaml`. Nothing is named there.
  esbuild ships an optional platform package, and the suite passes without
  running its install script.
- The supported-versions table names the latest published minor.
- Workflow wiring tests now fail, in every workflow under
  `.github/workflows`, a top-level permission grant past `contents: read`
  (a workflow with a step that uses CodeQL's `upload-sarif` or `analyze`
  action may also grant `security-events: write`), a job that publishes a
  package in any `run:` value, one-line or block (`npm publish` with any
  flags before `publish`, `pnpm publish` or `yarn npm publish`), outside
  the `npm-publish` environment, an action reference that is not a
  40-character commit SHA, or a checkout whose parsed
  `persist-credentials` is not `false` (a comment never counts).

### Fixed

- A possessive names the file with any of these apostrophe glyphs (ASCII,
  U+2019, U+2018, U+02BC, U+00B4, U+2032, U+FF07, a backtick, U+201B,
  U+02B9, U+055A, U+A78C, U+2035, U+FF40, U+02C8, or an ASCII apostrophe
  with a combining acute U+0301) and with an uppercase or fullwidth S, as
  in 1.9.0: `PaymentProcessor's` written with any of them, or `ROUTER'S`
  against `ROUTER.ts`, blocks again. A lone backtick inside emphasis is
  read as literal text. Corrected after release: this entry said "any
  apostrophe glyph people type for one"; other glyphs, other combining
  marks, and a plural with U+02BC, U+02B9, U+A78C or U+02C8 still passed
  where 1.9.0 blocked. See 1.10.6.
- The Action no longer says `gate ok` when nothing was checked: with no
  contract and `require-frozen: false` its last line says the run was
  skipped and nothing was checked, with the reason, in text and
  `json-output` mode alike, and the step still exits 0.
- `hook install` checks that it owns the existing hook before it changes
  anything, so a refused install leaves both the hook and
  `core.hooksPath` as they were. When it does localize `core.hooksPath`,
  the JSON carries `previousHooksPath` and `--human` names the shared
  hook that no longer runs in the repository. A hook is its own only by
  the managed header line.
- `hook install` refuses, with exit 1, to rewrite a managed hook that
  differs from the script this version writes (edited, or written by an
  older version), and says how to proceed; `--force` rewrites it and says
  the edits are discarded. A managed hook whose line endings differ (CRLF
  or a byte-order mark) is refused with a message that says so and how to
  fix it. Reinstalling over an unedited hook is unchanged.
- `hook install` writes the hook before it changes `core.hooksPath`. A
  hook that cannot be written (a read-only hooks directory or hook file,
  with or without `--force`) is a refusal with exit 1 and a plain message,
  and nothing is changed; if `core.hooksPath` then cannot be set, the hook
  file is put back as it was.

## [1.10.4] - 2026-11-01

A fix-forward release from the 2026-11-01 cohesion audit. It restores two
file-name classes that 1.9.0 blocked and 1.10.3 still passed, says so when
the gate checked nothing, and corrects a claim in the 1.10.3 entry.

### Security

- **Linear-time text scanning.** Eleven regular expressions in the core
  package backtracked polynomially (CodeQL js/polynomial-redos) on text a
  gate reads from a diff, a spec or an agent-written file: the path-fragment
  scan and segment trim in `tokenize.ts`, the token trim in
  `path-suggestions.ts`, the trailing-slash trim in `budget.ts`, and in
  `extract.ts` the item trim, the heading-key trims, the ATX heading, bold
  heading and bold label patterns, and the new-clause prohibition pattern.
  A crafted line of a few tens of thousands of characters stalled them for
  seconds, or indefinitely for the heading patterns. Each of those eleven is
  now a single linear pass (`linear-text.ts`), checked against the pattern it
  replaced on generated input, so what each one matches is unchanged. Other
  patterns that read user text were not changed in this pass.
- **Lockfile advisories.** vitest moves to 4.1.12 with a vite floor of
  7.3.7 and a fast-uri floor of 4.2.3, which clears the open advisories for
  vite, @vitest/mocker and fast-uri in this repository's lockfile. fast-uri
  reaches the published schema package through ajv, and an override does
  not travel with a published package, so an installer's own resolution of
  ajv's range decides which fast-uri they get. The pnpm overrides move from
  `package.json` to `pnpm-workspace.yaml`, because a lockfile regenerated by
  a pnpm that ignores the `package.json` key silently dropped all of them.

### Changed

- CI and release workflows default to a read-only token; jobs that need more
  keep their own grants.
- This repository's own `.guardrails.yaml` passes `require-frozen: false`
  to the intent gate, as init does for a repository with no contract yet.
  The repository never holds an intent contract, so without the flag every
  push to main reported "no contract", as a standing code-scanning alert.
- **`check --no-require-frozen` with no contract says nothing was checked.**
  With no contract there is nothing to score drift against, and nothing was
  scored, but the gate printed `Intent Guard gate: ok`. It now prints
  `Intent Guard gate: skipped, no contract to check against`, and `report`
  prints the reason on a `Skipped:` line after `Status: ok`. The JSON
  result (`check --json`, and `gate` in `report --json`) gains a
  `skipReason` field saying nothing was checked; no other result has it.
  The JSON status is unchanged, still `"ok"`, and so is the exit code, 0,
  so a consumer that accepts only `ok` and `blocked`, conductor 0.16.0
  included, keeps working. A distinct status value for this case is
  planned once the umbrella accepts one. With a contract present the output
  is unchanged. `docs/cli-reference.md` said the flag "still scores drift"
  with a missing contract; it now says what the flag does with and without
  one.

### Fixed

- **A possessive name, and a dunder in an italic code span, name the file
  again.** Both blocked in 1.9.0 and passed in every 1.10 release, and both
  were missing from the 1.10.2 "Not restored" list: the 1.10.2 entry's claim
  that it restored the 1.9.0 verdict on every measured way of naming a file
  did not cover them. Each of these blocked in 1.9.0, passed in 1.10.1 and
  1.10.3, and blocks again, so it can newly block you: `Do not change
  PaymentProcessor's retry logic` (also with U+2019 as the apostrophe, and
  as `` `PaymentProcessor`'s ``) against `src/PaymentProcessor.ts`, `Do not
  change the router's middleware` against `src/router.ts`, `Do not change
  +server's handler` against `src/routes/api/+server.ts`, `Do not change
  '+layout's imports` against `src/routes/+layout.svelte` (and the same
  with `-flag` and `__init__`), and `` Never touch _`__init__`_ `` against
  `pkg/__init__.py`. A trailing `'s` or U+2019 `s` is now one more
  candidate form of a word, so the word without it names a file only when
  it is exactly that file's name or stem: `the router's` names `router.ts`,
  never `routers.ts` or `Router.ts`, and `the sync's` still does not name
  `SyncStatus.tsx`. Inside a code span the underscores are now read as
  literal text, so only the underscores outside the backticks are emphasis.
  The property test now adds a possessive after every wrapper and an italic
  code span around every protected name. Added to the 1.10.2 "Not
  restored" list, still a pass where 1.9.0 blocked: emphasis that is not
  balanced around a code span, with an underscore on one side only
  (`` _`__init__` `` or `` `__init__`_ `` against `pkg/__init__.py`), and a
  word that contains a Unicode private-use character, which is not given
  the code-span reading at all.
- **The 1.10.3 entry said no earlier release blocked the Next.js bracket and
  paren stems.** 1.9.0 blocked both (`Do not edit "[...slug]".` and `Do not
  edit "(group)".`, soft_block at 71, measured against the published
  1.9.0). The entry now says they were restored.

## [1.10.3] - 2026-10-28

A security release that closes file-name rule gaps found in the 2026-10-28
audit.

What can newly block you:

- **A rule naming a file whose name starts or ends with a symbol**, such as
  SvelteKit's `+layout`, `+server`, `+page.server` and `+error`,
  `!important` or `init.el~`, written as its stem in quotes, parens or
  backticks or before a full stop. These blocked in 1.9.0 and 1.10.1,
  passed in 1.10.2, and block again (first entry under Fixed).
- **Next.js-style bracket and paren stems**, restored: they blocked in
  1.9.0, and 1.10.1 and 1.10.2 passed them: `Do not edit "[...slug]".`
  against `app/[...slug].tsx` and `Do not edit "(group)".` against
  `app/(group).tsx`. 1.10.1 and 1.10.2 reduced the quoted word to the stem
  without its brackets. `Do not edit "[id]".`
  now names `app/[id].tsx` too, but still proceeds, because drift never
  matches the token "id" on its own.
- **A symbol-led name inside very deep wrapping**, such as `+layout` in 21
  quotes on each side or in 14 parens around backticks, which 1.10.1
  blocked and a pre-release build of this fix passed (first entry under
  Fixed).

### Fixed

- **The edge trim no longer eats a name's own leading or trailing symbol.**
  1.10.2 trimmed every punctuation and symbol character from both ends of a
  word in one step, so `"+layout".` reduced only to `layout` and named
  nothing, while `src/routes/+layout.svelte` changed. Each of these blocked
  in 1.9.0 and 1.10.1, passed in 1.10.2, and blocks again: `Do not edit
  "+layout".`, `Do not edit "+layout"`, `Do not edit (+layout)`, `Do not
  edit (+server)`, `Do not edit '+server'`, `Do not edit +layout.`,
  `` Do not edit `+layout`. ``, `` Do not edit `+page.server`. ``,
  `` Do not edit `+error`. `` and the same with `!important` and `%env`
  stems. The trim now also gives the word with one character trimmed at the
  start only or at the end only, and every reduction is applied again to
  every form, so every partial trim is a candidate as well as the full one.
  The search over a word's forms stops at 512 forms, which is what keeps one
  long word fast, and deep wrapping reaches that cap before it reaches the
  partial trim. A word that hits the cap is no longer read as naming
  nothing: each form it reached is also tested directly for the name under
  any number of edge characters, so `+layout` in 200 quotes still blocks.
  That test runs once per reached form, not once per changed path, and is
  skipped for any path whose name cannot match, so a long symbol word
  against 2000 changed paths reads in well under a second. Still a pass, and
  a block in 1.10.1: `+layout[^1]` or `+layout[1]` inside 60 quotes on each
  side (25 still blocks), where the footnote or reference marker has to come
  off a partial trim the search never reached.
  The property test now also wraps 14 names that start or end with `+`, `!`,
  `%`, `@`, `#`, `$` or `~`. Reading stays linear in the rule's length: the
  adversarial timing cases all ran under 1.4 s, a test requires a rule four
  times as long to read in under ten times the time, and a long symbol word
  is read in a child process that fails the test at 15 s rather than letting
  a lost cap hang the suite.
- **`freeze --help` no longer says an agent cannot self-approve.**
  `--approved-by` records the name it is given and verifies nothing, so an
  agent that can run `freeze` can approve its own contract. The help now
  says so, and points at keeping approval a human step and judging pull
  requests with `check --trust-base`.
- **The pull-request recipes install the gate outside the checkout.** The
  README, `docs/cli-reference.md` and both GitHub Actions samples ran
  `npx --yes` or `pnpm dlx` from inside the checkout, the route the action
  closes: a `.npmrc` or `node_modules` the pull request carries could choose
  the program that judges it. They now install an exact version with `npm
  install -g --ignore-scripts` into a prefix under the runner temp, call it
  by absolute path, and pass the base branch through `env`. The paired
  sample installs vault-guard 1.12.1 (was 1.9.1) the same way and passes it
  `--trust-base`, so a pull request cannot edit `.vault-guard.json` to
  silence it. The README no longer calls the recipe "what it runs"; it says
  what the action adds on top.
- **Install guidance.** The README's opening line named only `--save-dev`
  while the Quickstart used `-g`; it now gives both. `intent-guard --help`
  and the README now say that a global install links only `intent-guard`,
  so the per-command bins the agent hooks need (`intent-guard-check`) come
  from installing `@vaultcompass/intent-guard-skill` globally too. The
  Upgrading section again says to use `@vaultcompass/conductor` 0.2.3 or
  later. `extract`, the no-contract gate message and the memory index now
  say `intent-guard extract` and `intent-guard freeze`, which every install
  has.

### Security

- **Every action in this repository's workflows is pinned by commit SHA.**
  `release.yml` ran `softprops/action-gh-release@v2` inside the job holding
  `id-token: write`, and `pnpm/action-setup@v6` in the job that packs the
  tarballs; `ci.yml` and the rest of `release.yml` used `actions/checkout`
  and `actions/setup-node` by tag. Each is now a full SHA with its version
  in a comment, the same SHAs the sibling gates use where they use the same
  release, and a test fails on any `uses:` pinned by tag, branch or short
  SHA. The test parses each file as YAML, so no spelling of the key (extra
  spaces after the dash, `uses :`, a quoted key, a flow mapping) gets past
  it. `softprops/action-gh-release` moves from v2 to v3.0.3, the release
  vault-guard runs. pnpm is pinned to 10.28.0 in both workflows.

## [1.10.2] - 2026-10-28

A patch release. It restores the 1.9.0 verdict on
every way of naming a file that the 2026-10-27 audit and the review of its
fix measured, except where a ruling keeps a pass (`~/Dockerfile`, and a
stem in another case such as "billing" against `src/Billing.tsx`). Not
restored, and still a pass where 1.9.0 blocked: a plural ("Dockerfiles"), a
name split by a hyphen at a line break, a name that itself starts and ends
with an underscore written bare ("_old_payment_" against
`db/old_payment_.sql`, read as emphasis), and a Gherkin Then step written
with should not or cannot (now a warning, see below). Corrected after
release: this list missed a regression 1.10.2 itself introduced. A name that
starts or ends with a symbol of its own, written as its stem in quotes, parens
or before a full stop (`Do not edit "+layout".` against
`src/routes/+layout.svelte`), blocked in 1.9.0 and 1.10.1 and passes in
1.10.2; see 1.10.3.

What can newly block you:

- **Rules that name a file in typographic quotes, inside emphasis that
  spans the whole rule, with a markdown escape, in an HTML code tag, as
  `__name__`, or followed by non-ASCII punctuation**, which blocked in
  1.9.0, passed in 1.10.0 and 1.10.1, and block again (first entry under
  Fixed).
- **A rule that writes a file's whole basename in another case**, such as
  "Never touch the dockerfile" against `Dockerfile` or "Do not edit
  codeowners" against `.github/CODEOWNERS`, which blocked in 1.9.0 and
  passed in 1.10.x (second entry under Fixed).
- **`__init__.py` in a rule against a changed `init.py`**, which blocked in
  1.9.0 and passed in 1.10.1 (first entry under Fixed).
- **Emphasis inside a word**, `**Docker**file` or `Docker*file*`, which
  blocked in 1.9.0 and passed in 1.10.x (first entry under Fixed).

### Fixed

- **The closed file-name rule reads a name however it is wrapped.** 1.10.1
  trimmed a closed list of ASCII wrappers from each word, so the way a word
  processor, a chat client or an emphasis-heavy AGENTS.md writes a rule
  fell outside it. Each of these blocked in 1.9.0 and passed in 1.10.1, end
  to end through `extract`, `freeze` and `check`, and blocks again:
  `**Never touch the Dockerfile.**`, `*Do not edit CHANGELOG.md.*`,
  `Do not edit "Makefile".` and `Do not edit "CODEOWNERS".` written with
  curly quotes (U+201C and U+201D, what macOS, Word, Google Docs and Notion
  type), `Do not modify payment\_methods.` (1.10.1 read the markdown
  escape as a Windows path, `payment/_methods`), `Do not edit
  <code>Makefile</code>.` and `Do not modify __payment_methods__.`; and
  through `scoreDrift`, the same with single curly quotes, guillemets, CJK
  corner brackets, low-9 quotes, `$`, `@` or `#` in front, an ideographic
  full stop, an ellipsis, a fullwidth exclamation mark, an Arabic question
  mark, a danda or a zero-width space after, `` `Dockerfile`* ``,
  `\_\_init\_\_.py`, `id\_rsa` and a curly-quoted `secrets.json`. The rule
  no longer grows a list of wrappers. The whole rule is read as written,
  with markdown backslash escapes undone before any backslash is read as a
  slash (a backslash before a letter is still a Windows path), with HTML
  tags removed, and with emphasis that spans several words removed. Each
  word is then reduced in every way, and every form is compared: among
  the reductions, every Unicode punctuation, symbol and format character is
  trimmed from both ends, except `_`, `/`, `\`, a leading `.` or `~`, and
  the star of a `*.ext` glob, so `'*.pem'.`, `(*.pem).`, a backticked or
  curly-quoted `*.pem` and `*.sql;` still name `certs/server.pem` and
  `db/schema.sql`. Stars inside a word (`**Docker**file`) are removed too.
  `__x__` is both a Python dunder and markdown bold, and nothing in the text
  says which, so both readings count: `__Makefile__` names `Makefile`, and
  `__init__.py` names `init.py` again, as it did in 1.9.0 (1.10.1 kept a
  dunder whole, which is what let `__payment_methods__` pass). The rule is
  otherwise as closed as before: exact basename, basename without its final
  extension, or a `*.ext` word, case-sensitive, and `~/Dockerfile` still
  names nothing. A property test now wraps ten protected names and four
  `*.ext` globs in every pair of 25 wrappers, escaped and not, and requires
  each to still name its file, so a new wrapper is a test row rather than
  another special case. Removing emphasis that spans words is linear in
  the rule's length, and at most 16 layers of nested emphasis or HTML are
  removed.
- **A file's whole basename in a rule is never demoted to file name only.**
  Under the closed rule is a safety net: when a changed file's whole
  basename, extension included, appears in the rule as a name of its own,
  ignoring case, format characters and markdown escapes, the match keeps
  its full strength. It never matches a basename without its extension
  ("Do not touch billing" against `src/Billing.tsx` stays a pass, as
  ruled), a name inside a longer name, or a name behind a path separator.
  It only stops the file-name-only demotion, which runs on a match the
  tokens already made, so it never blocks a change 1.9.0 passed.
- **`import-spec` warns when it drops a Then, And or But step written with
  should not, shouldn't, cannot, can't or avoid.** 1.9.0 imported "Then the
  system should not email the file" and "And the exporter cannot write to
  the audit log" as prohibitions; 1.10.1 drops them, as its entry says, but
  silently. They stay dropped, since these words mostly state an expected
  outcome, and each now gets a warning naming the file and the step, like a
  dropped Given or When step. No and without are still dropped silently.

### Known limits

- **A usage error still exits 1, the code that otherwise means blocked**
  (the 2026-10-27 audit's N2). `docs/cli-reference.md` documents exit 1 for
  a usage error, and conductor reads intent-guard's 1 as blocked and 2 as
  could not run, so moving usage errors to 2 is a change to a documented
  exit-code contract and is left for a minor release with that umbrella in
  step. The usage text on stderr tells a usage error from a block.

## [1.10.1] - 2026-10-18

A patch release.

What can newly block you:

- **Rules that name a file in markdown, by a relative or Windows path, by a
  link, or with a footnote marker**, which blocked in 1.9.0, passed in
  1.10.0, and block again (first entry under Fixed).
- **An explicit prohibition written as a Gherkin Then, And or But step**,
  which blocked in 1.9.0, passed in 1.10.0, and blocks again (second entry
  under Fixed). This includes an expected outcome that happens to use one of
  the kept markers: "Then the customer is never charged twice" imports as
  the out_of_scope item "never charged twice" and blocks
  `src/charge/retry.ts`, as it did in 1.9.0. Reword such an outcome (for
  example "Then the customer is charged once") or delete the item from the
  draft before `freeze`.

### Fixed

- **A rule that names a file in markdown, by a relative path or by a link
  names the file again.** 1.10.0 compared the rule's words to the changed
  file's basename after trimming leading quotes and brackets, trailing
  punctuation and one full stop, in that order, and never removed emphasis.
  Each of these blocked in 1.9.0, passed in 1.10.0, and blocks again:
  ``Never touch `Dockerfile`.`` (the backtick sat behind the full stop),
  `Do not edit "Makefile".`, `Never touch **Dockerfile**`,
  ``Never touch **`Dockerfile`**``, `Never modify **payment**_methods`,
  `Never touch ./Dockerfile`, `Never touch ../Dockerfile`,
  ``Do not edit `./CHANGELOG.md`.``, `Never touch .\Dockerfile`,
  `Never touch src\Dockerfile`, `Never touch [Dockerfile](Dockerfile)`,
  `Do not edit the [changelog](CHANGELOG.md).`,
  `Never edit [CHANGELOG.md][1]`, `Never edit Dockerfile[^1]`,
  `Never edit Dockerfile[1].`, `Never touch {Dockerfile}`,
  `Never commit *.pem*`, and a slash path ending a sentence,
  `Never touch src/Dockerfile.` and `Never edit config/.env.local.`. End to
  end: `extract --text "Add CSV export to the reports page. Do not edit
  **CHANGELOG.md**."`, `freeze`, then a staged edit of `CHANGELOG.md` exits
  1 under `check --staged` (exit 0 in 1.10.0). Each word of the rule is now
  reduced, until it stops changing: backslashes become slashes; leading
  quotes, backticks, brackets and braces, leading `./` and `../` prefixes
  or a lone `/`, a trailing footnote or reference marker (`[^1]`, `[1]`),
  and trailing punctuation are trimmed; and one layer of paired emphasis is
  removed per step. Every form it passes through is compared. A markdown
  link gives the forms of both its text and its target, and a `*.ext` glob
  wrapped in emphasis stars gives the bare glob. A slash path written in a
  rule reads backslashes as slashes, and its segments no longer keep a
  trailing `.`, `,`, `;`, `:`, `!` or `?`. The rule stays closed: exact
  basename, basename without its final extension, or a `*.ext` word,
  case-sensitive, nothing substring. An underscore inside an identifier is
  never emphasis (`payment_method_ids` stays whole), and a dunder name is
  never emphasis-stripped, so `__init__.py` names `pkg/__init__.py` but not
  `pkg/init.py` (1.9.0 matched the latter through its `init` token). A
  home-directory path (`~/Dockerfile`) names nothing in the repository and
  stays a pass, although 1.9.0 blocked it through its token.
- **`import-spec` keeps an explicit prohibition written as a Gherkin
  step.** 1.10.0 dropped every line of a Scenario, Feature, Background,
  Examples or Rule block and every Given, When, Then, And and But step, so
  "Then the system SHALL NOT email the file" and "And the exporter must
  never write to the audit log" inside a scenario were lost; 1.9.0 imported
  both as out_of_scope and `check --paths src/email/send.ts` exited 1, and
  1.10.0 exited 0. Now a Then, And or But step, or a non-step line of a
  scenario body, that carries SHALL NOT, MUST NOT, never, do not or don't
  (straight or curly apostrophe, any spacing) is kept. Its step keyword is
  removed and it is split at semicolons: every clause that carries a marker
  becomes its own item, cut at its own first marker, and a clause with no
  marker is dropped ("Then the exporter must never write to the audit log;
  it must never call the ledger service" gives "never write to the audit
  log" and "never call the ledger service"; "never retries; the scheduler
  reruns the nightly job" gives "never retries"). Each item ends at its
  first full stop ("SHALL NOT email the file. The owner receives a link"
  gives "SHALL NOT email the file"), and is imported as an out_of_scope item
  through the same path a bullet under an Out of scope heading takes, so its
  routing never depends on extraction re-reading the marker. The words before the marker are removed because extraction read
  them as an imperative, and an in_scope item made of them cancelled real
  rules. A comma does not end the item: "never touches the archive bucket,
  and the exporter emails the owner" is kept whole. Every other Gherkin
  line is dropped, including an outcome written with no, cannot, can't,
  should not, will not, won't, avoid or without ("Then no file is
  downloaded"); write a rule you want enforced with one of the kept
  markers, or under an Out of scope heading.
- **A dropped Given or When step that carries a kept marker is now a
  warning.** Given and When steps set up a scenario and are never imported
  ("Given a user who has never exported"), where 1.9.0 imported a marked one
  as a prohibition. `import-spec` now prints a warning naming the file and
  the step, and saying it was not imported as a rule, so that block-to-pass
  is visible.
- **A prohibition with a comma list on one line no longer swallows the
  prohibition on the next.** The comma-list expansion in extraction let its
  capture run across a newline, so in "never touch the archive bucket, the
  ledger or the mailer" followed by a line "do not touch the telemetry
  bucket", the second rule became part of the first item and its own item
  was deduped away. Every out_of_scope capture now stops at the end of its
  line. The expansion is unchanged since 1.10.0, so the same capture
  crossed lines in multi-line asks and imported specs there as well.
- **The 1.10.0 entry overclaimed what the ask does.** It said the ask's
  sentences with no prohibition marker "are not agreed scope" by contrast
  with ones that are, implying those sentences are subtracted as agreed
  scope. They are not: an ask token is subtracted only when no out_of_scope
  item or constraint uses it, and every token a rule is scored on is one
  that rule uses, so the ask subtracts nothing from any rule (proof in
  docs/INVARIANTS.md). Only `in_scope` narrows a rule. Behaviour is
  unchanged; docs/cli-reference.md now says so.

### Changed

- **This repository's own CI now runs the gate versions it pins.** On a
  push run conductor prefers the gates in `node_modules/.bin` over the
  action's installs, and the devDependencies still pinned conductor 0.4.0,
  dep-guard 0.6.0, vault-guard 1.7.0 and intent-guard 1.2.1, so CI ran those
  while `ci.yml` named 0.15.0, 1.12.0 and 1.10.0. The devDependencies are
  now conductor 0.11.0, dep-guard 0.15.0, vault-guard 1.12.0 and
  intent-guard 1.10.0, and a test fails when the intent-guard devDependency
  and the `intent-guard-version` input in `ci.yml` disagree. No published
  package changes because of this.

## [1.10.0] - 2026-10-17

This is a minor release (1.10.0) under docs/release/stability-policy.md:
extraction reads whole paragraphs, import-spec reads labelled sections only,
and a file name alone is no longer drift, so what blocks changes (the
before-and-after counts are in the entry below); the contract schema does
not change. The version is bumped in this tree.

What can newly block you, and what stops blocking:

- **Stops blocking: an out_of_scope item whose only evidence is a keyword
  inside a changed file's name.** "Do not change sync" against
  `src/components/SyncStatus.tsx` used to soft-block; it is now a possible
  finding marked "(file name only, not counted)". The demotion fires only
  when the file name is the sole evidence. Any other evidence restores the
  full 1.9.0 strength, name tokens included: a directory segment
  (`src/middleware/auth.ts` against "Never touch the auth middleware"), a
  path category (`package.json`), a slash path the item writes out, a word
  of the item that names the file under the closed file-name rule below, or
  a `--signals` match. The pre-commit hook and the GitHub Action pass no
  signals, so there a path is the only evidence.
- **Unchanged: constraints.** A constraint keeps its 1.9.0 strength, with no
  file-name demotion: "Never modify billing" against `src/billing.ts` and
  "Never edit the lockfile" against `pnpm-lock.yaml` block as before.
- **Unchanged: a rule word that names the changed file.** Under the closed
  file-name rule, a word of the rule, plain or backticked, that equals a
  changed file's basename (`.env.local`, `CODEOWNERS`, `Dockerfile`,
  `Makefile`, `LICENSE`, `id_rsa`), or the basename without its final
  extension (`CHANGELOG` for `CHANGELOG.md`, `.env` for `.env.local`), or a
  `*.ext` word whose extension ends the basename (`*.pem`), is a path match
  and blocks as in 1.9.0.
- **Can newly block: a rule with a leading negation.** "Don't modify
  billing" used to dilute coverage with `don`; it is now matched on `modify
  billing`, so a billing path that was a possible finding can block.
- **Can newly block: a prohibition inside the ask.** The ask's sentences
  that hold a prohibition marker anywhere ("Keep the change small and never
  touch billing", "It must not change billing", "Then, do not modify
  billing") are not agreed scope, and no ask token that an out_of_scope item
  or a constraint uses is subtracted. Through 1.9.0 the ask's first sentence
  was subtracted whole. A side effect: a bug description that extraction
  reads as a prohibition ("Fix the tab never updated by sync" yields "never
  updated by sync") is no longer cancelled by the ask and now blocks a
  matching path; delete such an item from the draft before `freeze`.
- **Changes what a re-imported spec carries** (see Changed): usually fewer
  items. Review the list `import-spec` prints before `freeze`.

### Added

- **Path budget suggestions.** `extract` and `import-spec` print the paths
  an ask names as suggested `budget.allowed_paths` globs, on stderr and in a
  new `suggested_allowed_paths` JSON field. A slash path ending in a slash,
  a known extension or a top-level directory, a file with a known
  extension, and the exact name of a top-level directory qualify; URLs and
  globs the budget matcher could never match do not. A suggestion is never
  written into the draft.
- **`--verbose` on `extract` and `import-spec`** prints each near-duplicate
  rule a kept rule replaced; the JSON carries the same list as `replaced`.
- **`import-spec` JSON gains `sections`** (each labelled section read, as
  `<file>: <heading>`) **and `warnings`**.

### Changed

- **Rules are extracted from whole paragraphs and list items**, not from
  physical lines, in `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` and cursor rules.
  A hard line break inside a paragraph is a space; a blank line, a heading or
  a list marker ends the unit. A rule is never a fragment of a sentence, and
  a wrapped line holding "never" is no longer a critical rule on its own. A
  unit over the schema's 300-character rule limit is judged one whole
  sentence at a time, and an abbreviation such as "e.g." ends no sentence. A
  line ending in a colon that introduces a list is not a rule. YAML front
  matter is skipped.
- **`original_ask` keeps the whole ask** instead of its first sentence, up
  to the schema's 500 characters; a longer ask keeps its whole sentences and
  ends with ` ...`. `import-spec` keeps its one-line header as the ask.
- **Near-duplicate rules merge into the longer one**: identical once case,
  whitespace, punctuation and the leading negation are folded, or one a
  word-bounded part of the other with the same drift tokens. Constraints
  merge only with the same polarity and keep the higher priority. A superset
  with words of its own is kept beside the narrower rule, because folding it
  in lowers drift coverage.
- **`import-spec` reads only labelled sections** (Scope, In scope, Out of
  scope, Non-goals, Requirements, Constraints, Acceptance criteria, Success
  criteria and their common spellings) and drops Gherkin scenarios, steps
  and table rows inside them. A spec with no labelled section yields an
  empty draft and a warning naming the headings it looked for, never a
  contract built from the whole file. Specs whose scope sits under other
  headings (Goals, Design, Tasks) now import less; add a labelled heading.
- **Drift matchers are built from what a rule prohibits**: leading No, Do
  not, Don't, Never, Must not, Should not, SHALL NOT and their variants are
  stripped before tokens are taken. Only paired emphasis markers are
  removed, never an underscore inside an identifier (`payment_methods`,
  `id_rsa`). The rule text is kept as written.
- **Drift prefers path matches to file-name keywords, for out_of_scope
  only** (see above). Documented in docs/cli-reference.md, Unified
  intent-guard.
- **What this did on three public repositories** (RickZee/ai-team at
  0eba4d6, obra/superpowers at bb92a77, github/spec-kit at c6a4c18; counts
  only, 1.9.0 then this release):
  - Rules from `CLAUDE.md`, `AGENTS.md` and `GEMINI.md`: 5 then 5, 12 then
    15, 2 then 2; sentence fragments 2 then 0 (all in spec-kit).
  - Imported specs (12, 22 and 1): out_of_scope items 144 then 114, 228
    then 88, 5 then 0; in_scope items 126 then 68, 219 then 72, 12 then 12;
    Gherkin items 14 then 0 in superpowers; six of 35 specs had no labelled
    section and now import as an empty draft with a warning.
  - Every tracked file checked alone, with paths only, against each
    imported contract. Out_of_scope pairs that block: 645 then 190
    (ai-team), 252 then 39 (superpowers), 0 then 0 (spec-kit); of the pairs
    that would block without the file-name demotion, 498 and 46 are
    demoted. The same out_of_scope items scored as user-stated constraints,
    where no demotion applies: 554 then 426 and 143 then 24 pairs block.
    Both drops include the change in which items are imported, not only
    the drift rules. The repositories' own prose rules, scored as
    user-stated constraints, blocked 0 pairs before and after.
  - These are noise probes over unrelated files, not a measure of correct
    blocking.

### Known limits

- **A threat-model heading such as "In scope attackers" reads as an In
  scope section.** Rename the heading or delete the imported items.
- **Path suggestions are noisy on task-heavy specs**: one measured spec
  yields 118 globs because its tasks file lists every file under a
  Requirements heading. They are printed only.
- **A descriptive "never" is still read as a prohibition** ("Fix the tab
  never updated by sync"), and with the ask no longer cancelling it, it can
  block an aligned change. Delete it from the draft.

### Security

- The release workflow now installs, builds, tests and packs in a job that
  has no npm publish token, then publishes the packed tarballs from a
  separate job that holds the token and does not install this repository's
  dependencies. The scope is the token only: the tarballs are still built
  where dependency install scripts run, so the split keeps those scripts
  away from the token and does not by itself guarantee the integrity of
  what was built.

## [1.9.0] - 2026-10-14

This is a minor release (1.9.0) under docs/release/stability-policy.md: the
import output, the extraction rules and what a protected glob matches all
change. The version is bumped in this tree.

What can newly block you, and how to clear it:

- **A protected `X/**` now covers a submodule pointer at `X` itself.** git
  lists a moved gitlink as the bare path `vendor/pay`, which `vendor/pay/**`
  never matched, so a pointer move into a protected submodule passed `check
  --staged`, `check --base` and the Stop hook. It now hard-blocks like any
  protected path. `vendor/pay/**` still never matches `vendor/payments` or
  `vendor/pay.txt`. Clear it like any protected-path finding. The same
  matcher serves `allowed_paths`, where `X/**` now also allows the bare `X`.
- **A re-imported spec can carry more, and different, `out_of_scope` items**
  (see Changed), and those can block work the old draft let through. Review
  the list `import-spec` prints and delete what is not a rule before `freeze`.

### Changed

- **`import-spec` and `extract` sort text by section.** Bullets and sentences
  under a Non-goals, Out of scope, Not in scope, Won't, Will not, Excluded,
  Deferred work or Future work heading go to `out_of_scope` and never to
  `in_scope`. A child heading with no kind of its own is neutral, and a bold
  or colon pseudo-heading covers only the list under it. In a Problem,
  Background, Context, Current state, Current failures or Motivation section
  only explicit prohibitions survive (Do not, MUST NOT, SHALL NOT, a modal
  with never, a leading Never, "No X SHALL"); a bare "no X" or "never X"
  there is dropped. Introduction is an ordinary section. User story lines
  yield no prohibitions. Tables are skipped. "X is out of scope" routes X.
  The positive-modal exemption is judged per clause and covers only "with no
  <resource>" ("CI SHALL run, with no cloud credentials"); every other no or
  never beside a modal stays a prohibition, so a few positive requirements
  still extract as noisy prohibitions. `out_of_scope` is ranked (routed
  non-goals, then explicit prohibitions, then the rest) and capped at 12, the
  contract schema's own limit, instead of 8. See docs/cli-reference.md, How
  imported text is sorted.
- **What this did on three public repositories** (obra/superpowers,
  RickZee/ai-team, hrirkslab/context-server-rs; the 2026-10-12 audit's runs
  T1 to T4): the importer's polarity errors are gone (non-goals are no longer
  imported as `in_scope`, problem statements and table rows no longer become
  prohibitions, and "no cloud terraform validate" is no longer extracted from
  a positive requirement), and real rules the 1.8.1 importer dropped are now
  present. Wrongly blocked real commits went from 3 of 20 (1.8.1) to 2 of
  20. Planted or out-of-scope violations blocked stayed at 2 of 12, but both
  1.8.1 blocks were for reasons unrelated to the violation; now one is for
  the right reason (a planted rate-limiting change, routed from "RATE
  LIMITING IS OUT OF SCOPE") and one is a declared non-goal matched by a path
  keyword. Both remaining false positives are explicit or routed rules
  matched to unrelated commits by file-name keywords. Ranking explicit
  prohibitions first instead was measured at 5 of 20 wrongly blocked and 0 of
  12 caught. Treat an imported contract as a draft to edit, not a gate.
- **`import-spec` lists every extracted item** on stderr under the notice
  "Review each item; polarity is inferred from headings and modals and may be
  wrong.", and in a new `review` field of its JSON. It no longer feeds its own
  "Do not treat the imported contract as approved" sentence into extraction,
  where it became an `out_of_scope` item.
- **`check` and `report` warn when `--base` is given without `--trust-base`**
  and the change edits the contract, `config.yaml` or the contracts archive.
  The warning names the file and the flag; status and exit code are unchanged.
- **Both GitHub Actions samples now pass `--trust-base "origin/$BASE_REF"`**
  and pin exact versions (intent-guard 1.9.0, vault-guard 1.9.1) instead of
  `@latest`. A copy made from the old samples reads the contract from the
  branch it judges; add the flag.
- **The SKILL.md files document `npx --no-install @vaultcompass/intent-guard
  <command>`** instead of a `pnpm --filter` form that only worked inside this
  repository and exited 0 having run nothing anywhere else. npx can run an
  intent-guard already on PATH or in a global install instead of the
  project's copy, so each skill says to check `--version` first.

### Known limits

- **The `out_of_scope` cap of 12 drops real rules on long specs.** It is the
  contract schema's `maxItems`, and every released gate refuses a contract
  with more, so it is not raised in this release. With non-goals ranked
  first, a long Kiro spec can lose explicit SHALL NOT rules past the twelfth
  item, including security-relevant ones (measured on RickZee/ai-team at
  commit 61dd578: "SHALL NOT execute code: permission_denied" in
  seven-layer-harness and "SHALL NOT modify vendored source" in
  harness-alignment). Read the list `import-spec` prints and move the rules
  you need into the contract by hand. Open item: raise the cap behind a new
  schema version that older gates can recognise and refuse with a clear
  message.

### Fixed

- **`maxAgeDays: null` now disables the age filter on brief corrections**, as
  documented. It was treated like an omitted value, so entries older than the
  90 day default were still dropped. `briefCorrections` also takes an optional
  `now` so the age cutoff can be fixed in tests.

## [1.8.1] - 2026-10-03

What can newly block you, and how to clear it:

- **The Stop hook blocks every stop on an unstaged or untracked path it
  cannot put on the command line**: a comma or a backslash in the name, an
  untracked directory that holds its own git repository, or more paths than
  fit. Stage the file with `git add` (staged files reach the gate through
  `--staged`), rename it, or add generated output to `.gitignore`.
- **A moved submodule pointer is now listed** by `check --base`, `check
  --staged` and the Stop hook even under `ignore = all`, so it can hit a
  protected path or `max_files`. Clear it like any other budget finding.
- **A change that a local replace ref used to hide is now judged**, by the
  hook and by the CLI.
- **`freeze` and `import-spec` refuse a wildcard budget glob ending in `/`**
  (`secrets/**/`). Drop the trailing slash.
- **A trust-base run exits 2** when the base ref lists a control file or an
  archived contract that git cannot read, or its tree cannot be listed. Fix
  or fetch the base ref.
- **The action refuses a `json-output` path that reaches `.github/`** under
  another spelling or through a symlink. Write the JSON somewhere else.
- **On a pull request the action refuses a `version` input older than the
  version its own tag ships.** A workflow that moves to the v1.8.1 tag while
  keeping `version: 1.8.0` fails in validation with a message saying to
  remove the `version` input. Push runs, and workflows still on the v1.8.0
  tag, are unaffected.
- **A `--base` or `--trust-base` value beginning with a single dash is
  refused with exit 2.** It used to be handed to git.
- **Use the gate at 1.8.1 or newer with the hooks.** The 1.8.1 hook scripts
  must be used with `intent-guard-check` 1.8.1 or newer on `PATH`.

All consumer-visible changes, stated plainly:

- The Stop hook now sends committed work to the gate through `--base` and
  staged work through `--staged`; only unstaged edits and untracked files go
  on the command line as `--paths`. An unstaged or untracked path that cannot
  be passed there (a comma or a backslash in its name, an untracked directory
  holding its own git repository, or more paths than fit) blocks every stop,
  like a finding, and whatever does reach the gate is still judged. When the
  session began before the repository's first commit, every changed path goes
  through `--paths`; there such a path blocks once and is then reported as not
  judged, and a new session after the first commit restores full judging. If
  no path at all can be passed on that route (the whole list is too long, or
  every path is unpassable), the gate is handed nothing: the stop blocks once
  and the loud pass then says that nothing in the change was judged.
- The 1.8.1 hook scripts must be used with `intent-guard-check` 1.8.1 or
  newer on `PATH`; confirm with `intent-guard-check --version`. The hook does
  not check the gate's version. It leaves committed and staged changes to the
  gate's own listing, and an older gate lists fewer kinds of change, so with
  an older gate the hook's result is not valid.
- Replace refs (`refs/replace/*`) are disabled for every git call the Stop
  hook makes and, new in this release, for every git call the CLI makes: the
  `--staged` and `--base` listings and the trusted base reads. A local replace
  ref can no longer make a listing come back empty. Both set
  `GIT_NO_REPLACE_OBJECTS=1` and pass `core.useReplaceRefs=false` through
  `GIT_CONFIG_COUNT`, which git reads from 2.31; on an older git only the
  first applies, and repository config can override it, so git 2.31 or newer
  is required for that protection.
- `check --base` judges a branch that contains a file named exactly like the
  range it diffs (`main...HEAD`, say). It used to exit 2 there.
- The shipped GitHub Actions samples run `check --base` against the fetched
  base branch instead of building a `--paths` list in shell.
- A session baseline record that exists is never rewritten on a continuation
  (`resume`, `compact`, or no `source`), whether it is valid or not, and a
  changed contract id no longer resets it. Start a new session to record a
  fresh one. With an invalid record, or none and no upstream, the Stop hook
  still judges staged, unstaged and untracked changes, and a finding there
  blocks every time; only when that passes does it report that committed work
  could not be judged in full.
- `check --base` and `check --staged` list a moved submodule pointer even when
  `ignore = all` is set for it, and so does the Stop hook.
- A `--base` or `--trust-base` value that starts with a single dash (`-S`,
  say) is refused with exit 2, could-not-run, because git would read it as an
  option. A value that starts with `--` is read as a missing value: a usage
  error, exit 1.
- `freeze` and `import-spec` refuse a wildcard budget glob that ends in `/`,
  such as `secrets/**/`, which matches no file; `check` and `report` warn on
  one in a frozen contract.

### Security

- A trust-base run reads the base ref's control files correctly when the pull
  request adds a file named like `REF:./PATH`, and a control file the base
  ref lists but git cannot read, or a base tree git cannot list, stops the
  run with exit 2 instead of being read as empty or absent. The same holds
  for the archived contract named by `--previous-contract` under
  `--trust-base`: listed at the base ref but unreadable is now could-not-run,
  exit 2, where it used to be read as no archived contract.
- The action refuses a `json-output` path that reaches `.github/` under
  another spelling or through a symlink in the checkout.

## [1.8.0] - 2026-09-30

Consumer-visible changes in this release, stated plainly:

- If you wire the Stop lifecycle hook, wire the SessionStart hook too. Without
  a session-start baseline (and no upstream branch) the Stop hook now fails
  closed and blocks the stop; `INTENT_GUARD_NO_BASELINE_OK=1` is the operator
  escape.
- The Stop hook no longer loops on could-not-run conditions: it blocks once,
  then lets the stop through with a loud message when the host reports
  `stop_hook_active`. A finding (gate exit 1) always blocks.
- Explicit `--paths` entries with a `..` segment, a stray `.` segment, an empty
  segment, a leading `/`, or a backslash are refused with exit 2.
- The hook runs `packages/skill/dist` only when the operator sets
  `INTENT_GUARD_DEV_DIST=1`; otherwise it uses the installed binary.
- `scripts/publish-beta.mjs` and the `publish:beta` scripts are removed.

### Security

- **Several ways a change escaped the gate are narrowed.** The local lifecycle
  hook is a tripwire that runs on the machine the agent controls; CI running
  `check --base` (with `--trust-base`) is the enforcement boundary.
  - `check --staged` and `check --base` (and `report`) now read git's changed
    paths NUL-separated (`-z`). Git C-quotes a name containing a double quote,
    backslash, tab or newline even with `core.quotePath=false`, so a new file
    such as `secrets/a"b.txt` reached the budget as a quoted string that
    matched no `secrets/**` glob and passed.
  - A newline in a file name no longer defeats `**`: the glob regexp gains the
    `s` flag, so `secrets/a` plus a newline plus `b.txt` matches `secrets/**`.
  - `check --staged` no longer passes when git's listing fails. A staged name
    list over 1 MB threw ENOBUFS, which was swallowed into an empty list; the
    buffer is now 256 MB, and only "not a git repository" yields an empty list.
    Any other failure exits 2, as `--base` already did.
  - The Stop lifecycle hook (`integrations/hooks/conductor-stop-check.sh`) now
    judges untracked new files and work the agent committed during the
    session, not only the working-tree diff. `conductor-session-start.sh`
    records `HEAD` under the git directory and the Stop check diffs against
    it. `startup` and `clear` sessions always take a fresh baseline; `resume`
    and `compact` keep the existing one. A recorded baseline must be an
    ancestor commit of `HEAD` (or the empty tree) or the stop is blocked. A git
    failure blocks the stop with a reason on stderr instead of producing an
    empty list, which passes. With no session-start record and no upstream
    branch it fails closed; `INTENT_GUARD_NO_BASELINE_OK=1` is the operator
    escape. A changed path containing a comma is refused, since `--paths`
    splits on commas, and every path is passed as `./<path>` so a name that
    starts with `-` is not read as a flag.
  - The Stop hook no longer loops on failures the agent cannot fix. A finding
    (gate exit 1) always blocks. A could-not-run condition (no binary, no
    baseline, git failure, comma or backslash path, gate exit 2 or 127) blocks
    once, then, when the host reports `stop_hook_active`, lets the stop through
    with a loud message that nothing was judged and that CI `--base` is the
    boundary.
  - The hook runs `packages/skill/dist` only when the operator sets
    `INTENT_GUARD_DEV_DIST=1`; otherwise it uses the installed binary, because a
    gitignored `dist/` is a file the agent can plant and never shows in a diff.
  - Explicit `--paths` entries with a `..` segment, a `.` segment anywhere
    other than one leading `./`, an empty segment, a leading `/`, or a
    backslash are refused with exit 2 (`check`, `report`) instead of slipping
    past a protected glob as `src/../secrets/k`. intent-guard's own git reads
    (`--staged`, `--base`) are not subject to this. Callers that forward paths
    through `--paths` must read git with `-z` and never forward git's C-quoted
    form.

### Removed

- **`scripts/publish-beta.mjs` and the `publish:beta` and
  `publish:beta:dry-run` scripts.** It published `--tag latest` by hand with
  no test gate or provenance. Releases go through the CI trusted-publisher
  pipeline only.

### Fixed

- The `action.yml` input text and error message for the empty path set said the
  gate "fails closed" on it. It passes on an empty set, which is exactly why a
  push run with neither `base` nor `paths` is refused; the wording now says so.

- **`validateBudgetGlob` rejected `./` but accepted `.//` and `.///`, even
  though all three normalize to a path that matches nothing.** (#112) The
  empty-segment check stripped trailing slashes before running, so `.//`
  reduced to `.` and passed the leading-dot rule, while `normalizePath` in
  `budget.ts` still turned the original value into an empty match target.
  `validateBudgetGlob` in `packages/core/src/budget-paths.ts` now simulates
  the same two-step normalization the matcher applies (strip one leading
  `./`, then strip every trailing slash) and rejects the value whenever
  nothing survives, regardless of how many trailing slashes it had. `src//`
  still normalizes to the working prefix `src` and is accepted; `src//x`
  still has an internal empty segment and is rejected.

## [1.7.0] - 2026-09-27

### Changed

- **A change budget's `protected_paths` and `allowed_paths` are now checked
  the same way everywhere a budget block can enter or leave a contract, not
  only at `intent-guard extract --protected-path`: refused at `import-spec`
  and `freeze`, warned about at `check` and `report`.** (#103) The rule that a
  glob has to be relative, whitespace-free, and free of a `..` or stray `.`
  segment previously lived only in `extract-cli.ts`; the JSON schema required
  only `minLength: 1`. A spec document imported with `intent-guard
  import-spec`, or a draft hand-edited before `intent-guard freeze`, could
  still carry `/etc/**`, `../x`, or a surrounding-whitespace glob into a
  frozen contract, where it protected nothing or the wrong thing.

  The rules now live once, in `packages/core/src/budget-paths.ts`, split into
  two tiers. Contract-level (`validateBudgetGlob`: non-empty, no leading
  slash, no backslash, no surrounding whitespace, no `..` segment, no stray
  `.` segment, not just `./` alone, no internal empty segment such as
  `src//x` -- a trailing one, `src//`, is accepted, since the matcher strips
  it the same as a single trailing slash) applies at
  `import-spec` (naming the file, the entry, and the reason, and writing
  nothing), at `freeze` (the last gate before a hand-edited draft is
  trusted), and at `check` / `report` (which warn about one on an
  already-frozen contract in 1.7.0, naming the entry and the reason and
  stating that it will block starting in 2.0.0, rather than silently ignoring
  it). Flag-level (`validateProtectedPathFlag`, used only by
  `extract --protected-path`) adds two rules on top that apply to a
  command-line value but not to one already written into a contract: no
  leading `-` (it would be read as the next flag) and no brace group or
  character class. A brace group (`src/{a,b}/**`) or a character class
  (`app/[slug]/**`) is accepted at the contract level and rejected only by
  the flag, because the matcher in `packages/core/src/budget.ts` treats `{ }
  [ ]` as literal characters rather than expanding them, and a real git path
  can contain them -- `app/[slug]/**` is a Next.js or SvelteKit dynamic-route
  directory, and rejecting it at the contract level would block a working
  protection on every check that follows. `intent-guard check` / `intent-guard
  report` in `--trust-base` mode also now name an invalid entry in the head's
  proposed (unapproved) budget on the proposal line, without changing the
  exit code, since the base contract still governs the run; an invalid entry
  on the base's own budget is warned about under the base contract the same
  way, not blocked, in 1.7.0 (see below). That proposal line is skipped when
  the head's issues are identical to the base's, so an unchanged bad contract
  is named once, as a warning, rather than twice.

  **Migration cost:** none on upgrade to 1.7.0. An already-frozen contract
  that carries a `protected_paths` or `allowed_paths` entry the
  contract-level rule rejects (leading slash, backslash, surrounding
  whitespace, `..` segment, stray `.` segment, `./` alone, or an internal
  empty segment) does not start blocking `check` or `report` on this
  upgrade: instead, every run of either command warns, naming the entry and
  the reason and stating that it will block starting in `2.0.0`. The remedy
  is to edit the contract and run `intent-guard freeze` again before then. In
  `--trust-base` (pull-request) mode that fix lands the same out-of-band way
  any re-freeze does: a re-freeze committed on a branch trips the
  self-approval refusal, so the corrected, re-approved contract has to reach
  the base ref through the project's normal merge path before the warning
  clears on pull-request runs (pull requests still pass meanwhile; only the
  one carrying the re-freeze is blocked, by self-approval). No change is
  expected in practice: a leading slash, a
  backslash, or surrounding whitespace in an existing budget entry was
  already a glob that matched nothing.

## [1.6.0] - 2026-09-26

### Security

- **Bumped `vitest` from `^3.0.5` to `^4.1.11` across the workspace root and
  `packages/cli`, `packages/core`, `packages/schema`, and `packages/skill`,
  closing seven Dependabot alerts on GHSA-82fw-gwwq-j7x9 (a path traversal in
  `@vitest/mocker`, a dev dependency).** The lockfile now resolves
  `@vitest/mocker`, `@vitest/expect`, `@vitest/spy`, `@vitest/utils`,
  `@vitest/pretty-format`, `@vitest/runner`, and `@vitest/snapshot` at
  `4.1.11` alongside `vitest` itself. Done by hand rather than by merging
  Dependabot's own PR: that PR's regenerated lockfile dropped this
  repository's `pnpm.overrides` block, which frozen install then rejected
  with `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`. The `pnpm.overrides` block
  (`esbuild`, `fast-uri`, `nanoid`, `postcss`) is unchanged and still present
  in the regenerated lockfile. No test or vitest config file needed changes
  for the v3-to-v4 migration; the full workspace suite (659 tests) passes
  unmodified.

### Added

- `intent-guard extract` takes a repeatable `--protected-path <glob>` flag
  that appends to `budget.protected_paths` on the drafted contract, in the
  same shape `intent-guard import-spec` already writes. Each value must be a
  relative glob as git would print the path: no leading slash, no
  backslash, no `..` segment, no `.` segment other than a leading `./`, no
  surrounding whitespace, and no leading `-` (so a following flag cannot be
  swallowed as the value). Braces and character classes (`{`, `}`, `[`, `]`)
  are rejected too, because the matcher treats them literally rather than
  expanding them; `*`, `**`, and `?` are supported. (The leading-`-` check
  closes a hole where `--protected-path --dry-run` stored `--dry-run` as
  the glob and the draft was written to disk instead of only printed.)
  Without the flag, extract writes no `budget` block at all, same as
  before.

### Tests

- Added a regression test asserting the generated `.intent-guard/index.md`
  contains no U+2014 (em dash) or U+2013 (en dash) anywhere, covering the
  active-contract, recent-contracts, constraints, pivots, and corrections
  sections. Closes the gap the "Rendered markdown uses ASCII `--`" change
  below left: that fix was not itself pinned by a test.

### Changed

- Moved this repository's own CI and release workflow pins off their prior
  majors: `actions/checkout@v4` to `@v7`, `actions/setup-node@v4` to `@v7`,
  and `pnpm/action-setup@v4` to `@v6`, in `.github/workflows/ci.yml` and
  `.github/workflows/release.yml`. `scripts/tests/release-kind.test.mjs`
  asserts the release job's step list including these exact pins, so its
  `STEPS_BEFORE_DECISION` fixture was updated to match.
- A constraint whose `source` is a prose rules file (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, or cursor rules) is advisory-only: a strong match is still reported, with the matched term in the message, but it never raises `constraint_violation`, `criticalViolated`, or the exit code. This holds even after `intent-guard freeze` writes the constraint into the frozen contract, because freezing does not change its `source`. The only route to a blocking constraint is `intent-guard correct --promote`, which records `source: user-correction`.
- `intent-guard check --previous-contract` now scores both contracts with the loaded drift thresholds, including `strong_coverage` and `partial_coverage`.
- The action hardening drift check pins the npm 10.5.2 floor comparisons, the version-shape regex and its occurrence count, `npm install` with `--ignore-scripts`, and the `npm audit signatures` subshell. Each pin was proven by deleting the real line while comment copies survived. `IG_TAG_*` is now `IG_TAG_SCANNER_*`. `pnpm lint` runs the family hygiene guard (hash blocklist, machine paths, em dash and en dash) and CI runs it. README states the npm floor, the Node 20.13.0 remediation, and that an action tag and the package it installs can differ.
- The drift check also pins the three `IG_TAG_SCANNER_*` assignment lines and the Node 20.13.0 remediation printf. The co-author test reads the workflow pattern from the executable line, skipping comments, and matches `cursoragent@cursor.com`, `noreply@anthropic.com`, and `[bot]`.
- Rendered markdown uses ASCII `--` where it used an em dash: drift-guard headings (`Drift guard -- hard block` and the confirm, warning, and trending forms), the session-brief heading, and the generated memory index. Consumers matching those strings need to update, and an on-disk INDEX.md reports stale once after upgrade until it is regenerated.
- The README version table now shows the no-leading-zero shape the action enforces. The old `^[0-9]+\.[0-9]+\.[0-9]+$` would accept `01.5.3`, which the 1.5.3 action release refuses.
- **Drift matching is now coverage-based, not any-shared-token.** Matches
  are three-state: strong (counts toward scope-creep / constraint scores),
  partial (recorded as possible, score 0), or none. Partial findings never
  change the exit code. Thresholds `strong_coverage` (default 0.5) and
  `partial_coverage` (default 0.3) live on `drift.thresholds`. Strong is
  coverage at or above `strong_coverage` with at least one non-noise
  evidence token. Path-category tokens count as ordinary evidence.
  Constraint matches still strip `CONSTRAINT_NOISE_TOKENS`. A slash-joined
  fragment in an out-of-scope item (`packages/cli`, `docs/`) is strong on
  its own when a changed path contains those segments consecutively and
  whole. The same fragment on a constraint counts as one evidence token
  and then goes through the coverage gate. Bare "X or Y" prohibitions
  extract as two items, replacing the unsplit sentence, only when the
  sentence is a prohibition and the remainder after the verb is exactly
  "A or B" with each side one to three words and no punctuation. Fingerprints
  of existing strong findings are unchanged. An item that shares only a
  stopword, constraint-noise token, or a small fraction of its tokens with
  the changed paths no longer increments the score.

## [1.5.3] - 2026-09-20

### Security

- **The Action's version shape check now refuses leading-zero strings
  (01.5.3, 1.05.3, 1.5.03).** Those are invalid semver, so npm reads them
  as a dist-tag rather than a version. The shape check and the pull-request
  re-match both use the same no-leading-zero pattern the sibling actions
  already ship.

- **Hardened the GitHub Action's install step, matching the standard the
  three sibling actions (conductor, dep-guard, vault-guard) already enforce.**
  The install step now runs `npm install -g --ignore-scripts`, so a package
  in the resolved tree can no longer run arbitrary code on the runner that
  holds the job's token. It writes a synthetic root manifest at
  `$npm_config_prefix/lib/package.json` naming the installed package and
  version, without which `npm audit signatures` walks the tree's edges out,
  finds no edge to the gate itself, and silently skips checking it. It then
  runs `npm audit signatures` from inside that manifest directory, and
  refuses to proceed on an npm client older than 10.5.2, which reports a
  clean install of these packages as tampered with because its own bundled
  signing keys are stale.
- **Added a pull-request backward-pin rule to the `version` input.** On a
  `pull_request` event, GitHub runs the workflow file from the pull request's
  own head, so nothing previously stopped a pull request from pinning
  `version` to a gate older than the one the action tag ships, and being
  judged by whatever rules that older gate happened to enforce. The validate
  step now refuses a `version` below the tag's own gate (`IG_TAG_SCANNER`, currently
  1.5.2) on a pull request only, naming both versions and the remedy.
  Pinning forward is still accepted, on the rule's unenforced assumption that
  a newer gate is at least as strict.

### Tests

- Added a characterization test pinning that `checkGate` with `requireFrozen:
  false` and no contract found returns status ok, exit code 0. This is
  intended advisory behavior (a missing contract must not block when the
  caller did not ask for a hard gate) and is indistinguishable from a
  repository that has simply not adopted intent-guard yet, which is why no
  could-not-run check for a misrooted scan can be added in this mode.

## [1.5.2] - 2026-09-18

Patch bump on all four packages. It fixes one regression that 1.5.1 shipped:
`check`, `report` and `drift` refused an explicitly empty `--paths` or
`--signals`, which broke every caller that states an empty change set that way.

### Fixed

- **`--paths ""` and `--signals ""` are the empty list again, not a missing
  value.** 1.5.1 made every CLI refuse a known value flag that arrived without
  its value, which is right for a scalar, but the list-taking arms tested the
  next argument for truthiness. An explicit empty string is falsy, so it fell
  out of its own arm into the missing-value arm and the command answered
  `error: option '--paths' requires a value` plus the whole usage screen, exit
  1, no report. 1.5.0 dropped both tokens in silence, so the same command had
  worked by accident.

  The caller this broke is a pull-request runner. The umbrella that runs this
  gate builds the path list from `git diff --name-only base...HEAD` and passes
  `--paths ""` when that diff is empty, deliberately, so that the empty set is
  STATED rather than left for the gate to fill in from whatever else it can
  see. On 1.5.1 that run printed usage text and no JSON, the umbrella read it
  as could-not-run, and the pull request went red over a flag rather than over
  the change.

  From 1.5.2 an empty string after a list flag is a value meaning zero entries.
  Nothing after the flag, or another flag after it, is still the missing value
  1.5.1 set out to catch, and still exits 1 with the same sentence.

- **A list flag no longer swallows the flag that follows it.** The same
  truthiness test accepted `--paths --json`, took `--json` as the path list,
  and judged a path literally named `--json` while printing human output to a
  caller waiting for JSON. A token beginning with a dash is now a missing
  value, so that command is refused.

  Unchanged on purpose: scalar value flags. An empty `--project`, `--message`,
  `--previous-contract` or `--contract` is still a missing value, because there
  is no such thing as an empty project root, and `check --message --help` still
  scores the literal text `--help`.

## [1.5.1] - 2026-09-18

Patch bump on all four packages. It carries the two flag-parsing fixes merged
as #80 and #81: every CLI parser now refuses an argument it does not recognise
instead of dropping it in silence, which closes a fail-open where a mistyped
`--trust-base` left pull-request mode off and the gate reported a pass, and a
`hook install --with-vault-guard` that installed a pre-commit hook with no
secrets scan in it while exiting 0.

### Fixed

- **A mistyped flag is refused instead of silently ignored, on `check`,
  `report` and `drift`.** The argv loops were an if/else-if chain with no
  trailing `else`, so an unrecognised argument was dropped without a word. That
  turned a typo into a **quieter run** rather than an error: `--trust-bse
  origin/main` left pull-request mode off, so the gate read its control inputs
  from the head instead of the base ref, scored against whatever thresholds the
  head carried, and reported a pass -- while the workflow that asked for
  pull-request mode looked like it had got it.

  The cost is measurable on one of this repo's own fixtures: the same `drift`
  run answers `hard_block` with `--trust-base` and `proceed` without it. A typo
  silently bought the second answer.

  A bare word is refused for the same reason -- `intent-guard check src/foo.ts`
  looked like it checked that path and checked nothing, because paths arrive
  through `--paths`. `--base` and `--trust-base` already refused a *missing*
  value, so the parser had a refusal path and simply never reached it for an
  unknown name. The message now names the offending argument.

  Found while auditing a vault-guard defect of the same family and the opposite
  direction: that one exited 1 on an unknown option and was reported as a
  secrets finding, failing closed and loudly. This one failed open and said
  nothing.

- **`hook install` no longer installs a pre-commit hook with the secrets scan
  silently missing.** This is the security-relevant one in the sweep, and it is
  the reason the sweep happened rather than being filed as polish.
  `--with-vault-guard` pairs the generated hook with a `vault-guard scan
  --staged`. Mistyped, the flag was dropped without a word and the install
  still SUCCEEDED, exit 0, printing `installed: true`. What landed was a hook
  with no secrets scanning in it, while the user had every reason to believe
  they had just installed secrets scanning, so the next commit carrying
  credentials sails through a gate they think is armed. It cannot change a CI
  verdict the way `check` and `drift` can, which is why it was out of scope for
  the fix above, but a control that goes missing quietly is a downgrade
  wherever it sits.

- **The same refusal on the remaining flag-parsing commands: `brief`,
  `correct`, `doctor`, `extract`, `freeze`, `index`, `init`, `pivot`, `resume`
  and `rules audit`.** These are UX rather than security or gate correctness:
  the worst case is a command that runs with one flag's effect missing and says
  nothing, such as a mistyped `--json` printing markdown at a caller parsing
  JSON, a mistyped `--write` on `index` printing the index and writing nothing
  while exiting 0, or a mistyped `--project` on `init` scaffolding into the
  current directory instead of the one named. The parser shape was identical to
  the three above, so the fix is identical, and leaving ten of them behind
  would have left the same class half-closed.

  `import-spec` already refused an unknown argument; it just never said which
  one, and now it does.

  **`coach` is deliberately left as it was.** Everything after that command is
  the prompt text being scored, so there is no flag position to guard past the
  first token and a refusal there would reject the ordinary case of scoring a
  sentence. The two commands that take a word before their flags, `hook
  install` and `rules audit`, take that word off the front before the flag loop
  runs, so the refusal only ever sees flag-position tokens and cannot swallow a
  subcommand.

- **A documented flag that arrived without its value now says so, instead of
  being reported as a flag that does not exist.** Every value-taking arm in
  these parsers is shaped `arg === "--reason" && argv[i + 1]`, so a flag spelled
  correctly with nothing after it, or with an empty string after it, fell out of
  its own arm and into the refusal above: `intent-guard pivot --change x
  --reason ""` answered `unknown option '--reason'` about a flag printed a few
  lines lower in its own usage text, and sent the reader hunting a spelling
  mistake that was not there. All sixteen commands now answer `option
  '--reason' requires a value`, still exit 1, and the sentence is identical on
  every one of them.

- **Three ways this sweep changes what a published CLI does.** Each replaces a
  silent drop with exit 1, so anything scripted against 1.5.0 or earlier can
  see it:

  1. A known flag with a missing or empty value exits 1 where several of these
     commands used to exit 0 with the flag dropped. `--project ""` fell through
     to the default of `.` and ran against the current directory instead of the
     one the caller named; `pivot --reason ""` recorded a pivot with no reason
     on it.
  2. The `--flag=value` form, which no parser here has ever supported, exits 1
     instead of being dropped. This is the improvement of the three:
     `intent-guard init --project=/elsewhere` used to scaffold `.intent-guard/`
     into the current directory and report success.
  3. `hook install` takes the word `install` in first position only.
     `intent-guard hook --project . install` is now refused. No documentation
     ever wrote it that way, and the word is taken off the front before the
     flag loop runs, which is what keeps the loop from swallowing it.

  Unchanged on purpose: `intent-guard check --message --help` still scores the
  literal text `--help`, because that is a value the parser accepts rather than
  a missing one, and `--base` and `--trust-base` keep their own refusal of a
  value beginning with `--`.

- **The GitHub Actions samples no longer hand the gate an empty `--paths`.**
  Both samples build the path list from a `git diff` and passed the result
  straight to `check --paths "$CHANGED"`. On a run whose diff is empty that is
  `--paths ""`, which the gate now refuses, so the check would go red with a
  message about a flag rather than about the change under review. Both samples
  now skip the flag when the list is empty, the way
  `integrations/hooks/conductor-stop-check.sh` already did.

- **The two quickstart blocks in the README ran nothing.** Every invocation in
  them was written `pnpm intent-guard --doctor --project .`, which answers
  `Unknown intent-guard command: --doctor` and exits 1. The working form, the
  one `docs/cli-reference.md` uses, is `pnpm intent-guard -- doctor
  --project .`. Pre-existing rot rather than anything this sweep introduced,
  but it is the front page.

## [1.5.0] - 2026-09-11

Minor bump on all four packages. **The rule: a repository should not have to
remember `--trust-base`.** A composite action at the repository root now runs
the gate on a pull request and decides both refs from the event, so this is a
new feature rather than a fix.

### Added

- **A GitHub Action, `vaultcompasshq/intent-guard`.** Composite, so it adds no
  container and no second runner. On a `pull_request` event it runs
  `intent-guard check` with `--base origin/$GITHUB_BASE_REF` for the paths it
  judges and `--trust-base origin/$GITHUB_BASE_REF` for where the contract, the
  config and the contracts archive are read from. A workflow that uses it
  cannot enter a pull-request run without pull-request mode, which is the
  mistake a hand-written workflow makes by leaving one flag out.

  **The gate comes from outside the tree it judges.** The action installs
  `@vaultcompass/intent-guard` at the pinned version into a prefix under the
  runner temp, with npm started from the runner temp rather than the checkout,
  and calls the installed binary by absolute path with an absolute `--project`.
  Neither an `.npmrc` committed by the head nor a copy of the package sitting in
  the head's `node_modules` can decide which program does the judging. What the
  pin does not cover is the workflow file, which a pull request can edit like
  any other CI step; branch protection on the base branch, with review required
  for the workflow path, is the control for that.

  Inputs: `version` (an exact version, nothing else: a dist-tag hands the choice
  of program to the registry, and a value npm reads as a path lets the tree
  supply its own gate), `project`, `base`, `paths`, `trust-base`,
  `require-frozen`, `json-output`. Outputs: `exit-code` and `result-file`, the
  second set only when JSON was asked for and something was written. Every input
  is validated in a step of its own, through the environment rather than through
  an expression, because Actions substitutes an expression into a run script
  before the shell parses it. `trust-base: off` is refused by name in any
  capitalisation: on a same-repository `pull_request` event the workflow file
  runs from the pull request's own head, so an opt-out input would be settable
  by the pull request it governs.

  Only 0 and 1 are verdicts. 2 and every other code, including the ones the
  shell produces when the binary never ran, are reported as could-not-run and
  re-raised as 2, so a required check fails without claiming the change was
  blocked. A run that has a `base` and no trust base gets a warning, because
  `base` decides which paths are judged and never where the rules come from.

  Off a `pull_request` event the action refuses a run that names neither `base`
  nor `paths`, rather than running the gate on an empty path set, which passes
  every time.

  `require-frozen: false` passes `--no-require-frozen`. `json-output` runs the
  gate with `--json` and redirects stdout to that path; left empty, the verdict
  stays readable in the job log.

  There is no SARIF and nothing is uploaded to code scanning: the gate reports
  one verdict about a change set rather than per-file findings with locations,
  so the job's own pass or fail is the signal, and that is what a branch
  protection rule reads.

- **`examples/validate-action.test.ts`**, which runs the action's four bash
  scripts under the flags GitHub uses, with npm and the installed binary
  replaced by recorders, and asserts the argument vector and the directory each
  one was started in rather than matching the YAML. Each step's environment and
  working directory are derived from that step's own `env:` and
  `working-directory:`, so a variable a script reads but the file does not
  declare fails the suite instead of being quietly supplied by the harness.

## [1.4.0] - 2026-09-05

Minor bump on all four packages. **The rule: on a pull-request run, every
control input comes from the base ref and the head tree is the thing judged.**
A new flag and a new refusal, so this is a minor rather than a patch.

### Added

- **`--trust-base <ref>` on `check`, `report` and `drift`.** Pull-request mode.
  The frozen contract, `config.yaml`, and the contracts archive are read from
  `<ref>` with `git show`, and the head tree is judged against them. A control
  input the head changed never takes effect for the run and is reported on one
  line: `contract changed in this pull request`, or `config changed in this
  pull request`. Reads only: no checkout switch, no worktree, and nothing
  written into the repository. Fails closed, exit 2, when the ref will not
  resolve; a missing base is never a reason to fall back to trusting the head.
  Pass it alongside `--base`, which continues to decide only which paths are
  judged.
- **A self-approval refusal.** When the gate is enforcing a frozen contract and
  a pull request both changes the contract and gives it an approval that is not
  the base ref's, the run fails closed with a reason beginning `Self-approval
  refused:`. A contract change that leaves the approval block alone is not
  refused; it is reported as a proposal and judged against the base contract's
  scope and budgets.
- **A `Control input refused:` reason** for a pull request that changes what the
  contract path *is* rather than what the contract says: a symlink, a
  directory, a deletion, or a change to the file's mode bits. Reported as a
  proposal in every case, refused while the gate is enforcing a frozen
  contract.
- **A `Pull-request mode` section in the markdown report**, and a `trustBase`
  block in the JSON from `check` and `report`, naming the ref, every proposed
  control-input change, whether self-approval was refused, and how the head
  changed the contract file's type or mode.

### Security

- **A pull request could turn the gate off in the same commit that carried what
  the gate exists to catch.** The gate read its contract and its config out of
  the tree it was judging, so one commit could widen `in_scope`, delete
  `budget.protected_paths`, set `allowed_paths` to everything, and write its own
  `frozen_by: user` plus an `approval` block; the gate agreed with the rewritten
  contract and returned ok. Closed by `--trust-base`, which is how CI should now
  invoke the gate on a pull request. Local and pre-commit behaviour is unchanged
  except for the symlink refusal below, and is pinned byte for byte by a parity
  test for every control input that is a regular file at the path it names.
- **`config.yaml` now has a schema and floors, validated on every load.** It had
  neither, so `hard_block: 101` disabled drift blocking outright, since the
  drift score is capped at 100 and every band is tested with a
  greater-or-equal comparison. Thresholds must now be numbers from 0 to 100,
  `hard_block_on_critical_constraints` must be a boolean, `drift.mode` must be
  one of the three known modes, and an unknown key is refused by its full path
  rather than silently dropped. A refused config prints one line and exits 2,
  because nothing was judged. These bound what a value may be, not what a
  project may decide.
- **A trust base that resolves to the commit being judged is refused**, exit 2,
  even though it names a real commit. `--trust-base HEAD` was accepted and put
  the boundary back exactly where it started: every control input came from the
  tree under judgment, no contract change could ever differ from its own base,
  and the report said pull-request mode was on. The realistic way in is
  `--trust-base ${{ github.sha }}`, because on a `pull_request` event with the
  default `actions/checkout` that SHA is the merge commit, which is HEAD. The
  comparison is on resolved commits, so an alias, a tag or a raw SHA naming the
  head commit is refused alike.
- **A trust base whose TREE equals the head's is refused too**, exit 2, even
  when it is a different commit. The commit comparison alone let the forgery
  through in the ordinary pull-request shape: what GitHub publishes as
  `refs/pull/N/merge` is a merge commit whose tree, when the base has not moved
  since the fork, *is* the head branch's tree, and `actions/checkout` leaves that
  commit checked out, so `--trust-base ${{ github.event.pull_request.head.sha }}`
  named a different commit carrying an identical tree and every control input
  still came from the tree under judgment. Merging the base into the branch
  changes the head's tree, so a pull request that does that is judged normally.
- **A control input that is not a regular file at the path it names is refused,
  everywhere.** Replacing the contract with a link whose target holds the
  approved bytes changed nothing any content comparison could see, so
  pull-request mode reported "no control input changed"; once that landed, a
  second pull request editing only the link target widened the contract without
  the contract path appearing in its diff at all. All of it is closed, at three
  paths and on both sides:
  - the head side of the base-versus-head comparison is read through git rather
    than from the working tree, so a symlink is compared as the link target
    string it is and a type or mode change is visible at all;
  - `readContract` lstats the contract path and refuses to follow a link;
  - `stateDir` and `ensureStateDir` lstat the `.intent-guard` directory itself
    and refuse a symlinked state directory, which was the same trick one level
    up: `isDirectory` used `statSync`, which follows links, so the contract
    underneath looked like an ordinary file all the way down;
  - `loadConfig` lstats `config.yaml` for the same reason, so one rule covers
    every control input rather than one with an exception.

  The last three are a hardening **outside** pull-request mode: they apply to
  every local run and pre-commit hook, and they narrow behaviour that used to
  work, so a setup that deliberately links its state directory somewhere else
  has to put the real directory back. A dangling link now reports itself instead
  of reading as an absent contract.

### Changed

- **`mergeConductorConfig` validates.** It keeps its name and signature and
  moves from `config-types` to `config-schema`, and now throws where it used to
  silently accept. Leaving an unvalidated merge exported beside the validating
  one would have left the second door into the config open.
- **Exit 2 now also means a refused config, an unresolvable trust base, or a
  trust base that is the head commit or carries the head's tree**, in addition
  to an unresolvable `--base`. It has always meant could-not-run.
- **An unresolvable trust base is described in plain words.** `--quiet`
  suppresses git's own explanation, so the message fell back to the exception
  text and printed `Command failed: git rev-parse --verify --quiet ...` at the
  user, handing them a command line to run instead of a thing to fix.
- **A config value of `.nan` or `.inf` is named by the token the user typed.**
  It was reported as "got null", because `JSON.stringify` renders both that
  way, which sent a reader looking for an empty value that was nowhere in their
  file.

### Documentation

- **The workflow that passes `--trust-base` has to be put on the protected side
  deliberately.** For a same-repo `pull_request` event GitHub runs the workflow
  file from the pull request head, so the job is as editable as any other file
  in the branch unless the check is required by name in branch protection or the
  gate lives in a reusable workflow on a protected ref. The docs asserted the
  workflow was protected without saying it has to be arranged; both the README
  and the CLI reference now say so, and say that no flag can detect a job a pull
  request deleted.
- **A genuine re-freeze on a branch trips the self-approval refusal, by
  design**, because `freeze` writes a new approval and from the base ref that is
  indistinguishable from a forged one. The README and the CLI reference now say
  it plainly and give the two ways through: land the contract change on the base
  branch first, or set up the human-approval tightening.
- **The human-approval tightening is described as repository configuration, not
  as a feature.** It reads as GitHub's own controls, a required review or a
  CODEOWNERS entry with branch protection, because there is no flag for it and
  the previous wording invited readers to look for one.

## [1.3.1] - 2026-09-05

Patch bump on all four packages. Three security fixes. Two are in files this
package ships as samples or uses only at release time, and one is in the
`import-spec` code path.

### Security

- **`import-spec` no longer follows a symlink out of the project or reads an
  unbounded file.** The spec bridge resolved any path with no containment
  check and read it with a call that follows symlinks, with no size cap, and
  auto-discovery takes the newest markdown under `docs/superpowers/specs`. A
  pull request that dropped a symlink there pointing at any local file made a
  maintainer running `import-spec` read that file into the contract's
  `original_ask` and print it to stdout. Both discovered and explicitly passed
  spec and plan paths are now canonicalised and required to sit inside the
  project, and reads are capped at 2 MiB with a clear error. Contained-only is
  the default and the only mode today; a deliberate escape flag can widen it
  later.
- **The shipped GitHub Actions samples no longer interpolate untrusted text
  into a shell script.** Both samples in `integrations/github-actions` built a
  `run` body by substituting `github.base_ref` and a step output straight into
  the script with the GitHub expression syntax, which is textual substitution
  performed before the shell runs. A pull request that added a file whose name
  held a command substitution or backtick payload executed arbitrary commands
  on the runner of every repository that copied a sample. Both values now pass
  through the step `env` block and are read as quoted shell variables, and each
  sample declares a minimal `contents: read` permission block.
- **The release workflow refuses to publish a tag that is not on `main`.**
  `release.yml` fires on any `v*` tag and grants the release job
  `id-token: write` with no ancestry check, so anyone who could push a tag
  could publish arbitrary code to the latest dist-tag around branch
  protection. The workflow now refuses unless the tagged commit is an ancestor
  of `origin/main`, before install, build, and publish. This guard is first
  exercised on the next real tag push.

## [1.3.0] - 2026-09-05

Minor bump on all four packages. There is one user-visible change. The
per-project state directory is renamed from `.conductor/` to
`.intent-guard/`. Nothing about the contract schema, the gate, or any flag
changes.

### Changed

- **State directory renamed to `.intent-guard/`.** Through 1.2.1 this tool
  wrote its per-project state to `.conductor/`. The umbrella product that
  runs the three gates is now itself called conductor, and it writes
  `.guardrails.yaml` and `.guardrails/` into the same repositories. A
  repository that adopted both would show `.conductor/` and `.guardrails/`
  side by side with nothing to say which tool owns which. You would guess
  the wrong tool.

  The full migration rule:

  - If `.intent-guard/` exists, it is used, and `.conductor/` is not read.
  - Otherwise, if `.conductor/` exists and holds Intent Guard state, meaning
    any of `config.yaml`, `intent-contract.yaml`, `index.md`,
    `drift-log.jsonl`, or `contracts/`, it is read from, and one line goes
    to stderr per invocation saying the directory was renamed and how to
    migrate.
  - The first write migrates it. The directory is renamed with a single
    `rename`, which is atomic on one filesystem and carries across files
    this tool does not know about, and a line goes to stderr saying what
    happened. The rename only ever runs when `.intent-guard/` does not
    exist.
  - If both directories exist, every command fails closed with an error
    naming both, rather than picking one and silently orphaning the other.
  - A `.conductor/` holding none of those files belongs to something else.
    It is left alone, not read and not renamed.

  `doctor` reports which directory is in use, warns while a legacy directory
  is still the live one, and errors when both exist. Its finding ids are a
  machine-readable contract, so `conductor_not_initialized` and
  `conductor_dir_found` keep their names despite naming the old product. The
  ids added here are `state_dir_legacy` and `state_dir_conflict`.

  Anything that reads the frozen contract by path should now read
  `.intent-guard/intent-contract.yaml`. The pre-1.3.0 path was
  `.conductor/intent-contract.yaml`.

  **Upgrade `@vaultcompass/conductor` alongside this.** The published
  umbrella `@vaultcompass/conductor` 0.2.2 reads the frozen contract from
  `.conductor/intent-contract.yaml`. After migration it finds none there,
  falls back to spec discovery, and then to a no-contract advisory that
  passes. The intent gate goes quiet instead of failing, so upgrading here
  silently downgrades it there, and neither tool says so in its output.
  `@vaultcompass/conductor` 0.2.3 reads `.intent-guard/intent-contract.yaml`
  first and `.conductor/intent-contract.yaml` second, so it spans the
  migration. Upgrade it in the same change.

- **`.gitignore` and staging guidance.** `init --human` now prints what to
  commit and what to ignore, and the README says the same. Commit
  `.intent-guard/` so contracts are reviewable, ignore
  `.intent-guard/drift-log.jsonl`, and update a `.gitignore` entry that
  still names `.conductor/`. Git does not see a rename this tool performed,
  so the rename notice and the README both say to stage it with
  `git add -A .intent-guard .conductor`. Skip that and `git status` shows
  the contract deleted plus an untracked directory, and a `git commit -a`
  commits the deletion on its own.

- **A refused state directory prints one line, not a stack trace.** Both
  directories present, or a file or symlink where a directory belongs, are
  expected states. They now raise `StateDirError`, which every CLI turns
  into a single message and exit 1.

- **A `.conductor` symlink is ignored rather than treated as a second
  directory.** `ln -s .intent-guard .conductor` is the obvious workaround
  for a script that still names the old path. The legacy path is now tested
  with `lstat`, so a symlink is not a legacy state directory and does not
  trip the both-directories error. The error text also says to move
  `.conductor` aside rather than to delete `.conductor/`, because a
  trailing slash through a symlink makes BSD `rm -rf` delete the target's
  contents.

### Added

- `STATE_DIR`, `LEGACY_STATE_DIR`, `StateDirError`, `stateDir()`,
  `ensureStateDir()`, `inspectStateDir()`, and `resetStateDirNotices()`
  exported from `@vaultcompass/intent-guard-core`. `stateDir()` resolves the
  directory to read from; `ensureStateDir()` resolves the directory to
  write to, migrating first.
- `DoctorResult.stateDir` and `InitResult.state_dir`, plus
  `InitResult.gitignore_hint`.
- `DRIFT_LOG_FILE` and `INIT_GITIGNORE_HINT` exports.

### Deprecated

- `CONDUCTOR_DIR` and `conductorDir()` in `@vaultcompass/intent-guard-core`,
  and `DoctorResult.conductorDir` and `InitResult.conductor_dir`. All four
  are **frozen at their 1.2 meaning** and removed in 2.0. `CONDUCTOR_DIR`
  still holds `.conductor`, and it now aliases `LEGACY_STATE_DIR`.
  `conductorDir()` is still the plain join `<projectRoot>/.conductor`, and
  the two result fields still report that path. None of them resolves
  between the two directory names, writes to stderr, or throws. A
  deprecated symbol gets one minor release still behaving as it did, so use
  `STATE_DIR`, `stateDir()`, `DoctorResult.stateDir`, and
  `InitResult.state_dir` for the directory the tool actually uses.

### Fixed

- The `archived_path` on an archived contract summary is now derived from
  the project root instead of a hard-coded directory name, so it names
  whichever state directory is actually in use.

## [1.2.1] - 2026-09-03

Patch bump on all four packages. Two additive features, a README note, and one
change that is not additive: the rename fix under **Fixed** makes a rename count
as two paths, so a tight `max_files` budget that passed on a rename under 1.2.0
now blocks. Read that entry before upgrading a pre-commit hook. No schema
change and no removed flag.

### Added

- **`check --base <ref>` and `report --base <ref>`.** The gate can now be run
  against a base ref instead of the git index, which is what a pull request
  actually is: paths come from `git diff --name-only <ref>...HEAD`, the three-dot
  form, so commits that landed on the base branch after the fork are not
  attributed to the branch. `--staged` is still the pre-commit view, and it sees
  nothing in CI, where the index is empty.

  `--base` is additive with `--paths` and `--staged`; the combined list is
  de-duplicated and keeps first-seen order. It **fails closed**: an unknown ref,
  a directory that is not a repository, a shallow clone with no merge base, or a
  git that will not run each print one line to stderr naming the ref and exit
  **2**. There is no silent fallback to an empty path set, because an empty set
  makes the gate pass.

  In GitHub Actions, `actions/checkout` fetches a single commit by default, so
  check out with `fetch-depth: 0` or fetch the base ref explicitly; without a
  merge base the gate exits 2 rather than passing. `check` and `report` now share
  one path-collection module so they cannot see different paths for the same
  flags.

  Git lists paths relative to the repository root, not to `--project`, so run
  the gate from the repository root or write budget globs repo-relative when
  `--project` points at a subdirectory.

- **`import-spec --from superpowers`.** A fourth source format for the spec
  bridge. A superpowers feature is two markdown files rather than a directory of
  roles, so the design spec is imported as `requirements` and the plan as
  `tasks`; the `design` role stays empty unless `--design` is passed, because the
  design reasoning already lives in the spec.

  `--spec <path>` and `--plan <path>` name the two files. With neither,
  discovery takes the newest markdown file by mtime under
  `docs/superpowers/specs` and pairs it with the plan in
  `docs/superpowers/plans` whose filename stem matches after a trailing
  `-design` is stripped; the suffix is optional. A spec with no matching plan
  imports on its own, and `--plan` without `--spec` is an error, since a task
  list is not a contract. Under `--from auto`, superpowers is checked **after**
  spec-kit and kiro, so a repo with an existing layout resolves exactly as it did
  before.

  If the spec or the plan holds a fenced yaml block whose entire content is a
  single `budget` key, that value is validated against the contract schema and
  attached to the draft as its change budget. Any other yaml fence is ignored, so
  a document can show a config sample without declaring a budget by accident, and
  a `budget` block that does not validate is an error naming its file rather than
  a silent skip.

### Fixed

- **A rename no longer walks a file out of a protected directory unnoticed.**
  Both `--staged` and `--base` now pass `--no-renames` to git. Rename detection
  reports only a rename's destination, so moving `src/legacy/keeper.ts` to
  `src/new/keeper.ts` never named the protected path and a
  `protected_paths: ["**/legacy/**"]` budget passed. Both sides of a rename are
  now listed, so a deletion and a move both block. The cost, and it is
  deliberate: **a rename counts as two paths against `max_files`**.

### Changed

- The README now names the package at the top: this project is
  `@vaultcompass/intent-guard`. An unrelated package called `intentguard` exists
  on npm and is not this project.

## [1.2.0] - 2026-09-02

Minor bump on all four packages. The rename is the headline, but it renames
package and binary names only: the Intent Contract schema, the exported API, and
everything under `.conductor/` are unchanged, so an existing project keeps
working once its hooks and imports point at the new names.

### Changed

- **Renamed to Intent Guard.** `@vaultcompass/conductor-cli` is now
  `@vaultcompass/intent-guard`, and `-core`, `-schema`, and `-skill` are now
  `@vaultcompass/intent-guard-core`, `-schema`, and `-skill`. The unified binary
  `conductor` is now `intent-guard`, and each `conductor-<command>` binary is now
  `intent-guard-<command>`. The repository moves to
  `github.com/vaultcompasshq/intent-guard`.

  The old binary names are **not** kept as aliases. A pre-commit hook or agent
  hook that calls `conductor-check` will fail after upgrading; re-run
  `intent-guard hook install --project .`, and see the upgrade steps in the
  README. Because the generated hook is fail-closed as of this release, that
  failure blocks the commit rather than passing silently.

  Not renamed, deliberately: the `.conductor/` project directory and everything
  in it, the `conductor-managed-pre-commit` marker inside generated hooks, the
  lifecycle hook adapter scripts under `integrations/hooks/` (referenced by path
  from users' own editor settings), and the exported TypeScript symbol names.

- The pre-commit samples now read `INTENT_GUARD_CHECK`, falling back to
  `CONDUCTOR_CHECK`, so a hook copied from an older checkout keeps working.

### Added

- **Stable finding fingerprints.** Every finding emitted in JSON carries a
  `fingerprint`: sha256, hex, over a canonical string of the contract id, the
  rule or category id, and the sorted normalized matched paths. Nothing
  positional and nothing time-based is hashed, so the same finding on the same
  input has the same id across runs and machines, and reordering the matched
  paths does not change it. Budget violations gain the field directly; drift
  findings gain a parallel `finding_details` array carrying the fingerprint,
  category, rule id, message, and matched set, leaving `findings` a plain string
  array. The recipe is documented in `docs/cli-reference.md` so a baseline tool
  can reproduce an id without calling Intent Guard.

- `doctor` now detects the `dep-guard` binary and reports its version the way it
  already did for `vault-guard`: config-file check, hook and workflow evidence,
  and a warning when a project references dep-guard but the binary is not on
  PATH.

### Fixed

- **vault-guard scans read the right field.** `scanVaultGuardStaged` read
  `summary.secrets`, which counts every match at any severity and ignores the
  `fail_on` threshold vault-guard actually enforces, so Intent Guard could report
  a blocking result on findings vault-guard would let through. The verdict now
  comes from `run.blocking_matches`, the field vault-guard documents for
  integrators. `secrets` is still reported, labelled informational.

- **The generated pre-commit hook fails closed.** It returned 0 when a gate
  binary was missing, so a fresh clone or a CI box without the dev dependencies
  committed straight through the guard it had just installed. A missing binary
  now exits 127 with a one-line message. Nothing is skipped.

- **The hook keeps the first non-zero exit code.** It composed exit codes
  last-failure-wins, so a cheap gate failing after an expensive one masked the
  earlier code, in particular a scanner's exit 2 (could not complete, treat as
  blocking) being downgraded to exit 1 (policy violation). Every gate still runs
  after a failure and every gate's code is printed; the hook exits with the
  first non-zero one.

- **`--help` prints help.** `check --help` and `report --help` ran the gate
  against the current directory and exited with its result. Twelve other
  subcommands printed nothing at all, and two printed usage to stderr with exit
  1. Every subcommand now prints usage to stdout and exits 0 without reading a
  contract, running the gate, or writing a file. `--help` is read as a flag, not
  as a flag's value, so `check --message --help` still checks the literal
  message.

- `release:smoke` reads the expected version from the root manifest instead of
  hardcoding it, removing a fifth place a release had to remember to bump.

## [1.1.0] - 2026-07-29

### Added

- **Change Budget.** An optional `budget` block on the Intent Contract that the
  gate checks against the changed file paths. It is deterministic and path-only
  (no model, no network). Fields: `allowed_paths` (work must stay inside these
  globs), `protected_paths` (never touch), `max_files` (cap on changed files),
  and `allow_new_dependencies` (flag manifest/lockfile edits). Touching a
  protected path hard_blocks; the other breaches soft_block. `conductor check`
  and `conductor report` show budget violations. Globs support `*`, `**`, `?`,
  and a wildcard-free glob as a directory prefix. Example:
  [examples/intent-contracts/retry-with-budget.yaml](./examples/intent-contracts/retry-with-budget.yaml).

### Changed

- Docs hygiene: corrected test count and restored the CHANGELOG to descending
  version order.

## [1.0.10] - 2026-07-21

### Added

- **`pnpm dogfood:claude-hooks`** -- repeatable Claude Code lifecycle fixture
  (settings sample + SessionStart brief + Stop-check block/pass + shared Git
  gate). Validation note:
  `docs/validation/claude-hook-dogfood-2026-07-21.md` (since removed from the public tree).

### Fixed

- **`integrations/hooks/conductor-lib.sh` path CSV on macOS.**
  `conductor_changed_paths_csv` used `paste <<<`, which BSD paste rejects;
  it now pipes to `paste -sd, -` so Stop/Session hooks gather staged paths
  correctly on macOS.
- **Claude Code Stop hard-block:** `conductor-stop-check.sh` exits **2** when
  the gate blocks (or `conductor-check` is missing). Claude Code treats exit 1
  as a non-blocking Stop error; exit 2 prevents ending the turn. Git
  pre-commit still uses `conductor-check` exit 1.

## [1.0.9] - 2026-07-21

### Added

- **`pnpm dogfood:cursor-hooks`** -- repeatable Cursor integration fixture
  (project rule + `hook install` + out-of-scope block / in-scope commit).
  Validation note: `docs/validation/cursor-hook-dogfood-2026-07-21.md` (since removed from the public tree).

### Fixed

- **`conductor hook install` respects machine-wide `core.hooksPath`.** When the
  configured hooks directory is outside the repo (common with global
  vault-guard installs), install sets local `core.hooksPath=.git/hooks` and
  writes the Conductor hook there instead of a no-op install into `.git/hooks`
  that Git never runs. In-repo paths such as `.githooks` are unchanged.

### Changed

- **Messaging:** README leads with approved Intent Contract + drift gate;
  status line tracks the current 1.0.x release.
- **Cursor / Claude Code integration docs** point at `hook install` and the
  dogfood validation note; clarify that project/lifecycle rules are advisory.
- **Prompt coach:** document the public-SaaS exemplar list used by
  `product_stack` (not a portfolio catalog).

## [1.0.8] - 2026-07-16

### Fixed

- **Extraction:** a multi-clause "X and Y" imperative ask no longer drops
  clause X from `in_scope` when its verb isn't in the curated action-verb
  list (found via local-repo validation).
- **Extraction:** out-of-scope prohibition matches are now bounded to their
  own sentence, so a long prohibition clause no longer bleeds into the
  following acceptance-criteria sentence or gets truncated mid-word.
- **Extraction:** compound "do not A or B, and do not C" prohibitions no
  longer produce a fabricated, spliced-together `out_of_scope` entry.
- **Constraints:** a bare code-span reference bullet (e.g. a file path)
  under a rules-style heading is no longer captured as a standalone rule.
- **Constraints:** the constraint loader no longer treats descriptive prose
  using the bare word "require" (e.g. progress notes like "N tests require
  X") as normative rule language.

## [1.0.7] - 2026-07-13

### Changed

- **Public hygiene pass:** hash-only portfolio guard; generic fixtures and doc
  names (`downstream-app-*`, `stub-detection-*`); remove internal jargon from
  tests; trim decorative source comments; `.cursor/` gitignored.
- **Portfolio guard:** SHA-256 hash blocklist only (vault-guard pattern); slim
  maintainer Cursor rule and CONTRIBUTING prose.
- **Tests:** longer timeouts on spawn-heavy doctor, report, and skill CLI cases.

## [1.0.6] - 2026-07-13

### Changed

- **Public content hygiene:** removed portfolio product names and private-repo links
  from docs, changelog history entries, and dogfood tests; renamed validation
  notes to generic `downstream-app-*` filenames.
- **CI guard:** `pnpm validate:portfolio-names` fails if blocked product names appear
  in tracked files (see [CONTRIBUTING.md](./CONTRIBUTING.md#public-repo-hygiene)).
- **Cursor rule:** `integrations/cursor/no-portfolio-names.mdc` for maintainers (copy to
  `.cursor/rules/`).

## [1.0.5] - 2026-07-13

### Fixed

- **Drift:** out-of-scope path matching no longer fires on a lone integration token in a
  filename when the prohibition names sensitive qualifiers (e.g. `connect-link-button.tsx`
  vs “third-party production credentials”).
- **Drift:** constraint scoring ignores noise-only token overlaps (`task`, `hooks`,
  `component`, `web`, …) that caused false soft-blocks on large downstream PRs.
- **Extraction:** imperative clauses with embedded prohibitions (`Fix X … do not Y`)
  split correctly; colon-separated actions and `redirect` verbs land in `in_scope`;
  embedded `no config` no longer drops whole Fix sentences.

### Added

- **`conductor rules audit`** flags `drift_noisy_rule` for meta-rules likely to
  false-block path drift (refactor-beyond-task, skip hooks, design-system tokens).
- **Dogfood regression tests** for consuming-app onboarding, sync, and reconnect replay
  scenarios.

## [1.0.4] - 2026-07-12

### Fixed

- **`conductor doctor` respects `core.hooksPath`.** Repo-local hooks such as
  `.githooks/pre-commit` are detected instead of only `.git/hooks/pre-commit`.
- **Prohibition extraction:** no bare `without review` false positives; file
  paths in `do not modify …` clauses (e.g. `agents/registry.json`) are preserved.

## [1.0.3] - 2026-07-12

### Fixed

- **Compound file extensions end sentences correctly.** Periods after `.test.ts.`,
  `.spec.tsx.`, `.d.ts.`, etc. are sentence boundaries again; prompts no longer
  merge into a single >200-character clause that drops all `in_scope` items.
- **Extraction recognizes `Extract` as an action verb** so helper-extraction
  clauses land in `in_scope` (multi-clause extract prompts with an `Extract` verb).
- **Prohibition clause detection** no longer treats hyphenated words like
  `no-overwrite` as a `no …` prohibition when filtering `in_scope`.

## [1.0.2] - 2026-07-11

### Fixed

- **Extraction no longer breaks on `file.ts.` sentence boundaries.** Prompts like
  `itemFilter.ts. Verify…` no longer truncate `original_ask` at the extension
  period; the full first sentence is preserved.
- **Prohibition extraction false positives.** Bare `not …` matches inside verify
  clauses (e.g. "excludes strategies not in the selected preset") are no longer
  added to `out_of_scope`.

### Changed

- Cursor integration rule: one contract per feature branch; do not reuse stale
  contracts from unrelated tasks.

## [1.0.1] - 2026-07-09

### Added

- **Phase 3b (partial): brief correction dedup + cap.** Session Brief and generated
  `index.md` dedupe near-identical acknowledged correction rules (keep newest),
  drop entries older than 90 days from brief surfaces, and cap at 10 items. Full
  `correction_log` on the contract is unchanged. Promotion to constraints stays
  **explicit** (`conductor correct --promote` only).

### Changed

- **`conductor-extract --freeze` deprecation.** Removed flag now exits with a clear
  message pointing to `conductor-freeze`.
- Cursor integration rule references `conductor hook install` instead of the
  non-shipping `integrations/git-hooks` sample path.

## [1.0.0] - 2026-07-08

First stable release. The CLI surface and the `@vaultcompass/conductor-*` package
APIs are now covered by the [stability policy](./docs/release/stability-policy.md);
breaking changes require a major version bump.

### Added

- **Stable `1.0.0` line** for `@vaultcompass/conductor-{schema,core,skill,cli}`.

### Fixed

- **Intent extraction no longer shreds dotted file tokens.** `conductor extract`
  treated any `.` as a sentence boundary, so prompts mentioning paths like
  `.githooks`, `.github/workflows/conductor-drift.yml`, or `config.yaml` produced
  mangled `original_ask`/`in_scope` fragments (e.g. `"yml CI on pull requests"`).
  Periods now only end a sentence when followed by whitespace or end of input.

### Verified

- **consuming-app dogfood + real PR gate.** Conductor's pre-commit hook and CI drift job
  were exercised on a private downstream app repo: aligned changes pass,
  out-of-scope changes soft-block, and the `intent-drift` CI job is green.

## [0.3.0-beta.3] - 2026-07-07

### Fixed

- **Broken pre-commit guidance for npm installs.** `conductor init` previously
  told users to `cp integrations/git-hooks/...`, a path that does not ship in the
  published packages. `init` now points to `conductor hook install`.

### Added

- **`conductor hook install` / `conductor-hook`.** Writes a self-contained Git
  pre-commit hook that runs the enforcement gate on staged changes and resolves
  the CLI at commit time (no dependency on the Conductor source repo). Supports
  `--with-vault-guard`, `--force`, and refuses to clobber a foreign hook.

## [0.3.0-beta.2] - 2026-07-07

### Added

- **v1 launch path.** `docs/release/v1-launch-checklist.md` (since removed from the public tree),
  [stability-policy.md](./docs/release/stability-policy.md), and
  `scripts/dogfood-app.sh` for consuming app dogfood before `1.0.0`.
- **npm package READMEs** for `@vaultcompass/conductor-{schema,core,skill,cli}` and
  keywords for registry discoverability.

### Changed

- Release workflow publishes with **`latest`** dist-tag (npm page shows current version).
- GitHub Actions integration samples use `@vaultcompass/conductor-cli@latest`.

## [0.3.0-beta.1] - 2026-07-07

### Fixed

- **`conductor init` from npm.** Default `config.yaml` is now generated from embedded
  defaults in `@vaultcompass/conductor-core` instead of reading
  `examples/conductor.config.example.yaml`, which is not shipped in published
  packages.

### Added

- **npm scope alignment.** Publishable packages now use the `@vaultcompass/*`
  scope (same org as vault-guard). GitHub org remains `vaultcompasshq`.
- **GitHub Actions release.** Tag `v*` triggers `.github/workflows/release.yml`
  for OIDC npm publish and post-publish CLI smoke.
  `--human` prints readable onboarding hints. `conductor report --with-secrets`
  appends an optional vault-guard staged scan when installed. Added offline
  lifecycle fixture tests for CI, `scripts/publish-beta.mjs`, and README npm
  install + AI session guardrails quickstart.
- **Drift handoff report.** Added `conductor report` / `conductor-report` for
  PR, CI, and agent handoffs. The report runs the gate, exits with the same
  status as `check`, and summarizes the active contract, drift score, blockers,
  acceptance criteria coverage, pivots, corrections, changed paths, signals,
  and recommended next action.
- **Rules audit.** Added `conductor rules audit` / `conductor-rules audit` to
  inspect `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursor/rules`,
  `.continue/rules`, and `.kiro/steering`. It reports loaded rules, duplicates,
  potential conflicts, stale or overbroad rules, and rules that may deserve
  critical priority.
- **Spec bridge.** Added `conductor import-spec` /
  `conductor-import-spec` to import Spec Kit or Kiro-style artifacts into an
  unfrozen Intent Contract draft. Supports auto-discovery plus explicit
  `--spec-dir`, `--requirements`, `--design`, and `--tasks` paths.
- **Path-only drift controls.** Drift scoring now derives generic source,
  manifest, API, documentation, and test signals from changed paths, so obvious
  out-of-scope source/package changes can block without requiring explicit
  `--signals`.
- **Setup doctor.** Added `conductor doctor` / `conductor-doctor` to diagnose
  local setup, active contract state, approval/freeze status, archive/index
  state, package version, and visible hook/workflow files. Supports readable
  output and `--json`.
- **Public repo validation harness.** Added
  `scripts/validate-public-repos.mjs` plus `pnpm validate:public-repos` for
  repeatable manual validation against public GitHub repositories, with optional
  markdown reports under `docs/validation/public-repos/`.
- **Optional vault-guard pairing.** `conductor doctor` now reports vault-guard
  config, binary, Git hook, and GitHub Actions references when present. Added a
  paired pre-commit sample and a paired CI sample for teams that want intent
  drift and secret scanning as independent gates.
- **Unified CLI beta package.** Added `@vaultcompass/conductor-cli` with the
  public `conductor <subcommand>` binary wrapping the existing command surface:
  `init`, `coach`, `extract`, `freeze`, `check`, `drift`, `correct`, `brief`,
  `resume`, `index`, and `pivot`. Added top-level `--help` and `--version`.
- **CI drift mode.** `conductor drift --ci` now exits `1` when the drift JSON has
  `block: true`, making lower-level drift scoring usable in GitHub Actions and
  other CI jobs.
- **Release smoke checks.** Added `pnpm release:smoke`, which packs schema,
  core, skill, and CLI tarballs locally and verifies required files plus packed
  dependency ranges.
- **Dependency audit cleanup.** Added a pnpm override for patched `esbuild` so
  `pnpm audit --audit-level low` is clean.
- **Production-readiness validation.** Added
  `docs/validation/production-readiness-2026-07-04.md`, covering unified CLI,
  resume, correction, pivot, archive, prior-contract drift, and `drift --ci`.
- **Release and CI docs.** Added a beta release checklist and a copyable GitHub
  Actions workflow sample for `conductor drift --ci`.

- **Real freeze/approval step (validation finding #2).** `conductor-extract` now
  writes an unfrozen draft only; approval is a separate `conductor-freeze`
  command that records an attributable `approval` block (approved_by /
  approved_at / method). On a TTY it shows a summary and asks to confirm;
  non-interactively it refuses unless `--approved-by <name>` is given, so an
  agent cannot self-approve. `isContractFrozen` now requires the approval
  record (not just `frozen_by: user`), closing the "hard gate" loophole.

- **Phase 3a -- Correction Log + Session Brief.** `correction_log` on the Intent
  Contract (schema + types) captures agent mistakes the user corrected as
  durable rules. `conductor-correct` records them (pending by default;
  `--acknowledge` to confirm, `--promote` to mirror into `constraints[]` as a
  `user-correction` rule the drift scorer enforces -- off by default).
  `conductor-brief` emits the minimal correct-methodology context (intent,
  scope, AC, constraints, acknowledged corrections, no failed code) to
  re-inject after a context reset. New `capture-correction` skill. Conservative
  defaults per the design spec: no auto-promote, separate from `pivot_log`,
  append-only. See `docs/superpowers/specs/2026-06-20-correction-log-and-brief.md`.
- Constraint-loader precision fix: `extractConstraintsFromMarkdown` now requires
  normative language / leading prohibitions / rules-section bullets and skips
  tables, links, and code fences (real AGENTS.md: 12 bogus rules → 4 real ones).
  Resolves validation finding #1.

- `conductor-check` CLI + `checkGate()` -- a real enforcement gate that exits
  non-zero when no frozen contract exists or staged changes drift past a
  blocking threshold (vs. advisory SKILL.md). Sample git pre-commit hook in
  `integrations/git-hooks/pre-commit.sample`.
- `packages/core/src/tokenize.ts` -- generic, domain-agnostic token matching.
- `packages/skill/tests/cli.test.ts` -- integration tests for all five CLIs
  (previously zero coverage on the skill package).
- Drift generality tests (`packages/core/tests/drift-generality.test.ts`) on a
  novel contract the scorer was never tuned against.
- GitHub Actions CI (`.github/workflows/ci.yml`): typecheck + build + test.

### Changed

- **Drift scorer rebuilt** to be project-independent. Removed the five
  fixture-specific path regexes and four hardcoded signal strings that only
  fired on the sample desktop app example. Matching now derives entirely from the
  contract's own `in_scope` / `out_of_scope` / `constraints` text, with
  in-scope-token subtraction to suppress false positives and a severity floor
  so a single out-of-scope or critical-constraint hit can block. `--signals`
  is now documented as open-vocabulary free text.
- Root `pnpm test` now builds first (skill CLI tests run the compiled `dist/`).
- GitHub Actions integration docs now mark package-install workflow samples as
  post-publish templates until `@vaultcompass/conductor-cli` is available on
  npm.
- Constraint loading now deduplicates identical rules across loaded files and
  keeps the highest priority copy.
- Public repo validation now defaults to 8 repositories and checks both
  explicit-signal drift and path-only source/package drift.

### Fixed

- Prohibition lists such as "Do not change source code, package metadata, or
  runtime behavior" now expand into separate out-of-scope items, so path-only
  manifest changes have a contract item to match.
- Prohibition clauses such as "Do not add new API endpoints" no longer leak
  into `in_scope`, and overlapping prohibition matches are deduped in
  `out_of_scope`. This fixes a validation case where prior-contract drift was
  masked by in-scope token subtraction.
- Corrected test-count claims across README / NEXT / AGENTS (was "29"/"14",
  actual is 39: schema 3 + core 22 + skill 8 + examples 6).
- Tightened README multi-model / downstream pipeline language to reflect that those
  integrations are design-stage, not shipped.

## [0.2.0-beta] - 2026-06-17

### Added

- `@vaultcompass/conductor-skill` -- Superpowers skills (`intent-contract`, `prompt-coach`, `drift-guard`)
- Helper CLIs: `conductor-coach`, `conductor-extract`, `conductor-drift`, `conductor-init`
- Root scripts: `pnpm conductor:coach`, `conductor:extract`, `conductor:drift`, `conductor:init`, `conductor:install-skills`
- Core runtime: `extract.ts`, `constraints.ts` (incl. `.cursor/rules`), `config.ts`, `init.ts`, `drift-log.ts`
- `.conductor/` directory spec -- `docs/schemas/directory-layout.md`
- Phase 2 validation retrospective -- `docs/validation/phase2-retrospective.md`
- Example contract `examples/intent-contracts/conductor-phase2.yaml`
- `integrations/superpowers/install-skills.sh`

### Changed

- Drift scorer: configurable thresholds, CLI path detection, keyword matching, critical hard-block at 86+

### Tests

- 29 passing (18 core + 3 schema + 6 examples)

## [0.1.0-alpha] - 2026-06-17

### Added

- `@vaultcompass/conductor-schema` package -- Intent Contract JSON Schema v1.0.0 with Ajv validation
- `@vaultcompass/conductor-core` package -- prompt coach and drift scoring engines
- 5 example intent contracts in `examples/intent-contracts/`
- sample desktop app retrospective exit gate (drift score 83)
- Phase 1 implementation plan (`docs/superpowers/plans/2026-06-17-conductor-phase1.md`)
- GitHub repository: https://github.com/vaultcompasshq/conductor
- Brainstorming session and design documentation (2026-06-17)
- Competitive analysis and repo strategy
- 14-week implementation roadmap
- Integration guides: Superpowers, downstream pipelines, Cursor

## [0.0.0] - 2026-06-17

- Repository initialized -- design phase only
