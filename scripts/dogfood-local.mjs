#!/usr/bin/env node
/**
 * Runs the CLI built from this tree over a checked-in corpus of contracts and
 * changed-path sets, and compares the verdicts with a recorded baseline.
 *
 *   pnpm build
 *   node scripts/dogfood-local.mjs                    print a summary
 *   node scripts/dogfood-local.mjs --compare          exit 1 on any difference
 *   node scripts/dogfood-local.mjs --write-baseline   record this run
 *
 * It covers `check --paths` and nothing else. The hooks, `init` and the
 * published package are what the other dogfood scripts exercise.
 *
 * It installs nothing and makes no network call. It refuses to run when the
 * build is missing or older than the source, rather than building: a check
 * that rewrites dist/ under a person's feet is a surprise, and a stale one
 * answers about code that is no longer there.
 *
 * The corpus is only read. Each contract is copied into a throwaway project
 * directory under the OS temp directory and the CLI runs there. No git
 * repository is needed, because --paths never asks git for anything.
 *
 * Corpus: one directory per case in scripts/dogfood-local/corpus, holding
 *   contract.yaml   an approved contract in the tool's own format
 *   case.json       { source, sets: [{ name, note?, expect, paths }] }
 * `source` is a public commit (repository, license, sha, summary) or
 * { kind: "synthetic", note }. A renamed file is listed under both names, the
 * way --staged and --base list it. `expect` is what a person reading the
 * contract would want: the verdict, and which rules should block. A run that
 * disagrees prints it and still exits 0, because the baseline records what the
 * tool did. The case note says why the two differ.
 *
 * Exit codes: 0 ran (and matched, with --compare), 1 differs from the
 * baseline, 2 could not run.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGES = join(ROOT, "packages");
const CLI = join(PACKAGES, "cli/dist/intent-guard.js");

// Every package the CLI loads, with the workspace packages each one imports.
const WORKSPACE = {
  schema: [],
  core: ["schema"],
  skill: ["core", "schema"],
  cli: ["skill"],
};

const VERDICTS = ["ok", "blocked", "refused"];
const BLOCKERS = [
  "allow_new_dependencies",
  "allowed_paths",
  "drift",
  "max_files",
  "protected_paths",
];

const USAGE = `Usage: node scripts/dogfood-local.mjs [options]

  --compare           compare with the recorded baseline, exit 1 on a difference
  --write-baseline    record this run as the baseline
  --corpus <dir>      corpus to run (default scripts/dogfood-local/corpus)
  --baseline <file>   baseline file (default scripts/dogfood-local/baseline.json)
  -h, --help          print this
`;

function parseArgs(argv) {
  const options = {
    corpus: join(ROOT, "scripts/dogfood-local/corpus"),
    baseline: join(ROOT, "scripts/dogfood-local/baseline.json"),
    compare: false,
    writeBaseline: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--compare") options.compare = true;
    else if (arg === "--write-baseline") options.writeBaseline = true;
    else if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "--corpus" || arg === "--baseline") {
      const value = argv[++i];
      if (!value || value.startsWith("-")) throw new Error(`${arg} needs a value`);
      options[arg.slice(2)] = resolve(value);
    } else throw new Error(`unknown option ${arg}`);
  }
  if (options.compare && options.writeBaseline) {
    throw new Error("--compare and --write-baseline cannot be combined");
  }
  return options;
}

/**
 * Why the built CLI does not stand for this tree, or null. Checked file by
 * file, because the CLI loads three other packages and any one of them can be
 * the stale one.
 */
export function buildProblem(packagesDir) {
  for (const [name, dependencies] of Object.entries(WORKSPACE)) {
    const src = join(packagesDir, name, "src");
    for (const file of readdirSync(src, { recursive: true })) {
      if (!/\.(ts|json)$/.test(file) || file.endsWith(".d.ts")) continue;
      const output = file.replace(/\.ts$/, ".js");
      const built = join(packagesDir, name, "dist", output);
      const label = `packages/${name}/dist/${output}`;
      if (!existsSync(built)) return `${label} is missing`;
      if (statSync(built).mtimeMs < statSync(join(src, file)).mtimeMs) {
        return `${label} is older than its source`;
      }
    }
    for (const dependency of dependencies) {
      const link = join(
        packagesDir,
        name,
        "node_modules/@vaultcompass",
        `intent-guard-${dependency}`,
      );
      const target = join(packagesDir, dependency);
      if (!existsSync(link) || realpathSync(link) !== realpathSync(target)) {
        return `the intent-guard-${dependency} that packages/${name} loads does not resolve to packages/${dependency}`;
      }
    }
  }
  return null;
}

