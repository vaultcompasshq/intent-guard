import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse } from "yaml";
import {
  defaultConfigYaml,
  loadConfig,
  parseConfigText,
  resetConfigNotices,
} from "../src/config.js";
import { DEFAULT_CONDUCTOR_CONFIG } from "../src/config-types.js";
import { STATE_DIR } from "../src/state-dir.js";

// Issue 96, ruled 2026-12-19: drift.hard_block_on_critical_constraints is
// deprecated in 1.13.1 and removed in 2.0. Still accepted, still a boolean,
// still no effect; a file that sets it gets one line on stderr.

let written: string[];

beforeEach(() => {
  resetConfigNotices();
  written = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    written.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function notices(): string[] {
  return written.filter((line) => line.includes("hard_block_on_critical_constraints"));
}

describe("the hard_block_on_critical_constraints deprecation notice", () => {
  it("prints one line naming the file, the key, and what to use instead", () => {
    parseConfigText("drift:\n  hard_block_on_critical_constraints: true\n", "a/config.yaml");
    expect(notices()).toHaveLength(1);
    const line = notices()[0];
    expect(line.endsWith("\n")).toBe(true);
    expect(line.slice(0, -1)).not.toContain("\n");
    expect(line).toContain("drift.hard_block_on_critical_constraints in a/config.yaml");
    expect(line).toContain("is deprecated and has no effect");
    expect(line).toContain("set drift.thresholds.hard_block");
    expect(line).toContain("2.0 removes the setting");
  });

  it("prints it for false as well as true", () => {
    parseConfigText("drift:\n  hard_block_on_critical_constraints: false\n", "b/config.yaml");
    expect(notices()).toHaveLength(1);
  });

  it("prints nothing when the key is absent or empty", () => {
    parseConfigText("drift:\n  mode: handoff\n", "c/config.yaml");
    parseConfigText("drift:\n  hard_block_on_critical_constraints:\n", "d/config.yaml");
    parseConfigText("", "e/config.yaml");
    expect(written).toEqual([]);
  });

  it("prints it once per file per process, and once more for a different file", () => {
    const body = "drift:\n  hard_block_on_critical_constraints: true\n";
    parseConfigText(body, "main:.intent-guard/config.yaml");
    parseConfigText(body, "main:.intent-guard/config.yaml");
    parseConfigText(body, ".intent-guard/config.yaml");
    expect(notices()).toHaveLength(2);
  });

  it("is still accepted and still parsed: the value is unchanged in the config", () => {
    const on = parseConfigText("drift:\n  hard_block_on_critical_constraints: true\n", "f");
    const off = parseConfigText("drift:\n  hard_block_on_critical_constraints: false\n", "g");
    expect(on.drift.hard_block_on_critical_constraints).toBe(true);
    expect(off.drift.hard_block_on_critical_constraints).toBe(false);
  });

  it("does not replace the schema error for a non-boolean value", () => {
    expect(() =>
      parseConfigText('drift:\n  hard_block_on_critical_constraints: "false"\n', "h"),
    ).toThrow(/hard_block_on_critical_constraints must be true or false/);
    expect(notices()).toEqual([]);
  });

  it("names the file on disk when loadConfig reads it", () => {
    const root = mkdtempSync(join(tmpdir(), "intent-guard-deprecation-"));
    mkdirSync(join(root, STATE_DIR));
    const file = join(root, STATE_DIR, "config.yaml");
    writeFileSync(file, "drift:\n  hard_block_on_critical_constraints: true\n", "utf8");
    loadConfig(root);
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain(`in ${file} is deprecated`);
  });
});

describe("the config init writes", () => {
  it("leaves the deprecated key out, so a new project draws no notice", () => {
    const yaml = defaultConfigYaml();
    expect(yaml).not.toContain("hard_block_on_critical_constraints");
    const config = parseConfigText(yaml, "init/config.yaml");
    expect(written).toEqual([]);
    // Everything else is the shipped default, and the deprecated field still
    // resolves to its default through the schema.
    expect(config).toEqual(DEFAULT_CONDUCTOR_CONFIG);
    expect(parse(yaml).drift.thresholds).toEqual(DEFAULT_CONDUCTOR_CONFIG.drift.thresholds);
  });
});
