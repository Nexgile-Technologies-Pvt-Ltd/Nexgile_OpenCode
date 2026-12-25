/** How a case is called: the key that its workflow gives it, as lists show it and as people look for it. Pure. */
import { evaluate } from '@nexgile/agent-spec/expr'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Json, JsonObject } from '../contracts/index.ts'
import { spelled } from '../ledger/key.ts'
import { isSaveable, sha256 } from '../store/index.ts'
import { checkedWorkflow } from './checked.ts'

/** The longest key of a case in the database. A longer one is cut, and gets a digest. */
const LONGEST = 500
const SHOWN_OF_A_LONG_ONE = 400

/** The same number with a space more is the same work, and not a second case whose actions are done once more. Empty: it says nothing. */
export const nameOfCase = (key: Json): string => spelled(typeof key === 'string' ? key : JSON.stringify(key))

/** As the database can hold it: not too long, and without what is no text in PostgreSQL. */
export function shortened(key: string): string {
  const characters = [...key]
  if (characters.length <= LONGEST && isSaveable(key)) return key
  return `${characters.slice(0, SHOWN_OF_A_LONG_ONE).join('').toWellFormed().replaceAll('\u0000', '\ufffd')}… ${sha256(JSON.stringify(key))}`
}

/**
 * What a run is about that another run starts. It stands in the case of that one, so its own key is only a name. Null: the key says nothing of
 * its own, such as `${run.id}`, or it cannot be calculated. That is no reason for a run not to begin.
 */
export function subjectOf(pkg: AgentPackage, workflow: string, input: JsonObject): string | null {
  const { caseKey } = checkedWorkflow(pkg, workflow)
  const key = caseKey && evaluate(caseKey, { input })
  return (key?.ok && shortened(nameOfCase(key.value))) || null
}
