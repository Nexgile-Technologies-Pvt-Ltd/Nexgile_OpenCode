/** Of several records that fit just as well, the other ones: whoever says "No, take K-0815" gives the agent the input with it, and it can go on. */
import type { Approval } from './words.ts'

export interface OtherRecord {
  /** What tells it from the others: `K-0815`. */
  key: string
  /** With something that a person knows it by: `K-0815 (Berlin)`. */
  name: string
  /** The one that the request takes. */
  took: string
  wanted: Record<string, unknown>
}

const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** The input with this at this place. Null: nothing stands there, so it is another input than the one that the record was found for. */
function withAt(input: unknown, [part, ...rest]: readonly string[], value: unknown): unknown {
  if (part === undefined) return isGroup(input) || input === undefined ? null : value
  if (!isGroup(input) || !Object.hasOwn(input, part)) return null
  const inside = withAt(input[part], rest, value)
  if (inside === null) return null
  const copy = Array.isArray(input) ? [...(input as unknown[])] : { ...input }
  Object.defineProperty(copy, part, { value: inside, enumerable: true, configurable: true, writable: true })
  return copy
}

/** The first text or number in it that is not the key itself. */
function knownBy(value: unknown, key: string): string | null {
  if (typeof value === 'string' || typeof value === 'number') return String(value) === key || String(value).length > 40 ? null : String(value)
  if (!isGroup(value)) return null
  for (const one of Object.values(value)) {
    const found = knownBy(one, key)
    if (found !== null) return found
  }
  return null
}

/** Only where the case has said a name: nobody reads a button for every order of a customer. Without an agent nobody could take another one. */
export function otherRecords({ agent, takesBack, input, oneOf }: Pick<Approval, 'agent' | 'takesBack' | 'input' | 'oneOf'>): OtherRecord[] {
  if (agent === null || takesBack) return []
  return oneOf.filter(({ by }) => by === 'name').flatMap(({ took, others }) =>
    others.flatMap(({ key, values, puts }) => {
      const wanted = puts?.reduce<unknown>((at, { path, value }) => (at === null ? null : withAt(at, path, value)), input) ?? null
      const by = knownBy(values, key)
      return puts === null || puts.length === 0 || wanted === null ? [] : [{ key, name: by === null ? key : `${key} (${by})`, took: took.key, wanted: wanted as Record<string, unknown> }]
    }),
  )
}
