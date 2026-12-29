/**
 * Calendly: kinds of dates, free times, a link for one date, and the dates that were made. https://developer.calendly.com/api-docs
 *
 * Its records are named by an address, such as `https://api.calendly.com/event_types/AAAAAAAAAAAAAAAA`. It stands in the input and in the output as it is.
 */
import { BadInput } from '../calls/fill.ts'
import type { Json, JsonObject } from '../json.ts'
import { isText } from './common.ts'
import type { AppFunctions, AppPrepares, AskHow, FunctionParts } from './index.ts'

function idOf(value: Json | undefined, kind: 'event_types' | 'scheduled_events', what: string): string {
  const found = typeof value === 'string' ? new RegExp(`^https://api\\.calendly\\.com/${kind}/([A-Za-z0-9-]{1,64})$`).exec(value) : null
  if (!found) throw new BadInput(`"${what}" has to be the address that Calendly gives it, such as "https://api.calendly.com/${kind}/AAAAAAAAAAAAAAAA".`)
  return found[1]!
}
const inUtc = (at: number): string => new Date(at).toISOString()
const timeOf = (value: Json | undefined, what: string): string => {
  const at = Date.parse(String(value))
  if (Number.isNaN(at)) throw new BadInput(`"${what}" is no time.`)
  return inUtc(at)
}

/** Whose they are: those of the account, or those of its whole company. */
const whose = async ({ input: { ofEverybody }, ask }: Pick<FunctionParts, 'input'> & { ask: AskMe }): Promise<JsonObject> => {
  const { uri, current_organization: company } = ((await ask({ method: 'GET', path: '/users/me' })).value as { resource: JsonObject }).resource
  return ofEverybody === true ? { company: company! } : { person: uri! }
}
type AskMe = (request: { method: 'GET'; path: string }) => Promise<{ value: Json | undefined }>
const [MINUTE, DAY] = [60_000, 86_400_000]

export const PREPARE: AppPrepares[string] = {
  whose,
  dates: async (parts) => ({ ...(await whose(parts)), ...(isText(parts.input.from) && { from: timeOf(parts.input.from, 'from') }), ...(isText(parts.input.until) && { until: timeOf(parts.input.until, 'until') }) }),
  'free-times': ({ input: { type, from, until }, now }) => {
    idOf(type, 'event_types', 'type')
    // a time that is over is refused, and "from now on" would be over when it arrives
    const start = Math.max(isText(from) ? Date.parse(timeOf(from, 'from')) : 0, now().getTime() + MINUTE)
    const end = isText(until) ? Date.parse(timeOf(until, 'until')) : start + 7 * DAY
    if (end <= start) throw new BadInput('"until" lies before "from", or it is over.')
    if (end - start > 31 * DAY) throw new BadInput('Calendly looks at 31 days at most. Ask for a shorter time.')
    return { from: inUtc(start), until: inUtc(end) }
  },
}

interface Canceled { canceled_by: string; reason: string | null; created_at: string }
const cancellation = async ({ ask }: Pick<FunctionParts, 'ask'>, id: string): Promise<Canceled | undefined> => {
  const { resource } = (await ask({ method: 'GET', path: '/scheduled_events/{id}' }, { id })).value as unknown as { resource: { status: string; cancellation?: Canceled } }
  return resource.status === 'canceled' ? resource.cancellation : undefined
}

export const RUN: AppFunctions[string] = {
  /** Until somebody has the link, nothing has happened: a second one is no harm. */
  async 'make-link'({ input, ask }) {
    idOf(input.type, 'event_types', 'type')
    return (await ask({ method: 'POST', path: '/scheduling_links', body: { max_event_count: 1, owner: '${input.type}', owner_type: 'EventType' } }, undefined, { prepares: true, mayRepeat: true })).value!
  },
  async guests({ input, limit, ask }) {
    const all: Json[] = []
    for (let next: Json | undefined = ''; next !== null && next !== undefined && all.length <= limit; ) {
      const { value } = await ask({ method: 'GET', path: '/scheduled_events/{id}/invitees', query: { count: '100', page_token: '${input.next}' } }, { id: idOf(input.date, 'scheduled_events', 'date'), ...(next !== '' && { next }) })
      const page = value as unknown as { collection: Json[]; pagination: { next_page_token: string | null } }
      all.push(...page.collection)
      next = page.pagination.next_page_token
    }
    return all
  },
  /** Looks first, so that a second try does not cancel twice, and the guests get one mail. */
  async 'cancel-date'({ input, ask }) {
    const id = idOf(input.date, 'scheduled_events', 'date')
    const before = await cancellation({ ask }, id)
    if (before) return before as unknown as Json
    const cancel = (how?: AskHow) => ask({ method: 'POST', path: '/scheduled_events/{id}/cancellation', body: { reason: '${input.reason}' } }, { ...input, id }, how)
    const { status, value } = await cancel({ mayRepeat: true, takes: [403] })
    if (status !== 403) return (value as JsonObject).resource!
    // refused: it is canceled by now, by our request whose answer was lost or by somebody else. Or we may not, and then it says so once more
    return ((await cancellation({ ask }, id)) as unknown as Json) ?? ((await cancel()).value as JsonObject).resource!
  },
}
