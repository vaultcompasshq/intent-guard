import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { parse } from "yaml";
import type { IntentContract } from "@vaultcompass/intent-guard-schema";
import { scoreDrift, targetTokens, type DriftSignals } from "../src/drift.js";
import { draftContract } from "../src/extract.js";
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

// Issue 227: a path word found inside a longer rule word ("auth" in
// "authentication") is weak evidence. When it is all the evidence a rule of
// two or more words has, the match is partial, not strong.
describe("one loosely contained word of a longer rule", () => {
  function asConstraint(rule: string): IntentContract {
    return contract({
      in_scope: [],
      out_of_scope: [],
      constraints: [{ source: "user-stated", rule, priority: "critical" }],
    });
  }
  function asOutOfScope(rule: string): IntentContract {
    return contract({ in_scope: [], out_of_scope: [rule] });
  }

  const NARROWED: [string, string, string][] = [
    ["Do not change the authentication backends", "django/contrib/auth/hashers.py", "authentication"],
    ["Do not change the attestation format", "tests/parser.test.ts", "attestation"],
    ["Do not change important notices", "src/port/listen.ts", "important"],
    // The path category tokens "source" and "test".
    ["Do not change resource limits", "src/a.ts", "resource"],
    ["Do not change contest entries", "tests/a.ts", "contest"],
    // The path word is inside the rule word and does not start it.
    ["Do not change OAuth scopes", "src/auth/google.ts", "oauth"],
    // The rule word is inside the path word and does not start it.
    ["Do not change the user model", "src/superuser/m.ts", "user"],
    // One character more than a prefix stem leaves over.
    ["Do not change the authority records", "src/auth/a.ts", "authority"],
    // Five characters over, ending in "s" and not a plural: the "s" counts.
    ["Do not change the wordpress plugin", "src/word/a.ts", "wordpress"],
    ["Do not change the consensus protocol", "src/cons/a.ts", "consensus"],
    ["Do not change the diagnosis report", "src/diag/a.ts", "diagnosis"],
    ["Do not change the mechanics engine", "src/mech/a.ts", "mechanics"],
    ["Do not change the timeseries format", "src/time/a.ts", "timeseries"],
    // Six over: loose as it stands, close if "es" were read as a plural.
    ["Do not change the subspecies table", "src/subs/a.ts", "subspecies"],
    // A plural whose singular is loose. Its "e" belongs to the singular.
    ["Do not change the warehouses report", "src/ware/a.ts", "warehouses"],
    ["Do not change the warehouse report", "src/ware/a.ts", "warehouse"],
  ];
  const LONG_RULE = "Do not modify the authentication backends or the update service";

  it.each(NARROWED)("reports a critical constraint as possible and does not block: %s against %s", (rule, path, word) => {
    const result = scoreDrift(asConstraint(rule), { changedPaths: [path] });
    expect(result.action).toBe("proceed");
    expect(result.overall).toBe(0);
    expect(result.categories.constraint_violation).toBe(0);
    expect(result.finding_details).toEqual([
      {
        category: "constraint_violation",
        rule_id: `constraint_violation:${rule}`,
        fingerprint: findingFingerprint({
          contractId: "ic-20260921-match01",
          ruleId: `constraint_violation:${rule}`,
          matched: [word],
        }),
        message: `possible critical constraint at risk: "${rule}" (matched: ${word})`,
        matched: [word],
        strength: "partial",
        lowered_loose_word: word,
      },
    ]);
  });

  // Blocks given up, some of them right ones: any second word that is not in
  // UNCOUNTED_WORDS counts. README and docs/cli-reference.md list these as
  // costs, so a change here is a change there.
  const GIVEN_UP: [string, string, string][] = [
    ["Do not change payments or authentication", "src/auth/session.ts", "authentication"],
    ["Do not migrate authentication", "src/auth/session.ts", "authentication"],
    ["Do not rename authentication", "src/auth/session.ts", "authentication"],
    ["Protect authentication", "src/auth/session.ts", "authentication"],
    ["Do not change the authentication service", "src/auth/session.ts", "authentication"],
    ["Do not change the authentication middleware", "src/auth/session.ts", "authentication"],
    ["Do not change authorization rules", "src/auth/policy.ts", "authorization"],
    ["Do not change the administration panel", "src/admin/users.ts", "administration"],
    ["Do not change the cryptography primitives", "src/crypto/aes.ts", "cryptography"],
    // camelCase splits into two counted words.
    ["Do not change AuthenticationProvider", "src/auth/session.ts", "authentication"],
    ["Do not change infrastructure settings", "infra/main.tf", "infrastructure"],
    ["Do not change production secrets", "deploy/prod/values.yaml", "production"],
    ["Do not change the repository settings", "src/repo/a.ts", "repository"],
    // A state verb and a filler noun are second words too.
    ["Authentication is frozen", "src/auth/session.ts", "authentication"],
    ["Do not change the authentication component", "src/auth/session.ts", "authentication"],
  ];

  it.each(GIVEN_UP)("no longer blocks, and says which word was loose: %s against %s", (rule, path, word) => {
    for (const judged of [asConstraint(rule), asOutOfScope(rule)]) {
      const result = scoreDrift(judged, { changedPaths: [path] });
      expect(result.action).toBe("proceed");
      expect(result.finding_details.map((f) => [f.strength, f.lowered_loose_word])).toEqual([["partial", word]]);
    }
  });

  it("marks only a match this rule lowered", () => {
    const marks = (judged: IntentContract, path: string) =>
      scoreDrift(judged, { changedPaths: [path] }).finding_details.map((f) => [
        f.strength,
        "lowered_loose_word" in f,
      ]);
    // Strong.
    expect(marks(asConstraint("Do not modify authentication"), "src/auth/a.ts")).toEqual([["strong", false]]);
    // Partial by coverage: one word of three.
    expect(marks(asConstraint("Do not change the authentication backend adapters"), "src/auth/a.ts")).toEqual([
      ["partial", false],
    ]);
    // Partial by the file-name keyword rule, which held before this one.
    expect(marks(asOutOfScope("Do not change the authentication backends"), "src/auth.ts")).toEqual([
      ["partial", false],
    ]);
    // The evidence word, not the constraint noise word matched beside it.
    expect(
      scoreDrift(asConstraint("Do not change the hook authentication"), { changedPaths: ["src/hooks/auth.ts"] })
        .finding_details[0].lowered_loose_word,
    ).toBe("authentication");
  });

  it.each(NARROWED)("reports an out_of_scope item as possible and does not block: %s against %s", (rule, path, word) => {
    const result = scoreDrift(asOutOfScope(rule), { changedPaths: [path] });
    expect(result.action).toBe("proceed");
    expect(result.categories.scope_creep).toBe(0);
    expect(result.finding_details.map((f) => [f.message, f.strength])).toEqual([
      [`possible Out-of-scope touched: "${rule}" (matched: ${word})`, "partial"],
    ]);
  });

  it("does not block on the out_of_scope item extract drafts from the ask of issue 227", () => {
    const drafted = draftContract({
      userText: "Give verify_password the same timing for unusable passwords. Do not change the authentication backends.",
    });
    expect(drafted.out_of_scope.some((item) => item.includes("authentication backends"))).toBe(true);
    const result = scoreDrift(drafted, { changedPaths: ["django/contrib/auth/hashers.py"] });
    expect(result.action).toBe("proceed");
    const creep = result.finding_details.filter((f) => f.category === "scope_creep");
    expect(creep.map((f) => [f.strength, f.matched])).toEqual([["partial", ["authentication"]]]);
  });

  it("applies whatever strong_coverage is set to", () => {
    const run = (word: string, strong_coverage: number) =>
      scoreDrift(
        asConstraint(LONG_RULE),
        { changedPaths: [`src/${word}/session.ts`] },
        { thresholds: { info: 26, warn: 51, soft_block: 71, hard_block: 86, strong_coverage, partial_coverage: 0.1 } },
      ).finding_details[0].strength;
    // One word of five is strong at this threshold when the word is exact.
    expect(run("authentication", 0.2)).toBe("strong");
    expect(run("auth", 0.2)).toBe("partial");
  });

  // Controls: blocked before the rule, and must keep blocking.
  const KEPT: [string, string, string][] = [
    ["a prefix stem behind a verb", "do not touch the lockfile", "package-lock.json"],
    ["a one-word rule, exact", "no changes to billing", "src/billing/invoice.ts"],
    ["two words, one of them contained", "Do not change the authentication backends", "django/contrib/auth/backends.py"],
    ["a plural of two words", "Do not change the database migrations", "db/migration/001_init.sql"],
    ["one contained word behind a verb", "Do not modify authentication", "src/auth/session.ts"],
    ["a one-word rule, contained", "Do not change authentication", "src/auth/session.ts"],
    ["two contained words", "Do not change authentication or authorization", "src/auth/session.ts"],
    // Issue 227's second question, not decided: one exact word of two is strong.
    ["one exact word of two", "Never add a runtime dependency", "src/runtime/types.ts"],
    ["one exact word of two, admin", "Changes to admin templates", "admin/static/x.js"],
    ["one exact word of two, plugin", "the search plugin", "packages/docusaurus-plugin-pwa/src/a.ts"],
    ["a prefix stem with four characters left over", "Do not change the lockfile format", "tools/lock/a.ts"],
    // A regular plural is judged as its singular.
    ["a plural prefix stem", "Do not change the lockfiles format", "tools/lock/a.ts"],
    ["a plural that blocks as its singular does", "Do not change the benchmarks runner", "src/bench/a.ts"],
    ["the singular of that plural", "Do not change the benchmark runner", "src/bench/a.ts"],
    ["a plural in s", "Do not change the middlewares order", "src/middle/a.ts"],
    ["its singular", "Do not change the middleware order", "src/middle/a.ts"],
    ["a plural in es", "Do not change the dispatches table", "src/disp/a.ts"],
    ["its singular", "Do not change the dispatch table", "src/disp/a.ts"],
    ["a plural in ies", "Do not change the dependencies tree", "src/depend/a.ts"],
    ["its singular", "Do not change the dependency tree", "src/depend/a.ts"],
    // Four characters over without the "es", five without the "s" alone.
    ["a plural in sses", "Do not change the fortresses list", "src/fort/a.ts"],
    ["a plural in xes", "Do not change the multiplexes list", "src/multi/a.ts"],
    ["a plural in shes", "Do not change the backlashes list", "src/back/a.ts"],
    // The matched word is the rule's own verb: a known wrong block, unchanged.
    ["its own verb", "Do not update dependencies", "src/autoupdate/a.ts"],
  ];

  // Right blocks the first version of the rule gave up (the review of issue
  // 227's branch). The whole rule word starts the path word:
  const RULE_WORD_IS_PREFIX: [string, string][] = [
    ["Do not change the auth provider", "src/authentication/login.ts"],
    ["Do not change the admin panel", "src/administration/users.tsx"],
    ["Do not change the crypto primitives", "src/cryptography/aes.ts"],
    ["Do not change the sync engine", "src/synchronization/a.ts"],
    ["Do not change the billing totals", "src/billingservice/invoice.ts"],
    // Known cost: a coincidence keeps blocking, as it did before.
    ["Do not change the port mapping", "src/portfolio/a.ts"],
    ["Do not change the form fields", "src/formatter/a.ts"],
  ];
  // Only one word is left to count once action words and generic nouns are out:
  const ONE_COUNTED_WORD: [string, string][] = [
    ["Do not change the authentication flow", "src/auth/session.ts"],
    ["Do not change the authentication logic", "src/auth/login.ts"],
    ["Do not weaken authentication", "src/auth/session.ts"],
    ["Do not refactor authentication", "src/auth/session.ts"],
    ["Do not break authentication", "src/auth/session.ts"],
    ["Do not disable authentication", "src/auth/session.ts"],
    ["Do not bypass authentication", "src/auth/session.ts"],
    ["Do not replace authentication", "src/auth/session.ts"],
    ["Modifications to authentication", "src/auth/session.ts"],
    ["Authentication refactor", "src/auth/session.ts"],
    ["Authentication system", "src/auth/session.ts"],
    ["Do not change the cryptography module", "src/crypto/aes.ts"],
    ["Do not change the certificate handling", "src/cert/load.ts"],
    ["Do not change the billing logic", "src/billingservice/invoice.ts"],
    ["Do not change the billing logic", "src/subscriptionbilling/invoice.go"],
    ["We should not modify authentication", "src/auth/session.ts"],
    ["Avoid modifying authentication", "src/auth/session.ts"],
    ["Avoid touching authentication", "src/auth/session.ts"],
    ["No modifications to authentication", "src/auth/session.ts"],
    ["No edits to authentication", "src/auth/session.ts"],
    ["No updates to authentication", "src/auth/session.ts"],
    ["Authentication must not be modified", "src/auth/session.ts"],
    ["Modifying authentication", "src/auth/session.ts"],
    ["> Do not modify authentication", "src/auth/session.ts"],
    ["[ ] Do not modify authentication", "src/auth/session.ts"],
    // Negation and modal words left inside a rule: "can't" leaves "can".
    ["Authentication cannot change", "src/auth/session.ts"],
    ["Authentication can't change", "src/auth/session.ts"],
    ["Authentication won't change", "src/auth/session.ts"],
    ["Authentication won\u2019t change", "src/auth/session.ts"],
    ["Authentication will not change", "src/auth/session.ts"],
    ["We don't change authentication", "src/auth/session.ts"],
    ["Authentication doesn't change", "src/auth/session.ts"],
    ["Authentication shouldn't change", "src/auth/session.ts"],
    ["Authentication mustn't change", "src/auth/session.ts"],
    ["Authentication may not change", "src/auth/session.ts"],
    ["Authentication should not ever change", "src/auth/session.ts"],
    ["Authentication must never change", "src/auth/session.ts"],
    ["Authentication cant change", "src/auth/session.ts"],
    ["Authentication wont change", "src/auth/session.ts"],
    ["Authentication doesnt change", "src/auth/session.ts"],
    ["Authentication isn't changed", "src/auth/session.ts"],
    ["Authentication isn\u2019t changed", "src/auth/session.ts"],
  ];
  // The word is only in the file's own name, so as an out_of_scope item these
  // were partial before issue 227 too (the file-name keyword rule).
  const FILE_NAME_ONLY_PAIRS: [string, string][] = [
    ["Do not change payment processing", "src/paymentprocessor.ts"],
    ["Do not change the billing logic", "src/billingservice.go"],
    ["Do not change the invoice totals", "src/invoicecalculator.py"],
    ["Do not change the database layer", "src/userdatabase.py"],
    ["Do not regenerate lockfiles", "pnpm-lock.yaml"],
    ["Do not commit lockfiles", "pnpm-lock.yaml"],
    ["Do not commit the lockfile", "pnpm-lock.yaml"],
  ];

  it.each([...RULE_WORD_IS_PREFIX, ...ONE_COUNTED_WORD, ...FILE_NAME_ONLY_PAIRS])(
    "keeps the block of a critical constraint: %s against %s",
    (rule, path) => {
      const result = scoreDrift(asConstraint(rule), { changedPaths: [path] });
      expect(result.finding_details[0].strength).toBe("strong");
      expect(result.action).toBe("soft_block");
    },
  );

  it.each([...RULE_WORD_IS_PREFIX, ...ONE_COUNTED_WORD])(
    "keeps the block of an out_of_scope item: %s against %s",
    (rule, path) => {
      const result = scoreDrift(asOutOfScope(rule), { changedPaths: [path] });
      expect(result.finding_details[0].strength).toBe("strong");
      expect(result.action).toBe("soft_block");
    },
  );

  it("counts no action word, generic noun or leftover negation, in any listed form, wherever it stands", () => {
    const words = `
      modify modifies modified modifying modification modifications
      touch touches touched touching edit edits edited editing
      alter alters altered altering update updates updated updating
      rewrite rewrites rewriting rewritten remove removes removed removing
      delete deletes deleted deleting refactor refactors refactored refactoring
      weaken weakens weakened weakening disable disables disabled disabling
      bypass bypasses bypassed bypassing break breaks breaking broken
      replace replaces replaced replacing
      regenerate regenerates regenerated regenerating
      flow flows logic system systems module layer layers handling
      behavior behaviors behaviour behaviours path paths
      cannot can will won don doesn shouldn mustn may must should never ever
      didn isn aren wasn weren hasn haven hadn couldn wouldn needn
      cant wont dont doesnt didnt isnt arent wasnt werent hasnt havent hadnt
      shouldnt mustnt couldnt wouldnt neednt
      change changes changed changing code modules`.trim().split(/\s+/);
    const blocks = (rule: string) =>
      scoreDrift(asConstraint(rule), { changedPaths: ["src/auth/session.ts"] }).action === "soft_block";
    expect(words.filter((word) => !blocks(`${word} authentication`))).toEqual([]);
    expect(words.filter((word) => !blocks(`Authentication ${word}`))).toEqual([]);
    expect(blocks("authentication backends")).toBe(false);
  });

  // The forms are read from the regex in the source file, which is not
  // exported, so a form added there is checked here without a second list.
  it("counts no contraction that is stripped from the start of a rule when it stands inside one", () => {
    const source = readFileSync(new URL("../src/tokenize.ts", import.meta.url), "utf8");
    const alternatives = source.match(/const LEADING_NEGATION_RE =\s*\/\^\(\?:(.+)\)\\b/)?.[1].split("|") ?? [];
    const fragments = alternatives
      .filter((form) => form.includes("'"))
      .map((form) => form.replace(/\['\u2019\]\?t$/, ""));
    expect(fragments).toContain("don");
    // A form written any other way is not read as a fragment: fail, not skip.
    expect(fragments.filter((fragment) => !/^[a-z]+$/.test(fragment))).toEqual([]);
    const blocks = (rule: string) =>
      scoreDrift(asConstraint(rule), { changedPaths: ["src/auth/session.ts"] }).action === "soft_block";
    const inside = fragments.flatMap((fragment) => [`${fragment}'t`, `${fragment}\u2019t`, `${fragment}t`]);
    expect(inside.filter((word) => !blocks(`Authentication ${word} change`))).toEqual([]);
  });

  it("counts only words left after in_scope subtraction", () => {
    const run = (rule: string) =>
      scoreDrift({ ...asConstraint(rule), in_scope: ["Modify the header"] }, { changedPaths: ["src/auth/a.ts"] });
    // "modify" is subtracted already, so it is not set aside a second time.
    expect(run("Do not modify authentication backends").finding_details[0].strength).toBe("partial");
    expect(run("Do not modify authentication flow").finding_details[0].strength).toBe("strong");
    expect(run("Do not change the authentication header").finding_details[0].strength).toBe("strong");
  });

  it.each(KEPT)("still blocks a critical constraint on %s: %s against %s", (_label, rule, path) => {
    const result = scoreDrift(asConstraint(rule), { changedPaths: [path] });
    expect(result.finding_details[0].strength).toBe("strong");
    expect(result.action).toBe("soft_block");
    expect(result.overall).toBe(71);
  });

  // The lockfile is the one case the file-name rule already holds at partial.
  it.each(KEPT.slice(1))("still blocks an out_of_scope item on %s: %s against %s", (_label, rule, path) => {
    const result = scoreDrift(asOutOfScope(rule), { changedPaths: [path] });
    expect(result.finding_details[0].strength).toBe("strong");
    expect(result.action).toBe("soft_block");
  });

  // A rule that names the changed file, or writes out a path to it, has more
  // evidence than the one word its tokens leave ("token" inside "idtoken").
  const NAMED: [string, string, string][] = [
    ["Do not change id**billing**.ts parsing", "src/idbilling.ts", "billing"],
    ["Do not change DbSchema.ts exports", "src/dbschema.ts", "schema"],
  ];
  it.each(NAMED)("still blocks a constraint and an out_of_scope item that name the changed file: %s against %s", (rule, path, word) => {
    for (const judged of [asConstraint(rule), asOutOfScope(rule)]) {
      const result = scoreDrift(judged, { changedPaths: [path] });
      expect(result.finding_details[0].matched).toEqual([word]);
      expect(result.finding_details[0].strength).toBe("strong");
      expect(result.action).toBe("soft_block");
    }
  });

  it("still blocks an out_of_scope item that writes out the changed path", () => {
    const result = scoreDrift(asOutOfScope("Do not change src/IdToken parsing"), {
      changedPaths: ["src/idtoken/x.ts"],
    });
    expect(result.finding_details[0].matched).toEqual(["token"]);
    expect(result.finding_details[0].strength).toBe("strong");
    expect(result.action).toBe("soft_block");
  });

  it("does not count a constraint noise word as a second piece of evidence", () => {
    // "hook" matches too, and is never evidence for a constraint.
    const result = scoreDrift(asConstraint("Do not change the hook authentication"), {
      changedPaths: ["src/hooks/auth.ts"],
    });
    expect(result.finding_details[0].matched).toEqual(["hook", "authentication"]);
    expect(result.finding_details[0].strength).toBe("partial");
    expect(result.action).toBe("proceed");
  });

  it.each(["modify", "touch", "edit", "alter", "update", "rewrite", "remove", "delete", "change"])(
    "sets a leading %s aside, so a rule with one word after it still blocks",
    (verb) => {
      const result = scoreDrift(asConstraint(`Do not ${verb} authentication`), {
        changedPaths: ["src/auth/session.ts"],
      });
      expect(result.action).toBe("soft_block");
    },
  );

  // Every corpus contract against every corpus change, each path alone, and
  // the pairs above, scored with the rule, with it switched off, and with the
  // first version of its word test, which capped more.
  it("only narrows: over the dogfood corpus and these pairs, no finding appears, disappears or gets stronger", async () => {
    // The subject of the rule being scored: drift.ts reads it just before the cap.
    let subject = "";
    const scorerWithCap = async (cap: (...args: never[]) => string) => {
      vi.resetModules();
      vi.doMock("../src/tokenize.js", async (importActual) => {
        const actual = await importActual<typeof import("../src/tokenize.js")>();
        return {
          ...actual,
          prohibitedSubject: (rule: string) => (subject = actual.prohibitedSubject(rule)),
          capLoneContainedWord: cap,
        };
      });
      const { scoreDrift: scorer } = await import("../src/drift.js");
      vi.doUnmock("../src/tokenize.js");
      vi.resetModules();
      return scorer;
    };
    const scoreWithout = await scorerWithCap((strength: string) => strength);
    const openingVerbs = ["modify", "touch", "edit", "alter", "update", "rewrite", "remove", "delete"];
    const scoreFirstVersion = await scorerWithCap(
      (
        strength: string,
        words: Set<string>,
        matched: string[],
        target: Set<string>,
        noise?: Set<string>,
      ) => {
        const evidence = matched.filter((token) => !noise?.has(token));
        if (strength !== "strong" || evidence.length !== 1 || !words.has(evidence[0])) return strength;
        const stem = (a: string, b: string) => a.length >= 4 && b.startsWith(a) && b.length - a.length <= 4;
        for (const t of target) {
          if (t === evidence[0] || stem(t, evidence[0]) || stem(evidence[0], t)) return strength;
        }
        const opening = subject.match(/[A-Za-z0-9]+/)?.[0].toLowerCase() ?? "";
        const setAside = openingVerbs.includes(opening) && words.has(opening) ? 1 : 0;
        return words.size - setAside >= 2 ? "partial" : strength;
      },
    );

    const corpus = new URL("../../../scripts/dogfood-local/corpus/", import.meta.url);
    const contracts: IntentContract[] = [];
    const changes: string[][] = [];
    for (const id of readdirSync(corpus)) {
      if (id.startsWith(".")) continue;
      contracts.push(parse(readFileSync(new URL(`${id}/contract.yaml`, corpus), "utf8")) as IntentContract);
      const { sets } = JSON.parse(readFileSync(new URL(`${id}/case.json`, corpus), "utf8")) as {
        sets: { paths: string[] }[];
      };
      for (const { paths } of sets) changes.push(paths, ...paths.map((path) => [path]));
    }
    expect(contracts.length).toBeGreaterThan(10);
    const pairs = [
      ...NARROWED,
      ...GIVEN_UP,
      ...KEPT.map(([, rule, path]) => [rule, path]),
      ...RULE_WORD_IS_PREFIX,
      ...ONE_COUNTED_WORD,
      ...FILE_NAME_ONLY_PAIRS,
      ...NAMED,
      [LONG_RULE, "src/auth/session.ts"],
    ];
    for (const [rule, path] of pairs) {
      contracts.push(asConstraint(rule), asOutOfScope(rule));
      changes.push([path]);
    }

    const RANK = { none: 0, partial: 1, strong: 2 };
    // ac_divergence is derived from the strong out_of_scope matches, so it
    // may go with one; it may never appear.
    const perRule = (score: ReturnType<typeof scoreDrift>) =>
      score.finding_details.filter((f) => f.category !== "ac_divergence");
    // Every finding of `lower` is the finding of `upper`, no stronger. Returns
    // how many are weaker.
    const weaker = (lower: ReturnType<typeof scoreDrift>, upper: ReturnType<typeof scoreDrift>, label: string) => {
      expect(perRule(lower).map((f) => f.fingerprint), label).toEqual(perRule(upper).map((f) => f.fingerprint));
      expect(lower.categories.ac_divergence, label).toBeLessThanOrEqual(upper.categories.ac_divergence);
      expect(lower.overall, label).toBeLessThanOrEqual(upper.overall);
      return perRule(lower).filter((finding, i) => {
        const [low, high] = [RANK[finding.strength ?? "none"], RANK[perRule(upper)[i].strength ?? "none"]];
        expect(low, label).toBeLessThanOrEqual(high);
        return low < high;
      }).length;
    };
    let narrowed = 0;
    let givenBack = 0;
    for (const judged of contracts) {
      for (const changedPaths of changes) {
        const input: DriftSignals = { changedPaths };
        const after = scoreDrift(judged, input);
        const label = `${JSON.stringify([...judged.out_of_scope, ...judged.constraints.map((c) => c.rule)])}: ${changedPaths[0]}`;
        narrowed += weaker(after, scoreWithout(judged, input), label);
        givenBack += weaker(scoreFirstVersion(judged, input), after, label);
      }
    }
    expect(narrowed).toBeGreaterThan(0);
    expect(givenBack).toBeGreaterThan(0);
  }, 30_000);
});
