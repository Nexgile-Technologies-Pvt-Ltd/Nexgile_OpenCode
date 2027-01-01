/**
 * The settings of an area that administrators change in the Console (BAS-2, #1981): what holds and where it comes from, every change with who, when and
 * why, the second administrator, and the way back. docs/agents/area-settings.md is the page. An area without the part `settings` has none of this.
 */
import { differencesOf, type SettingAnswer, settingDigest, type SettingRefusal } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { getArea, getSetting, listSettingChanges, listSettingProposals, type SettingRow } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { SETTINGS_OF_THE_FILE } from '../area-settings/names.ts'
import { HttpError, type HttpErrorCode } from '../http/errors.ts'
import { Id, reason, Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import type { Runtime } from '../runtime.ts'
import { problemOfImproving } from '../settings.ts'
import { DAYS, given, SettingName, spanOfDays, WHICH } from './change-fields.ts'
import { ChangedBy, namesIn, personOf } from './people.ts'

const PAGE = 200
/** Any JSON. */
const Value = z.unknown()
const Number_ = z.int().min(1).max(2_147_483_647)

const Change = z.object({
  /** Counts all changes of the area. */
  number: z.number(),
  name: z.string(),
  by: ChangedBy,
  /** The second administrator. Null: none was needed. */
  approvedBy: ChangedBy.nullable(),
  at: Time,
  reason: z.string(),
  /** The change of this name before. Null: it was the first one. */
  replaces: z.number().nullable(),
  /** The change whose value this one took again, 0 for what the settings file says. Null: a new value. */
  backTo: z.number().nullable(),
})
const Difference = z.object({ path: z.array(z.string()), /** Missing: it was not there. */ before: Value.optional(), after: Value.optional() })
const Differences = { differences: z.array(Difference), /** There are more than the list has. */ more: z.boolean() }

export const Setting = z.object({
  name: z.string(),
  /** What holds in the area, as the settings file writes it. Null: nothing. The rules of the organisation can make it stricter: `area.get` says what the two are together. */
  value: Value,
  /** `file`: what the settings file says. `console`: what somebody has set here. `both`: the two joined, or the one from here in place of that of the file. `program`: nobody has said anything, and the Runtime takes this. */
  from: z.enum(['file', 'console', 'both', 'program', 'nothing']),
  /** What the settings file says. Null: nothing. */
  file: Value,
  /** `free`: any value. `stricter`: nothing that allows more than the settings file. `locked`: the settings file locks it. `unknown`: this version of the Runtime does not know it. */
  may: z.enum(['free', 'stricter', 'locked', 'unknown']),
  /** When another administrator has to agree. `looser`: to a value that allows more than the one that holds. */
  second: z.enum(['never', 'looser', 'always']),
  /** `kept`: a run that has begun goes on with the value of before. */
  forRuns: z.enum(['kept', 'at_once']),
  /** The newest change: a new one names its number. Null: there was none. */
  change: Change.nullable(),
  /** Why the newest change does not hold. Null: it does, or there is none. */
  problem: z.object({ code: z.enum(['off', 'locked', 'not_usable']), fields: z.array(z.object({ field: z.string(), message: z.string() })) }).nullable(),
  /** Of a setting that names another area: the areas that it can name, so that nobody has to know their ids. `false` turns it off. Not there: any value of its form. */
  areas: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
})

const Proposal = z.object({
  id: Id,
  name: z.string(),
  /** As it would be stored. Null: back to what the settings file says. */
  value: Value,
  /** Of this value: whoever agrees names it, so that nobody agrees to what they have not read. */
  digest: z.string(),
  by: ChangedBy,
  at: Time,
  reason: z.string(),
  backTo: z.number().nullable(),
  /** Between what holds now and what would hold then. */
  ...Differences,
})

export const Result = z.object({
  /** `waits`: another administrator has to agree first. */
  state: z.enum(['changed', 'waits']),
  /** Of the change. Null while it waits. */
  number: z.number().nullable(),
  proposal: Id.nullable(),
})

const CODES: Record<SettingRefusal, HttpErrorCode> = {
  unknown: 'not_found', not_there: 'not_found', only_in_file: 'forbidden', locked: 'forbidden', own: 'forbidden', too_large: 'too_large', not_usable: 'bad_request', looser: 'bad_request',
  unchanged: 'conflict', behind: 'conflict', waits_already: 'conflict', other_value: 'conflict', in_use: 'conflict', not_allowed: 'forbidden', to_confirm: 'conflict',
}
export const settingRefusal = ({ code, message, problems, doubts }: SettingAnswer & { kind: 'refused' }): HttpError =>
  new HttpError(CODES[code], message, { reason: code, ...(problems ? { fields: problems.map(({ path, message: words }) => ({ field: ['value', ...path].join('.'), message: words })) } : doubts ? { fields: doubts.map((doubt) => ({ field: `knows.${doubt.code}`, message: doubt.message })) } : {}) })

export function resultOf(answer: SettingAnswer): z.input<typeof Result> {
  if (answer.kind === 'refused') throw settingRefusal(answer)
  return answer.kind === 'changed' ? { state: 'changed', number: answer.number, proposal: null } : { state: 'waits', number: null, proposal: answer.proposal }
}

type Row = Omit<SettingRow, 'value' | 'seal' | 'keyId'>
type Names = ReadonlyMap<string, string>
const who = (names: Names, id: string) => ({ id, name: names.get(id) ?? null })
const peopleIn = (rows: ReadonlyArray<Pick<Row, 'by' | 'approvedBy'>>): string[] => [...new Set(rows.flatMap(({ by, approvedBy }) => (approvedBy === null ? [by] : [by, approvedBy])))]
const shown = (names: Names, { number, name, by, approvedBy, at, reason: why, replaces, backTo }: Row): z.input<typeof Change> => ({ number, name, by: who(names, by), approvedBy: approvedBy === null ? null : who(names, approvedBy), at, reason: why, replaces, backTo })
const between = (before: Json | undefined, after: Json | undefined): z.input<z.ZodObject<typeof Differences>> => {
  const { differences, isCut } = differencesOf(before, after)
  return { differences, more: isCut }
}

const settingsIn = (runtime: Runtime, area: string): Promise<Array<z.input<typeof Setting>>> => settingsToSee(runtime, area, runtime.settingsDesk.list(area))

export async function settingsToSee(runtime: Runtime, area: string, all: ReturnType<Runtime['settingsDesk']['list']>): Promise<Array<z.input<typeof Setting>>> {
  const names = await namesIn(runtime, area, peopleIn(all.flatMap(({ change }) => (change ? [change.row] : []))))
  const { areas } = runtime.settings
  return all.map(({ name, how, isLocked, second, forRuns, value, file, change }) => {
    const isSet = change !== null && change.not === null && change.row.value !== null
    return {
      name, value, file, second, forRuns,
      from: isSet ? (file === null ? 'console' : 'both') : file !== null ? 'file' : value !== null ? 'program' : 'nothing',
      may: isLocked ? 'locked' : how ?? 'unknown',
      change: change && shown(names, change.row),
      problem: change?.not ? { code: change.not.why, fields: change.not.why === 'not_usable' ? change.not.problems.map(({ path, message }) => ({ field: path.join('.'), message })) : [] } : null,
      ...(name === 'improvesIn' && { areas: areas.filter((one) => problemOfImproving(areas, area, one.id) === null).map(({ id, name: title }) => ({ id, name: title })) }),
    }
  })
}

async function shownProposals(runtime: Runtime, area: string, rows: Awaited<ReturnType<typeof listSettingProposals>>): Promise<Array<z.input<typeof Proposal>>> {
  const { settingsDesk } = runtime
  const names = await namesIn(runtime, area, [...new Set(rows.map(({ by }) => by))])
  return rows.map(({ id, name, value, by, at, reason: why, backTo }) => ({
    id, name, value, digest: settingDigest(value), by: who(names, by), at, reason: why, backTo,
    ...between(settingsDesk.one(area, name).value ?? undefined, settingsDesk.holding(area, name, value) ?? value ?? undefined),
  }))
}

/** The pages show each moment in it. */
const zoneOf = async ({ store }: Runtime, area: string): Promise<string> => (await store.inArea(area, getArea))!.timeZone

const params = z.object({ area: z.string(), name: SettingName })
const ofProposal = z.object({ area: z.string(), proposal: Id })
export const Why = reason('says nothing: write why, for the record')
export const Replaces = Number_.nullable()
/** After the refusal `to_confirm`, whose `fields` name them (`knows.no_tools`): the person has read what speaks against the change, and wants it. The record keeps it. */
export const Knows = z.array(z.string().regex(/^[a-z_]{1,40}$/, 'is not the name of a doubt')).max(10).optional()
const READS = { kind: 'roles', roles: ['administrator', 'auditor'] } as const
const CHANGES = { kind: 'roles', roles: ['administrator'], people: true } as const
const DOUBTS = 'When something speaks against it that does not forbid it, such as a model without tools for agents that have some, the answer is `to_confirm`, and the same request with `knows` does it all the same.'
const AGREES = 'Where another administrator has to agree, the answer is `waits`, and nothing holds yet.'

export const areaSettingRoutes = [
  route({
    id: 'settings.list',
    method: 'GET',
    path: '/api/v1/areas/:area/settings',
    feature: 'settings',
    who: READS,
    summary: 'The settings of the area that a page can change: what holds, whether it comes from the settings file or from here, the newest change of each, and what waits for another administrator. Never a secret.',
    answer: z.object({
      timeZone: z.string(),
      settings: z.array(Setting),
      /** Of the same moment: when one is gone, `settings` has what came of it. */
      proposals: z.array(Proposal),
      /** What stands in the settings file alone, where no page changes it. */
      onlyInFile: z.array(z.string()),
    }),
    async handle({ runtime, area }) {
      const rows = await runtime.store.inArea(area, listSettingProposals, 'settings.proposals')
      // another copy of the Runtime may have made a change a moment ago, and the page would show the old value until it asks again
      await runtime.areaSettings.look()
      return { timeZone: await zoneOf(runtime, area), settings: await settingsIn(runtime, area), proposals: await shownProposals(runtime, area, rows), onlyInFile: [...SETTINGS_OF_THE_FILE] }
    },
  }),
  route({
    id: 'settings.changes',
    method: 'GET',
    path: '/api/v1/areas/:area/settings/changes',
    feature: 'settings',
    who: READS,
    summary: 'Every change of a setting, the newest first: who made it, when and why. None is ever deleted.',
    query: z.object({
      ...DAYS,
      ...WHICH,
      /** `next` of the page before. */
      before: z.coerce.number().pipe(Number_).optional(),
      limit: z.coerce.number().int().min(1).max(PAGE).default(50),
    }),
    answer: z.object({ timeZone: z.string(), changes: z.array(Change), next: z.number().nullable() }),
    async handle({ runtime, area, query: { from, to, days, before, limit, ...which } }) {
      const rows = await runtime.store.inArea(area, async (tx) => listSettingChanges(tx, { ...given({ ...which, before }), ...(await spanOfDays(tx, { from, to, days }, runtime.clock.now())), limit: limit + 1 }), 'settings.changes')
      const page = rows.slice(0, limit)
      const names = await namesIn(runtime, area, peopleIn(page))
      return { timeZone: await zoneOf(runtime, area), changes: page.map((row) => shown(names, row)), next: rows.length > limit ? page.at(-1)!.number : null }
    },
  }),
  route({
    id: 'settings.get_change',
    method: 'GET',
    path: '/api/v1/areas/:area/settings/changes/:number',
    feature: 'settings',
    who: READS,
    summary: 'One change with its value, and what it made different. With `beside=now`: what would be different if somebody went back to it.',
    params: z.object({ area: z.string(), number: z.coerce.number().pipe(Number_) }),
    query: z.object({ beside: z.enum(['before', 'now']).default('before') }),
    answer: Change.extend({
      /** As it was stored. Null: back to what the settings file says. */
      value: Value,
      timeZone: z.string(),
      /** It is the newest one of its name. */
      isNow: z.boolean(),
      /** Against what held before it, or against what holds now, both beside the settings file of today. */
      ...Differences,
    }),
    async handle({ runtime, area, params: { number }, query: { beside } }) {
      const { store, settingsDesk, areaSettings } = runtime
      const [row, before] = await store.inArea(area, async (tx) => {
        const found = await getSetting(tx, number)
        return [found, found && found.replaces !== null ? await getSetting(tx, found.replaces) : null] as const
      }, 'settings.get_change')
      if (!row) throw new HttpError('not_found', 'There is no such change in this area.')
      // what this version of the program cannot read is shown as it was stored
      const holding = (value: Json | null): Json | undefined => settingsDesk.holding(area, row.name, value) ?? value ?? undefined
      await areaSettings.look()
      const now = settingsDesk.one(area, row.name)
      const then = holding(row.value)
      return {
        ...shown(await namesIn(runtime, area, peopleIn([row])), row), value: row.value, timeZone: await zoneOf(runtime, area), isNow: now.change?.row.number === row.number,
        ...(beside === 'now' ? between(now.value ?? undefined, then) : between(holding(before?.value ?? null), then)),
      }
    },
  }),
  route({
    id: 'settings.set',
    method: 'PUT',
    path: '/api/v1/areas/:area/settings/:name',
    feature: 'settings',
    who: CHANGES,
    summary: `Changes a setting. It holds in every running copy of the Runtime within five seconds, without a restart. \`replaces\` is the number of its newest change, so that nobody writes over a change that they have not seen. ${DOUBTS} ${AGREES}`,
    params,
    body: z.strictObject({ value: Value.refine((value) => value !== undefined && value !== null, 'is missing. To go back to the settings file, there is /back with "to": 0'), replaces: Replaces, reason: Why, knows: Knows }),
    errors: ['conflict', 'too_large'],
    answer: Result,
    handle: async ({ runtime, area, caller, params: { name }, body }) => resultOf(await runtime.settingsDesk.change(area, { name, value: body.value as Json, replaces: body.replaces, reason: body.reason, by: personOf(caller).id, ...(body.knows && { knows: body.knows }) })),
  }),
  route({
    id: 'settings.back',
    method: 'POST',
    path: '/api/v1/areas/:area/settings/:name/back',
    feature: 'settings',
    who: CHANGES,
    summary: `Goes back to the value of an older change of this setting, or with \`"to": 0\` to what the settings file says. That is a new change with the old value: nothing is deleted. ${DOUBTS} ${AGREES}`,
    params,
    body: z.strictObject({ to: z.int().min(0).max(2_147_483_647), replaces: Replaces, reason: Why, knows: Knows }),
    errors: ['conflict'],
    answer: Result,
    handle: async ({ runtime, area, caller, params: { name }, body }) => resultOf(await runtime.settingsDesk.goBack(area, { name, to: body.to, replaces: body.replaces, reason: body.reason, ...(body.knows && { knows: body.knows }), by: personOf(caller).id })),
  }),
  route({
    id: 'settings.proposals',
    method: 'GET',
    path: '/api/v1/areas/:area/settings/proposals',
    feature: 'settings',
    who: READS,
    summary: 'The changes that wait for another administrator, the oldest first, each with what it would make different.',
    answer: z.object({ proposals: z.array(Proposal) }),
    async handle({ runtime, area }) {
      const rows = await runtime.store.inArea(area, listSettingProposals, 'settings.proposals')
      await runtime.areaSettings.look()
      return { proposals: await shownProposals(runtime, area, rows) }
    },
  }),
  route({
    id: 'settings.approve',
    method: 'POST',
    path: '/api/v1/areas/:area/settings/proposals/:proposal/approve',
    feature: 'settings',
    who: CHANGES,
    summary: 'Agrees to the change of another administrator. From then on it holds. Nobody agrees to their own. ' + DOUBTS,
    params: ofProposal,
    body: z.strictObject({ digest: z.string().regex(/^[0-9a-f]{64}$/, 'is not the digest of a value'), knows: Knows }),
    errors: ['conflict'],
    answer: Result,
    handle: async ({ runtime, area, caller, params: { proposal }, body }) => resultOf(await runtime.settingsDesk.agree(area, proposal, personOf(caller).id, body.digest, body.knows)),
  }),
  route({
    id: 'settings.refuse',
    method: 'POST',
    path: '/api/v1/areas/:area/settings/proposals/:proposal/refuse',
    feature: 'settings',
    who: CHANGES,
    summary: 'Refuses the change of another administrator, or takes one of your own back. Nothing changes.',
    params: ofProposal,
    body: z.strictObject({ reason: Why }),
    answer: z.object({ state: z.enum(['refused', 'withdrawn']) }),
    async handle({ runtime, area, caller, params: { proposal }, body }) {
      const answer = await runtime.settingsDesk.refuse(area, proposal, personOf(caller).id, body.reason)
      if (answer.kind === 'refused') throw settingRefusal(answer)
      return { state: answer.state }
    },
  }),
]
