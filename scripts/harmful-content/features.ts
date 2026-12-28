/**
 * Writes what the two models see of each text, for `train.py` and `second.py`: with the same code as the program, so that both see the same.
 *
 *     bun scripts/harmful-content/features.ts <texts.jsonl> <name of the files it makes>
 *
 * `<name>.rows` holds the rows of all words, `<name>.words` how many rows each word has, `<name>.texts` how many words each text has.
 * `<name>.written.jsonl` holds the sentences as the second model reads them.
 */
import { featuresOf, WORDS_MOST } from '../../packages/agent-runtime/src/content-checks/harm/features.ts'
import { plainWordsOf, writtenOf } from '../../packages/agent-runtime/src/content-checks/harm/plain-words.ts'

const [from, to] = process.argv.slice(2) as [string, string]
const [rowsOut, wordsOut, textsOut] = ['rows', 'words', 'texts'].map((part) => Bun.file(`${to}.${part}`).writer({ highWaterMark: 1 << 22 })) as [Bun.FileSink, Bun.FileSink, Bun.FileSink]
const counts: number[] = []
const written: string[] = []
for (const line of (await Bun.file(from).text()).split('\n')) {
  if (line === '') continue
  const seen = plainWordsOf((JSON.parse(line) as { t: string }).t).slice(0, WORDS_MOST)
  const { rows, ends } = featuresOf(seen)
  written.push(JSON.stringify(writtenOf(seen)))
  void rowsOut.write(new Uint8Array(rows.buffer))
  void wordsOut.write(Uint8Array.from(ends, (end, i) => end - (ends[i - 1] ?? 0)))
  counts.push(ends.length)
}
void textsOut.write(Uint8Array.from(counts))
for (const out of [rowsOut, wordsOut, textsOut]) await out.end()
await Bun.write(`${to}.written.jsonl`, written.join('\n'))
console.log(counts.length, 'texts,', counts.reduce((sum, count) => sum + count, 0), 'words')
