/** Whether the traces of an area may hold what goes in and out of its steps, and until when (CNS-5). */
import { addAreaEvent } from '@nexgile/agent-runtime/record'
import { getTraceContent, setTraceContent } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HttpError } from '../http/errors.ts'
import { reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { personOf } from './people.ts'

const LONGEST_DAYS = 31
const PATH = '/api/v1/areas/:area/telemetry/content'

export const telemetryRoutes = [
  route({
    id: 'telemetry.content',
    method: 'GET',
    path: PATH,
    who: { kind: 'roles', roles: ['operator', 'auditor', 'administrator'] },
    summary: 'Whether the traces of the area hold what goes in and out of its steps now, and until when.',
    /** `tracesGoOut`: the settings of the Runtime name a collector for traces. */
    answer: z.object({ tracesGoOut: z.boolean(), from: Time.nullable(), until: Time.nullable() }),
    handle: async ({ runtime, area }) => {
      const { store, clock, settings } = runtime
      const content = await store.inArea(area, (tx) => getTraceContent(tx))
      const isOn = content !== null && content.until > clock.now()
      return { tracesGoOut: settings.telemetry.openTelemetry?.traces === true, from: isOn ? content.from : null, until: isOn ? content.until : null }
    },
  }),
  route({
    id: 'telemetry.show_content',
    method: 'PUT',
    path: PATH,
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: `From now on, and for ${LONGEST_DAYS} days at most, the traces of the area hold what goes in and out of its steps, with personal data. The name and the reason stand in the record of the area.`,
    body: z.strictObject({ until: z.iso.datetime({ offset: true }), reason: reason('say why the content is needed') }),
    errors: ['conflict'],
    answer: null,
    handle: async ({ runtime, area, body, caller }) => {
      const { store, clock, settings } = runtime
      const actor = personOf(caller)
      if (settings.telemetry.openTelemetry?.traces !== true) throw new HttpError('conflict', 'No traces go out of this Runtime: the setting "telemetry.openTelemetry" is missing.', { reason: 'no_traces' })
      const from = clock.now()
      const until = new Date(body.until)
      const days = (until.getTime() - from.getTime()) / 86_400_000
      if (!(days > 0 && days <= LONGEST_DAYS)) throw new HttpError('bad_request', 'The end is not in the time that is allowed.', { fields: [{ field: 'until', message: `has to lie in the next ${LONGEST_DAYS} days` }] })
      await store.inArea(area, async (tx) => {
        await setTraceContent(tx, { from, until })
        await addAreaEvent(tx, clock, { type: 'telemetry.content_on', v: 1, actor, details: { from: from.toISOString(), until: until.toISOString(), reason: body.reason } })
      })
    },
  }),
  route({
    id: 'telemetry.hide_content',
    method: 'DELETE',
    path: PATH,
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'From now on the traces of the area hold no content any more. What the collector has stays there.',
    answer: null,
    handle: async ({ runtime, area, caller }) => {
      const { store, clock } = runtime
      const actor = personOf(caller)
      const now = clock.now()
      await store.inArea(area, async (tx) => {
        const content = await getTraceContent(tx)
        if (!content || content.until <= now) return
        // What happened until now still goes out as it was allowed
        await setTraceContent(tx, content.from < now ? { from: content.from, until: now } : null)
        await addAreaEvent(tx, clock, { type: 'telemetry.content_off', v: 1, actor, details: {} })
      })
    },
  }),
]
