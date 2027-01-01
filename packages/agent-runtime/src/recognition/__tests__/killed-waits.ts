/** A program that reads the pages for which runs wait until it is killed, as `waits-killed.integration.ts` starts it. The run hears of it in a table, once for each signal, as the engine keeps it. */
import { SQL } from 'bun'
import { appendFileSync } from 'node:fs'
import { systemClock } from '../../clock/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { PageWaits, ReadPages } from '../index.ts'
import { KEYS, pageOf } from './support.ts'

const { url, folder, log, leaseMs } = JSON.parse(process.env.READER!) as { url: string; folder: string; log: string; leaseMs: number }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 5 })
const sql = new SQL(url, { max: 1 })
// a minute of the clock is two seconds here, so that what a killed program was about to tell is told by the next one
const begun = Date.now()
const clock = { ...systemClock, now: () => new Date(begun + 30 * (Date.now() - begun)) }
const pages = new ReadPages({
  store, clock, keys: KEYS, leaseMs, languagesOf: () => ({ codes: ['eng'], folder: null }),
  reader: { async read(_bytes, { page }) {
    appendFileSync(log, `begun ${page}\n`)
    await Bun.sleep(5 + 25 * Math.random())
    return { ok: true, read: { ...pageOf(`Page number ${page}`), isBlank: false } }
  } },
})
const waits = new PageWaits({
  store, clock, pages, papers: { of: async () => [{ name: '', inside: null, form: 'pdf', first: 1, count: Infinity, scans: [] }] },
  opened: async () => new Uint8Array(1),
  onError: (_area, _file, error) => appendFileSync(log, `wrong ${String(error)}\n`),
  engine: { signal: async ({ runId, signalId }) => {
    await sql`insert into heard (run_id, signal_id, at) values (${runId}, ${signalId}, now()) on conflict (signal_id) do update set times = heard.times + 1`
    return 'taken'
  } },
})
console.log('begun')
for (;;) if (!(await waits.round('finance', new AbortController().signal))) await Bun.sleep(10)
