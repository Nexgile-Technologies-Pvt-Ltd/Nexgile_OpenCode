/** What several kinds of settings do alike. */
import { ApiError } from '../../../http/errors.ts'

/** What came to a list and what went. */
export function setOf(was: readonly string[], to: readonly string[]): { come: string[]; go: string[] } {
  const [had, has] = [new Set(was), new Set(to)]
  return { come: [...has].filter((x) => !had.has(x)), go: [...had].filter((x) => !has.has(x)) }
}

/** The page writes such a list one by one, each with its own row of the audit log. */
export const MOST_STEPS = 1_000
export function inSteps(field: string, steps: number): void {
  if (steps > MOST_STEPS) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.value.${field}`, message: `changes ${steps} entries: at most ${MOST_STEPS} in one request, so do it in several` }] })
}

/** A field that cannot be written like that. */
export function refused(field: string, message: string): never {
  throw new ApiError('validation_failed', undefined, { details: [{ path: `body.value.${field}`, message }] })
}

/** A field that the page needs again whenever something else is written. */
export function needed(field: string, why: string): never {
  refused(field, `is needed: ${why}`)
}

/** Left out where it is null. */
export const said = <V extends object>(value: V): { [F in keyof V]?: NonNullable<V[F]> } => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined)) as { [F in keyof V]?: NonNullable<V[F]> }

/** More that belongs to what was just made. When it is refused, the answer names what is there already, so that the program goes on with it instead of making another one. */
export async function afterMade(id: string, work: () => Promise<unknown>): Promise<string> {
  try {
    await work()
  } catch (err) {
    if (!(err instanceof ApiError) || err.code === 'internal') throw err
    const details = err.details && typeof err.details === 'object' && !Array.isArray(err.details) ? err.details : err.details === undefined ? {} : { problems: err.details }
    throw new ApiError(err.code, err.message, { details: { ...details, made: id } })
  }
  return id
}
