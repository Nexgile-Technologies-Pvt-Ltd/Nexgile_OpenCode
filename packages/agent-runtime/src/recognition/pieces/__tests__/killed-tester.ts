/** A program that measures how well pages are read until it is killed, as `reading-tests-killed.integration.ts` starts it: whoever reads takes a moment and costs a cent. */
import { appendFileSync } from 'node:fs'
import { systemClock } from '../../../clock/index.ts'
import { FolderObjects, openStore } from '../../../store/index.ts'
import { ReadingTests } from '../../index.ts'
import { answered, hand } from './support.ts'

const { url, folder, log, leaseMs } = JSON.parse(process.env.TESTER!) as { url: string; folder: string; log: string; leaseMs: number }
const store = await openStore({ url, objects: new FolderObjects(folder), allowOwner: true, connections: 6 })
const tests = new ReadingTests({
  store, clock: systemClock, leaseMs, isStopped: async () => false, languagesOf: () => ({ codes: ['eng'], folder: null }),
  words: { read: async () => ({ ok: true, read: { isBlank: false, width: 1000, height: 1400, angle: 0, certainty: 90, lines: [], marks: 1 } }) },
  draw: async (number) => ({ png: new Uint8Array([Number(number)]), kind: 'note', pieces: [hand(3, `Note ${number}`)] }),
  planOf: async () => ({
    name: 'main', model: 'eu-model sees-2', atOnce: 2, money: { ofPage: '0.03', aDay: '1000', aFile: '1000' },
    reader: {
      async read({ bytes }) {
        await Bun.sleep(10 + 30 * Math.random())
        appendFileSync(log, `read ${(bytes as Uint8Array)[0]}\n`)
        return answered([hand(3, `Note ${(bytes as Uint8Array)[0]}`)], '0.01')
      },
    },
  }),
})
console.log('begun')
for (;;) {
  await tests.goOn('finance', new AbortController().signal)
  if ((await tests.list('finance'))[0]!.state !== 'running') break
  await Bun.sleep(20)
}
await store.close()
