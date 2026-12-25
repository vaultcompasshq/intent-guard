#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { stringify } from "yaml";
import {
  coachMessage,
  draftContractDetailed,
  loadAllConstraints,
  protectAgentFiles,
  suggestPathBudgets,
  loadConfig,
  scorePrompt,
  validateProtectedPathFlag,
  writeContract,
} from "@vaultcompass/intent-guard-core";
import { validateIntentContract } from "@vaultcompass/intent-guard-schema";
import {
  agentFileSuggestionLine,
  isHelpFlag,
  isVersionFlag,
  missingValue,
  pathSuggestionLine,
  unprotectedAgentGlobs,
  printUsage,
  printVersion,
} from "./usage.js";

const USAGE = `Usage: intent-guard extract --text <user ask> [flags]

Draft an unfrozen Intent Contract from an ask. Approval is a separate step:
review the draft, then run intent-guard freeze.

Flags:
  --text <user ask>          The ask to draft a contract from (required)
  --project <root>           Project root (default: .)
  --protected-path <glob>    Add a glob to budget.protected_paths (repeatable)
  --protect-agent-files      Add the agent instruction files (AGENTS.md,
                             CLAUDE.md, GEMINI.md, editor rule directories,
                             Copilot instructions, .cursorrules) to
                             budget.protected_paths
  --dry-run                  Print the draft without writing it
  --verbose                  Say on stderr which near-duplicate rule each
                             kept rule replaced
  --help, -h                Show this help
  --version, -v              Print the version

With neither flag, the draft carries no budget block: budget is otherwise
authored by hand or by intent-guard import-spec (a fenced yaml
budget block in a superpowers spec).`;

// A usage error is not a help request: it goes to stderr and exits non-zero.
function badUsage(reason?: string): never {
  if (reason) console.error(`error: ${reason}`);
  console.error(USAGE);
  process.exit(1);
}

// The flags that take a value. Reaching the arm below with one of these means
// the value was missing or empty, which is a different mistake from a flag
// that does not exist and gets a different sentence.
const VALUE_FLAGS = new Set(["--project", "--text", "--protected-path"]);

// A repeatable --protected-path is appended to budget.protected_paths, and a
// value that would not protect anything at gate time -- or that looks like a
// mistaken flag or shell expansion typed on this command line -- is refused
// here rather than frozen into a contract. This flag uses the stricter,
// flag-only rules (validateProtectedPathFlag): a value already written into
// a contract by import-spec or by hand is allowed a leading '-', a brace
// group, or a character class, since those are literal characters real git
// paths can contain, but a value typed straight into this flag is not, the
// same way `--protected-path --dry-run` would otherwise swallow the next
// flag. See budget-paths.ts for the full rule set and why each rule exists.
function isValidProtectedPath(value: string): boolean {
  return validateProtectedPathFlag(value) === null;
}

function parseArgs(argv: string[]) {
  let projectRoot = ".";
  let userText = "";
  const protectedPaths: string[] = [];
  let agentFiles = false;
  let dryRun = false;
  let verbose = false;
  let help = false;
  let version = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--project" && argv[i + 1]) {
      projectRoot = argv[++i];
    } else if (arg === "--text" && argv[i + 1]) {
      userText = argv[++i];
    } else if (arg === "--protected-path" && argv[i + 1]) {
      const value = argv[++i];
      if (!isValidProtectedPath(value)) {
        badUsage(
          `--protected-path '${value}' must be a non-empty relative glob (no leading '-' or '/', no backslash, no surrounding whitespace, no '..' segment, no '.' segment except a leading './'). Braces and character classes ('{', '}', '[', ']') are not supported by the matcher and are rejected; '*', '**', and '?' are.`,
        );
      }
      protectedPaths.push(value);
    } else if (arg === "--protect-agent-files") {
      agentFiles = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--verbose") {
      verbose = true;
    } else if (arg === "--freeze") {
      console.error(
        "intent-guard-extract --freeze was removed. Extract only writes unfrozen drafts.\n" +
          "Review the draft, then approve with: intent-guard freeze --project <root> [--approved-by <name>]",
      );
      process.exit(2);
    } else if (isHelpFlag(arg)) {
      help = true;
    } else if (isVersionFlag(arg)) {
      version = true;
    } else if (VALUE_FLAGS.has(arg)) {
      // A known flag that arrived without its value, before the arm below.
      badUsage(missingValue(arg));
    } else {
      // Anything unrecognised is refused rather than dropped. The arm above
      // already refuses the one flag that was REMOVED; a flag that never
      // existed deserves the same answer rather than silence. A mistyped
      // --dry-run wrote a draft to disk the user meant only to look at.
      badUsage(`unknown option '${arg}'`);
    }
  }

  return { projectRoot, userText, protectedPaths, agentFiles, dryRun, verbose, help, version };
}

