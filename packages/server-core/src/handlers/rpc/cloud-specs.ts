/**
 * Settings → Account → Nexgile Cloud (HND-03, #435): the `cloudSpecs:*` channels, all local only. The cloud account of
 * this computer (`cloud/cloud-account.ts`) and each workspace's `nexgile-specs` source (`cloud/cloud-specs-source.ts`).
 * HND-05 (#470) adds `cloudAccount:listWorkspaces`, the cloud workspaces the account may open.
 *
 * Every change pushes `cloudSpecs:changed` (the workspace's id, or null for the account) and, when a workspace's
 * sources changed, `sources:changed`, so Settings, the sources list and Work items reload.
 */

import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { loadWorkspaceSources } from '@nexgile/shared/sources'
import type { CloudAccountSignInResult, CloudCodeSignIn, CloudGatewayToken, CloudSpecsSignInResult, CloudSpecsStatus, CloudTunnel, CloudTunnelTarget, CloudWorkspaceChoice, CloudWorkspaceList } from '@nexgile/shared/cloud/types'
import type { CloudMapAnswer, OwnMapAnswers, OwnMapCall } from '@nexgile/shared/cloud/company-map'
import type { CloudThreadsAnswer } from '@nexgile/shared/cloud/threads'
import type { Workspace } from '@nexgile/core/types'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { nexgileCloudAccount } from '../../cloud/cloud-account'
import type { DesktopOrgPlugins } from '../../cloud/desktop-org-plugins'
import { startCloudLibrarySkills, type CloudLibrarySkills } from '../../cloud/cloud-library-skills'
import { CloudMap } from '../../cloud/cloud-map'
import { OwnMap } from '../../cloud/own-map'
import { setMapQuestionsHost } from '@nexgile/shared/databases/offered'
import { CloudThreads } from '../../cloud/cloud-threads'
import { cloudSpecsService, type CloudSpecsService } from '../../cloud/cloud-specs-source'
import type { ChatsToCloud } from '../../chat-moves/to-cloud'
import type { ChatsToComputer } from '../../chat-moves/to-computer'
import type { AllWork } from '../../all-work/service'
import type { LocalFolders } from '../../local-folders/bridge'
import { makeAllWork, registerAllWorkHandlers } from './all-work'
import { makeChatsToCloud, registerChatToCloudHandlers } from './chat-to-cloud'
import { makeChatsToComputer, registerChatToComputerHandlers } from './chat-to-computer'
import { makeLocalFolders, registerLocalFoldersHandlers } from './local-folders'
import { startOrgPlugins } from './org-plugins'
import { DesktopCoworkSpecs } from '../../cloud/desktop-cowork-specs'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.cloudSpecs.GET_STATUS,
  RPC_CHANNELS.cloudSpecs.SIGN_IN,
  RPC_CHANNELS.cloudSpecs.CANCEL_SIGN_IN,
  RPC_CHANNELS.cloudSpecs.SIGN_OUT,
  RPC_CHANNELS.cloudSpecs.SIGN_OUT_ACCOUNT,
  RPC_CHANNELS.cloudSpecs.SET_ADDRESS,
  RPC_CHANNELS.cloudAccount.LIST_WORKSPACES,
  RPC_CHANNELS.cloudAccount.SIGN_IN,
  RPC_CHANNELS.cloudAccount.SIGN_IN_WITH_CODE,
  RPC_CHANNELS.cloudAccount.WAIT_FOR_CODE,
  RPC_CHANNELS.cloudAccount.OPEN_TUNNEL,
  RPC_CHANNELS.cloudAccount.COMPANY_MAP,
  RPC_CHANNELS.cloudAccount.ADD_WORKSPACE,
  RPC_CHANNELS.cloudAccount.GET_GATEWAY_TOKEN,
  RPC_CHANNELS.terminalProgram.CLOUD_THREADS,
  RPC_CHANNELS.terminalProgram.CLOUD_MAP,
] as const

/** As people call their system: the page on which they allow a program names it. */
const SYSTEMS: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

/** How long `cloudAccount:waitForCode` waits: shorter than a request of a client may take. */
const CODE_ANSWER_MS = 15_000

/** Called when a workspace signed in to the cloud (the work items outbox sends what waits). */
const signedInListeners = new Set<(workspaceId: string) => void>()

