/**
 * The page "New parts" of an area (RDY-1, #2127): what each part needs and whether that is there, who turned it on and why, what stands still when it
 * goes off, and turning it. docs/agents/new-parts.md is its guide, and `@nexgile/agent-spec/parts` has the words of each part. None of this has a
 * switch: it is the switch, also where the part `settings` is off.
 */
import { type SettingAnswer, settingDigest } from '@nexgile/agent-runtime/area-settings'
import { getArea, getSettingProposal, listSettingProposals, listSwitchChanges, type SettingProposal, type SettingRow } from '@nexgile/agent-runtime/store'
import { NEED_KINDS, partsUnder } from '@nexgile/agent-spec/parts'
import { z } from 'zod'
import { AREA_FEATURES, type AreaFeature, hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { stopCode } from '../new-parts/stops.ts'
import type { Runtime } from '../runtime.ts'
import { settingRefusal } from './area-settings.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const PAGE = 200
const PREFIX = 'parts.'
const Number_ = z.int().min(1).max(2_147_483_647)
const Part = z.enum(AREA_FEATURES)

const Change = z.object({
  /** Of the settings of the area. A new change names the one that it replaces. */
  number: z.number(),
  part: z.string(),
  /** Null: back to what the settings file says. */
  on: z.boolean().nullable(),
  by: ChangedBy,
  /** The second administrator, where the settings file asks for two. */
  approvedBy: ChangedBy.nullable(),
  at: Time,
  reason: z.string(),
})

const Waiting = z.object({
  id: Id,
  part: z.string(),
  on: z.boolean().nullable(),
  by: ChangedBy,
  at: Time,
  reason: z.string(),
  /** Whoever agrees names it. */
  digest: z.string(),
})

const PartNow = z.object({
  name: Part,
  /** `waits`: it is turned on, and goes on by itself when the parts under it do. */
  state: z.enum(['on', 'off', 'waits']),
  /** Who says so. `file`: the settings file names it. `start`: the area began with it when it was made. `nobody`: it is off, as a part is that nobody turned on. */
  from: z.enum(['file', 'page', 'start', 'nobody']),
  /** Null: an administrator can turn it. `in_file`: the settings file names it, and only there it can go. `locked`: the settings file lets no page turn it. */
  fixed: z.enum(['in_file', 'locked']).nullable(),
  /** The parts under it that are off. They go on together with it. */
  lacks: z.array(Part),
  needs: z.array(z.object({
    kind: z.enum(NEED_KINDS),
    /** Without it the part cannot go on. Else some of it is not there. */
    must: z.boolean(),
    /** The roles of the models of which one is enough. */
    roles: z.array(z.string()),
    isThere: z.boolean(),
    /** What the service says that is there and cannot do it. */
    why: z.string().nullable(),
  })),
  /** The newest change on this page. */
  change: Change.nullable(),
})

type Names = ReadonlyMap<string, string>
const who = (names: Names, id: string) => ({ id, name: names.get(id) ?? null })
const partOf = (setting: string): string => setting.slice(PREFIX.length)
const switched = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)
type Row = Pick<SettingRow, 'number' | 'name' | 'by' | 'approvedBy' | 'at' | 'reason'>
const peopleIn = (rows: ReadonlyArray<Pick<Row, 'by' | 'approvedBy'>>): string[] => rows.flatMap(({ by, approvedBy }) => (approvedBy === null ? [by] : [by, approvedBy]))
const shown = (names: Names, { number, name, by, approvedBy, at, reason: why }: Row, on: boolean | null): z.input<typeof Change> => ({ number, part: partOf(name), on, by: who(names, by), approvedBy: approvedBy === null ? null : who(names, approvedBy), at, reason: why })

async function partsIn(runtime: Runtime, area: string): Promise<Array<z.input<typeof PartNow>>> {
  const { newParts, settings, settingsDesk } = runtime
  const needs = await newParts.needs(area, AREA_FEATURES)
  const now = AREA_FEATURES.map((name) => ({ name, setting: settingsDesk.one(area, `${PREFIX}${name}`) }))
  const names = await namesIn(runtime, area, peopleIn(now.flatMap(({ setting: { change } }) => (change ? [change.row] : []))))
  const [inFile, fromStart] = [newParts.inFile(area), newParts.fromStart(area)]
  return now.map(({ name, setting: { value, change, isLocked } }) => {
    const [isOn, isInFile] = [hasFeature(settings, area, name), inFile.includes(name)]
    return {
      name,
      state: isOn ? 'on' : value === true ? 'waits' : 'off',
      from: isInFile ? 'file' : change && change.row.value !== null && change.not === null ? 'page' : fromStart.includes(name) ? 'start' : 'nobody',
      fixed: isInFile ? 'in_file' : isLocked ? 'locked' : null,
      lacks: partsUnder(name).filter((under) => !hasFeature(settings, area, under)),
      needs: (needs.get(name) ?? []).map((need) => ({ ...need, roles: [...need.roles] })),
      change: change && shown(names, change.row, switched(change.row.value)),
    }
  })
}

