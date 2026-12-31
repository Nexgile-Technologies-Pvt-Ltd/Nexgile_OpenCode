/**
 * Writes what the models answer for the pages of the tests (`src/pieces/__tests__/answers.ts`), after a change of what they are asked:
 *
 *   bun packages/text-recognition/bench/record-answers.ts <folder of the models> [page …]
 *
 * Without a page: all of them, which takes two minutes.
 */
import { gzipSync } from 'node:zlib'
import { openPageReader } from '../src/index.ts'
import { ANSWERS, netsOf, recorded, RECORDED, type Recorded } from '../src/pieces/__tests__/answers.ts'
import { type Nets, openNets } from '../src/pieces/here/nets.ts'
import { readHere } from '../src/pieces/here/read-here.ts'
import { testPage, testPageWithSigns } from '../src/pieces/test-pages/pages.ts'

const [folder, ...only] = process.argv.slice(2)
if (!folder) throw new Error('usage: bun record-answers.ts <folder of the models> [page …]')
const [reader, nets] = [await openPageReader(['eng', 'deu'], null), openNets(folder, 4)]
/** Five digits are more than anybody needs. */
const short = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, one: unknown) => (typeof one === 'number' ? Number(one.toPrecision(5)) : one)))
const all: Record<string, Recorded> = only.length === 0 ? {} : Object.fromEntries(RECORDED.flatMap((number) => (recorded(number) ? [[String(number), recorded(number)]] : [])))
for (const number of RECORDED) {
  if (only.length > 0 && !only.includes(String(number))) continue
  const { picture } = number === 0 ? testPageWithSigns() : testPage(number)
  const { data, width, height } = picture
  const { angle, lines } = reader.read({ data: Uint8Array.from({ length: width * height }, (_, i) => (data[i * 3]! * 77 + data[i * 3 + 1]! * 151 + data[i * 3 + 2]! * 28) >> 8), width, height })
  const first = { angle, words: lines.flat(2).map(({ text, x, y, w, h, isSure }) => ({ text, x, y, w, h, isSure })) }
  const answers: Recorded['answers'] = {}
  const ask = async (key: string, what: keyof Nets, args: unknown[]): Promise<unknown> => (answers[key] = short(await (nets[what] as (...args: unknown[]) => Promise<unknown>)(...args)))
  await readHere(netsOf(ask), picture, first)
  all[String(number)] = { first, answers }
}
await Bun.write(ANSWERS, gzipSync(JSON.stringify(all), { level: 9 }))
console.log(`${RECORDED.length} pages, ${Object.values(all).reduce((sum, { answers }) => sum + Object.keys(answers).length, 0)} answers`)
