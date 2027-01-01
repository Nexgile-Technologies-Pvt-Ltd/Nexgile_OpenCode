/**
 * How well the 200 made-up pages are read by the small models on this machine (BLD-4). `bun run models:fetch pages` brings the models first.
 *
 *   bun packages/text-recognition/bench/read-test-pages.ts <folder of the models> [first page] [last page]
 *
 * All of them take 25 minutes on four processors. Pages above 200 are drawn in the same way with other words and values.
 */
import { openPageReader } from '../src/index.ts'
import { openNets } from '../src/pieces/here/nets.ts'
import { readHere } from '../src/pieces/here/read-here.ts'
import { TEST_PAGES, testPage } from '../src/pieces/test-pages/pages.ts'
import { noScore, SCORED, scoreOf, together } from '../src/pieces/test-pages/score.ts'

const [folder, from = '1', to = String(TEST_PAGES)] = process.argv.slice(2)
if (!folder) throw new Error('usage: bun read-test-pages.ts <folder of the models> [first page] [last page]')
const [reader, nets] = [await openPageReader(['eng', 'deu'], null), openNets(folder, 4)]
let score = noScore()
for (let number = Number(from); number <= Number(to); number++) {
  const page = testPage(number)
  const { data, width, height } = page.picture
  const start = performance.now()
  const { angle, lines } = reader.read({ data: Uint8Array.from({ length: width * height }, (_, i) => (data[i * 3]! * 77 + data[i * 3 + 1]! * 151 + data[i * 3 + 2]! * 28) >> 8), width, height })
  const own = scoreOf(page, await readHere(nets, page.picture, { angle, words: lines.flat(2) }))
  score = together([score, own])
  console.log(`${number} ${page.kind} ${page.weather}: ${SCORED.filter((kind) => own.all[kind] > 0).map((kind) => `${kind} ${own.right[kind]}/${own.all[kind]}`).join(', ')}, ${Math.round(performance.now() - start)} ms`)
}
console.table(Object.fromEntries(SCORED.map((kind) => [kind, { right: score.right[kind], all: score.all[kind], percent: score.all[kind] === 0 ? null : Math.round((1000 * score.right[kind]) / score.all[kind]) / 10 }])))
console.log(`Words where nothing stands: ${score.madeUp}`)
