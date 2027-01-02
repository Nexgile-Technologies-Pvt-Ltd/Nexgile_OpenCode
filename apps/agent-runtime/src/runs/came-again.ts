/** What came later for the case of a run, such as a second letter about the same invoice, as somebody reads it who decides in the run or looks after it (docs/agents/came-again.md). */
import { againstRun, type CameLater, type Difference, IS_TO, lastLook, newsOf, thingsOf } from '@nexgile/agent-runtime/came-again'
import { type AreaTx, cameAgainOf, getRunFacts, listRuns, namesOfIds } from '@nexgile/agent-runtime/store'
import { triggerId } from '@nexgile/agent-runtime/triggers'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { Id, Time } from '../http/fields.ts'
import { Fields, fieldsOf, inOrder } from '../inbox/fields.ts'
import type { Runtime } from '../runtime.ts'
import { runsOf } from './may-see.ts'
import { packageOf } from './packages.ts'

/** So many fields of one thing stand there. The record has all of them. */
const MOST_FIELDS = 50
/** So many of the last things. */
export const MOST_THINGS = 20

const Stand = z.object({
  /** How many things came since its run began. */
  came: z.int(),
  /** Up to this one, somebody has read them. */
  read: z.int(),
  /** The run that has the case now: another one when this run was started by it, or repeated. */
  run: Id,
})
/** Counted for everybody who sees the run, and nothing of what it says. */
export const CameCount = Stand.extend({
  /** The last one that somebody has to read: all that came after it says nothing but thanks. 0: nobody has to read anything. */
  toRead: z.int(),
})

const Thing = z.object({
  number: z.int(),
  at: Time,
  /** The start over which it came. */
  start: z.string(),
  by: z.object({ kind: z.enum(['person', 'event', 'api']), id: z.string(), name: z.string().nullable() }),
  /** The run waits until somebody has read it, or has waited. */
  waits: z.boolean(),
  /** What it says otherwise than the run has. Left out: it was not there. Empty: the same as the run has. Null: whoever reads this does not see the values, or they are deleted. */
  differs: z.array(z.object({ path: z.array(z.string()), before: z.unknown().optional(), now: z.unknown().optional() })).nullable(),
  /** There are more differences than those. */
  hasMore: z.boolean(),
  /** It says nothing but thanks, so nobody has to read it, and nothing waits for it. */
  onlyThanks: z.boolean(),
  /** It is the letter that the case has already, and came over another start or to another address as well. Nobody has to read it, and nothing waits for it. */
  sameLetter: z.boolean(),
  /** What the package calls the start over which it came. Left out: nothing. */
  startTitle: z.string().optional(),
})

/** Above the buttons of a yes: the last thing that came. Whoever says yes sends `came` back with their answer (`cameAgain`), so nobody says yes to what they have not read. What came after it and says nothing but thanks is not counted here. */
export const CameAgain = Stand.extend({ last: Thing, fields: Fields })
export type CameAgain = z.input<typeof CameAgain>

/** On the page of the run: the last ones, the newest first, and who has read them. */
export const CameLaterView = CameCount.extend({
  things: z.array(Thing),
  fields: Fields,
  looked: z.object({ at: Time, person: z.object({ id: z.string(), name: z.string().nullable() }), upTo: z.int() }).nullable(),
})
export type CameLaterView = z.input<typeof CameLaterView>

const shownThing = ({ number, at, start, startedBy, waits, input, isThanks, isSameLetter }: CameLater, differs: readonly Difference[], names: Awaited<ReturnType<typeof namesOfIds>>, { input: schema, titles }: FormOfCase, shows: boolean): z.input<typeof Thing> => ({
  number, at: new Date(at), start, waits,
  by: { ...startedBy, name: (startedBy.kind === 'person' ? names.people[startedBy.id] : startedBy.kind === 'api' ? names.keys[startedBy.id] : undefined) ?? null },
  differs: shows && input ? asInForm(schema, differs).slice(0, MOST_FIELDS).map(({ path, before, now }) => ({ path: path.map(String), ...(before !== null && { before }), ...(now !== null && { now }) })) : null,
  hasMore: shows && differs.length > MOST_FIELDS, onlyThanks: isThanks, sameLetter: isSameLetter,
  ...(titles.has(start) && { startTitle: titles.get(start)! }),
})

/**
 * Of a letter that says nothing but thanks, its words: that it names no amount, or the one of the letter before it, says nothing. Of the same letter once more, to whom it went: the number that
 * the other mailbox has given to it says nothing either.
 */
function saidIn({ isThanks, isSameLetter, changed }: CameLater, differs: readonly Difference[]): readonly Difference[] {
  if (isSameLetter) return differs.filter(({ path, now }) => now !== null && IS_TO.test(String(path.findLast((part) => typeof part === 'string'))))
  if (!isThanks) return differs
  const there = differs.filter(({ now }) => now !== null)
  const own = there.filter(({ field }) => changed.includes(field))
  return own.length > 0 ? own : there
}

