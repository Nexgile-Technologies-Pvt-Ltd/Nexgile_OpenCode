/** Who would get it for real, for whoever decides: the check names the fields, and here stands what is written there. Without a library, for the pages of the Console and the cards in chat programs. */
import { REAL_PEOPLE_CHECK } from './check.ts'
import { realPeopleOf } from './words.ts'

export interface RealNow {
  /** Each field that could be read, with what stands there. Empty where whoever asks does not see the values. */
  stands: Array<{ path: string[]; written: string }>
  /** As it stands in the request, each once. */
  written: string[]
  /** There are others beside those. */
  hasMore: boolean
  inPackage: boolean
  answers: boolean
  everybody: boolean
}

const at = (value: unknown, name: string): unknown => (typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? (value as Record<string, unknown>)[name] : undefined)

/** Null: nobody outside gets it, or this is an area for real work. */
export function realNow(checks: ReadonlyArray<{ name: string; reason: string | null }>, input: unknown): RealNow | null {
  const reason = checks.find(({ name }) => name === REAL_PEOPLE_CHECK)?.reason
  const real = reason ? realPeopleOf(reason) : null
  if (real === null) return null
  const stands = real.at.flatMap((field) => {
    const path = field.slice(1).split('/')
    const written = path.reduce(at, input)
    return typeof written === 'string' || typeof written === 'number' ? [{ path, written: String(written) }] : []
  })
  const { hasMore, inPackage, answers, everybody } = real
  return { stands, written: [...new Set(stands.map(({ written }) => written))], hasMore: hasMore || (stands.length > 0 && stands.length < real.at.length), inPackage, answers, everybody }
}
