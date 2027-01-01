/**
 * The check of a connection to a system that is no database (ACR-8): it signs in, looks at what the account may do, and reads the records of one object in several ways. What a question
 * counts has to be what comes when its records are read. Nothing is ever made there, so nothing is taken away, and no name and no value of a record stands in the report.
 */
import type { Json } from '../../../contracts/index.ts'
import { notTried } from '../../../proof/noted.ts'
import type { ProofPlan, ProofStep } from '../../../proof/proof.ts'
import type { StepName } from '../../../proof/results.ts'
import { sameValue } from '../../../proof/values.ts'
import type { AppSystem } from '../settings.ts'
import { type Asking, digitsOf, firstSteps, PAGE, refusedBy, stepWith } from './asking.ts'
import type { DatabaseRead } from './door.ts'
import type { DatabaseProof } from './plan.ts'

/** What every such system has: the people who work in it. Which services an SAP has is a matter of the company. */
const OBJECTS: Readonly<Record<AppSystem, string | null>> = { salesforce: 'User', dynamics: 'systemuser', servicenow: 'sys_user_group', sap: null }

const quoted = (name: string): string => name.split('.').map((part) => `"${part.replaceAll('"', '""')}"`).join('.')

export function appsPlan({ door, place, close, mostRows = PAGE }: DatabaseProof): ProofPlan {
  const object = place !== null && !place.isMade ? place.name : OBJECTS[door.system as AppSystem]
  const step = stepWith(door)
  const page = Math.min(PAGE, mostRows)
  const from = quoted(object ?? '')
  const query = (text: string, limit = 1, input = {}): DatabaseRead => ({ operation: { query: text, limit }, input })
  let version: string | null = null
  const counted = async (asking: Asking, where = '', input = {}): Promise<Json> => digitsOf((await asking.rows(query(`select count(*) as n from ${from}${where}`, 1, input))).rows[0]?.n)
  const ofObject = (one: ProofStep): ProofStep => (object === null ? { ...one, run: () => Promise.resolve({ why: 'no_place', ms: null }) } : one)
  const notThere = (name: StepName<'database'>): ProofStep => notTried(name, 'not_there')

  const steps: ProofStep[] = [
    ...firstSteps(door, (said) => { version = said }),
    notThere('schema'), notThere('type'), notThere('zone'), notThere('clock'),
    ofObject(step('count', async (asking) => {
      const n = await counted(asking)
      if (typeof n !== 'number' || n < 1) asking.apart('count', null, 'at least 1', typeof n === 'number' ? String(n) : 'no number')
    })),
    // records are made while they are read, so the number may lie between the one before and the one behind
    ofObject(step('rows', async (asking) => {
      const before = await counted(asking)
      const { rows, more } = await asking.rows(query(`select * from ${from}`, page))
      const after = await counted(asking)
      const [least, most] = [Math.min(Number(before), Number(after)), Math.max(Number(before), Number(after))]
      if (more ? most <= page : rows.length < least || rows.length > most) asking.apart('count', null, `${least} rows`, `${rows.length} rows`)
    })),
    ofObject(step('find', async (asking) => {
      const { rows: [first] } = await asking.rows(query(`select * from ${from}`))
      const [column, value] = Object.entries(first ?? {}).find(([, one]) => typeof one === 'string' && one !== '') ?? []
      if (column === undefined) return asking.apart('missing', null, 'a field with a text', 'none')
      const { rows: [found] } = await asking.rows(query(`select ${quoted(column)} as found from ${from} where ${quoted(column)} = :wanted`, 1, { wanted: value }))
      if (found === undefined) asking.apart('not_found', null, '1 row', '0 rows')
      else sameValue(String(value).toLowerCase(), String(found.found).toLowerCase(), null, asking)
    })),
    ofObject(step('more', async (asking) => {
      const n = await counted(asking)
      const { more } = await asking.rows(query(`select * from ${from}`))
      if (more !== (Number(n) > 1)) asking.apart('missing', null, 'whether there are more', more ? 'that there are more' : 'nothing about it')
    })),
    notThere('too_large'), notThere('too_slow'),
    ofObject(step('stop', async (asking) => {
      const over = new AbortController()
      const running = asking.outcome(query(`select * from ${from}`, page), AbortSignal.any([asking.signal, over.signal]))
      over.abort()
      const begun = performance.now()
      if ((await running).kind === 'done') asking.apart('taken', null, 'canceled', 'an answer')
      const after = Math.round(performance.now() - begun)
      // whoever asks next gets an answer
      const outcome = await asking.outcome(query(`select count(*) as n from ${from}`))
      if (outcome.kind !== 'done') throw refusedBy(outcome)
      return { facts: { ended_after_ms: after } }
    })),
    notThere('person'), notThere('row_rights'), notThere('question'),
  ]
  return { kind: 'database', system: door.system, title: door.title, steps, version: () => version, isWhole: object !== null, ...(close && { close }) }
}
