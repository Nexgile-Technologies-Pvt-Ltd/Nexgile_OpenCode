/**
 * A program that reads the pages of a file until it is killed, as `killed.integration.ts` starts it: the real service and the real store, and in place
 * of the recognition something that takes a moment. What it begins and what it gives stands in a file.
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { systemClock } from '../../clock/index.ts'
import { FolderObjects, openStore } from '../../store/index.ts'
import { ReadPages } from '../index.ts'
import { KEYS, pageOf } from './support.ts'

const { url, folder, owner, file, pages, log, most, leaseMs } = JSON.parse(process.env.READER!) as { url: string; folder: string; owner: { areaId: string; caseId: string; runId: string }; file: string; pages: number; log: string; most: string; leaseMs: number }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 5 })
const service = new ReadPages({
  store, clock: systemClock, keys: KEYS, leaseMs, languagesOf: () => ({ codes: ['eng'], folder: null }),
  reader: {
    async read(_bytes, { page }) {
      // on a busy machine a program starts so slowly that the other one would be at the end before the last kill: so many pages it may read by now
      while (readFileSync(log, 'utf8').split('read ').length > Number(readFileSync(most, 'utf8'))) await Bun.sleep(5)
      appendFileSync(log, `begun ${page}\n`)
      await Bun.sleep(40 + 160 * Math.random())
      appendFileSync(log, `read ${page}\n`)
      return { ok: true, read: { ...pageOf(`Page number ${page}`), isBlank: false } }
    },
  },
})
console.log('begun')
const read = await service.read(owner, { id: file, form: 'pdf', bytes: new Uint8Array(1) }, Array.from({ length: pages }, (_, index) => index + 1))
appendFileSync(log, `${read.map(({ page, content }) => `gives ${page}: ${content!.lines[0]![0]!.map(({ text }) => text).join(' ')}`).join('\n')}\n`)
await store.close()
