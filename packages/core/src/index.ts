export {
  COACH_PATTERNS,
  detectPatterns,
  type CoachPattern,
  type CoachPatternId,
} from "./coach-patterns.js";
export {
  coachMessage,
  narrowPrompt,
  scorePrompt,
  type PromptScore,
} from "./coach.js";
export {
  DEFAULT_CONSTRAINT_FILES,
  constraintRuleTexts,
  dedupeRules,
  extractConstraintsFromMarkdown,
  type RuleReplacement,
  loadAllConstraints,
  loadConstraintFiles,
  loadCursorRules,
  type LoadedConstraints,
} from "./constraints.js";
export {
  CONFIG_FILE,
  configPath,
  defaultConfigYaml,
  loadConfig,
  parseConfigText,
} from "./config.js";
export {
  ConfigError,
  MAX_DRIFT_SCORE,
  mergeConductorConfig,
  validateConductorConfig,
} from "./config-schema.js";
export {
  DEFAULT_CONDUCTOR_CONFIG,
  driftActionForScore,
  type ConductorConfig,
  type DriftThresholds,
} from "./config-types.js";
export {
  LEGACY_STATE_DIR,
  STATE_DIR,
  StateDirError,
  ensureStateDir,
  inspectStateDir,
  resetStateDirNotices,
  stateDir,
  type StateDirStatus,
} from "./state-dir.js";
export {
  CONDUCTOR_DIR,
  DEFAULT_CONTRACT_FILE,
  contractPath,
  conductorDir,
  freezeContract,
  isContractFrozen,
  notAFileMessage,
  readContract,
  writeContract,
  type FreezeApproval,
} from "./contract-store.js";
export {
  evaluateBudget,
  matchesGlob,
  type BudgetResult,
  type BudgetViolation,
  type BudgetRule,
  type BudgetSeverity,
} from "./budget.js";
export {
  describeBudgetPathIssue,
  describeBudgetPathIssues,
  validateBudgetGlob,
  validateBudgetPaths,
  validateProtectedPathFlag,
  type BudgetPathIssue,
  type BudgetPathRule,
} from "./budget-paths.js";
export {
  DRIFT_LOG_FILE,
  appendDriftEvent,
  driftLogPath,
  type DriftLogEvent,
} from "./drift-log.js";
export {
  ORIGINAL_ASK_MAX,
  draftContract,
  draftContractDetailed,
  generateContractId,
  type DraftContractInput,
  type DraftDetails,
} from "./extract.js";
export { formatDriftMessage, loweredMatchLines } from "./format-drift.js";
export { suggestPathBudgets } from "./path-suggestions.js";
export { gitSpawnEnv } from "./git-env.js";
export {
  initConductor,
  INIT_GITIGNORE_HINT,
  INIT_NEXT_STEPS,
  type InitResult,
} from "./init.js";
export {
  CONDUCTOR_HOOK_MARKER,
  installPreCommitHook,
  renderPreCommitHook,
  resolveGitHooksDir,
  type InstallHookOptions,
  type InstallHookResult,
  type ResolvedHooksDir,
} from "./hook.js";
export { DRIFT_WEIGHTS, DRIFT_THRESHOLDS, driftAction } from "./rubric.js";
export {
  crossSessionDrift,
  scoreDrift,
  targetTokens,
  type CrossSessionDriftScore,
  type DriftCategory,
  type DriftFinding,
  type DriftScore,
  type DriftSignals,
  type ScoreDriftOptions,
} from "./drift.js";
export {
  findingFingerprint,
  FINGERPRINT_RECIPE,
  type FindingFingerprintInput,
} from "./fingerprint.js";
export {
  tokenize,
  tokensMatch,
  intersectingTokens,
  discriminatingTokens,
  matchStrength,
  CATEGORY_TOKENS,
  type MatchStrength,
  type MatchThresholds,
} from "./tokenize.js";
export {
  checkGate,
  NO_CONTRACT_SKIP_REASON,
  type GateResult,
  type GateStatus,
  type CheckGateOptions,
  type TrustBaseSummary,
} from "./gate.js";
export {
  CONFIG_PROPOSAL_LINE,
  CONTRACT_PROPOSAL_LINE,
  CONTROL_INPUT_REASON_PREFIX,
  SELF_APPROVAL_REASON_PREFIX,
  assertTrustBaseResolvable,
  controlShapeReason,
  isRegularFileMode,
  loadTrustedControls,
  readArchivedContractAtRef,
  readControlFileAtHead,
  readControlFileAtRef,
  readFileAtRef,
  selfApprovalReason,
  type ControlFile,
  type ControlShapeChange,
  type TrustedControls,
} from "./trust-base.js";
export {
  CommittedRepositoryError,
  refuseCommittedRepository,
} from "./committed-repository.js";
export {
  GIT_PINS,
  TrustBaseError,
  diffBaseNote,
  resolveDiffBase,
  resolveRunBases,
  resolveTrustBase,
  stagedBase,
  type NamedCommit,
  type ResolvedBase,
} from "./base-ref.js";
export {
  runDoctor,
  type DoctorFinding,
  type DoctorFindingStatus,
  type DoctorResult,
  type DoctorStatus,
  type DoctorSummary,
} from "./doctor.js";
export {
  archiveContract,
  archivedContractPath,
  contractsDir,
  listContracts,
  readArchivedContract,
  type ArchivedContractSummary,
} from "./history.js";
export {
  INDEX_FILE,
  renderIndex,
  renderResume,
  writeIndex,
} from "./memory-index.js";
export {
  addPivot,
  type AddPivotInput,
} from "./pivot.js";
export {
  addCorrection,
  acknowledgedCorrections,
  briefAcknowledgedCorrections,
  briefCorrections,
  CORRECTION_RULE_DEDUPE_THRESHOLD,
  DEFAULT_BRIEF_CORRECTION_MAX,
  DEFAULT_BRIEF_CORRECTION_MAX_AGE_DAYS,
  type AddCorrectionInput,
  type BriefCorrectionOptions,
} from "./correction.js";
export {
  buildBrief,
  renderBriefMarkdown,
  type SessionBrief,
} from "./brief.js";
export {
  buildConductorReport,
  renderConductorReportMarkdown,
  type AcceptanceCoverage,
  type BuildReportOptions,
  type ConductorReport,
  type CoverageStatus,
  type ReportContractSummary,
} from "./report.js";
export {
  scanVaultGuardStaged,
  summarizeVaultGuardRun,
  type VaultGuardScanSummary,
} from "./vault-guard-scan.js";
export {
  auditRules,
  renderRulesAuditMarkdown,
  type RulesAuditDuplicate,
  type RulesAuditFile,
  type RulesAuditFinding,
  type RulesAuditFindingStatus,
  type RulesAuditResult,
  type RulesAuditStatus,
} from "./rules-audit.js";
export {
  importSpecContract,
  type ImportedSpecContract,
  type ImportSpecOptions,
  type SpecBridgeFile,
  type SpecBridgeFormat,
} from "./spec-bridge.js";
