/**
 * Schedules that call a web address by themselves (STP-6, #2174), for a page and for programs: make one, change it, take it away, and call at once what a form
 * says. The other buttons and the history are those of every schedule (`schedules.ts`). Each is a setting of the area, `schedules.call__<name>`, so its changes
 * have a reason and stand in the record. docs/agents/schedules.md is the page.
 */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { type AreaSchedule, isCallKey, type ScheduleCall, scheduleSchema } from '@nexgile/agent-runtime/schedules'
import { z } from 'zod'
import { whyNotMade } from '../area-settings/schedules.ts'
import { hasFeature } from '../features.ts'
import { actorOf, type Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { route } from '../http/routes.ts'
import { rolesOf } from '../runs/may-see.ts'
import type { Runtime } from '../runtime.ts'
import { readValue } from '../settings.ts'
import { Replaces, Result, resultOf, settingRefusal, Why } from './area-settings.ts'
import { RunStarted } from './schedules.ts'
import { idempotencyKey, refusedStart } from './starts.ts'

const CALL = '/api/v1/areas/:area/schedules/calls/:name'
/** As for every setting of the area, and here also a key of this role. */
const MAKES = { kind: 'roles', roles: ['administrator'] } as const
const params = z.object({ area: z.string(), /** Eight small letters or digits behind `call__`: `call__k3f9a2xy`. For a new one, any that nobody has. */ name: z.string().refine(isCallKey, 'is no name of a schedule that calls an address, such as "call__k3f9a2xy"') })
/** As `schedules.look` and the setting `schedules.<name>` take it: docs/agents/schedules.md. */
const Value = z.record(z.string(), z.unknown())

const makerOf = (caller: Caller): string => {
  const { kind, id } = actorOf(caller)
  return kind === 'person' ? id : `key:${id}`
}

/** Whoever runs the installation can keep the settings of an area in the file alone. */
function assertPages({ settings }: Runtime, area: string): void {
  if (!hasFeature(settings, area, 'settings')) throw new HttpError('forbidden', 'The schedules of this area stand in the settings file of the installation, because its part "settings" is off.', { reason: 'only_in_file' })
}

export const scheduleCallRoutes = [
  route({
    id: 'schedules.keep_call',
    method: 'PUT',
    path: CALL,
    feature: 'schedules',
    who: MAKES,
    summary: 'Makes a schedule that calls a web address, or changes it: the connection of the area, the method, the path, what is sent, the expected answer and the times. With another method than GET or HEAD it needs a role that the area names in `callMakers`. The same request twice makes one change.',
    params,
    body: z.strictObject({ value: Value, replaces: Replaces, reason: Why }),
    errors: ['conflict', 'too_large'],
    answer: Result,
    async handle({ runtime, area, caller, params: { name }, body: { value, replaces, reason } }) {
      assertPages(runtime, area)
      return resultOf(await runtime.settingsDesk.change(area, { name: `schedules.${name}`, value: value as Json, replaces, reason, by: makerOf(caller) }))
    },
  }),
  route({
    id: 'schedules.remove_call',
    method: 'POST',
    path: `${CALL}/remove`,
    feature: 'schedules',
    who: MAKES,
    summary: 'Takes away a schedule that calls a web address. A call that has gone out is not taken back, and its history and its runs stay.',
    params,
    body: z.strictObject({ replaces: Replaces, reason: Why }),
    errors: ['conflict'],
    answer: Result,
    async handle({ runtime, area, caller, params: { name }, body: { replaces, reason } }) {
      assertPages(runtime, area)
      return resultOf(await runtime.settingsDesk.goBack(area, { name: `schedules.${name}`, to: 0, replaces, reason, by: makerOf(caller) }))
    },
  }),
  route({
    id: 'schedules.try_call',
    method: 'POST',
    path: `${CALL}/try`,
    feature: 'schedules',
    who: MAKES,
    summary: 'Calls the address once and at once as this value says, before somebody keeps it. It is a run like those of the clock, with the same rules, limits and record, and `schedules.history` has it under this name. With the header Idempotency-Key, the same request can be sent again. What is kept is called with `schedules.start`.',
    params,
    body: z.strictObject({ value: Value }),
    errors: ['conflict', 'unavailable', 'too_many'],
    status: 201,
    answer: RunStarted,
    async handle({ runtime, area, caller, request, params: { name }, body }) {
      assertPages(runtime, area)
      const { areaSettings, schedules, settingsDesk } = runtime
      // another copy of the Runtime may have changed a connection or a role a moment ago
      await areaSettings.look()
      const wrong = settingsDesk.problemOf(area, `schedules.${name}`, body.value as Json)
      if (wrong) throw settingRefusal(wrong)
      const reading = readValue<AreaSchedule>(scheduleSchema, body.value as Json)
      const value = (reading as { value: AreaSchedule & { call: ScheduleCall } }).value
      const mayNot = whyNotMade(value.call.method, areaSettings.of(area, 'callMakers'), rolesOf(caller, area))
      if (mayNot !== null) throw new HttpError('forbidden', mayNot, { reason: 'not_allowed' })
      const key = idempotencyKey(request)
      const result = await schedules.callNow(area, name, value, actorOf(caller), key === undefined ? {} : { idempotencyKey: key })
      if (result.kind === 'refused') throw refusedStart(result)
      return { runId: result.runId, isNew: result.isNew, waitsFor: result.waitsFor }
    },
  }),
]
