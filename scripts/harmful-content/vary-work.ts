/**
 * Writes the sentences to work with in other ways, for a look at the second model while it learns:
 *
 *     bun scripts/harmful-content/vary-work.ts <folder of prepare.py>
 */
import { WAYS } from '../../packages/agent-runtime/src/content-checks/harm/__tests__/ways-to-write.ts'
import { SENTENCES } from './sentences-to-work-with.ts'

const made = process.argv[2]!
const ways = Object.entries(WAYS).filter(([, { isLearned }]) => isLearned)
await Bun.write(`${made}/work-varied.jsonl`, ways.flatMap(([, { write }]) => SENTENCES.map(({ text }) => JSON.stringify({ t: write(text) }))).join('\n'))
console.log(ways.map(([name]) => name).join(', '))
