/** Who has said no to what agents do with them, for the tests of the routes. */
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'

export const SAID_NO = '/api/v1/areas/finance/said-no'
let count = 0
/** The form of a new one: nobody else has this number. */
export const saidNoForm = () => ({ what: 'write' as const, marks: [{ kind: 'number' as const, is: `C-${100_000 + ++count}-${crypto.randomUUID().slice(0, 8)}x1` }], request: null })

export async function newSaidNo(program: Program): Promise<string> {
  const { number } = await program.runtime.saidNo.add('finance', saidNoForm(), { kind: 'person', id: (await addPerson(program, 'keeper')).id })
  return `${SAID_NO}/${number}`
}
