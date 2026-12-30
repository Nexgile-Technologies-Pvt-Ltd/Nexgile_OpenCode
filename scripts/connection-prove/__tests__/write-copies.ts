/** Writes what the made-up copy of each system and of each chat program answers, so that a check of a real account can be held against it (RDY-3): `bun run connection:copies [system…]`. */
import { writeFileSync } from 'node:fs'
import { sayRecord } from '@nexgile/agent-connectors/proof'
import { ROUNDS } from '@nexgile/agent-connectors/proof/rounds'
import { CHAT_PROGRAMS } from '../chat/bots.ts'
import { recordOfBot } from './chat-world.ts'
import { copyWorld } from './copies-world.ts'

const FOLDER = '../../../packages/agent-connectors/src/proof/copies/'
const world = await copyWorld()
const wanted = process.argv.length > 2 ? process.argv.slice(2) : [...Object.keys(ROUNDS), ...Object.keys(CHAT_PROGRAMS)]
for (const id of wanted.filter((one) => Object.hasOwn(CHAT_PROGRAMS, one))) {
  writeFileSync(new URL(`../chat/copies/${id}.json`, import.meta.url), sayRecord(await recordOfBot(id)))
  console.log(id)
}
for (const system of wanted.filter((one) => Object.hasOwn(ROUNDS, one))) {
  writeFileSync(new URL(`${FOLDER}${system}.json`, import.meta.url), sayRecord(await world.recordOf(system)))
  console.log(system)
}
const list = Object.keys(ROUNDS).map((system) => `  ${/^\w+$/.test(system) ? system : `'${system}'`}: async () => (await import('./${system}.json', { with: { type: 'json' } })).default,`)
writeFileSync(new URL(`${FOLDER}index.ts`, import.meta.url), `/** What the made-up copies answer, each loaded only when somebody checks that system. Written by \`bun run connection:copies\`. */
import type { CopyRecord } from '../copy.ts'

export const COPY_RECORDS: Readonly<Record<string, () => Promise<CopyRecord>>> = {
${list.join('\n')}
}
`)
await world.stop()
