/** A program that keeps the facts of the bases of a test in a Neo4j, until somebody kills it (`killed.integration.ts`). What the settings say stands in a file, as an area has them. */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { systemClock } from '../../../clock/index.ts'
import { FactGraphLines, type FactGraphSettings, graphPlace } from '../../../connectors/fact-graph/index.ts'
import { FolderObjects, openStore } from '../../../store/index.ts'
import type { FactGraphPlace } from '../place.ts'
import { FactGraphWriter } from '../writer.ts'

const { url, folder, area, file, password, heldMs } = JSON.parse(process.env.GRAPH_PROGRAM!) as { url: string; folder: string; area: string; file: string; password: string; heldMs: number }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 4 })
const all = (): FactGraphSettings[] => JSON.parse(readFileSync(file, 'utf8')) as FactGraphSettings[]
const lines = new FactGraphLines({ connectionOf: async (_area, name) => { const its = all().find(({ base }) => `facts-${base}` === name); return its ? { settings: its, secret: password } : null } })
const placeOf = (its: FactGraphSettings): FactGraphPlace => graphPlace(`facts-${its.base}`, its, (around, work) => lines.with({ areaId: area, connection: `facts-${its.base}`, ...around }, work))
const say = (event: string, details: object): void => console.log(JSON.stringify({ event, ...details }))

const writer = new FactGraphWriter({
  store, clock: systemClock, heldMs, countEveryMs: 200, log: { info: say, warn: say },
  areas: () => [area], isStopped: async () => false, isHeld: async () => false, mayLeave: async (_area, value) => value,
  places: { of: (_area, base) => { const its = all().find((one) => one.base === base); return its ? placeOf(its) : null }, all: () => new Map(all().map((its) => [its.base, placeOf(its)])) },
  // a file that is half written would be no settings at all
  taken: async (_area, { base }) => {
    const next = `${file}.${process.pid}`
    writeFileSync(next, JSON.stringify(all().filter((its) => its.base !== base)))
    renameSync(next, file)
  },
})
say('ready', {})
await writer.run(new AbortController().signal)
