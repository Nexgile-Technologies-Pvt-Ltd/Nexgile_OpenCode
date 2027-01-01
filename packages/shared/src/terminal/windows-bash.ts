/**
 * Which bash the Bash/bash tool runs on Windows with the terminal profile on Automatic, for the
 * prompt's `## Environment` (prompts/environment-section.ts).
 *
 * It follows Pi's search (pi-coding-agent `getShellConfig`): Git Bash under Program Files, then
 * Program Files (x86), then the first `bash.exe` on PATH, which can be WSL's Linux bash
 * (`C:\Windows\System32\bash.exe`). Before the PATH search it also takes the Git Bash the app found
 * for Claude's Bash tool (`CLAUDE_CODE_GIT_BASH_PATH`, the saved path from onboarding), which a
 * per-user install (`%LOCALAPPDATA%\Programs\Git`) needs: the prompt then names Git Bash, as it
 * always did. Without any bash, every Bash call fails with "No bash shell found", and the prompt
 * said Git Bash all the same.
 */

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { win32 } from 'node:path';

export type WindowsBash =
  | { kind: 'git-bash' | 'wsl' | 'other'; path: string }
  | { kind: 'none' };

export interface WindowsBashProbe {
  env: NodeJS.ProcessEnv;
  exists: (path: string) => boolean;
  /** The first `bash.exe` on PATH (`where bash.exe`), or null */
  whereBash: () => string | null;
  /** The Git Bash path the app saved (onboarding's check), if any */
  savedGitBash?: string;
}

/** WSL's launcher, as Pi's `isLegacyWslBashPath` recognizes it */
const LEGACY_WSL_BASH = /^[a-z]:\\windows\\(?:system32|sysnative)\\bash\.exe$/i;

/** The bash a command runs in, by the probe's facts. Exported for tests. */
export function resolveWindowsBash(probe: WindowsBashProbe): WindowsBash {
  const { env, exists } = probe;
  const programFiles = [env.ProgramFiles, env['ProgramFiles(x86)']]
    .filter((dir): dir is string => !!dir)
    .map(dir => win32.join(dir, 'Git', 'bin', 'bash.exe'));
  for (const path of programFiles) {
    if (exists(path)) return { kind: 'git-bash', path };
  }
  for (const candidate of [env.CLAUDE_CODE_GIT_BASH_PATH, probe.savedGitBash]) {
    const path = candidate?.trim();
    if (path && exists(path)) return { kind: 'git-bash', path };
  }
  const onPath = probe.whereBash();
  if (!onPath) return { kind: 'none' };
  const normalized = onPath.replace(/\//g, '\\');
  if (LEGACY_WSL_BASH.test(normalized)) return { kind: 'wsl', path: onPath };
  return { kind: /\\git\\/i.test(normalized) ? 'git-bash' : 'other', path: onPath };
}

/**
 * MCH-11: a program that names the shell of Linux (`/bin/bash`, `/bin/sh`) gets that of Git for Windows, which a machine with workspaces needs (docs/cloud/own-machines-windows-macos.md).
 * Everywhere else it stays as it is. WSL's is another computer, with other files.
 */
export function shellOfThisSystem(file: string, platform: NodeJS.Platform = process.platform, find: () => WindowsBash = detectWindowsBash): string {
  if (platform !== 'win32' || (file !== '/bin/bash' && file !== '/bin/sh')) return file;
  const bash = find();
  if (bash.kind === 'none' || bash.kind === 'wsl' || bash.path === '') throw new Error('Git for Windows is not installed for everybody on this computer, so no command of a shell runs here.');
  return bash.path;
}

function whereBashExe(): string | null {
  try {
    const result = spawnSync('where', ['bash.exe'], { encoding: 'utf-8', timeout: 5000, windowsHide: true });
    if (result.status !== 0 || !result.stdout) return null;
    const first = result.stdout.trim().split(/\r?\n/)[0]?.trim();
    return first && existsSync(first) ? first : null;
  } catch {
    return null;
  }
}

/** Re-checked at most once a minute, so installing Git for Windows shows up without a restart. */
const CACHE_MS = 60_000;
let cache: { at: number; saved: string | undefined; result: WindowsBash } | null = null;

/** The bash on this Windows machine. Never throws. */
export function detectWindowsBash(savedGitBash?: string, now: number = Date.now()): WindowsBash {
  if (cache && cache.saved === savedGitBash && now - cache.at < CACHE_MS) return cache.result;
  let result: WindowsBash;
  try {
    result = resolveWindowsBash({ env: process.env, exists: existsSync, whereBash: whereBashExe, savedGitBash });
  } catch {
    result = { kind: 'git-bash', path: '' };
  }
  cache = { at: now, saved: savedGitBash, result };
  return result;
}
