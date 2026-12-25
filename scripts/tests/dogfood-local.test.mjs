// Tests for the local-tree dogfood run. They spawn the script against the
// checked-in corpus and against small corpora built in a temporary directory,
// so they need a built tree (pnpm test builds first).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { buildProblem, diffValues, leakedRoot, runCorpus } from "../dogfood-local.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const script = join(repoRoot, "scripts/dogfood-local.mjs");
const corpus = join(repoRoot, "scripts/dogfood-local/corpus");
const baseline = join(repoRoot, "scripts/dogfood-local/baseline.json");

// A run spawns the CLI once per path set, so allow for a loaded machine.
const RUN_TIMEOUT = 120_000;

const CONTRACT = `contract_id: ic-20261224-tst001
version: "1.0.0"
original_ask: "Fix the parser for empty input."
in_scope:
  - "Parser handles empty input"
out_of_scope: []
constraints: []
acceptance_criteria:
  - id: ac-1
    description: "Empty input parses to an empty result"
    testable: true
frozen_at: "2026-12-24T00:00:00Z"
frozen_by: user
approval:
  approved_by: corpus
  approved_at: "2026-12-24T00:00:00Z"
pivot_log: []
budget:
  allowed_paths:
    - "src/**"
`;

const CASE = {
  source: { kind: "synthetic", note: "test corpus" },
  sets: [
    { name: "inside", expect: { verdict: "ok", by: [] }, paths: ["src/parser.js"] },
    {
      name: "outside",
      expect: { verdict: "blocked", by: ["allowed_paths"] },
      paths: ["src/parser.js", "docs/parser.md"],
    },
  ],
};

let work;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "dogfood-local-test-"));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function run(...args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  return { status: result.status, out: result.stdout + result.stderr };
}

function writeCase(id, caseJson, contract = CONTRACT) {
  const dir = join(work, "corpus", id);
  mkdirSync(dir, { recursive: true });
  if (contract !== null) writeFileSync(join(dir, "contract.yaml"), contract);
  writeFileSync(
    join(dir, "case.json"),
    typeof caseJson === "string" ? caseJson : JSON.stringify(caseJson),
  );
  return join(work, "corpus");
}

function listing(dir) {
  const entries = {};
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath ?? entry.path, entry.name);
    entries[path] = entry.isFile()
      ? createHash("sha256").update(readFileSync(path)).digest("hex")
      : "directory";
  }
  return entries;
}