async function waitingIn(runtime: Runtime, area: string, all: readonly SettingProposal[]): Promise<Array<z.input<typeof Waiting>>> {
  const ours = all.filter(({ name }) => name.startsWith(PREFIX))
  const names = await namesIn(runtime, area, ours.map(({ by }) => by))
  return ours.map(({ id, name, value, by, at, reason: why }) => ({ id, part: partOf(name), on: switched(value), by: who(names, by), at, reason: why, digest: settingDigest(value) }))
}

const Turned = z.object({ part: z.string(), /** `waits`: another administrator has to agree first. `unchanged`: it was so already. */ state: z.enum(['changed', 'waits', 'unchanged']), number: z.number().nullable(), proposal: Id.nullable() })
function turnedOf(part: string, answer: SettingAnswer): z.input<typeof Turned> {
  if (answer.kind === 'refused') return { part, state: 'unchanged', number: null, proposal: null }
  return answer.kind === 'changed' ? { part, state: 'changed', number: answer.number, proposal: null } : { part, state: 'waits', number: null, proposal: answer.proposal }
}

/** Of several parts, the one that the refusal is about. What speaks against it keeps its own words: whoever goes on names them in `knows`. */
const aboutPart = (error: HttpError, part: string): HttpError => {
  const fields = error.more.reason === 'to_confirm' ? error.more.fields ?? [] : (error.more.fields ?? [{ message: error.message }]).map(({ message }) => ({ field: `parts.${part}`, message }))
  return new HttpError(error.code, error.message, { ...error.more, fields })
}

/** One that waits, and is about a part: the other ones have the routes of the settings. */
async function assertAboutPart({ store }: Runtime, area: string, id: string): Promise<string> {
  const proposal = await store.inArea(area, (tx) => getSettingProposal(tx, { id }), 'new_parts.proposal')
  if (!proposal?.name.startsWith(PREFIX)) throw new HttpError('not_found', 'No change of a part with this number waits in this area.')
  return partOf(proposal.name)
}

/** The lowest first: what stands on a part goes on after it. */
const inTurn = <T extends { part: AreaFeature }>(parts: readonly T[]): T[] => parts.toSorted((one, other) => (partsUnder(other.part).includes(one.part) ? -1 : partsUnder(one.part).includes(other.part) ? 1 : partsUnder(one.part).length - partsUnder(other.part).length))

const READS = { kind: 'roles', roles: ['administrator', 'auditor'] } as const
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const
const Why = reason('says nothing: write why, for the record')
const Knows = z.array(z.string().regex(/^[a-z_]{1,40}$/, 'is not the name of a doubt')).max(40).optional()
const KNOWS = 'When work stands still with it, the answer is `to_confirm` and says what, and the same request with `knows` does it all the same.'

