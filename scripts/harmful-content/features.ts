/**
 * Writes what the small model sees of each text, for `train.py`: with the same code as the program, so that both see the same.
 *
 *     bun scripts/harmful-content/features.ts <texts.jsonl> <name of the files it makes>
 *
 * `<name>.rows` holds the rows of all words, `<name>.words` how many rows each word has, `<name>.texts` how many words each text has.
 */
import { featuresOfText } from '../../packages/agent-runtime/src/content-checks/harm/features.ts'

const [from, to] = process.argv.slice(2) as [string, string]
const [rowsOut, wordsOut, textsOut] = ['rows', 'words', 'texts'].map((part) => Bun.file(`${to}.${part}`).writer({ highWaterMark: 1 << 22 })) as [Bun.FileSink, Bun.FileSink, Bun.FileSink]
const counts: number[] = []
for (const line of (await Bun.file(from).text()).split('\n')) {
  if (line === '') continue
  const { rows, ends } = featuresOfText((JSON.parse(line) as { t: string }).t)
  void rowsOut.write(new Uint8Array(rows.buffer))
  void wordsOut.write(Uint8Array.from(ends, (end, i) => end - (ends[i - 1] ?? 0)))
  counts.push(ends.length)
}
void textsOut.write(Uint8Array.from(counts))
for (const out of [rowsOut, wordsOut, textsOut]) await out.end()
console.log(counts.length, 'texts,', counts.reduce((sum, count) => sum + count, 0), 'words')
