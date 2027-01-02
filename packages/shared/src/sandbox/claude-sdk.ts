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
 *
 * In the cloud (RUN-16, forced mode) the plan also lets the Git credential
 * socket and the thread commit hooks through inside the hidden folders
 * (`allowRead`, unix sockets allowed), and denies the connection's credentials
 * to the commands (`credentials.envVars`, from `options.deniedEnv`).
 */

import type { SandboxSettings as SdkSandboxSettings } from '@anthropic-ai/claude-agent-sdk';
import { APPLE_FOLDERS_ENV } from './apple-folders.ts';
import type { SandboxBackendInfo } from './backends.ts';
import { getSandboxBackend, type SessionSandbox } from './session-sandbox.ts';
import { isSandboxForced, readSandboxSettings, SANDBOX_TEMP_ENV, type SandboxSettings } from './settings.ts';

export interface ClaudeSdkSandboxPlan {
  /** The SDK `sandbox` option, when Bash runs sandboxed. */
  sandbox?: SdkSandboxSettings;
  /** Leave out the Bash tool: the sandbox is on but the SDK cannot use it here. */
  disableBash: boolean;
  reason?: string;
  /** What the CLI's process gets for the `bwrap` that it finds: the `/tmp` of the commands (the cloud). */
  env?: Record<string, string>;
}

/** What the plan needs of the session's sandbox (`readable`: paths let through inside hidden folders, RUN-16). */
export interface ClaudeSdkSandboxSource {
  getEgressProxyPort: SessionSandbox['getEgressProxyPort'];
  pathPolicy(cwd: string): { writable: string[]; hidden: string[]; readable?: string[] };
  commandsTemp?: SessionSandbox['commandsTemp'];
  appleFolders?: SessionSandbox['appleFolders'];
}

export interface ClaudeSdkSandboxOptions {
  /**
   * Variables the CLI has that its Bash commands must not see (the cloud, RUN-16: the connection's credentials and
   * whatever the runner's command env rule denies). Each becomes a `credentials.envVars` deny entry.
   */
  deniedEnv?: readonly string[];
}

export async function planClaudeSdkSandbox(
  sandbox: ClaudeSdkSandboxSource,
  workingDirectories: string[],
  settings: SandboxSettings = readSandboxSettings(),
  backend?: SandboxBackendInfo,
  options: ClaudeSdkSandboxOptions = {},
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
  const readable = new Set<string>();
  for (const dir of workingDirectories.filter(Boolean)) {
    const policy = sandbox.pathPolicy(dir);
    policy.writable.forEach(p => writable.add(p));
    policy.hidden.forEach(p => hidden.add(p));
    policy.readable?.forEach(p => readable.add(p));
  }
  for (const p of writable) hidden.delete(p);
  for (const p of readable) hidden.delete(p);
  const temp = sandbox.commandsTemp?.();
  // On a company's Mac the program has a temp folder of its own, so its sandbox does not open the user's one for Apple's programs, as it does on a person's own Mac
  const apple = isSandboxForced() ? await sandbox.appleFolders?.() : null;
  apple?.paths.forEach(path => writable.add(path));
  const deniedEnv = [...new Set(options.deniedEnv ?? [])].filter(Boolean);
  return {
    disableBash: false,
    ...((temp || apple) && { env: { ...(temp && { [SANDBOX_TEMP_ENV]: temp }), ...(apple && { [APPLE_FOLDERS_ENV]: apple.suffix }) } }),
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: false,
      allowUnsandboxedCommands: false,
      network: {
        httpProxyPort: port,
        allowLocalBinding: true,
        // RUN-16: Git reaches the runner's credential socket, bound in (Linux's seccomp cannot allow one path only;
        // every other socket of the runner is in a hidden folder)
        ...(readable.size > 0 && isSandboxForced() ? { allowAllUnixSockets: true } : {}),
      },
      filesystem: {
        allowWrite: [...writable],
        denyRead: [...hidden],
        ...(readable.size > 0 ? { allowRead: [...readable] } : {}),
      },
      ...(deniedEnv.length > 0 ? { credentials: { envVars: deniedEnv.map(name => ({ name, mode: 'deny' as const })) } } : {}),
    },
  };
}