function requireKeys(value, where, required, optional = []) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${where} must be an object`);
  }
  for (const key of required) {
    if (!Object.hasOwn(value, key)) throw new Error(`${where} has no "${key}"`);
  }
  for (const key of Object.keys(value)) {
    if (!required.includes(key) && !optional.includes(key)) {
      throw new Error(`${where} has an unknown key "${key}"`);
    }
  }
}

function requireText(value, where) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${where} must be non-empty text`);
  }
}

function validateSource(source) {
  if (source?.kind === "synthetic") {
    requireKeys(source, "source", ["kind", "note"]);
    requireText(source.note, "source.note");
    return;
  }
  requireKeys(source, "source", ["kind", "repository", "license", "sha", "summary"]);
  if (source.kind !== "commit") throw new Error('source.kind must be "commit" or "synthetic"');
  for (const key of ["repository", "license", "summary"]) {
    requireText(source[key], `source.${key}`);
  }
  if (!/^[0-9a-f]{40}$/.test(source.sha)) {
    throw new Error("source.sha must be a full 40-character commit sha");
  }
}

function validateSet(set, where) {
  requireKeys(set, where, ["name", "expect", "paths"], ["note"]);
  requireText(set.name, `${where}.name`);
  requireKeys(set.expect, `${where}.expect`, ["verdict", "by"]);
  const { verdict, by } = set.expect;
  if (!VERDICTS.includes(verdict)) {
    throw new Error(`${where}.expect.verdict must be one of ${VERDICTS.join(", ")}`);
  }
  if (!Array.isArray(by) || by.some((rule) => !BLOCKERS.includes(rule))) {
    throw new Error(`${where}.expect.by must list rules from ${BLOCKERS.join(", ")}`);
  }
  if ((verdict === "blocked") !== by.length > 0) {
    throw new Error(`${where}.expect.by must name a rule when, and only when, verdict is blocked`);
  }
  if (!Array.isArray(set.paths) || set.paths.length === 0) {
    throw new Error(`${where}.paths must list at least one path`);
  }
  const seen = new Set();
  for (const path of set.paths) {
    if (typeof path !== "string" || path === "") {
      throw new Error(`${where}.paths must hold non-empty strings`);
    }
    if (path.includes(",")) {
      throw new Error(`${where}.paths: "${path}" has a comma, which --paths reads as a separator`);
    }
    if (seen.has(path)) throw new Error(`${where}.paths lists "${path}" twice`);
    seen.add(path);
  }
}

function readCase(dir) {
  const names = readdirSync(dir, { withFileTypes: true });
  for (const wanted of ["case.json", "contract.yaml"]) {
    if (!names.some((entry) => entry.name === wanted && entry.isFile())) {
      throw new Error(`${wanted} is missing or not a regular file`);
    }
  }
  const stray = names.find((entry) => !["case.json", "contract.yaml"].includes(entry.name));
  if (stray) throw new Error(`unexpected entry ${stray.name}`);

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(join(dir, "case.json"), "utf8"));
  } catch (error) {
    throw new Error(`case.json does not parse: ${error.message}`);
  }
  requireKeys(parsed, "case.json", ["source", "sets"]);
  validateSource(parsed.source);
  if (!Array.isArray(parsed.sets) || parsed.sets.length === 0) {
    throw new Error("sets must list at least one path set");
  }
  const seen = new Set();
  parsed.sets.forEach((set, index) => {
    validateSet(set, `sets[${index}]`);
    if (seen.has(set.name)) throw new Error(`two sets are named "${set.name}"`);
    seen.add(set.name);
  });
  return parsed;
}

/** Every case is read and checked before any of them runs. */
function readCorpus(dir) {
  if (!existsSync(dir)) throw new Error(`no corpus at ${dir}`);
  const cases = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".DS_Store") continue;
    if (!entry.isDirectory()) throw new Error(`corpus: ${entry.name} is not a case directory`);
    const caseDir = join(dir, entry.name);
    try {
      cases.push({ id: entry.name, dir: caseDir, ...readCase(caseDir) });
    } catch (error) {
      throw new Error(`corpus case ${entry.name}: ${error.message}`);
    }
  }
  if (cases.length === 0) throw new Error(`the corpus at ${dir} has no cases`);
  return cases.sort((a, b) => (a.id < b.id ? -1 : 1));
}

const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

