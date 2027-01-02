import type { ApprovalRequest, FoundRecord, OneOfSeveral } from '@nexgile/agent-runtime/contracts'
import { insideOf, NO_FIELDS } from '@nexgile/agent-spec/values'
import { z } from 'zod'
import { Fields } from './fields.ts'

const FoundRecordView = z.object({
  /** What tells it from the others: its number, its address. */
  key: z.string(),
  name: z.string().nullable(),
  /** What is another one at each of them, as it stands in the record. Empty when it was read with the access of a person. */
  values: z.record(z.string(), z.unknown()),
})

/** The action names a record that stood beside others that fit just as well, such as three customers with one name. */
export const OneOf = z.object({
  /** Where it stands in `input`, each as the way to the field: `["customer", "id"]`. */
  paths: z.array(z.array(z.string())),
  /** `name`: they have the name that the case says. `list`: they only stand in one list, such as the orders of a customer. */
  by: z.enum(['name', 'list']) satisfies z.ZodType<OneOfSeveral['by']>,
  /** Null with `list`. */
  name: z.string().nullable(),
  took: FoundRecordView,
  /** The one for which most speaks comes first. `puts`: what stands in `input` with this one in the place of the other. Null: nobody knows all of it. */
  others: z.array(FoundRecordView.extend({ puts: z.array(z.object({ path: z.array(z.string()), value: z.unknown() })).nullable() })),
  /** So many more that are not in `others`. */
  more: z.int(),
  /** What the case says: something that only another one has, something of both, or nothing. */
  tells: z.enum(['other', 'both', 'nothing']) satisfies z.ZodType<OneOfSeveral['tells']>,
  /** The words of the case that speak for the first of `others`. Null: nothing does, or they stand in what was read with the access of a person. */
  said: z.string().nullable(),
  /** They were read with the access of a person, and what stands in them is for nobody else. */
  isTheirs: z.boolean(),
  /** Only the first one with this name was looked at, so nobody knows how many there are. `others` is empty and `more` is 0 then. */
  isCut: z.boolean(),
  /** What the package says about the fields of such a record. */
  fields: Fields,
})

const wayOfPath = (path: string): string[] => path.split('/').slice(1)
const partsOf = (place: string): string[] => (place === '' ? [] : place.split('.'))

/** `address.city` stands in the address again. */
function valuesOf({ values }: FoundRecord): Record<string, unknown> {
  const record: Record<string, unknown> = {}
  for (const { field, value } of values) {
    const way = partsOf(field)
    const last = way.pop()!
    let at = record
    for (const part of way) {
      if (!Object.hasOwn(at, part) || typeof at[part] !== 'object') put(at, part, {})
      at = at[part] as Record<string, unknown>
    }
    put(at, last, value)
  }
  return record
}
/** A field of a system can have any name. */
const put = (into: Record<string, unknown>, name: string, value: unknown): unknown => Object.defineProperty(into, name, { value, enumerable: true, configurable: true, writable: true })

const fieldsIn = (list: string, fields: Fields): Fields => (list === '' ? fields : insideOf(partsOf(list), fields))

/** `seen`: the answers behind the action, with what the package says about their fields. */
export const oneOfView = ({ oneOf = [] }: Pick<ApprovalRequest, 'oneOf'>, seen: ReadonlyArray<{ receipt: string; fields: Fields }>): z.input<typeof OneOf>[] =>
  oneOf.map(({ paths, by, name, took, others, more, tells, said, isTheirs, isCut, from }) => ({
    paths: paths.map(wayOfPath), by, name, took: { key: took.key, name: took.name, values: valuesOf(took) },
    others: others.map((other) => ({ key: other.key, name: other.name, values: valuesOf(other), puts: other.puts && Object.entries(other.puts).map(([path, value]) => ({ path: wayOfPath(path), value })) })),
    more, tells, said: said ?? null, isTheirs, isCut: isCut === true, fields: fieldsIn(from.list, seen.find(({ receipt }) => receipt === from.observationId)?.fields ?? NO_FIELDS),
  }))
