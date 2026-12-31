/**
 * The doors of the support, in a Runtime that Nexgile runs for its customer (RDY-8, docs/agents/hosted-runtime.md#support): who asks to look inside, and the word of an administrator of the area. In every
 * other Runtime there is nothing at these addresses.
 */
import { listHelpLooks } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { HELP_ENDS, HELP_LOOKS, type HelpDoor, type HelpDoors, type HelpLook } from '../help-doors.ts'
import { actorOf } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'

const Time = z.iso.datetime()
const Door = z.object({
  id: Id,
  /** Who of Nexgile. */
  person: z.string(),
  /** As the Owner wrote it who asked. */
  reason: z.string(),
  askedBy: z.string().nullable(),
  askedAt: Time,
  /** How long it is open, from the first yes on. */
  hours: z.int(),
  /** Also texts of these areas: runs with what was in them, and conversations that an operator may read. Without, only numbers and the log. */
  withTexts: z.boolean(),
  areas: z.array(z.string()),
  state: z.enum(['asked', 'open', 'ended']),
  openedAt: Time.nullable(),
  until: Time.nullable(),
  endedAt: Time.nullable(),
  /** `outside`: the Owner or the support closed it in Studio, or the Runtime is not run by Nexgile any more. */
  endedWhy: z.enum(HELP_ENDS).nullable(),
  /** An administrator of this area said yes. */
  isYes: z.boolean(),
  /** How often something was looked at. The record of the area names each look. */
  looks: z.int(),
  lookedAt: Time.nullable(),
})
const example = {
  id: '0198d001-4c1f-7d2e-9a10-2b3c4d5e6f70', person: 'Kim Example', reason: 'Runs wait for a long time since noon', askedBy: 'Olivia Owner', askedAt: '2027-01-04T12:00:00.000Z', hours: 4, withTexts: false, areas: [], state: 'open' as const,
  openedAt: '2027-01-04T12:05:00.000Z', until: '2027-01-04T16:05:00.000Z', endedAt: null, endedWhy: null, isYes: true, looks: 2, lookedAt: '2027-01-04T12:20:00.000Z',
}

const nothingHere = () => new HttpError('not_found', 'There is nothing at this address.')
function doorsOf({ help }: Runtime, area: string): HelpDoors {
  if (!help?.isIn(area)) throw nothingHere()
  return help
}
const shown = ({ yes, ...door }: HelpDoor, area: string): z.input<typeof Door> => ({ ...door, isYes: yes.includes(area) })
const noSuchDoor = () => new HttpError('not_found', 'There is no such door in this area.')
const DoorPath = z.object({ area: z.string(), door: Id })
const READS = { kind: 'roles', roles: ['administrator', 'auditor'], people: true } as const
const WHO = { kind: 'roles', roles: ['administrator'], people: true } as const

function changed(door: HelpDoor | 'over' | null, area: string): { door: z.input<typeof Door> } {
  if (door === null) throw noSuchDoor()
  if (door === 'over') throw new HttpError('conflict', 'This door is closed already.', { reason: 'over' })
  return { door: shown(door, area) }
}

export const helpDoorRoutes = [
  route({
    id: 'help_doors.list',
    method: 'GET',
    path: '/api/v1/areas/:area/help-doors',
    who: READS,
    summary: 'In a Runtime that Nexgile runs for its customer: who of its support asks to look inside, who may at the moment, and who could within the last 30 days. The newest first. Every other Runtime has nothing here.',
    answer: z.object({ doors: z.array(Door) }),
    example: { answer: { doors: [example] } },
    handle: async ({ runtime, area }) => ({ doors: doorsOf(runtime, area).listFor(area).map((one) => shown(one, area)) }),
  }),
  route({
    id: 'help_doors.looks',
    method: 'GET',
    path: '/api/v1/areas/:area/help-doors/:door/looks',
    who: READS,
    summary: 'What the support looked at in this area through this door, the newest first, as the record of the area has it. Each look stands there before its answer goes out.',
    params: DoorPath,
    query: z.object({ /** `next` of the page before. */ before: z.coerce.number().int().min(1).max(2_147_483_647).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }),
    answer: z.object({
      looks: z.array(z.object({
        /** Of the entry in the record of the area. */
        number: z.int(),
        at: Time,
        /** `numbers`: how the machine is and how many runs there were. `log`: the log of the Runtime. The others show texts of this area. */
        what: z.enum(HELP_LOOKS),
        /** The run or the conversation. Null: none, or a list of them. */
        about: z.string().nullable(),
      })),
      next: z.int().nullable(),
    }),
    example: { answer: { looks: [{ number: 218, at: '2027-01-04T12:20:00.000Z', what: 'numbers', about: null }], next: null } },
    async handle({ runtime, area, params, query: { before, limit } }) {
      const door = doorsOf(runtime, area).listFor(area).find(({ id }) => id === params.door)
      if (!door) throw noSuchDoor()
      const found = await runtime.store.inArea(area, (tx) => listHelpLooks(tx, door.id, { limit: limit + 1, ...(before !== undefined && { before }) }), 'help_doors.looks')
      const page = found.slice(0, limit)
      return {
        looks: page.map(({ number, at, details }) => ({ number, at: typeof details.at === 'string' ? details.at : at.toISOString(), what: details.what as HelpLook, about: typeof details.about === 'string' ? details.about : null })),
        next: found.length > limit ? page.at(-1)!.number : null,
      }
    },
  }),
  route({
    id: 'help_doors.open',
    method: 'POST',
    path: '/api/v1/areas/:area/help-doors/:door/open',
    who: WHO,
    summary: 'Lets this one person of the support in, for the hours that the Owner asked for. It counts for this area alone. The door closes by itself.',
    params: DoorPath,
    errors: ['conflict'],
    answer: z.object({ door: Door }),
    example: { answer: { door: example } },
    async handle({ runtime, area, caller, params }) {
      const door = await doorsOf(runtime, area).open(area, params.door, actorOf(caller))
      runtime.log.info('help_opened', { door: params.door, area })
      return changed(door, area)
    },
  }),
  route({
    id: 'help_doors.close',
    method: 'POST',
    path: '/api/v1/areas/:area/help-doors/:door/close',
    who: WHO,
    summary: 'Refuses a door that somebody asked for, or closes one that is open, at once and for every area. It never opens again.',
    params: DoorPath,
    errors: ['conflict'],
    answer: z.object({ door: Door }),
    example: { answer: { door: { ...example, state: 'ended', endedAt: '2027-01-04T13:00:00.000Z', endedWhy: 'administrator' } } },
    async handle({ runtime, area, caller, params }) {
      const door = await doorsOf(runtime, area).close(area, params.door, actorOf(caller))
      runtime.log.info('help_closed', { door: params.door, area })
      return changed(door, area)
    },
  }),
]
