import { parseNewer } from '@nexgile/platform-client'
import type { z } from 'zod'

/**
 * A setting as the database holds it. A later release may have written it, which runs beside this one during a release or was taken back: a field that this
 * release does not know is left out (`leftOut` names it), and everything that it knows of the setting still holds. Without this the whole setting would read as
 * not set, and a limit, a switch or an approval that somebody set would be gone.
 *
 * So a field that only narrows what the others allow has to be read by one release before the next one writes it.
 */
export const readSetting = <S extends z.ZodType>(schema: S, stored: unknown): ReturnType<typeof parseNewer<S>> => parseNewer(schema, structuredClone(stored))

/** The same for a value that has to be there: one that cannot be read at all is an error. */
export function storedSetting<S extends z.ZodType>(schema: S, stored: unknown): z.output<S> {
  const { result } = readSetting(schema, stored)
  if (!result.success) throw result.error
  return result.data
}
