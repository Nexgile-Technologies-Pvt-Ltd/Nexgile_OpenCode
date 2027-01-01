/**
 * The sealed boxes in which code of an area runs (SBX-1): what a program in them can do, how strong their walls are, and the switch with which an
 * administrator allows it. docs/agents/sealed-box.md is the page. An area without the part `sealed_box` has none of this.
 */
import type { AreaCode } from '@nexgile/agent-runtime/code'
import { BOX_LIMITS, BOX_TRIAL_KINDS, BOX_WAYS } from '@nexgile/agent-runtime/contracts'
import { z } from 'zod'
import { reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const Count = z.number()

const Box = z.object({
  /** Whether code may run in this area. Null: nobody has ever allowed it. */
  switch: z.object({ isOn: z.boolean(), reason: z.string(), by: ChangedBy, at: Time }).nullable(),
  /** `none`: the settings of the Runtime name no service that makes boxes. `silent`: nobody can say now how it is. In both cases code is refused. */
  service: z.enum(['there', 'none', 'silent']),
  /** With `silent`: what is wrong, such as that the service does not take the key of this Runtime. Null: it does not answer. */
  why: z.string().nullable(),
  /** How the service is. Null when nobody can say. It is the same for all areas. */
  state: z
    .object({
      /** `gvisor`: each box has a kernel of its own. `container`: it has not, and only programs of packages run in it. Null: no code runs, and `why` says for what reason. */
      way: z.enum(BOX_WAYS).nullable(),
      why: z.string().nullable(),
      /** What one program may have at most. `memory`, `disk` and `output` are bytes. */
      limits: z.object({ seconds: Count, memory: Count, processes: Count, disk: Count, output: Count, files: Count }),
      atWork: Count,
      /** Boxes at the same time. */
      most: Count,
      waiting: Count,
      /** 95 of 100 of the last boxes began within so many milliseconds. Null: there was none yet. */
      startMs: Count.nullable(),
      /** What a program of the Runtime itself tried from the inside, at the start of the service and each day since. */
      trials: z.array(z.object({ about: z.enum(BOX_TRIAL_KINDS), what: z.string(), refused: z.boolean() })),
      triedAt: z.iso.datetime().nullable(),
    })
    .nullable(),
  /** Programs of this area that came to a limit since midnight, by the limit. */
  brokenOff: z.array(z.object({ limit: z.enum(BOX_LIMITS), times: Count })),
})

async function boxOf(runtime: Runtime, area: string): Promise<z.input<typeof Box>> {
  const { switch: found, service, why, brokenOff }: AreaCode = await runtime.code.look(area)
  const names = await namesIn(runtime, area, found ? [found.by] : [])
  return {
    switch: found && { isOn: found.isOn, reason: found.reason, by: { id: found.by, name: names.get(found.by) ?? null }, at: found.at },
    service: typeof service === 'string' ? service : 'there',
    why,
    state: typeof service === 'string' ? null : service,
    brokenOff,
  }
}

export const boxRoutes = [
  route({
    id: 'box.get',
    method: 'GET',
    path: '/api/v1/areas/:area/box',
    feature: 'sealed_box',
    who: { kind: 'roles', roles: ['administrator', 'operator', 'auditor'] },
    summary: 'The sealed boxes in which code runs: whether an administrator has allowed it in this area, what a program in a box can do, how strong its walls are, and how many boxes are at work.',
    answer: Box,
    handle: ({ runtime, area }) => boxOf(runtime, area),
  }),
  route({
    id: 'box.set',
    method: 'PUT',
    path: '/api/v1/areas/:area/box',
    feature: 'sealed_box',
    who: { kind: 'roles', roles: ['administrator'], people: true },
    summary: 'Allows that code of packages and agents runs in this area, or forbids it again. It holds from the next program on; one that is at work comes to its end. Who did it and why stands in the record of the area.',
    body: z.strictObject({ isOn: z.boolean(), reason: reason('says nothing: write why, for the record') }),
    answer: Box,
    async handle({ runtime, area, caller, body }) {
      await runtime.code.turn(area, body.isOn, body.reason, personOf(caller))
      return await boxOf(runtime, area)
    },
  }),
]
