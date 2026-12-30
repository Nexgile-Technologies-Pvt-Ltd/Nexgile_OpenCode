/** A program that fills the index of a knowledge base in a made-up store until somebody kills it (`own-index-killed.integration.ts`). */
import { systemClock } from '../../clock/index.ts'
import { MadeUpOwn, ownAt, placesOf } from '../../search/__tests__/made-up-own.ts'
import { OwnIndexWriter } from '../../search/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { type AtGoogle, filesPlace } from './files-at-google.ts'
import { type InDatabase, placeIn } from './in-databases.ts'
import { AREA } from './world.ts'

/** `google`: in place of `at`, for a store that keeps whole files. `database`: in place of it, for a database of the company. */
const { url, folder, heldMs, at, google, database, base } = JSON.parse(process.env.WRITER!) as { url: string; folder: string; heldMs: number; at: string; google?: AtGoogle; database?: InDatabase; base: string }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 4 })
const log = { info: () => {}, warn: (event: string, details: object) => console.error(JSON.stringify({ event, ...details })) }
const writer = new OwnIndexWriter({ store, clock: systemClock, places: placesOf(new Map([[base, google ? filesPlace(google, AREA).place : database ? placeIn(database, AREA).place : new MadeUpOwn().place({}, ownAt(at))]])), areas: () => [AREA], isStopped: async () => false, isHeld: async () => false, mayLeave: async (_, value) => value, log, heldMs })
console.log('ready')
const everySoOften = setInterval(() => writer.ring(), 100)
await writer.run(new AbortController().signal)
clearInterval(everySoOften)
