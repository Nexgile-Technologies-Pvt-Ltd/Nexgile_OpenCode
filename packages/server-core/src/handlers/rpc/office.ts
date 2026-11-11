/**
 * Settings → Office add-ins (#71): the local bridge the Excel and PowerPoint add-ins connect to.
 */

import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { OfficeBridgeSettings, OfficeBridgeState, OfficeHost, OfficeInstallResult } from '@nexgile/shared/office'
import type { HandlerDeps } from '../handler-deps'
import {
  applyOfficeSettings,
  disconnectOfficeDocument,
  getOfficeState,
  initOfficeAddins,
  installOfficeAddinsForUser,
  newOfficePairingCode,
  revokeOfficeClients,
  trustOfficeCertificateForUser,
} from '../../office'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.office.GET_STATE,
  RPC_CHANNELS.office.SET_SETTINGS,
  RPC_CHANNELS.office.NEW_PAIRING_CODE,
  RPC_CHANNELS.office.TRUST_CERTIFICATE,
  RPC_CHANNELS.office.INSTALL_ADDINS,
  RPC_CHANNELS.office.SHOW_MANIFEST,
  RPC_CHANNELS.office.DISCONNECT_DOCUMENT,
  RPC_CHANNELS.office.REVOKE_ALL,
] as const

export function registerOfficeHandlers(server: RpcServer, deps: HandlerDeps): void {
  // Start the bridge now if it is turned on (it keeps running for the whole app session).
  void initOfficeAddins({
    sessionManager: deps.sessionManager,
    appVersion: deps.platform.appVersion,
    log: deps.platform.logger,
  })

  server.handle(RPC_CHANNELS.office.GET_STATE, async (): Promise<OfficeBridgeState> => getOfficeState())

  server.handle(RPC_CHANNELS.office.SET_SETTINGS, async (_ctx, patch: Partial<OfficeBridgeSettings>): Promise<OfficeBridgeState> => {
    const next: Partial<OfficeBridgeSettings> = {}
    if (typeof patch?.enabled === 'boolean') next.enabled = patch.enabled
    if (patch?.port !== undefined) {
      const port = Number(patch.port)
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('The port must be a number from 1024 to 65535')
      next.port = port
    }
    if (patch && 'workspaceId' in patch) next.workspaceId = patch.workspaceId || undefined
    const { setOfficeAddinsSettings } = await import('@nexgile/shared/config/storage')
    setOfficeAddinsSettings(next)
    await applyOfficeSettings()
    return getOfficeState()
  })

  server.handle(RPC_CHANNELS.office.NEW_PAIRING_CODE, async (): Promise<OfficeBridgeState> => {
    newOfficePairingCode()
    return getOfficeState()
  })

  server.handle(RPC_CHANNELS.office.TRUST_CERTIFICATE, async (): Promise<OfficeInstallResult> => trustOfficeCertificateForUser())

  server.handle(RPC_CHANNELS.office.INSTALL_ADDINS, async (): Promise<OfficeInstallResult> => installOfficeAddinsForUser())

  server.handle(RPC_CHANNELS.office.SHOW_MANIFEST, async (_ctx, host: OfficeHost): Promise<void> => {
    const state = await getOfficeState()
    const path = state.manifests?.[host === 'powerpoint' ? 'powerpoint' : 'excel']
    if (!path) throw new Error('Turn on Office add-ins first')
    deps.platform.showItemInFolder?.(path)
  })

  server.handle(RPC_CHANNELS.office.DISCONNECT_DOCUMENT, async (_ctx, documentId: string): Promise<OfficeBridgeState> => {
    disconnectOfficeDocument(String(documentId))
    return getOfficeState()
  })

  server.handle(RPC_CHANNELS.office.REVOKE_ALL, async (): Promise<OfficeBridgeState> => {
    revokeOfficeClients()
    return getOfficeState()
  })
}
