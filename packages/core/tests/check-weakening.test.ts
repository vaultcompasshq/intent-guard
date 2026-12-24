/**
 * The check-weakening notes on hand-written diffs.
 *
 * These fixtures were written for this file. They pin what the detectors do;
 * they are not evidence that the detection is right on real changes.
 */

import { describe, it, expect } from "vitest";
import {
  MAX_WEAKENING_LINE,
  MAX_WEAKENING_NOTES,
  checkWeakeningNotes,
  findCheckWeakening,
} from "../src/check-weakening.js";

const NOW = new Date("2027-01-10T12:00:00Z");

/** One file, one hunk. Each line carries its own " ", "+" or "-" prefix. */
function fileDiff(path: string, lines: string[], start = 1): string {
  const oldCount = lines.filter((line) => line[0] !== "+").length;
  const newCount = lines.filter((line) => line[0] !== "-").length;
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${start},${oldCount} +${start},${newCount} @@ context`,
    ...lines,
    "",
  ].join("\n");
}

/** The rule and token of each detection for one added line. */
function found(path: string, added: string): string[] {
  return findCheckWeakening(fileDiff(path, [`+${added}`])).map(
    (item) => `${item.rule} ${item.token}`,
  );
}

const TEST_RULE = "check-weakening/test-skipped-or-focused";
const SUPPRESSION_RULE = "check-weakening/suppression-added";

describe("a test skipped or focused in added lines", () => {
  it.each([
    ['it.skip("adds", () => {', ".skip"],
    ['test.describe.skip("group", () => {', ".skip"],
    ['describe.only("group", () => {', ".only"],
    ['it.only.each([1, 2])("n %s", () => {', ".only"],
    ['it.todo("handles zero");', ".todo"],
    ['test.fixme("flaky", async () => {', ".fixme"],
    ['xit("adds", () => {', "xit"],
    ['xdescribe("group", () => {', "xdescribe"],
  ])("reports %s", (line, token) => {
    expect(found("src/sum.test.ts", line)).toEqual([`${TEST_RULE} ${token}`]);
  });

  it.each([
    ["@pytest.mark.skip(reason='later')", "pytest.mark.skip"],
    ["@pytest.mark.skipif(sys.version_info < (3, 12), reason='x')", "pytest.mark.skipif"],
    ["pytestmark = pytest.mark.xfail", "pytest.mark.xfail"],
    ["    @unittest.skip('later')", "unittest skip"],
    ["    @unittest.skipIf(True, 'later')", "unittest skipIf"],
    ["@skipUnless(HAS_DB, 'needs a database')", "unittest skipUnless"],
  ])("reports %s", (line, token) => {
    expect(found("tests/test_sum.py", line)).toEqual([`${TEST_RULE} ${token}`]);
  });

  it.each([
    "src/a.test.ts",
    "src/a.spec.jsx",
    "web/login.cy.js",
    "src/__tests__/a.ts",
    "test/a.mjs",
    "packages/x/tests/deep/a.cts",
    "e2e/a.ts",
  ])("treats %s as a test file", (path) => {
    expect(found(path, 'it.skip("a", f);')).toHaveLength(1);
  });

  it.each(["test_a.py", "pkg/a_test.py", "pkg/conftest.py", "tests/helpers.py"])(
    "treats %s as a test file",
    (path) => {
      expect(found(path, "@pytest.mark.skip")).toHaveLength(1);
    },
  );

  it("reports nothing in a file that matches no test pattern", () => {
    expect(found("src/runner.ts", 'it.skip("a", f);')).toEqual([]);
    expect(found("src/latest/a.ts", 'it.skip("a", f);')).toEqual([]);
    expect(found("src/marks.py", "@pytest.mark.skip")).toEqual([]);
    expect(found("docs/a.test.md", 'it.skip("a", f);')).toEqual([]);
  });

  it("does not report a skip method of something else, a conditional helper or a longer word", () => {
    expect(found("a.test.ts", "await cursor.skip(10).toArray();")).toEqual([]);
    expect(found("a.test.ts", "my.it.skip(1);")).toEqual([]);
    expect(found("a.test.ts", 'it.skipIf(onWindows)("a", f);')).toEqual([]);
    expect(found("a.test.ts", "exit(1); process.xit;")).toEqual([]);
  });

  it("does not report the words inside a string or a comment", () => {
    expect(found("a.test.ts", `run("it.skip('a', f)");`)).toEqual([]);
    expect(found("a.test.ts", "lint(`describe.only(x)`);")).toEqual([]);
    expect(found("a.test.ts", "// it.skip( hides a failure")).toEqual([]);
    expect(found("a.test.ts", " * xit(name) is refused")).toEqual([]);
    expect(found("test_a.py", "check('@pytest.mark.skip')")).toEqual([]);
    expect(found("test_a.py", '"""uses pytest.mark.skip here"""')).toEqual([]);
    expect(found("test_a.py", "# pytest.mark.skip was here")).toEqual([]);
  });

  it("still reads the code after a string, an escaped quote and an unpaired apostrophe", () => {
    expect(found("a.test.ts", String.raw`log("it\"s"); it.skip("a", f);`)).toHaveLength(1);
    expect(found("a.test.ts", 'x.replace(/\'/, ""); it.skip("a", f);')).toHaveLength(1);
  });
});

describe("a suppression added", () => {
  it.each([
    ["src/a.ts", "// @ts-ignore", "@ts-ignore"],
    ["src/a.ts", "call(); // @ts-ignore: legacy", "@ts-ignore"],
    ["src/a.tsx", "{/* @ts-ignore */}", "@ts-ignore"],
    ["src/a.ts", "// @ts-expect-error wrong type on purpose", "@ts-expect-error"],
    ["src/a.ts", "const x = load() as any;", "as any"],
    ["src/a.ts", "const y = (load() as any).name;", "as any"],
    ["src/a.ts", "const z = load() as any as Config;", "as any"],
    ["src/a.js", "/* eslint-disable */", "eslint-disable"],
    ["src/a.js", "/* eslint-disable no-console */", "eslint-disable"],
    ["src/a.js", "go(); // eslint-disable-line no-undef", "eslint-disable-line"],
    ["src/a.js", "// eslint-disable-next-line", "eslint-disable-next-line"],
    ["src/a.py", "import os  # noqa", "noqa"],
    ["src/a.py", "import os  # NOQA: F401", "noqa"],
    ["src/a.py", "# ruff: noqa: E501", "noqa"],
    ["src/a.py", "x = f()  # type: ignore", "type: ignore"],
    ["src/a.pyi", "x = f()  # type: ignore[attr-defined]", "type: ignore"],
    ["cmd/main.go", "defer f.Close() //nolint:errcheck", "nolint"],
    ["cmd/main.go", "defer f.Close() // nolint", "nolint"],
  ])("reports in %s: %s", (path, line, token) => {
    expect(found(path, line)).toEqual([`${SUPPRESSION_RULE} ${token}`]);
  });

  it("reports both suppressions on one line, each once", () => {
    expect(found("a.py", "x = f()  # type: ignore  # noqa: E501")).toEqual([
      `${SUPPRESSION_RULE} noqa`,
      `${SUPPRESSION_RULE} type: ignore`,
    ]);
    expect(found("a.ts", "f(a as any, b as any);")).toEqual([`${SUPPRESSION_RULE} as any`]);
  });

  it("reports an expected type error inside a test too", () => {
    expect(found("src/types.test.ts", "// @ts-expect-error a number is refused")).toEqual([
      `${SUPPRESSION_RULE} @ts-expect-error`,
    ]);
  });

  it("does not report prose about a suppression, a string, or another language's file", () => {
    expect(found("a.ts", "// we removed the @ts-ignore here")).toEqual([]);
    expect(found("a.ts", "// the same as any other call")).toEqual([]);
    expect(found("a.tsx", "<p>the same as any other call</p>")).toEqual([]);
    expect(found("a.ts", 'const text = "// @ts-ignore";')).toEqual([]);
    expect(found("a.ts", 'const text = "x as any";')).toEqual([]);
    expect(found("a.js", 'say("eslint-disable");')).toEqual([]);
    expect(found("a.py", 'x = "# noqa"')).toEqual([]);
    expect(found("a.py", "# type: ignore comments are not allowed")).toEqual([]);
    expect(found("a.go", 'x := "//nolint"')).toEqual([]);
    expect(found("README.md", "// @ts-ignore")).toEqual([]);
    expect(found("a.go", "// @ts-ignore")).toEqual([]);
  });
});

describe("only what the change added", () => {
  it("does not report an unchanged or a removed line", () => {
    const diff = fileDiff("a.test.ts", [
      ' it.skip("old", f);',
      '-it.only("gone", f);',
      "+run();",
      " // @ts-ignore",
    ]);
    expect(findCheckWeakening(diff)).toEqual([]);
  });

  it("does not report a line moved or reindented within the file", () => {
    const diff = fileDiff("a.test.ts", [
      '-it.skip("old", f);',
      " run();",
      '+  it.skip("old", f);',
    ]);
    expect(findCheckWeakening(diff)).toEqual([]);
  });

  it("one removed line excuses one added line, not two", () => {
    const diff = fileDiff("a.ts", ["-// @ts-ignore", "+// @ts-ignore", " run();", "+// @ts-ignore"]);
    expect(findCheckWeakening(diff).map((item) => item.line)).toEqual([3]);
  });

  it("does not let a line removed from one file excuse another file", () => {
    const diff =
      fileDiff("a.test.ts", ['-it.skip("old", f);', " run();"]) +
      fileDiff("b.test.ts", ['+it.skip("old", f);']);
    expect(findCheckWeakening(diff).map((item) => item.path)).toEqual(["b.test.ts"]);
  });

  it("names the line in the new file, across hunks", () => {
    const first = fileDiff("a.ts", [" one", "-two", "-three", "+const x = f() as any;"], 10);
    const second = "@@ -40,1 +39,2 @@\n four\n+const y = f() as any;\n";
    expect(findCheckWeakening(first + second).map((item) => item.line)).toEqual([11, 40]);
  });

  it("is not misled by added text that looks like a diff header", () => {
    const diff = fileDiff("a.ts", ["+++ b/README.md", "+@@ -1,1 +90,1 @@", "+const x = f() as any;"]);
    expect(findCheckWeakening(diff)).toMatchObject([{ path: "a.ts", line: 3 }]);
  });

  it("returns nothing for an empty diff", () => {
    expect(checkWeakeningNotes("", NOW)).toEqual([]);
  });
});

describe("the waiver marker", () => {
  const note = (...lines: string[]): string => {
    const notes = checkWeakeningNotes(fileDiff("src/a.ts", lines), NOW);
    expect(notes).toHaveLength(1);
    return notes[0];
  };
  const PREFIX = 'check-weakening/suppression-added: "as any" added at `src/a.ts` line ';
  const sameLine = (waiver: string): string => note(`+f(x as any); // ${waiver}`);

  it("says when there is none", () => {
    expect(note("+f(x as any);")).toBe(`${PREFIX}1, no waiver. Note only, does not block.`);
  });

  it("reads a complete waiver on the line, the action text left out", () => {
    expect(sameLine("guard-waiver: until 2027-01-20, restore the type #412")).toBe(
      `${PREFIX}1, waived until 2027-01-20, issue #412. Note only, does not block.`,
    );
  });

  it("reads a waiver on the comment line directly above, added or already there", () => {
    const waiver = "// guard-waiver: until 2027-01-20, restore after #412";
    const expected = `${PREFIX}2, waived until 2027-01-20, issue #412. Note only, does not block.`;
    expect(note(`+${waiver}`, "+f(x as any);")).toBe(expected);
    expect(note(` ${waiver}`, "-f(x);", "+f(x as any);")).toBe(expected);
  });

  it("does not read a waiver two lines above, or one that belongs to the code line above", () => {
    const waiver = "guard-waiver: until 2027-01-20, restore after #412";
    expect(note(`+// ${waiver}`, "+run();", "+f(x as any);")).toContain("line 3, no waiver.");
    expect(note(`+run(); // ${waiver}`, "+f(x as any);")).toContain("line 2, no waiver.");
  });

  it("does not read a waiver written in a string or on a removed line", () => {
    const waiver = "guard-waiver: until 2027-01-20, restore after #412";
    expect(note(`+f(x as any, "${waiver}");`)).toContain("no waiver.");
    expect(note(`-// ${waiver}`, "+f(x as any);")).toContain("no waiver.");
  });

  it.each([
    ["guard-waiver: restore after #412", "date"],
    ["guard-waiver: until soon, restore after #412", "date"],
    ["guard-waiver: until 2027-02-30, restore after #412", "date"],
    ["guard-waiver: until 2027-01-20 #412", "action"],
    ["guard-waiver: until 2027-01-20, restore after the fix", "issue"],
    ["guard-waiver: until 2027-01-20, restore after #0", "issue"],
    ["guard-waiver: until 2027-01-20", "action, issue"],
    ["guard-waiver:", "date, action, issue"],
  ])("names what %s is missing", (waiver, missing) => {
    expect(sameLine(waiver)).toBe(
      `${PREFIX}1, malformed waiver, missing: ${missing}. Note only, does not block.`,
    );
  });

  it("is good through its date and past it the day after, by the clock it is given", () => {
    const waiver = "guard-waiver: until 2027-01-20, restore after #412";
    const diff = fileDiff("src/a.ts", [`+f(x as any); // ${waiver}`]);
    expect(checkWeakeningNotes(diff, new Date("2027-01-20T23:59:59Z"))[0]).toContain(
      "waived until 2027-01-20",
    );
    expect(checkWeakeningNotes(diff, new Date("2027-01-21T00:00:00Z"))[0]).toBe(
      `${PREFIX}1, waiver past its date 2027-01-20, issue #412. Note only, does not block.`,
    );
  });

  it("allows 30 days ahead and reports 31", () => {
    expect(sameLine("guard-waiver: until 2027-02-09, restore after #412")).toContain(
      "waived until 2027-02-09",
    );
    expect(sameLine("guard-waiver: until 2027-02-10, restore after #412")).toBe(
      `${PREFIX}1, waiver date 2027-02-10 is more than 30 days ahead, issue #412. Note only, does not block.`,
    );
  });
});

