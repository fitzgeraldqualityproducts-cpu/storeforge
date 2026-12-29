import "server-only";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

type ContentBlock = Anthropic.Messages.ContentBlockParam;

/**
 * Runs AI steps through the Claude Code app on this computer (`claude -p`), signed in with the
 * owner's Claude plan, so no API key is needed and usage counts against the plan they already
 * have. Meant for a copy of StoreForge running on the owner's own machine.
 */

const TIMEOUT_MS = 6 * 60 * 1000;

function candidates(env: Record<string, string | undefined>): string[] {
  const home = env.HOME || os.homedir();
  const names = process.platform === "win32" ? ["claude.cmd", "claude.exe", "claude"] : ["claude"];
  const dirs = [
    ...(env.PATH ?? "").split(path.delimiter),
    path.join(home, ".local", "bin"),
    path.join(home, ".claude", "local"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ].filter(Boolean);
  return dirs.flatMap((d) => names.map((n) => path.join(d, n)));
}

/** Path of the Claude Code command on this computer, or null. CLAUDE_CODE_PATH overrides. */
export function findClaudeCode(
  env: Record<string, string | undefined> = process.env,
  exists: (p: string) => boolean = existsSync,
): string | null {
  const real = env === process.env && exists === existsSync;
  const key = `${env.CLAUDE_CODE_PATH ?? ""}|${env.PATH ?? ""}`;
  if (real && found && found.key === key && Date.now() - found.at < 30_000) return found.path;
  const fromEnv = env.CLAUDE_CODE_PATH?.trim();
  // "off" keeps a copy on a shared server from ever using someone's personal sign-in.
  // A file being there isn't enough: an npm install whose setup step never ran leaves a
  // `claude` that only prints an error. On the real machine each candidate must also start.
  const usable = (p: string) => exists(p) && (!real || runs(p));
  const result =
    fromEnv === "off"
      ? null
      : fromEnv
        ? usable(fromEnv)
          ? fromEnv
          : null
        : (candidates(env).find(usable) ?? null);
  if (real) found = { key, path: result, at: Date.now() };
  return result;
}

const ran = new Map<string, boolean>();
/** True when `<path> --version` starts and exits cleanly. Checked once per path. */
function runs(p: string): boolean {
  const known = ran.get(p);
  if (known !== undefined) return known;
  let ok = false;
  try {
    const r = spawnSync(p, ["--version"], { timeout: 8000, stdio: ["ignore", "pipe", "pipe"] });
    ok = r.status === 0;
  } catch {
    ok = false;
  }
  ran.set(p, ok);
  return ok;
}
let found: { key: string; path: string | null; at: number } | null = null;

export class ClaudeCodeError extends Error {
  constructor(
    message: string,
    public kind: "missing" | "signed_out" | "limit" | "failed" | "timeout",
  ) {
    super(message);
    this.name = "ClaudeCodeError";
  }
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Text blocks become the prompt; images are written to `dir` and named for Claude to open. */
export function buildPrompt(
  content: ContentBlock[],
  dir: string,
): { prompt: string; images: number } {
  const parts: string[] = [];
  let images = 0;
  for (const block of content) {
    if (block.type === "text") parts.push(block.text);
    else if (block.type === "image" && block.source.type === "base64") {
      images++;
      const file = path.join(dir, `image-${images}.${EXT[block.source.media_type] ?? "jpg"}`);
      writeFileSync(file, Buffer.from(block.source.data, "base64"));
      parts.push(`[Image ${images}: open the file ${file} with the Read tool and look at it]`);
    }
  }
  const lead = images
    ? `This request includes ${images} image${images === 1 ? "" : "s"} saved as files. Read every one before answering.\n\n`
    : "";
  return { prompt: lead + parts.join("\n\n"), images };
}

export interface ClaudeCodeCall {
  system: string;
  content: ContentBlock[];
  jsonSchema: Record<string, unknown>;
  cli?: string;
  timeoutMs?: number;
}

/** One structured answer from Claude Code. Throws ClaudeCodeError with a reason on failure. */
export async function runClaudeCode(c: ClaudeCodeCall): Promise<unknown> {
  const cli = c.cli ?? findClaudeCode();
  if (!cli) throw new ClaudeCodeError("Claude Code isn't installed on this computer.", "missing");
  const dir = mkdtempSync(path.join(os.tmpdir(), "storeforge-ai-"));
  try {
    const { prompt, images } = buildPrompt(c.content, dir);
    const args = [
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      JSON.stringify(c.jsonSchema),
      "--system-prompt",
      c.system,
      // Only file reading, and only when there are pictures to look at.
      "--tools",
      images ? "Read" : "",
      ...(images ? ["--allowedTools", "Read"] : []),
      "--permission-mode",
      "dontAsk",
      "--strict-mcp-config",
      "--disable-slash-commands",
    ];
    const model = process.env.CLAUDE_CODE_MODEL?.trim();
    if (model) args.push("--model", model);
    // Without these the command would bill an API key instead of using the plan sign-in.
    const env = { ...process.env };
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;

    const stdout = await new Promise<string>((resolve, reject) => {
      const child = spawn(cli, args, { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        reject(new ClaudeCodeError("Claude Code took too long to answer.", "timeout"));
      }, c.timeoutMs ?? TIMEOUT_MS);
      child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
      child.stderr.on("data", (d: Buffer) => (err += d.toString("utf8")));
      child.on("error", (e) => {
        clearTimeout(timer);
        reject(new ClaudeCodeError(`Claude Code couldn't start: ${e.message}`, "missing"));
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (out.trim()) resolve(out);
        else if (/authenticat|auth login|sign in/i.test(err))
          resolve(JSON.stringify({ is_error: true, result: err.trim().slice(0, 400) }));
        else
          reject(
            new ClaudeCodeError(
              `Claude Code stopped (exit ${code}). ${err.trim().split("\n")[0] ?? ""}`.trim(),
              "failed",
            ),
          );
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(prompt);
    });

    let data: {
      is_error?: boolean;
      result?: string;
      structured_output?: unknown;
    };
    try {
      // The result object is the last JSON line when anything else was printed first.
      data = JSON.parse(stdout.trim().split("\n").pop()!) as typeof data;
    } catch {
      throw new ClaudeCodeError("Claude Code returned something unreadable.", "failed");
    }
    if (data.is_error) {
      const text = String(data.result ?? "");
      if (/authenticat|sign(ed)? in|log ?in|\/login|api key/i.test(text))
        throw new ClaudeCodeError(
          `Claude Code needs you to sign in again. Open Terminal, run \`"${cli}" auth login\`, sign in with your Claude plan, then press Continue the build.`,
          "signed_out",
        );
      if (/limit|quota|overloaded|rate/i.test(text))
        throw new ClaudeCodeError(
          `Your Claude plan's usage limit was reached. Try again after it resets. (${text.slice(0, 160)})`,
          "limit",
        );
      throw new ClaudeCodeError(`Claude Code reported: ${text.slice(0, 300)}`, "failed");
    }
    if (data.structured_output === undefined)
      throw new ClaudeCodeError("Claude Code answered without the structured result.", "failed");
    return data.structured_output;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
