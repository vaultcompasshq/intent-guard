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

- `pnpm validate:portfolio-names` is the hash blocklist. No plaintext codenames in
  the repo. To add a hash, see the comment at the top of
  `scripts/validate-no-portfolio-names.mjs`, and add the same digest to
  `scripts/check-public-hygiene.mjs`. A test fails if the two sets diverge.
- `pnpm lint` runs that same blocklist plus two more rules. A non-ASCII em dash or
  en dash fails, including in a file the hash scan allowlists. A machine-specific
  absolute path fails: a home directory, `/var/folders`, or `/private`, with two
  segments under that root. `pnpm lint` prints the offending file and line and
  points back at this section. It then runs the citation check described in the
  next section.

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
