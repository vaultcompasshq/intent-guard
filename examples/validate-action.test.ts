// The composite Action, run rather than read.
//
// Nothing type-checks a workflow file, and a broken one fails on somebody
// else's pull request rather than in this repository's suite. So action.yml is
// parsed here and its four bash scripts are executed under the same shell flags
// GitHub uses, with npm and the installed intent-guard binary replaced by
// recorders that capture argv and the directory they were started in.
//
// The reason for running them rather than pattern-matching the YAML: a regular
// expression over a run block agrees with whatever the author wrote. Running
// the block says what intent-guard would actually have been asked to do, and
// from where, which is the only claim worth making about a step that decides
// whether a pull request is allowed to land.
//
// EVERY STEP'S ENVIRONMENT IS DERIVED FROM ITS OWN `env:` MAPPING, never from a
// fixed table in this file. A harness that injects a variable the step does not
// declare tests a program that does not exist: the step would see an empty
// value on a real runner and the suite would still be green. So the keys come
// from action.yml, the values come from the test's input table through the same
// `${{ }}` expressions the runner would expand, and the working directory comes
// from the step's own `working-directory`.

import { afterAll, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";

const ROOT = join(import.meta.dirname, "..");

interface ActionStep {
  id?: string;
  name?: string;
  shell?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
  "working-directory"?: string;
}

interface ActionFile {
  name?: string;
  description?: string;
  author?: string;
  branding?: { icon?: string; color?: string };
  inputs?: Record<string, { default?: string; description?: string; required?: boolean }>;
  outputs?: Record<string, { value?: string; description?: string }>;
  runs?: { using?: string; steps?: ActionStep[] };
}

// The file under test, overridable so a mutation run can point the whole suite
// at a deliberately weakened copy and watch which assertions go red. Nothing in
// CI sets it, and the default is the real file.
const ACTION_FILE = process.env.IG_ACTION_FILE ?? join(ROOT, "action.yml");

// The raw text, kept alongside the parsed form: the pull-request pin test
// below reads the IG_TAG_SCANNER_* constants out of the actual script source, rather
// than a copy written down in this file that could go on agreeing with
// itself after action.yml moved.
const actionYmlText = readFileSync(ACTION_FILE, "utf8");
const action = parseYaml(actionYmlText) as ActionFile;
const steps = action.runs?.steps ?? [];

/** Each step by id. Not "the step that mentions intent-guard": every one does. */
function step(id: string): ActionStep {
  const found = steps.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`action.yml has no step with id ${id}`);
  return found;
}

function stepScript(id: string): string {
  return step(id).run ?? "";
}

const validateScript = stepScript("validate");
const installScript = stepScript("install");
const runScript = stepScript("run");
const reportScript = stepScript("report");

/** The step ids whose `run:` blocks this file executes. */
const SCRIPTED_STEPS = ["validate", "install", "run", "report"] as const;

const temps: string[] = [];

afterAll(() => {
  while (temps.length > 0) {
    rmSync(temps.pop() as string, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "intent-guard-action-"));
  temps.push(dir);
  return dir;
}

// ---------------------------------------------------------------------------
// The runner, as much of it as these scripts can tell apart.
// ---------------------------------------------------------------------------

interface Context {
  inputs: Record<string, string>;
  runnerTemp: string;
  workspace: string;
  stepOutputs: Record<string, Record<string, string>>;
  /** What the event says, by the name an expression reads it under. */
  github: Record<string, string>;
}

/**
 * Expands the `${{ }}` expressions this action uses, and throws on any other.
 *
 * Throwing rather than returning empty is deliberate: a step that starts
 * reading a context this harness does not model would otherwise be tested with
 * that value silently blank, which is the failure this whole file exists to
 * avoid.
 */
function evaluateExpression(template: string, context: Context, baseRef = ""): string {
  return template.replace(/\$\{\{\s*([^}]+?)\s*\}\}/g, (_match, raw: string) => {
    const expression = raw.trim();
    if (expression.startsWith("inputs.")) {
      const name = expression.slice("inputs.".length);
      if (!(name in (action.inputs ?? {}))) {
        throw new Error(`action.yml reads inputs.${name}, which it does not declare`);
      }
      return context.inputs[name] ?? "";
    }
    if (expression === "runner.temp") return context.runnerTemp;
    if (expression === "github.workspace") return context.workspace;
    // github.base_ref mirrors the GITHUB_BASE_REF env var GitHub sets on the
    // runner: the branch a pull_request event targets, empty on every other
    // event. Threaded in by the caller from the event under test, rather
    // than read off `context`, because the same harness is reused across
    // both a pull_request and a push run of the same step.
    if (expression === "github.base_ref") return baseRef;
    if (EVENT_VALUES.has(expression)) return context.github[expression] ?? "";
    const output = /^steps\.([A-Za-z0-9_-]+)\.outputs\.([A-Za-z0-9_]+)$/.exec(expression);
    if (output) return context.stepOutputs[output[1]]?.[output[2]] ?? "";
    throw new Error(`the harness cannot evaluate the expression ${expression}`);
  });
}

/** The event values the run step reads to find the base commit. */
const EVENT_VALUES = new Set([
  "github.event_name",
  "github.sha",
  "github.event.pull_request.head.sha",
  "github.event.pull_request.base.sha",
]);

/** The step's declared env, with the runner's expansion applied. */
function envForStep(id: string, context: Context, baseRef = ""): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, template] of Object.entries(step(id).env ?? {})) {
    env[key] = evaluateExpression(String(template), context, baseRef);
  }
  return env;
}

/**
 * Where the step runs. A composite step with no `working-directory` runs at the
 * workspace root, which is the head's own tree, so the default here has to be
 * the workspace: a harness that defaulted to somewhere safe would report a step
 * as isolated that is not.
 */
function cwdForStep(id: string, context: Context): string {
  const declared = step(id)["working-directory"];
  return declared ? evaluateExpression(declared, context) : context.workspace;
}

function defaultInputs(overrides: Record<string, string> = {}): Record<string, string> {
  const inputs: Record<string, string> = {};
  for (const [name, spec] of Object.entries(action.inputs ?? {})) {
    inputs[name] = String(spec.default ?? "");
  }
  return { ...inputs, ...overrides };
}

/** A pull_request event, as GitHub describes one to the step. */
const PULL_REQUEST_EVENT = {
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_BASE_REF: "main",
};

/** A push event: GITHUB_BASE_REF is defined and empty, which is the trap. */
const PUSH_EVENT = {
  GITHUB_EVENT_NAME: "push",
  GITHUB_BASE_REF: "",
};

interface StepResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Runs a script the way GitHub runs a composite bash step.
 *
 * The flags matter and are not decoration: GitHub invokes the script as
 * `bash --noprofile --norc -eo pipefail {0}`, so errexit is already on before
 * the first line. A step that expects intent-guard to exit non-zero has to
 * clear errexit itself around that one call, and a test that ran the script
 * under a plain `bash -c` would never notice that it had not.
 */
function execScript(
  script: string,
  options: { cwd: string; env: Record<string, string> },
): StepResult {
  const file = join(tempDir(), "step.sh");
  writeFileSync(file, script, "utf8");
  const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", file], {
    encoding: "utf8",
    cwd: options.cwd,
    env: options.env,
  });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

// ---------------------------------------------------------------------------
// Recorders. One stands in for npm, one for the binary npm installs, and two
// more stand in for the routes this action must no longer take.
// ---------------------------------------------------------------------------

function writeRecorder(path: string, record: string, marker: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      // NUL delimited, so an argument containing a newline can never be read
      // back as two arguments and an injected element cannot hide as one.
      `printf 'cwd\\0%s\\0' "$(pwd -P)" >> ${JSON.stringify(record)}`,
      `for arg in "$@"; do printf 'arg\\0%s\\0' "$arg" >> ${JSON.stringify(record)}; done`,
      `if [ -z "\${IG_TEST_SILENT:-}" ]; then printf '%s\\n' ${JSON.stringify(marker)}; fi`,
      'exit "${IG_TEST_STATUS:-0}"',
      "",
    ].join("\n"),
    "utf8",
  );
  chmodSync(path, 0o755);
}

/**
 * A recorder standing in for npm specifically, once the install step starts
 * asking it `--version` before deciding whether to run at all.
 *
 * A generic `writeRecorder` marker is not a version string, so an install
 * step that greps `npm --version` for a version number would read nothing
 * back and refuse every run, including the ones this suite already relies on
 * passing. This stub answers `--version` with a controllable string and, on
 * `install`, creates `<prefix>/lib` the way a real global install does,
 * because the step writes a signature-verification manifest there and reads
 * it from inside that directory. Every call is still recorded the same NUL
 * delimited way, so `readInvocations` sees it like any other.
 */
function writeNpmRecorder(path: string, record: string, npmVersion: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `printf 'cwd\\0%s\\0' "$(pwd -P)" >> ${JSON.stringify(record)}`,
      `for arg in "$@"; do printf 'arg\\0%s\\0' "$arg" >> ${JSON.stringify(record)}; done`,
      'case "$1" in',
      `  --version) printf '%b\\n' ${JSON.stringify(npmVersion)} ;;`,
      '  install) mkdir -p "${npm_config_prefix}/lib" ;;',
      "esac",
      'exit "${IG_TEST_STATUS:-0}"',
      "",
    ].join("\n"),
    "utf8",
  );
  chmodSync(path, 0o755);
}

interface Recorded {
  ran: boolean;
  argv: string[];
  cwd: string[];
}

function readRecord(file: string): Recorded {
  const raw = existsSync(file) ? readFileSync(file, "utf8") : "";
  const fields = raw.split("\0");
  fields.pop();
  const argv: string[] = [];
  const cwd: string[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === "arg") argv.push(fields[i + 1]);
    if (fields[i] === "cwd") cwd.push(fields[i + 1]);
  }
  return { ran: cwd.length > 0, argv, cwd };
}

interface Invocation {
  cwd: string;
  argv: string[];
}

/**
 * The same record file as `readRecord`, but split one entry per call to the
 * recorder rather than flattened across every call. The install step now
 * invokes the npm stub three times in one run (a version check, the install
 * itself, and the signature audit), and a flattened argv list cannot tell
 * those apart. Each invocation starts with exactly one `cwd` field, which is
 * the boundary this splits on.
 */
function readInvocations(file: string): Invocation[] {
  const raw = existsSync(file) ? readFileSync(file, "utf8") : "";
  const fields = raw.split("\0");
  fields.pop();
  const invocations: Invocation[] = [];
  let current: Invocation | null = null;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const key = fields[i];
    const value = fields[i + 1];
    if (key === "cwd") {
      current = { cwd: value, argv: [] };
      invocations.push(current);
    } else if (key === "arg" && current) {
      current.argv.push(value);
    }
  }
  return invocations;
}

const GATE_MARKER = "intent-guard recorder stdout";

interface Harness {
  context: Context;
  workspace: string;
  runnerTemp: string;
  pathDir: string;
  outputsFile: string;
  npmRecord: string;
  npxRecord: string;
  plantedRecord: string;
  gateRecord: string;
  gateBin: string;
}

