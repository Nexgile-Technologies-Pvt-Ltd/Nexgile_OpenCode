/**
 * The program that hears notices of document systems and reads what is new (KNW-7), until somebody kills it (`news-killed.integration.ts`). Its clock goes faster than the one of the
 * machine, so that an hour is there in half a minute. It says the port under which it hears notices.
 */
import type { Clock } from '../../contracts/index.ts'
import { waitBy } from '../../clock/wait.ts'
import { DocumentSystems, type SystemConnection } from '../../connectors/document-systems/index.ts'
import { createSealer } from '../../content-checks/seal.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { AREA, KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { BaseKeeper } from '../../knowledge-bases/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { NoticeDoor, SourceKeeper, SourceRights } from '../index.ts'
import { arrivesAt, RUNTIME } from './there-world.ts'

export interface NewsProgram {
  url: string
  folder: string
  systems: string
  connections: Array<[string, SystemConnection]>
  /** `at` on the clock of the machine is `from` here, and from then on time goes `speed` times as fast. */
  time: { at: number; from: number; speed: number }
}
const { url, folder, systems: there, connections, time } = JSON.parse(process.env.READER!) as NewsProgram
const timeNow = () => time.from + (Date.now() - time.at) * time.speed
const clock: Clock = { now: () => new Date(timeNow()), waitUntil: (until, signal) => waitBy(() => Date.now(), new Date(time.at + (until.getTime() - time.from) / time.speed), signal) }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 6 })
const files = new Files({ store, keys: KEYS, clock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => console.error(error) })
const log = { info: () => {}, warn: (event: string, details: object) => console.error(JSON.stringify({ event, ...details })) }
const parts = { store, clock, files, areas: () => [AREA], isStopped: async () => false, log, heldMs: 400 * time.speed }
const keeper = new BaseKeeper(parts)
/** Every host is the server with the made-up systems. */
const toThere = (address: string | URL | Request, init: RequestInit = {}) => {
  const { host, pathname, search } = new URL(String(address))
  const headers = new Headers(init.headers)
  headers.set('x-fake-host', host)
  return fetch(`${there}${pathname}${search}`, { redirect: 'manual', ...init, headers })
}
const known = new Map(connections)
const systems = new DocumentSystems({ connectionOf: async (_area, name) => known.get(name) ?? null, fetch: toThere, now: () => clock.now() })
const sources = new SourceKeeper({
  ...parts, fetch: toThere, insideOf: () => ({ insideHosts: [], env: {} }), signInOf: async () => null, onChange: () => keeper.ring(),
  documents: { systems, rights: new SourceRights({ store, clock, systems, log }), sealer: createSealer(KEYS), origin: RUNTIME },
})
const arrive = arrivesAt(new NoticeDoor({ store, clock, isOn: (area) => area === AREA, ring: () => sources.ring(), log }))
const server = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  async fetch(request) {
    const { pathname, search } = new URL(request.url)
    const answer = await arrive({ url: `${RUNTIME}${pathname}${search}`, headers: Object.fromEntries(request.headers), body: await request.text() })
    return answer ? new Response(answer.body, { status: answer.status, headers: answer.type === '' ? {} : { 'content-type': answer.type } }) : new Response(null, { status: 404 })
  },
})
console.log(server.port)
await Promise.all([keeper.run(new AbortController().signal), sources.run(new AbortController().signal)])
