/** What a number over a thing names in its formula and its conditions (#2462): its own fields, fields of other tables, and other numbers. The map may have none of them. */
import { idOfName, namesInNumber } from '@nexgile/agent-spec/meanings'
import type { EntryContent } from './entry.ts'
import { fieldOf } from './open.ts'

export interface NamedInNumber {
  /** Fields of the thing that it is over. */
  fields: string[]
  /** `invoice.net_amount`: the field of another thing, or of an object when no thing has this id. */
  tables: Array<{ id: string; field: string }>
  /** The ids of other numbers. */
  numbers: string[]
  /** It counts the thing itself, so the part that leads is asked, whatever fields it has. */
  isCounting: boolean
}

/** Null for everything but a number over a thing: one over an object has only fields of that one. */
export function namedInNumber(content: Omit<EntryContent, 'id'>): NamedInNumber | null {
  const text = (field: string): string | undefined => { const value = fieldOf(content as EntryContent, field); return typeof value === 'string' && value !== '' ? value : undefined }
  const thing = text('thing')
  if (thing === undefined) return null
  const [where, known] = [text('where'), text('known.where')]
  const { fields, numbers, calls } = namesInNumber({ thing, formula: text('formula') ?? '', ...(where !== undefined && { where }), ...(known !== undefined && { known: { where: known, is: '0' } }) })
  const named = [...new Set([...fields, ...[text('day'), text('rates.day')].filter((name) => name !== undefined)])]
  const all = named.map((name) => name.split('.') as [string, string?]).map(([first, second]) => (second === undefined ? { id: thing, field: first } : { id: idOfName(first), field: second }))
  return {
    fields: [...new Set(all.filter(({ id }) => id === thing).map(({ field }) => field))], tables: all.filter(({ id }) => id !== thing), numbers: numbers.map(idOfName), isCounting: calls.includes('count'),
  }
}

/** The amounts of an object whose currency stands in another table, such as `order.currency` for the lines of an order, and the quantities whose unit stands there. `by`: which of the two. `id`: the thing with this name, or the object when no thing has it. */
export function currenciesElsewhere(content: Omit<EntryContent, 'id'>): Array<{ amount: string; by: 'currency_field' | 'unit_field'; id: string; field: string }> {
  const fields = fieldOf(content as EntryContent, 'fields')
  if (typeof fields !== 'object' || fields === null) return []
  return Object.entries(fields).flatMap(([amount, schema]) => {
    return (['currency_field', 'unit_field'] as const).flatMap((by) => {
      const holder: unknown = typeof schema === 'object' && schema !== null ? schema[by] : undefined
      const [table, field] = typeof holder === 'string' ? holder.split('.') : []
      return field === undefined ? [] : [{ amount, by, id: idOfName(table!), field }]
    })
  })
}
