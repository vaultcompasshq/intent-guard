import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parse } from "yaml";
import type { IntentContract } from "@vaultcompass/intent-guard-schema";
import {
  AGENT_INSTRUCTION_GLOBS,
  EXTRA_AGENT_INSTRUCTION_GLOBS,
  protectAgentFiles,
} from "../src/agent-files.js";
import { evaluateBudget, matchesGlob } from "../src/budget.js";
import { validateProtectedPathFlag } from "../src/budget-paths.js";
import { DEFAULT_CONSTRAINT_FILES, loadAllConstraints, loadCursorRules } from "../src/constraints.js";
import { DIRECTORY_SOURCES, FILE_SOURCES } from "../src/rules-audit.js";

const REPO = join(import.meta.dirname, "..", "..", "..");

/** The globs of the list that match a path, by the matcher the gate uses. */
function matching(path: string): string[] {
  return AGENT_INSTRUCTION_GLOBS.filter((glob) => matchesGlob(path, glob));
}

/** Whether the gate blocks a change to exactly this path under the list. */
function gateAction(path: string): string {
  const contract = {
    contract_id: "ic-20261225-agf001",
    budget: { protected_paths: protectAgentFiles([]) },
  } as IntentContract;
  return evaluateBudget(contract, [path]).action;
}

