/**
 * The part of the desktop app that lets the cloud use a folder (CLI-7), as a program of its own that the test kills: `bun computer-program.ts <address> <folder of the
 * app> <shared folder> <organisation>`, with the sign-in in COMPUTER_TOKEN. It shares the folder unless it did before, and says yes to every question.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { LocalFoldersState, ShareFoldersRequest } from '@nexgile/shared/local-folders'

interface App { start(): Promise<void>; state(): LocalFoldersState; share(request: ShareFoldersRequest): Promise<unknown>; answer(id: string, says: 'yes'): void }
/** Its sources belong to another program with its own settings of the compiler. */
const bridge = '../../../../packages/server-core/src/local-folders/bridge.ts'
const { LocalFolders } = (await import(bridge)) as { LocalFolders: new (options: Record<string, unknown>) => App }

const [address, dir, folder, orgId] = process.argv.slice(2) as [string, string, string, string]
const secretFile = join(dir, 'secret')
const local: App = new LocalFolders({
  dir, home: dirname(dir), clientName: 'desktop-test', places: () => [], isManagedOff: () => false, ruleOf: () => null,
  account: { address: () => address, token: async () => process.env.COMPUTER_TOKEN!, organisations: async () => [] },
  secret: { get: async () => (existsSync(secretFile) ? readFileSync(secretFile, 'utf8') : null), set: async (secret: string) => writeFileSync(secretFile, secret), delete: async () => rmSync(secretFile, { force: true }) },
  changed: (state: LocalFoldersState) => {
    for (const { id } of state.questions) queueMicrotask(() => local.answer(id, 'yes'))
    if (state.share?.line === 'open') console.log(`open ${state.share.id}`)
  },
  log: { info: () => {}, warn: (message: string) => console.error(message) },
  timing: { againMs: 20 },
})
await local.start()
if (!local.state().share) console.log(JSON.stringify(await local.share({ organisation: { id: orgId, name: 'Acme' }, folders: [{ path: folder, write: true }], mayRun: true, asksBeforeWrite: false, hours: 24 })))
