/** Somebody of the made-up company who asks the installation ten times a second, in the network of the walk: a line for each answer and each that did not come. `bun asker.ts <file>` */
import { appendFileSync } from 'node:fs'
import { SITE, type Asked } from './names.ts'

const file = process.argv[2]!
const EVERY_MS = 100

async function ask(what: Asked['what'], path: string, rightly: readonly number[]): Promise<void> {
  const at = Date.now()
  const status = await fetch(`https://${SITE.app}${path}`, { signal: AbortSignal.timeout(5_000) }).then(async (answer) => { await answer.arrayBuffer(); return answer.status }, () => 0)
  appendFileSync(file, `${JSON.stringify({ what, status, isRight: rightly.includes(status), at, ms: Date.now() - at } satisfies Asked)}\n`)
}

setInterval(() => {
  // whoever asks without a name and so often is told to wait, which is an answer too
  void ask('platform', '/api/v1/orgs', [401, 429])
  void ask('page', '/o/acme', [200])
}, EVERY_MS)