describe("the agent instruction file list", () => {
  it("is exactly the nine decided globs, in order", () => {
    expect(AGENT_INSTRUCTION_GLOBS).toEqual([
      "**/AGENTS.md",
      "**/CLAUDE.md",
      "**/GEMINI.md",
      ".cursor/rules/**",
      ".continue/rules/**",
      ".kiro/steering/**",
      ".github/copilot-instructions.md",
      ".github/instructions/**",
      ".cursorrules",
    ]);
  });

  it("holds only globs --protected-path would accept", () => {
    expect(AGENT_INSTRUCTION_GLOBS.map(validateProtectedPathFlag)).toEqual(
      AGENT_INSTRUCTION_GLOBS.map(() => null),
    );
  });

  // A file or directory added to a loader fails here until somebody decides
  // whether it belongs on the list too.
  it("covers the files the constraint loader and the rules audit read, plus the named extras", () => {
    const directories = DIRECTORY_SOURCES.map((source) => `${source.dir}/**`);
    const audited = [...FILE_SOURCES.map((source) => `**/${source.path}`), ...directories];
    const loaded = [...DEFAULT_CONSTRAINT_FILES.map((name) => `**/${name}`), ...directories];
    const listed = [...AGENT_INSTRUCTION_GLOBS].sort();
    expect([...audited, ...EXTRA_AGENT_INSTRUCTION_GLOBS].sort()).toEqual(listed);
    expect([...loaded, ...EXTRA_AGENT_INSTRUCTION_GLOBS].sort()).toEqual(listed);
  });

  // Written out, so that one more extra is a change somebody makes here too.
  it("names exactly three extras, files of other tools that no loader reads", () => {
    expect(EXTRA_AGENT_INSTRUCTION_GLOBS).toEqual([
      ".github/copilot-instructions.md",
      ".github/instructions/**",
      ".cursorrules",
    ]);
  });

  // loadCursorRules names its directory in code, not in a list, so read it
  // back from what it loads.
  it("covers the directory the cursor rules loader reads", () => {
    const dir = mkdtempSync(join(tmpdir(), "ig-agent-files-"));
    mkdirSync(join(dir, ".cursor", "rules"), { recursive: true });
    writeFileSync(join(dir, ".cursor", "rules", "style.mdc"), "- Never commit secrets\n", "utf8");
    const { loadedFiles } = loadCursorRules(dir);
    expect(loadedFiles).toHaveLength(1);
    expect(matching(loadedFiles[0])).toEqual([".cursor/rules/**"]);
  });

  // A loader can name a file in its own code, where the lists above do not
  // show it. This sees such a read only for the decoys written here.
  it("loads none of the decoy agent files a loader might start reading", () => {
    const dir = mkdtempSync(join(tmpdir(), "ig-agent-files-"));
    const write = (path: string, body: string): void => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), body, "utf8");
    };
    const canonical = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", ".cursor/rules/style.mdc"];
    canonical.forEach((path, i) => write(path, `- Never edit the canonical${i} ledger\n`));
    write(".continue/rules/style.md", "- Never edit the continue ledger\n");
    write(".kiro/steering/product.md", "- Never edit the kiro ledger\n");
    const decoys = [
      ".windsurfrules",
      ".windsurf/rules/a.md",
      ".clinerules",
      "AGENTS.override.md",
      "CLAUDE.local.md",
    ];
    decoys.forEach((path, i) => write(path, `- Never edit the decoy${i} ledger\n`));

    const { loadedFiles, constraints } = loadAllConstraints(dir);
    expect(loadedFiles).toEqual(expect.arrayContaining(canonical));
    expect(loadedFiles.filter((path) => matching(path).length === 0)).toEqual([]);
    expect(constraints.map((c) => c.rule).filter((rule) => rule.includes("decoy"))).toEqual([]);
  });

  // A loader for a new kind of file needs a source name in the schema, so
  // this fails even when the new loader is not one of the lists above.
  it("covers every constraint source in the schema that is a file in the repository", () => {
    const schema = JSON.parse(
      readFileSync(join(REPO, "packages/schema/src/intent-contract.schema.json"), "utf8"),
    );
    const notFiles = ["user-stated", "user-correction", "superpowers-spec", "project-spec"];
    const sources: string[] = schema.properties.constraints.items.properties.source.enum;
    expect(sources.filter((source) => !notFiles.includes(source)).sort()).toEqual(
      [...FILE_SOURCES, ...DIRECTORY_SOURCES].map((entry) => entry.source).sort(),
    );
  });

  it("is the list docs/cli-reference.md states", () => {
    const doc = readFileSync(join(REPO, "docs/cli-reference.md"), "utf8");
    const start = doc.indexOf("### Agent instruction files");
    expect(start).toBeGreaterThan(-1);
    const section = doc.slice(start, doc.indexOf("\n#", start + 1));
    const listed = [...section.matchAll(/^- `([^`]+)`$/gm)].map((match) => match[1]);
    expect(listed).toEqual([...AGENT_INSTRUCTION_GLOBS]);
  });
});

describe("the agent instruction file list against the gate's matcher", () => {
  it.each([
    ["AGENTS.md", "**/AGENTS.md"],
    ["packages/api/AGENTS.md", "**/AGENTS.md"],
    ["CLAUDE.md", "**/CLAUDE.md"],
    ["packages/api/src/CLAUDE.md", "**/CLAUDE.md"],
    ["GEMINI.md", "**/GEMINI.md"],
    ["docs/GEMINI.md", "**/GEMINI.md"],
    [".cursor/rules/style.mdc", ".cursor/rules/**"],
    [".cursor/rules/team/style.mdc", ".cursor/rules/**"],
    [".cursor/rules", ".cursor/rules/**"],
    [".continue/rules/style.md", ".continue/rules/**"],
    [".kiro/steering/product.md", ".kiro/steering/**"],
    [".github/copilot-instructions.md", ".github/copilot-instructions.md"],
    [".github/instructions/a.instructions.md", ".github/instructions/**"],
    [".github/instructions/team/a.instructions.md", ".github/instructions/**"],
    [".cursorrules", ".cursorrules"],
  ])("blocks %s, by %s alone", (path, glob) => {
    expect(matching(path)).toEqual([glob]);
    expect(gateAction(path)).toBe("hard_block");
  });

  it.each([
    "AGENTS.md.bak",
    "MYAGENTS.md",
    "docs/MYAGENTS.md",
    "AGENTS.md/notes.txt",
    ".cursor/rules.md",
    ".cursor/rulesX/a",
    ".continue/config.yaml",
    ".kiro/specs/export/requirements.md",
    "docs/superpowers/plans/2026-09-02-csv-export.md",
    ".github/copilot-instructions.md.bak",
    "docs/.github/copilot-instructions.md",
    "sub/.cursorrules",
    ".cursorrules.bak",
    ".github/instructionsX/a",
    ".github/workflows/ci.yml",
    ".GitHub/copilot-instructions.md",
  ])("does not match the near miss %s", (path) => {
    expect(matching(path)).toEqual([]);
    expect(gateAction(path)).toBe("ok");
  });

  // Documented in docs/cli-reference.md: canonical spellings only.
  it.each(["agents.md", "Agents.md", "Claude.md", "Gemini.md", "docs/Gemini.md", ".Cursor/rules/a.mdc"])(
    "does not match %s, a file spelled with other letter case",
    (path) => {
      expect(matching(path)).toEqual([]);
      expect(gateAction(path)).toBe("ok");
    },
  );
});

describe("protectAgentFiles", () => {
  it("puts the caller's paths first, in order, then the list", () => {
    expect(protectAgentFiles(["src/legacy/**", "config/**"])).toEqual([
      "src/legacy/**",
      "config/**",
      ...AGENT_INSTRUCTION_GLOBS,
    ]);
  });

  it("lists a path once when the caller already named it", () => {
    expect(protectAgentFiles(["**/GEMINI.md", "src/**", "**/GEMINI.md"])).toEqual([
      "**/GEMINI.md",
      "src/**",
      "**/AGENTS.md",
      "**/CLAUDE.md",
      ".cursor/rules/**",
      ".continue/rules/**",
      ".kiro/steering/**",
      ".github/copilot-instructions.md",
      ".github/instructions/**",
      ".cursorrules",
    ]);
  });
});

// The two recorded commits: their verdicts are in the dogfood baseline, and
// this names which glob is responsible for each.
describe("real commits that edit an agent instruction file", () => {
  it.each([
    ["airflow-ui-layer", { "airflow-core/src/airflow/ui/AGENTS.md": ["**/AGENTS.md"] }],
    ["uv-agent-note", { "CLAUDE.md": ["**/CLAUDE.md"] }],
  ])("%s is blocked by the expected glob and no other path", (id, expected) => {
    const dir = join(REPO, "scripts/dogfood-local/corpus", id);
    const contract = parse(readFileSync(join(dir, "contract.yaml"), "utf8")) as IntentContract;
    expect(contract.budget?.protected_paths).toEqual([...AGENT_INSTRUCTION_GLOBS]);
    const { sets } = JSON.parse(readFileSync(join(dir, "case.json"), "utf8"));
    const paths: string[] = sets.find((set: { name: string }) => set.name === "commit").paths;
    const matched = Object.fromEntries(
      paths.map((path) => [path, matching(path)]).filter(([, globs]) => globs.length > 0),
    );
    expect(matched).toEqual(expected);
    expect(evaluateBudget(contract, paths).violations.map((v) => [v.rule, v.matched])).toEqual([
      ["protected_paths", Object.keys(expected)],
    ]);
  });
});