describe("dogfood-local modes", () => {
  // Recorded to a temporary file on purpose. Comparing with the checked-in
  // baseline is a maintainer command, not part of this suite: a deliberate
  // change to a verdict should not have to fail a script test first.
  it("runs the checked-in corpus twice with equal results and only reads it", () => {
    const before = { corpus: listing(corpus), baseline: readFileSync(baseline, "utf8") };
    const file = join(work, "baseline.json");
    expect(run("--baseline", file, "--write-baseline").status).toBe(0);
    const { status, out } = run("--baseline", file, "--compare");
    expect(out).toContain("matches the baseline");
    expect(status).toBe(0);
    expect(listing(corpus)).toEqual(before.corpus);
    expect(readFileSync(baseline, "utf8")).toBe(before.baseline);
  }, RUN_TIMEOUT);

  it("records a baseline, then compares equal to it", () => {
    const dir = writeCase("parser", CASE);
    const file = join(work, "baseline.json");
    expect(run("--corpus", dir, "--baseline", file, "--write-baseline").status).toBe(0);
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain(tmpdir());
    expect(text).not.toContain(realpathSync(tmpdir()));
    expect(text).not.toContain(repoRoot);
    const recorded = JSON.parse(text).cases.parser;
    expect(recorded.inside).toMatchObject({ exitCode: 0, paths: { "src/parser.js": [] } });
    expect(recorded.outside).toMatchObject({
      exitCode: 1,
      paths: { "docs/parser.md": ["allowed_paths"], "src/parser.js": [] },
    });
    expect(run("--corpus", dir, "--baseline", file, "--compare").status).toBe(0);
  }, RUN_TIMEOUT);

  it("fails and names the case, the set and the path when a baseline entry differs", () => {
    const dir = writeCase("parser", CASE);
    const file = join(work, "baseline.json");
    run("--corpus", dir, "--baseline", file, "--write-baseline");
    const altered = JSON.parse(readFileSync(file, "utf8"));
    altered.cases.parser.outside.exitCode = 0;
    altered.cases.parser.outside.paths["docs/parser.md"] = [];
    writeFileSync(file, JSON.stringify(altered));
    const { status, out } = run("--corpus", dir, "--baseline", file, "--compare");
    expect(status).toBe(1);
    expect(out).toContain("parser / outside");
    expect(out).toContain("exitCode: 0 -> 1");
    expect(out).toContain("docs/parser.md");
    expect(out).not.toContain("parser / inside\n");
  }, RUN_TIMEOUT);

  it("fails when a case or set exists on only one side", () => {
    const dir = writeCase("parser", CASE);
    const file = join(work, "baseline.json");
    run("--corpus", dir, "--baseline", file, "--write-baseline");
    const altered = JSON.parse(readFileSync(file, "utf8"));
    altered.cases.gone = { all: altered.cases.parser.inside };
    delete altered.cases.parser.inside;
    writeFileSync(file, JSON.stringify(altered));
    const { status, out } = run("--corpus", dir, "--baseline", file, "--compare");
    expect(status).toBe(1);
    expect(out).toContain("gone / all\n  in the baseline, not in this run");
    expect(out).toContain("parser / inside\n  in this run, not in the baseline");
  }, RUN_TIMEOUT);

  it("reports a verdict or a rule the case did not expect, and still exits 0", () => {
    const wrong = structuredClone(CASE);
    wrong.sets[0].expect = { verdict: "blocked", by: ["drift"] };
    wrong.sets[1].expect.by = ["protected_paths"];
    const { status, out } = run("--corpus", writeCase("parser", wrong));
    expect(status).toBe(0);
    expect(out).toContain("parser / inside: expected blocked by drift, got ok");
    expect(out).toContain(
      "parser / outside: expected blocked by protected_paths, got blocked by allowed_paths",
    );
  }, RUN_TIMEOUT);

  it("refuses --compare with no baseline, an unknown option, and both modes at once", () => {
    const dir = writeCase("parser", CASE);
    const missing = run("--corpus", dir, "--baseline", join(work, "none.json"), "--compare");
    expect(missing.status).toBe(2);
    expect(missing.out).toContain("no baseline");
    expect(run("--comapre").status).toBe(2);
    expect(run("--compare", "--write-baseline").status).toBe(2);
    expect(existsSync(join(work, "none.json"))).toBe(false);
  }, RUN_TIMEOUT);
});

describe("dogfood-local home directories", () => {
  // src/flask/app.py contains the text of a home of /app without naming it.
  it.each(["/app", "/"])("compares cleanly with a home of %s", (home) => {
    const flask = structuredClone(CASE);
    flask.sets[0].paths = ["src/flask/app.py"];
    const dir = writeCase("flask", flask);
    const file = join(work, "baseline.json");
    expect(run("--corpus", dir, "--baseline", file, "--write-baseline").status).toBe(0);
    const result = spawnSync(
      process.execPath,
      [script, "--corpus", dir, "--baseline", file, "--compare"],
      { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home } },
    );
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  }, RUN_TIMEOUT);
});

describe("leakedRoot", () => {
  it.each([
    ["/app/src/a.js"],
    ["cannot read /app/src/a.js"],
    ['refusing "/app"'],
    ["at file:///app/dist/check.js:3"],
    ["(/app)"],
    ["first line\n/app/x"],
    ["the home is /app."],
  ])("finds the root in %j", (text) => {
    expect(leakedRoot({ stderr: [text] }, ["/", "/app"])).toBe("/app");
  });

  it("finds a root in an object key", () => {
    expect(leakedRoot({ paths: { "/app/a.js": [] } }, ["/app"])).toBe("/app");
  });

  it.each(["src/flask/app.py", "src/app/a.js", "[x]/app/a.js", "/application/a.js", "/app.py"])(
    "does not find /app in %s",
    (text) => {
      expect(leakedRoot({ [text]: [text] }, ["/app"])).toBeNull();
    },
  );

  it("skips a root with no name to look for", () => {
    expect(leakedRoot({ stderr: ["/ and /x and /x/y"] }, ["/", "", "/x"])).toBeNull();
  });
});

