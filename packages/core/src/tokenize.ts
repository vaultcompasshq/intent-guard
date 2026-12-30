// Generic, domain-agnostic tokenization shared by the drift scorer.
//
// The goal is NOT perfect NLP. It is a defensible, project-independent way to
// decide whether a changed path or a free-text signal "touches" an out-of-scope
// item or a constraint, without hardcoding any particular project's vocabulary.

import { slashFragmentMatches, trimTrailing } from "./linear-text.js";

// Words that carry no scope meaning. Kept small and generic.
const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with",
  "without", "no", "not", "new", "must", "should", "shall", "never", "do",
  "does", "did", "done", "only", "all", "any", "into", "from", "this", "that",
  "these", "those", "is", "are", "be", "been", "being", "explicit", "your",
  "our", "their", "its", "it", "as", "at", "by", "via", "use", "using",
  "add", "added", "adding", "change", "changes", "changed", "etc",
]);

// Generic file/path and code tokens that appear everywhere and therefore
// discriminate nothing. Matching on these produces noise, not signal.
const GENERIC_TOKENS = new Set([
  "index", "src", "lib", "dist", "build", "node", "modules", "test", "tests",
  "spec", "specs", "util", "utils", "types", "main", "app", "pkg", "package",
  "packages", "json", "yaml", "yml", "md", "ts", "tsx", "js", "jsx", "mjs",
  "cjs", "html", "css", "scss", "file", "files", "code", "config",
]);

// Tokens that appear in paths and meta-rules but rarely indicate drift alone.
export const CONSTRAINT_NOISE_TOKENS = new Set([
  "task", "tasks", "hooks", "hook", "component", "components", "web",
  "refactor", "beyond", "variant", "variants", "button", "buttons",
  "acceptable", "semantic", "design", "system", "tokens", "token", "raw",
  "what", "requires", "other", "only", "map", "controls", "nav", "links", "tab",
  "inline", "style", "styles", "always", "prefer",
]);

// When a prohibition mentions these, a path hit on a vendor name alone is weak.
export const OUT_OF_SCOPE_QUALIFIER_TOKENS = new Set([
  "production", "credential", "credentials", "secret", "secrets", "dashboard",
  "migration", "migrations", "deploy", "deployment", "billing", "stripe",
  "environment", "console", "operator", "vendor", "metadata", "manifest",
]);

const MIN_TOKEN_LENGTH = 3;

