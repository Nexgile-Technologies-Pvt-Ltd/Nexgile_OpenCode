/**
 * Folders of this computer that the person's own chats in the cloud may use (CLI-7, docs/desktop/share-a-folder.md): the `localFolders:*` channels, all local
 * only. The work is in `local-folders/bridge.ts`; here it gets this computer's cloud account, its rules, its store for secrets and its windows.
 *
 * Only the desktop app has it (`deps.localFolders`): on every other server the channels are there and offer nothing.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { type FolderCall, type FolderPlaces, type LocalFoldersState, NO_LOCAL_FOLDERS, type ShareFoldersResult } from '@nexgile/shared/local-folders'
import { getManagedSettings, onManagedSettingsChanged } from '@nexgile/shared/managed-settings'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { sensitivePaths } from '@nexgile/shared/sandbox'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { NexgileCloudAccount } from '../../cloud/cloud-account'
import { LocalFolders } from '../../local-folders/bridge'
import { programPlaces } from '../../local-folders/paths'
import { ruleOf } from '../../local-folders/rules'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.localFolders.GET_STATE,
  RPC_CHANNELS.localFolders.GET_CALLS,
  RPC_CHANNELS.localFolders.GET_PLACES,
  RPC_CHANNELS.localFolders.LOOK,
  RPC_CHANNELS.localFolders.SHARE,
  RPC_CHANNELS.localFolders.STOP,
  RPC_CHANNELS.localFolders.ANSWER,
] as const

const Path = z.string().min(1).max(4_096)
const Request = z.strictObject({
  organisation: z.strictObject({ id: z.uuid(), name: z.string().max(500) }),
  folders: z.array(z.strictObject({ path: Path, write: z.boolean() })).max(100),
  mayRun: z.boolean(),
  asksBeforeWrite: z.boolean(),
  hours: z.number().positive().max(30 * 24),
})

const SECRET = { type: 'computer_line' as const }

/** With the account of `cloud-specs.ts`: there is one for the whole program. */
export function makeLocalFolders(server: RpcServer, deps: HandlerDeps, account: Pick<NexgileCloudAccount, 'getApiToken' | 'getProfile'>, address: () => string | null): LocalFolders | null {
  const program = deps.localFolders
  if (!program) return null
  const { logger, appVersion } = deps.platform
  const folders = new LocalFolders({
    dir: join(CONFIG_DIR, 'local-folders'),
    account: { address, token: at => account.getApiToken(at), organisations: async at => (await account.getProfile(at))?.organisations ?? null },
    secret: {
      get: async () => (await getCredentialManager().get(SECRET))?.value ?? null,
      set: value => getCredentialManager().set(SECRET, { value }),
      delete: async () => { await getCredentialManager().delete(SECRET) },
    },
    places: () => [...sensitivePaths(homedir(), process.platform, CONFIG_DIR), ...programPlaces(homedir(), process.platform)],
    ruleOf,
    isManagedOff: () => getManagedSettings().allowCloudFolders === false,
    changed: state => {
      pushTyped(server, RPC_CHANNELS.localFolders.CHANGED, { to: 'all' }, state)
      program.changed(state)
    },
    clientName: `nexgile/${appVersion}`,
    log: { info: message => logger.info(message), warn: message => logger.warn(message) },
  })
  onManagedSettingsChanged(() => folders.rulesChanged())
  program.made(folders)
  return folders
}

export function registerLocalFoldersHandlers(server: RpcServer, folders: LocalFolders | null): void {
  server.handle(RPC_CHANNELS.localFolders.GET_STATE, async (): Promise<LocalFoldersState> => folders?.state() ?? NO_LOCAL_FOLDERS)
  server.handle(RPC_CHANNELS.localFolders.GET_CALLS, async (): Promise<FolderCall[]> => folders?.allCalls() ?? [])
  server.handle(RPC_CHANNELS.localFolders.GET_PLACES, async (): Promise<FolderPlaces> => (await folders?.places()) ?? { state: 'signed_out' })
  server.handle(RPC_CHANNELS.localFolders.LOOK, async (_ctx, path: unknown) => (await folders?.look(Path.parse(path))) ?? { why: 'failed' as const })
  server.handle(RPC_CHANNELS.localFolders.SHARE, async (_ctx, request: unknown): Promise<ShareFoldersResult> => (await folders?.share(Request.parse(request))) ?? { ok: false, why: 'failed' })
  server.handle(RPC_CHANNELS.localFolders.STOP, async () => { await folders?.stop() })
  server.handle(RPC_CHANNELS.localFolders.ANSWER, async (_ctx, id: unknown, says: unknown) => folders?.answer(z.string().max(200).parse(id), z.enum(['yes', 'no']).parse(says)))
}
