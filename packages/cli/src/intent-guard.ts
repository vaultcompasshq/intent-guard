#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const COMMANDS = {
  init: "init-cli.js",
  coach: "coach-cli.js",
  extract: "extract-cli.js",
  "import-spec": "import-spec-cli.js",
  freeze: "freeze-cli.js",
  check: "check-cli.js",
  drift: "drift-cli.js",
  correct: "correct-cli.js",
  brief: "brief-cli.js",
  doctor: "doctor-cli.js",
  hook: "hook-cli.js",
  report: "report-cli.js",
  rules: "rules-cli.js",
  resume: "resume-cli.js",
  index: "index-cli.js",
  pivot: "pivot-cli.js",
} as const;

type Command = keyof typeof COMMANDS;

const HELP = `Usage: intent-guard <command> [flags]

Commands:
  init      Create a .intent-guard project skeleton
  coach     Score a prompt for scope and clarity risks
  extract   Draft an unfrozen Intent Contract from an ask
  import-spec Import Spec Kit, Kiro, or superpowers artifacts as a draft
  freeze    Approve and freeze the active draft contract
  check     Run the enforcement gate against changed paths
  drift     Score drift for a specific contract file
  correct   Record a durable correction lesson
  brief     Emit a compact Session Brief
  doctor    Diagnose local Intent Guard setup
  hook      Install the Git pre-commit gate hook
  report    Emit a PR/CI handoff report
  rules     Inspect project rule files
  resume    Emit a Session Brief plus recent history
  index     Render or regenerate .intent-guard/index.md
  pivot     Record an intentional scope change

Global flags:
  --help, -h       Show this help
  --version, -v    Print the CLI version

Every command takes --help too, and printing help never runs the command:
  intent-guard check --help

Examples:
  intent-guard init --project .
  intent-guard extract --project . --text "Add CSV export. No new API endpoints."
  intent-guard import-spec --project . --from kiro --spec-dir .kiro/specs/export
  intent-guard import-spec --project . --from superpowers
  intent-guard freeze --project . --approved-by alice
  intent-guard doctor --project .
  intent-guard hook install --project . --with-vault-guard
  intent-guard report --project . --staged
  intent-guard rules audit --project .
  intent-guard check --project . --staged
  intent-guard check --project . --base refs/remotes/origin/main
  intent-guard drift --ci --contract .intent-guard/intent-contract.yaml --paths src/app/api/export/route.ts

For command flags, see docs/cli-reference.md. Per-command bins such as
intent-guard-check and intent-guard-resume belong to
@vaultcompass/intent-guard-skill, which this package depends on. A project
install usually links them into node_modules/.bin as well; a global install
(npm install -g) links only intent-guard, so install
@vaultcompass/intent-guard-skill globally too if a hook needs them on PATH.

This tool was published as conductor through 1.1.0. Its project directory kept
that name until 1.3.0, which renamed it to .intent-guard. An existing
.conductor directory is read as-is and renamed on the first write.`;

function packageVersion(): string {
  const pkgUrl = new URL("../package.json", import.meta.url);
  const pkg = JSON.parse(readFileSync(pkgUrl, "utf8")) as { version?: string };
  return pkg.version ?? "0.0.0";
}

function skillCliPath(command: Command): string {
  const require = createRequire(import.meta.url);
  const pkgJson = require.resolve("@vaultcompass/intent-guard-skill/package.json");
  return join(dirname(pkgJson), "dist", COMMANDS[command]);
}

function printHelp(): void {
  console.log(HELP);
}

function isCommand(value: string): value is Command {
  return Object.prototype.hasOwnProperty.call(COMMANDS, value);
}

function relay(result: ReturnType<typeof spawnSync>): never {
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }

  if (result.signal) {
    console.error(`intent-guard: subcommand terminated by ${result.signal}`);
    process.exit(1);
  }

  process.exit(result.status ?? 1);
}

function runPassthrough(command: Command, args: string[]): never {
  const result = spawnSync(process.execPath, [skillCliPath(command), ...args], {
    stdio: "inherit",
  });
  relay(result);
}

function runDrift(commandArgs: string[]): never {
  const ci = commandArgs.includes("--ci");
  if (!ci) runPassthrough("drift", commandArgs);

  const args = commandArgs.filter((arg) => arg !== "--ci");
  const result = spawnSync(process.execPath, [skillCliPath("drift"), ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);

  if (result.error || result.signal || result.status !== 0) relay(result);

  try {
    const parsed = JSON.parse(result.stdout) as { block?: boolean };
    process.exit(parsed.block ? 1 : 0);
  } catch {
    console.error("intent-guard drift --ci: failed to parse drift JSON output");
    process.exit(1);
  }
}

function main(argv: string[]): never {
  const normalized = argv[0] === "--" ? argv.slice(1) : argv;
  const [first, ...rest] = normalized;

  if (!first || first === "--help" || first === "-h" || first === "help") {
    printHelp();
    process.exit(0);
  }

  if (first === "--version" || first === "-v" || first === "version") {
    console.log(packageVersion());
    process.exit(0);
  }

  if (!isCommand(first)) {
    console.error(`Unknown intent-guard command: ${first}`);
    console.error("Run `intent-guard --help` for available commands.");
    process.exit(1);
  }

  if (first === "drift") runDrift(rest);
  runPassthrough(first, rest);
}

main(process.argv.slice(2));