export const newPartRoutes = [
  route({
    id: 'new_parts.list',
    method: 'GET',
    path: '/api/v1/areas/:area/new-parts',
    who: READS,
    summary: 'The parts that an administrator turns on and off in this area: whether each one is on, who says so, what it needs and whether that is there.',
    answer: z.object({
      timeZone: z.string(),
      parts: z.array(PartNow),
      /** The parts that the area began with when it was made and that the settings file does not name. Empty: it was there before parts were on from the start, or it began without one. */
      began: z.array(Part),
      /** Nobody does real work here: the settings file says so, or the whole Runtime is one for development. So somebody can turn on all parts at once. */
      isForTests: z.boolean(),
      /** What waits for another administrator, the oldest first. */
      waiting: z.array(Waiting),
    }),
    async handle({ runtime, area }) {
      const [zone, all] = await runtime.store.inArea(area, async (tx) => [(await getArea(tx))!.timeZone, await listSettingProposals(tx)] as const, 'new_parts.list')
      // another copy of the Runtime may have made a change a moment ago
      await runtime.areaSettings.look()
      return { timeZone: zone, parts: await partsIn(runtime, area), began: [...runtime.newParts.fromStart(area)], isForTests: runtime.settings.development !== null || runtime.settings.areas.some(({ id, forTests }) => id === area && forTests), waiting: await waitingIn(runtime, area, all) }
    },
  }),
  route({
    id: 'new_parts.changes',
    method: 'GET',
    path: '/api/v1/areas/:area/new-parts/changes',
    who: READS,
    summary: 'When parts were turned on and off, by whom and why, the newest first. None is ever deleted.',
    query: z.object({
      part: Part.optional(),
      /** `next` of the page before. */
      before: z.coerce.number().pipe(Number_).optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(50),
    }),
    answer: z.object({ changes: z.array(Change), next: z.number().nullable() }),
    async handle({ runtime, area, query: { part, before, limit } }) {
      const rows = await runtime.store.inArea(area, (tx) => listSwitchChanges(tx, { startsWith: PREFIX, ...(part && { name: `${PREFIX}${part}` }), ...(before !== undefined && { before }), limit: limit + 1 }), 'new_parts.changes')
      const page = rows.slice(0, limit)
      const names = await namesIn(runtime, area, peopleIn(page))
      return { changes: page.map(({ on, ...row }) => shown(names, row, on)), next: rows.length > limit ? page.at(-1)!.number : null }
    },
  }),
  route({
    id: 'new_parts.stops',
    method: 'GET',
    path: '/api/v1/areas/:area/new-parts/:part/stops',
    who: READS,
    summary: 'What stands still when this part goes off now, such as open conversations or schedules. Nothing of it is deleted, and it goes on when the part is on again.',
    params: z.object({ area: z.string(), part: Part }),
    answer: z.object({
      stops: z.array(z.object({
        /** Such as `conversations`, `releases`, or the name of a setting. */
        what: z.string(),
        count: z.number(),
        /** Of parts, packages and settings: the first of them. */
        names: z.array(z.string()),
        /** With this in `knows`, whoever turns the part off says that they have read it. */
        code: z.string(),
      })),
    }),
    async handle({ runtime, area, params: { part } }) {
      await runtime.areaSettings.look()
      if (!hasFeature(runtime.settings, area, part)) return { stops: [] }
      const stopsOf = await runtime.newParts.stops(area)
      const all = await runtime.store.inArea(area, (tx) => stopsOf(tx, part, runtime.clock.now()), 'new_parts.stops')
      return { stops: all.map((one) => ({ ...one, code: stopCode(one) })) }
    },
  }),
  route({
    id: 'new_parts.turn',
    method: 'POST',
    path: '/api/v1/areas/:area/new-parts',
    who: CHANGES,
    summary: `Turns parts on or off: all of them, or none. It holds in every running copy of the Runtime within five seconds, without a restart, and turning off deletes nothing. A part goes on only together with the parts under it, and when what it cannot work without is there. \`replaces\` is the number of the newest change of each part, so that nobody writes over a change that they have not seen. ${KNOWS} Where another administrator has to agree, the answer is \`waits\`.`,
    body: z.strictObject({
      parts: z.array(z.strictObject({ part: Part, on: z.boolean(), replaces: Number_.nullable() })).min(1).max(AREA_FEATURES.length)
        .refine((parts) => new Set(parts.map(({ part }) => part)).size === parts.length, 'names a part twice'),
      reason: Why,
      knows: Knows,
    }),
    errors: ['conflict', 'forbidden'],
    answer: z.object({ parts: z.array(Turned) }),
    async handle({ runtime, area, caller, body }) {
      const by = personOf(caller).id
      const answers = await runtime.settingsDesk.changeTogether(area, inTurn(body.parts).map(({ part, on, replaces }) => ({ name: `${PREFIX}${part}`, value: on, replaces })), { by, reason: body.reason, ...(body.knows && { knows: body.knows }) })
      const refused = answers.find(({ answer }) => answer.kind === 'refused' && answer.code !== 'unchanged')
      if (refused?.answer.kind === 'refused') throw aboutPart(settingRefusal(refused.answer), partOf(refused.name))
      const turned = answers.map(({ name, answer }) => turnedOf(partOf(name), answer))
      for (const { part, state } of turned) if (state === 'changed') runtime.log.info('part_turned', { area, part, on: body.parts.find((one) => one.part === part)!.on, by })
      return { parts: turned }
    },
  }),
  route({
    id: 'new_parts.approve',
    method: 'POST',
    path: '/api/v1/areas/:area/new-parts/waiting/:proposal/approve',
    who: CHANGES,
    summary: `Agrees to what another administrator wants to turn on or off. From then on it holds. Nobody agrees to their own. ${KNOWS}`,
    params: z.object({ area: z.string(), proposal: Id }),
    body: z.strictObject({ digest: z.string().regex(/^[0-9a-f]{64}$/, 'is not the digest of a value'), knows: Knows }),
    errors: ['conflict', 'forbidden'],
    answer: Turned,
    async handle({ runtime, area, caller, params: { proposal }, body }) {
      const part = await assertAboutPart(runtime, area, proposal)
      const answer = await runtime.settingsDesk.agree(area, proposal, personOf(caller).id, body.digest, body.knows)
      if (answer.kind === 'refused') throw aboutPart(settingRefusal(answer), part)
      return turnedOf(part, answer)
    },
  }),
  route({
    id: 'new_parts.refuse',
    method: 'POST',
    path: '/api/v1/areas/:area/new-parts/waiting/:proposal/refuse',
    who: CHANGES,
    summary: 'Refuses what another administrator wants to turn, or takes your own back. Nothing changes.',
    params: z.object({ area: z.string(), proposal: Id }),
    body: z.strictObject({ reason: Why }),
    errors: ['conflict'],
    answer: z.object({ state: z.enum(['refused', 'withdrawn']) }),
    async handle({ runtime, area, caller, params: { proposal }, body }) {
      await assertAboutPart(runtime, area, proposal)
      const answer = await runtime.settingsDesk.refuse(area, proposal, personOf(caller).id, body.reason)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      return { state: answer.state }
    },
  }),
]

