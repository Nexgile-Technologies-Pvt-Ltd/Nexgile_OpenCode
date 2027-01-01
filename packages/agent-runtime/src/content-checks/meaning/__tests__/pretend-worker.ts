/** Stands in for `worker.ts`: finds the word `Klein`, and does what a text says: END ends it, HANG makes it silent, GROW takes memory. */
import type { FinderAnswer, FinderRequest } from '../protocol.ts'

const say = (answer: FinderAnswer) => process.stdout.write(`${JSON.stringify(answer)}\n`)
const [way] = process.argv.slice(2)
if (way === 'broken') process.exit(1)
if (way === 'silent') await Bun.sleep(60_000)
if (way === 'noise') process.stdout.write('this is no answer\n')
const grown: Uint8Array[] = []
say({ ready: true })
for await (const line of console) {
  const { id, texts } = JSON.parse(line) as FinderRequest
  if (texts.some((text) => text.includes('END'))) process.exit(3)
  if (texts.some((text) => text.includes('HANG'))) continue
  if (texts.some((text) => text.includes('GROW'))) for (let i = 0; i < 40; i++) grown.push(new Uint8Array(10 * 1024 * 1024).fill(i))
  if (texts.some((text) => text.includes('SLOW'))) {
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(100)
      say({ at: id })
    }
  }
  if (texts.some((text) => text.includes('GROW'))) await Bun.sleep(5_000)
  say({ id, found: texts.map((text) => [...text.matchAll(/Klein/g)].flatMap((m) => [0, m.index, m.index + m[0].length, 90])) })
}
