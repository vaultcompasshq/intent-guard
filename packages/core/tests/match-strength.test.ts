import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import type { IntentContract } from "@vaultcompass/intent-guard-schema";
import { scoreDrift, targetTokens } from "../src/drift.js";
import { findingFingerprint } from "../src/fingerprint.js";
import {
  matchStrength,
  slashJoinedPathHits,
} from "../src/tokenize.js";

const THRESHOLDS = { strong_coverage: 0.5, partial_coverage: 0.3 };

function contract(overrides: Partial<IntentContract> = {}): IntentContract {
  return {
    contract_id: "ic-20260921-match01",
    version: "1.0.0",
    original_ask: "Add a settings toggle.",
    in_scope: ["Settings toggle on the settings page"],
    out_of_scope: ["billing"],
    constraints: [],
    acceptance_criteria: [
      { id: "ac-1", description: "Toggle persists", testable: true },
    ],
    frozen_at: "2026-09-21T00:00:00Z",
    pivot_log: [],
    ...overrides,
  };
}

describe("matchStrength", () => {
  it("returns none for stopword-only overlap", () => {
    expect(
      matchStrength(new Set(["billing", "export"]), ["the", "and", "of"], THRESHOLDS),
    ).toBe("none");
  });

  it("returns strong when a two-token item matches one evidence token at coverage 0.5", () => {
    expect(
      matchStrength(new Set(["documentation", "cleanup"]), ["documentation"], THRESHOLDS),
    ).toBe("strong");
  });

  it("returns strong for a 1-token item fully matched", () => {
    expect(matchStrength(new Set(["billing"]), ["billing"], THRESHOLDS)).toBe("strong");
  });

  it("returns none when one incidental token is a small fraction of a multi-token item", () => {
    expect(
      matchStrength(
        new Set(["customer", "portal", "notes", "export", "cleanup"]),
        ["notes"],
        THRESHOLDS,
      ),
    ).toBe("none");
  });
});

