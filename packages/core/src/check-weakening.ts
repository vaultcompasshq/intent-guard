/**
 * Notes on a change that weakens the repository's own checks: a test skipped
 * or focused, a suppression added.
 *
 * NOTES ONLY. Nothing here is a reason or a finding. The notes are appended
 * to a gate result after its verdict is settled (withWeakeningNotes), and no
 * config key, flag or threshold turns them into anything more, or turns them
 * off: a switch the head could edit would let a change silence its own notes.
 *
 * The diff is hostile input. File names, line text and a waiver's action are
 * chosen by the author of the change, so a note carries the rule, the file,
 * the line number and a token from a fixed list, never the line itself.
 */

import type { GateResult } from "./gate.js";

/**
 * How much of a line is read, after its indent. The patterns below are linear
 * on text this short; a token past the bound is not seen.
 */
export const MAX_WEAKENING_LINE = 2000;

/** How many notes are listed before the rest are only counted. */
export const MAX_WEAKENING_NOTES = 50;

const MAX_WAIVER_DAYS = 30;
const MAX_PATH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;
const NOTE_SUFFIX = "Note only, does not block.";

type Language = "js" | "python" | "go";

const LANGUAGE_BY_EXTENSION: ReadonlyMap<string, Language> = new Map([
  ["js", "js"],
  ["jsx", "js"],
  ["mjs", "js"],
  ["cjs", "js"],
  ["ts", "js"],
  ["tsx", "js"],
  ["mts", "js"],
  ["cts", "js"],
  ["py", "python"],
  ["pyi", "python"],
  ["go", "go"],
]);

/** The file extensions this family reads, for the caller that asks git for a diff. */
export const WEAKENING_EXTENSIONS: readonly string[] = [...LANGUAGE_BY_EXTENSION.keys()];

function extensionOf(path: string): string {
  return path.slice(path.lastIndexOf(".") + 1);
}

// ---------------------------------------------------------------------------
// One line, split into code and comments
// ---------------------------------------------------------------------------

interface LineParts {
  /** The line without its comments and without the contents of its strings. */
  code: string;
  /** The text of each comment, without the opening marker. */
  comments: string[];
}

/**
 * Split one line without knowing what came before it. A line inside a block
 * comment is recognised only by a leading asterisk, and a line inside a
 * multi-line string is not recognised at all: it is read as code.
 */
function splitLine(raw: string, language: Language): LineParts {
  const trimmed = raw.trimStart();
  const truncated = trimmed.length > MAX_WEAKENING_LINE;
  const text = truncated ? trimmed.slice(0, MAX_WEAKENING_LINE) : trimmed;
  const lineComment = language === "python" ? "#" : "//";
  const hasBlockComments = language !== "python";
  const comments: string[] = [];
  // Quotes already searched for to the end of the line and not found, so a
  // line of unpaired quotes is searched once and not once per quote.
  const unclosed = new Set<string>();
  let code = "";
  let at = 0;

  const takeBlockComment = (from: number): void => {
    const end = text.indexOf("*/", from);
    comments.push(text.slice(from, end === -1 ? text.length : end));
    at = end === -1 ? text.length : end + 2;
  };

  if (hasBlockComments && /^\*(?:[\s/]|$)/.test(text)) takeBlockComment(0);

  while (at < text.length) {
    const char = text[at];
    if (text.startsWith(lineComment, at)) {
      comments.push(text.slice(at + lineComment.length));
      break;
    }
    if (hasBlockComments && text.startsWith("/*", at)) {
      takeBlockComment(at + 2);
      continue;
    }
    if (char === '"' || char === "'" || (char === "`" && language !== "python")) {
      const quote = language === "python" && text.startsWith(char.repeat(3), at) ? char.repeat(3) : char;
      const end = unclosed.has(quote) ? -1 : closingQuote(text, at + quote.length, quote);
      if (end === -1) {
        unclosed.add(quote);
      } else {
        code += quote + quote;
        at = end + quote.length;
        continue;
      }
      // Unclosed. A backtick or a triple quote runs on to a later line, and a
      // truncated line may close past the bound, so the rest is a string. A
      // plain quote cannot run on, so it is an apostrophe in JSX text or in a
      // regular expression, and the code after it is still code.
      if (quote.length === 3 || quote === "`" || truncated) break;
    }
    code += char;
    at += 1;
  }
  return { code, comments };
}

function closingQuote(text: string, from: number, quote: string): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text.startsWith(quote, i)) return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------
// The detectors
// ---------------------------------------------------------------------------

/**
 * One detector: the rule it reports under, the files it reads, and the fixed
 * tokens it names. `find` sees one added line, already split and bounded.
 */
