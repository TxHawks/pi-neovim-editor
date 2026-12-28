import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import { loadSettings, resolveSettings } from "../src/settings";

describe("embedded Neovim editor settings", () => {
  const resolve = (globalSettings: unknown, projectSettings: unknown = {}) => {
    const warnings: string[] = [];
    const settings = resolveSettings(globalSettings, projectSettings, (message) => warnings.push(message));
    return { ...settings, warnings };
  };

  test("defaults to one row", () => {
    expect(resolve({})).toEqual({ minHeight: 1, warnings: [] });
    expect(resolve({ neovimEditor: {} })).toEqual({ minHeight: 1, warnings: [] });
  });

  test("project settings override global settings", () => {
    expect(resolve({ neovimEditor: { minHeight: 3 } })).toEqual({ minHeight: 3, warnings: [] });
    expect(resolve({ neovimEditor: { minHeight: 3 } }, { neovimEditor: { minHeight: 6 } }).minHeight).toBe(6);
    expect(resolve({ neovimEditor: { minHeight: 3 } }, { neovimEditor: {} }).minHeight).toBe(3);
  });

  test("warns about invalid values and falls back to the default", () => {
    for (const minHeight of [0, -2, 2.5, "3", null]) {
      const result = resolve({ neovimEditor: { minHeight } });
      expect(result.minHeight).toBe(1);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain(JSON.stringify(minHeight));
    }
  });
});

describe("settings files", () => {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  let root = "";

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pi-neovim-editor-"));
    const agentDir = join(root, "agent");
    const projectDir = join(root, "project", CONFIG_DIR_NAME);
    mkdirSync(agentDir, { recursive: true });
    mkdirSync(projectDir, { recursive: true });
    writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ neovimEditor: { minHeight: 3 } }));
    writeFileSync(join(projectDir, "settings.json"), JSON.stringify({ neovimEditor: { minHeight: 6 } }));
    process.env.PI_CODING_AGENT_DIR = agentDir;
  });

  afterEach(() => {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    rmSync(root, { recursive: true, force: true });
  });

  const load = (trusted: boolean) =>
    loadSettings({ cwd: join(root, "project"), isProjectTrusted: () => trusted }, (message) => {
      throw new Error(message);
    });

  test("project settings apply only once the project is trusted", () => {
    expect(load(true)).toEqual({ minHeight: 6 });
    expect(load(false)).toEqual({ minHeight: 3 });
  });
});