// The CLI is replaced by a stub here, to make it do what the real one does not.
describe("runCorpus with a stub CLI", () => {
  const OUTPUT = { status: "ok", contractFrozen: true, reasons: [] };

  function runStub(source, set = CASE.sets[0]) {
    const cli = join(work, "stub.mjs");
    writeFileSync(cli, source);
    const dir = join(writeCase("parser", CASE), "parser");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      return runCorpus([{ id: "parser", dir, sets: [set] }], cli).results.parser[set.name];
    } finally {
      log.mockRestore();
    }
  }

  it("fails when the output names a path on this machine, and says which root", () => {
    const source = `console.log(JSON.stringify({ ...${JSON.stringify(OUTPUT)}, reasons: [process.cwd()] }));`;
    expect(() => runStub(source)).toThrow(
      /^parser \/ inside: the CLI output names a path under .*intent-guard-dogfood-local-/,
    );
  });

  it.each([
    ["adds", 'writeFileSync("left-behind.txt", "");'],
    ["removes", 'rmSync(".intent-guard/intent-contract.yaml");'],
  ])("fails when the CLI %s a file in the project", (_verb, action) => {
    const source = `import { rmSync, writeFileSync } from "node:fs";
${action}
console.log(${JSON.stringify(JSON.stringify(OUTPUT))});`;
    expect(() => runStub(source)).toThrow(
      "parser / inside: check --paths added or removed files",
    );
  });

  // Compared with text written by hand, because a run compared with another
  // run of the same script cannot show what the script drops.
  it("records every entry of the CLI JSON, sorted only where order means nothing", () => {
    const printed = {
      status: "blocked",
      exitCode: 1,
      contractFrozen: true,
      reasons: ["second", "first"],
      budget: {
        violations: [
          { rule: "protected_paths", matched: ["c.js", "a.js", "b.js"] },
          { rule: "max_files", matched: ["c.js", "a.js", "b.js", "d.js"] },
          { rule: "allowed_paths", matched: ["d.js", "b.js"] },
        ],
      },
      drift: {
        action: "soft_block",
        findings: ["z", "y"],
        finding_details: [
          { rule_id: "scope_creep:z", matched: ["two", "one", "three"] },
          { rule_id: "constraint_violation:y", matched: ["four"] },
        ],
      },
      added_later: { b: [2, 1], a: null },
    };
    const record = runStub(
      `console.error("a notice"); console.log(${JSON.stringify(JSON.stringify(printed))}); process.exitCode = 1;`,
      { ...CASE.sets[1], paths: ["d.js", "c.js", "b.js", "a.js", "e.js"] },
    );
    const expected = {
      exitCode: 1,
      output: {
        added_later: { a: null, b: [2, 1] },
        budget: {
          violations: [
            { matched: ["b.js", "d.js"], rule: "allowed_paths" },
            { matched: ["a.js", "b.js", "c.js", "d.js"], rule: "max_files" },
            { matched: ["a.js", "b.js", "c.js"], rule: "protected_paths" },
          ],
        },
        contractFrozen: true,
        drift: {
          action: "soft_block",
          finding_details: [
            { matched: ["four"], rule_id: "constraint_violation:y" },
            { matched: ["one", "three", "two"], rule_id: "scope_creep:z" },
          ],
          findings: ["z", "y"],
        },
        exitCode: 1,
        reasons: ["second", "first"],
        status: "blocked",
      },
      paths: {
        "a.js": ["protected_paths"],
        "b.js": ["allowed_paths", "protected_paths"],
        "c.js": ["protected_paths"],
        "d.js": ["allowed_paths"],
        "e.js": [],
      },
      stderr: ["a notice"],
    };
    // As text, so the order of the keys is part of the comparison.
    expect(JSON.stringify(record, null, 2)).toBe(JSON.stringify(expected, null, 2));
  });
});

