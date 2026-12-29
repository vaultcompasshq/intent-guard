# Contributing to Conductor

**Status:** Design phase -- implementation contributions open after spec approval.

---

## Before you start

Intent Guard is published and in use, so changes land against a working tool
rather than a design under review. Read [docs/cli-reference.md](./docs/cli-reference.md)
for the surface you are changing and [docs/release/stability-policy.md](./docs/release/stability-policy.md)
for what a version number promises, since some of that surface is a contract
and cannot change without a major release. Cross-cutting action and hygiene
claims, each tied to named code and tests, are in
[docs/INVARIANTS.md](./docs/INVARIANTS.md).

Open an issue before a large change. A small fix can go straight to a pull
request.

---

## Design feedback

Open a GitHub issue (once remote exists) or comment on the spec with:

- `approve` / `changes: ...`
- Answers to open questions in `04-open-questions.md`

---

## Code standards (when implementation starts)

- TypeScript for `packages/*`
- JSON Schema is source of truth for Intent Contract
- Tests required for schema validation and drift rubric
- No secrets in repo
- Synthetic examples only in `examples/`

---

## Dogfooding a local change

Before a pull request that touches matching or scoring, compare the verdicts
of your tree with the recorded ones:

```bash
pnpm build
pnpm dogfood:local --compare          # exit 1 and a per-case difference on any change
pnpm dogfood:local                    # print the verdicts only
pnpm dogfood:local --write-baseline   # record the new verdicts, after reading the difference
```

It runs `check --paths` from `packages/cli/dist` over the contracts and
changed-path sets in `scripts/dogfood-local/corpus`, and compares with
`scripts/dogfood-local/baseline.json`. It refuses to run when the build is
missing or older than the source. The script installs nothing, makes no network
call and only reads the corpus; the CLI runs in a throwaway directory. (pnpm
itself may check or update `node_modules` before any `pnpm` script, depending
on its version. `node scripts/dogfood-local.mjs` is the same run without pnpm.)

Most cases are the changed paths of a real public commit, named in the case,
under a contract written for this corpus. Those with `"kind": "synthetic"` are
hand-written edges. Each path set says what a person reading the contract would
expect. A run that disagrees lists it under "Not what the case expects of the
tool" and still exits 0.

The disagreements listed today are recorded ones: the case expected otherwise,
its note says why the tool answers as it does, and most of them follow the
scoring rules in [docs/cli-reference.md](./docs/cli-reference.md). A
disagreement that is new after an edit is a possible regression. Explain it
before writing the baseline again, and do not change a contract or an
expectation to make it go away.

What it does not cover: anything but `check --paths`. `--staged`, `--base` and
`--trust-base`, `init`, `extract`, `freeze`, the hooks and the published
package are not exercised. `dogfood:cursor-hooks`, `dogfood:claude-hooks`,
`dogfood:budget` and `dogfood:app` cover the hooks, staged changes in cloned
repositories, and the package installed from the registry. The comparison is
not part of `pnpm test` or CI, so a change that moves a verdict on purpose
updates the baseline in the same pull request.

---

## Pinning the guardrail gates

The `guardrails` job in `.github/workflows/ci.yml` installs nothing before
the conductor action, so CI runs the gates the action installs at its own
pins. The `@vaultcompass/*` gate devDependencies in `package.json` are what
the local hook runs, and on a push run the action would prefer them in
`node_modules/.bin` over its own installs if a dependency install ever ran
first in that job, so keep them equal to the pins. Every pull request
that moves a gate pin (the conductor action pin and its `intent-guard-version`
input in `.github/workflows/ci.yml`, which carry the dep-guard and vault-guard
defaults) moves the matching devDependency in the same change, conductor,
dep-guard, vault-guard and intent-guard alike. A test in
`examples/validate-integrations.test.ts` enforces this for intent-guard only.
The conductor, dep-guard and vault-guard devDependencies have no test,
because their pins live in the conductor action's defaults rather than in
this repository: at each pin pull request the author checks them by hand
against the defaults of the conductor action version being pinned, and the
reviewer confirms it. The runtime control is conductor's own version-skew
check, which reports a resolved gate version that differs from the action's
pin: conductor 0.12.0 warns, and from conductor 0.13.0 a skew is a
could-not-run (exit 2) under the Action.

---

## Public repo hygiene

Conductor is **public OSS**. Never commit names, paths, or context from other Vault &
Compass products, private monorepos, or internal portfolio work. Two gates enforce
that, and a pull request runs both.

**Do not put in committed files** (including tests, fixtures, changelogs, comments):

- Other product or venture codenames (internal app/repo names)
- Paths like `/Users/.../Projects/<private-app>/` or workspace scan notes
- Dogfood validation tied to a specific private repo
- Session handoffs or maintainer audits

