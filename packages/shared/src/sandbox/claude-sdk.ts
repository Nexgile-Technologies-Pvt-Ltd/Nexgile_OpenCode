/**
 * Sandbox settings for the Claude Agent SDK's Bash tool (issue #11).
 *
 * The SDK has its own sandbox (bubblewrap + socat on Linux, Seatbelt on
 * macOS). We turn it on with the same rules as the Pi backend: writes only to
 * the working directory, the session folder and package caches; credential
 * folders hidden; and all network traffic through this session's egress proxy,
 * which applies the blocked / limited / open policy and the allow-list.
 * Commands may not opt out of the sandbox (the agent runs with permission
 * prompts handled by hooks, so an opt-out would not be asked about).
 *
 * The SDK never runs Bash outside the sandbox while the user has it on:
 * - where our probe says the SDK can sandbox, a sandbox that then fails to
 *   start is an error, not a silent fallback (failIfUnavailable);
 * - where it cannot (Linux without socat, Windows), the session gets no Bash
 *   tool and Settings says why;
 * - where no sandbox exists at all, Bash runs on the computer like Pi's
 *   commands do (Settings says so), unless "never run outside" is on.
 */

import type { SandboxSettings as SdkSandboxSettings } from '@anthropic-ai/claude-agent-sdk';
import type { SandboxBackendInfo } from './backends.ts';
import { getSandboxBackend, type SessionSandbox } from './session-sandbox.ts';
import { readSandboxSettings, type SandboxSettings } from './settings.ts';

export interface ClaudeSdkSandboxPlan {
  /** The SDK `sandbox` option, when Bash runs sandboxed. */
  sandbox?: SdkSandboxSettings;
  /** Leave out the Bash tool: the sandbox is on but the SDK cannot use it here. */
  disableBash: boolean;
  reason?: string;
}

export async function planClaudeSdkSandbox(
  sandbox: Pick<SessionSandbox, 'getEgressProxyPort' | 'pathPolicy'>,
  workingDirectories: string[],
  settings: SandboxSettings = readSandboxSettings(),
  backend?: SandboxBackendInfo,
): Promise<ClaudeSdkSandboxPlan> {
  if (!settings.enabled) return { disableBash: false };
  const info = backend ?? await getSandboxBackend();
  if (!info.kind) {
    // No sandbox on this computer: Bash runs on it (as Settings says), or not at all when required
    return settings.requireSandbox
      ? { disableBash: true, reason: info.reason }
      : { disableBash: false, reason: info.reason };
  }
  if (!info.claudeSdk?.supported) {
    return { disableBash: true, reason: info.claudeSdk?.reason ?? 'The Claude backend cannot sandbox Bash here.' };
  }

  const port = await sandbox.getEgressProxyPort();
  const writable = new Set<string>();
  const hidden = new Set<string>();
  for (const dir of workingDirectories.filter(Boolean)) {
    const policy = sandbox.pathPolicy(dir);
    policy.writable.forEach(p => writable.add(p));
    policy.hidden.forEach(p => hidden.add(p));
  }
  for (const p of writable) hidden.delete(p);
  return {
    disableBash: false,
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: false,
      allowUnsandboxedCommands: false,
      network: {
        httpProxyPort: port,
        allowLocalBinding: true,
      },
      filesystem: {
        allowWrite: [...writable],
        denyRead: [...hidden],
      },
    },
  };
}
