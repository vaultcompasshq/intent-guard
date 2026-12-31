# intent-guard

intent-guard fails a commit or pull request that touches files outside the
task you approved. You write the task down once ("Add CSV export. Do not touch
billing."), freeze it as a contract, and the gate checks every later change
against it: an edit to a protected path is blocked, and drift out of scope is
reported against a threshold. It reads which files a change touched, not what changed inside them: the
staged paths before a commit, or the paths a branch has changed since it
forked, together with any free-text signals and the latest user message the
caller chooses to pass in.

See it run: [conductor-proof pull request
11](https://github.com/vaultcompasshq/conductor-proof/pull/11) is an edit to a
path the contract protects. An ordinary job passes it; the gate fails it.

The package is **`@vaultcompass/intent-guard`**. It installs globally with
`npm install -g @vaultcompass/intent-guard`, as the Quickstart below does, or
per project with `npm install --save-dev @vaultcompass/intent-guard` (or
`pnpm add -D @vaultcompass/intent-guard`) and then runs as `npx intent-guard`. An unrelated package named
`intentguard` also exists on npm; it is a different project and has nothing to
do with this one, so install the scoped name.

Two kinds of finding come out of the gate. The first is drift: the change has
moved outside what the contract put in scope, into something it put out of
scope, or across a constraint the contract recorded. A constraint finding is
advisory and leaves the exit code alone when its source is a prose rules file
(`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, cursor rules, Continue rules, Kiro
steering); only a `user-stated`
constraint, or one added with `intent-guard correct --promote`, can block.
The second is the change
budget, an optional block on the contract that is evaluated from paths alone,
offline and without a model: a path matching `protected_paths` is a hard
block, and a path outside `allowed_paths`, a changed-file count over
`max_files`, or an edit to a [listed manifest or lockfile](docs/cli-reference.md#dependency-files) when
`allow_new_dependencies` is false are soft blocks. A missing or unapproved
contract fails too, because a gate with nothing to check against is not a
gate that passed. A budget block does not appear on a contract by itself:
`intent-guard extract --protected-path <glob>` (repeatable; the supported
wildcards are `*`, `**` and `?` only, see
[Glob syntax](docs/cli-reference.md#glob-syntax)) adds
`protected_paths` to the draft, `intent-guard import-spec` can pull a full
budget block from a fenced yaml block in a superpowers spec, and otherwise the
drafted contract is hand-edited before `intent-guard freeze`. Both `extract`
and `import-spec` print the paths an ask names as suggested `allowed_paths`
globs; a suggestion is never written into the draft.

For out_of_scope items, drift prefers path matches to file-name keywords:
when a keyword inside a changed file's name ("sync" in `SyncStatus.tsx`) is
the only evidence, the finding is reported as possible and not counted. Any
other evidence (a directory, a path the item writes out, a word naming the
file exactly, such as `Dockerfile` or `.env.local`) keeps the full strength,
subject to the next rule. Constraints are never demoted for a file name.

For constraints and out_of_scope items alike, a match that rests on one word
found only as part of a longer one (`auth` in "authentication") does not block
when the rule has a second word that counts: "Do not change the authentication
backends" against `auth/hashers.py`. A passing `check` prints a `lowered:`
line naming the rule and the path, and the JSON finding carries
`lowered_loose_word`. Negations ("cannot", "isn't", "wont"), common action
words ("modify", "remove") and generic nouns ("flow", "logic") do not count,
so "Do not modify authentication", "Authentication cannot change" and
"Authentication will not change" still block there. A path word that is the
rule word less a short ending counts in full (`lock` in "lockfile"), and a
regular plural is treated as its singular ("lockfiles"). The exact lists are
under "Which words match" in
[the drift rules](docs/cli-reference.md#unified-intent-guard).

Any other second word counts, whether or not it names a second thing, a filler
noun such as "component" included. These rules no longer block on a loose
match; use `protected_paths` to block on the directory whatever the wording:

- against `src/auth/session.ts`: "Do not change payments or authentication",
  "Do not migrate authentication", "Do not rename authentication", "Protect
  authentication", "Authentication is frozen", "Do not change the
  authentication service" (or "middleware", or "component"), "Do not change
  AuthenticationProvider";
- against `src/auth/policy.ts`: "Do not change authorization rules";
- against `src/admin/users.ts`: "Do not change the administration panel";
- against `src/crypto/aes.ts`: "Do not change the cryptography primitives";
- against `infra/main.tf`: "Do not change infrastructure settings";
- against `deploy/prod/values.yaml`: "Do not change production secrets";
- against `src/repo/a.ts`: "Do not change the repository settings".

The hook and the Action pass no signals, so there a path is the only
evidence. See [the drift rules](docs/cli-reference.md#unified-intent-guard).

What it does not do is read the diff. It sees which files a change touched,
never what changed inside them, so work that stays within the approved paths
and does something the contract never sanctioned reads as clean. That is the
real gap in this design. The `--signals` and `--message` flags soften it
rather than close it: they are free text supplied by whatever is calling the
gate, so they are only as honest as the caller. intent-guard does not plan,
write code, or review it either. `intent-guard import-spec` imports Spec Kit,
Kiro, and superpowers artifacts as a draft contract, reading only their
labelled Scope, Out of scope, Non-goals, Requirements, Constraints and
acceptance sections (a spec with none yields an empty draft and a warning),
and the contract itself is plain YAML any model can read. See
[integrations/](./integrations).

```
User conversation
        |
   intent-guard layer    intent contract, drift guard
        |
   Coding assistants     planning, TDD, build, review
        |
   Shipped product
```

## Start here

| Doc | Purpose |
|-----|---------|
| [docs/cli-reference.md](./docs/cli-reference.md) | Every command and flag |
| [docs/schemas/intent-contract.example.md](./docs/schemas/intent-contract.example.md) | What a contract looks like |
| [docs/schemas/directory-layout.md](./docs/schemas/directory-layout.md) | What the tool writes, and where |
| [integrations/](./integrations) | Hooks for Claude Code, Cursor, Codex, and CI |
| [docs/release/stability-policy.md](./docs/release/stability-policy.md) | What a version number promises |
| [AGENTS.md](./AGENTS.md) | Rules for agents working in this repository |

## How it compares

| Tool | What it does | How intent-guard differs |
|------|--------------|--------------------------|
| CODEOWNERS | Names who must review a change to a path. | It does not know what the task was, so it cannot say whether a path was in scope for this change. intent-guard checks the paths against the task you approved, and a CODEOWNERS entry for `.intent-guard/**` can protect the contract itself. |
| Path-filtered required checks | Run a job when files matching a pattern change. | The patterns are fixed in the workflow and the same for every change. A contract is written per task and frozen. |
| Spec Kit, Kiro | Help you write the spec. | They do not check later changes against it. `intent-guard import-spec` reads their output as a draft contract, and the gate enforces it at commit and on the pull request. |

It does not plan, write code or review it, and it does not read the diff, so
it is a complement to those, not a replacement.

## Quickstart

### Install (npm)

```bash
npm install -g @vaultcompass/intent-guard

intent-guard init --project .
intent-guard extract --project . --text "Add CSV export. Do not add new API endpoints."
intent-guard freeze --project . --approved-by "<you>"
intent-guard check --project . --staged
```

Install the pre-commit gate (and optionally pair [vault-guard](https://www.npmjs.com/package/@vaultcompass/vault-guard) secret scanning):

```bash
intent-guard hook install --project . --with-vault-guard
```

This writes a self-contained `.git/hooks/pre-commit`; drop `--with-vault-guard` for intent-only enforcement.

### AI session guardrails

intent-guard and vault-guard are independent gates for the same workflow:

| Gate | Tool | Blocks |
|------|------|--------|
| Intent drift | `intent-guard check --staged` | Work outside the approved contract |
| Secret leakage | `vault-guard scan --staged` | Credentials in staged files |

Use `intent-guard doctor` to verify setup, `intent-guard report --staged` for PR/agent handoffs, and `intent-guard report --staged --with-secrets` when vault-guard is installed.

### Checking a pull request

On CI, pass `--trust-base` as well as `--base`. The
[GitHub Action](#github-action) below passes both for you and is the shape to
reach for first. If you cannot use it (another CI system, or a workflow that
must run the steps itself), this is the core of what it runs. It leaves out the
Action's input checks, its npm version floor and its `npm audit signatures`
step; [action.yml](./action.yml) is the full version.

```yaml
- uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
  with:
    fetch-depth: 0
# Install outside the checkout, at an exact version, with no install scripts,
# so a .npmrc or a node_modules the pull request carries cannot choose which
# program judges it. Never npx or pnpm dlx from inside the checkout.
- name: Install intent-guard
  working-directory: ${{ runner.temp }}
  run: npm install -g --ignore-scripts --prefix "$RUNNER_TEMP/ig" @vaultcompass/intent-guard@1.15.0
# The base branch name goes through env, never into the script text.
- name: Check the pull request
  working-directory: ${{ runner.temp }}
  env:
    BASE_REF: ${{ github.base_ref }}
  run: |
    "$RUNNER_TEMP/ig/bin/intent-guard" check --project "$GITHUB_WORKSPACE" \
      --base "refs/remotes/origin/$BASE_REF" \
      --trust-base "refs/remotes/origin/$BASE_REF"
```

The binary is called by absolute path: a bare `intent-guard` is looked up on
`PATH`, and a step that put the checkout's `node_modules/.bin` there first would
hand the choice back to the head. The `bin/` layout is the Linux and macOS one.

`--base` says which paths are judged. `--trust-base` says where the rules come
from: the contract, the config and the contracts archive are read from the base
ref, so a pull request cannot widen its own contract, delete its protected
paths, or write its own approval and have the gate agree. A control input the
branch changed is reported as a proposal and ignored for the run, and a
contract change that also grants itself a new approval is refused as
self-approval, as is one that turns the contract path into a symlink or deletes
it. Pass the base branch, not `github.sha`: on a `pull_request` event that SHA
is the merge commit, and a trust base that resolves to the head commit, or to a
different commit carrying an identical tree, is refused with exit 2 rather than
quietly putting the boundary back where it started.

Both flags take the same names, and each is resolved once, to a commit id. Pass
a full ref name (`refs/remotes/origin/main`) or a full commit id. A short name
such as `origin/main` works while it is one branch and no tag has the same name.
`HEAD` is accepted, usually with a parent step (`HEAD~1`); alone, only for
`--base` without `--trust-base`.
A bare tag name, a shortened commit id, `FETCH_HEAD`, `@{u}`, an `origin/x` that
is only a local branch, and an `origin/HEAD` that is not a symbolic ref are
refused with exit 2 and a line that says what to pass. On a disk that ignores case, as macOS
disks do by default, pass a full commit id. The full list is in
[How a base is named](./docs/cli-reference.md#how-a-base-is-named).

For the pre-commit hook and a local run, behaviour is unchanged **except** that
a control input which is not a regular file at the path it is named at is now
refused everywhere: a symlinked contract, a symlinked `.intent-guard` directory,
or a symlinked `config.yaml`. Following any of those lets the files this gate
trusts live outside the path a reviewer reads, and lets a later edit to a link
target change them without the control path appearing in any diff. If your setup
links the state directory somewhere else, put the real directory back.

**Put the workflow itself on the protected side.** For a same-repo
`pull_request` event GitHub runs the workflow file from the pull request head,
so the job above is as editable as any other file in the branch until you
arrange otherwise: require the check by name in branch protection, or move the
gate into a reusable workflow held on a protected ref and call it with `uses:`.
Nothing in this tool can detect a job that a pull request deleted, so this is a
repository-configuration step you have to take, not one the flag takes for you.

**A genuine re-freeze on a branch trips the refusal, by design.** `freeze`
writes a new approval, and from the base ref that is indistinguishable from a
forged one. The way through is to land the contract change on the base branch
first, in its own reviewed pull request, or to set up the human-approval
tightening described below. Until then the branch shows drift against the old
contract, which is the honest description of work outside the scope anyone has
approved.

**Optional tightening: require a human approval too.** This is not a feature of
this tool and there is no flag for it. It is a way of configuring your own
repository, described here because it composes with the flag above. Base-ref
judgment is the floor and is not a setting. A team with reviewers can
additionally require that a contract change carry a human approval before it
takes effect on merge, using GitHub's own controls: a required pull-request
review, or a CODEOWNERS entry for `.intent-guard/**` plus branch protection that
requires code-owner review. Those live on the protected base side; never put such
a switch in the in-repo config, because a mode switch stored in a file the pull
request can edit is one the pull request sets to whichever mode is weaker, so a
knob that can only tighten is safe to offer and a knob that can loosen is the
vulnerability wearing a settings label. See
[docs/cli-reference.md](./docs/cli-reference.md) for the full behaviour.

### GitHub Action

The workflow above written out, with both refs decided from the event. This is
the recommended shape: a repository that uses it cannot forget `--trust-base`,
because the action passes it whether or not the workflow says anything.

```yaml
name: intent-guard
on: pull_request

jobs:
  intent:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0        # required: the base branch has to be present
      - uses: vaultcompasshq/intent-guard@59720db2dc96153999071599898e9c210a897def # v1.13.1
```

No `version` input, because the default is the scanner this action tag shipped
with. The action tag and the installed package can be separate numbers, as
they were briefly at 1.5.3, an action-only tag that moved the workflow file
without publishing new packages. `vaultcompasshq/intent-guard@v1.13.1` installs
`@vaultcompass/intent-guard@1.13.1`: this release moved both together. Read the
tag as which workflow step you pinned, and check the `version` input default
below for which package version that tag actually installs.

The action passes a commit id for both flags, not a branch name: the commit
GitHub merged the pull request onto when that merge is what is checked out (the
default on `pull_request`), and otherwise the base commit the event names. The log
shows the branch name beside it. A branch in the checkout never chooses it. The
base branch can move on after that. If the contract, `config.yaml` or the
contracts archive (in `.intent-guard/` or the older `.conductor/`) differs
between that commit and the base branch in the checkout, the step exits 2 and
asks for the branch to be updated. **An open pull request therefore goes red when
the intent-guard rules on its base branch change, until it is updated from that
branch.** Other changes on the base branch do not affect it.

The checkout has to contain the pull request: its head commit has to be the
commit checked out, a parent of it, or in its history. Otherwise there is nothing
to judge and the step exits 2. That is the case with the default checkout on
`pull_request_target`, which is the base branch.

Use the default merge checkout. With the pull request's head checked out instead,
the base commit the event names can be older than the base branch the head was
last merged with, and the run then counts changes of the base branch as the pull
request's.

An explicit `base` or `trust-base` input is only as good as the remote it was
fetched from. When the workflow checks out a fork, `origin` is the fork, and
`refs/remotes/origin/main` is a branch the author of the pull request controls.

When a pull request is retargeted to another base branch, GitHub does not run the
check again unless the workflow lists `edited` in its `pull_request` types
(`types: [opened, synchronize, reopened, edited]`).

`fetch-depth: 0` is not optional on a pull request. The action needs the base
commit and the base branch, which the default shallow checkout does not fetch,
and without it intent-guard exits 2 and the job fails rather than falling back to
judging the head against itself. A shallow checkout that does have the base is
exit 2 as well when both flags are given, because the merge base may be missing
from it.

With `--trust-base`, a project that is a submodule, or that is reached through a
symlink inside the checkout, is refused with exit 2. A checkout below the
workspace root (`actions/checkout` with `path: src`, then `project: src`) is fine,
also when another checkout is at the root: the repository the project is in has to
be the one that contains the pull request. On an event with no pull request and a
`trust-base` input, the action refuses a `project` in a repository nested in
another one.

**On every event, `version` may not be below `1.14.0`.** 1.14.0 is the first
gate with the checks this action relies on: the closed list of names a base may
be given, each resolved once to a commit id, and the check that the project
directory is the one that was named. An older gate chosen through the `version`
input would run without them, on a push or a schedule as much as on a pull
request, so the validate step refuses it and nothing is run. On a pull request
the bar is higher, as before: `version` may not be below the gate this action
tag ships. The floor is a second constant in `action.yml` and does not move with
each release. What it costs: a workflow that sets `version` below `1.14.0` and
moves to this action tag fails at the validate step on every event, where it
used to fail only on a pull request. The refusal names both numbers and says why.
**Remove the `version` input, or raise it to `1.14.0` or newer.** A workflow
that stays on an older action tag is not changed by this.

The install step refuses npm older than **10.5.2**. Below that floor
`npm audit signatures` reports a clean install of these packages as tampered,
because the client's own bundled keys are stale. A major-only Node 22 is not
enough: **Node 22.0.0 ships npm 10.5.1**. Node **20.13.0** and later, and
22.1.0 and later, carry a usable npm. The step checks the client it actually
found and names that version when it refuses.

The action installs `@vaultcompass/intent-guard` from the registry into a prefix
under the runner temp and calls that copy by absolute path. It never runs the
checkout's own `node_modules`, and never starts npm with the checkout as its
working directory, so neither a committed `.npmrc` nor a package the head's
lockfile put in `node_modules` can decide which program does the judging. What
that does not cover is the workflow file itself, which a pull request can edit
like any other CI step; branch protection on the base branch, with review
required for `.github/workflows/**`, is the control for that.

**Linux and macOS runners.** The action calls the installed binary at
`<prefix>/bin/intent-guard`, which is where a global npm install puts its shims
on those two. Windows puts them in the prefix directory itself, so the path
would not exist and the job would fail as could-not-run with a message about the
binary rather than about the change. Run this on `ubuntu-latest` or
`macos-latest`.

| Input | Default | What it does |
|-------|---------|--------------|
| `version` | `1.15.0` | Exact version of `@vaultcompass/intent-guard` to install: three dot-separated numbers with no leading zeros, nothing else (the exact pattern is in `action.yml`). A dist-tag is refused: with one, the program judging a pull request is whichever the registry served that morning. So is anything npm would read as a path rather than a version, such as a value starting with `.` or ending in `.tgz`. A value below `1.14.0` is refused on every event, and on a pull request a value below this default is. |
| `project` | `.` | Project root, relative to the workspace. No `..`, no absolute path, no leading `-`. |
| `base` | *(from the event)* | Ref the changed paths are measured against. A full ref name or a full commit id; see [How a base is named](docs/cli-reference.md#how-a-base-is-named). On a `pull_request` event, the base commit, by id. It decides which paths are judged, never where the rules are read from; the action warns on a run that has one and no trust base. |
| `paths` | *(empty)* | Explicit comma-separated paths instead of, or as well as, `base`. One line: a newline in the value is refused rather than read as another separator. |
| `trust-base` | *(from the event)* | Ref the contract, config and contracts archive are read from. Named the same way as `base`. On a `pull_request` event, the same commit. An explicit value redirects pull-request mode; there is no value that turns it off, and `off` is refused. |
| `require-frozen` | `true` | `false` stops a missing or unfrozen contract from blocking. With no contract at all, the action reports that nothing was checked instead of blocking (`intent-guard: skipped, nothing was checked`) and exits 0; an unfrozen contract is still scored. |
| `json-output` | *(empty)* | Write the JSON result to this path and expose it as the `result-file` output. Left empty, the verdict is plain text in the job log. Not under `.github/`, which holds the files that decide how this gate runs. |

Outputs are `exit-code` (intent-guard's own: 0 pass, 1 blocked, 2 could not run)
and `result-file`, which is set only when a JSON file was asked for and
something was written to it. Any other exit code means the gate never ran at
all, and the job fails with 2 and a message saying so rather than reporting a
verdict nobody produced.

`exit-code` has a fourth value: **empty**, when the run step never reached its
output lines, which is what a rejected input or a failed install looks like from
outside. The job still fails (the report step reads an empty code as
could-not-run and exits 2), but a workflow that branches on this output should
treat empty as could-not-run too, rather than as a pass it did not get.

Off a `pull_request` event there is no ref to decide `base` from, so set `base`
or `paths` yourself. The action refuses a run that names neither rather than
running the gate on an empty path set, which would pass every time.

**There is no SARIF and nothing is uploaded to code scanning.** intent-guard
reports one verdict about a change set rather than per-file findings with line
numbers, so there is nothing for the security tab to show that the job's own
pass or fail does not already say. The verdict and its reasons are in the job
log, under the run step; `json-output` is there for a workflow that wants to
post them somewhere itself.

To run this gate alongside dep-guard and vault-guard in a single job, use
[the conductor action](https://github.com/vaultcompasshq/conductor) instead,
which installs and runs all three, and can also run gitleaks and
osv-scanner beside them from your own install step.

### Develop from source

```bash
pnpm install
pnpm build
pnpm intent-guard -- init --project .
pnpm intent-guard -- doctor --project .
pnpm intent-guard -- extract --project . --text "Add CSV export. Do not add new API endpoints. Verify the file downloads."
pnpm intent-guard -- import-spec --project . --from kiro --spec-dir .kiro/specs/export
pnpm intent-guard -- import-spec --project . --from superpowers   # docs/superpowers spec + plan
pnpm intent-guard -- freeze --project . --approved-by "<name>"
pnpm intent-guard -- check --project . --staged
pnpm intent-guard -- report --project . --staged
pnpm intent-guard -- rules audit --project .
```

## Status

**Version:** `1.15.0`: stable CLI/API on npm (`@vaultcompass/intent-guard*`); see [docs/release/stability-policy.md](./docs/release/stability-policy.md)  
**Repository:** https://github.com/vaultcompasshq/intent-guard (public, MIT)

**Packages:** `packages/schema` · `packages/core` · `packages/skill` · `packages/cli`

## Packages

```
intent-guard/
├── packages/
│   ├── schema/          # @vaultcompass/intent-guard-schema
│   ├── core/            # @vaultcompass/intent-guard-core incl. history/index
│   ├── skill/           # Superpowers skills + per-command CLIs
│   └── cli/             # unified intent-guard binary
├── integrations/
│   ├── superpowers/     # skills + install script
│   ├── git-hooks/       # pre-commit gate samples
│   ├── hooks/           # shared lifecycle hook scripts
│   ├── codex/           # Codex hooks.json sample
│   ├── claude-code/     # Claude Code settings sample
│   ├── github-actions/  # drift CI and optional vault-guard workflow samples
│   ├── cursor/          # Cursor rule + git hook setup
│   └── downstream-pipeline/  # design notes
└── docs/
```

The enforcement gate (`intent-guard check`, or `intent-guard-check`) returns a non-zero exit code when no
frozen contract exists or staged changes drift past a blocking threshold: the
one place intent-guard *enforces* rather than *suggests*. Install it with
`intent-guard hook install` (add `--with-vault-guard` to pair secret scanning), or
wire the sample hooks
([pre-commit.sample](./integrations/git-hooks/pre-commit.sample),
[vault-guard hook](./integrations/git-hooks/pre-commit-with-vault-guard.sample))
or a CI step from a source checkout.

The agent lifecycle hooks in [integrations/hooks/](./integrations/hooks) need
`intent-guard-check` 1.8.1 or newer on `PATH` (confirm with
`intent-guard-check --version`). That binary belongs to
`@vaultcompass/intent-guard-skill`: a global `npm install -g
@vaultcompass/intent-guard` links only `intent-guard`, so install
`@vaultcompass/intent-guard-skill` globally too at the same version. The hook does not check the gate's version,
and with an older gate its result is not valid, because it leaves committed
and staged changes to the gate's own listing and an older gate lists fewer
kinds of change. On git 2.31 or newer, replace refs are disabled for every git
call the hook and the CLI make; on an older git only the environment variable
applies, which repository configuration can override, so git 2.31 or newer is
required for that protection. See the [hook README](./integrations/hooks/README.md).

## Part of the Vault & Compass guardrails

<!-- guardrails-family: shared block, keep it identical in dep-guard, vault-guard, intent-guard and conductor -->
The Vault & Compass guardrails are three gates over an AI-assisted coding
session, plus an optional umbrella: [dep-guard](https://www.npmjs.com/package/@vaultcompass/dep-guard)
checks what comes in (hallucinated package names, typosquats, tampered
lockfile entries),
[vault-guard](https://www.npmjs.com/package/@vaultcompass/vault-guard) checks
what goes out (credentials about to be committed), and
[intent-guard](https://www.npmjs.com/package/@vaultcompass/intent-guard)
checks the change against what was approved (drift from a frozen intent
contract, and change budgets). Each one installs, configures and runs on its
own;
[conductor](https://www.npmjs.com/package/@vaultcompass/conductor) is the
optional umbrella that runs them from one policy file, one hook and one
report, beside two scanners you install yourself:
[gitleaks](https://github.com/gitleaks/gitleaks) for secrets anywhere in git
history and [osv-scanner](https://github.com/google/osv-scanner) for known
vulnerabilities. conductor scans nothing itself and installs nothing that
is not its own.
<!-- /guardrails-family -->

## Development

```bash
pnpm install
pnpm test      # builds first, then schema + core + skill + cli + examples/integrations
pnpm dogfood:cursor-hooks   # Cursor rule + hook install pass/fail fixture
pnpm dogfood:claude-hooks   # Claude Code SessionStart/Stop lifecycle fixture
pnpm build
pnpm dogfood:local --compare   # built CLI against a recorded corpus of real path sets
pnpm release:smoke
pnpm validate:public-repos
pnpm intent-guard:install-skills   # copy skills to ~/.cursor/skills
```

`validate:public-repos` clones eight public repositories and runs the full
lifecycle against each. It measures layout compatibility, not drift-detection
accuracy: a pass means the CLI produced the expected verdicts on three
synthetic probes whose answers follow from the file path alone. It does not
measure whether drift detection is right on a real change, and identical rows
across the eight repositories are the expected shape of a good result rather
than eight independent confirmations. The generated report opens with the same
warning.

### Session lifecycle (CLIs)

```bash
pnpm intent-guard -- extract --project . --text "the ask"   # 1. draft (unfrozen)
pnpm intent-guard -- import-spec --project . --from auto    # optional spec import
pnpm intent-guard -- freeze  --project . --approved-by me   # 2. approve
pnpm intent-guard -- doctor  --project .                    # 3. diagnose setup
pnpm intent-guard -- check   --project . --staged           # 4. gate (exit 1 = blocked)
pnpm intent-guard -- report  --project . --staged           # PR/CI handoff
pnpm intent-guard -- rules   audit --project .              # project-rule hygiene
pnpm intent-guard -- pivot   --project . --change "..." --acknowledge
pnpm intent-guard -- correct --project . --wrong "..." --right "..." --rule "..." --acknowledge
pnpm intent-guard -- brief   --project .                    # clean re-injectable context
pnpm intent-guard -- resume  --project .                    # brief + recent history
```

Full flags: [docs/cli-reference.md](./docs/cli-reference.md).
The gate
(`intent-guard check`, or `intent-guard-check`) is the one place intent-guard
*enforces* rather than *suggests*:
wire it via [integrations/git-hooks/pre-commit.sample](./integrations/git-hooks/pre-commit.sample)
locally, and the [GitHub Action](#github-action) on CI
([workflow samples](./integrations/github-actions) if you would rather write the
steps out yourself).
Use [pre-commit-with-vault-guard.sample](./integrations/git-hooks/pre-commit-with-vault-guard.sample)
or [conductor-vault-guard-ci.yml.sample](./integrations/github-actions/conductor-vault-guard-ci.yml.sample)
when you want a separate secret-scanning gate beside intent-guard.

## Upgrading from Conductor 1.1.0

**Renamed in 1.2.0.** This project shipped as **Conductor** through 1.1.0. The
npm packages are now `@vaultcompass/intent-guard`,
`@vaultcompass/intent-guard-core`, `@vaultcompass/intent-guard-schema`, and
`@vaultcompass/intent-guard-skill`; the binary is `intent-guard`, and the
per-command binaries are `intent-guard-check`, `intent-guard-report`, and so
on. The old binary names are gone in this release, so a pre-commit hook or
agent hook that still calls `conductor-check` needs updating: re-run
`intent-guard hook install`.

**State directory renamed in 1.3.0.** Per-project state now lives in
`.intent-guard/`, not `.conductor/`. The old name belongs to a different
product in this family, which writes `.guardrails.yaml` and `.guardrails/`
into the same repositories, and two similarly named directories from two
tools is a trap. An existing `.conductor/` is read as-is with a notice, and
renamed to `.intent-guard/` on the first write. If both directories exist,
every command fails closed rather than guessing which one is current. Use
`@vaultcompass/conductor` 0.2.3 or later alongside it: 0.2.2 reads the old
path, and the intent gate goes quiet instead of failing.

The steps:

1. Replace the dependency: `npm uninstall @vaultcompass/conductor-cli` then
   `npm install -D @vaultcompass/intent-guard`. Same for `-core`, `-schema`, and
   `-skill` if you depend on them directly.
2. Update import specifiers from `@vaultcompass/conductor-*` to
   `@vaultcompass/intent-guard-*`. The exported API is unchanged.
3. Re-run `intent-guard hook install --project .` so the generated pre-commit
   hook calls the new binary. The old hook calls `conductor-check`, which no
   longer exists, and the hook is fail-closed, so it will refuse commits until
   you do this. Add `--force` if the hook was hand-edited.
4. Update any CI step, agent hook, or script that calls `conductor` or a
   `conductor-*` binary.
5. On 1.3.0, move project state from `.conductor/` to `.intent-guard/`. Run
   `git mv .conductor .intent-guard` yourself, or let the tool rename it on its
   next write. **If the tool renamed it, stage the rename before committing:**
   `git add -A .intent-guard .conductor`. Git did not see the rename happen, so
   until it is staged `git status` shows the contract deleted and a new
   untracked directory, and a `git commit -a` commits the deletion on its own.
   Then update the `.gitignore` entry and any script or CI step that names the
   old directory.

The name `conductor` is now used by a different product in this family, so pin
`@vaultcompass/intent-guard` rather than assuming the old name still points at
this tool.

## Project state directory

Per-project state lives in `.intent-guard/` at the root of the repository being
governed:

| Path | What it is |
|------|------------|
| `.intent-guard/intent-contract.yaml` | the active contract, and the frozen contract other tools read |
| `.intent-guard/contracts/` | archived frozen contracts, one file per contract id |
| `.intent-guard/config.yaml` | drift thresholds and coach settings |
| `.intent-guard/index.md` | the generated memory index |
| `.intent-guard/drift-log.jsonl` | append-only drift events |

Commit the directory so contracts are reviewable in pull requests, and ignore
`.intent-guard/drift-log.jsonl`, which is local noise. Before 1.3.0 the
directory was named `.conductor/`; if a `.gitignore` still names it, update the
entry. If the tool did the rename for you, stage it with
`git add -A .intent-guard .conductor` so git records one rename rather than a
delete plus an untracked directory.

Anything reading the frozen contract by path (a CI step, another tool) should
read `.intent-guard/intent-contract.yaml`. The pre-1.3.0 path was
`.conductor/intent-contract.yaml`.

## The old package name

This project was formerly published as `@vaultcompass/conductor-cli`. If you
still depend on the old package name, see [Upgrading from Conductor
1.1.0](#upgrading-from-conductor-110).

## Origin

intent-guard grew out of repeated intent-drift failures in AI-assisted development workflows: vague prompts expanded scope, long sessions lost the original request, and reviews caught implementation quality more reliably than direction.

Adopter feedback is a row in [FINDINGS.md](FINDINGS.md). How to change this repository is in [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT, see [LICENSE](./LICENSE). Built by [Vault & Compass](https://vaultcompass.io).
