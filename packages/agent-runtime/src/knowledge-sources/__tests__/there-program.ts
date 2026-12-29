/** A program that reads document systems, and the documents that they bring, until somebody kills it (`there-killed.integration.ts`). */
import { systemClock } from '../../clock/index.ts'
import { DocumentSystems, type SystemConnection } from '../../connectors/document-systems/index.ts'
import { createSealer } from '../../content-checks/seal.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { AREA, KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { BaseKeeper } from '../../knowledge-bases/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { SourceKeeper, SourceRights } from '../index.ts'

const { url, folder, heldMs, systems: at, connections } = JSON.parse(process.env.READER!) as { url: string; folder: string; heldMs: number; systems: string; connections: Array<[string, SystemConnection]> }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 6 })
const files = new Files({ store, keys: KEYS, clock: systemClock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => console.error(error) })
const log = { info: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })), warn: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })) }
const parts = { store, clock: systemClock, files, areas: () => [AREA], isStopped: async () => false, log, heldMs }
const keeper = new BaseKeeper(parts)
/** Every host is the server with the made-up systems. */
const toThere = (address: string | URL | Request, init: RequestInit = {}) => {
  const { host, pathname, search } = new URL(String(address))
  const headers = new Headers(init.headers)
  headers.set('x-fake-host', host)
  return fetch(`${at}${pathname}${search}`, { redirect: 'manual', ...init, headers })
}
const known = new Map(connections)
const systems = new DocumentSystems({ connectionOf: async (_area, name) => known.get(name) ?? null, fetch: toThere, now: () => systemClock.now() })
const sources = new SourceKeeper({
  ...parts, fetch: toThere, insideOf: () => ({ insideHosts: [], env: {} }), signInOf: async () => null, onChange: () => keeper.ring(),
  documents: { systems, rights: new SourceRights({ store, clock: systemClock, systems, log }), sealer: createSealer(KEYS) },
})
console.log('{"event":"ready"}')
await Promise.all([keeper.run(new AbortController().signal), sources.run(new AbortController().signal)])
