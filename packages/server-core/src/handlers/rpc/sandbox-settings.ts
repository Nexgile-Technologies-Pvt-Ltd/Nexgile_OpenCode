/**
 * The sandbox of this computer's commands: its settings and whether it works. For the desktop app and the program for the terminal, which share
 * them; a cloud workspace has handlers of its own, where most of it is fixed (`apps/cloud-runner/src/handlers/sandbox.ts`).
 */
import { getSandboxSettings, setSandboxSettings } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'

export const HANDLED_CHANNELS = [RPC_CHANNELS.sandbox.GET_SETTINGS, RPC_CHANNELS.sandbox.SET_SETTINGS, RPC_CHANNELS.sandbox.GET_STATUS] as const

/** Commands read the settings from config.json before each run. */
export function registerSandboxSettingsHandlers(server: RpcServer): void {
  server.handle(RPC_CHANNELS.sandbox.GET_SETTINGS, async () => getSandboxSettings())

  server.handle(RPC_CHANNELS.sandbox.SET_SETTINGS, async (_ctx, patch: unknown) => {
    if (!patch || typeof patch !== 'object') throw new Error('Invalid sandbox settings')
    return setSandboxSettings(patch as Record<string, unknown>)
  })

  server.handle(RPC_CHANNELS.sandbox.GET_STATUS, async (_ctx, options?: { recheck?: boolean }) => {
    const { getSandboxBackend, resetSandboxBackendDetection, statusFor } = await import('@nexgile/shared/sandbox')
    if (options?.recheck) resetSandboxBackendDetection()
    return statusFor(getSandboxSettings(), await getSandboxBackend())
  })
}