describe("hostile input", () => {
  it("prints a hostile file name as inert ASCII", () => {
    // What git prints for the name with core.quotePath=false: it C-quotes the
    // newline and the double quote, and leaves the bidi override as it is.
    const quoted = String.raw`"b/src/\n::error::x\"` + "\u202e`@someone`##[group]" + `.ts"`;
    const diff = `--- /dev/null\n+++ ${quoted}\n@@ -0,0 +1,1 @@\n+f(x as any);\n`;
    const [line] = checkWeakeningNotes(diff, NOW);
    expect(line).toMatch(/^[\x20-\x7e]+$/);
    expect(line).toContain(
      'at `src/\\u{a}::error::x"\\u{202e}\\u{60}@someone\\u{60}\\u{23}#[group].ts` line 1,',
    );
  });

  it("bounds a long file name", () => {
    const [line] = checkWeakeningNotes(fileDiff(`${"a/".repeat(2000)}b.ts`, ["+f(x as any);"]), NOW);
    expect(line.length).toBeLessThan(450);
  });

  it("never prints the line or the waiver's action text", () => {
    const [line] = checkWeakeningNotes(
      fileDiff("src/a.ts", [
        "+secretName(x as any); // guard-waiver: until 2027-01-20, see evil.example #412",
      ]),
      NOW,
    );
    expect(line).not.toContain("secretName");
    expect(line).not.toContain("evil.example");
  });

  it("reads only the first part of a very long line, after its indent", () => {
    const token = "x as any;";
    const fits = "y".repeat(MAX_WEAKENING_LINE - token.length - 1);
    expect(found("a.ts", `${fits} ${token}`)).toHaveLength(1);
    expect(found("a.ts", `${fits}yyyyyyyyyy ${token}`)).toEqual([]);
    expect(found("a.ts", `${" ".repeat(MAX_WEAKENING_LINE * 2)}${token}`)).toHaveLength(1);
  });

  it("does not read a string cut off at the bound as code", () => {
    const text = `x as any; `.repeat(MAX_WEAKENING_LINE);
    expect(found("a.ts", `const text = "${text}";`)).toEqual([]);
  });

  it.each([
    ["quotes", "'\\"],
    ["dotted names", "it.a"],
    ["spaces after as", "as          "],
    ["comment openers", "/*"],
    ["hash marks", "# "],
  ])("finishes quickly on a multi-megabyte line of %s", (_name, unit) => {
    const text = unit.repeat(Math.ceil(4_000_000 / unit.length));
    const started = performance.now();
    findCheckWeakening(fileDiff("a.test.ts", [`+${text}`]));
    findCheckWeakening(fileDiff("test_a.py", [`+${text}`]));
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("finishes quickly on thousands of lines of escaped, unpaired quotes", () => {
    const line = `+${"\\'".repeat(MAX_WEAKENING_LINE / 2)}`;
    const diff = fileDiff("a.ts", Array.from({ length: 5000 }, () => line));
    const started = performance.now();
    findCheckWeakening(diff);
    expect(performance.now() - started).toBeLessThan(4000);
  });

  it("lists a bounded number of notes and counts the rest by rule", () => {
    const lines = [
      ...Array.from({ length: MAX_WEAKENING_NOTES }, () => "+f(x as any);"),
      "+f(x as any);",
      '+it.skip("a", f);',
      '+it.skip("b", f);',
    ];
    const notes = checkWeakeningNotes(fileDiff("a.test.ts", lines), NOW);
    expect(notes).toHaveLength(MAX_WEAKENING_NOTES + 1);
    expect(notes[MAX_WEAKENING_NOTES]).toBe(
      "check-weakening/more-not-listed: 3 more: check-weakening/suppression-added 1, check-weakening/test-skipped-or-focused 2. Note only, does not block.",
    );
  });
});