**Use instead:** generic placeholders (`example-app/`, `private downstream app repo`)
and describe the *pattern*, not the source repo.

Local-only notes: `TODO.local.md`, `.local/`.

Before opening a PR, search the diff for private product names and internal paths,
then run both gates:

- `pnpm validate:portfolio-names` (`scripts/validate-no-portfolio-names.mjs`) is
  the older name check. It compares single words and hyphenated words with the
  hash blocklist, does not join neighbouring words, and skips the contents of the
  four files in its own allowlist. It also refuses a home-directory path that runs
  through a `projects` directory.
- `pnpm lint` runs `scripts/check-public-hygiene.mjs` over every tracked file, then
  the citation check described in the next section. It prints the offending file
  and line and points back at this section.

The hygiene guard in `pnpm lint` fails on four things:

- a token whose SHA-256 matches an entry in the blocklist. The blocklist holds
  hashes only. The plaintext it stands for is never written down in this
  repository, which is the point: a plaintext blocklist leaks exactly the names it
  exists to hide.
- an absolute home-directory path that runs through a `projects` directory, which
  is a local machine layout and has no business in a public tree.
- any other absolute path rooted somewhere per-machine: a home directory on either
  platform (`/Users`, `/home`), or a temporary directory (`/var/folders`,
  `/private`). Every one of the four roots takes the same rule: two or more
  segments under the root is a finding, one is not, so naming a root in prose is
  fine. The path is found only when a start of line, whitespace, an equals sign, a
  quote, an opening `[` or `(`, or a colon comes before the leading slash, or when
  it follows the `file://` of a file URL with an empty host, as in a Node stack
  trace. So an ordinary URL path is not a finding, because its slash follows a host
  name or a port, but a home-style path after `=`, `:`, `(` or `[` inside a URL is
  flagged; reword it. A Markdown link to a site path that begins with one of the
  four roots counts too; write the whole URL instead. Not found: a path whose first
  directory or user name under the root contains `:`, `)` or `]`.
- an em dash or an en dash. Prose and commit messages here are plain ASCII.

A name written as two or three words is found from one entry, its words joined with
nothing: an entry for `madeup` finds "Made Up", `made-up`, `made_up`, `madeUp` and
`theMadeUpClient`. Not found: a name split across two lines, a name of four or more
words, one whose words are joined by an escape (`Made%20Up`), one with other letters
or digits fused to either side where no change of case parts them, uppercase
included (`MadeUp2`, `madeups`, `xmadeup`, `XMadeUp`, `MADEUPX`; a capital after a
lowercase letter or a digit does part them, so `xMadeUp` is found), a name with
inner capitals buried in a longer camel-case identifier when the split breaks it
into more words than a run joins (an entry for `madeupco` misses
`theMaDeUpCoClient`), a one-word name that starts with a digit, and anything in a
file that is not UTF-8 or ASCII text. Two ordinary words that happen to join into a
blocked name are a finding too; reword or rename them.

A tracked symbolic link is read as its target path. A tracked file that cannot be
read (deleted in the working tree but still in the index, for example) is an error,
exit 2: a commit would still publish it.

To add a blocklist entry, hash the lowercased token with SHA-256 (the comment at the
top of `scripts/validate-no-portfolio-names.mjs` has a command) and paste the digest
into `BANNED_HASHES` in both scripts; for a name of two or three words, hash the
words joined with nothing. A test fails if the two sets diverge. Add it to every
repository in the family in the same change: a blocklist that differs per repository
protects the intersection and advertises the difference, which is the same as not
protecting it at all.

The blocklist is not a secret. Each entry is a plain SHA-256 of a short name, with
nothing added to it, so anyone can hash a list of likely names and see which ones
match. What the hashes do is keep the names themselves out of the text, so that
reading or searching the repository does not show them. Do not count on a hash to
hide a name from someone who is guessing, and do not write down anywhere public what
an entry stands for.

A commit message and a pull request description are as public as a file, and neither
is a tracked file. Two more modes hold them to the same rules:

```bash
pnpm lint:commits                                        # commits on this branch that your origin/main does not have
node scripts/check-public-hygiene.mjs --commits <range>  # any git range
node scripts/check-public-hygiene.mjs --text <file>      # any text file
```

`--commits` reads each commit's message and the name and address of its author and
committer. In a finding, line 1 is the author, line 2 the committer, and the message
starts at line 3. Before you push, run `git fetch` and then `pnpm lint:commits`, and
reword a flagged commit before it is pushed, because a pushed commit stays readable
after it is replaced. Branch names, tag messages and the message GitHub writes for a
squash merge are not read by any mode.

Write a pull request's title to one file and its description to another, run `--text`
on both before you open the pull request, and pass the description with
`gh pr create --body-file <file>`. A description is checked before it is posted
because an edited description keeps its earlier revisions. Do not name a repository,
an organisation or a product that is not public in either, whether or not the
blocklist knows it: the blocklist is a net, not the rule.

