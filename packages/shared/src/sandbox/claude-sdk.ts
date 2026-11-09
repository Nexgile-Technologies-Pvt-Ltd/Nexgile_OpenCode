/**
 * Sandbox settings for the Claude Agent SDK's Bash tool (issue #11).
 *
 * The SDK has its own sandbox (bubblewrap on Linux, Seatbelt on macOS). We
 * turn it on with the same rules as the Pi backend: writes only to the working
 * directory, the session folder and package caches; credential folders hidden;
 * and all network traffic through this session's egress proxy, which applies
 * the blocked / limited / open policy and the allow-list. Commands may not opt
 * out of the sandbox (the agent runs with permission prompts handled by hooks,
 * so an opt-out would not be asked about).
 */

import type { SandboxSettings as SdkSandboxSettings } from '@anthropic-ai/claude-agent-sdk';
import type { SessionSandbox } from './session-sandbox.ts';
import { readSandboxSettings, type SandboxSettings } from './settings.ts';

export async function buildClaudeSdkSandbox(
  sandbox: Pick<SessionSandbox, 'getEgressProxyPort' | 'pathPolicy'>,
  workingDirectories: string[],
  settings: SandboxSettings = readSandboxSettings(),
): Promise<SdkSandboxSettings | undefined> {
  if (!settings.enabled) return undefined;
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
    enabled: true,
    failIfUnavailable: settings.requireSandbox,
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
  };
}