/** Work items hear of a workspace's sign-in here. */
export function onCloudSpecsSignedIn(listener: (workspaceId: string) => void): () => void {
  signedInListeners.add(listener)
  return () => signedInListeners.delete(listener)
}

/** Called when a workspace is signed out of the cloud (the work items outbox drops its entries). */
const signedOutListeners = new Set<(workspaceId: string) => void | Promise<void>>()

/** Work items (and later issues) hear of a workspace's sign-out here. */
export function onCloudSpecsSignedOut(listener: (workspaceId: string) => void | Promise<void>): () => void {
  signedOutListeners.add(listener)
  return () => signedOutListeners.delete(listener)
}

function workspaceIdOf(ctx: { workspaceId?: string | null }, value: unknown): string {
  const id = typeof value === 'string' && value ? value : ctx.workspaceId
  if (!id) throw new Error('No workspace given')
  return id
}

function addressOf(value: unknown): string {
  if (typeof value !== 'string') throw new Error('The cloud address must be text')
  if (value.length > 2048) throw new Error('The cloud address is too long')
  return value
}

/** Makes the process's account and service with the push and log wiring (once; later calls get the same). */
export function wireCloudSpecs(server: RpcServer, deps: HandlerDeps): { service: CloudSpecsService; toCloud: ChatsToCloud | null; toComputer: ChatsToComputer | null; allWork: AllWork | null; localFolders: LocalFolders | null; ownMap: OwnMap | null } {
  const logger = deps.platform.logger
  const log = { info: (message: string) => logger.info(message), warn: (message: string) => logger.warn(message) }
  const changed = (workspaceId: string | null) => pushTyped(server, RPC_CHANNELS.cloudSpecs.CHANGED, { to: 'all' }, workspaceId)
  let service: CloudSpecsService | null = null
  let library: CloudLibrarySkills | null = null
  let orgPlugins: DesktopOrgPlugins | null = null
  let coworkSpecs: DesktopCoworkSpecs | null = null
  let ownMap: OwnMap | null = null
  let toCloud: ChatsToCloud | null = null
  let allWork: AllWork | null = null
  let localFolders: LocalFolders | null = null
  const account = nexgileCloudAccount({
    log,
    userAgent: `nexgile/${deps.platform.appVersion} (${SYSTEMS[process.platform] ?? process.platform})`,
    // Signing the computer out signs every workspace's source of that address out with it
    onSignOut: async address => { await service?.signOutWorkspacesOf(address) },
    onChanged: () => {
      changed(null)
      coworkSpecs?.accountChanged()
      ownMap?.accountChanged()
      toCloud?.accountChanged()
      allWork?.accountChanged()
      localFolders?.accountChanged()
      orgPlugins?.accountChanged()
      // SAG-03: the Skills Library entries follow the account (its organisations, or none once signed out)
      void library?.accountChanged().catch(error => logger.warn(`[skills-library] ${error instanceof Error ? error.message : String(error)}`))
    },
  })
  // SAG-03, CTL-14: the desktop loads its organisations' Skills Library skills and holds their rules for plugins (a host with its own opts out)
  if (deps.skillsLibrary !== 'host') {
    library = startCloudLibrarySkills({ account, log })
    orgPlugins = startOrgPlugins(deps, account)
  }
  service = cloudSpecsService({
    account,
    log,
    sourcesChanged: workspaceId => {
      const workspace = getWorkspaceByNameOrId(workspaceId)
      if (workspace) pushTyped(server, RPC_CHANNELS.sources.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id, loadWorkspaceSources(workspace.rootPath))
      changed(workspaceId)
    },
    signedOut: async workspaceId => {
      for (const listener of signedOutListeners) {
        try {
          await listener(workspaceId)
        } catch (error) {
          logger.warn(`[cloud-account] ${workspaceId}: sign-out listener failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    },
  })
  // CWK-1: the desktop's chats have the specs of the folder's repository, once its person said so
  if (deps.coworkSpecs === 'account') {
    const own = service
    coworkSpecs = new DesktopCoworkSpecs({
      address: () => own.connectedAddress(),
      account,
      source: { isOn: (workspaceId, address) => own.isSourceOn(workspaceId, address), switchOff: workspaceId => own.turnSourceOff(workspaceId) },
      file: join(CONFIG_DIR, 'cowork-specs.json'),
      log,
    })
    deps.sessionManager.setCoworkSpecsHost?.(coworkSpecs)
  }
  // USE-2: the desktop's chats ask the company map, where an organisation of the person has one
  if (deps.companyMap === 'account') {
    const own = service
    const map = ownMap = new OwnMap({ address: () => own.connectedAddress(), account, log })
    setMapQuestionsHost(() => map.isOffered())
    map.onChanged(() => {
      setMapQuestionsHost(() => map.isOffered())
      changed(null)
    })
    deps.sessionManager.setMapQuestionsHost?.(map)
  }
  const connected = service
  toCloud = makeChatsToCloud(server, deps, account, () => connected.connectedAddress())
  const toComputer = toCloud && makeChatsToComputer(server, deps, account, () => connected.connectedAddress(), toCloud.offer)
  allWork = makeAllWork(server, deps, account, () => connected.connectedAddress())
  localFolders = makeLocalFolders(server, deps, account, () => connected.connectedAddress())
  return { service, toCloud, toComputer, allWork, localFolders, ownMap }
}

export function registerCloudSpecsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const { service, toCloud, toComputer, allWork, localFolders, ownMap } = wireCloudSpecs(server, deps)
  registerChatToCloudHandlers(server, toCloud)
  registerChatToComputerHandlers(server, toComputer)
  registerAllWorkHandlers(server, allWork)
  registerLocalFoldersHandlers(server, localFolders)
  // What was open to the cloud when the app was closed is open again, until its time is over
  void localFolders?.start()
  // What was on its way when the app was closed goes on, also before somebody opens the chat
  for (const moves of [toCloud, toComputer]) void moves?.start().catch(error => deps.platform.logger.warn(`[chat-move] ${error instanceof Error ? error.name : 'error'}`))
  // Before its chats are loaded the computer would have none to show
  if (allWork) void deps.sessionManager.waitForSessionsLoaded().then(() => allWork.start()).catch(error => deps.platform.logger.warn(`[all-work] ${error instanceof Error ? error.name : 'error'}`))

  server.handle(RPC_CHANNELS.cloudSpecs.GET_STATUS, async (ctx, workspaceId?: unknown): Promise<CloudSpecsStatus> =>
    service.getStatus(workspaceIdOf(ctx, workspaceId)))

  server.handle(RPC_CHANNELS.cloudSpecs.SIGN_IN, async (ctx, workspaceId: unknown, address: unknown): Promise<CloudSpecsSignInResult> => {
    const id = workspaceIdOf(ctx, workspaceId)
    const result = await service.signIn(id, addressOf(address))
    if (result.state === 'source_ready') {
      for (const listener of signedInListeners) {
        try {
          listener(id)
        } catch (error) {
          deps.platform.logger.warn(`[cloud-account] ${id}: sign-in listener failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    return result
  })

  server.handle(RPC_CHANNELS.cloudSpecs.CANCEL_SIGN_IN, async (ctx, workspaceId?: unknown): Promise<CloudSpecsStatus> => {
    service.account.cancelSignIn()
    return service.getStatus(workspaceIdOf(ctx, workspaceId))
  })

  server.handle(RPC_CHANNELS.cloudSpecs.SIGN_OUT, async (ctx, workspaceId?: unknown): Promise<CloudSpecsStatus> =>
    service.signOut(workspaceIdOf(ctx, workspaceId)))

  server.handle(RPC_CHANNELS.cloudSpecs.SIGN_OUT_ACCOUNT, async (ctx, workspaceId?: unknown): Promise<CloudSpecsStatus> =>
    service.signOutAccount(workspaceIdOf(ctx, workspaceId)))

  server.handle(RPC_CHANNELS.cloudSpecs.SET_ADDRESS, async (ctx, workspaceId: unknown, address: unknown): Promise<CloudSpecsStatus> => {
    const id = workspaceIdOf(ctx, workspaceId)
    const status = await service.setAddress(id, addressOf(address))
    pushTyped(server, RPC_CHANNELS.cloudSpecs.CHANGED, { to: 'all' }, null)
    return status
  })

  // HND-05: the cloud workspaces the account may open (Settings' Cloud workspaces row, the Add workspace step)
  server.handle(RPC_CHANNELS.cloudAccount.LIST_WORKSPACES, async (): Promise<CloudWorkspaceList> => service.listWorkspaces())

  server.handle(RPC_CHANNELS.cloudAccount.SIGN_IN, async (_ctx, options?: unknown): Promise<CloudAccountSignInResult> =>
    service.signInAccount({ again: (options as { again?: unknown } | undefined)?.again === true }))

  // CLI-1: the same account, for a computer without a browser. The answer to the second one waits, so that nobody has to ask again and again
  server.handle(RPC_CHANNELS.cloudAccount.SIGN_IN_WITH_CODE, async (_ctx, address?: unknown): Promise<CloudCodeSignIn> =>
    service.signInWithCode(address === undefined || address === null ? undefined : addressOf(address)))

  server.handle(RPC_CHANNELS.cloudAccount.WAIT_FOR_CODE, async (): Promise<CloudCodeSignIn> => service.codeSignIn(CODE_ANSWER_MS))

  server.handle(RPC_CHANNELS.cloudAccount.ADD_WORKSPACE, async (_ctx, choice: unknown): Promise<Workspace> =>
    service.addCloudWorkspace(cloudWorkspaceChoiceOf(choice)))

  // CLI-2: threads in the cloud from the terminal; the token stays here
  const threads = new CloudThreads({ account: service.account, clientName: 'terminal-cloud' })
  server.handle(RPC_CHANNELS.terminalProgram.CLOUD_THREADS, async (_ctx, call: unknown): Promise<CloudThreadsAnswer> => threads.call(call))
  // USE-2: a question to the company map from the terminal, in the same way
  const map = new CloudMap({ account: service.account, clientName: 'terminal-data' })
  server.handle(RPC_CHANNELS.terminalProgram.CLOUD_MAP, async (_ctx, call: unknown): Promise<CloudMapAnswer> => map.call(call))
  // USE-2: and for a window of the desktop app, whose chats keep no answer
  server.handle(RPC_CHANNELS.cloudAccount.COMPANY_MAP, async (_ctx, call: unknown): Promise<OwnMapAnswers[OwnMapCall['do']]> => {
    if (!ownMap) throw new Error('This app does not ask the company map')
    return ownMap.call(call)
  })
  // CLI-4: the `nexgile` program reaches a workspace with SSH; it gets the ticket of one connection, never the sign-in
  server.handle(RPC_CHANNELS.cloudAccount.OPEN_TUNNEL, async (_ctx, at: unknown, to: unknown): Promise<CloudTunnel> =>
    service.openTunnel(tunnelPlaceOf(at), tunnelTargetOf(to)))

  // The routed client asks on every connect and reconnect to a cloud workspace; the token is never logged
  server.handle(RPC_CHANNELS.cloudAccount.GET_GATEWAY_TOKEN, async (_ctx, apiUrl: unknown, options?: unknown): Promise<CloudGatewayToken> =>
    service.gatewayToken(addressOf(apiUrl), { fresh: (options as { fresh?: unknown } | undefined)?.fresh === true }))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function tunnelPlaceOf(value: unknown): { orgId: string; workspaceId: string } {
  const { orgId, workspaceId } = (value ?? {}) as Record<string, unknown>
  if (typeof orgId !== 'string' || typeof workspaceId !== 'string' || !UUID.test(orgId) || !UUID.test(workspaceId)) throw new Error('Invalid workspace')
  return { orgId, workspaceId }
}

/** Only its shape: what a key and a port may be the platform says. */
function tunnelTargetOf(value: unknown): CloudTunnelTarget {
  const { kind, key, isOwn, port } = (value ?? {}) as Record<string, unknown>
  if (kind === 'port' && Number.isInteger(port)) return { kind, port: port as number }
  if (kind === 'ssh' && typeof key === 'string' && key.length <= 2_000) return { kind, key, ...(isOwn === true && { isOwn }) }
  throw new Error('Invalid target')
}

/** The Open a cloud workspace step's choice, checked: ids are UUIDs, names are short text. */
export function cloudWorkspaceChoiceOf(value: unknown): CloudWorkspaceChoice {
  const v = (value ?? {}) as Record<string, unknown>
  const text = (key: string, max: number): string => {
    const raw = v[key]
    if (typeof raw !== 'string' || !raw.trim() || raw.length > max) throw new Error(`The cloud workspace's ${key} is missing or too long`)
    return raw.trim()
  }
  const id = (key: string): string => {
    const raw = text(key, 36)
    if (!UUID.test(raw)) throw new Error(`The cloud workspace's ${key} is not an id`)
    return raw.toLowerCase()
  }
  return { orgId: id('orgId'), orgName: text('orgName', 200), workspaceId: id('workspaceId'), name: text('name', 200) }
}