const args = parseArgs(process.argv.slice(2));
if (args.help) printUsage(USAGE);
if (args.version) printVersion();

if (!args.userText) {
  console.error(
    "Usage: intent-guard-extract --text <user ask> [--project <root>] [--protected-path <glob>]... [--protect-agent-files] [--dry-run]",
  );
  process.exit(1);
}

const loaded = loadAllConstraints(args.projectRoot);
const config = loadConfig(args.projectRoot);
const detailed = draftContractDetailed({
  userText: args.userText,
  constraints: loaded.constraints,
});
const draft = detailed.contract;
// Near-duplicate merges, constraints first, then out_of_scope items.
const replaced = [...(loaded.replaced ?? []), ...detailed.replaced];
if (args.verbose) {
  for (const entry of replaced) {
    console.error(`replaced: "${entry.replaced}" (kept "${entry.kept}")`);
  }
}
// Printed, never written: the draft keeps no budget unless --protected-path
// or --protect-agent-files asked for one.
const suggestedAllowedPaths = suggestPathBudgets(args.userText, args.projectRoot);
if (suggestedAllowedPaths.length > 0) console.error(pathSuggestionLine(suggestedAllowedPaths));
const protectedPaths = args.agentFiles ? protectAgentFiles(args.protectedPaths) : args.protectedPaths;
// Empty once the draft protects the whole list, by the flag or by hand.
const suggestedProtectedPaths = unprotectedAgentGlobs(protectedPaths);
if (suggestedProtectedPaths.length > 0) {
  console.error(
    agentFileSuggestionLine(suggestedProtectedPaths, "pass --protect-agent-files to write them"),
  );
}
const scored = scorePrompt(args.userText, {
  constraints: loaded.constraints.map((c) => c.rule),
  hasAcceptanceCriteria: /\b(verify|test|should|must|done)\b/i.test(args.userText),
});
const coaching = coachMessage(scored, args.userText);
// extract only ever writes an UNFROZEN draft. Approval is a separate,
// deliberate step: intent-guard-freeze.
const contract = draft;
// With neither flag, the draft carries no budget block at all, so existing
// callers get the same contract as before the flags existed.
if (protectedPaths.length > 0) {
  contract.budget = { protected_paths: protectedPaths };
}
const validation = validateIntentContract(contract);
const needsCoaching =
  scored.score < config.coach.show_when_score_below || scored.issues.length > 0;

let writtenPath: string | null = null;
if (!args.dryRun && validation.valid) {
  writtenPath = writeContract(args.projectRoot, contract);
}

console.log(
  JSON.stringify({
    valid: validation.valid,
    errors: validation.errors,
    written_path: writtenPath,
    frozen: false,
    next_step: "Review the draft, then approve with: intent-guard freeze --project <root> [--approved-by <name>]",
    loaded_constraint_files: loaded.loadedFiles,
    replaced,
    suggested_allowed_paths: suggestedAllowedPaths,
    suggested_protected_paths: suggestedProtectedPaths,
    prompt_score: scored.score,
    needs_coaching: needsCoaching,
    coaching,
    contract_yaml: stringify(contract),
  }),
);