interface Detector {
  rule: string;
  applies(path: string, language: Language): boolean;
  tokens: readonly {
    token: string;
    languages: readonly Language[];
    where: "code" | "comment";
    pattern: RegExp;
  }[];
}

const JS_TEST_FILE = /\.(?:test|spec|cy)\.[a-z]+$|(?:^|\/)(?:__tests__|tests?|e2e)\//;
const PYTHON_TEST_FILE = /(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.pyi?$|(?:^|\/)tests?\//;

// A chain that starts at a test function: it.skip, test.describe.only,
// describe.concurrent.skip. The start is required, so cursor.skip(10) and
// _.only() are not test skips.
const chained = (word: string): RegExp =>
  new RegExp(
    `(?<![\\w$.])(?:it|test|describe|suite|context|specify)(?:\\.[\\w$]{1,40}){0,4}\\.${word}(?![\\w$])`,
  );

const JS = ["js"] as const;
const PYTHON = ["python"] as const;
const GO = ["go"] as const;

const DETECTORS: readonly Detector[] = [
  {
    rule: "check-weakening/test-skipped-or-focused",
    applies: (path, language) =>
      (language === "js" && JS_TEST_FILE.test(path)) ||
      (language === "python" && PYTHON_TEST_FILE.test(path)),
    tokens: [
      { token: ".skip", languages: JS, where: "code", pattern: chained("skip") },
      { token: ".only", languages: JS, where: "code", pattern: chained("only") },
      { token: ".todo", languages: JS, where: "code", pattern: chained("todo") },
      { token: ".fixme", languages: JS, where: "code", pattern: chained("fixme") },
      { token: "xit", languages: JS, where: "code", pattern: /(?<![\w$.])xit[(.]/ },
      { token: "xdescribe", languages: JS, where: "code", pattern: /(?<![\w$.])xdescribe[(.]/ },
      {
        token: "pytest.mark.skip",
        languages: PYTHON,
        where: "code",
        pattern: /(?<![\w.])pytest\.mark\.skip(?!\w)/,
      },
      {
        token: "pytest.mark.skipif",
        languages: PYTHON,
        where: "code",
        pattern: /(?<![\w.])pytest\.mark\.skipif(?!\w)/,
      },
      {
        token: "pytest.mark.xfail",
        languages: PYTHON,
        where: "code",
        pattern: /(?<![\w.])pytest\.mark\.xfail(?!\w)/,
      },
      {
        token: "unittest skip",
        languages: PYTHON,
        where: "code",
        pattern: /^@(?:unittest\.)?skip(?!\w)/,
      },
      {
        token: "unittest skipIf",
        languages: PYTHON,
        where: "code",
        pattern: /^@(?:unittest\.)?skipIf(?!\w)/,
      },
      {
        token: "unittest skipUnless",
        languages: PYTHON,
        where: "code",
        pattern: /^@(?:unittest\.)?skipUnless(?!\w)/,
      },
    ],
  },
  {
    // The comment forms are matched where the tool that honours them looks:
    // at the start of a comment, so prose that mentions one is not reported.
    rule: "check-weakening/suppression-added",
    applies: () => true,
    tokens: [
      {
        token: "@ts-ignore",
        languages: JS,
        where: "comment",
        pattern: /^[\s/*]*@ts-ignore(?![\w-])/,
      },
      {
        token: "@ts-expect-error",
        languages: JS,
        where: "comment",
        pattern: /^[\s/*]*@ts-expect-error(?![\w-])/,
      },
      {
        // Not when another word follows, which is prose ("same as any other"),
        // unless that word is an operator that can follow a type.
        token: "as any",
        languages: JS,
        where: "code",
        pattern: /(?<![\w$])as\s+any(?![\w$])(?!\s+(?!(?:as|satisfies|instanceof|in)\b)[A-Za-z])/,
      },
      {
        token: "eslint-disable",
        languages: JS,
        where: "comment",
        pattern: /^[\s*]*eslint-disable(?![\w-])/,
      },
      {
        token: "eslint-disable-line",
        languages: JS,
        where: "comment",
        pattern: /^[\s*]*eslint-disable-line(?![\w-])/,
      },
      {
        token: "eslint-disable-next-line",
        languages: JS,
        where: "comment",
        pattern: /^[\s*]*eslint-disable-next-line(?![\w-])/,
      },
      {
        token: "noqa",
        languages: PYTHON,
        where: "comment",
        pattern: /(?:^|#)\s*(?:(?:ruff|flake8)\s*:\s*)?noqa(?!\w)/i,
      },
      {
        token: "type: ignore",
        languages: PYTHON,
        where: "comment",
        pattern: /(?:^|#)\s*type:\s*ignore(?=\s*(?:[[#]|$))/,
      },
      {
        token: "nolint",
        languages: GO,
        where: "comment",
        pattern: /^\s*nolint(?=[\s:]|$)/,
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// The diff
// ---------------------------------------------------------------------------

export interface WeakeningDetection {
  rule: string;
  token: string;
  path: string;
  /** The line number in the new file. */
  line: number;
  /** The text after a guard-waiver marker, or null when there is no marker. */
  waiver: string | null;
}

interface AddedLine {
  line: number;
  text: string;
  /** The line directly above in the new file, or null at the top of a hunk. */
  above: string | null;
}

/**
 * Every detection in the added lines of a unified diff. An added line whose
 * text, apart from its indent, was also removed from the same file is a moved
 * line and is not reported; one removed line excuses one added line.
 *
 * Hunks are read by the line counts in their headers, so added text that
 * looks like a file header or a hunk header stays text.
 */
export function findCheckWeakening(diff: string): WeakeningDetection[] {
  const detections: WeakeningDetection[] = [];
  let path: string | null = null;
  let added: AddedLine[] = [];
  let removed = new Map<string, number>();
  let oldLeft = 0;
  let newLeft = 0;
  let newLine = 0;
  let above: string | null = null;

  const finishFile = (): void => {
    if (path !== null) detections.push(...detectInFile(path, added, removed));
    path = null;
    added = [];
    removed = new Map();
  };

  let start = 0;
  while (start < diff.length) {
    const newline = diff.indexOf("\n", start);
    const end = newline === -1 ? diff.length : newline;
    const line = diff.slice(start, end);
    start = end + 1;

    if (oldLeft > 0 || newLeft > 0) {
      const text = line.slice(1);
      if (line[0] === "\\") continue; // "\ No newline at end of file"
      if (line[0] === "-") {
        oldLeft -= 1;
        const key = text.trim();
        removed.set(key, (removed.get(key) ?? 0) + 1);
        continue;
      }
      if (line[0] === "+") added.push({ line: newLine, text, above });
      else oldLeft -= 1;
      newLeft -= 1;
      newLine += 1;
      above = text;
      continue;
    }

    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      oldLeft = Number(hunk[1] ?? "1");
      newLine = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? "1");
      above = null;
    } else if (line.startsWith("--- ")) {
      finishFile();
    } else if (line.startsWith("+++ ")) {
      path = headerPath(line.slice(4));
    }
  }
  finishFile();
  return detections;
}

const C_ESCAPES: Readonly<Record<string, string>> = {
  a: "\x07",
  b: "\b",
  t: "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
};

/** The path in a "+++" header, or null for /dev/null (a deleted file). */
function headerPath(header: string): string | null {
  // Git ends a header whose path holds a space with a tab, and C-quotes a path
  // that holds a control character, a double quote or a backslash.
  const name = header.endsWith("\t") ? header.slice(0, -1) : header;
  const plain =
    name.startsWith('"') && name.endsWith('"')
      ? name
          .slice(1, -1)
          .replace(/\\([0-7]{3}|.)/gs, (_match, code: string) =>
            code.length === 3 ? String.fromCharCode(parseInt(code, 8)) : (C_ESCAPES[code] ?? code),
          )
      : name;
  return plain.startsWith("b/") ? plain.slice(2) : null;
}

function detectInFile(
  path: string,
  added: AddedLine[],
  removed: Map<string, number>,
): WeakeningDetection[] {
  const language = LANGUAGE_BY_EXTENSION.get(extensionOf(path));
  if (language === undefined) return [];
  const active = DETECTORS.filter((detector) => detector.applies(path, language));
  const detections: WeakeningDetection[] = [];

  for (const { line, text, above } of added) {
    const parts = splitLine(text, language);
    const hits = active.flatMap((detector) =>
      detector.tokens
        .filter(
          ({ languages, where, pattern }) =>
            languages.includes(language) &&
            (where === "code"
              ? pattern.test(parts.code)
              : parts.comments.some((comment) => pattern.test(comment))),
        )
        .map(({ token }) => ({ rule: detector.rule, token })),
    );
    if (hits.length === 0) continue;

    const key = text.trim();
    const moved = removed.get(key) ?? 0;
    if (moved > 0) {
      removed.set(key, moved - 1);
      continue;
    }

    const waiver = waiverText(parts, above === null ? null : splitLine(above, language));
    for (const hit of hits) detections.push({ ...hit, path, line, waiver });
  }
  return detections;
}

// ---------------------------------------------------------------------------
// The waiver
// ---------------------------------------------------------------------------

const WAIVER_MARKER = "guard-waiver:";

/**
 * The text after the marker, from a comment on the line or on the line
 * directly above. The line above counts only when it holds nothing but the
 * comment (or the braces JSX puts round one): a waiver at the end of a code
 * line belongs to that line and must not cover the next one too.
 */
function waiverText(line: LineParts, above: LineParts | null): string | null {
  const comments = [...line.comments];
  if (above !== null && /^[\s{}]*$/.test(above.code)) comments.push(...above.comments);
  for (const comment of comments) {
    const at = comment.indexOf(WAIVER_MARKER);
    if (at !== -1) return comment.slice(at + WAIVER_MARKER.length);
  }
  return null;
}

/** A calendar date as UTC midnight, or null when there is no such day. */
function calendarDay(text: string): number | null {
  const time = Date.parse(`${text}T00:00:00Z`);
  if (Number.isNaN(time)) return null;
  return new Date(time).toISOString().slice(0, 10) === text ? time : null;
}

/**
 * What the note says about the waiver. The three parts are a date, an action
 * and an issue reference; whether the action is a real plan is for a reader,
 * so all this asks is that there are words. The action is never printed.
 */
function describeWaiver(waiver: string | null, now: Date): string {
  if (waiver === null) return "no waiver";

  const date = /^\s*until\s+(\d{4}-\d{2}-\d{2})(?![\w-])/.exec(waiver)?.[1];
  const day = date === undefined ? null : calendarDay(date);
  const issue = /#([1-9]\d{0,9})(?!\w)/.exec(waiver);
  const action = waiver
    .slice(0, issue === null ? undefined : issue.index)
    .replace(/^\s*(?:until(?!\w))?[\s,]*[\d-]*/, "");

  const missing = [
    ...(day === null ? ["date"] : []),
    ...(/\p{L}{2}/u.test(action) ? [] : ["action"]),
    ...(issue === null ? ["issue"] : []),
  ];
  if (day === null || issue === null || missing.length > 0) {
    return `malformed waiver, missing: ${missing.join(", ")}`;
  }

  const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
  const reference = `issue #${issue[1]}`;
  if (day < today) return `waiver past its date ${date}, ${reference}`;
  if (day - today > MAX_WAIVER_DAYS * DAY_MS) {
    return `waiver date ${date} is more than ${MAX_WAIVER_DAYS} days ahead, ${reference}`;
  }
  return `waived until ${date}, ${reference}`;
}

// ---------------------------------------------------------------------------
// The notes
// ---------------------------------------------------------------------------

/**
 * A file name made safe to print: printable ASCII only, so a newline, a bidi
 * override or a look-alike letter is spelled out; no backtick, so it cannot
 * leave the code span it is printed in; and no "##[", which a GitHub Actions
 * log reads as a command wherever it stands on a line.
 */
function inertPath(path: string): string {
  const escaped = path
    .slice(0, MAX_PATH)
    .replace(
      /[^\x20-\x7e]|[\\`]|#(?=#\[)/gu,
      (char) => `\\u{${(char.codePointAt(0) ?? 0).toString(16)}}`,
    );
  const bounded = escaped.slice(0, MAX_PATH);
  return bounded.length < escaped.length || path.length > MAX_PATH ? `${bounded}...` : bounded;
}

/**
 * The notes for a diff, one string each, in the shape `GateResult.warnings`
 * already has: a rule id, a colon, and a sentence.
 *
 * `now` is the run's own clock, handed in by the caller. Nothing here reads a
 * date from the repository or from the environment.
 */
export function checkWeakeningNotes(diff: string, now: Date): string[] {
  const detections = findCheckWeakening(diff);
  const notes = detections
    .slice(0, MAX_WEAKENING_NOTES)
    .map(
      ({ rule, token, path, line, waiver }) =>
        `${rule}: "${token}" added at \`${inertPath(path)}\` line ${line}, ${describeWaiver(waiver, now)}. ${NOTE_SUFFIX}`,
    );

  const rest = detections.slice(MAX_WEAKENING_NOTES);
  if (rest.length > 0) {
    const counts = new Map<string, number>();
    for (const { rule } of rest) counts.set(rule, (counts.get(rule) ?? 0) + 1);
    const byRule = [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([rule, n]) => `${rule} ${n}`);
    notes.push(
      `check-weakening/more-not-listed: ${rest.length} more: ${byRule.join(", ")}. ${NOTE_SUFFIX}`,
    );
  }
  return notes;
}

/** The one note of a run whose diff could not be read. */
export const WEAKENING_NOT_CHECKED_NOTE = `check-weakening/not-checked: the diff against the base could not be read, so added skips and suppressions were not looked for. ${NOTE_SUFFIX}`;

/**
 * A gate result with the notes added to its warnings. The verdict is already
 * on the result and is copied as it is, so a note cannot reach it.
 */
export function withWeakeningNotes(result: GateResult, notes: readonly string[]): GateResult {
  return { ...result, warnings: [...result.warnings, ...notes] };
}
