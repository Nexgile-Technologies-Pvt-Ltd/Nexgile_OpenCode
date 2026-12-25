/** What the page "Try it" shows (STU-10), as it stands in the address: a try that is open, or the start of one that has another before it. */

export interface TryPlace {
  /** A try. The page shows those that were started together with it too. */
  open: string | null
  /** The try whose input the next one takes. */
  again: string | null
  /** The step at which the next one begins. What came before it is taken over from `again`. */
  step: string | null
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const STEP = /^[a-z0-9][a-z0-9-]{0,99}$/
const idIn = (value: string | null): string | null => (UUID.test(value ?? '') ? value!.toLowerCase() : null)

/** An address that somebody typed or that is old: what it cannot say is left out. */
export function placeOf(search: string): TryPlace {
  const query = new URLSearchParams(search)
  const open = idIn(query.get('open'))
  const again = open === null ? idIn(query.get('again')) : null
  const step = query.get('step')
  return { open, again, step: again !== null && STEP.test(step ?? '') ? step : null }
}

/** The query of the address, for `studioProjectPath`. */
export const queryOf = ({ open = null, again = null, step = null }: Partial<TryPlace>): Record<string, string | null> => ({ open, again, step })
