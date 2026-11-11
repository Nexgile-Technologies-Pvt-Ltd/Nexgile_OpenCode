/**
 * Office add-ins service (#71): owns the app-wide Office bridge, starts and stops it with the
 * setting, writes the manifests, and connects the agent's office_* tools to it.
 */

import { join } from 'node:path'
import type { OfficeBridgeState, OfficeHost, OfficeInstallResult } from '@nexgile/shared/office'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { getBundledAssetsDir } from '@nexgile/shared/utils'
import { setOfficeToolCallbacks } from '@nexgile/shared/agent'
import type { ISessionManager } from '../handlers/session-manager-interface'
import { OfficeBridge, type OfficeSessionHost } from './bridge'
import { installOfficeAddins, trustOfficeCertificate, uninstallOfficeAddins, writeOfficeManifests } from './install'

export { OfficeBridge, stripOfficeContext, readPptxForInsert, type OfficeSessionHost, type OfficeBridgeOptions } from './bridge'
export { ensureOfficeCertificates, CA_COMMON_NAME } from './certs'
export { buildOfficeManifest, officeManifestFileName, OFFICE_ADDIN_IDS } from './manifest'
export { installOfficeAddins, trustOfficeCertificate, trustCertificateCommand, writeOfficeManifests } from './install'
export { createCertificateDer, derToPem, newRsaKeyPair } from './x509'

interface ServiceDeps {
  sessionManager?: ISessionManager
  appVersion?: string
  log?: { info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void }
}

let deps: ServiceDeps = {}
let bridge: OfficeBridge | null = null
let lastError: string | undefined
let manifests: Record<OfficeHost, string> | undefined
let applying: Promise<void> = Promise.resolve()

export function officeDataDir(): string {
  return join(CONFIG_DIR, 'office-addins')
}

async function settings() {
  const { getOfficeAddinsSettings } = await import('@nexgile/shared/config/storage')
  return getOfficeAddinsSettings()
}

function sessionHost(sessionManager: ISessionManager): OfficeSessionHost {
  return {
    resolveWorkspaceId() {
      const workspaces = sessionManager.getWorkspaces()
      const wanted = currentWorkspaceSetting
      return (wanted && workspaces.find(w => w.id === wanted)?.id) || workspaces[0]?.id
    },
    async createSession(workspaceId, name) {
      const session = await sessionManager.createSession(workspaceId, { name })
      return { id: session.id }
    },
    async sendMessage(sessionId, text) {
      await sessionManager.sendMessage(sessionId, text)
    },
    async getSession(sessionId) {
      const session = await sessionManager.getSession(sessionId)
      return session ? { isProcessing: session.isProcessing, messages: session.messages } : null
    },
  }
}

let currentWorkspaceSetting: string | undefined

function getBridge(): OfficeBridge {
  if (!bridge) {
    bridge = new OfficeBridge({
      dataDir: officeDataDir(),
      assetsDir: getBundledAssetsDir('office-addin'),
      appVersion: deps.appVersion,
      sessions: deps.sessionManager ? sessionHost(deps.sessionManager) : undefined,
      log: deps.log,
    })
  }
  return bridge
}

/** Called once at startup with the app's services; starts the bridge when it is turned on. */
export function initOfficeAddins(serviceDeps: ServiceDeps): Promise<void> {
  deps = serviceDeps
  return applyOfficeSettings()
}

/** Starts, restarts or stops the bridge to match the saved settings. */
export function applyOfficeSettings(): Promise<void> {
  applying = applying.then(async () => {
    const s = await settings()
    currentWorkspaceSetting = s.workspaceId
    const b = getBridge()
    if (!s.enabled) {
      await b.stop()
      setOfficeToolCallbacks(undefined)
      lastError = undefined
      return
    }
    try {
      await b.start(s.port)
      manifests = writeOfficeManifests(join(officeDataDir(), 'manifests'), s.port, deps.appVersion)
      lastError = undefined
      setOfficeToolCallbacks({
        listDocuments: async () => b.listDocuments(),
        getContext: async documentId => b.getContext(documentId),
        runAction: request => b.runAction(request),
      })
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      setOfficeToolCallbacks(undefined)
      deps.log?.error('[office] could not start the bridge', error)
    }
  })
  return applying
}

export async function getOfficeState(): Promise<OfficeBridgeState> {
  await applying
  const s = await settings()
  const b = getBridge()
  const certs = b.certificates
  const pairing = b.running ? b.getPairingCode() : undefined
  return {
    settings: { enabled: s.enabled, port: s.port, workspaceId: s.workspaceId },
    running: b.running,
    error: lastError,
    url: b.url,
    pairingCode: pairing?.code,
    pairingExpiresAt: pairing?.expiresAt,
    certificate: certs ? { caPath: certs.caPath, fingerprint: certs.caFingerprint, expiresAt: certs.expiresAt } : undefined,
    manifests: b.running ? manifests : undefined,
    documents: b.listDocuments(),
    platform: process.platform,
    canInstall: process.platform === 'darwin' || process.platform === 'win32',
  }
}

export function newOfficePairingCode(): void {
  getBridge().newPairingCode()
}

export function disconnectOfficeDocument(documentId: string): boolean {
  return getBridge().disconnectDocument(documentId)
}

export function revokeOfficeClients(): void {
  getBridge().revokeAll()
}

export async function trustOfficeCertificateForUser(): Promise<OfficeInstallResult> {
  const certs = getBridge().certificates ?? getBridge().ensureCertificates()
  return trustOfficeCertificate(certs.caPath)
}

export async function installOfficeAddinsForUser(): Promise<OfficeInstallResult> {
  await applying
  if (!manifests) return { ok: false, message: 'Turn on Office add-ins first.' }
  return installOfficeAddins(manifests)
}

export async function uninstallOfficeAddinsForUser(): Promise<void> {
  await uninstallOfficeAddins()
}

/** Stops the bridge (app quit). */
export async function shutdownOfficeAddins(): Promise<void> {
  await bridge?.stop()
  setOfficeToolCallbacks(undefined)
}
