/**
 * Office add-ins (#71): types shared by the desktop app's Office bridge (server-core), the
 * settings page (renderer) and the RPC layer.
 */

export type OfficeHost = 'excel' | 'powerpoint'

export const OFFICE_HOSTS: readonly OfficeHost[] = ['excel', 'powerpoint']

export const OFFICE_HOST_LABELS: Record<OfficeHost, string> = { excel: 'Excel', powerpoint: 'PowerPoint' }

/** A document (workbook or presentation) whose Nexgile add-in has connected. */
export interface OfficeBridgeDocument {
  id: string
  host: OfficeHost
  name: string
  /** The add-in polled in the last 40 seconds */
  connected: boolean
  lastSeenAt: number
  /** One line about what is selected, e.g. "Sheet1!A1:C5" or "Slide 2 of 8" */
  selection?: string
  contextUpdatedAt?: number
  /** Chat the user started from this document's task pane */
  sessionId?: string
}

export interface OfficeBridgeSettings {
  enabled: boolean
  port: number
  /** Workspace the task pane's chats are created in (default: the first workspace) */
  workspaceId?: string
}

export interface OfficeBridgeState {
  settings: OfficeBridgeSettings
  running: boolean
  /** Why the bridge could not start (port in use, …) */
  error?: string
  /** https://localhost:PORT while running */
  url?: string
  pairingCode?: string
  pairingExpiresAt?: number
  certificate?: {
    /** The local certificate authority to trust (PEM file) */
    caPath: string
    /** SHA-256 fingerprint of the CA, colon separated */
    fingerprint: string
    /** When the localhost certificate expires (it is renewed automatically) */
    expiresAt: number
  }
  /** Add-in manifests, one per Office app */
  manifests?: Record<OfficeHost, string>
  documents: OfficeBridgeDocument[]
  platform: string
  /** This OS supports trusting the certificate and sideloading the add-ins from the app */
  canInstall: boolean
}

export interface OfficeInstallResult {
  ok: boolean
  /** What was done, or the manual steps when it could not be done automatically */
  message: string
  /** Shell command to run by hand, when there is one */
  command?: string
}
