/**
 * The sandbox settings channels in the cloud (RUN-16 step 6): the runner answers `sandbox:getSettings`,
 * `sandbox:setSettings` and `sandbox:getStatus`, which the desktop answers in its main process
 * (`apps/electron/src/main/handlers/settings.ts`).
 *
 * In the forced mode (`NEXGILE_SANDBOX_REQUIRED=1`, the image's default) the settings read as it leaves them: on,
 * required and applied to MCP servers, the network never wider than `limited`, with `locked: true` and the locked
 * fields named, so Settings shows those switches disabled. A change to a locked field is refused with
 * `SandboxSettingsLockedError`'s message and nothing is stored; the network and the allow-list may change, and are
 * held within the workspace's list on read. A development runner started without the variable answers as the desktop
 * does, with `locked: false`.
 */
import { getSandboxSettings, setSandboxSettings } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getSandboxBackend, isSandboxForced, LOCKED_SANDBOX_FIELDS, resetSandboxBackendDetection, statusFor } from '@nexgile/shared/sandbox'
import type { RpcServer } from '@nexgile/server-core/transport'

export interface SandboxLockView {
  locked: boolean
  /** The fields a change may not touch (empty when not locked). */
  lockedFields: string[]
}

/** What every answer of the three channels carries. */
export function sandboxLockView(env: NodeJS.ProcessEnv = process.env): SandboxLockView {
  const locked = isSandboxForced(env)
  return { locked, lockedFields: locked ? [...LOCKED_SANDBOX_FIELDS] : [] }
}

export function registerSandboxHandlers(server: RpcServer): void {
  server.handle(RPC_CHANNELS.sandbox.GET_SETTINGS, () => ({ ...getSandboxSettings(), ...sandboxLockView() }))

  server.handle(RPC_CHANNELS.sandbox.SET_SETTINGS, (_ctx, patch: unknown) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid sandbox settings')
    // Refused for a locked field (SandboxSettingsLockedError), stored otherwise
    return { ...setSandboxSettings(patch as Record<string, unknown>), ...sandboxLockView() }
  })

  server.handle(RPC_CHANNELS.sandbox.GET_STATUS, async (_ctx, options?: { recheck?: boolean }) => {
    if (options?.recheck) resetSandboxBackendDetection()
    return { ...statusFor(getSandboxSettings(), await getSandboxBackend()), ...sandboxLockView() }
  })
}