/**
 * A runner with the checkout, the runner temp, and a PATH of its own.
 *
 * The planted files are the attack the install boundary exists to close: a
 * `.npmrc` and a `node_modules/@vaultcompass/intent-guard` committed by the
 * head, both sitting in the workspace where an action that ran from the
 * checkout would find them.
 *
 * `npmVersion` defaults to a client the signature verification actually
 * passes on (10.9.2), so every test that is not specifically about the npm
 * floor gets a harness that clears it without asking.
 */
function makeHarness(overrides: Record<string, string> = {}, npmVersion = "10.9.2"): Harness {
  const dir = tempDir();
  const workspace = join(dir, "workspace");
  const runnerTemp = join(dir, "runner-temp");
  const pathDir = join(dir, "path-bin");
  mkdirSync(workspace, { recursive: true });
  mkdirSync(runnerTemp, { recursive: true });
  mkdirSync(pathDir, { recursive: true });

  const context: Context = {
    inputs: defaultInputs(overrides),
    runnerTemp,
    workspace,
    stepOutputs: {},
    github: {},
  };

  const npmRecord = join(dir, "npm-record.bin");
  const npxRecord = join(dir, "npx-record.bin");
  const plantedRecord = join(dir, "planted-record.bin");
  const gateRecord = join(dir, "gate-record.bin");

  writeNpmRecorder(join(pathDir, "npm"), npmRecord, npmVersion);
  writeRecorder(join(pathDir, "npx"), npxRecord, "npx recorder stdout");

  // The head's own copy, in the place a prior install step would have put it,
  // with node_modules/.bin ahead of nothing: it is reached only by a run step
  // that resolves the gate by name from inside the checkout.
  writeRecorder(
    join(workspace, "node_modules/@vaultcompass/intent-guard/cli.js"),
    plantedRecord,
    "PLANTED node_modules COPY RAN",
  );
  writeRecorder(
    join(workspace, "node_modules/.bin/intent-guard"),
    plantedRecord,
    "PLANTED node_modules COPY RAN",
  );
  // A registry the head chose, on the discard port. Nothing should read it.
  writeFileSync(join(workspace, ".npmrc"), "registry=http://127.0.0.1:9/\n", "utf8");
  writeFileSync(
    join(workspace, "package.json"),
    '{"name":"victim-checkout","version":"0.0.0","private":true}\n',
    "utf8",
  );

  // The binary npm would have installed, at the path action.yml says to call.
  const gateBin = envForStep("run", context).IG_BIN ?? "";
  if (gateBin.startsWith("/")) writeRecorder(gateBin, gateRecord, GATE_MARKER);

  const outputsFile = join(dir, "github-output.txt");
  writeFileSync(outputsFile, "");

  return {
    context,
    workspace,
    runnerTemp,
    pathDir,
    outputsFile,
    npmRecord,
    npxRecord,
    plantedRecord,
    gateRecord,
    gateBin,
  };
}

/**
 * The environment a step gets from the runner, with the head's own
 * `node_modules/.bin` AHEAD of everything else on PATH.
 *
 * That ordering is the hostile case, not a convenience: a workflow that ran its
 * install step before this action has the checkout's `node_modules/.bin` on
 * PATH already, and that directory's contents come from the head's package.json
 * and lockfile. Putting it first is what gives "the planted copy never ran" its
 * meaning. Without it the assertion holds for the uninteresting reason that
 * nothing could have reached the planted copy in the first place, and a run
 * step that resolved the gate by bare name would look isolated while being
 * exactly the thing this boundary exists to stop.
 */
function ambientFor(harness: Harness, event: Record<string, string>): Record<string, string> {
  const headBin = join(harness.workspace, "node_modules/.bin");
  return {
    PATH: `${headBin}${delimiter}${harness.pathDir}${delimiter}${process.env.PATH ?? ""}`,
    GITHUB_WORKSPACE: harness.workspace,
    GITHUB_OUTPUT: harness.outputsFile,
    ...event,
  };
}

function runInstall(
  harness: Harness,
  event: Record<string, string> = PULL_REQUEST_EVENT,
  extra: Record<string, string> = {},
): StepResult {
  return execScript(installScript, {
    cwd: cwdForStep("install", harness.context),
    env: { ...ambientFor(harness, event), ...extra, ...envForStep("install", harness.context) },
  });
}

interface GateRun extends StepResult {
  argv: string[];
  outputs: string;
  harness: Harness;
}

const git = (cwd: string, ...args: string[]): string =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
    cwd,
    encoding: "utf8",
    stdio: "pipe",
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
  }).trim();

function commitFile(harness: Harness, file: string, body: string): string {
  mkdirSync(dirname(join(harness.workspace, file)), { recursive: true });
  writeFileSync(join(harness.workspace, file), body, "utf8");
  git(harness.workspace, "add", "-f", file);
  git(harness.workspace, "commit", "-q", "-m", "commit");
  return git(harness.workspace, "rev-parse", "HEAD");
}

interface Pull {
  base: string;
  head: string;
  merge: string;
}

/**
 * main at `base`, a pull request at `head`, and GitHub's merge of the two
 * checked out, the way actions/checkout leaves it, with the event to match.
 */
function checkoutPullRequest(harness: Harness, baseFiles: Record<string, string> = {}): Pull {
  const ws = harness.workspace;
  git(ws, "init", "-q", "-b", "main");
  let base = commitFile(harness, "a.txt", "base\n");
  for (const [file, body] of Object.entries(baseFiles)) base = commitFile(harness, file, body);
  git(ws, "checkout", "-q", "-b", "feature");
  const head = commitFile(harness, "b.txt", "head\n");
  git(ws, "checkout", "-q", "--detach", base);
  git(ws, "merge", "-q", "--no-ff", "-m", "merge", head);
  const merge = git(ws, "rev-parse", "HEAD");
  git(ws, "update-ref", "refs/remotes/origin/main", base);
  harness.context.github = {
    "github.event_name": "pull_request",
    "github.sha": merge,
    "github.event.pull_request.head.sha": head,
    "github.event.pull_request.base.sha": base,
  };
  return { base, head, merge };
}

function runGate(
  harness: Harness,
  event: Record<string, string> = PULL_REQUEST_EVENT,
  extra: Record<string, string> = {},
  script: string = runScript,
): GateRun {
  if (event.GITHUB_BASE_REF && !harness.context.github["github.sha"]) checkoutPullRequest(harness);
  const result = execScript(script, {
    cwd: cwdForStep("run", harness.context),
    env: {
      ...ambientFor(harness, event),
      ...extra,
      ...envForStep("run", harness.context, event.GITHUB_BASE_REF ?? ""),
    },
  });
  return {
    ...result,
    argv: readRecord(harness.gateRecord).argv,
    outputs: readFileSync(harness.outputsFile, "utf8"),
    harness,
  };
}

/** The whole action for one set of inputs: validate, install, run. */
function runAction(
  overrides: Record<string, string> = {},
  event: Record<string, string> = PULL_REQUEST_EVENT,
  extra: Record<string, string> = {},
): GateRun {
  const harness = makeHarness(overrides);
  runInstall(harness, event, extra);
  return runGate(harness, event, extra);
}

// Every refusal in this file is asserted on stdout, not stderr. The runner
// parses a `::error::` workflow command on BOTH streams, so this is stricter
// than the runner requires rather than a correctness rule about annotations.
// It is worth keeping anyway: it pins the stream each script actually writes
// to, so a later edit that started sending refusals to stderr would show up
// here as a decision rather than slipping through as a detail.
function runValidate(
  overrides: Record<string, string> = {},
  event: Record<string, string> = PULL_REQUEST_EVENT,
): StepResult {
  const harness = makeHarness(overrides);
  return execScript(validateScript, {
    cwd: cwdForStep("validate", harness.context),
    env: {
      ...ambientFor(harness, event),
      ...envForStep("validate", harness.context, event.GITHUB_BASE_REF ?? ""),
    },
  });
}

// ---------------------------------------------------------------------------
// Which variables a script reads, as opposed to which ones it was handed.
// ---------------------------------------------------------------------------

/**
 * Provided by the runner itself rather than by a step's `env:` mapping, or by
 * bash itself rather than by anything a step assigns. BASH_REMATCH is the
 * latter: `[[ =~ ]]` sets it as a side effect, so it is read without ever
 * appearing on the left of a `=`, which is the only shape the `assigned`
 * pass below can recognise.
 */
const AMBIENT = new Set([
  "GITHUB_WORKSPACE",
  "GITHUB_OUTPUT",
  // GITHUB_BASE_REF is deliberately NOT here: the validate and run steps
  // both declare it from `github.base_ref` in their own `env:` mapping (see
  // action.yml), so a script that reads it is expected to show up in the
  // "declares exactly the variables it reads" check below like any other
  // variable, not be waved through as ambient.
  "GITHUB_ENV",
  "GITHUB_PATH",
  "GITHUB_EVENT_NAME",
  "RUNNER_TEMP",
  "PATH",
  "HOME",
  "IFS",
  "BASH_REMATCH",
  // git's own, read only to see whether the workflow set it.
  "GIT_COMMON_DIR",
  // Set by bash after every pipeline, like BASH_REMATCH after a match: the
  // run step reads the gate's own status out of it in text mode.
  "PIPESTATUS",
]);

function referencedVariables(script: string): string[] {
  const referenced = new Set<string>();
  for (const match of script.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)) referenced.add(match[1]);
  const assigned = new Set<string>();
  for (const match of script.matchAll(/^[ \t]*(?:local[ \t]+|if ! )?([A-Za-z_][A-Za-z0-9_]*)=/gm)) {
    assigned.add(match[1]);
  }
  for (const match of script.matchAll(/\bfor[ \t]+([A-Za-z_][A-Za-z0-9_]*)[ \t]+in\b/g)) {
    assigned.add(match[1]);
  }
  for (const match of script.matchAll(/\bread\b[^\n]*-[ar][ \t]+([A-Za-z_][A-Za-z0-9_]*)/g)) {
    assigned.add(match[1]);
  }
  return [...referenced].filter((name) => !assigned.has(name) && !AMBIENT.has(name)).sort();
}

// ---------------------------------------------------------------------------

describe("action.yml metadata", () => {
  it("carries the Marketplace fields the listing requires", () => {
    // Marketplace rejects a listing whose name collides with an existing one,
    // and truncates a description past 125 characters in the search result,
    // which is where most people read it.
    expect(action.name).toBe("Intent Guard");
    expect(action.author).toBe("Vault & Compass LLC");
    expect(String(action.description ?? "").length).toBeLessThan(125);
    expect(action.branding?.icon).toBe("shield");
    expect(action.branding?.color).toBe("purple");
    expect(action.runs?.using).toBe("composite");
  });
});