// Leading negation markers of a rule. "don't" tokenizes to "don", "won't" to
// "won", and "cannot" and "avoid" are ordinary tokens, so left in place they
// became terms to match and diluted coverage. Stacked markers ("Never, do
// not ...") are all removed.
const LEADING_NEGATION_RE =
  /^(?:no|do\s+not|don['’]?t|never|must\s+not|mustn['’]?t|should\s+not|shouldn['’]?t|shall\s+not|cannot|can['’]?t|will\s+not|won['’]?t|may\s+not|avoid)\b[\s,:;]*/i;

// A paired emphasis marker around words: it opens and closes off a word
// boundary, so the underscore inside payment_methods or id_rsa is never one.
const EMPHASIS_RE = /(?<![A-Za-z0-9])(\*\*|__|\*|_)(?=\S)(.+?)(?<=\S)\1(?![A-Za-z0-9])/g;

/**
 * Markdown emphasis and code spans removed, identifiers left whole: "**Never**
 * touch `payment_methods`" becomes "Never touch payment_methods".
 */
export function stripEmphasis(text: string): string {
  let out = text;
  for (;;) {
    const next = stripEmphasisOnce(out);
    if (next === out) return out;
    out = next;
  }
}

/** One step of stripEmphasis: code spans and one layer of paired emphasis. */
function stripEmphasisOnce(text: string): string {
  return text.replace(/`/g, "").replace(EMPHASIS_RE, "$2");
}

// A code span inside one word: a backtick pair around text with no backtick.
const CODE_SPAN_RE = /`[^`]+`/g;
// Private-use characters (U+E000 on) stand in for code spans while
// EMPHASIS_RE runs, so a word that already holds one is left to
// stripEmphasisOnce.
const PRIVATE_USE_RE = /\p{Co}/u;
const PRIVATE_USE_ALL_RE = /\p{Co}/gu;
const MAX_CODE_SPANS = 0x1900;

/**
 * One layer of paired emphasis removed from `text` with its code spans left
 * literal, backticks included, or null when nothing changed. CommonMark reads
 * the inside of a code span as literal text, so the underscores of
 * "_`__init__`_" inside the backticks are the name and only the outer pair is
 * emphasis: this gives "`__init__`", which the edge trim takes to "__init__".
 * stripEmphasisOnce removes the backticks first and so pairs the dunder's own
 * underscores (the 2026-11-01 audit's B1); its form is kept as well.
 */
function stripEmphasisOutsideCode(text: string): string | null {
  if (!text.includes("`") || PRIVATE_USE_RE.test(text)) return null;
  const spans: string[] = [];
  const masked = text.replace(CODE_SPAN_RE, (span) => {
    spans.push(span);
    return String.fromCharCode(0xe000 + spans.length - 1);
  });
  // With no pair at all, the lone backtick is literal text too, as in
  // CommonMark: "_Dockerfile`s_" is an italic possessive (2026-11-06 B1).
  if (spans.length > MAX_CODE_SPANS) return null;
  const stripped = masked.replace(EMPHASIS_RE, "$2");
  if (stripped === masked) return null;
  return stripped.replace(PRIVATE_USE_ALL_RE, (c) => spans[c.charCodeAt(0) - 0xe000]);
}

// The glyphs read as a possessive's apostrophe, and only these, 31: ASCII,
// U+2019, U+2018, U+02BC (modifier letter apostrophe), U+00B4 (acute),
// U+2032 (prime), U+FF07 (fullwidth), a backtick, U+201B (reversed-9 quote),
// U+02B9 (modifier prime), U+055A (Armenian), U+A78C and U+A78B (saltillo,
// small and capital), U+2035 (reversed prime), U+FF40 (fullwidth grave),
// U+02C8 (modifier vertical line), U+02BB and U+02BD (modifier turned and
// reversed comma), U+05F3 (geresh), U+1FBF (psili), U+1FBD (koronis),
// U+02EE (modifier double apostrophe), U+0313 and U+0343 (combining comma
// above, combining koronis), U+2033 (double prime), U+275B and U+275C (comma
// quote ornaments), U+FE10 (vertical comma), and U+1FFD, U+1FEF, U+0374, the
// canonical equivalents of U+00B4, the backtick and U+02B9. Nothing else.
// Built from code points so the source stays ASCII and no glyph is invisible.
const fromPoints = (...points: number[]): string => String.fromCodePoint(...points);
const POSSESSIVE_APOSTROPHES = fromPoints(
  0x27, 0x2019, 0x2018, 0x02bc, 0x00b4, 0x2032, 0xff07, 0x60,
  0x201b, 0x02b9, 0x055a, 0xa78c, 0x2035, 0xff40, 0x02c8,
  0x02bb, 0x02bd, 0x05f3, 0x1fbf, 0x1fbd, 0x02ee, 0x0313, 0x2033,
  0x275c, 0xfe10, 0xa78b, 0x0343, 0x1ffd, 0x1fef, 0x0374, 0x275b,
);
/** The possessive glyph set, one string per glyph; for the tests. */
export const POSSESSIVE_APOSTROPHE_SET: readonly string[] = Object.freeze([...POSSESSIVE_APOSTROPHES]);
// A singular possessive "'s" after at least one other character: one glyph
// of the set, any combining marks after it (U+0301 and others), then the s
// in either case, ASCII or fullwidth (U+FF53, U+FF33), and any combining
// marks after that. The apostrophe may close a quote of its own:
// "'Dockerfile''s".
const POSSESSIVE_RE = new RegExp(
  `(?<=.)[${POSSESSIVE_APOSTROPHES}]\\p{M}*[sS${fromPoints(0xff53, 0xff33)}]\\p{M}*$`,
  "u",
);
// A plural or bare trailing possessive, "Payments'": one glyph of the set
// and any combining marks after it, at the end, after at least one other
// character. trimEdges already removes the glyphs that are punctuation or
// symbols, but not the nine letters (U+02BC, U+02B9, U+02C8, U+A78C, U+A78B,
// U+02BB, U+02BD, U+02EE, U+0374), the combining U+0313 and U+0343, or a
// glyph with a combining mark after it; this reduction removes each of them.
const TRAILING_APOSTROPHE_RE = new RegExp(`(?<=.)[${POSSESSIVE_APOSTROPHES}]\\p{M}*$`, "u");

/**
 * The thing a rule prohibits: the rule with its list marker, emphasis and
 * leading negation markers removed ("Don't modify billing" -> "modify
 * billing"). Matchers are built from this; the rule text itself is kept as
 * written everywhere else. A rule with no leading marker comes back trimmed.
 */
export function prohibitedSubject(rule: string): string {
  let text = stripEmphasis(rule.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")).trim();
  for (;;) {
    const next = text.replace(LEADING_NEGATION_RE, "").trim();
    if (next === text || next.length === 0) return text;
    text = next;
  }
}

/**
 * Break text into normalized, meaningful tokens.
 *
 * - splits camelCase (`useWebSocket` -> use web socket)
 * - splits on any non-alphanumeric boundary (paths, snake_case, punctuation)
 * - lowercases, drops stopwords, generic file/code tokens, and short tokens
 */
export function tokenize(text: string): Set<string> {
  const spaced = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  const raw = spaced
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

  const tokens = new Set<string>();
  for (const word of raw) {
    if (word.length < MIN_TOKEN_LENGTH) continue;
    if (STOPWORDS.has(word)) continue;
    if (GENERIC_TOKENS.has(word)) continue;
    tokens.add(word);
  }
  return tokens;
}

/**
 * Two tokens match if they are equal, or one contains the other and the
 * shorter token is at least 4 characters (handles plurals/stems like
 * stub/stubbed, score/scores -- while avoiding noise from 3-char fragments).
 */
export function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.includes(a)) return true;
  if (b.length >= 4 && a.includes(b)) return true;
  return false;
}

/** Tokens of `set` that have a match in `other`. */
export function intersectingTokens(set: Set<string>, other: Set<string>): string[] {
  const hits: string[] = [];
  for (const a of set) {
    for (const b of other) {
      if (tokensMatch(a, b)) {
        hits.push(a);
        break;
      }
    }
  }
  return hits;
}

/**
 * Discriminating tokens of `text`: its tokens minus any token that also
 * describes the agreed in-scope work. A token shared with in-scope is not
 * evidence of drift -- e.g. "PDF export" vs in-scope "CSV export" both reduce
 * to "export", so "export" is removed and only "pdf" remains discriminating.
 */
export function discriminatingTokens(
  text: string,
  scopeTokens: Set<string>,
): Set<string> {
  const tokens = tokenize(text);
  const result = new Set<string>();
  for (const t of tokens) {
    let shared = false;
    for (const s of scopeTokens) {
      if (tokensMatch(t, s)) {
        shared = true;
        break;
      }
    }
    if (!shared) result.add(t);
  }
  return result;
}

/** Path segments from `/`, `.`, `-`, `_` -- used to avoid substring false positives. */
export function pathSegmentTokens(path: string): Set<string> {
  const segments = new Set<string>();
  const normalized = path.toLowerCase().replace(/\\/g, "/");
  for (const part of normalized.split("/")) {
    if (!part) continue;
    for (const piece of part.split(/[._-]+/)) {
      if (piece.length < MIN_TOKEN_LENGTH) continue;
      if (STOPWORDS.has(piece)) continue;
      if (GENERIC_TOKENS.has(piece)) continue;
      segments.add(piece);
    }
  }
  return segments;
}

/**
 * Tokens the path-category classifier in drift.ts pushes onto a changed path.
 * They count as ordinary evidence: they only exist when a matching path
 * shape actually changed.
 */
export const CATEGORY_TOKENS = new Set([
  "source",
  "readme",
  "documentation",
  "metadata",
  "dependency",
  "manifest",
  "api",
  "endpoint",
  "test",
]);

export type MatchStrength = "strong" | "partial" | "none";

export interface MatchThresholds {
  strong_coverage?: number;
  partial_coverage?: number;
}

/**
 * Coverage gate. Replaces any-shared-token matching. `matched` is already
 * the overlap; this decides whether that overlap is enough to count.
 * Stopwords are never evidence. For constraints, pass
 * CONSTRAINT_NOISE_TOKENS as extra never-evidence (the 1.0.5 false-positive
 * guard). Category tokens count as ordinary evidence. Strong is coverage
 * at or above strong_coverage with at least one non-noise evidence token.
 * Partial is coverage at or above partial_coverage.
 */
export function matchStrength(
  discriminating: Set<string>,
  matched: string[],
  thresholds: MatchThresholds = {},
  extraNeverEvidence?: ReadonlySet<string>,
): MatchStrength {
  const strongCoverage = thresholds.strong_coverage ?? 0.5;
  const partialCoverage = thresholds.partial_coverage ?? 0.3;
  const evidence = evidenceTokens(matched, extraNeverEvidence);
  if (evidence.length === 0) return "none";
  if (discriminating.size === 0) return "none";
  const coverage = evidence.length / discriminating.size;
  if (coverage >= strongCoverage) return "strong";
  if (coverage >= partialCoverage) return "partial";
  return "none";
}

/** The matched tokens that can count: no stopword, and none of `extraNeverEvidence`. */
export function evidenceTokens(matched: string[], extraNeverEvidence?: ReadonlySet<string>): string[] {
  return matched.filter((token) => !STOPWORDS.has(token) && !extraNeverEvidence?.has(token));
}

// What the tokenizer leaves of a contraction: "isn't" is "isn" and "can't" is
// "can" (the "t" is too short to be a token). Written without the apostrophe,
// the whole word is one token, "isnt". Every "n't" form LEADING_NEGATION_RE
// strips from the start of a rule must have its fragment here.
const NEGATION_FRAGMENTS = [
  "can", "won", "don", "doesn", "didn", "isn", "aren", "wasn", "weren",
  "hasn", "haven", "hadn", "shouldn", "mustn", "couldn", "wouldn", "needn",
];

// Words that do not count toward the two words capLoneContainedWord needs:
// negation and modal words left inside a rule ("Authentication can't change"
// leaves "can"; only a leading one is stripped by prohibitedSubject), action
// words, which say what is prohibited and not what it is prohibited on
// ("modify authentication" names one thing), and generic nouns ("the
// authentication flow"). Used for that count only: every word here is still a
// token everywhere else, for matching, coverage and in_scope subtraction.
// "must", "should", "never", "change", "changes", "changed", "code" and
// "modules" are not here because they are in STOPWORDS or GENERIC_TOKENS and
// never become tokens.
const UNCOUNTED_WORDS = new Set([
  ...NEGATION_FRAGMENTS, ...NEGATION_FRAGMENTS.map((fragment) => `${fragment}t`),
  "cannot", "will", "may", "ever",
  "changing",
  "modify", "modifies", "modified", "modifying", "modification", "modifications",
  "touch", "touches", "touched", "touching",
  "edit", "edits", "edited", "editing",
  "alter", "alters", "altered", "altering",
  "update", "updates", "updated", "updating",
  "rewrite", "rewrites", "rewriting", "rewritten",
  "remove", "removes", "removed", "removing",
  "delete", "deletes", "deleted", "deleting",
  "refactor", "refactors", "refactored", "refactoring",
  "weaken", "weakens", "weakened", "weakening",
  "disable", "disables", "disabled", "disabling",
  "bypass", "bypasses", "bypassed", "bypassing",
  "break", "breaks", "breaking", "broken",
  "replace", "replaces", "replaced", "replacing",
  "regenerate", "regenerates", "regenerated", "regenerating",
  "flow", "flows", "logic", "system", "systems", "module", "layer", "layers",
  "handling", "behavior", "behaviors", "behaviour", "behaviours", "path", "paths",
]);

const MAX_STEM_LEFTOVER = 4;

// Words ending in "s" that are not read as a plural: "wordpress",
// "consensus", "diagnosis", "mechanics", "timeseries".
const NOT_A_PLURAL_RE = /(?:ss|us|is|ics|series|species)$/;
// Plurals formed with "es": "patches", "indexes", "hashes", "classes", and
// "policies", whose singular is as long as what "es" leaves. Any other "es"
// may belong to the singular ("warehouses", "caches"), so only its "s" goes.
const ES_PLURAL_RE = /(?:ss|x|sh|[^aeiou]ch|[^aeiou]i)es$/;

/**
 * How many letters of a regular plural ending `word` has: 2 for "es", 1 for
 * "s", 0 when it is not read as a plural. Spelling is all it looks at, so a
 * word such as "sometimes" counts as one. It feeds the leftover count in
 * matchesClosely and nothing else: it never decides whether two words match.
 */
function pluralEndingLength(word: string): number {
  if (!word.endsWith("s") || NOT_A_PLURAL_RE.test(word)) return 0;
  return ES_PLURAL_RE.test(word) ? 2 : 1;
}

/**
 * Whether `token` matches the rule word `word` as more than a loose
 * containment: `token` starts with the whole of `word` (equal included, and
 * whatever is left over: "billing" in `billingservice`), or `token` is a
 * prefix stem of `word`, with a short ending left over (`lock` in
 * "lockfile"). A regular plural ending is not part of what is left over, so
 * "lockfiles" is judged as "lockfile". `auth` in "authentication" is loose.
 */
function matchesClosely(word: string, token: string): boolean {
  if (token.startsWith(word)) return true;
  return (
    token.length >= 4 &&
    word.startsWith(token) &&
    word.length - pluralEndingLength(word) - token.length <= MAX_STEM_LEFTOVER
  );
}

/**
 * Caps a strong match at partial when its only evidence is one loosely
 * contained word (matchesClosely is false for every target token:
 * "authentication" against `auth`, "attestation" against `test`) and the rule
 * has two or more words outside UNCOUNTED_WORDS. "Do not modify
 * authentication" has one, so it stays strong on `auth`. It never raises a
 * strength and never returns "none", whatever the thresholds are.
 */
export function capLoneContainedWord<S extends MatchStrength>(
  strength: S,
  discriminating: ReadonlySet<string>,
  matched: string[],
  target: ReadonlySet<string>,
  extraNeverEvidence?: ReadonlySet<string>,
): S | "partial" {
  if (strength !== "strong") return strength;
  const evidence = evidenceTokens(matched, extraNeverEvidence);
  // A slash fragment is not a word of `discriminating`, and is not loose.
  if (evidence.length !== 1 || !discriminating.has(evidence[0])) return strength;
  for (const token of target) {
    if (matchesClosely(evidence[0], token)) return strength;
  }
  const counted = [...discriminating].filter((word) => !UNCOUNTED_WORDS.has(word));
  return counted.length >= 2 ? "partial" : strength;
}

/** Slash-joined path fragments in `text`, as lowercase whole segments. */
export function slashJoinedFragments(text: string): string[][] {
  const fragments: string[][] = [];
  // A Windows path is a path: "src\Dockerfile" is src/Dockerfile.
  // slashFragmentMatches is /[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]*)+/g in one
  // linear pass; the pattern itself retried every position of a long run.
  for (const match of slashFragmentMatches(text.replace(/\\/g, "/"))) {
    // A segment never ends in sentence punctuation: "src/Dockerfile." at the
    // end of a sentence is the path src/Dockerfile.
    const segments = match
      .split("/")
      .map((segment) => trimTrailing(segment, ".,;:!?").toLowerCase())
      .filter(Boolean);
    if (segments.length === 0) continue;
    fragments.push(segments);
  }
  return fragments;
}

/** True when `path` contains `segments` as consecutive whole path parts. */
export function pathHasConsecutiveSegments(
  path: string,
  segments: string[],
): boolean {
  if (segments.length === 0) return false;
  const parts = path
    .toLowerCase()
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);
  if (parts.length < segments.length) return false;
  for (let i = 0; i <= parts.length - segments.length; i++) {
    if (segments.every((segment, offset) => parts[i + offset] === segment)) {
      return true;
    }
  }
  return false;
}

/**
 * Slash-joined fragments in `text` that appear as consecutive whole
 * segments on a changed path. Order matters; no substring matches.
 */
export function slashJoinedPathHits(
  text: string,
  changedPaths: string[],
): string[] {
  const hits: string[] = [];
  const seen = new Set<string>();
  for (const segments of slashJoinedFragments(text)) {
    if (!changedPaths.some((path) => pathHasConsecutiveSegments(path, segments))) {
      continue;
    }
    const key = segments.join("/");
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push(key);
  }
  return hits;
}

// Relative "./" and "../" prefixes, or a lone leading "/", before a name:
// "./Dockerfile", "../../CHANGELOG.md".
const LEADING_PATH_RE = /^(?:\.{1,2}\/)+|^\/(?!\/)/;
// A footnote, note or reference-link marker after a name: "Dockerfile[^1]",
// "Dockerfile[1].", "[CHANGELOG.md][1]". Never a whole bracketed word.
const TRAILING_MARKER_RE = /(?<=[^\s[])\[[^\][]*\][.,;:!?]*$/;
// A markdown link inside one word: "[CHANGELOG.md](./CHANGELOG.md)", or the
// last word of "[the Dockerfile](./Dockerfile)".
const LINK_RE = /^(.*)\]\(([^()\s]*)\)(.*)$/;
// A "*.ext" glob with emphasis stars around it: "*.pem*", "**.pem**".
const STARRED_GLOB_RE = /^\*+(\.[^./*]+)\*+$/;
// Any Unicode punctuation, symbol or format character: quotes of every
// script, sentence marks of every script, "$", "@", "#", backticks, angle
// brackets, zero-width spaces and soft hyphens. A class, never a list, so a
// wrapper nobody listed is still trimmed.
const EDGE_CHAR_RE = /[\p{P}\p{S}\p{Cf}]/u;
// What the edge trim leaves in place. "_" is part of an identifier
// (old_payment_, __init__) and only paired emphasis removes it; "/" and "\"
// belong to paths; a leading "." starts a dotfile (.env); and a leading "~"
// is a home directory, which names nothing here by ruling (~/Dockerfile).
const KEEP_LEADING = new Set(["_", "/", "\\", ".", "~"]);
const KEEP_TRAILING = new Set(["_", "/", "\\"]);
// A markdown backslash escape: a backslash before ASCII punctuation
// ("payment\_methods", "\*.pem"). A backslash before anything else is left
// for the Windows-path reading.
const MARKDOWN_ESCAPE_RE = /\\([!-/:-@[-`{-~])/g;
// An HTML tag ("<code>", "</kbd>", "<br/>"). It must open with a letter, so
// "<./Dockerfile>" (a link target) is not one.
const HTML_TAG_RE = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g;
// An HTML element with its closing tag ("<code>...</code>"). Removing only
// paired tags keeps a lone "<Dockerfile>" inside one for the angle-bracket
// reading.
const HTML_ELEMENT_RE = /<([A-Za-z][A-Za-z0-9-]*)(?:\s[^<>]*)?>(.*?)<\/\1\s*>/g;
// A cap on the forms one word is reduced through; real words reach a few
// dozen at most.
const MAX_WORD_FORMS = 512;

/**
 * The edge trims of `word`: characters in EDGE_CHAR_RE, except those the
 * KEEP sets name, taken from its ends. Three forms: `word` trimmed all the
 * way at both ends, and `word` with one character trimmed at the start only
 * or at the end only. wordForms applies every reduction to every form it
 * finds, so the one-character steps reach every partial trim as well: each
 * number of characters off the start combined with each number off the end.
 * A name that itself starts or ends with a symbol ("+layout", "!important",
 * "init.el~", "#init.el#") is one of those partial trims, so "+layout" in
 * '"+layout".' is still reached, never only "layout" (the 2026-10-28
 * audit's B1). A partial trim sits L + T steps deep, so heavy wrapping can
 * run the search into MAX_WORD_FORMS first; namesChangedFile then answers
 * the same question with edgeWraps (the review of 44e4cd7, M1). Emphasis stars are trimmed too; the form before the trim is
 * kept, and stripEmphasisOnce reads its pairs anywhere in the word, so a
 * trim never loses a pair ("**payment**_methods"). The one star the leading
 * trim stops at is the star of a "*.ext" glob, a star with a "." right after
 * it: "'*.pem'." trims to "*.pem", never to ".pem" (the c5532a3 review's M1,
 * where no form of the word was the glob any more).
 */
function trimEdges(word: string): string[] {
  const chars = [...word];
  const { start, end } = edgeBounds(chars);
  const out = [chars.slice(start, end).join("")];
  if (chars.length > 0 && edgeLeading(chars, 0)) out.push(chars.slice(1).join(""));
  if (chars.length > 0 && edgeTrailing(chars, chars.length - 1)) out.push(chars.slice(0, -1).join(""));
  return out;
}

const edgeTrimmable = (c: string, keep: Set<string>): boolean => EDGE_CHAR_RE.test(c) && !keep.has(c);
/** Whether chars[i] is one the leading trim removes: never a "*.ext" glob's own star. */
const edgeLeading = (chars: string[], i: number): boolean =>
  edgeTrimmable(chars[i], KEEP_LEADING) && !(chars[i] === "*" && chars[i + 1] === ".");
const edgeTrailing = (chars: string[], i: number): boolean => edgeTrimmable(chars[i], KEEP_TRAILING);

/** Where the full edge trim of `chars` starts and ends. */
function edgeBounds(chars: string[]): { start: number; end: number } {
  let start = 0;
  let end = chars.length;
  while (start < end && edgeLeading(chars, start)) start++;
  while (end > start && edgeTrailing(chars, end - 1)) end--;
  return { start, end };
}

/**
 * Whether some partial edge trim of `word` is exactly `target`: `word` is
 * `target` with only leading-trimmable characters before it and only
 * trailing-trimmable characters after it. The same answer the one-character
 * trims give through wordForms, computed directly in time linear in the
 * word, for a word whose form search reached MAX_WORD_FORMS. The word is
 * scanned once (edgeScan) and reused for every changed path, and a cheap
 * test rejects nearly every path before any scan: the match must contain the
 * word's core (what the full trim leaves), so the target must contain it;
 * and a word that is all edge characters can only match a target that is
 * too. So a capped word against thousands of paths stays cheap (the
 * re-review of 7a081fc, R2).
 */
interface EdgeScan {
  chars: string[];
  // Every character before firstKept is leading-trimmable; every character
  // from lastKept on is trailing-trimmable.
  firstKept: number;
  lastKept: number;
  // chars[firstKept, lastKept), or "" when the two ends overlap and every
  // character of the word is an edge character.
  core: string;
}

function edgeScan(word: string): EdgeScan {
  const chars = [...word];
  let firstKept = 0;
  while (firstKept < chars.length && edgeLeading(chars, firstKept)) firstKept++;
  let lastKept = chars.length;
  while (lastKept > 0 && edgeTrailing(chars, lastKept - 1)) lastKept--;
  const core = firstKept < lastKept ? chars.slice(firstKept, lastKept).join("") : "";
  return { chars, firstKept, lastKept, core };
}

/** Whether every character of `text` is in EDGE_CHAR_RE. */
const allEdge = (text: string): boolean => /^[\p{P}\p{S}\p{Cf}]+$/u.test(text);

function edgeWraps(scan: EdgeScan, target: string, targetAllEdge: boolean): boolean {
  if (target.length === 0) return false;
  if (scan.core === "" ? !targetAllEdge : !target.includes(scan.core)) return false;
  const { chars, firstKept, lastKept } = scan;
  const t = [...target];
  if (t.length > chars.length) return false;
  const from = Math.max(0, lastKept - t.length);
  const to = Math.min(firstKept, chars.length - t.length);
  for (let i = from; i <= to; i++) {
    let same = true;
    for (let k = 0; k < t.length && same; k++) same = chars[i + k] === t[k];
    if (same) return true;
  }
  return false;
}

/** The single-step reductions of one form of a word. */
function reductions(form: string): string[] {
  const out: string[] = [];
  // A Windows path is a path: "src\Dockerfile", ".\Dockerfile".
  if (form.includes("\\")) out.push(form.replace(/\\/g, "/"));
  const link = form.match(LINK_RE);
  if (link) out.push(link[1], link[2]);
  out.push(form.replace(LEADING_PATH_RE, ""));
  out.push(form.replace(TRAILING_MARKER_RE, ""));
  out.push(...trimEdges(form));
  const glob = form.match(STARRED_GLOB_RE);
  if (glob) out.push(`*${glob[1]}`);
  // One layer of paired emphasis. A dunder ("__init__.py") is also bold
  // markdown ("__Makefile__"), and the text cannot say which, so this form
  // and the form it came from are both kept.
  out.push(stripEmphasisOnce(form));
  // The same layer with code spans read as literal text: "_`__init__`_".
  const outsideCode = stripEmphasisOutsideCode(form);
  if (outsideCode !== null) out.push(outsideCode);
  // A possessive: "PaymentProcessor's", "router" and U+2019 "s", or any other
  // glyph of POSSESSIVE_APOSTROPHES, s or S, with or without combining marks.
  // The form without it is one more candidate, so it names a file only when
  // it is exactly that file's basename or stem, and a name that itself ends
  // in "'s" is still read whole. A plural or bare trailing possessive
  // ("Payments'") drops the glyph alone, through TRAILING_APOSTROPHE_RE, for
  // the glyphs trimEdges keeps.
  if (POSSESSIVE_RE.test(form)) out.push(form.replace(POSSESSIVE_RE, ""));
  if (TRAILING_APOSTROPHE_RE.test(form)) out.push(form.replace(TRAILING_APOSTROPHE_RE, ""));
  // Emphasis inside a word: CommonMark reads "**Docker**file" and
  // "Docker*file*" as one word with a bold or italic part, which EMPHASIS_RE
  // (a pair off word boundaries) does not remove. A star touching a letter
  // or digit is never part of a file name, so every star goes. Underscores
  // are not treated this way: inside a word they belong to an identifier.
  if (/\*[A-Za-z0-9]|[A-Za-z0-9]\*/.test(form)) out.push(form.replace(/\*+/g, ""));
  return out;
}

/**
 * Every form a word of a rule takes on its way to the bare name. From the
 * word as written, each reduction is applied to each form found so far until
 * no new form appears, and every form is a candidate: Windows backslashes
 * read as slashes; a markdown link's text and target; leading "./", "../" or
 * a lone "/"; a trailing footnote or reference marker; Unicode punctuation,
 * symbol and format characters trimmed from both ends (EDGE_CHAR_RE, but
 * never a glob's own star); a "*.ext" glob out of its emphasis stars; one
 * layer of paired emphasis, read both with code spans removed and with code
 * spans literal; a trailing possessive "'s" with any glyph of
 * POSSESSIVE_APOSTROPHES, either case of s and any combining marks, or that
 * glyph alone at the end (a plural possessive); and the stars of
 * emphasis inside a word. Every
 * intermediate form is kept, so a later reduction never discards a form an
 * earlier one reached; but a name is matched only if some chain of
 * reductions reaches it exactly, which is what the property tests in
 * file-name-rule.test.ts check for each protected name and glob. An
 * underscore inside an identifier is never emphasis (EMPHASIS_RE requires a
 * non-alphanumeric character on both sides).
 */
function wordForms(raw: string): { forms: string[]; exhausted: boolean } {
  const forms = new Set<string>();
  const queue = [raw];
  while (queue.length > 0 && forms.size < MAX_WORD_FORMS) {
    const form = queue.shift() as string;
    if (forms.has(form)) continue;
    forms.add(form);
    for (const next of reductions(form)) {
      if (next && !forms.has(next)) queue.push(next);
    }
  }
  // Stopped by the cap with forms still unread: the search is incomplete,
  // and namesChangedFile tests each form found with edgeWraps instead of
  // reading the missing partial trims as "no match".
  const exhausted = queue.some((form) => form !== "" && !forms.has(form));
  forms.delete("");
  return { forms: [...forms], exhausted };
}

const MULTIWORD_EMPHASIS_MARKERS = ["***", "___", "**", "__", "*", "_"];
// Layers of nested emphasis or HTML elements removed from a whole rule.
// Real rules nest two or three deep; the cap keeps a crafted rule linear.
const MAX_NESTING_PASSES = 16;

const isAsciiAlnum = (ch: string): boolean => /[A-Za-z0-9]/.test(ch);
const isSpace = (ch: string): boolean => /\s/.test(ch);

/**
 * One pass of `marker` emphasis whose content holds whitespace removed: it
 * spans words ("**Never touch the Dockerfile.**"). A marker opens off a word
 * boundary, not beside another of its own character and not before
 * whitespace, and closes the same way mirrored, so the underscores of
 * "__init__.py" inside "_Never edit __init__.py_" are not a close. Each open
 * takes the first valid close after the first whitespace of its content,
 * which is what a lazy regex would take, found with a single linear scan
 * (the regex this replaces was cubic in the rule's length).
 */
function stripMultiwordOnce(text: string, marker: string): string {
  const c = marker[0];
  const n = marker.length;
  const opens: number[] = [];
  const closes: number[] = [];
  for (let i = 0; i + n <= text.length; i++) {
    if (!text.startsWith(marker, i)) continue;
    const before = i > 0 ? text[i - 1] : "";
    const after = i + n < text.length ? text[i + n] : "";
    if (!(before && (isAsciiAlnum(before) || before === c)) && after && !isSpace(after) && after !== c) {
      opens.push(i);
    }
    if (before && !isSpace(before) && before !== c && !(after && (isAsciiAlnum(after) || after === c))) {
      closes.push(i);
    }
  }
  if (opens.length === 0 || closes.length === 0) return text;
  // nextSpace[i]: the first whitespace at or after i, or -1.
  const nextSpace = new Array<number>(text.length + 1).fill(-1);
  for (let i = text.length - 1; i >= 0; i--) nextSpace[i] = isSpace(text[i]) ? i : nextSpace[i + 1];
  let out = "";
  let last = 0;
  let ci = 0;
  for (const open of opens) {
    if (open < last) continue;
    const space = nextSpace[open + n];
    if (space === -1) break;
    while (ci < closes.length && closes[ci] <= space) ci++;
    if (ci >= closes.length) break;
    const close = closes[ci++];
    out += text.slice(last, open) + text.slice(open + n, close);
    last = close + n;
  }
  return out + text.slice(last);
}

/**
 * `text` with emphasis that spans more than one word removed, layer by
 * layer until stable or MAX_NESTING_PASSES. Single-word emphasis is left to
 * wordForms, which keeps both readings of a dunder.
 */
function stripMultiwordEmphasis(text: string): string {
  let out = text;
  for (let pass = 0; pass < MAX_NESTING_PASSES; pass++) {
    let next = out;
    for (const marker of MULTIWORD_EMPHASIS_MARKERS) next = stripMultiwordOnce(next, marker);
    if (next === out) return out;
    out = next;
  }
  return out;
}

/**
 * The readings of a whole rule the words are taken from: as written (a
 * backslash may be a Windows path), with markdown backslash escapes undone
 * ("payment\_methods" is payment_methods), and with HTML tags removed as
 * well (every tag, and separately only paired ones); each of those also
 * with emphasis that spans words removed. The escape is undone before any
 * backslash is read as a slash, so an escaped underscore never becomes a
 * path separator.
 */
function ruleReadings(rule: string): string[] {
  const unescaped = rule.replace(MARKDOWN_ESCAPE_RE, "$1");
  const tagless = unescaped.replace(HTML_TAG_RE, " ");
  let pairless = unescaped;
  for (let pass = 0; pass < MAX_NESTING_PASSES; pass++) {
    const next = pairless.replace(HTML_ELEMENT_RE, " $2 ");
    if (next === pairless) break;
    pairless = next;
  }
  const readings = new Set<string>();
  for (const text of [rule, unescaped, tagless, pairless]) {
    readings.add(text);
    readings.add(stripMultiwordEmphasis(text));
  }
  return [...readings];
}

/** The candidate words of a rule as written, each in every form wordForms reduces it through. */
function ruleWords(rule: string): { words: string[]; unfinished: string[] } {
  const words = new Set<string>();
  // Every form of each word whose search stopped at MAX_WORD_FORMS.
  const unfinished = new Set<string>();
  for (const reading of ruleReadings(rule)) {
    for (const word of reading.split(/\s+/)) {
      if (!word || words.has(word)) continue;
      const { forms, exhausted } = wordForms(word);
      for (const form of forms) {
        words.add(form);
        if (exhausted) unfinished.add(form);
      }
    }
  }
  return { words: [...words], unfinished: [...unfinished] };
}

/**
 * The closed file-name rule. A word of the rule names a changed file when
 * one of its forms (wordForms) is exactly that file's basename
 * (".env.local", "CODEOWNERS", "Dockerfile", "id_rsa"), or exactly the
 * basename without its final extension ("CHANGELOG" for CHANGELOG.md, ".env"
 * for .env.local, "secrets" for secrets.json), or a "*.ext" word whose
 * extension ends the basename ("*.pem" for server.pem). Case-sensitive. Such
 * a match is a path match, so the file-name tokens it rests on count.
 * Nothing else about a file name is: a bare word found inside a name ("sync"
 * in SyncStatus.tsx) is not. A word whose form search stopped at
 * MAX_WORD_FORMS (deep wrapping, a crafted word) is not read as naming
 * nothing: each form it did reach is also tested with edgeWraps, which finds
 * the basename or stem under any number of edge characters directly.
 */
export function namesChangedFile(rule: string, changedPaths: string[]): boolean {
  const { words, unfinished } = ruleWords(rule);
  if (words.length === 0) return false;
  const scans = unfinished.map(edgeScan);
  for (const path of changedPaths) {
    const base = path.replace(/\\/g, "/").split("/").pop() ?? "";
    if (!base) continue;
    const dot = base.lastIndexOf(".");
    const stem = dot > 0 ? base.slice(0, dot) : null;
    for (const word of words) {
      if (word === base || (stem !== null && word === stem)) return true;
      if (/^\*\.[^./*]+$/.test(word) && base.length > word.length - 1 && base.endsWith(word.slice(1))) return true;
    }
    if (scans.length === 0) continue;
    const baseAllEdge = allEdge(base);
    const stemAllEdge = stem !== null && allEdge(stem);
    for (const scan of scans) {
      if (edgeWraps(scan, base, baseAllEdge) || (stem !== null && edgeWraps(scan, stem, stemAllEdge))) return true;
    }
  }
  return false;
}

// Characters that make a neighbour part of the same name for the safety
// net: letters, digits, "_", "-" and path separators on either side, and
// "." on the left (x.Dockerfile is another file; Dockerfile. ends a
// sentence).
const NET_NAME_CHAR_RE = /[\p{L}\p{N}_\-/\\]/u;

/** Text folded for the safety net: compatibility forms, no format characters, no markdown escapes, lower case. */
function foldForNet(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(MARKDOWN_ESCAPE_RE, "$1")
    .toLowerCase();
}

/**
 * A safety net under namesChangedFile: true when a changed file's whole
 * basename, extension included, appears in the rule as a name of its own,
 * ignoring case, format characters (a zero-width space, a soft hyphen) and
 * markdown escapes, whatever punctuation surrounds it. It never matches a
 * basename without its extension ("billing" is not Billing.tsx: ruled
 * case-sensitive), a name inside a longer name, or a name behind a path
 * separator (~/Dockerfile, infra/Dockerfile). drift.ts uses it to stop two
 * demotions, the file-name-only one and the cap on one loosely contained word
 * (capLoneContainedWord). Both run only on a match the tokens already made,
 * so it cannot create a block that 1.9.0 did not have.
 */
export function mentionsChangedBasename(rule: string, changedPaths: string[]): boolean {
  const text = foldForNet(rule);
  for (const path of changedPaths) {
    const base = foldForNet(path.replace(/\\/g, "/").split("/").pop() ?? "");
    if (!base) continue;
    for (let at = text.indexOf(base); at !== -1; at = text.indexOf(base, at + 1)) {
      const before = at > 0 ? text[at - 1] : "";
      const after = text.slice(at + base.length, at + base.length + 1);
      if (before && (NET_NAME_CHAR_RE.test(before) || before === ".")) continue;
      if (after && NET_NAME_CHAR_RE.test(after)) continue;
      return true;
    }
  }
  return false;
}

/**
 * Out-of-scope path matching: when a prohibition names sensitive qualifiers
 * (production, credentials, …), a lone vendor token in a filename is not enough.
 */
export function outOfScopeTouch(
  discriminating: Set<string>,
  target: Set<string>,
  pathSegs: Set<string>,
): string[] {
  const matched = intersectingTokens(discriminating, target);
  if (matched.length === 0) return [];

  const qualifiers = [...discriminating].filter((t) =>
    [...OUT_OF_SCOPE_QUALIFIER_TOKENS].some((q) => tokensMatch(t, q)),
  );
  if (qualifiers.length === 0) return matched;

  const qualHits = intersectingTokens(new Set(qualifiers), target);
  if (qualHits.length > 0) return matched;

  const pathHits = intersectingTokens(discriminating, pathSegs);
  if (pathHits.length > 0) return [];

  return matched;
}

/** Meta-rules that tend to false-block any touch of common path tokens. */
export function isDriftNoisyConstraintRule(rule: string): boolean {
  return (
    /\b(refactor|restructure|clean up).*\b(beyond|outside|what).*\b(task|scope)\b/i.test(
      rule,
    ) ||
    /\bskip hooks?\b/i.test(rule) ||
    /\b(raw hex|css tokens?|design-system\.css)\b/i.test(rule) ||
    /\buse the .*<Button>\b/i.test(rule) ||
    /\braw <button>\b/i.test(rule)
  );
}
