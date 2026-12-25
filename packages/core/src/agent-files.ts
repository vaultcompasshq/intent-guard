/**
 * Well-known instruction files of other tools that this tool does not itself
 * read. The rest of the list below is what the loaders read; anything listed
 * beyond that is named here, and tests/agent-files.test.ts holds it.
 */
export const EXTRA_AGENT_INSTRUCTION_GLOBS: readonly string[] = [
  ".github/copilot-instructions.md",
  ".github/instructions/**",
  ".cursorrules",
];

/**
 * Agent instruction files, as `protected_paths` globs to SUGGEST. extract
 * writes them into a draft only under --protect-agent-files, and import-spec
 * never does.
 *
 * This is the only copy of the list. It is stated for users in the "Agent
 * instruction files" section of docs/cli-reference.md, and
 * tests/agent-files.test.ts fails when that section, the file lists in
 * constraints.ts and rules-audit.ts or the schema's constraint sources
 * disagree with it. A file a loader names in its own code is caught only if it
 * is one of the decoys that test writes, so whoever adds one has to decide
 * about it here.
 *
 * Canonical spellings only: budget globs are case-sensitive, so a file named
 * Gemini.md matches nothing.
 */
export const AGENT_INSTRUCTION_GLOBS: readonly string[] = [
  "**/AGENTS.md",
  "**/CLAUDE.md",
  "**/GEMINI.md",
  ".cursor/rules/**",
  ".continue/rules/**",
  ".kiro/steering/**",
  ...EXTRA_AGENT_INSTRUCTION_GLOBS,
];

/**
 * `protectedPaths` in the order given, then the whole list, each glob once.
 * The whole list, whether or not the files exist: protecting only the ones
 * present would miss a change that adds the first one.
 */
export function protectAgentFiles(protectedPaths: readonly string[]): string[] {
  return [...new Set([...protectedPaths, ...AGENT_INSTRUCTION_GLOBS])];
}