describe("action.yml wires every step to the values it reads", () => {
  it("hands the validate step one variable per declared input", () => {
    // Derived from the file rather than from a table here: an input added
    // without a matching `env:` entry would otherwise be validated against an
    // empty string, which every check in that step accepts.
    const declared = Object.keys(action.inputs ?? {}).sort();
    const wired = Object.values(step("validate").env ?? {})
      .map((template) => /^\$\{\{\s*inputs\.([A-Za-z0-9_-]+)\s*\}\}$/.exec(String(template))?.[1])
      .filter((name): name is string => Boolean(name))
      .sort();
    expect(wired).toEqual(declared);
  });

  it("declares exactly the variables each script reads, and no others", () => {
    // Both directions matter. A variable read but not declared is empty on a
    // real runner while the harness might still supply it; a variable declared
    // but not read is a value someone believes is in force and is not.
    for (const id of SCRIPTED_STEPS) {
      expect([id, referencedVariables(stepScript(id))]).toEqual([
        id,
        Object.keys(step(id).env ?? {}).sort(),
      ]);
    }
  });

  it("never expands a workflow expression into the script text", () => {
    // An expression expanded inside a run block is pasted in as source text
    // before the shell parses it, so a value carrying a quote rewrites the
    // script. The trust base decides where the rules come from, which makes it
    // the worst possible place for that.
    for (const id of SCRIPTED_STEPS) {
      expect(stepScript(id)).not.toMatch(/\$\{\{/);
    }
  });
});

describe("action.yml installs the gate from outside the tree it judges", () => {
  it("installs the exact pinned version globally, and nothing else", () => {
    const harness = makeHarness();
    const result = runInstall(harness);
    expect(result.status).toBe(0);
    const install = readInvocations(harness.npmRecord).find((call) => call.argv[0] === "install");
    expect(install).toBeDefined();
    // Exactly this, in this order. An extra specifier, a `--prefix` on the
    // command line, or a spec built from anything but the validated input
    // would all show up here.
    expect(install?.argv).toEqual([
      "install",
      "-g",
      "--ignore-scripts",
      "@vaultcompass/intent-guard@1.15.0",
    ]);
  });

  it("declares the runner temp as the working directory for install and run", () => {
    // A composite step with no working-directory runs at the workspace root,
    // which on a pull_request run is the head's own tree. npm started there
    // has the head's .npmrc, package.json and lockfile under its cwd.
    expect(step("install")["working-directory"]).toBe("${{ runner.temp }}");
    expect(step("run")["working-directory"]).toBe("${{ runner.temp }}");
  });

  it("starts npm outside the checkout, so a committed .npmrc is never its cwd", () => {
    const harness = makeHarness();
    runInstall(harness);
    const invocations = readInvocations(harness.npmRecord);
    expect(invocations.length).toBeGreaterThan(0);
    // Every call to npm runs from somewhere under the runner temp -- the
    // version check and the install itself run from the runner temp exactly,
    // and the signature audit runs one level deeper, from inside the
    // manifest directory the install step wrote -- and never from the
    // workspace, which is where a committed .npmrc lives.
    for (const call of invocations) {
      expect(call.cwd.startsWith(realpathSync(harness.runnerTemp))).toBe(true);
      expect(call.cwd).not.toContain(realpathSync(harness.workspace));
    }
  });

  it("never lets an installed package run its own install scripts", () => {
    // This step runs on a runner holding the job's token, and what it
    // installs is a CONTROL INPUT: it decides whether a pull request may
    // merge. Without --ignore-scripts every package in the resolved tree
    // gets arbitrary code execution here on every run.
    const harness = makeHarness();
    runInstall(harness);
    const install = readInvocations(harness.npmRecord).find((call) => call.argv[0] === "install");
    expect(install?.argv).toContain("--ignore-scripts");
  });

  it("declares the gate as a dependency, or the signature audit silently skips it", () => {
    // `npm audit signatures` audits the tree's EDGES OUT: it loads the local
    // prefix and walks what the root declares as dependencies. A global
    // install leaves `<prefix>/lib` holding a `node_modules` and NO
    // manifest, so the root declares nothing and the package just installed
    // is on the far end of no edge. This manifest is what gives it an edge.
    const harness = makeHarness();
    runInstall(harness);
    const prefix = envForStep("install", harness.context).npm_config_prefix;
    const manifestPath = join(prefix, "lib", "package.json");
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    expect(manifest.dependencies["@vaultcompass/intent-guard"]).toBe(
      harness.context.inputs.version,
    );
  });

  it("checks the registry still serves the name and version it installed", () => {
    // Deliberately not "verifies what it installed": the command refetches
    // manifests from the registry and hashes nothing on disk, so a tampered
    // install passes it. It still has to run.
    const harness = makeHarness();
    runInstall(harness);
    const audit = readInvocations(harness.npmRecord).find(
      (call) => call.argv[0] === "audit" && call.argv[1] === "signatures",
    );
    expect(audit).toBeDefined();
    // From inside the manifest directory, not the runner temp itself, or the
    // audit walks a prefix with no manifest and silently skips the gate.
    expect(audit?.cwd).toBe(
      realpathSync(join(envForStep("install", harness.context).npm_config_prefix, "lib")),
    );
  });

  it("refuses an npm too old to verify, rather than calling a clean install tampered with", () => {
    // `npm audit signatures` is not version-stable: below 10.5.2 it fails on
    // a clean install of these very packages, because the client's own
    // bundled keys are stale rather than because anything is wrong.
    for (const old of ["8.19.4", "9.9.4", "10.2.4", "10.5.0", "10.5.1"]) {
      const harness = makeHarness({}, old);
      const result = runInstall(harness);
      expect([old, result.status]).not.toEqual([old, 0]);
      const install = readInvocations(harness.npmRecord).find(
        (call) => call.argv[0] === "install",
      );
      expect([old, install]).toEqual([old, undefined]);
    }
  });

  it("accepts the first npm that actually verifies, and newer", () => {
    for (const ok of ["10.5.2", "10.6.0", "10.9.2", "11.0.0", "12.0.0"]) {
      const harness = makeHarness({}, ok);
      expect([ok, runInstall(harness).status]).toEqual([ok, 0]);
    }
  });

  it("still reads the version when npm prints a notice above it", () => {
    // A per-line shape check would pass on a client printing an upgrade
    // banner above its version and then hand the arithmetic the WHOLE
    // string, which errors and is read as false by a refuse-if-bad shape.
    const stale = makeHarness({}, "npm notice a new version is available\\n10.5.0");
    const staleResult = runInstall(stale);
    expect(staleResult.status).not.toBe(0);
    expect(
      readInvocations(stale.npmRecord).find((call) => call.argv[0] === "install"),
    ).toBeUndefined();

    const fine = makeHarness({}, "npm notice a new version is available\\n10.9.2");
    expect(runInstall(fine).status).toBe(0);
  });

  it("refuses rather than assumes when it cannot read a version at all", () => {
    for (const unreadable of ["", "not a version"]) {
      const harness = makeHarness({}, unreadable);
      const result = runInstall(harness);
      expect([unreadable, result.status]).not.toEqual([unreadable, 0]);
      expect(
        readInvocations(harness.npmRecord).find((call) => call.argv[0] === "install"),
      ).toBeUndefined();
    }
  });

  it("installs under a prefix in the runner temp, not into the checkout", () => {
    const harness = makeHarness();
    const prefix = envForStep("install", harness.context).npm_config_prefix;
    expect(prefix).toBe(join(harness.runnerTemp, "intent-guard-action"));
    // npm reads this variable itself, so nothing has to pass --prefix on a
    // command line where a hostile value could be read as another argument.
    expect(installScript).toContain("npm_config_prefix");
    // Removed first: the harness pre-plants the installed binary there, and
    // the claim under test is that the step creates the prefix itself rather
    // than relying on npm to.
    rmSync(prefix, { recursive: true, force: true });
    expect(existsSync(prefix)).toBe(false);
    runInstall(harness);
    expect(existsSync(prefix)).toBe(true);
  });
});

describe("action.yml runs the installed binary and nothing else", () => {
  it("calls the gate by absolute path, with an absolute project root", () => {
    // Both flags get the base commit, by id. Which commit that is, is in "the
    // base commit of a pull request" below.
    //
    // --project absolute because this step runs from the runner temp: a
    // relative root would resolve against that instead of the checkout.
    const run = runAction();
    const base = git(run.harness.workspace, "rev-parse", "refs/remotes/origin/main");
    expect(run.status).toBe(0);
    expect(run.argv).toEqual([
      "check",
      "--project",
      `${run.harness.workspace}/.`,
      "--base",
      base,
      "--trust-base",
      base,
    ]);
    expect(run.harness.gateBin).toBe(
      join(run.harness.runnerTemp, "intent-guard-action/bin/intent-guard"),
    );
  });

  it("puts the head's copy somewhere a bare-name resolution would reach it", () => {
    // The negative control for the test below, and the reason it is a test
    // rather than a comment: `plantedRecord.ran === false` is only evidence if
    // something could have run the planted copy. If this ever fails, that
    // assertion has stopped meaning anything and starts passing for the
    // uninteresting reason.
    const harness = makeHarness();
    const reached = spawnSync("intent-guard", ["--version"], {
      encoding: "utf8",
      cwd: harness.runnerTemp,
      env: ambientFor(harness, PULL_REQUEST_EVENT),
    });
    expect(reached.status).toBe(0);
    expect(reached.stdout).toContain("PLANTED");
    expect(readRecord(harness.plantedRecord).ran).toBe(true);
  });

  it("ignores a node_modules copy and an .npmrc the head committed", () => {
    // The two redirects this boundary exists to close. The head controls both:
    // node_modules content comes from its package.json and lockfile, and a
    // committed .npmrc repoints the registry npm fetches from. Proved by what
    // ran, not by reading the script: the planted copy is first on PATH for
    // this run, so the gate reaching the installed binary instead is a fact
    // about the step rather than about the fixture.
    const harness = makeHarness();
    runInstall(harness);
    const run = runGate(harness);
    // The head's copy first, so a step that took the wrong binary fails with a
    // message naming the attack rather than with "expected false to be true"
    // about the recorder that did not get its turn.
    expect(readRecord(harness.plantedRecord).ran).toBe(false);
    expect(readRecord(harness.npxRecord).ran).toBe(false);
    expect(run.status).toBe(0);
    expect(readRecord(harness.gateRecord).ran).toBe(true);
    expect(run.stdout).toContain(GATE_MARKER);
    expect(run.stdout).not.toContain("PLANTED");
    // And it ran from outside the tree, so nothing in the tree was its cwd.
    expect(readRecord(harness.gateRecord).cwd).toEqual([realpathSync(harness.runnerTemp)]);
  });

  it("resolves the gate by neither npx nor the checkout PATH", () => {
    // A text check as well as the behavioural one above: npx would fetch a
    // spec the head's .npmrc can repoint, and a bare name would be resolved
    // against a PATH the workflow may have had node_modules/.bin added to.
    expect(runScript).not.toContain("npx");
    expect(runScript).not.toMatch(/cd\s+"?\$\{?GITHUB_WORKSPACE/);
  });

  it("records intent-guard's own exit code and still exits 0 itself", () => {
    // The report step is what fails the job. This step has to reach its
    // output lines even when the gate blocked, which is the whole case the
    // action exists for.
    const clean = runAction();
    expect(clean.status).toBe(0);
    expect(clean.outputs).toMatch(/exit_code=0/);

    const blocked = runAction({}, PULL_REQUEST_EVENT, { IG_TEST_STATUS: "1" });
    expect(blocked.status).toBe(0);
    expect(blocked.outputs).toMatch(/exit_code=1/);

    const stuck = runAction({}, PULL_REQUEST_EVENT, { IG_TEST_STATUS: "2" });
    expect(stuck.status).toBe(0);
    expect(stuck.outputs).toMatch(/exit_code=2/);
  });

  it("writes JSON to the named file and leaves the argv ending in --json", () => {
    const run = runAction({ "json-output": "out/result.json" });
    expect(run.argv[run.argv.length - 1]).toBe("--json");
    expect(readFileSync(join(run.harness.workspace, "out/result.json"), "utf8")).toContain(
      GATE_MARKER,
    );
    expect(run.outputs).toMatch(/result_file=.*out\/result\.json/);
  });

  it("refuses to write through a symlinked directory the checkout carries", () => {
    // The checkout is the head's tree, so a committed `out -> .github` link
    // would turn an innocent json-output into a write inside .github/.
    const harness = makeHarness({ "json-output": "out/result.json" });
    mkdirSync(join(harness.workspace, ".github", "workflows"), { recursive: true });
    symlinkSync(".github", join(harness.workspace, "out"));
    runInstall(harness);
    const run = runGate(harness);
    expect(run.status).not.toBe(0);
    expect(run.stdout).toMatch(/::error::.*`json-output`.*symlink/);
    expect(existsSync(join(harness.workspace, ".github", "result.json"))).toBe(false);
    expect(run.argv).toEqual([]);
  });

  it("refuses to write through a symlink at the target path itself", () => {
    const harness = makeHarness({ "json-output": "out/result.json" });
    mkdirSync(join(harness.workspace, ".github", "workflows"), { recursive: true });
    writeFileSync(join(harness.workspace, ".github", "workflows", "ci.yml"), "keep\n", "utf8");
    mkdirSync(join(harness.workspace, "out"));
    symlinkSync("../.github/workflows/ci.yml", join(harness.workspace, "out", "result.json"));
    runInstall(harness);
    const run = runGate(harness);
    expect(run.status).not.toBe(0);
    expect(run.stdout).toMatch(/::error::.*`json-output`.*symlink/);
    expect(readFileSync(join(harness.workspace, ".github", "workflows", "ci.yml"), "utf8")).toBe(
      "keep\n",
    );
  });

  it("refuses a project reached through a symlink in the checkout on a pull request", () => {
    for (const [project, link] of [["app", "app"], ["packages/app", "packages"], ["./app/", "app"]] as const) {
      const harness = makeHarness({ project });
      mkdirSync(join(harness.workspace, "sample", "app"), { recursive: true });
      symlinkSync("sample", join(harness.workspace, link));
      runInstall(harness);
      const run = runGate(harness);
      expect(run.status).not.toBe(0);
      expect(run.stdout).toMatch(/::error::.*`project`.*symlink/);
      expect(run.argv).toEqual([]);
    }
    const plain = makeHarness({ project: "app" });
    mkdirSync(join(plain.workspace, "app"));
    runInstall(plain);
    expect(runGate(plain).argv).toContain("--trust-base");
  });

  it("refuses a project inside another repository when the event has no pull request to look for", () => {
    const event = { GITHUB_EVENT_NAME: "merge_group", GITHUB_BASE_REF: "" };
    for (const entry of ["file", "directory", "link"]) {
      const harness = makeHarness({ project: "packages/app/sub", "trust-base": "refs/remotes/origin/main" });
      mkdirSync(join(harness.workspace, ".git"));
      const app = join(harness.workspace, "packages", "app");
      mkdirSync(join(app, "sub"), { recursive: true });
      if (entry === "file") writeFileSync(join(app, ".git"), "gitdir: ../../.git/modules/app\n", "utf8");
      else if (entry === "directory") mkdirSync(join(app, ".git"));
      else symlinkSync("nowhere", join(app, ".git"));
      runInstall(harness);
      const run = runGate(harness, event);
      expect(run.status).not.toBe(0);
      expect(run.stdout).toMatch(/::error::.*`project`.*submodule or another repository/);
      expect(run.argv).toEqual([]);
    }
  });

  it("publishes no result file when the gate died before writing one", () => {
    // Exit 2 in JSON mode leaves the redirect target created and empty. A
    // `result-file` output pointing at an empty file is worse than none: the
    // step reading it parses nothing and reports a parse error instead of the
    // fact that the gate could not run.
    const run = runAction({ "json-output": "out/result.json" }, PULL_REQUEST_EVENT, {
      IG_TEST_STATUS: "2",
      IG_TEST_SILENT: "1",
    });
    expect(run.outputs).toMatch(/exit_code=2/);
    expect(run.outputs).toMatch(/result_file=\n/);
    expect(run.stdout).toMatch(/no JSON/i);
  });

  it("leaves stdout in the job log when no JSON file was asked for", () => {
    const run = runAction();
    expect(run.stdout).toContain(GATE_MARKER);
    expect(run.outputs).toMatch(/result_file=\n/);
  });

  it("passes --no-require-frozen only when the input asked for it", () => {
    expect(runAction().argv).not.toContain("--no-require-frozen");
    expect(runAction({ "require-frozen": "false" }).argv).toContain("--no-require-frozen");
  });

  it("passes explicit paths through as one comma-separated value", () => {
    const run = runAction({ paths: "src/app.ts,docs/readme.md" });
    const index = run.argv.indexOf("--paths");
    expect(index).toBeGreaterThan(-1);
    expect(run.argv[index + 1]).toBe("src/app.ts,docs/readme.md");
  });

  it("lets an explicit trust-base redirect the base ref without disabling it", () => {
    const run = runAction({ "trust-base": "origin/release" });
    const index = run.argv.indexOf("--trust-base");
    expect(run.argv[index + 1]).toBe("origin/release");
  });

  it("warns when a run has no trust base at all", () => {
    // base decides which paths are judged; it never decides where the rules
    // come from. Off a pull request, with no trust-base, the contract and
    // config are read from the tree being judged, which is the thing the
    // pull-request mode exists to prevent. Named events, because merge_group
    // and pull_request_review are where a caller most often lands here by
    // accident.
    const run = runAction({ base: "origin/main" }, PUSH_EVENT);
    expect(run.stdout).toMatch(/::warning::/);
    expect(run.stdout).toMatch(/merge_group/);
    expect(run.stdout).toMatch(/pull_request_review/);
    expect(run.argv).not.toContain("--trust-base");
  });

  it("says nothing of the sort when the event supplied a trust base", () => {
    expect(runAction().stdout).not.toMatch(/::warning::/);
    expect(runAction({ "trust-base": "origin/release" }, PUSH_EVENT).stdout).not.toMatch(
      /::warning::/,
    );
  });
});

// Real checkouts: what the step passes, and when it stops instead.
describe("action.yml: the base commit of a pull request", () => {
  const TIP = "refs/remotes/origin/main";
  const BASE_SHA = "github.event.pull_request.base.sha";
  const HEAD_SHA = "github.event.pull_request.head.sha";

  function pull(inputs: Record<string, string> = {}, files: Record<string, string> = {}): Pull & { harness: Harness } {
    const harness = makeHarness(inputs);
    return { harness, ...checkoutPullRequest(harness, files) };
  }

  /** A newer commit on the base branch, touching one file. */
  function moveBase(p: Pull & { harness: Harness }, file: string): void {
    const ws = p.harness.workspace;
    git(ws, "checkout", "-q", "--detach", p.base);
    git(ws, "update-ref", TIP, commitFile(p.harness, file, "newer\n"));
    git(ws, "checkout", "-q", "--detach", p.merge);
  }

  const passed = (id: string, project = "."): ((run: GateRun) => void) => (run) =>
    expect(run.argv).toEqual([
      "check", "--project", `${run.harness.workspace}/${project}`, "--base", id, "--trust-base", id,
    ]);

  function expectStopped(run: GateRun, says: string): void {
    expect(run.stdout).toContain(says);
    expect(run.argv).toEqual([]);
    expect(run.outputs).toContain("exit_code=2\n");
    expect(run.status).toBe(2);
  }

  const emptyCommit = (p: { harness: Harness }, tree: string, ...parents: string[]): string =>
    git(p.harness.workspace, "commit-tree", "-m", "made", ...parents.flatMap((id) => ["-p", id]), `${tree}^{tree}`);

  const checkout = (p: { harness: Harness }, id: string): void => {
    git(p.harness.workspace, "checkout", "-q", "--detach", id);
  };

  it("is the first parent of GitHub's merge, not the older commit the event names", () => {
    const p = pull();
    p.harness.context.github[BASE_SHA] = emptyCommit(p, p.base);
    moveBase(p, "c.txt");
    const run = runGate(p.harness);
    passed(p.base)(run);
    expect(run.stdout).toContain(`base branch main, read at commit ${p.base}`);
  });

  it("is the event's for any other checkout, never one a ref names", () => {
    // The head commit itself.
    const p = pull();
    moveBase(p, "c.txt");
    checkout(p, p.head);
    passed(p.base)(runGate(p.harness));
    // A merge of the author's own: its first parent is not used.
    const q = pull();
    checkout(q, emptyCommit(q, q.merge, emptyCommit(q, q.base), q.head));
    passed(q.base)(runGate(q.harness));
    // Another event, where github.sha is not the merge.
    const r = pull();
    const other = emptyCommit(r, r.base);
    r.harness.context.github["github.event_name"] = "pull_request_target";
    r.harness.context.github[BASE_SHA] = other;
    passed(other)(runGate(r.harness));
    // A commit on top of the head.
    const s = pull();
    checkout(s, emptyCommit(s, s.head, s.head));
    passed(s.base)(runGate(s.harness));
  });

  it("is never a fork's branch, when the checkout is the fork", () => {
    const strict = 'budget:\n  protected_paths:\n    - "**"\n';
    // origin is the author's repository: its main has looser rules, or the
    // same rules and more commits.
    for (const event of ["pull_request", "pull_request_target"]) {
      const p = pull({}, { ".intent-guard/config.yaml": strict });
      p.harness.context.github["github.event_name"] = event;
      moveBase(p, ".intent-guard/config.yaml");
      checkout(p, p.head);
      expectStopped(runGate(p.harness), `is not the one at ${p.base}`);
      const q = pull({}, { ".intent-guard/config.yaml": strict });
      q.harness.context.github["github.event_name"] = event;
      moveBase(q, "c.txt");
      checkout(q, q.head);
      passed(q.base)(runGate(q.harness));
    }
    // The base commit is not in a fork that is behind.
    const r = pull();
    r.harness.context.github[BASE_SHA] = "a".repeat(40);
    checkout(r, r.head);
    expectStopped(runGate(r.harness), "is not in the checkout. Set fetch-depth: 0");
  });

  it("stops the run when the event names no base commit", () => {
    for (const id of ["", "main"]) {
      const p = pull();
      p.harness.context.github[BASE_SHA] = id;
      expectStopped(runGate(p.harness), "no base commit");
    }
  });

  it("stops the run when the checkout does not contain the pull request", () => {
    const explicit = { base: "refs/remotes/origin/main", "trust-base": "refs/remotes/origin/main" };
    for (const event of ["pull_request_target", "pull_request"]) {
      for (const inputs of [{}, explicit, { paths: "a.txt" }]) {
        const p = pull(inputs);
        moveBase(p, "c.txt");
        p.harness.context.github["github.event_name"] = event;
        checkout(p, TIP);
        expectStopped(runGate(p.harness), "the checkout does not contain this pull request");
      }
    }
    // A head commit git does not have, one only the message names, and none.
    const p = pull();
    p.harness.context.github[HEAD_SHA] = "a".repeat(40);
    expectStopped(runGate(p.harness), "the checkout does not contain this pull request");
    const q = pull();
    checkout(q, git(q.harness.workspace, "commit-tree", "-m", `x\n\nparent ${q.head}`, "-p", q.base, `${q.base}^{tree}`));
    expectStopped(runGate(q.harness), "the checkout does not contain this pull request");
    for (const id of ["", "feature"]) {
      const r = pull();
      r.harness.context.github[HEAD_SHA] = id;
      expectStopped(runGate(r.harness), "no head commit");
    }
  }, 120_000);

  /** The merge alone, the way actions/checkout leaves it with no fetch-depth. */
  function shallow(inputs: Record<string, string> = {}): Harness {
    const p = pull();
    git(p.harness.workspace, "update-ref", "refs/pull/1/merge", p.merge);
    const harness = makeHarness(inputs);
    const ws = harness.workspace;
    git(ws, "init", "-q");
    git(ws, "fetch", "-q", "--depth=1", `file://${p.harness.workspace}`, "refs/pull/1/merge");
    git(ws, "checkout", "-q", "--detach", p.merge);
    harness.context.github = p.harness.context.github;
    return harness;
  }

  it("stops the run when it is not in a shallow checkout", () => {
    expectStopped(runGate(shallow()), "fetch-depth: 0");
    // The merge still records the head as its parent, so what an explicit
    // input names is for the gate to look up.
    const refs = { base: "refs/remotes/origin/main", "trust-base": "refs/remotes/origin/main" };
    expect(runGate(shallow(refs)).argv).toContain("--trust-base");
  });

  it("is found in a checkout below the workspace root", () => {
    const below = (project: string): Pull & { harness: Harness } => {
      const harness = makeHarness({ project });
      const inner = { ...harness, workspace: join(harness.workspace, "src") };
      mkdirSync(inner.workspace);
      return { harness, ...checkoutPullRequest(inner, { "app/x.txt": "x\n" }) };
    };
    for (const project of ["src", "src/app"]) {
      const p = below(project);
      passed(p.base, project)(runGate(p.harness));
    }
    // A repository inside that checkout is not the pull request.
    const p = below("src/app");
    git(join(p.harness.workspace, "src", "app"), "init", "-q");
    commitFile({ ...p.harness, workspace: join(p.harness.workspace, "src", "app") }, "a.txt", "x\n");
    expectStopped(runGate(p.harness), "the checkout does not contain this pull request");
  });

  const useRealGate = (harness: Harness): void => {
    const gate = join(ROOT, "packages/cli/dist/intent-guard.js");
    writeFileSync(harness.gateBin, `#!/bin/sh\nexec "${process.execPath}" "${gate}" "$@"\n`, { mode: 0o755 });
  };

  it("is found in a second checkout, beside the base branch at the workspace root", () => {
    const contract = `contract_id: ic-20261226-dddddd
version: 1.0.0
original_ask: Update the docs.
in_scope:
  - Update the docs
out_of_scope: []
constraints: []
acceptance_criteria:
  - id: ac-1
    description: The docs are updated
    testable: true
frozen_at: "2026-12-26T00:00:00.000Z"
frozen_by: user
approval:
  approved_by: alice
  approved_at: "2026-12-26T00:00:00.000Z"
  method: explicit-flag
pivot_log: []
budget:
  protected_paths:
    - "secrets/**"
`;
    for (const [file, code] of [["docs/a.md", 0], ["secrets/k", 1]] as const) {
      const harness = makeHarness({ project: "pr" });
      git(harness.workspace, "init", "-q", "-b", "main");
      commitFile(harness, "a.txt", "base\n");
      const inner = { ...harness, workspace: join(harness.workspace, "pr") };
      mkdirSync(inner.workspace);
      const p = checkoutPullRequest(inner, { ".intent-guard/intent-contract.yaml": contract });
      checkout({ harness: inner }, p.head);
      harness.context.github["github.event_name"] = "pull_request_target";
      harness.context.github[HEAD_SHA] = commitFile(inner, file, "x\n");
      useRealGate(harness);
      const run = runGate(harness);
      expect(run.stdout).toContain(`read at commit ${p.base}`);
      expect({ file, outputs: run.outputs }).toEqual({
        file,
        outputs: expect.stringContaining(`exit_code=${code}\n`),
      });
    }
    // A link to that checkout is refused, whoever made it.
    const harness = makeHarness({ project: "link" });
    const inner = { ...harness, workspace: join(harness.workspace, "pr") };
    mkdirSync(inner.workspace);
    checkoutPullRequest(inner);
    symlinkSync("pr", join(harness.workspace, "link"));
    const run = runGate(harness);
    expect(run.status).not.toBe(0);
    expect(run.stdout).toMatch(/::error::.*`project`.*symlink/);
    expect(run.argv).toEqual([]);
  });

  it("is not looked for in a submodule of a fork", () => {
    const p = pull({ project: "app" });
    const ws = p.harness.workspace;
    const fork = join(tempDir(), "fork");
    git(tmpdir(), "clone", "-q", ws, fork);
    git(fork, "checkout", "-q", "-B", "main", p.base);
    checkout(p, p.head);
    git(ws, "-c", "protocol.file.allow=always", "submodule", "add", "-q", "-b", "main", fork, "app");
    git(ws, "commit", "-q", "-m", "submodule");
    const head = git(ws, "rev-parse", "HEAD");
    p.harness.context.github[HEAD_SHA] = head;
    expectStopped(runGate(p.harness), "the checkout does not contain this pull request");
    // A workflow that moves submodules to their branch can bring in one that
    // was built on the head. The gate itself refuses it.
    git(join(ws, "app"), "fetch", "-q", ws, head);
    git(join(ws, "app"), "checkout", "-q", "--detach", head);
    git(join(ws, "app"), "update-ref", TIP, p.base);
    useRealGate(p.harness);
    const run = runGate(p.harness);
    expect(run.stderr).toContain("is a submodule");
    expect(run.outputs).toContain("exit_code=2\n");
  });

  it("is not needed on an event with a pull request and no base ref, but the pull request is", () => {
    const event = { GITHUB_EVENT_NAME: "pull_request_review", GITHUB_BASE_REF: "" };
    const inputs = { base: "refs/remotes/origin/main" };
    const p = pull(inputs);
    p.harness.context.github["github.event_name"] = "pull_request_review";
    expect(runGate(p.harness, event).argv.slice(3)).toEqual(["--base", "refs/remotes/origin/main"]);
    const q = pull(inputs);
    q.harness.context.github["github.event_name"] = "pull_request_review";
    checkout(q, q.base);
    expectStopped(runGate(q.harness, event), "the checkout does not contain this pull request");
  });

  it("stays when the base branch moved on and the rules there are the same", () => {
    // The second is another project's rules, not this one's.
    for (const file of ["c.txt", ".intent-guard/config.yaml"]) {
      const p = pull({ project: "app" }, { "app/x.txt": "x\n" });
      moveBase(p, file);
      passed(p.base, "app")(runGate(p.harness));
    }
  });

  it("stops the run when a control file on the base branch has changed since", () => {
    for (const dir of [".intent-guard", ".conductor"]) {
      for (const file of ["intent-contract.yaml", "config.yaml", "contracts/ic-1.yaml"]) {
        for (const project of [".", "app"]) {
          const p = pull({ project }, { "app/x.txt": "x\n" });
          moveBase(p, join(project, dir, file));
          expectStopped(runGate(p.harness), "Update this branch from main and push");
        }
      }
    }
  }, 120_000);

  it("does not change with a planted tag or branch", () => {
    const p = pull();
    for (const ref of ["tags/origin/main", "heads/origin/main", "tags/main", "tags/HEAD", "heads/HEAD"]) {
      git(p.harness.workspace, "update-ref", `refs/${ref}`, p.head);
    }
    passed(p.base)(runGate(p.harness));
  });

  it("stops the run when the base branch is not in the checkout", () => {
    const p = pull();
    git(p.harness.workspace, "update-ref", "-d", TIP);
    expectStopped(runGate(p.harness), "the base branch main is not in the checkout");
    checkout(p, p.head);
    git(p.harness.workspace, "update-ref", "refs/tags/origin/main", p.base);
    expectStopped(runGate(p.harness), "the base branch main is not in the checkout");
  });

  it("stops the run when the project is a repository made of committed files", () => {
    const bare = join(tempDir(), "bare");
    git(tmpdir(), "init", "-q", "--bare", bare);
    for (const names of [["HEAD", "objects", "refs"], ["HEAD", "commondir"], ["HEAD", "link"]]) {
      const p = pull({ project: "app" }, { "app/sub/x.txt": "x\n" });
      const app = join(p.harness.workspace, "app");
      for (const name of names) {
        if (name === "commondir") writeFileSync(join(app, name), "../common\n", "utf8");
        else if (name === "link") symlinkSync("nowhere", join(app, "refs"));
        else cpSync(join(bare, name), join(app, name), { recursive: true });
      }
      expectStopped(runGate(p.harness), "holds HEAD and refs (or commondir)");
    }
  });

  it("gives way to an explicit input, which is passed as it is", () => {
    // Both given: no base is looked up, so a missing base branch does not matter.
    const both = pull({ base: "refs/heads/feature", "trust-base": "refs/remotes/origin/release" });
    git(both.harness.workspace, "update-ref", "-d", TIP);
    expect(runGate(both.harness).argv.slice(3)).toEqual([
      "--base", "refs/heads/feature", "--trust-base", "refs/remotes/origin/release",
    ]);
    // One given: the other is still the commit. The rules on the base branch
    // matter only when they are the ones used.
    const trust = pull({ "trust-base": "refs/remotes/origin/release" });
    moveBase(trust, ".intent-guard/config.yaml");
    expect(runGate(trust.harness).argv.slice(3)).toEqual([
      "--base", trust.base, "--trust-base", "refs/remotes/origin/release",
    ]);
    const base = pull({ base: "refs/heads/feature" });
    expect(runGate(base.harness).argv.slice(3)).toEqual(["--base", "refs/heads/feature", "--trust-base", base.base]);
    const moved = pull({ base: "refs/heads/feature" });
    moveBase(moved, ".intent-guard/config.yaml");
    expectStopped(runGate(moved.harness), "Update this branch from main and push");
  });

  it("is one the real gate judges the change against", () => {
    const p = pull({ "require-frozen": "false" }, { ".intent-guard/config.yaml": "{}\n" });
    useRealGate(p.harness);
    const run = runGate(p.harness);
    expect(run.stdout + run.stderr).toContain(`control inputs from: ${p.base}`);
    expect(run.outputs).toContain("exit_code=0\n");
  });
});

describe("action.yml validates its inputs before a shell sees them", () => {
  it("accepts the defaults on a pull request", () => {
    const accepted = runValidate();
    expect(accepted.status).toBe(0);
    expect(accepted.stderr).toBe("");
  });

  it("accepts an exact version and refuses everything else", () => {
    // EXACT VERSIONS ONLY. The three families this closes are different: a
    // dist-tag hands the choice of program to the registry on the morning of
    // the run, a value beginning with a dot or ending in .tgz is read by npm
    // as a PATH, and a leading-zero string is invalid semver so npm reads it
    // as a dist-tag too.
    expect(runValidate({ version: "1.15.0" }).status).toBe(0);
    for (const rejected of [
      ".",
      "..",
      "payload.tgz",
      "latest",
      "next",
      "beta",
      "-1.5.0",
      "1.x",
      "01.5.3",
      "1.05.3",
      "1.5.03",
    ]) {
      const refused = runValidate({ version: rejected });
      expect([rejected, refused.status]).toEqual([rejected, 1]);
      expect(refused.stdout).toMatch(/::error::.*`version`/);
    }
  });

  it("refuses a version carrying a shell metacharacter", () => {
    // The value reaches a package specifier. It arrives through the
    // environment rather than through an expression, so it cannot rewrite the
    // script, but a version is still not a place to accept punctuation.
    const refused = runValidate({ version: "1.4.0;rm" });
    expect(refused.status).toBe(1);
    expect(refused.stdout).toMatch(/::error::.*`version`/);
  });

  it("refuses a project path that climbs out of the workspace", () => {
    const refused = runValidate({ project: "../elsewhere" });
    expect(refused.status).toBe(1);
    expect(refused.stdout).toMatch(/::error::.*`project`/);
    expect(refused.stdout).toMatch(/\.\./);
  });

  it("refuses any value that begins with a dash", () => {
    // Not only the refs. A path beginning with `-` is read as an OPTION by
    // whichever command it reaches, and the message here can name the workflow
    // input that produced it, which git cannot.
    for (const [name, value] of [
      ["project", "-p"],
      ["base", "--upload-pack"],
      ["trust-base", "-x"],
      ["json-output", "-o.json"],
    ] as const) {
      const refused = runValidate({ [name]: value });
      expect([name, refused.status]).toEqual([name, 1]);
      expect(refused.stdout).toMatch(/dash/);
    }
  });

  it("refuses a json-output path under .github/", () => {
    // That directory holds the workflow file and the CODEOWNERS entry that
    // decide how this gate runs and who may change it. A result written there
    // is one upload or commit step away from being inside the protected path.
    const refused = runValidate({ "json-output": ".github/intent.json" });
    expect(refused.status).toBe(1);
    expect(refused.stdout).toMatch(/::error::.*`json-output`/);
    expect(refused.stdout).toMatch(/\.github/);
  });

  it("refuses the same directory spelled another way", () => {
    // A leading ./, a doubled slash, or another letter case all name the same
    // directory to the filesystem (case on a case-insensitive one).
    for (const spelling of [
      "./.github/intent.json",
      "././.github/intent.json",
      ".//.github/intent.json",
      ".GITHUB/intent.json",
      "./.GitHub",
      // Windows drops trailing dots from a path segment, so these name the
      // same directory there.
      ".github./intent.json",
      ".github../intent.json",
      "./.GitHub./intent.json",
    ]) {
      const refused = runValidate({ "json-output": spelling });
      expect([spelling, refused.status]).toEqual([spelling, 1]);
      expect(refused.stdout).toMatch(/::error::.*`json-output`/);
    }
  });

  it("still accepts a path that only starts with the same letters", () => {
    expect(runValidate({ "json-output": ".github-results/intent.json" }).status).toBe(0);
    expect(runValidate({ "json-output": "out/.github.json" }).status).toBe(0);
  });

  it("refuses a paths value whose second line climbs out of the workspace", () => {
    // `read` stops at the first newline, so a two-line value had its first
    // element validated and its second element validated by nothing, and the
    // whole value was then passed to intent-guard.
    const refused = runValidate({ paths: "ok.ts\n../../etc/passwd" });
    expect(refused.status).toBe(1);
    expect(refused.stdout).toMatch(/::error::.*`paths`/);
    expect(refused.stdout).toMatch(/newline/i);
  });

  it("refuses trust-base off by name, in any case, because there is no opt-out", () => {
    // On a same-repository pull_request event the workflow file runs from the
    // pull request's own head, so an opt-out input would be settable by the
    // very pull request whose control inputs it governs. Refused loudly, with
    // the alternative in the message, rather than left to fail the charset
    // check with a message about characters.
    for (const spelling of ["off", "OFF", "Off", "oFf"]) {
      const refused = runValidate({ "trust-base": spelling });
      expect([spelling, refused.status]).toEqual([spelling, 1]);
      expect(refused.stdout).toMatch(/is not supported/);
    }
  });

  it("refuses a require-frozen value outside the closed enum", () => {
    const refused = runValidate({ "require-frozen": "maybe" });
    expect(refused.status).toBe(1);
    expect(refused.stdout).toMatch(/::error::.*`require-frozen`/);
  });

  it("refuses a push run that named neither base nor paths", () => {
    // The gate passes on an empty path set, so there is nothing
    // sensible to default to off a pull request: a run with no paths would
    // pass every push for the wrong reason.
    const refused = runValidate({}, PUSH_EVENT);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toMatch(/`base`/);
    expect(refused.stdout).toMatch(/`paths`/);
  });

  it("accepts a push run that named paths", () => {
    const accepted = runValidate({ paths: "src/app.ts,docs/readme.md" }, PUSH_EVENT);
    expect(accepted.status).toBe(0);
  });
});

describe("action.yml validates its inputs, pinning the gate backward on a pull request", () => {
  // The three numbers IG_TAG_SCANNER is built from, read out of action.yml rather
  // than written down here: a copy in this file would go on agreeing with
  // itself after the action moved.
  function tagPart(part: "MAJOR" | "MINOR" | "PATCH"): string {
    const found = new RegExp(`IG_TAG_SCANNER_${part}=([0-9]+)`).exec(actionYmlText);
    expect([part, found === null]).toEqual([part, false]);
    return (found as RegExpExecArray)[1];
  }

  // The same validate script, with the tag constant advanced by one minor
  // version: the action as it will be the day a 1.16.0 gate ships and this tag
  // starts shipping it. NOT here because the rule is invisible on the shipped
  // file -- it is visible, every published version below 1.15.0 is refused
  // there already -- but because this exercises the comparison at a boundary
  // the published set cannot reach today, where the minor leg of the
  // comparison does the work rather than the major leg.
  function scriptWithFutureTag(): string {
    // A minor release resets the patch leg, so the future tag is X.(Y+1).0
    // whatever patch the shipped tag carries.
    const future = validateScript
      .replace(
        /IG_TAG_SCANNER_MINOR=([0-9]+)/,
        (_all, digits) => `IG_TAG_SCANNER_MINOR=${Number(digits) + 1}`,
      )
      .replace(/IG_TAG_SCANNER_PATCH=([0-9]+)/, "IG_TAG_SCANNER_PATCH=0");
    expect(future).not.toBe(validateScript);
    return future;
  }

  // The same validate script, with the tag constant's PATCH leg raised by
  // two: this exercises the same-minor-lower-patch arm of the comparison at
  // a patch no published version has reached, whatever patch the shipped
  // tag carries.
  function scriptWithPatchOverride(): string {
    const patched = validateScript.replace(
      /IG_TAG_SCANNER_PATCH=([0-9]+)/,
      (_all, digits) => `IG_TAG_SCANNER_PATCH=${Number(digits) + 2}`,
    );
    expect(patched).not.toBe(validateScript);
    return patched;
  }

  function runValidateScript(
    script: string,
    overrides: Record<string, string>,
    event: Record<string, string>,
  ): StepResult {
    const harness = makeHarness(overrides);
    return execScript(script, {
      cwd: cwdForStep("validate", harness.context),
      env: {
        ...ambientFor(harness, event),
        ...envForStep("validate", harness.context, event.GITHUB_BASE_REF ?? ""),
      },
    });
  }

  it("refuses a below-tag pin on a pull request, on the shipped file", () => {
    // 1.5.1 is a real published version, well-formed, and it clears the shape
    // check. It sits below the tag this action ships (1.15.0) and is refused
    // here rather than several steps later at the gate itself.
    const refused = runValidate({ version: "1.5.1" }, PULL_REQUEST_EVENT);
    expect(refused.status).toBe(1);
    // Both numbers, for the same reason the npm floor names both.
    expect(refused.stdout).toContain("1.5.1");
    expect(refused.stdout).toContain("1.15.0");
    expect(refused.stdout).toMatch(/pull request/);
    expect(refused.stdout).toContain("REMOVE the `version` input");
    // The pull-request rule answers first, in its own words, and the floor
    // that holds on every event is not what this run is told about.
    expect(refused.stdout).not.toMatch(/on any event/);

    // The same input off the pull-request event used to be accepted. Since
    // 1.14.0 it is refused there too, by the floor and not by this rule, so
    // the answer no longer talks about pull requests. `paths` is supplied
    // because a push run with neither `base` nor `paths` is refused for an
    // unrelated reason: the gate would otherwise have nothing to judge.
    const onPush = runValidate({ version: "1.5.1", paths: "src/app.ts" }, PUSH_EVENT);
    expect(onPush.status).toBe(1);
    expect(onPush.stdout).toMatch(/on any event/);
    expect(onPush.stdout).not.toMatch(/pull request/);
  });

  it("refuses a pull request that asks for a gate older than the tag ships", () => {
    // THE HOLE THIS CLOSES. On a same-repo pull_request event GitHub runs the
    // workflow file from the HEAD, so `version:` is written by the pull
    // request being judged. The shape check alone proves the input names a
    // version and says nothing about WHICH one, so once a newer gate exists a
    // pull request could pin back to an older one and be judged by the rule
    // set it chose for itself.
    const future = scriptWithFutureTag();
    const run = runValidateScript(future, { version: "1.5.2" }, PULL_REQUEST_EVENT);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("1.5.2");
    expect(run.stdout).toContain("1.16.0");
    expect(run.stdout).toMatch(/pull request/);
    expect(run.stdout).toContain("REMOVE the `version` input");
  });

  it("refuses a pull request pinned to a lower patch at the same major.minor", () => {
    // On the shipped file this arm cannot be reached: the tag is 1.15.0, a
    // patch of 0, so no version sits at the same major.minor below it. What
    // the shipped file does refuse is the release this tag replaces: 1.14.0
    // is published, well-formed, and one minor below the tag, so the minor
    // leg of the comparison turns it away. It is also the floor that holds on
    // every event, which it clears, so the refusal is this rule's alone.
    const shipped = runValidate({ version: "1.14.0" }, PULL_REQUEST_EVENT);
    expect(shipped.status).toBe(1);
    expect(shipped.stdout).toContain("1.14.0");
    expect(shipped.stdout).toContain("1.15.0");
    expect(shipped.stdout).toMatch(/pull request/);
    expect(shipped.stdout).toContain("REMOVE the `version` input");

    // The same-minor-lower-patch arm itself is driven on a patched copy.
    // Raising the tag's patch leg by 2 makes the tag 1.15.2 and 1.15.1 (same
    // major.minor, lower patch) a case that arm alone must catch, whatever
    // patch the shipped tag carries. 1.15.1 clears the floor that holds on
    // every event, so the refusal is this arm's and nothing else's.
    const patched = scriptWithPatchOverride();
    const run = runValidateScript(patched, { version: "1.15.1" }, PULL_REQUEST_EVENT);
    expect(run.status).toBe(1);
    expect(run.stdout).toContain("1.15.1");
    expect(run.stdout).toContain("1.15.2");
    expect(run.stdout).toMatch(/pull request/);
    expect(run.stdout).toContain("REMOVE the `version` input");
  });

  it("leaves push events alone, where GITHUB_BASE_REF is not set", () => {
    // The event test is GITHUB_BASE_REF being non-empty, the same one the run
    // step uses to decide whether to pass --trust-base under auto. Off that
    // event, a push run is as author-controlled as a pull request already is,
    // which is scope, not safety.
    //
    // On the shipped file 1.14.0 and 1.14.9 sit below the tag (1.15.0) and
    // clear the floor that holds on every event (1.14.0), so what is shown is
    // this rule's scope: a push run may pin below the tag, and a pull request
    // may not. The helper advances the tag to one minor past the shipped one,
    // so there the shipped version and its later patches are below the tag
    // too.
    const cases: Array<[string, string[]]> = [
      [validateScript, ["1.14.0", "1.14.9"]],
      [scriptWithFutureTag(), ["1.14.0", "1.15.0", "1.15.9"]],
    ];
    for (const [script, versions] of cases) {
      for (const belowTag of versions) {
        expect([
          belowTag,
          runValidateScript(script, { version: belowTag, paths: "src/app.ts" }, PUSH_EVENT).status,
        ]).toEqual([belowTag, 0]);
        expect([
          belowTag,
          runValidateScript(script, { version: belowTag }, PULL_REQUEST_EVENT).status,
        ]).toEqual([belowTag, 1]);
      }
    }
  });

  it("allows pinning forward on a pull request, and orders numerically", () => {
    // The helper advances the tag by one minor, so the floor here is 1.16.0.
    // 1.16.0 and 1.17.0 order above 1.9.x numerically, not as text.
    const future = scriptWithFutureTag();
    for (const ok of ["1.16.0", "1.16.1", "1.17.0", "2.0.0", "10.0.0"]) {
      expect([
        ok,
        runValidateScript(future, { version: ok }, PULL_REQUEST_EVENT).status,
      ]).toEqual([ok, 0]);
    }
  });

  it("accepts the gate this tag actually ships, on every event", () => {
    // Against the REAL file, not the future one: the shipped default and the
    // shipped tag have to pass on a pull-request run, or every consumer's
    // pull request goes red the day this lands.
    const shipped = `${tagPart("MAJOR")}.${tagPart("MINOR")}.${tagPart("PATCH")}`;
    expect(runValidate({ version: shipped }, PULL_REQUEST_EVENT).status).toBe(0);
    expect(runValidate({}, PULL_REQUEST_EVENT).status).toBe(0);
    // 1.10.0 is the case a lexicographic comparison gets wrong: it sorts
    // below 1.9.0 as text and above it as a version. It is refused as
    // below the shipped tag (1.15.0), as 1.9.0 is, and so is 1.14.0, the
    // release this tag replaces.
    for (const ok of ["1.15.0", "1.15.1", "1.16.0", "2.0.0"]) {
      expect([ok, runValidate({ version: ok }, PULL_REQUEST_EVENT).status]).toEqual([ok, 0]);
    }
    for (const older of ["1.14.0", "1.13.1", "1.13.0", "1.12.0", "1.11.0", "1.10.6", "1.10.5", "1.10.4", "1.10.3", "1.10.2", "1.10.1", "1.10.0", "1.9.0", "1.8.1"]) {
      expect([older, runValidate({ version: older }, PULL_REQUEST_EVENT).status]).toEqual([
        older,
        1,
      ]);
    }
  });

  it("lets the shape check answer first for a version that is not a version", () => {
    // "latest" is not a version at all, and the useful answer says so: that
    // pin does not merely choose weaker rules, it is the dist-tag family this
    // input refuses outright. Reversing the order would answer a malformed
    // pin with a lecture about pull requests, and would also hand the
    // comparison a value it cannot parse.
    const run = runValidate({ version: "latest" }, PULL_REQUEST_EVENT);
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/must be an exact version/);
    expect(run.stdout).not.toMatch(/pull request/);
  });

  it("keeps the tag constant, the input default and the published package one number", () => {
    // THE DRIFT GUARD. Three numbers in three places have to say the same
    // thing: the version this repository publishes as @vaultcompass/intent-guard,
    // the `version` input's default, and the constant the pull-request rule
    // compares against. Let them drift and the rule silently measures against
    // a gate nobody ships.
    const tag = `${tagPart("MAJOR")}.${tagPart("MINOR")}.${tagPart("PATCH")}`;
    const cliVersion = JSON.parse(
      readFileSync(join(ROOT, "packages/cli/package.json"), "utf8"),
    ).version;
    expect(tag).toBe(cliVersion);
    expect(String(action.inputs?.version?.default ?? "")).toBe(tag);
  });

  it("keeps the README's documented version default equal to the input default (2026-11-06 audit N8)", () => {
    // The inputs table is where a reader learns which package a tag installs.
    // Read from the table row itself, so a stale pin there fails here.
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    const rows = readme.split("\n").filter((line) => line.startsWith("| `version` |"));
    expect(rows).toHaveLength(1);
    const documented = /^\| `version` \| `([^`]+)` \|/.exec(rows[0])?.[1];
    expect(documented).toBe(String(action.inputs?.version?.default ?? ""));
  });

  it("writes the pull-request check accept-only-if, after the version shape check", () => {
    // Stated as text because behaviour cannot see a check that is not there,
    // and because the FAILURE DIRECTION is the point. `[` returns 2 on a
    // malformed comparison and an `if` reads 2 as false, so a refuse-if shape
    // turns an arithmetic error into permission. The flag must therefore
    // start at 0 and only be raised by a comparison that succeeded.
    const code = validateScript
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    const shapeAt = code.indexOf("must be an exact version");
    const initAt = code.indexOf("IG_PR_VERSION_OK=0");
    const refuseAt = code.indexOf('"${IG_PR_VERSION_OK}" -ne 1');
    expect([shapeAt, initAt, refuseAt].every((i) => i !== -1)).toBe(true);
    expect(initAt).toBeGreaterThan(shapeAt);
    expect(refuseAt).toBeGreaterThan(initAt);
    const gateAt = code.indexOf('-n "${GITHUB_BASE_REF:-}"', shapeAt);
    expect(gateAt).toBeGreaterThan(shapeAt);
    expect(gateAt).toBeLessThan(initAt);
  });
});

describe("action.yml validates its inputs, the gate floor on every event", () => {
  // Read out of action.yml, as the tag constant is above: a copy here would
  // go on agreeing with itself after the action moved.
  function constantPart(name: "IG_TAG_SCANNER" | "IG_SCANNER_FLOOR", part: "MAJOR" | "MINOR" | "PATCH"): number {
    const found = new RegExp(`${name}_${part}=([0-9]+)`).exec(actionYmlText);
    expect([name, part, found === null]).toEqual([name, part, false]);
    return Number((found as RegExpExecArray)[1]);
  }

  function runScript(
    script: string,
    overrides: Record<string, string>,
    event: Record<string, string>,
  ): StepResult {
    const harness = makeHarness(overrides);
    return execScript(script, {
      cwd: cwdForStep("validate", harness.context),
      env: {
        ...ambientFor(harness, event),
        ...envForStep("validate", harness.context, event.GITHUB_BASE_REF ?? ""),
      },
    });
  }

  // `paths` is supplied on every push run because a push run with neither
  // `base` nor `paths` is refused for an unrelated reason.
  const ON_PUSH = { paths: "src/app.ts" };

  it("refuses a version below the floor off a pull request, and says why and what to do", () => {
    // THE HOLE THIS CLOSES. 1.14.0 is the first gate with the checks the
    // action relies on. The pull-request rule holds on one event, so a push,
    // a schedule or a manual run could still choose an older gate through the
    // `version` input and run without them.
    //
    // 1.9.0 is the case a text comparison gets wrong: it sorts ABOVE 1.14.0
    // as a string and below it as a version.
    for (const older of ["1.13.1", "1.13.0", "1.12.0", "1.10.0", "1.9.0", "1.5.1", "0.99.0"]) {
      const refused = runValidate({ version: older, ...ON_PUSH }, PUSH_EVENT);
      expect([older, refused.status]).toEqual([older, 1]);
      // Both numbers, the reason, and both remedies.
      expect(refused.stdout).toContain(`asks for gate ${older}`);
      expect(refused.stdout).toContain("no gate older than 1.14.0, on any event");
      expect(refused.stdout).toContain("would run without them");
      expect(refused.stdout).toContain("REMOVE the `version` input");
      expect(refused.stdout).toContain("or raise it to 1.14.0 or newer");
      // Not the pull-request rule's answer: this is not a pull request.
      expect(refused.stdout).not.toMatch(/pull request/);
    }
  });

  it("accepts the floor, the default and anything above it off a pull request", () => {
    expect(runValidate({ ...ON_PUSH }, PUSH_EVENT).status).toBe(0);
    for (const ok of ["1.14.0", "1.14.1", "1.15.0", "1.100.0", "2.0.0", "10.0.0"]) {
      expect([ok, runValidate({ version: ok, ...ON_PUSH }, PUSH_EVENT).status]).toEqual([ok, 0]);
    }
  });

  it("does not move when the tag does", () => {
    // The tag advanced by one minor, as after the next minor release. The
    // floor is a constant of its own: it still refuses 1.13.1, still names
    // 1.14.0 and not the newer tag, and still accepts 1.14.0 on a push.
    const future = validateScript
      .replace(
        /IG_TAG_SCANNER_MINOR=([0-9]+)/,
        (_all, digits) => `IG_TAG_SCANNER_MINOR=${Number(digits) + 1}`,
      )
      .replace(/IG_TAG_SCANNER_PATCH=([0-9]+)/, "IG_TAG_SCANNER_PATCH=0");
    expect(future).not.toBe(validateScript);
    const refused = runScript(future, { version: "1.13.1", ...ON_PUSH }, PUSH_EVENT);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain("no gate older than 1.14.0, on any event");
    expect(runScript(future, { version: "1.14.0", ...ON_PUSH }, PUSH_EVENT).status).toBe(0);
  });

  it("is never above the gate this tag ships", () => {
    // Compared as numbers, leg by leg. A floor above the tag would refuse the
    // `version` default, and every consumer with no `version` input would go
    // red on every event.
    const tag = (["MAJOR", "MINOR", "PATCH"] as const).map((part) => constantPart("IG_TAG_SCANNER", part));
    const floor = (["MAJOR", "MINOR", "PATCH"] as const).map((part) => constantPart("IG_SCANNER_FLOOR", part));
    const firstDifference = tag.map((leg, at) => leg - floor[at]).find((delta) => delta !== 0) ?? 0;
    expect([tag, floor, firstDifference >= 0]).toEqual([tag, floor, true]);
    // And the number the docs and the messages name is the constant.
    expect(floor.join(".")).toBe("1.14.0");
  });

  it("refuses when a comparison cannot be made, instead of letting the version through", () => {
    // The failure direction. With a floor leg that is not a number the
    // comparison errors; an accept-only-if shape leaves the flag at 0.
    const broken = validateScript.replace(/IG_SCANNER_FLOOR_MINOR=[0-9]+/, "IG_SCANNER_FLOOR_MINOR=x");
    expect(broken).not.toBe(validateScript);
    const run = runScript(broken, { version: "1.100.0", ...ON_PUSH }, PUSH_EVENT);
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/on any event/);
  });

  it("writes the floor accept-only-if, after the pull-request rule", () => {
    const code = validateScript
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    const prRefuseAt = code.indexOf('"${IG_PR_VERSION_OK}" -ne 1');
    const initAt = code.indexOf("IG_FLOOR_OK=0");
    const refuseAt = code.indexOf('"${IG_FLOOR_OK}" -ne 1');
    expect([prRefuseAt, initAt, refuseAt].every((i) => i !== -1)).toBe(true);
    expect(initAt).toBeGreaterThan(prRefuseAt);
    expect(refuseAt).toBeGreaterThan(initAt);
    // The parse both comparisons read is outside the pull-request gate, or a
    // push run would compare empty strings.
    const parseAt = code.indexOf('IG_MAJOR="${BASH_REMATCH[1]}"');
    const gateAt = code.indexOf('-n "${GITHUB_BASE_REF:-}"');
    expect(parseAt).not.toBe(-1);
    expect(parseAt).toBeLessThan(gateAt);
  });
});

describe("action.yml re-raises the real exit code", () => {
  function runReport(code: string, resultFile = ""): StepResult {
    const harness = makeHarness();
    harness.context.stepOutputs.run = { exit_code: code, result_file: resultFile };
    return execScript(reportScript, {
      cwd: cwdForStep("report", harness.context),
      env: { ...ambientFor(harness, PULL_REQUEST_EVENT), ...envForStep("report", harness.context) },
    });
  }

  it("passes a clean run through", () => {
    const clean = runReport("0");
    expect(clean.status).toBe(0);
    expect(clean.stdout).toMatch(/ok|no blocking/i);
  });

  it("fails 1 with the blocked message", () => {
    const blocked = runReport("1");
    expect(blocked.status).toBe(1);
    expect(blocked.stdout).toMatch(/::error::.*blocked/i);
  });

  it("points at the JSON result in JSON mode and at the log otherwise", () => {
    // The verdict is not in the run step log in JSON mode: stdout was
    // redirected into the file, so the log holds nothing to read.
    expect(runReport("1").stdout).toMatch(/run step log/);
    expect(runReport("1", "/tmp/result.json").stdout).toMatch(/\/tmp\/result\.json/);
    expect(runReport("1", "/tmp/result.json").stdout).not.toMatch(/run step log/);
  });

  it("fails 2 with the could-not-run message, never as a verdict", () => {
    // 2 means intent-guard could not judge the change at all: an unresolvable
    // ref, a missing merge base, a trust base that will not resolve. Reporting
    // it as 1 would tell a caller the change was blocked, which is a different
    // fact.
    const stuck = runReport("2");
    expect(stuck.status).toBe(2);
    expect(stuck.stdout).toMatch(/::error::.*could not/i);
    expect(stuck.stdout).not.toMatch(/blocked/i);
  });

  it("treats any other code as could not run, never as a verdict", () => {
    // 126 and 127 are the shell's, not intent-guard's: the binary was not
    // found or was not executable, which means the install step failed and
    // nothing judged the change. Anything else is equally not a verdict.
    for (const code of ["126", "127", "3", "255", "not-a-number"]) {
      const other = runReport(code);
      expect([code, other.status]).toEqual([code, 2]);
      expect(other.stdout).toMatch(/::error::/);
      expect(other.stdout).toContain(code);
      expect(other.stdout).toMatch(/did not produce a verdict/i);
      expect(other.stdout).not.toMatch(/blocked/i);
    }
  });

  it("says skipped, never ok, when the run recorded a skip reason (2026-11-06 audit B2)", () => {
    const harness = makeHarness();
    harness.context.stepOutputs.run = {
      exit_code: "0",
      result_file: "",
      skip_reason: "no contract to check against",
    };
    const skipped = execScript(reportScript, {
      cwd: cwdForStep("report", harness.context),
      env: { ...ambientFor(harness, PULL_REQUEST_EVENT), ...envForStep("report", harness.context) },
    });
    expect(skipped.status).toBe(0);
    const lastLine = skipped.stdout.trimEnd().split("\n").pop() ?? "";
    expect(lastLine).toMatch(/^intent-guard: skipped, nothing was checked/);
    expect(lastLine).toContain("no contract to check against");
    expect(skipped.stdout).not.toMatch(/gate ok/);
  });

  it("fails on an empty code rather than reading it as a pass", () => {
    // Empty means the run step never got far enough to record anything: an
    // input failed validation, or the step died. That is not a clean run, and
    // it is not a verdict either, so it re-raises 2 like the other could-not-
    // run cases and a required check still fails.
    const missing = runReport("");
    expect(missing.status).toBe(2);
    expect(missing.stdout).toMatch(/::error::.*did not run/i);
    expect(missing.stdout).not.toMatch(/blocked/i);
  });
});

// The 2026-11-06 audit's B2: the report step printed "intent-guard: gate ok."
// on a run that checked nothing, and in json-output mode that was the only
// line in the job log. These run the run step and then the report step with
// the repository's own built CLI as the gate binary, so the skip the report
// step detects is the one the real CLI prints or writes, not a fixture's.
describe("action.yml never reports ok when the gate checked nothing (2026-11-06 audit B2)", () => {
  const CLI = join(ROOT, "packages/cli/dist/intent-guard.js");

  const FROZEN_CONTRACT = [
    "contract_id: ic-20261106-aaaaaa",
    "version: 1.0.0",
    "original_ask: Update the readme usage docs.",
    "in_scope:",
    "  - Update the README usage documentation",
    "out_of_scope:",
    "  - Do not change billing",
    "constraints: []",
    "acceptance_criteria:",
    "  - id: ac-1",
    "    description: README documents one usage example",
    "    testable: true",
    'frozen_at: "2026-11-06T00:00:00.000Z"',
    "frozen_by: user",
    "approval:",
    "  approved_by: tester",
    '  approved_at: "2026-11-06T00:00:00.000Z"',
    "  method: explicit-flag",
    "pivot_log: []",
    "",
  ].join("\n");

  function parseOutputs(text: string): Record<string, string> {
    const outputs: Record<string, string> = {};
    for (const line of text.split("\n")) {
      const at = line.indexOf("=");
      if (at > 0) outputs[line.slice(0, at)] = line.slice(at + 1);
    }
    return outputs;
  }

  /** validate is skipped: these inputs are valid, and the point is run plus report. */
  function runAndReport(
    overrides: Record<string, string>,
    contract: string | null,
  ): { run: GateRun; report: StepResult; outputs: Record<string, string> } {
    const harness = makeHarness({ paths: "README.md", ...overrides });
    // The real CLI in place of the recorder the harness planted.
    writeFileSync(harness.gateBin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI)} "$@"\n`, "utf8");
    chmodSync(harness.gateBin, 0o755);
    if (contract !== null) {
      mkdirSync(join(harness.workspace, ".intent-guard"), { recursive: true });
      writeFileSync(join(harness.workspace, ".intent-guard", "intent-contract.yaml"), contract, "utf8");
    }
    const run = runGate(harness, PUSH_EVENT);
    const outputs = parseOutputs(run.outputs);
    harness.context.stepOutputs.run = outputs;
    const report = execScript(reportScript, {
      cwd: cwdForStep("report", harness.context),
      env: { ...ambientFor(harness, PUSH_EVENT), ...envForStep("report", harness.context) },
    });
    return { run, report, outputs };
  }

  const lastLine = (text: string): string => text.trimEnd().split("\n").pop() ?? "";

  it("says skipped in text mode, with the CLI's own skip line still in the log", () => {
    const { run, report, outputs } = runAndReport({ "require-frozen": "false" }, null);
    expect(run.stdout).toContain("Intent Guard gate: skipped, no contract to check against");
    expect(outputs.exit_code).toBe("0");
    expect(outputs.skip_reason).not.toBe("");
    expect(report.status).toBe(0);
    expect(lastLine(report.stdout)).toMatch(/^intent-guard: skipped, nothing was checked/);
    expect(report.stdout).not.toMatch(/gate ok/);
  });

  it("says skipped in json-output mode, naming the JSON result's own skipReason", () => {
    const { run, report, outputs } = runAndReport(
      { "require-frozen": "false", "json-output": "out/result.json" },
      null,
    );
    const result = JSON.parse(readFileSync(join(run.harness.workspace, "out/result.json"), "utf8"));
    expect(typeof result.skipReason).toBe("string");
    expect(outputs.skip_reason).toBe(result.skipReason);
    expect(report.status).toBe(0);
    expect(lastLine(report.stdout)).toMatch(/^intent-guard: skipped, nothing was checked/);
    expect(lastLine(report.stdout)).toContain(result.skipReason);
    expect(report.stdout).not.toMatch(/gate ok/);
  });

  it("still says gate ok when a frozen contract was checked, in both modes", () => {
    for (const overrides of [{}, { "json-output": "out/result.json" }]) {
      for (const requireFrozen of ["true", "false"]) {
        const { report, outputs } = runAndReport({ ...overrides, "require-frozen": requireFrozen }, FROZEN_CONTRACT);
        expect([overrides, requireFrozen, outputs.exit_code, outputs.skip_reason]).toEqual([overrides, requireFrozen, "0", ""]);
        expect(lastLine(report.stdout)).toBe("intent-guard: gate ok.");
      }
    }
  });

  it("still blocks a missing contract when require-frozen is on, and says nothing of a skip", () => {
    const { report, outputs } = runAndReport({}, null);
    expect(outputs.exit_code).toBe("1");
    expect(outputs.skip_reason).toBe("");
    expect(report.status).toBe(1);
    expect(report.stdout).not.toMatch(/skipped/);
  });
});