/**
 * The CLI's JSON with keys sorted, and with the lists whose order the tool
 * documents as meaningless sorted too. Everything else is kept as printed, so
 * a new or changed output field shows up in a comparison.
 */
function canonical(value, key = "") {
  if (Array.isArray(value)) {
    const items = value.map((item) => canonical(item));
    if (key === "matched") return items.sort();
    if (key === "violations") return items.sort(byKey("rule"));
    if (key === "finding_details") return items.sort(byKey("rule_id"));
    return items;
  }
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((name) => [name, canonical(value[name], name)]),
  );
}

/**
 * Each changed path with the budget rules that flagged it. max_files is left
 * out: it counts the whole change and says nothing about any one path.
 */
function judgedPaths(paths, output) {
  const judged = new Map([...paths].sort().map((path) => [path, []]));
  for (const violation of output.budget?.violations ?? []) {
    if (violation.rule === "max_files") continue;
    for (const path of violation.matched) {
      judged.set(path, [...(judged.get(path) ?? []), violation.rule]);
    }
  }
  return Object.fromEntries(judged);
}

function blockers(output) {
  const rules = (output?.budget?.violations ?? []).map((violation) => violation.rule);
  if (["soft_block", "hard_block"].includes(output?.drift?.action)) rules.push("drift");
  return rules.sort();
}

