import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Pi `agentDir` for Craft sessions.
 *
 * The SDK default (`~/.pi/agent`) holds the user's global Pi setup: extensions
 * (code that runs in this process and can hook every provider request), skills,
 * prompts and `SYSTEM.md`. None of it belongs in a Craft session, so every Pi
 * session in this subprocess, the main chat and the utility sessions behind
 * `call_llm`, titles and summaries, resolves resources against an empty temporary
 * folder of this process. It is not in the session's folder: the agent's commands
 * write there, and what they left would have been loaded as the person's setup,
 * in this process, which has no sandbox. A host-provided `agentDir` wins.
 */
export function resolveCraftAgentDir(options: { agentDir?: string }): string {
  const dir = options.agentDir || processScratchAgentDir();
  mkdirSync(dir, { recursive: true });
  return dir;
}

let scratchAgentDir: string | undefined;

function processScratchAgentDir(): string {
  if (!scratchAgentDir) {
    const dir = mkdtempSync(join(tmpdir(), 'craft-pi-agent-'));
    scratchAgentDir = dir;
    process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  }
  return scratchAgentDir;
}
