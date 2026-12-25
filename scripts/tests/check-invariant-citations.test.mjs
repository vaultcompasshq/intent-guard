import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  allFindings,
  citationFindings,
  citationSources,
  countLines,
  LINE_CITATIONS_REFUSED,
  lineCountsUnder,
  shellDeclarations,
  symbolFindings,
  testDeclarations,
  topLevelDeclarations,
  yamlKeyPaths,
} from '../check-invariant-citations.mjs';

const DOC = 'docs/INVARIANTS.md';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const INIT = 'packages/core/src/init.ts';
const GATE = 'packages/core/src/gate.ts';
const RUN_TEST = 'packages/core/tests/run.test.ts';

describe('countLines', () => {
  it('does not count the empty string after a trailing newline as a line', () => {
    expect(countLines('a\nb\n')).toBe(2);
  });

  it('counts a last line with no trailing newline', () => {
    expect(countLines('a\nb')).toBe(2);
  });

  it('counts an empty file as zero lines', () => {
    expect(countLines('')).toBe(0);
  });

  it('is what a citation one past the end of a real file is judged against', () => {
    const counts = lineCountsUnder(path.join(ROOT, 'packages/core/src'));
    const lines = counts.get(GATE);
    expect(lines).toBe(countLines(readFileSync(path.join(ROOT, GATE), 'utf8')));
    const onePast = `${GATE}:${lines + 1}\n`;
    expect(citationFindings(onePast, (file) => counts.get(file))).toEqual([
      `${DOC}:1: ${GATE}:${lines + 1} exceeds ${GATE} (${lines} lines)`,
    ]);
  });
});

