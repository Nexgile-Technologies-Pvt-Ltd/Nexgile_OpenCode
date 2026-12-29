/** A letter goes in, and what was done about it comes out (docs/agents/program-libraries.md says how to try it). */
import { Runtime } from '@nexgile/runtime'

const LETTER = { letterId: 'letter-104', customerId: 'cus-1001', letter: 'The chairs of the invoice inv-1001 came broken. Please pay me my money back.' }

const finance = new Runtime().area('finance')
const run = await finance.start('refund', LETTER, { key: 'letter-104' })
for await (const event of run.events()) console.log(event.name)
console.log((await run.result()).output)