/** In the order of the form of the workflow. The database has its own. */
function asInForm(schema: DataSchema | undefined, differs: readonly Difference[]): Difference[] {
  const place = new Map(Object.keys(inOrder(schema, Object.fromEntries(differs.map(({ path }) => [String(path[0]), null]))) as object).map((name, index) => [name, index]))
  return [...differs].sort((a, b) => place.get(String(a.path[0]))! - place.get(String(b.path[0]))!)
}

const namesOf = (tx: AreaTx, things: readonly CameLater[], people: readonly string[] = []) => {
  const of = (kind: string) => things.flatMap(({ startedBy }) => (startedBy.kind === kind ? [startedBy.id] : []))
  return namesOfIds(tx, { people: [...new Set([...of('person'), ...people])], keys: [...new Set(of('api'))] })
}

/** What the package says of the run that has the case: of the fields with which it began, and what its starts are called, by their ids. */
interface FormOfCase { input: DataSchema | undefined; titles: ReadonlyMap<string, string> }
export const inputOfCase = async (runtime: Runtime, area: string, runId: string): Promise<DataSchema | undefined> => (await formOfCase(runtime, area, runId)).input
async function formOfCase(runtime: Runtime, area: string, runId: string): Promise<FormOfCase> {
  const found = await runtime.store.inArea(area, async (tx) => ({ run: (await listRuns(tx, { ids: [runId], limit: 1 }))[0], facts: await getRunFacts(tx, runId) }), 'runs.came_again')
  const pack = found.facts && (await packageOf(runtime, area, found.facts.release.digest))
  const workflow = pack && found.run && Object.hasOwn(pack.workflows, found.run.workflow) ? pack.workflows[found.run.workflow]! : undefined
  const titles = (workflow?.triggers ?? []).flatMap(({ id, title }) => (title === undefined ? [] : [[triggerId(found.run!.package, found.run!.workflow, id), title] as const]))
  return { input: workflow?.input, titles: new Map(titles) }
}

/** For whoever decides in this run. `shows`: they see the values. Null: nothing came. */
export async function cameAgainFor(runtime: Runtime, area: string, runId: string, { shows }: { shows: boolean }): Promise<CameAgain | null> {
  const stand = await runtime.store.inArea(area, (tx) => cameAgainOf(tx, runId), 'inbox.came_again')
  if (!stand || stand.toRead === 0) return null
  const { runId: run } = stand
  const form = await formOfCase(runtime, area, run)
  const fields = fieldsOf(form.input)
  const found = await runtime.store.inArea(area, async (tx) => {
    const news = await newsOf(runtime, tx, runId, fields.forms)
    return news && { news, names: await namesOf(tx, [news.last]) }
  }, 'inbox.came_again')
  if (!found) return null
  const { news: { came, read, last, differs }, names } = found
  return { came, read, run, last: shownThing(last, differs, names, form, shows), fields }
}

/** What came for the case of a run that the caller sees. Null: nothing did, or the case has another run by now, which is not for them. */
export async function cameFor(tx: AreaTx, runId: string, caller: Caller): Promise<Awaited<ReturnType<typeof cameAgainOf>>> {
  const stand = await cameAgainOf(tx, runId)
  if (!stand || stand.came === 0) return null
  const only = runsOf(caller, tx.area)
  return stand.runId === runId || Object.keys(only).length === 0 || (await listRuns(tx, { ids: [stand.runId], limit: 1, ...only })).length > 0 ? stand : null
}

/** `mayRead`: whoever asks reads the values of this thing. */
export async function cameLaterOf(runtime: Runtime, area: string, runId: string, caller: Caller, mayRead: (thing: CameLater) => Promise<boolean>): Promise<CameLaterView | null> {
  const stand = await runtime.store.inArea(area, (tx) => cameFor(tx, runId, caller), 'runs.came_again')
  if (!stand) return null
  const { came, read, toRead, runId: run } = stand
  const form = await formOfCase(runtime, area, run)
  const fields = fieldsOf(form.input)
  const { things, differs, look, names } = await runtime.store.inArea(area, async (tx) => {
    const things = await thingsOf(runtime, tx, runId, MOST_THINGS)
    const look = await lastLook(runtime, tx, runId)
    return { things, differs: await againstRun(runtime, tx, run, things, fields.forms), look, names: await namesOf(tx, things, look ? [look.person] : []) }
  }, 'runs.came_again')
  const may = await Promise.all(things.map(mayRead))
  return {
    came, read, toRead, run, things: things.map((thing, index) => shownThing(thing, saidIn(thing, differs[index]!), names, form, may[index]!)), fields,
    looked: look && { at: new Date(look.at), upTo: look.upTo, person: { id: look.person, name: names.people[look.person] ?? null } },
  }
}