describe("dogfood-local corpus validation", () => {
  const withSet = (change) => {
    const copy = structuredClone(CASE);
    Object.assign(copy.sets[0], change);
    return copy;
  };
  const commit = {
    kind: "commit",
    repository: "example/repo",
    license: "MIT",
    sha: "0".repeat(40),
    summary: "Fix the parser",
  };

  it.each([
    ["JSON that does not parse", "{", CONTRACT, "case.json"],
    ["a missing contract", CASE, null, "contract.yaml"],
    ["an unknown key", { ...CASE, set: [] }, CONTRACT, "set"],
    ["no path sets", { ...CASE, sets: [] }, CONTRACT, "sets"],
    ["a set with no paths", withSet({ paths: [] }), CONTRACT, "paths"],
    ["a path that is not a string", withSet({ paths: [1] }), CONTRACT, "paths"],
    ["a path with a comma", withSet({ paths: ["src/a,b.js"] }), CONTRACT, "comma"],
    ["a path listed twice", withSet({ paths: ["src/a.js", "src/a.js"] }), CONTRACT, "twice"],
    ["two sets with one name", withSet({ name: "outside" }), CONTRACT, "outside"],
    ["an unknown verdict", withSet({ expect: { verdict: "pass", by: [] } }), CONTRACT, "verdict"],
    ["an unknown rule", withSet({ expect: { verdict: "blocked", by: ["x"] } }), CONTRACT, "by"],
    ["a short commit sha", { ...CASE, source: { ...commit, sha: "abc" } }, CONTRACT, "sha"],
    ["a contract the schema refuses", CASE, "contract_id: nope\n", "contract.yaml"],
    [
      "a contract nobody approved",
      CASE,
      CONTRACT.replace("frozen_by: user", "frozen_by: agent"),
      "contract.yaml",
    ],
  ])("fails on %s, naming the case", (_name, caseJson, contract, detail) => {
    writeCase("good", CASE);
    const { status, out } = run("--corpus", writeCase("broken", caseJson, contract));
    expect(status).toBe(2);
    expect(out).toContain("broken");
    expect(out).toContain(detail);
  }, RUN_TIMEOUT);

  it("fails on an empty corpus and on a stray file", () => {
    mkdirSync(join(work, "corpus"));
    expect(run("--corpus", join(work, "corpus")).status).toBe(2);
    const dir = writeCase("parser", CASE);
    writeFileSync(join(dir, "parser", "notes.txt"), "stray");
    const { status, out } = run("--corpus", dir);
    expect(status).toBe(2);
    expect(out).toContain("notes.txt");
  }, RUN_TIMEOUT);
});

describe("dogfood-local build check", () => {
  // A tree with the four packages, each with one source file, its output and
  // the workspace links between them.
  function tree() {
    const packages = join(work, "packages");
    const links = { schema: [], core: ["schema"], skill: ["core", "schema"], cli: ["skill"] };
    for (const [name, deps] of Object.entries(links)) {
      const scope = join(packages, name, "node_modules/@vaultcompass");
      mkdirSync(join(packages, name, "src"), { recursive: true });
      mkdirSync(join(packages, name, "dist"));
      mkdirSync(scope, { recursive: true });
      writeFileSync(join(packages, name, "src/index.ts"), "");
      writeFileSync(join(packages, name, "dist/index.js"), "");
      utimesSync(join(packages, name, "src/index.ts"), 1000, 1000);
      utimesSync(join(packages, name, "dist/index.js"), 2000, 2000);
      for (const dep of deps) {
        symlinkSync(join(packages, dep), join(scope, `intent-guard-${dep}`), "dir");
      }
    }
    return packages;
  }

  it("accepts output newer than its source", () => {
    expect(buildProblem(tree())).toBeNull();
  });

  it("names a missing output file", () => {
    const packages = tree();
    rmSync(join(packages, "core/dist/index.js"));
    expect(buildProblem(packages)).toContain("packages/core/dist/index.js is missing");
  });

  it("names output older than its source, in a package the CLI only depends on", () => {
    const packages = tree();
    utimesSync(join(packages, "schema/src/index.ts"), 3000, 3000);
    expect(buildProblem(packages)).toContain(
      "packages/schema/dist/index.js is older than its source",
    );
  });

  it("refuses a dependency that resolves outside the tree", () => {
    const packages = tree();
    const installed = join(work, "registry-copy");
    const link = join(packages, "skill/node_modules/@vaultcompass/intent-guard-core");
    mkdirSync(installed);
    rmSync(link);
    symlinkSync(installed, link, "dir");
    expect(buildProblem(packages)).toContain("does not resolve to packages/core");
  });

  it("exits 2 and says to build when the tree has no output", () => {
    mkdirSync(join(work, "scripts"));
    cpSync(script, join(work, "scripts/dogfood-local.mjs"));
    mkdirSync(join(work, "packages/schema/src"), { recursive: true });
    writeFileSync(join(work, "packages/schema/src/index.ts"), "");
    const result = spawnSync(process.execPath, [join(work, "scripts/dogfood-local.mjs")], {
      encoding: "utf8",
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("pnpm build");
  });
});

describe("diffValues", () => {
  it("shows string lists as additions and removals, and other values as old -> new", () => {
    expect(
      diffValues({ a: { score: 1 }, list: ["x", "y"] }, { a: { score: 2 }, list: ["y", "z"] }),
    ).toEqual(["a.score: 1 -> 2", 'list: - "x"', 'list: + "z"']);
  });

  it("shows a reordered list, which adds and removes nothing", () => {
    expect(diffValues({ list: ["x", "y"] }, { list: ["y", "x"] })).toEqual([
      'list: ["x","y"] -> ["y","x"]',
    ]);
  });
});
