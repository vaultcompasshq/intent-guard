import { targetTokens, type DriftScore } from "./drift.js";
import { tokensMatch } from "./tokenize.js";

const MAX_LISTED_PATHS = 3;

/**
 * One line for each finding a loose match lowered to partial
 * (`lowered_loose_word`), for a run that passes: such a rule used to block,
 * so the text output names it, the changed paths it matched and the way to
 * block on them. Empty when no finding was lowered.
 */
export function loweredMatchLines(score: DriftScore, changedPaths: string[]): string[] {
  const lines: string[] = [];
  for (const finding of score.finding_details) {
    const word = finding.lowered_loose_word;
    if (word === undefined) continue;
    const paths = changedPaths.filter((path) =>
      [...targetTokens({ changedPaths: [path] }).all].some((token) => tokensMatch(word, token)),
    );
    const more = paths.length - MAX_LISTED_PATHS;
    const listed = paths.slice(0, MAX_LISTED_PATHS).join(", ") + (more > 0 ? ` and ${more} more` : "");
    const where =
      paths.length === 0
        ? "Matched in --signals, not in a changed path."
        : `Changed path${paths.length > 1 ? "s" : ""}: ${listed}.`;
    const hint =
      paths.length === 0
        ? ""
        : " To block changes there, add the path to budget.protected_paths in the contract.";
    const line = `lowered: ${finding.message}. ${where} One word of the rule matched only loosely, as part of a longer word, which does not block.${hint}`;
    // A rule or a file name can hold a line break; the output stays one line.
    lines.push(line.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " "));
  }
  return lines;
}

export function formatDriftMessage(score: DriftScore): string {
  if (score.action === "proceed") return "";

  const header =
    score.action === "hard_block"
      ? "**Drift guard -- hard block**"
      : score.action === "soft_block"
        ? "**Drift guard -- confirm to continue**"
        : score.action === "warn"
          ? "**Drift guard -- warning**"
          : "**Drift guard -- trending**";

  const lines = [
    header,
    `Score: ${score.overall}/100 (${score.action})`,
    "",
    "Categories:",
    `- scope creep: ${score.categories.scope_creep}`,
    `- constraint violation: ${score.categories.constraint_violation}`,
    `- AC divergence: ${score.categories.ac_divergence}`,
    `- undocumented pivot: ${score.categories.undocumented_pivot}`,
  ];

  if (score.findings.length > 0) {
    lines.push("", "Findings:", ...score.findings.map((f) => `- ${f}`));
  }

  if (score.action === "soft_block" || score.action === "hard_block") {
    lines.push(
      "",
      "Resolve drift or log an acknowledged pivot in the intent contract before continuing.",
    );
  }

  return lines.join("\n");
}