describe('citationFindings', () => {
  const titled = () => [{ name: 'does not throw', start: 1, end: 4 }];

  it('reports a range whose end is past the file', () => {
    expect(citationFindings(`See ${INIT}:10-12 for the hook.\n`, () => 11)).toEqual([
      `${DOC}:1: ${INIT}:10-12 exceeds ${INIT} (11 lines)`,
    ]);
  });

  it('reports a single line past the file', () => {
    expect(citationFindings(`The return is ${INIT}:40.\n`, () => 39)).toEqual([
      `${DOC}:1: ${INIT}:40 exceeds ${INIT} (39 lines)`,
    ]);
  });

  it('accepts a range that ends on the last line', () => {
    expect(citationFindings(`Whole file: ${GATE}:1-4.\n`, () => 4)).toEqual([]);
  });

  it('reports a citation whose file does not exist', () => {
    const gone = 'packages/core/src/gone.ts';
    expect(citationFindings(`Moved: ${gone}:1-2.\n`, () => undefined)).toEqual([
      `${DOC}:1: ${gone}:1-2 cites ${gone}, which is not a source file`,
    ]);
  });

  it('reports a tests citation past the end of the file', () => {
    expect(citationFindings(`Pinned by ${RUN_TEST}:9000.\n`, () => 10)).toEqual([
      `${DOC}:1: ${RUN_TEST}:9000 exceeds ${RUN_TEST} (10 lines)`,
    ]);
  });

  it('reports a scripts citation past the end of the file', () => {
    expect(citationFindings('See scripts/check-public-hygiene.mjs:3.\n', () => 2)).toEqual([
      `${DOC}:1: scripts/check-public-hygiene.mjs:3 exceeds scripts/check-public-hygiene.mjs (2 lines)`,
    ]);
  });

  it('reports an action.yml citation past the end of the file', () => {
    const findings = citationFindings('See action.yml:40-50.\n', (file) =>
      file === 'action.yml' ? 20 : undefined
    );
    expect(findings).toEqual([`${DOC}:1: action.yml:40-50 exceeds action.yml (20 lines)`]);
  });

  it('accepts in-range citations of tests, examples, scripts and action.yml', () => {
    const text = `See ${RUN_TEST}:2, examples/validate-action.test.ts:3, scripts/release-smoke.mjs:1-2 and action.yml:4.\n`;
    expect(citationFindings(text, () => 4)).toEqual([]);
  });

  it('range-checks nothing in a path that is not a source file', () => {
    expect(citationFindings('See README.md:31-33.\n', () => 1)).toEqual([]);
  });

  it('reports a quoted test name that is not in the cited file', () => {
    expect(citationFindings(`Pinned by "no such test" in ${RUN_TEST}.\n`, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "no such test"`,
    ]);
  });

  it('accepts a quoted test name wrapped onto the next line', () => {
    expect(citationFindings(`Pinned by "does not\nthrow" in ${RUN_TEST}.\n`, () => 10, DOC, titled)).toEqual([]);
  });

  it('reports a parenthetical test name that is not the exact title', () => {
    expect(citationFindings(`Pinned by ${RUN_TEST}:2 ("does not").\n`, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "does not"`,
    ]);
  });

  it('reports a line that falls outside the named test', () => {
    const findings = citationFindings(`Pinned by ${RUN_TEST}:9 ("does not throw").\n`, () => 20, DOC, () => [
      { name: 'does not throw', start: 2, end: 5 },
    ]);
    expect(findings).toEqual([
      `${DOC}:1: ${RUN_TEST}:9 ("does not throw") is outside that test (lines 2-5)`,
    ]);
  });

  it('accepts a line inside the named test', () => {
    const findings = citationFindings(`Pinned by ${RUN_TEST}:3 ("does not throw").\n`, () => 20, DOC, () => [
      { name: 'does not throw', start: 2, end: 5 },
    ]);
    expect(findings).toEqual([]);
  });

  it('checks every quoted title in a list, not only the last', () => {
    const text = `Pinned by "missing one", "missing two" and "does not throw" in ${RUN_TEST}.\n`;
    expect(citationFindings(text, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "missing one"`,
      `${DOC}:1: ${RUN_TEST} has no test named "missing two"`,
    ]);
  });

  it('checks a follow-on line against the same file', () => {
    expect(citationFindings(`Pinned by ${RUN_TEST}:2, 58, 66 and 75.\n`, () => 10)).toEqual([
      `${DOC}:1: ${RUN_TEST}:58 exceeds ${RUN_TEST} (10 lines)`,
      `${DOC}:1: ${RUN_TEST}:66 exceeds ${RUN_TEST} (10 lines)`,
      `${DOC}:1: ${RUN_TEST}:75 exceeds ${RUN_TEST} (10 lines)`,
    ]);
  });

  it('checks a follow-on range after a short phrase against the same file', () => {
    expect(citationFindings(`See ${GATE}:1-2 for the level, and 50-60 for the run.\n`, () => 10)).toEqual([
      `${DOC}:1: ${GATE}:50-60 exceeds ${GATE} (10 lines)`,
    ]);
  });

  it('rejects a title that matches only an it.skip', () => {
    const src = "  it.skip('hidden', () => {});\n  it('shown', () => {});\n";
    expect(
      citationFindings(`Pinned by "hidden" in ${RUN_TEST}.\n`, () => 10, DOC, () => testDeclarations(src))
    ).toEqual([`${DOC}:1: ${RUN_TEST} has no runnable test named "hidden"`]);
  });

  it('rejects a title that matches only a test inside describe.skip', () => {
    const src = [
      "describe.skip('suite', () => {",
      "  it('hidden', () => {});",
      '});',
      "it('shown', () => {});",
      '',
    ].join('\n');
    expect(
      citationFindings(`Pinned by "hidden" in ${RUN_TEST}.\n`, () => 10, DOC, () => testDeclarations(src))
    ).toEqual([`${DOC}:1: ${RUN_TEST} has no runnable test named "hidden"`]);
  });

  it('rejects a title whose only it( is inside a block comment', () => {
    const src = ['/*', "  it('hidden', () => {});", '*/', ''].join('\n');
    expect(
      citationFindings(`Pinned by "hidden" in ${RUN_TEST}.\n`, () => 10, DOC, () => testDeclarations(src))
    ).toEqual([`${DOC}:1: ${RUN_TEST} has no test named "hidden"`]);
  });

  it('rejects a title whose only it( is inside a template literal', () => {
    const src = ['const example = `', "  it('hidden', () => {});", '`;', ''].join('\n');
    expect(
      citationFindings(`Pinned by "hidden" in ${RUN_TEST}.\n`, () => 10, DOC, () => testDeclarations(src))
    ).toEqual([`${DOC}:1: ${RUN_TEST} has no test named "hidden"`]);
  });

  it('rejects line 0', () => {
    expect(citationFindings(`See ${INIT}:0.\n`, () => 10)).toEqual([
      `${DOC}:1: ${INIT}:0 cites a line before 1`,
    ]);
  });

  it('rejects a quoted test title that has no "in"', () => {
    expect(citationFindings(`Pinned by "does not throw" ${RUN_TEST}.\n`, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: "does not throw" ${RUN_TEST} cites a test title with no "in"`,
    ]);
  });

  it('rejects a single-quoted test title', () => {
    expect(citationFindings(`Pinned by 'does not throw' in ${RUN_TEST}.\n`, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} is cited with a '-quoted title, which this check does not read`,
    ]);
  });

  it('rejects a backtick-quoted test title', () => {
    expect(citationFindings(`Pinned by \`does not throw\` in ${RUN_TEST}.\n`, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} is cited with a backtick-quoted title, which this check does not read`,
    ]);
  });

  it('checks a range written with to or through, and keeps checking the numbers after it', () => {
    const text = `Pinned by ${RUN_TEST}:1 (one), 2 to 3 (fail closed), 999 (gone)\nand 5 through 6000.\n`;
    expect(citationFindings(text, () => 10)).toEqual([
      `${DOC}:1: ${RUN_TEST}:999 exceeds ${RUN_TEST} (10 lines)`,
      `${DOC}:2: ${RUN_TEST}:5-6000 exceeds ${RUN_TEST} (10 lines)`,
    ]);
  });

  it('checks the end of a to range that closes a chain', () => {
    expect(citationFindings(`Pinned by ${RUN_TEST}:1, 2 and 3 to 9999, which drive it.\n`, () => 10)).toEqual([
      `${DOC}:1: ${RUN_TEST}:3-9999 exceeds ${RUN_TEST} (10 lines)`,
    ]);
  });

  it('checks a title cited in parentheses after its file with no line', () => {
    const text = `Pinned by ${RUN_TEST} ("no such test"): the refusal.\n`;
    expect(citationFindings(text, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "no such test"`,
    ]);
  });

  it('checks every title in a list after its file, joined by "and, separately,"', () => {
    const text = `Pinned by ${RUN_TEST} ("does not throw" and,\nseparately, "no such test").\n`;
    expect(citationFindings(text, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "no such test"`,
    ]);
  });

  it('checks a title after a comma or a possessive, with no line', () => {
    const text = `Pinned by ${RUN_TEST}, "gone one"\nand ${RUN_TEST}'s "gone two" describe block.\n`;
    expect(citationFindings(text, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "gone one"`,
      `${DOC}:2: ${RUN_TEST} has no test named "gone two"`,
    ]);
  });

  it('accepts a describe title after its file, but not a skipped one', () => {
    const src = [
      "describe('the suite', () => {",
      "  it('one', () => {});",
      '});',
      "describe.skip('the hidden suite', () => {",
      "  it('two', () => {});",
      '});',
      '',
    ].join('\n');
    const text = `Pinned by ${RUN_TEST} ("the suite") and ${RUN_TEST} (describe block "the hidden suite").\n`;
    expect(citationFindings(text, () => 10, DOC, () => testDeclarations(src))).toEqual([
      `${DOC}:1: ${RUN_TEST} has no runnable test named "the hidden suite"`,
    ]);
  });

  it('does not take a describe title for a title cited with a line', () => {
    const src = ["describe('the suite', () => {", "  it('one', () => {});", '});', ''].join('\n');
    expect(
      citationFindings(`Pinned by ${RUN_TEST}:2 ("the suite").\n`, () => 10, DOC, () => testDeclarations(src))
    ).toEqual([`${DOC}:1: ${RUN_TEST} has no test named "the suite"`]);
  });

  it('checks a title cited in the same file against the test file named before it', () => {
    const text = `Pinned by "does not throw" in ${RUN_TEST}, plus "missing" in the same file.\n`;
    const findings = citationFindings(text, () => 10, DOC, (file) => (file === RUN_TEST ? titled() : undefined));
    expect(findings).toEqual([`${DOC}:1: ${RUN_TEST} has no test named "missing"`]);
  });

  it('rejects a title cited in the same file when no test file was named before it', () => {
    expect(citationFindings('Pinned by "present" in the same file.\n', () => 10, DOC, () => [])).toEqual([
      `${DOC}:1: "present" is cited in the same file, but no test file is named before it`,
    ]);
  });

  it('checks a title cited as also in a file', () => {
    expect(citationFindings(`Pinned by "missing", also in ${RUN_TEST}.\n`, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "missing"`,
    ]);
  });

  it('rejects a quoted title after a line that is not in parentheses', () => {
    expect(citationFindings(`Pinned by ${RUN_TEST}:2, "does not throw".\n`, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: ${RUN_TEST}:2 is followed by a quoted title outside parentheses, a citation form this check does not read; cite FILE:LINE ("title")`,
    ]);
  });

  it('rejects a line number in parentheses after a title', () => {
    const text = `Pinned by ${RUN_TEST}, "does not throw"\n(line 9999).\n`;
    expect(citationFindings(text, () => 10, DOC, titled)).toEqual([
      `${DOC}:1: a line number in parentheses after a quoted title is a citation form this check does not read; cite FILE:LINE ("title")`,
    ]);
  });

  it('rejects a ./ prefixed path', () => {
    expect(citationFindings(`See ./${GATE}:1.\n`, () => 10)).toEqual([
      `${DOC}:1: ./${GATE}:1 is a citation form this check does not read`,
    ]);
  });
});

describe('testDeclarations', () => {
  it('reads an it title and ends the test at the next one', () => {
    const src = ["  it('one', () => {", '  });', "  it('two', () => {});"].join('\n');
    expect(testDeclarations(src)).toEqual([
      { name: 'one', start: 1, end: 2 },
      { name: 'two', start: 3, end: 3 },
    ]);
  });

  it('reads an it.each title from the following line', () => {
    const src = ['  it.each(CASES)(', "    'refuses on a bare clone',", '    () => {}', '  );'].join('\n');
    expect(testDeclarations(src)).toEqual([{ name: 'refuses on a bare clone', start: 1, end: 4 }]);
  });

  it('reads an it.each title when the cases are an inline array', () => {
    const src = ['  it.each([', "    ['dep-guard', 'hook'],", "  ])('stops on a %s hook', () => {});"].join('\n');
    expect(testDeclarations(src)).toEqual([{ name: 'stops on a %s hook', start: 1, end: 3 }]);
  });

  it('reads an it.each title when a case contains a regular expression', () => {
    const src = [
      '  it.each([',
      '    [/lefthook-local\\.yml/],',
      "  ])('refuses to write over %s own generated hook', () => {});",
    ].join('\n');
    expect(testDeclarations(src)).toEqual([
      { name: 'refuses to write over %s own generated hook', start: 1, end: 3 },
    ]);
  });

  it('reads the tests after a template literal whose expression holds a regular expression', () => {
    const src = [
      'const line = `${raw.replace(/\'/g, "x")}`;',
      "it('after the literal', () => {});",
    ].join('\n');
    expect(testDeclarations(src)).toEqual([{ name: 'after the literal', start: 2, end: 2 }]);
  });

  it('reads a describe title as a describe', () => {
    const src = ["describe('the suite', () => {", "  it('one', () => {});", '});'].join('\n');
    expect(testDeclarations(src)).toEqual([
      { name: 'the suite', start: 1, end: 3, kind: 'describe' },
      { name: 'one', start: 2, end: 3 },
    ]);
  });
});

describe('topLevelDeclarations', () => {
  const names = (src) => topLevelDeclarations(src).map((decl) => decl.name);

  it('reads every top-level declaration kind', () => {
    const src = [
      'export function one() {}',
      'export async function two() {}',
      'function* three() {}',
      'export const FOUR = 4;',
      'let five = 5;',
      'export class Six {}',
      'export type Seven = string;',
      'export interface Eight {}',
      'export enum Nine { A }',
      'export const enum Ten { B }',
      'export default function eleven() {}',
      '',
    ].join('\n');
    expect(names(src)).toEqual([
      'one',
      'two',
      'three',
      'FOUR',
      'five',
      'Six',
      'Seven',
      'Eight',
      'Nine',
      'Ten',
      'eleven',
    ]);
  });

  it('does not read a declaration inside a function body, a template literal or a comment', () => {
    const src = [
      'export function outer() {',
      'const inner = 1;',
      '}',
      'const script = `',
      'function fromTemplate() {}',
      '`;',
      '/*',
      'function fromComment() {}',
      '*/',
      '// function fromLineComment() {}',
      '',
    ].join('\n');
    expect(names(src)).toEqual(['outer', 'script']);
  });

  it('names a member of a top-level class Class.member', () => {
    const src = [
      'export class GateError extends Error {',
      '  readonly code: string;',
      '  constructor(code: string) {',
      '    super(code);',
      '    const local = 1;',
      '  }',
      '  static from(raw: unknown): GateError {',
      '    return new GateError(String(raw));',
      '  }',
      '}',
      'const after = { member: 1 };',
      '',
    ].join('\n');
    expect(names(src)).toEqual([
      'GateError',
      'GateError.code',
      'GateError.constructor',
      'GateError.from',
      'after',
    ]);
  });

  it('reads the real exports of a source file', () => {
    const src = readFileSync(path.join(ROOT, 'packages/core/src/git-env.ts'), 'utf8');
    expect(names(src)).toEqual(['gitSpawnEnv']);
  });
});

describe('yamlKeyPaths', () => {
  const src = [
    'inputs:',
    '  trust-base:',
    '    default: ""',
    'runs:',
    '  steps:',
    '    - name: Run the gates',
    '      id: gates',
    '      run: echo hi',
    '    - name: No id',
    '      run: echo there',
    '',
  ].join('\n');

  it('names mapping keys by dotted path and list entries by id', () => {
    expect(yamlKeyPaths(src)).toEqual([
      'inputs',
      'inputs.trust-base',
      'inputs.trust-base.default',
      'runs',
      'runs.steps',
      'runs.steps.gates',
      'runs.steps.gates.name',
      'runs.steps.gates.id',
      'runs.steps.gates.run',
    ]);
  });
});

describe('symbolFindings', () => {
  const declared = (file) =>
    file === GATE ? ['checkGate', 'refusedTrustBase', 'GateResult', 'GateError.from'] : undefined;

  it('accepts a cited symbol the file declares', () => {
    const text = `The run is ${GATE}#checkGate, and its type ${GATE}#GateResult.\n`;
    expect(symbolFindings(text, declared)).toEqual([]);
  });

  it('accepts a cited class member', () => {
    expect(symbolFindings(`See ${GATE}#GateError.from.\n`, declared)).toEqual([]);
  });

  it('reports a cited symbol the file does not declare, naming the file and the nearest names', () => {
    expect(symbolFindings(`Pinned in\n${GATE}#checkGates.\n`, declared)).toEqual([
      `${DOC}:2: ${GATE} has no top-level declaration named "checkGates"; nearest: checkGate, GateResult, GateError.from`,
    ]);
  });

  it('reports a symbol whose declaration was renamed', () => {
    const text = `See ${GATE}#checkGate.\n`;
    const from = (src) => (file) =>
      file === GATE ? topLevelDeclarations(src).map((decl) => decl.name) : undefined;
    expect(symbolFindings(text, from('export function checkGate() {}\n'))).toEqual([]);
    expect(symbolFindings(text, from('export function judge() {}\n'))).toEqual([
      `${DOC}:1: ${GATE} has no top-level declaration named "checkGate"; nearest: judge`,
    ]);
  });

  it('reports a symbol cited in a file that does not exist', () => {
    const gone = 'packages/core/src/gone.ts';
    expect(symbolFindings(`See ${gone}#checkGate.\n`, declared)).toEqual([
      `${DOC}:1: ${gone}#checkGate cites ${gone}, which is not a source file`,
    ]);
  });

  it('accepts an action.yml key path that exists and reports one that does not', () => {
    const action = ['runs:', '  steps:', '    - name: Run the gates', '      id: gates', ''].join('\n');
    const keys = (file) => (file === 'action.yml' ? yamlKeyPaths(action) : undefined);
    expect(symbolFindings('See action.yml#runs.steps.gates.\n', keys)).toEqual([]);
    expect(symbolFindings('See action.yml#runs.steps.render.\n', keys)).toEqual([
      `${DOC}:1: action.yml has no key path named "runs.steps.render"; nearest: runs.steps.gates, runs.steps, runs.steps.gates.id`,
    ]);
  });

  it('rejects a ./ prefixed symbol citation', () => {
    expect(symbolFindings(`See ./${GATE}#checkGate.\n`, declared)).toEqual([
      `${DOC}:1: ./${GATE}#checkGate is a citation form this check does not read`,
    ]);
  });
});

const sources = {
  lineCount: () => 10,
  testsIn: () => [{ name: 'does not throw', start: 1, end: 4 }],
  symbolsIn: (file) => (file === GATE ? ['checkGate'] : undefined),
};

describe('line citations once refused', () => {
  it('reports every line citation into packages, tests, scripts and action.yml', () => {
    const text = `See ${GATE}:2, ${RUN_TEST}:3 ("does not throw"), scripts/release-smoke.mjs:1 and action.yml:4.\n`;
    const instead =
      'cites a line; cite a symbol (FILE#name), a test title, or an action.yml key path (action.yml#key.path) instead';
    expect(allFindings(text, sources, DOC, true)).toEqual([
      `${DOC}:1: ${GATE}:2 ${instead}`,
      `${DOC}:1: ${RUN_TEST}:3 ${instead}`,
      `${DOC}:1: scripts/release-smoke.mjs:1 ${instead}`,
      `${DOC}:1: action.yml:4 ${instead}`,
    ]);
  });

  it('still reads line citations while the rule is off', () => {
    expect(allFindings(`See ${GATE}:2.\n`, sources, DOC, false)).toEqual([]);
  });

  it('accepts symbol and test-title citations with the rule on', () => {
    const text = `See ${GATE}#checkGate, pinned by ${RUN_TEST} ("does not throw") and "does not throw" in ${RUN_TEST}.\n`;
    expect(allFindings(text, sources, DOC, true)).toEqual([]);
  });

  it.each([
    `${GATE} line 10`,
    `${GATE} (line 10)`,
    `line 10 of ${GATE}`,
    `${GATE}:L10`,
    `${GATE}#checkGate:10`,
    `${GATE} at lines 10-12`,
    `${GATE}#checkGate, line 10`,
  ])('refuses a line named in prose: %s', (form) => {
    const findings = allFindings(`See ${form} for it.\n`, sources, DOC, true);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatch(/names a line in prose/);
  });

  it('leaves prose about lines alone when no source path is beside it', () => {
    const text = `The report prints lines 1 to 4, and ${GATE}#checkGate runs the gate.\n`;
    expect(allFindings(text, sources, DOC, true)).toEqual([]);
  });

  it('is on for docs/INVARIANTS.md', () => {
    expect(LINE_CITATIONS_REFUSED).toBe(true);
  });
});

// What this repository's document needs beyond the conductor check this one is
// ported from: shell files, workflow files, paths written in backticks,
// abbreviated line citations, and titles written after "FILE by".
describe('shellDeclarations', () => {
  it('names the functions and variables declared at column zero', () => {
    const src = [
      '#!/usr/bin/env bash',
      'export GIT_NO_REPLACE_OBJECTS=1',
      'LIMIT=98304',
      'index="${COUNT:-0}"',
      'collect() {',
      '  local out="$1"',
      '  inner=2',
      '}',
      'function other {',
      '  :',
      '}',
      '# comment() {',
      'if [[ "$LIMIT" == 1 ]]; then',
      '  nested=1',
      'fi',
      '',
    ].join('\n');
    expect(shellDeclarations(src)).toEqual(['GIT_NO_REPLACE_OBJECTS', 'LIMIT', 'index', 'collect', 'other']);
  });
});

describe('shell and workflow citations', () => {
  const LIB = 'integrations/hooks/conductor-lib.sh';
  const CI = '.github/workflows/ci.yml';
  const SAMPLE = 'integrations/github-actions/conductor-drift-ci.yml.sample';
  const real = citationSources(ROOT);

  it('resolves a shell function and reports one the file does not declare', () => {
    expect(allFindings(`See \`${LIB}#intent_guard_gate_args\`.\n`, real)).toEqual([]);
    const findings = allFindings(`See \`${LIB}#intent_guard_gate_arg\`.\n`, real);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(
      `${LIB} has no top-level declaration named "intent_guard_gate_arg"; nearest: intent_guard_gate_args`
    );
  });

  it('resolves a workflow key path and a sample key path, and reports missing ones as key paths', () => {
    expect(
      allFindings(`See \`${CI}#jobs.build-test\` and \`${SAMPLE}#jobs.intent-guard-drift.steps\`.\n`, real)
    ).toEqual([]);
    expect(allFindings(`See \`${CI}#jobs.gone\`.\n`, real)[0]).toContain(`${CI} has no key path named "jobs.gone"`);
    expect(allFindings(`See \`${SAMPLE}#jobs.gone\`.\n`, real)[0]).toContain(
      `${SAMPLE} has no key path named "jobs.gone"`
    );
  });

  it('refuses a line citation into either', () => {
    const findings = allFindings(`See \`${LIB}:402\`, \`${CI}:46\` and \`${SAMPLE}:63\`.\n`, real);
    expect(findings).toHaveLength(3);
    for (const finding of findings) {
      expect(finding).toMatch(/ cites a line; /);
    }
  });
});

describe('line citations with no readable path', () => {
  it.each([
    'README.md:249',
    'package.json:11',
    'packages/cli/package.json:3',
    'trust-base.ts:101',
    'conductor-lib.sh:458',
    'conductor-drift-ci.yml.sample:63',
  ])('refuses %s', (cite) => {
    expect(allFindings(`See \`${cite}\`.\n`, sources, DOC, true)).toEqual([
      `${DOC}:1: ${cite} cites a line in a file this check does not resolve; write the full path with a symbol, or name the section or key in words`,
    ]);
  });

  it('refuses a bare line number in backticks that leans on an earlier path', () => {
    expect(allFindings(`See \`${GATE}#checkGate\` through \`:82\`.\n`, sources, DOC, true)).toEqual([
      `${DOC}:1: \`:82\` cites a line with no file; cite a symbol (FILE#name) instead`,
    ]);
  });

  it('leaves a time, a version and a URL port alone', () => {
    const text = 'At 10:30, v1.13.1: see http://localhost:8080 and ratio 2:1.\n';
    expect(allFindings(text, sources, DOC, true)).toEqual([]);
  });
});

describe('paths written in backticks', () => {
  it('checks a title before a file in backticks', () => {
    expect(allFindings(`Pinned by "gone" in \`${RUN_TEST}\`.\n`, sources)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "gone"`,
    ]);
  });

  it('checks titles after a file in backticks', () => {
    expect(allFindings(`Pinned by \`${RUN_TEST}\` ("does not throw" and "gone").\n`, sources)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "gone"`,
    ]);
  });

  it('rejects a backtick-quoted title before a file in backticks', () => {
    expect(allFindings(`Pinned by \`does not throw\` in\n\`${RUN_TEST}\`.\n`, sources)).toEqual([
      `${DOC}:1: ${RUN_TEST} is cited with a backtick-quoted title, which this check does not read`,
    ]);
  });

  it('refuses a line named in prose beside a file in backticks', () => {
    for (const form of [`\`${GATE}\` line 10`, `line 10 of \`${GATE}\``]) {
      const findings = allFindings(`See ${form}.\n`, sources, DOC, true);
      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatch(/names a line in prose/);
    }
  });
});

describe('a citation wrapped inside its own words', () => {
  it.each(['in the\nsame file', 'in the same\nfile', 'in\nthe same file'])('reads %j', (form) => {
    const text = `Pinned by "does not throw" in ${RUN_TEST} and "gone" ${form}.\n`;
    expect(allFindings(text, sources)).toHaveLength(1);
    expect(allFindings(text, sources)[0]).toMatch(/has no test named "gone"$/);
  });

  it('reads a describe block whose two words are on two lines', () => {
    expect(allFindings(`Pinned by ${RUN_TEST} (describe\nblock "gone").\n`, sources)).toEqual([
      `${DOC}:1: ${RUN_TEST} has no test named "gone"`,
    ]);
  });
});

describe('a title after "FILE by"', () => {
  it.each([
    `\`${RUN_TEST}\` by \`does not throw\``,
    `\`${RUN_TEST}\` by "does not throw"`,
    `${RUN_TEST}, by\n"does not throw"`,
  ])('is refused rather than passed unread: %s', (form) => {
    expect(allFindings(`Pinned in ${form}.\n`, sources)).toEqual([
      `${DOC}:1: ${RUN_TEST} is followed by "by" and a title, a citation form this check does not read; cite FILE ("title")`,
    ]);
  });
});

describe('a symbol on a path outside the source roots', () => {
  it.each([
    'gate.ts#nope',
    'src/gate.ts#checkGate',
    'conductor-lib.sh#nope',
    '../packages/core/src/gate.ts#checkGate',
    'README.md#nope',
    '.github/workflows/ci.yaml#jobs.gone',
    'packages/cli/package.json#files',
  ])('refuses %s', (cite) => {
    expect(allFindings(`See \`${cite}\`.\n`, sources)).toEqual([
      `${DOC}:1: ${cite} cites a name in a file this check does not resolve; write the full path from the repository root, or name the section or key in words`,
    ]);
  });

  it('leaves a full path, a URL fragment and an issue number alone', () => {
    const text = `See ${GATE}#checkGate, https://example.com/docs/README.md#usage and gate.ts (#172).\n`;
    expect(allFindings(text, sources)).toEqual([]);
  });
});

describe('a double-quoted title before a source file', () => {
  it.each([`, in ${RUN_TEST}`, `, in \`${RUN_TEST}\``, `,\nin\n\`${RUN_TEST}\``])(
    'is checked after a comma: "gone"%j',
    (rest) => {
      expect(allFindings(`Pinned by "does not throw" and "gone"${rest}.\n`, sources)).toEqual([
        expect.stringMatching(/run\.test\.ts has no test named "gone"$/),
      ]);
    }
  );

  it('is checked after a comma in the same file', () => {
    const text = `Pinned by "does not throw" in ${RUN_TEST}, and "gone", in the same file.\n`;
    expect(allFindings(text, sources)).toEqual([`${DOC}:1: ${RUN_TEST} has no test named "gone"`]);
  });

  it.each([`in ${GATE}`, `in \`${GATE}\``, `, in ${GATE}`])('is checked when the file is not a test file: %s', (rest) => {
    const none = { ...sources, testsIn: () => undefined };
    expect(allFindings(`Pinned by "gone"${rest.startsWith(',') ? '' : ' '}${rest}.\n`, none)).toEqual([
      `${DOC}:1: ${GATE} has no test named "gone"`,
    ]);
  });

  it('leaves backticked code beside a source file, and a quoted message beside a symbol, alone', () => {
    const text = `\`skipReason\` in \`${GATE}\`, \`x\`, in ${RUN_TEST}, and "blocked" in \`${GATE}#checkGate\`.\n`;
    expect(allFindings(text, sources)).toEqual([]);
  });
});

describe('a line number outside the backticks of its path', () => {
  it.each([`\`${GATE}\`:117`, `\`${GATE}\`:117-120`, '`action.yml`:4', '`gate.ts`:117', '`README.md`:249'])(
    'refuses %s',
    (cite) => {
      expect(allFindings(`See ${cite}.\n`, sources)).toEqual([
        `${DOC}:1: ${cite} cites a line; cite a symbol (FILE#name), a test title, or an action.yml key path (action.yml#key.path) instead`,
      ]);
    }
  );
});

describe('the script as pnpm lint runs it', () => {
  const SCRIPT = 'scripts/check-invariant-citations.mjs';
  const run = (root) => spawnSync(process.execPath, [path.join(root, SCRIPT)], { encoding: 'utf8' });

  it('exits non-zero and prints the finding for a bad document', () => {
    // The script finds the document from its own location, so a copy of it
    // sits in a temporary tree whose sources are links to the real ones.
    const root = mkdtempSync(path.join(tmpdir(), 'citations-'));
    try {
      mkdirSync(path.join(root, 'scripts'));
      mkdirSync(path.join(root, 'docs'));
      copyFileSync(path.join(ROOT, SCRIPT), path.join(root, SCRIPT));
      for (const name of ['node_modules', 'packages', 'examples', 'integrations', '.github', 'action.yml']) {
        symlinkSync(path.join(ROOT, name), path.join(root, name));
      }
      writeFileSync(path.join(root, DOC), `See \`${GATE}#noSuchName\`.\n`);
      const result = run(root);
      expect(result.stderr).toContain(`${DOC}:1: ${GATE} has no top-level declaration named "noSuchName"`);
      expect(result.status).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('exits 0 for the real document', () => {
    const result = run(ROOT);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('check-invariant-citations: every symbol, key path and test title');
    expect(result.status).toBe(0);
  });

  it('is run by the lint script in package.json, and can fail it', () => {
    const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    expect(scripts.lint.split(' && ')).toContain(`node ${SCRIPT}`);
    expect(scripts.lint).not.toMatch(/\|\||;/);
  });
});

describe('docs/INVARIANTS.md', () => {
  it('cites no line, no missing symbol or key path, and no missing test name', () => {
    const text = readFileSync(path.join(ROOT, DOC), 'utf8');
    expect(allFindings(text, citationSources(ROOT))).toEqual([]);
  });
});
