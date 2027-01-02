/**
 * Nexgile Cloud in a workspace (HND-03, issue #435, step 3): the `cloudSpecs:*` channels behind Settings → Account →
 * Nexgile Cloud.
 *
 * - `getStatus(workspaceId)`: the address in force (Settings field over NEXGILE_CLOUD_URL), the computer's cloud
 *   account, this workspace's `nexgile-specs` source and its state (`signed_in`, `needs_sign_in`, `blocked`,
 *   `unreachable`), the signed-in person and organisations (`whoami`, cached 10 minutes) and the local workspaces that
 *   use the cloud.
 * - `signIn(workspaceId, address)`: the organisation's MCP allow-list first (a source it blocks is never made:
 *   `blocked`), then the cloud account's sign-in (skipped when it is signed in to that address), then the source
 *   `nexgile-specs` is made or reused (`<address>/mcp`, OAuth with the known client `nexgile-desktop-cloud`, scopes
 *   `specs:read specs:write`) and turned on, and the answer is `source_ready`: the renderer then runs the client-side
 *   `performOAuth` for it, whose consent the account's grant already covers (no second page).
 * - `signOut(workspaceId)`: revokes the source's refresh token at the server (RFC 7009), deletes its credential and
 *   turns it off (kept, so signing in again keeps its settings), then the work items outbox drops the workspace.
 * - `signOutAccount()`: the cloud account's own sign-out, which signs every workspace's source out with it.
 * - `listWorkspaces()` (HND-05): the cloud workspaces the account may open at the address in force;
 *   `signInAccount()`, `gatewayToken(apiUrl)` and `addCloudWorkspace(choice)` serve the Open a cloud workspace step
 *   and the routed client.
 *
 * Nothing here holds a token; logs say `[cloud-account]` with the address and workspace, never a token.
 */
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { addWorkspace, getCloudSettings, setCloudSettings, getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { generateUniqueSlug } from '@nexgile/shared/utils'
import type { Workspace } from '@nexgile/core/types'
import {
  cloudMcpUrl,
  NEXGILE_CLOUD_SPECS_SCOPES,
  NEXGILE_DESKTOP_CLOUD_CLIENT_ID,
  NEXGILE_SPECS_SOURCE_SLUG,
  parseCloudAddress,
  resolveCloudAddress,
} from '@nexgile/shared/cloud/config'
import {
  createSource,
  getSourceCredentialManager,
  isSourceUsable,
  loadSource,
  loadSourceConfig,
  saveSourceConfig,
  type LoadedSource,
} from '@nexgile/shared/sources'
import { mcpSourceIdentity } from '@nexgile/shared/sources/managed-mcp'
import { getRuntimeManagedSettings } from '@nexgile/shared/managed-settings/runtime'
import { mcpServerNotAllowedMessage } from '@nexgile/shared/managed-settings/match'
import type {
  CloudAccountSignInResult,
  CloudCodeSignIn,
  CloudGatewayToken,
  CloudSpecsSignInResult,
  CloudSpecsSourceState,
  CloudSpecsStatus,
  CloudTunnel,
  CloudTunnelTarget,
  CloudWorkspaceChoice,
  CloudWorkspaceList,
} from '@nexgile/shared/cloud/types'
import { CodedError } from '@nexgile/shared/protocol'
import { CloudNotSignedInError, isCloudAway, isCloudUnreachable, nexgileCloudAccount, type NexgileCloudAccount } from './cloud-account'

export type { CloudSpecsSignInResult, CloudSpecsSourceState, CloudSpecsStatus }

export interface CloudSpecsDeps {
  account?: NexgileCloudAccount
  env?: Record<string, string | undefined>
  /** The organisation's MCP allow-list: the refusal for a server, or null when it may run. */
  notAllowed?: (identity: ReturnType<typeof mcpSourceIdentity>) => string | null
  /** A workspace's sources changed (Settings, the sources list and Work items reload). */
  sourcesChanged?: (workspaceId: string) => void
  /** A workspace was signed out of the cloud: the work items outbox drops its entries. */
  signedOut?: (workspaceId: string) => void | Promise<void>
  log?: { info(message: string): void; warn(message: string): void }
}

/** The organisation's allow-list refuses this source (the message says so), or null. */
function defaultNotAllowed(identity: ReturnType<typeof mcpSourceIdentity>): string | null {
  return mcpServerNotAllowedMessage(getRuntimeManagedSettings(), identity)
}

/** What the allow-list matches for the source a sign-in would make. */
export function cloudSpecsIdentity(address: string): ReturnType<typeof mcpSourceIdentity> {
  return mcpSourceIdentity({ config: { slug: NEXGILE_SPECS_SOURCE_SLUG, name: 'Nexgile Specs', mcp: { transport: 'http', url: cloudMcpUrl(address) } } })
}

/** True when `source` is the Nexgile Specs source of `address`. */
export function isCloudSpecsSourceOf(source: LoadedSource | null | undefined, address: string): source is LoadedSource {
  return !!source && source.config.type === 'mcp' && source.config.mcp?.url === cloudMcpUrl(address)
}

export class CloudSpecsService {
  constructor(private readonly deps: CloudSpecsDeps = {}) {}

  get account(): NexgileCloudAccount {
    return this.deps.account ?? nexgileCloudAccount()
  }

  private get env(): Record<string, string | undefined> {
    return this.deps.env ?? process.env
  }

  private log(level: 'info' | 'warn', message: string): void {
    this.deps.log?.[level](`[cloud-account] ${message}`)
  }

  private notAllowed(address: string): string | null {
    return (this.deps.notAllowed ?? defaultNotAllowed)(cloudSpecsIdentity(address))
  }

  private root(workspaceId: string): { id: string; name: string; rootPath: string } {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return { id: workspace.id, name: workspace.name, rootPath: workspace.rootPath }
  }

  /** The address in force and where it comes from. */
  resolvedAddress() {
    return resolveCloudAddress({ settings: getCloudSettings().address, env: this.env })
  }

  /** The address in force when this computer is signed in to it and the organisation's MCP allow-list has it (CWK-1). */
  connectedAddress(): string | null {
    const { address } = this.resolvedAddress()
    return address && this.account.isSignedInTo(address) && !this.notAllowed(address) ? address : null
  }

  /** Whether the workspace's own Nexgile Specs source is for `address` and turned on. */
  isSourceOn(workspaceId: string, address: string): boolean {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    const source = workspace && loadSource(workspace.rootPath, NEXGILE_SPECS_SOURCE_SLUG)
    return isCloudSpecsSourceOf(source, address) && source.config.enabled
  }

  /** Turns the workspace's own source off and keeps its sign-in. */
  turnSourceOff(workspaceId: string): void {
    const { id, rootPath } = this.root(workspaceId)
    const config = loadSourceConfig(rootPath, NEXGILE_SPECS_SOURCE_SLUG)
    if (!config?.enabled) return
    saveSourceConfig(rootPath, { ...config, enabled: false, updatedAt: Date.now() })
    this.deps.sourcesChanged?.(id)
  }

  /** The state of a workspace's Specs source (without asking the cloud). */
  sourceState(source: LoadedSource, address: string | null): CloudSpecsSourceState {
    const url = source.config.mcp?.url
    const sourceAddress = address ?? (url ? url.replace(/\/mcp$/, '') : null)
    if (sourceAddress && this.notAllowed(sourceAddress)) return 'blocked'
    return isSourceUsable(source) ? 'signed_in' : 'needs_sign_in'
  }

  async getStatus(workspaceId: string): Promise<CloudSpecsStatus> {
    const workspace = this.root(workspaceId)
    const resolved = this.resolvedAddress()
    const accountStatus = this.account.status()
    const address = resolved.address
    const source = loadSource(workspace.rootPath, NEXGILE_SPECS_SOURCE_SLUG)
    const status: CloudSpecsStatus = {
      address,
      addressFrom: resolved.source,
      ...(resolved.environment ? { environmentAddress: resolved.environment } : {}),
      ...(resolved.problem ? { addressProblem: resolved.problem.message } : {}),
      account: { address: accountStatus.address, signedIn: accountStatus.signedIn, needsSignIn: accountStatus.needsSignIn, signInPending: accountStatus.signInPending },
      ...(source ? { source: { slug: source.config.slug, state: this.sourceState(source, address), enabled: source.config.enabled } } : {}),
      workspaces: address ? this.workspacesUsing(address, workspace.id) : [],
    }
    const refusal = address ? this.notAllowed(address) : null
    if (refusal) status.blocked = refusal
    if (address && accountStatus.signedIn && accountStatus.address === address) {
      try {
        // The workspace's source is on but refused (its last call got 401): ask whether the account was refused too,
        // as when the grant was revoked on the Connected apps page, instead of showing the profile kept 10 minutes
        const fresh = status.source?.enabled === true && status.source.state === 'needs_sign_in'
        const me = await this.account.getProfile(address, { fresh })
        if (me) status.me = me
      } catch (error) {
        if (!isCloudUnreachable(error)) throw error
        status.unreachable = error instanceof Error ? error.message : String(error)
        if (accountStatus.profile) status.me = accountStatus.profile
        if (status.source?.state === 'signed_in') status.source.state = 'unreachable'
      }
    }
    // The account was refused meanwhile (revoked on the Connected apps page): the source needs a sign-in too
    const after = this.account.status()
    status.account = { address: after.address, signedIn: after.signedIn, needsSignIn: after.needsSignIn, signInPending: after.signInPending }
    return status
  }

  /** The local workspaces with a Specs source of `address`. */
  workspacesUsing(address: string, currentId?: string): CloudSpecsStatus['workspaces'] {
    const out: CloudSpecsStatus['workspaces'] = []
    for (const workspace of getWorkspaces()) {
      const source = loadSource(workspace.rootPath, NEXGILE_SPECS_SOURCE_SLUG)
      if (!isCloudSpecsSourceOf(source, address)) continue
      out.push({ id: workspace.id, name: workspace.name, signedIn: isSourceUsable(source), current: workspace.id === currentId })
    }
    return out
  }

  /**
   * Signs this workspace in: the allow-list, the cloud account (one consent page), then the source. The answer
   * `source_ready` tells the renderer to run the source's own sign-in (`performOAuth`).
   */
  async signIn(workspaceId: string, rawAddress: string): Promise<CloudSpecsSignInResult> {
    const workspace = this.root(workspaceId)
    const parsed = parseCloudAddress(rawAddress)
    if (!parsed.ok) return { state: 'cancelled', message: parsed.message }
    const address = parsed.address
    const refusal = this.notAllowed(address)
    if (refusal) {
      this.log('warn', `${workspace.id}: sign-in to ${address} blocked by the organisation's MCP allow-list`)
      return { state: 'blocked', message: refusal }
    }
    // The Settings field keeps what was typed when it is not the environment's or default address
    const resolved = this.resolvedAddress()
    if (resolved.address !== address || resolved.source === 'settings') {
      const env = resolveCloudAddress({ env: this.env })
      setCloudSettings({ address: env.address === address ? '' : address })
    }

    const account = await this.account.signIn(address)
    if (account.state !== 'signed_in') {
      this.log('info', `${workspace.id}: cloud account sign-in to ${address} ended ${account.state}`)
      return { state: account.state, ...(account.message ? { message: account.message } : {}) }
    }

    const existing = loadSourceConfig(workspace.rootPath, NEXGILE_SPECS_SOURCE_SLUG)
    const mcp = {
      transport: 'http' as const,
      url: cloudMcpUrl(address),
      authType: 'oauth' as const,
      scopes: [...NEXGILE_CLOUD_SPECS_SCOPES],
      oauthClientId: NEXGILE_DESKTOP_CLOUD_CLIENT_ID,
    }
    if (existing) {
      const changedAddress = existing.mcp?.url !== mcp.url
      saveSourceConfig(workspace.rootPath, {
        ...existing,
        type: 'mcp',
        enabled: true,
        mcp: { ...(existing.mcp ?? {}), ...mcp },
        ...(changedAddress ? { isAuthenticated: false, connectionStatus: 'needs_auth' as const } : {}),
        updatedAt: Date.now(),
      })
      if (changedAddress) {
        const reloaded = loadSource(workspace.rootPath, NEXGILE_SPECS_SOURCE_SLUG)
        if (reloaded) await getSourceCredentialManager().delete(reloaded)
      }
    } else {
      const created = await createSource(workspace.rootPath, {
        name: 'Nexgile Specs',
        provider: 'nexgile',
        type: 'mcp',
        enabled: true,
        icon: '🗂️',
        mcp,
      })
      if (created.slug !== NEXGILE_SPECS_SOURCE_SLUG) {
        // Another source already took the name's slug: nothing else may hold `nexgile-specs`
        throw new Error(`The workspace already has a source named "${created.slug}"; remove it and sign in again.`)
      }
    }
    this.deps.sourcesChanged?.(workspace.id)
    this.log('info', `${workspace.id}: ${NEXGILE_SPECS_SOURCE_SLUG} ready for ${address}`)
    return { state: 'source_ready', sourceSlug: NEXGILE_SPECS_SOURCE_SLUG }
  }

  /** Signs one workspace's source out: revoked at the server, credential deleted, source turned off (kept). */
  async signOut(workspaceId: string): Promise<CloudSpecsStatus> {
    const workspace = this.root(workspaceId)
    await this.signOutSource(workspace.id, workspace.rootPath)
    return this.getStatus(workspace.id)
  }

  private async signOutSource(workspaceId: string, rootPath: string): Promise<void> {
    const source = loadSource(rootPath, NEXGILE_SPECS_SOURCE_SLUG)
    if (source) {
      const manager = getSourceCredentialManager()
      const revoked = await manager.revokeAtServer(source)
      await manager.delete(source)
      const config = loadSourceConfig(rootPath, NEXGILE_SPECS_SOURCE_SLUG)
      if (config) {
        saveSourceConfig(rootPath, { ...config, enabled: false, isAuthenticated: false, connectionStatus: 'needs_auth', connectionError: undefined, updatedAt: Date.now() })
      }
      this.log('info', `${workspaceId}: ${NEXGILE_SPECS_SOURCE_SLUG} signed out${revoked ? ' and revoked at the server' : ''}`)
      this.deps.sourcesChanged?.(workspaceId)
    }
    await this.deps.signedOut?.(workspaceId)
  }

  /** Signs every workspace's source of `address` out (the cloud account's sign-out calls it). */
  async signOutWorkspacesOf(address: string): Promise<void> {
    for (const workspace of getWorkspaces()) {
      const source = loadSource(workspace.rootPath, NEXGILE_SPECS_SOURCE_SLUG)
      if (isCloudSpecsSourceOf(source, address)) await this.signOutSource(workspace.id, workspace.rootPath)
    }
  }

  /** Signs this computer out of Nexgile Cloud: the account and every workspace's source. */
  async signOutAccount(workspaceId: string): Promise<CloudSpecsStatus> {
    await this.account.signOut()
    return this.getStatus(workspaceId)
  }

  /** Saves the Cloud address typed in Settings (empty: the environment's applies). */
  setAddress(workspaceId: string, address: string): Promise<CloudSpecsStatus> {
    setCloudSettings({ address })
    return this.getStatus(workspaceId)
  }

  /**
   * The cloud workspaces the computer's account may open at the address in force (HND-05, `cloudAccount:listWorkspaces`):
   * `no_address` without a usable address, `needs_sign_in` when the account is not signed in to it (or its grant
   * predates cloud workspaces), otherwise the account's list.
   */
  async listWorkspaces(): Promise<CloudWorkspaceList> {
    const resolved = this.resolvedAddress()
    const address = resolved.address
    if (!address) return { state: 'no_address', address: null, ...(resolved.problem ? { message: resolved.problem.message } : {}) }
    const account = this.account.status()
    if (!account.signedIn || account.address !== address) return { state: 'needs_sign_in', address }
    return this.account.listWorkspaces(address)
  }

  /** A ticket for SSH into a workspace of the address in force, or for one of its ports (CLI-4, `cloudAccount:openTunnel`). */
  async openTunnel(at: { orgId: string; workspaceId: string }, to: CloudTunnelTarget): Promise<CloudTunnel> {
    const { address, problem } = this.resolvedAddress()
    if (!address) return { state: 'no_address', address: null, ...(problem ? { message: problem.message } : {}) }
    const account = this.account.status()
    if (!account.signedIn || account.address !== address) return { state: 'needs_sign_in', address }
    return this.account.openTunnel(address, at, to)
  }

  /**
   * The account's own sign-in at the address in force, with no workspace source (HND-05: the Open a cloud workspace
   * step). One consent page in the browser, as Settings' sign-in.
   */
  async signInAccount({ again = false }: { again?: boolean } = {}): Promise<CloudAccountSignInResult> {
    const resolved = this.resolvedAddress()
    if (!resolved.address) return { state: 'no_address', ...(resolved.problem ? { message: resolved.problem.message } : {}) }
    const result = await this.account.signIn(resolved.address, { again })
    this.log('info', `cloud account sign-in to ${resolved.address} for cloud workspaces ended ${result.state}`)
    return result
  }

  /**
   * The account's sign-in with a code (CLI-1), at `address` or at the one in force. An address that is named becomes the one in force once the
   * sign-in is there: one that was typed wrong, or whose sign-in was refused, takes nothing away.
   */
  async signInWithCode(typed?: string): Promise<CloudCodeSignIn> {
    let address: string | null
    if (typed?.trim()) {
      const parsed = parseCloudAddress(typed)
      if (!parsed.ok) return { state: 'no_address', address: null, message: parsed.message }
      address = parsed.address
    } else {
      const resolved = this.resolvedAddress()
      address = resolved.address
      if (!address) return { state: 'no_address', address: null, ...(resolved.problem ? { message: resolved.problem.message } : {}) }
    }
    return this.keepAddressOf(await this.account.signInWithCode(address))
  }

  async codeSignIn(waitMs: number): Promise<CloudCodeSignIn> {
    return this.keepAddressOf(await this.account.codeSignIn(waitMs))
  }

  private keepAddressOf(result: CloudCodeSignIn): CloudCodeSignIn {
    if (result.state === 'signed_in' && this.resolvedAddress().address !== result.address) {
      setCloudSettings({ address: resolveCloudAddress({ env: this.env }).address === result.address ? '' : result.address })
    }
    return result
  }

  /**
   * A gateway token for a cloud workspace of `apiUrl` (HND-05): only for the address the account is signed in to, which
   * must still be the one in force; otherwise the person signs in again (CloudNotSignedInError). When the cloud cannot
   * answer now, the error says so (`data.isAway`): the window then connects again by itself and asks for no sign-in.
   */
  async gatewayToken(apiUrl: string, options: { fresh?: boolean } = {}): Promise<CloudGatewayToken> {
    const address = this.resolvedAddress().address
    if (!address || address !== apiUrl) {
      this.deps.log?.warn(`[cloud-workspace] no gateway token for ${apiUrl}: Nexgile Cloud is set to ${address ?? 'no address'}`)
      throw new CloudNotSignedInError(`This cloud workspace is at ${apiUrl}, and Nexgile Cloud is set to ${address ?? 'no address'}. Change the Cloud address in Settings to open it.`)
    }
    // One line per connect of a cloud workspace window (`fresh` after the gateway ended a session with 4106), never the token
    try {
      const token = await this.account.getGatewayToken(address, options)
      this.deps.log?.info(`[cloud-workspace] gateway token for ${address}${options.fresh ? ' (renewed after 4106)' : ''}, ends ${new Date(token.expiresAt).toISOString()}`)
      return token
    } catch (error) {
      const isAway = isCloudAway(error)
      this.deps.log?.warn(`[cloud-workspace] no gateway token for ${address}: ${isAway ? 'the cloud cannot be reached' : error instanceof Error ? error.name : 'error'}`)
      throw isAway ? new CodedError('HANDLER_ERROR', `Could not reach Nexgile Cloud at ${address}.`, { isAway }) : error
    }
  }

  /**
   * Adds a cloud workspace to this computer's list (HND-05): a local entry with `cloud` (the address in force, the
   * organisation and the workspace) and an empty folder of its own under the app's workspaces folder, which keeps
   * only this computer's view settings. The same cloud workspace twice gives the entry it already has.
   */
  addCloudWorkspace(choice: CloudWorkspaceChoice): Workspace {
    const address = this.resolvedAddress().address
    if (!address) throw new Error('Set the Cloud address in Settings first.')
    const existing = getWorkspaces().find(w => w.cloud?.apiUrl === address && w.cloud.workspaceId === choice.workspaceId)
    if (existing) return existing
    const parent = join(CONFIG_DIR, 'workspaces')
    // Neither another workspace's slug nor a folder already there (a removed workspace's is kept)
    const taken = new Set([...getWorkspaces().map(w => w.slug), ...(existsSync(parent) ? readdirSync(parent) : [])])
    const slug = generateUniqueSlug(choice.name, taken, 'cloud-workspace')
    const rootPath = join(parent, slug)
    mkdirSync(rootPath, { recursive: true, mode: 0o700 })
    const workspace = addWorkspace({
      name: choice.name,
      rootPath,
      cloud: { apiUrl: address, orgId: choice.orgId, orgName: choice.orgName, workspaceId: choice.workspaceId },
    })
    this.log('info', `cloud workspace ${choice.workspaceId} of ${address} added as ${workspace.id}`)
    return workspace
  }
}

let service: CloudSpecsService | null = null

/** The process's service; `deps` apply when it is first made (the RPC registration makes it). */
export function cloudSpecsService(deps?: CloudSpecsDeps): CloudSpecsService {
  service ??= new CloudSpecsService(deps)
  return service
}

/** Tests: replace the service. */
export function setCloudSpecsServiceForTests(next: CloudSpecsService | null): void {
  service = next
}
