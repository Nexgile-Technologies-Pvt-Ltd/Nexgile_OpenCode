/** A program that reads websites, and the documents that they bring, until somebody kills it (`killed.integration.ts`, `killed-in-browser.integration.ts`). */
import { RemoteBoxes } from '../../box/index.ts'
import { systemClock } from '../../clock/index.ts'
import { Files, USUAL_FILE_RULES } from '../../files/index.ts'
import { AREA, KEYS } from '../../knowledge-bases/__tests__/world.ts'
import { BaseKeeper } from '../../knowledge-bases/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { Gates } from '../gates.ts'
import { SourceKeeper } from '../index.ts'
import { lookup } from './world.ts'

/** `boxes`: the service with the browsers in which it opens pages. */
const { url, folder, heldMs, boxes } = JSON.parse(process.env.READER!) as { url: string; folder: string; heldMs: number; boxes?: { address: string; key: string } }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 6 })
const files = new Files({ store, keys: KEYS, clock: systemClock, rulesOf: () => USUAL_FILE_RULES, onError: (error) => console.error(error) })
const log = { info: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })), warn: (event: string, details: object) => console.log(JSON.stringify({ event, ...details })) }
const parts = { store, clock: systemClock, files, areas: () => [AREA], isStopped: async () => false, log, heldMs }
const keeper = new BaseKeeper(parts)
const sources = new SourceKeeper({
  ...parts, fetch, insideOf: () => ({ insideHosts: ['.nordwind.test'], lookup, env: {} }), signInOf: async () => null, browsers: boxes ? { readers: new RemoteBoxes(boxes).readers, missing: async () => null } : null, onChange: () => keeper.ring(), site: { gates: new Gates(systemClock, 2), onceMoreAfterMs: 50, answerWithinMs: 5_000 },
})
console.log('{"event":"ready"}')
await Promise.all([keeper.run(new AbortController().signal), sources.run(new AbortController().signal)])
