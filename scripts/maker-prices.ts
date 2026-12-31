/**
 * What the models of Hugging Face and OpenRouter cost, read and can, from the lists that both give to everybody without a key (BLD-1, #2200):
 * https://huggingface.co/docs/inference-providers/hub-api and https://openrouter.ai/docs/api/api-reference/models/get-models
 *
 *   bun scripts/maker-prices.ts        writes packages/agent-runtime/src/models/maker-lists.ts again
 *
 * Both send a request on to somebody else, and their prices change every day. The list of Pi has the lowest price of a model there, and a call can cost ten times
 * as much. The prices of the other makers stand on pages for people: `packages/agent-runtime/src/models/maker-prices.ts` names them, and somebody reads them.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rowsOfHuggingFace, rowsOfOpenRouter } from '../packages/agent-runtime/src/models/maker-rows.ts'

const FILE = join(import.meta.dirname, '../packages/agent-runtime/src/models/maker-lists.ts')
const HUGGING_FACE = 'https://router.huggingface.co/v1/models'
const OPENROUTER = 'https://openrouter.ai/api/v1/models'

type Loose = Record<string, any>
const read = async (address: string): Promise<Loose[]> => {
  const answer = await fetch(address, { headers: { 'user-agent': 'agent-runtime-price-list' } })
  if (!answer.ok) throw new Error(`${address} answered ${answer.status}`)
  return ((await answer.json()) as { data: Loose[] }).data
}

const [huggingFace, openRouter] = [(await read(HUGGING_FACE)).flatMap(rowsOfHuggingFace), (await read(OPENROUTER)).flatMap(rowsOfOpenRouter)]
if (huggingFace.length < 50 || openRouter.length < 200) throw new Error(`Only ${huggingFace.length} and ${openRouter.length} models: the lists have another form now, and nothing was written.`)
const listed = (rows: readonly string[]): string => rows.toSorted().map((row) => `  '${row}',`).join('\n')

writeFileSync(FILE, `/**
 * Made by \`bun scripts/maker-prices.ts\` from the lists of Hugging Face and OpenRouter. Do not change it by hand: the script says what stands in a row, and
 * \`maker-prices.ts\` reads it. Prices are US dollars for a million tokens.
 */
export const MAKER_LISTS_DAY = '${new Date().toISOString().slice(0, 10)}'
export const HUGGING_FACE_LIST = '${HUGGING_FACE}'
export const HUGGING_FACE_MODELS: readonly string[] = [
${listed(huggingFace)}
]
export const OPENROUTER_LIST = '${OPENROUTER}'
export const OPENROUTER_MODELS: readonly string[] = [
${listed(openRouter)}
]
`)
console.log(`${huggingFace.length} models at Hugging Face and ${openRouter.length} at OpenRouter.`)
