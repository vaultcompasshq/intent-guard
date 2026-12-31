#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import {
  CommittedRepositoryError,
  GIT_PINS,
  buildBrief,
  freezeContract,
  gitSpawnEnv,
  isContractFrozen,
  readContract,
  refuseCommittedRepository,
  writeContract,
  writeIndex,
} from "@vaultcompass/intent-guard-core";
import { isHelpFlag, isVersionFlag, missingValue, printUsage, printVersion } from "./usage.js";

const USAGE = `Usage: intent-guard freeze [flags]

Approve and freeze the active draft contract. A non-interactive run must pass
--approved-by. The name is recorded as given; intent-guard does not verify
who typed it, so an agent that can run this command can also approve its own
contract. Keep approval a human step, and judge pull requests with check
--trust-base so a head-only contract is not the judge.

Flags:
  --project <root>        Project root (default: .)
  --approved-by <name>    Approver, required outside an interactive terminal
  --yes                   Approve as the git user without prompting
  --json                  Machine-readable output
  --help, -h              Show this help
  --version, -v           Print the version`;

// A usage error is not a help request: it goes to stderr and exits non-zero.
function badUsage(reason?: string): never {
  if (reason) console.error(`error: ${reason}`);
  console.error(USAGE);
  process.exit(1);
}

// The flags that take a value. Reaching the arm below with one of these means
// the value was missing or empty, which is a different mistake from a flag
// that does not exist and gets a different sentence.
const VALUE_FLAGS = new Set(["--project", "--approved-by"]);

function parseArgs(argv: string[]) {
  let projectRoot = ".";
  let approvedBy = "";
  let yes = false;
  let json = false;
  let help = false;
  let version = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--project" && argv[i + 1]) projectRoot = argv[++i];
    else if (arg === "--approved-by" && argv[i + 1]) approvedBy = argv[++i];
    else if (arg === "--yes") yes = true;
    else if (arg === "--json") json = true;
    else if (isHelpFlag(arg)) help = true;
    else if (isVersionFlag(arg)) version = true;
    // A known flag that arrived without its value, before the arm below.
    else if (VALUE_FLAGS.has(arg)) badUsage(missingValue(arg));
    // Anything unrecognised is refused rather than dropped. A mistyped
    // --approved-by dropped the approver, and the run below then refuses
    // anyway -- but with "approval requires --approved-by" rather than naming
    // the flag the caller actually typed, which sends them looking in the
    // wrong place.
    else badUsage(`unknown option '${arg}'`);
  }
  return { projectRoot, approvedBy, yes, json, help, version };
}

function gitUser(projectRoot: string): string {
  refuseCommittedRepository(projectRoot);
  try {
    return execFileSync("git", [...GIT_PINS, "config", "user.name"], {
      cwd: projectRoot,
      env: gitSpawnEnv(),
      encoding: "utf8",
    }).trim();
  } catch {
    return "";
  }
}

function printSummary(projectRoot: string): void {
  const c = readContract(projectRoot)!;
  const b = buildBrief(c);
  process.stderr.write(`\nIntent: ${b.intent}\n`);
  process.stderr.write(`In scope: ${b.in_scope.join("; ") || "(none)"}\n`);
  process.stderr.write(`Out of scope: ${b.out_of_scope.join("; ") || "(none)"}\n`);
  process.stderr.write(`Constraints (crit/high): ${b.constraints.join("; ") || "(none)"}\n\n`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) printUsage(USAGE);
  if (args.version) printVersion();

  const contract = readContract(args.projectRoot);
  if (!contract) {
    console.error("No draft .intent-guard/intent-contract.yaml found. Run intent-guard-extract first.");
    process.exit(1);
  }
  if (isContractFrozen(contract)) {
    const out = {
      already_frozen: true,
      approved_by: contract.approval?.approved_by,
      approved_at: contract.approval?.approved_at,
    };
    console.log(args.json ? JSON.stringify(out) : `Already approved by ${out.approved_by}.`);
    process.exit(0);
  }

  let approvedBy = args.approvedBy;
  let method: "interactive" | "explicit-flag" | "forced" =
    args.approvedBy ? "explicit-flag" : "interactive";

  if (!approvedBy) {
    // No explicit approver. Only an interactive TTY may approve; otherwise
    // refuse -- an automated run cannot self-approve the contract.
    if (args.yes) {
      approvedBy = gitUser(args.projectRoot) || process.env.USER || "unknown";
      method = "forced";
    } else if (process.stdin.isTTY && process.stdout.isTTY) {
      printSummary(args.projectRoot);
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      const answer = (await rl.question("Approve and freeze this contract? [y/N] ")).trim().toLowerCase();
      rl.close();
      if (answer !== "y" && answer !== "yes") {
        console.error("Aborted -- contract not frozen.");
        process.exit(1);
      }
      approvedBy = gitUser(args.projectRoot) || process.env.USER || "user";
      method = "interactive";
    } else {
      console.error(
        "Refusing to freeze: approval requires --approved-by <name> in a non-interactive run (an agent must not self-approve).",
      );
      process.exit(1);
    }
  }

  const frozen = freezeContract(contract, { approvedBy, method });
  const writtenPath = writeContract(args.projectRoot, frozen);
  const indexPath = writeIndex(args.projectRoot);
  const out = {
    frozen: true,
    written_path: writtenPath,
    index_path: indexPath,
    approved_by: approvedBy,
    method,
  };
  console.log(args.json ? JSON.stringify(out) : `✓ Frozen. Approved by ${approvedBy} (${method}).`);
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exit(err instanceof CommittedRepositoryError ? 2 : 1);
});
