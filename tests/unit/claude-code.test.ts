import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildPrompt, findClaudeCode, runClaudeCode } from "@/lib/ai/claude-code";
import { callStructured } from "@/lib/ai/structured";
import { aiProvider, resetEnvCache } from "@/lib/config";

const dir = mkdtempSync(path.join(os.tmpdir(), "sf-cc-"));

/** A stand-in for the `claude` command: records what it was given and prints a canned result. */
function fakeCli(name: string, results: unknown[]): { cli: string; log: string } {
  const log = path.join(dir, `${name}.log`);
  const cli = path.join(dir, name);
  writeFileSync(
    cli,
    `#!/usr/bin/env node
const fs = require("node:fs");
if (process.argv.includes("--version")) { console.log("0.0.0 (stand-in)"); process.exit(0); }
const results = ${JSON.stringify(results)};
let stdin = "";
process.stdin.on("data", (d) => (stdin += d));
process.stdin.on("end", () => {
  const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)}, "utf8")) : [];
  calls.push({ args: process.argv.slice(2), stdin, apiKey: process.env.ANTHROPIC_API_KEY ?? null });
  fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls));
  process.stdout.write(JSON.stringify(results[Math.min(calls.length - 1, results.length - 1)]));
});
`,
  );
  chmodSync(cli, 0o755);
  return { cli, log };
}
const calls = (log: string) =>
  JSON.parse(readFileSync(log, "utf8")) as {
    args: string[];
    stdin: string;
    apiKey: string | null;
  }[];

const schema = z.object({ title: z.string().min(3) });
const jsonSchema = { type: "object", properties: { title: { type: "string" } } };

afterEach(() => {
  process.env.AI_MODE = "fixture";
  process.env.CLAUDE_CODE_PATH = "off";
  process.env.ANTHROPIC_API_KEY = "";
  resetEnvCache();
});

describe("AI through Claude Code on this computer", () => {
  it("finds the command, and can be switched off", () => {
    const at = "/Users/me/.local/bin/claude";
    expect(findClaudeCode({ HOME: "/Users/me", PATH: "/usr/bin" }, (p) => p === at)).toBe(at);
    expect(findClaudeCode({ HOME: "/Users/me", PATH: "/usr/bin" }, () => false)).toBeNull();
    expect(findClaudeCode({ CLAUDE_CODE_PATH: "off", PATH: "/x" }, () => true)).toBeNull();
    expect(findClaudeCode({ CLAUDE_CODE_PATH: "/x/claude" }, (p) => p === "/x/claude")).toBe(
      "/x/claude",
    );
  });

  it("hands pictures over as files to read", () => {
    const { prompt, images } = buildPrompt(
      [
        {
          type: "image",
          source: {
            type: "base64",
            media_type: "image/png",
            data: Buffer.from("x").toString("base64"),
          },
        },
        { type: "text", text: "Describe the product." },
      ],
      dir,
    );
    expect(images).toBe(1);
    expect(prompt).toContain(path.join(dir, "image-1.png"));
    expect(prompt).toContain("Describe the product.");
    expect(readFileSync(path.join(dir, "image-1.png"), "utf8")).toBe("x");
  });

  it("asks for schema-shaped output with no tools and never passes an API key along", async () => {
    const { cli, log } = fakeCli("ok", [
      { is_error: false, structured_output: { title: "Hoodie" } },
    ]);
    process.env.ANTHROPIC_API_KEY = "sk-should-not-leak";
    const out = await runClaudeCode({
      cli,
      system: "You name products.",
      content: [{ type: "text", text: "Name it." }],
      jsonSchema,
    });
    expect(out).toEqual({ title: "Hoodie" });
    const [call] = calls(log);
    expect(call!.stdin).toBe("Name it.");
    expect(call!.apiKey).toBeNull();
    expect(call!.args).toEqual(
      expect.arrayContaining([
        "-p",
        "--output-format",
        "json",
        "--json-schema",
        "--permission-mode",
        "dontAsk",
      ]),
    );
    expect(call!.args[call!.args.indexOf("--tools") + 1]).toBe("");
    expect(call!.args[call!.args.indexOf("--system-prompt") + 1]).toBe("You name products.");
  });

  it("explains a missing sign-in and a used-up plan limit", async () => {
    const signedOut = fakeCli("out", [
      { is_error: true, result: "Authentication error · not signed in" },
    ]);
    await expect(
      runClaudeCode({ cli: signedOut.cli, system: "s", content: [], jsonSchema }),
    ).rejects.toThrow(/auth login/);
    const limit = fakeCli("limit", [{ is_error: true, result: "You've hit your session limit" }]);
    await expect(
      runClaudeCode({ cli: limit.cli, system: "s", content: [], jsonSchema }),
    ).rejects.toThrow(/usage limit/);
  });

  it("is used by every AI step when chosen, retrying an answer that breaks the rules", async () => {
    const { cli, log } = fakeCli("retry", [
      { is_error: false, structured_output: { title: "x" } },
      { is_error: false, structured_output: { title: "Heavyweight Hoodie" } },
    ]);
    process.env.AI_MODE = "claude-code";
    process.env.CLAUDE_CODE_PATH = cli;
    resetEnvCache();
    expect(aiProvider()).toBe("claude-code");
    const out = await callStructured({
      task: "test",
      system: "You name products.",
      content: [{ type: "text", text: "Name it." }],
      schema,
      toolName: "record",
      toolDescription: "Record it.",
      fixture: () => ({ title: "fixture" }),
    });
    expect(out).toEqual({ title: "Heavyweight Hoodie" });
    const all = calls(log);
    expect(all).toHaveLength(2);
    expect(all[1]!.stdin).toMatch(/previous answer was rejected/);
  });

  it("ignores a claude command that is there but doesn't start", () => {
    const broken = path.join(dir, "broken-claude");
    writeFileSync(
      broken,
      "#!/bin/sh\necho 'Error: claude native binary not installed.' >&2\nexit 1\n",
    );
    chmodSync(broken, 0o755);
    process.env.AI_MODE = "claude-code";
    process.env.CLAUDE_CODE_PATH = broken;
    resetEnvCache();
    expect(findClaudeCode()).toBeNull();
    expect(aiProvider()).toBe("none");
  });

  it("falls back to nothing when chosen but not installed, and prefers an API key in live mode", () => {
    process.env.AI_MODE = "claude-code";
    process.env.CLAUDE_CODE_PATH = "/nowhere/claude";
    resetEnvCache();
    expect(aiProvider()).toBe("none");
    process.env.AI_MODE = "live";
    process.env.ANTHROPIC_API_KEY = "sk-test";
    resetEnvCache();
    expect(aiProvider()).toBe("api");
  });
});
