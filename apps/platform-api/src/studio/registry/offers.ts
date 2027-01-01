/** What the notes about agents offer to a filter and to a form (BLD-3): the fields with how many agents have something there, and the values that agents have. */
import type { OrgTx } from '@nexgile/db'
import { registryKeyOf, STUDIO_VALUES_LIMITS as V, type StudioFields, type StudioValuesOffered, type StudioValuesQuery } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { folded, holdsWords, ORDER } from '../agents/service.ts'
import { everything, fieldsWithCounts } from './list.ts'
import { noteWith } from './values.ts'

export async function registryFields(tx: OrgTx, now: number): Promise<StudioFields> {
  const { rows, fields, waiting } = await everything(tx, now)
  return { fields: fieldsWithCounts(rows, fields), waiting }
}

/** Only of agents that the person may see. A long text is no value to choose: whoever looks for one writes a word of it. */
export async function offerValues(tx: OrgTx, { note, search }: z.output<typeof StudioValuesQuery>, now: number): Promise<StudioValuesOffered> {
  const { rows, fields, waiting } = await everything(tx, now)
  const asked = noteWith(fields, note)
  if (!asked) throw new ApiError('not_found', 'This field is not there any more. Load the page again.')
  const key = registryKeyOf(asked.name)
  const found = new Map<string, { value: string; label: string; count: number }>()
  const put = (value: string, label: string): void => {
    const one = found.get(registryKeyOf(value))
    if (one) one.count += 1
    else found.set(registryKeyOf(value), { value, label, count: 1 })
  }
  // a choice that nobody has yet is offered all the same
  for (const choice of fields.find(({ nameKey }) => nameKey === key)?.choices ?? []) found.set(registryKeyOf(choice), { value: choice, label: choice, count: 0 })
  for (const { notes } of rows) {
    const one = notes.get(key)
    if (one?.kept.personId) put(one.kept.personId, one.row?.personName ?? '')
    else for (const value of one?.kept.vals ?? []) if (value.length <= V.choice && !value.includes('\n')) put(value, value)
  }
  const holds = holdsWords(search)
  const left = [...found.values()].filter(({ label }) => holds(folded(label))).toSorted((a, b) => b.count - a.count || ORDER.compare(a.label, b.label))
  return { values: left.slice(0, V.offered), isCut: left.length > V.offered, waiting }
}