describe("scoreDrift coverage threshold", () => {
  it("does not count a multi-token out-of-scope item that shares one generic word with a docs path toward blocking", () => {
    // Representative of the incidental-overlap false blocks: a long out-of-scope
    // phrase and a docs change that share one ordinary word.
    const result = scoreDrift(
      contract({
        out_of_scope: ["customer portal notes and export cleanup"],
      }),
      { changedPaths: ["docs/notes.md"] },
    );
    expect(result.categories.scope_creep).toBe(0);
    expect(result.action).not.toMatch(/block/);
    // The scorer raises no scope_creep finding here at all, not even a partial
    // one. This used to loop over the findings asserting each was not strong,
    // and the loop never ran (issue 208), so pin the empty list itself.
    const creep = result.finding_details.filter((f) => f.category === "scope_creep");
    expect(creep).toEqual([]);
  });

  it("is strong when a 1-token item billing is touched by src/billing/x.ts", () => {
    const result = scoreDrift(contract({ out_of_scope: ["billing"] }), {
      changedPaths: ["src/billing/x.ts"],
    });
    expect(result.categories.scope_creep).toBe(40);
    const finding = result.finding_details.find((f) => f.category === "scope_creep");
    expect(finding?.strength).toBe("strong");
    expect(finding?.matched).toContain("billing");
  });

  it("records a category-only README match as strong", () => {
    const result = scoreDrift(
      contract({
        out_of_scope: ["documentation cleanup"],
      }),
      { changedPaths: ["README.md"] },
    );
    expect(result.categories.scope_creep).toBe(40);
    const finding = result.finding_details.find((f) => f.category === "scope_creep");
    expect(finding?.strength).toBe("strong");
    expect(finding?.message).not.toMatch(/^possible /);
  });

  it("is strong when Never commit .env files is touched by apps/web/.env.local", () => {
    const result = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [
          {
            source: "user-stated",
            rule: "Never commit .env files",
            priority: "critical",
          },
        ],
      }),
      { changedPaths: ["apps/web/.env.local"] },
    );
    expect(result.categories.constraint_violation).toBe(90);
    expect(result.action).toMatch(/block/);
    const finding = result.finding_details.find((f) => f.category === "constraint_violation");
    expect(finding?.strength).toBe("strong");
  });

  it("does not treat a constraint slash fragment as strong on its own", () => {
    const result = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [
          {
            source: "CLAUDE.md",
            rule:
              "Current implementation changes belong in packages/core, packages/cli, packages/server, or packages/schema",
            priority: "critical",
          },
        ],
      }),
      { changedPaths: ["packages/core/x.ts"] },
    );
    expect(result.categories.constraint_violation).toBe(0);
    // No constraint_violation finding at all, not even a partial one. A loop
    // asserting each finding was not strong never ran (issue 208).
    const findings = result.finding_details.filter(
      (f) => f.category === "constraint_violation",
    );
    expect(findings).toEqual([]);
  });

  it("does not go strong for a design-system-tokens constraint against tokens.ts", () => {
    const result = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [
          {
            source: "CLAUDE.md",
            rule: "Use design system tokens, never raw values",
            priority: "critical",
          },
        ],
      }),
      { changedPaths: ["src/design-system/tokens.ts"] },
    );
    expect(result.categories.constraint_violation).toBe(0);
    // No constraint_violation finding at all, not even a partial one. A loop
    // asserting each finding was not strong never ran (issue 208).
    const findings = result.finding_details.filter(
      (f) => f.category === "constraint_violation",
    );
    expect(findings).toEqual([]);
  });

  it("matches slash-joined path fragments by consecutive whole segments", () => {
    const item = "packages/cli full binary (Phase 4)";
    expect(slashJoinedPathHits(item, ["packages/cli/src/index.ts"])).toEqual([
      "packages/cli",
    ]);
    expect(slashJoinedPathHits(item, ["packages/client/x.ts"])).toEqual([]);
    expect(slashJoinedPathHits(item, ["cli/packages/x.ts"])).toEqual([]);

    const result = scoreDrift(contract({ out_of_scope: [item] }), {
      changedPaths: ["packages/cli/src/index.ts"],
    });
    expect(result.categories.scope_creep).toBe(40);
    const finding = result.finding_details.find((f) => f.category === "scope_creep");
    expect(finding?.strength).toBe("strong");
    expect(finding?.matched).toEqual(["cli"]);
    expect(finding?.fingerprint).toBe(
      findingFingerprint({
        contractId: "ic-20260921-match01",
        ruleId: `scope_creep:${item}`,
        matched: ["cli"],
      }),
    );
  });

  it("leaves scope creep at 0 when an out-of-scope match is only partial", () => {
    const result = scoreDrift(
      contract({ out_of_scope: ["customer portal notes"] }),
      { changedPaths: ["docs/notes.md"] },
    );
    const finding = result.finding_details.find((f) => f.category === "scope_creep");
    expect(finding?.strength).toBe("partial");
    // scope_creep is scopeHits * 40. A partial match must not increment scopeHits.
    expect(result.categories.scope_creep).toBe(0);
  });

  it("keeps the fingerprint of a strong finding independent of the strength field", () => {
    const result = scoreDrift(contract({ out_of_scope: ["billing"] }), {
      changedPaths: ["src/billing/x.ts"],
    });
    const finding = result.finding_details.find((f) => f.category === "scope_creep");
    expect(finding).toBeDefined();
    expect(finding?.strength).toBe("strong");
    expect(finding?.fingerprint).toBe(
      findingFingerprint({
        contractId: "ic-20260921-match01",
        ruleId: "scope_creep:billing",
        matched: finding!.matched,
      }),
    );
  });

  // This test used to give a CLAUDE.md rule an input that produced no finding
  // at all, so the assertions inside its loop never ran (issue 208). Prose
  // sources are covered by "does not mark a partial prose match advisory"
  // below; this one now covers the other half: a partial match on a source
  // that does block on a strong match still only records a finding.
  it("records a partial constraint on a blocking source as a finding only, and does not set constraintViolation", () => {
    const result = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [
          {
            source: "user-stated",
            rule: "billing ledger reconciliation",
            priority: "critical",
          },
        ],
      }),
      { changedPaths: ["src/billing/x.ts"] },
    );
    expect(result.categories.constraint_violation).toBe(0);
    expect(result.action).toBe("proceed");
    const findings = result.finding_details.filter((f) => f.category === "constraint_violation");
    expect(findings.length).toBe(1);
    expect(findings[0].strength).toBe("partial");
    expect(findings[0].advisory).toBeUndefined();
    expect(findings[0].message).toBe(
      'possible critical constraint at risk: "billing ledger reconciliation" (matched: billing)',
    );
  });

  it("sets constraintViolation only on a strong frozen-contract constraint", () => {
    const result = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [
          {
            source: "user-stated",
            rule: "Never billing",
            priority: "critical",
          },
        ],
      }),
      { changedPaths: ["src/billing/x.ts"] },
    );
    expect(result.categories.constraint_violation).toBe(90);
    const finding = result.finding_details.find((f) => f.category === "constraint_violation");
    expect(finding?.strength).toBe("strong");
    expect(finding?.message).not.toMatch(/^possible /);
    expect(result.action).toBe("soft_block");
  });

  it("caps a prose critical rule that is strong on a path at advisory", () => {
    const path = "src/billing/x.ts";
    const rule = "Never billing";
    for (const source of [
      "CLAUDE.md",
      "AGENTS.md",
      "GEMINI.md",
      "cursor-rules",
      "continue-rules",
      "kiro-steering",
    ] as const) {
      const result = scoreDrift(
        contract({
          out_of_scope: [],
          constraints: [{ source, rule, priority: "critical" }],
        }),
        { changedPaths: [path] },
      );
      expect(result.categories.constraint_violation).toBe(0);
      expect(result.action).toBe("proceed");
      const finding = result.finding_details.find((f) => f.category === "constraint_violation");
      expect(finding?.strength).toBe("strong");
      expect(finding?.advisory).toBe(true);
      expect(finding?.message).toMatch(/advisory/);
      // The rule text ("Never billing") already contains "billing", so a
      // plain toContain("billing") would pass even if the matched-term
      // suffix were dropped entirely. Pin the rendered suffix itself.
      expect(finding?.message).toContain("(matched: billing)");
    }

    const frozen = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [{ source: "user-stated", rule, priority: "critical" }],
      }),
      { changedPaths: [path] },
    );
    expect(frozen.categories.constraint_violation).toBe(90);
    expect(frozen.action).toBe("soft_block");
    const frozenFinding = frozen.finding_details.find((f) => f.category === "constraint_violation");
    expect(frozenFinding?.advisory).toBeUndefined();
  });

  // Issue 114: a consumer must be able to tell a capped finding from an
  // uncapped one without reading the message prefix, which the type
  // documents as unstable. A hand-edited priority of "advisory" must not
  // produce that prefix while still counting toward the score.
  it("marks a capped prose finding with advisory true and leaves a blocking finding unmarked", () => {
    const capped = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [{ source: "cursor-rules", rule: "Never billing", priority: "critical" }],
      }),
      { changedPaths: ["src/billing/x.ts"] },
    );
    const cappedFinding = capped.finding_details.find((f) => f.category === "constraint_violation");
    expect(cappedFinding?.advisory).toBe(true);

    const blocking = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [{ source: "user-stated", rule: "Never billing", priority: "critical" }],
      }),
      { changedPaths: ["src/billing/x.ts"] },
    );
    const blockingFinding = blocking.finding_details.find((f) => f.category === "constraint_violation");
    expect(blockingFinding?.advisory).toBeUndefined();
    expect(blocking.categories.constraint_violation).toBe(90);
  });

  it("does not let a hand-edited priority of advisory mimic a prose cap", () => {
    const result = scoreDrift(
      contract({
        out_of_scope: [],
        constraints: [
          {
            source: "user-stated",
            rule: "Never billing",
            priority: "advisory" as IntentContract["constraints"][number]["priority"],
          },
        ],
      }),
      { changedPaths: ["src/billing/x.ts"] },
    );
    const finding = result.finding_details.find((f) => f.category === "constraint_violation");
    expect(finding?.advisory).toBeUndefined();
    expect(finding?.message.startsWith("advisory ")).toBe(false);
    expect(finding?.message).toContain("invalid priority");
    expect(result.categories.constraint_violation).toBe(90);
    expect(result.action).toBe("soft_block");
  });

  // The table in drift.ts that splits constraint sources into prose (capped)
  // and contract (blocking) is not exported. This copy is checked against
  // the schema enum, so a source added to the schema fails here until it is
  // classified and scored below.
  const EXPECTED_SOURCE_KIND: Record<
    IntentContract["constraints"][number]["source"],
    "prose" | "blocking"
  > = {
    "AGENTS.md": "prose",
    "CLAUDE.md": "prose",
    "GEMINI.md": "prose",
    "cursor-rules": "prose",
    "continue-rules": "prose",
    "kiro-steering": "prose",
    "user-stated": "blocking",
    "user-correction": "blocking",
    "superpowers-spec": "blocking",
    "project-spec": "blocking",
  };

  it("classifies every source the contract schema accepts, and no other", () => {
    const schema = JSON.parse(
      readFileSync(
        new URL("../../schema/src/intent-contract.schema.json", import.meta.url),
        "utf8",
      ),
    ) as {
      properties: {
        constraints: { items: { properties: { source: { enum: string[] } } } };
      };
    };
    const accepted = schema.properties.constraints.items.properties.source.enum;
    expect(accepted.length).toBeGreaterThan(0);
    expect([...accepted].sort()).toEqual(Object.keys(EXPECTED_SOURCE_KIND).sort());
  });

  it("blocks on a strong match from every source that is not prose, with no advisory mark", () => {
    const blocking = Object.entries(EXPECTED_SOURCE_KIND)
      .filter(([, kind]) => kind === "blocking")
      .map(([source]) => source as IntentContract["constraints"][number]["source"]);
    expect(blocking).toEqual([
      "user-stated",
      "user-correction",
      "superpowers-spec",
      "project-spec",
    ]);
    for (const source of blocking) {
      const result = scoreDrift(
        contract({
          out_of_scope: [],
          constraints: [{ source, rule: "Never billing", priority: "critical" }],
        }),
        { changedPaths: ["src/billing/x.ts"] },
      );
      expect(result.categories.constraint_violation, source).toBe(90);
      expect(result.action, source).toBe("soft_block");
      const finding = result.finding_details.find((f) => f.category === "constraint_violation");
      expect(finding?.strength, source).toBe("strong");
      expect(finding?.advisory, source).toBeUndefined();
      expect(finding?.message.startsWith("critical constraint at risk: "), source).toBe(true);
    }
  });

  // scoreDrift can be handed a contract that never went through the schema.
  // A source it does not know is not prose, so it still blocks. The names
  // below are properties every object inherits: a lookup that did not ask
  // for an own property would read them as truthy, which is prose.
  it("treats an unknown or inherited-name source as not prose, so it still blocks", () => {
    for (const source of [
      "constructor",
      "__proto__",
      "toString",
      "hasOwnProperty",
      "valueOf",
      "README.md",
      "",
    ]) {
      const result = scoreDrift(
        contract({
          out_of_scope: [],
          constraints: [
            {
              source: source as IntentContract["constraints"][number]["source"],
              rule: "Never billing",
              priority: "critical",
            },
          ],
        }),
        { changedPaths: ["src/billing/x.ts"] },
      );
      const label = JSON.stringify(source);
      expect(result.categories.constraint_violation, label).toBe(90);
      expect(result.action, label).toBe("soft_block");
      const finding = result.finding_details.find((f) => f.category === "constraint_violation");
      expect(finding?.strength, label).toBe("strong");
      expect(finding?.advisory, label).toBeUndefined();
      expect(finding?.message.startsWith("advisory "), label).toBe(false);
    }
  });

  // The advisory mark means "a strong match that was capped". A partial
  // match from a prose source was never going to block, so it keeps the
  // "possible" wording and carries no mark.
  it("does not mark a partial prose match advisory", () => {
    for (const source of Object.entries(EXPECTED_SOURCE_KIND)
      .filter(([, kind]) => kind === "prose")
      .map(([name]) => name as IntentContract["constraints"][number]["source"])) {
      const result = scoreDrift(
        contract({
          out_of_scope: [],
          constraints: [
            {
              source,
              rule: "billing ledger reconciliation",
              priority: "critical",
            },
          ],
        }),
        { changedPaths: ["src/billing/x.ts"] },
      );
      expect(result.categories.constraint_violation, source).toBe(0);
      const findings = result.finding_details.filter((f) => f.category === "constraint_violation");
      expect(findings.length, source).toBe(1);
      expect(findings[0].strength, source).toBe("partial");
      expect(findings[0].advisory, source).toBeUndefined();
      expect(findings[0].message, source).toBe(
        'possible critical constraint at risk: "billing ledger reconciliation" (matched: billing)',
      );
    }
  });

  it("derives target tokens only from the input changed paths and signals", () => {
    const fromPaths = targetTokens({
      changedPaths: ["src/app.ts"],
      signals: ["added settings toggle"],
    });
    expect([...fromPaths.all]).not.toContain("billing");
    expect(fromPaths.all.size).toBeGreaterThan(0);

    const withBilling = targetTokens({
      changedPaths: ["src/app.ts", "src/billing/x.ts"],
    });
    expect([...withBilling.all]).toContain("billing");

    const untouched = scoreDrift(contract({ out_of_scope: ["billing"] }), {
      changedPaths: ["src/app.ts"],
      signals: ["added settings toggle"],
    });
    expect(untouched.categories.scope_creep).toBe(0);
  });
});