function runSet(cli, project, set) {
  const env = { ...process.env, NODE_NO_WARNINGS: "1" };
  delete env.NODE_OPTIONS;
  const result = spawnSync(
    process.execPath,
    [cli, "check", "--project", ".", "--json", "--paths", set.paths.join(",")],
    { cwd: project, encoding: "utf8", env, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  const stderr = result.stderr.split("\n").filter(Boolean);

  // Exit 2 is could-not-run: the reason is on stderr and there is no JSON.
  if (result.status === 2) return { exitCode: 2, stderr };

  let output;
  try {
    output = canonical(JSON.parse(result.stdout));
  } catch {
    throw new Error(`the CLI exited ${result.status} without JSON: ${stderr.join(" ")}`);
  }
  // A contract the gate refuses also exits 1, and would otherwise be
  // recorded as a block that proves something about the paths.
  if (output.contractFrozen !== true) {
    throw new Error(
      `the CLI did not accept contract.yaml as an approved contract: ${output.reasons.join(" ")}`,
    );
  }
  return {
    exitCode: result.status,
    output,
    paths: judgedPaths(set.paths, output),
    stderr,
  };
}

function describeVerdict(verdict, by) {
  return by.length > 0 ? `${verdict} by ${[...by].sort().join(", ")}` : verdict;
}

function verdictOf(record) {
  if (record.exitCode === 2) return "refused";
  return describeVerdict(record.output.status, blockers(record.output));
}

/**
 * The first of `roots` that some string in `record` names a path under, or
 * null. A root counts only as a whole path: it starts the string or follows
 * white space, a quote or punctuation that introduces a path, and it ends
 * where a path segment ends. So /app is found in "cannot read /app/x" and not
 * in "src/flask/app.py". A root under three characters ("/", "/x") is
 * skipped, because finding it would say nothing about this machine.
 */
export function leakedRoot(record, roots) {
  const strings = [];
  const collect = (value) => {
    if (typeof value === "string") strings.push(value);
    else if (value !== null && typeof value === "object") {
      if (!Array.isArray(value)) strings.push(...Object.keys(value));
      Object.values(value).forEach(collect);
    }
  };
  collect(record);

  for (const root of roots) {
    const name = root.replace(/[\\/]+$/, "");
    if (name.length < 3) continue;
    const literal = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const named = new RegExp(`(?<![^\\s"'\`(<[{=:,;/])${literal}(?=$|[\\\\/\\s"'\`)>\\]},;:]|\\.(?:\\s|$))`);
    if (strings.some((text) => named.test(text))) return root;
  }
  return null;
}

/** `cli` is a parameter so that a test can put a stub in its place. */
export function runCorpus(cases, cli = CLI) {
  const work = mkdtempSync(join(tmpdir(), "intent-guard-dogfood-local-"));
  const machineRoots = [work, realpathSync(work), ROOT, homedir()];
  const results = {};
  const unexpected = [];
  try {
    for (const { id, dir, sets } of cases) {
      const project = join(work, id);
      mkdirSync(join(project, ".intent-guard"), { recursive: true });
      copyFileSync(join(dir, "contract.yaml"), join(project, ".intent-guard/intent-contract.yaml"));
      const before = readdirSync(project, { recursive: true }).sort().join("\n");
      results[id] = {};

      for (const set of [...sets].sort(byKey("name"))) {
        const label = `${id} / ${set.name}`;
        let record;
        try {
          record = runSet(cli, project, set);
        } catch (error) {
          throw new Error(`${label}: ${error.message}`);
        }
        // Names only. A CLI that rewrote the contract in place would not be
        // seen here; it would change this throwaway copy, not the corpus.
        if (readdirSync(project, { recursive: true }).sort().join("\n") !== before) {
          throw new Error(`${label}: check --paths added or removed files in the project it judged`);
        }
        const leaked = leakedRoot(record, machineRoots);
        if (leaked !== null) {
          throw new Error(
            `${label}: the CLI output names a path under ${leaked}, which is particular to this machine: ${JSON.stringify(record)}`,
          );
        }
        results[id][set.name] = record;

        const got = verdictOf(record);
        const expected = describeVerdict(set.expect.verdict, set.expect.by);
        console.log(`${label}: ${got}`);
        if (got !== expected) unexpected.push(`${label}: expected ${expected}, got ${got}`);
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return { results, unexpected };
}

function show(value) {
  return value === undefined ? "(absent)" : JSON.stringify(value);
}

/** The differences between two JSON values, one line each. */
export function diffValues(before, after, at = "") {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];

  const isText = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");
  if (isText(before) && isText(after)) {
    const lines = [
      ...before.filter((item) => !after.includes(item)).map((item) => `${at}: - ${show(item)}`),
      ...after.filter((item) => !before.includes(item)).map((item) => `${at}: + ${show(item)}`),
    ];
    return lines.length > 0 ? lines : [`${at}: ${show(before)} -> ${show(after)}`];
  }

  const isContainer = (value) => value !== null && typeof value === "object";
  if (isContainer(before) && isContainer(after) && Array.isArray(before) === Array.isArray(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    return keys.flatMap((key) => diffValues(before[key], after[key], at ? `${at}.${key}` : key));
  }
  return [`${at}: ${show(before)} -> ${show(after)}`];
}

function compareRuns(baseline, current) {
  const lines = [];
  for (const id of [...new Set([...Object.keys(baseline), ...Object.keys(current)])].sort()) {
    const before = baseline[id] ?? {};
    const after = current[id] ?? {};
    for (const name of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
      let difference;
      if (!before[name]) difference = ["in this run, not in the baseline"];
      else if (!after[name]) difference = ["in the baseline, not in this run"];
      else difference = diffValues(before[name], after[name]);
      if (difference.length > 0) {
        lines.push(`${id} / ${name}`, ...difference.map((line) => `  ${line}`));
      }
    }
  }
  return lines;
}

function readBaseline(file) {
  if (!existsSync(file)) throw new Error(`no baseline at ${file}. Record one with --write-baseline.`);
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  requireKeys(parsed, "the baseline", ["version", "cases"]);
  if (parsed.version !== 1) throw new Error(`the baseline has version ${parsed.version}, not 1`);
  return parsed.cases;
}

// Tracked files here are plain ASCII, and a path set may not be.
function asciiJson(value) {
  const text = JSON.stringify(value, null, 2);
  return `${text.replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)}\n`;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const problem = buildProblem(PACKAGES);
  if (problem) {
    throw new Error(`${problem}, so the built CLI is not this tree. Run pnpm install and pnpm build first.`);
  }
  // Read before the run, so a missing baseline is not found out at the end.
  const baseline = options.compare ? readBaseline(options.baseline) : null;
  const { results, unexpected } = runCorpus(readCorpus(options.corpus));

  if (unexpected.length > 0) {
    console.log("\nNot what the case expects of the tool:");
    for (const line of unexpected) console.log(`  ${line}`);
  }
  if (options.writeBaseline) {
    writeFileSync(options.baseline, asciiJson({ version: 1, cases: results }));
    console.log(`\nRecorded the baseline at ${relative(process.cwd(), options.baseline)}`);
  }
  if (baseline) {
    const lines = compareRuns(baseline, results);
    if (lines.length > 0) {
      console.log(`\nDiffers from the baseline (baseline -> this run):\n${lines.join("\n")}`);
      return 1;
    }
    console.log("\nThis run matches the baseline.");
  }
  return 0;
}

// realpath both sides: on macOS the temp directory is reached through a
// symlink, and a plain comparison would skip main() without a word.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`dogfood-local: ${error.message}`);
    process.exitCode = 2;
  }
}