Each command exits 0 when clean and 1 on a finding. It exits 2 when its arguments,
the range or the file cannot be read, and when a range names no commits, so
`pnpm lint:commits` exits 2 on a branch that adds nothing to `origin/main`.

CI (`.github/workflows/ci.yml`) runs `pnpm validate:portfolio-names` and `pnpm lint`
on every pull request and on every push to `main`, and the release workflow runs both
again. Neither workflow runs `pnpm lint:commits` or `--text`, and neither mode is
part of `pnpm lint`: they are yours to run.

Two files are allowlisted from the path checks in `pnpm lint` (an internal workspace
path, a machine-specific absolute path), this one and the guard script itself,
because both have to show example paths. That allowlist never covers the
blocked-token scan or the dash rule: those run on every tracked file, this one
included, and a file's name is scanned for blocked tokens too, since a file path is
visible on a public tree whether or not its contents are scanned.

**Git history:** Older commits may still mention product names. Cleaning **current**
files is required; rewriting **history** needs `git filter-repo` and a force-pushed
`main` (coordinate with maintainers -- usually not worth it once HEAD is clean).

---

## Citations in docs/INVARIANTS.md

`pnpm lint` runs `scripts/check-invariant-citations.mjs`, which reads
`docs/INVARIANTS.md` and checks that the symbols and test titles cited in the
forms below exist in the cited file. Code is cited by name, never by line, with
the path from the repository root:

- `packages/core/src/gate.ts#checkGate` for a top-level function, const, let,
  class, type, interface, enum or namespace, and `FILE#Class.member` for a
  member of a top-level class. The file is a `.ts` file under
  `packages/*/src/`, `packages/*/tests/` or `examples/`, or a `.mjs` file under
  `scripts/`.
- `integrations/hooks/conductor-lib.sh#intent_guard_bin` for a function or
  variable declared at the start of a line in a hook script.
- `action.yml#runs.steps.install` or `action.yml#inputs.version` for a dotted
  key path in `action.yml`, a workflow under `.github/workflows/`, or a
  `.yml.sample` under `integrations/github-actions/`. A list entry is named by
  its `id`; for a step with no `id`, cite the `steps` key and name the step in
  words.

A name that is not declared fails, with the nearest declared names, so a rename
fails the check and a moved line does not matter. Where a claim is about a line
inside a function or a step, cite the function or the step.

A symbol on any other `.ts`, `.mjs`, `.js`, `.sh`, `.yml`, `.yaml`, `.json` or
`.md` path fails, a shortened one (`gate.ts#checkGate`) and a file that is not a
source file (`README.md#usage`) alike. For a file that is not a source file,
name the key or the section in words.

A line citation (`gate.ts:117`, `action.yml:10-12`, `README.md:249`, the same
with the number outside the backticks of the path, or a bare line number in
backticks) fails outright, because a line that exists is not evidence that it
is the code the sentence is about. So do the common prose forms beside a source
path, such as `action.yml line 10` and `line 10 of action.yml`. Other wordings
are not caught, so do not write a line number beside a path at all.

A test title is cited in double quotes and must exist exactly. Written before
the file (`"a", "b" and "c" in FILE`, or `"title" in the same file`, meaning the
test file named last before it) it must be a runnable `it` or `test`. Written
after the file (`FILE ("a" and "b")`, `FILE's "title"`, or
`FILE (describe block "group", "a" and "b")`) it may also be a `describe`
title. A skipped test does not count. The file may be in backticks. A test whose
title is a template literal cannot be cited; cite its `describe` block.

Some malformed forms are refused as well: a single-quoted or backtick title
directly before `in FILE` where FILE is a test file, `FILE by "title"`, a quoted
title straight before a test file with no `in`, `in the same file` with no test
file named before it, and a path prefixed with `./`.

The check is a set of patterns over prose, so any other wording can pass
unread. A backtick title that is not directly beside a test file does, and so
does every name after the twentieth in one list; those are examples, not the
whole list. Use the forms above, and when in doubt misspell the name once and
see that `pnpm lint` fails.

A passing check means the names it read exist. It does not show that a name is
the right one for the claim beside it, or that a test is inside the `describe`
block cited with it. That is a reading of the code, done when the citation is
written or changed.

---

## Superpowers upstream

Skills may be contributed to [obra/superpowers](https://github.com/obra/superpowers) after v0.3 beta. Coordinate via issue before duplicating skill names.

---

## Findings log

[FINDINGS.md](./FINDINGS.md) is a durable, append-by-PR record of what
intent-guard actually did when run against real changes, including runs
that caught nothing. Open a PR to append a row after you run it against
real code, your own or someone else's.

---

## License

By contributing, you agree your contributions are licensed under MIT.
