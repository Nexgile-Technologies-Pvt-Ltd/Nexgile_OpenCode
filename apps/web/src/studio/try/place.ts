/** What the page "Try it" shows (STU-10), as it stands in the address: a try that is open, or the start of one that has another before it. */

export interface TryPlace {
  /** A try. The page shows those that were started together with it too. */
  open: string | null
  /** The try whose input the next one takes. */
  again: string | null
  /** The step at which the next one begins. What came before it is taken over from `again`. */
  step: string | null
  /** A conversation with an agent (CHT-6), or `new` for the start of one. */
  chat: string | null
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const STEP = /^[a-z0-9][a-z0-9-]{0,99}$/
const idIn = (value: string | null): string | null => (UUID.test(value ?? '') ? value!.toLowerCase() : null)

/** In place of the id of a conversation. */
export const NEW_CHAT = 'new'

/** An address that somebody typed or that is old: what it cannot say is left out. */
export function placeOf(search: string): TryPlace {
  const query = new URLSearchParams(search)
  const chat = query.get('chat') === NEW_CHAT ? NEW_CHAT : idIn(query.get('chat'))
  if (chat !== null) return { open: null, again: null, step: null, chat }
  const open = idIn(query.get('open'))
  const again = open === null ? idIn(query.get('again')) : null
  const step = query.get('step')
  return { open, again, step: again !== null && STEP.test(step ?? '') ? step : null, chat: null }
}

/** The query of the address, for `studioProjectPath`. */
export const queryOf = ({ open = null, again = null, step = null, chat = null }: Partial<TryPlace>): Record<string, string | null> => ({ open, again, step, chat })

/** With what a conversation begins that somebody comes to from the models of a Runtime (MDL-4): an agent, an area for tests, and models by their roles there. */
export interface ChatStart {
  agent: string
  runtime: string
  area: string
  models: readonly string[]
}

/** The Runtime and the package that a link of its Console names. Null: a part is missing, or it is not what a Runtime writes. */
export function packageOfLink(search: string): { runtime: string; package: string } | null {
  const query = new URLSearchParams(search)
  const [runtime, name] = [idIn(query.get('runtime')), query.get('package') ?? '']
  return runtime !== null && /^[a-z0-9][a-z0-9-]{0,99}$/.test(name) ? { runtime, package: name } : null
}

const NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/i
/** Null: the address names none, or a part of it is not what a Runtime writes. */
export function startOf(search: string): ChatStart | null {
  const query = new URLSearchParams(search)
  const [agent, area] = [query.get('agent') ?? '', query.get('area') ?? '']
  const runtime = idIn(query.get('runtime'))
  const models = [...new Set((query.get('models') ?? '').split(','))]
  return runtime !== null && [agent, area, ...models].every((name) => NAME.test(name)) ? { agent, runtime, area, models } : null
}

export const queryOfStart = ({ agent, runtime, area, models }: ChatStart): Record<string, string> => ({ chat: NEW_CHAT, agent, runtime, area, models: models.join(',') })

/** The agent with which a new conversation begins, when the address names it alone: where a page has just given it something to answer with. */
export const queryOfAgent = (agent: string): Record<string, string> => ({ chat: NEW_CHAT, agent })
export function agentOf(search: string): string | null {
  const query = new URLSearchParams(search)
  const agent = query.get('agent') ?? ''
  return query.get('chat') === NEW_CHAT && !query.has('runtime') && NAME.test(agent) ? agent : null
}
