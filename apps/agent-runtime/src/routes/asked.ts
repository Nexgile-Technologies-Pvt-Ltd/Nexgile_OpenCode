/** For the Console: which of our agents others may ask over A2A, who of them, and how often that happens (OPN-4). docs/agents/asked-by-others.md */
import { z } from 'zod'
import { cardFor, changeOffered, COUNTED_DAYS, offersOf, possibleCallers, switchArea } from '../asked/desk.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const FEATURE = { feature: 'a2a' } as const
const ADMINISTRATOR = { kind: 'roles', roles: ['administrator'], people: true } as const
const SEES = { kind: 'roles', roles: ['builder', 'operator', 'auditor', 'administrator'] } as const
const AREA = '/api/v1/areas/:area/asked'
const Why = reason('says why: it stands in the record of the area')
/** The version of what the person has before them. 0: nobody has said anything yet. */
const Seen = z.int().min(0)

const Name = { kind: z.enum(['workflow', 'agent']), package: z.string().min(1).max(200), /** The id of the workflow or of the agent in the package. */ name: z.string().min(1).max(200) }
const Changed = z.object({ at: Time, by: ChangedBy })
const Offer = z.object({
  ...Name,
  title: z.string(),
  packageTitle: z.string(),
  /** The version of the active release. Null: it is not in it any more, and nobody can ask it. */
  release: z.string().nullable(),
  /** Where others find its card. Null: nobody has switched it on yet. */
  card: z.string().nullable(),
  on: z.boolean(),
  version: z.int(),
  changed: Changed.nullable(),
  /** Whether programs can ask for it in their own name. */
  forPrograms: z.boolean(),
  /** Whether they can in the name of people, with a token of the sign-in service. */
  forPeople: z.boolean(),
  /** `sign_in`: only people start it, and this Runtime takes no tokens of a sign-in service (`signIn.programs` in its settings). So nobody can ask it. */
  needs: z.enum(['sign_in']).nullable(),
  callers: z.array(z.object({ key: Id, name: z.string(), /** What the sign-in service of the company calls it, for a program that comes with its token. */ clientId: z.string().nullable(), hasEnded: z.boolean() })),
  asked: z.object({ tasks: z.int(), failed: z.int(), lastAt: Time.nullable(), /** Who asked last, at most five. */ by: z.array(z.object({ key: Id, name: z.string(), tasks: z.int(), lastAt: Time })) }),
  /** The newest reasons for which somebody was refused, at most five. `key` null: nobody that is known here. */
  refused: z.array(z.object({ key: Id.nullable(), name: z.string().nullable(), code: z.string(), message: z.string(), count: z.int(), lastAt: Time })),
})

export const askedRoutes = [
  route({
    id: 'asked.list',
    method: 'GET',
    path: AREA,
    who: SEES,
    ...FEATURE,
    summary: 'The workflows and the agents of the active releases that agents of other platforms can ask over A2A: whether each is switched on, who may ask it, how often that happened, and what was refused.',
    answer: z.object({
      /** Whether the area is asked at all. */
      on: z.boolean(),
      version: z.int(),
      changed: Changed.nullable(),
      /** For so many days it is counted. */
      days: z.int(),
      timeZone: z.string(),
      offers: z.array(Offer),
    }),
    async handle({ runtime, area }) {
      const { served, offers } = await offersOf(runtime, area)
      const names = await namesIn(runtime, area, [...new Set([...(served.changedBy === null ? [] : [served.changedBy]), ...offers.flatMap(({ changed }) => changed?.by ?? [])])])
      const changed = (at: Date, by: string) => ({ at, by: { id: by, name: names.get(by) ?? null } })
      return {
        on: served.isOn, version: served.version, changed: served.changedAt && served.changedBy !== null ? changed(served.changedAt, served.changedBy) : null, days: COUNTED_DAYS,
        timeZone: runtime.settings.areas.find(({ id }) => id === area)!.timeZone,
        offers: offers.map(({ isOn, changed: last, ...offer }) => ({ ...offer, on: isOn, changed: last && changed(last.at, last.by) })),
      }
    },
  }),
  route({
    id: 'asked.callers',
    method: 'GET',
    path: `${AREA}/callers`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'The programs that can be named for an agent: the access keys that may ask agents or start runs, and those that the sign-in service of the company knows.',
    answer: z.object({ callers: z.array(z.object({ key: Id, name: z.string(), role: z.string(), clientId: z.string().nullable(), endsAt: Time, lastUsedAt: Time.nullable() })) }),
    handle: async ({ runtime, area }) => ({ callers: await possibleCallers(runtime, area) }),
  }),
  route({
    id: 'asked.switch',
    method: 'POST',
    path: `${AREA}/switch`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Switches the whole area on or off for agents of other platforms. While it is off, none of its agents is there for them. What was said about each stays.',
    body: z.strictObject({ on: z.boolean(), seen: Seen, reason: Why }),
    answer: z.object({ version: z.int() }),
    errors: ['conflict'],
    handle: async ({ runtime, area, caller, body }) => {
      const version = await switchArea(runtime, area, { ...body, actor: personOf(caller) })
      runtime.namesGone.soon(area)
      return { version }
    },
  }),
  route({
    id: 'asked.change',
    method: 'POST',
    path: `${AREA}/offers`,
    who: ADMINISTRATOR,
    ...FEATURE,
    summary: 'Says whether agents of other platforms can ask for a workflow or an agent, and which programs may. Its address comes with the first time and stays.',
    body: z.strictObject({ ...Name, on: z.boolean(), callers: z.array(Id).max(500), seen: Seen, reason: Why }),
    answer: z.object({ version: z.int(), card: z.string() }),
    errors: ['conflict'],
    handle: async ({ runtime, area, caller, body: { kind, package: pack, name, ...change } }) => {
      const changed = await changeOffered(runtime, area, { kind, package: pack, name }, { ...change, actor: personOf(caller) })
      runtime.namesGone.soon(area)
      return changed
    },
  }),
  route({
    id: 'asked.card',
    method: 'GET',
    path: `${AREA}/card`,
    who: SEES,
    ...FEATURE,
    summary: 'The card of a workflow or an agent as others read it, or would read it once it is switched on.',
    query: z.object(Name),
    answer: z.object({ url: z.string(), /** As A2A 1.0 has it. */ card: z.record(z.string(), z.unknown()) }),
    handle: ({ runtime, area, query }) => cardFor(runtime, area, query),
  }),
]
