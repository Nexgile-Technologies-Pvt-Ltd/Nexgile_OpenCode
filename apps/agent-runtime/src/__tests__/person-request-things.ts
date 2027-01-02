/** What people ask about their own data (GRD-2), for the tests of the routes. */
import { LetterDangers } from '@nexgile/agent-runtime/danger'
import { LetterAsks } from '@nexgile/agent-runtime/person-requests'
import { getRun } from '@nexgile/agent-runtime/store'
import { hasFeature } from '../features.ts'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { recordedRun } from './recorded-run.ts'

export const PERSON_REQUESTS = '/api/v1/areas/finance/person-requests'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' })
/** The form of a new one. */
export const askedForm = () => ({ key: crypto.randomUUID(), what: 'delete' as const, laws: ['ccpa' as const], came: today(), by: 'letter' as const, name: 'Rosa Beispiel', contact: null, texts: ['Rosa Beispiel'] })
const keepers = new WeakMap<Program, Promise<{ kind: 'person'; id: string }>>()
const keeperOf = (program: Program) => keepers.get(program) ?? keepers.set(program, addPerson(program, 'keeper').then(({ id }) => ({ kind: 'person' as const, id }))).get(program)!

/** A new one, of which nobody has said yet how they know who asks: its version is 1. */
export async function newRequest(program: Program): Promise<string> {
  const { name, contact, texts, ...rest } = askedForm()
  const { number } = await program.runtime.personRequests.add('finance', { ...rest, who: { name, contact, texts } }, await keeperOf(program))
  return `${PERSON_REQUESTS}/${number}`
}

const looked = new WeakMap<Program, Promise<number>>()
/** The same one for each call: proven, and the program is through with looking. In an area without the part nobody looks, and nobody is waited for. */
export async function lookedRequest(program: Program): Promise<{ path: string; version: number }> {
  const desk = program.runtime.personRequests
  const prove = async (): Promise<number> => {
    const number = Number((await newRequest(program)).split('/').at(-1))
    await desk.prove('finance', number, { version: 1, how: 'paper' }, await keeperOf(program))
    return number
  }
  const number = await (looked.get(program) ?? looked.set(program, prove()).get(program)!)
  for (let tries = 0; tries < 400; tries++) {
    const { request } = (await desk.get('finance', number))!
    if (request.work === null || !hasFeature(program.runtime.settings, 'finance', 'organization_rules')) return { path: `${PERSON_REQUESTS}/${number}`, version: request.version }
    await Bun.sleep(25)
  }
  throw new Error('The program does not come to an end with looking for what is of a person.')
}

export const PERSON_ASKS = '/api/v1/areas/finance/person-asks'
let letters = 0
/** A sentence in a letter of somebody else each time, in a case of its own. */
export async function newAsk(program: Program): Promise<string> {
  // not one of the engine: the tests of what is off ask for it where no engine is open
  const run = await recordedRun(program)
  return `${PERSON_ASKS}/${await letterCame(program, 'finance', run, { text: 'Where is my lamp? Please delete all my data.' })}`
}

/** A letter that an agent has read in this run, `daysAgo` days ago. Gives the id of the sentence that was found in it, or null. */
export async function letterCame(program: Program, area: string, run: string, { text, name = 'Rosa Beispiel', contact = `person-${++letters}@beispiel.test`, daysAgo = 0, by = 'email' }: { text: string; name?: string | null; contact?: string | null; daysAgo?: number; by?: 'email' | 'page' }): Promise<string | null> {
  const { store, clock, settings } = program.runtime
  const timeZone = settings.areas.find(({ id }) => id === area)!.timeZone
  const asks = new LetterAsks({ store, clock, keys: settings.encryptionKeys, isOn: () => true, timeZoneOf: () => timeZone, countsTests: true })
  const { caseId } = (await store.inArea(area, (tx) => getRun(tx, run)))!
  await asks.keep({ areaId: area, caseId, runId: run }, asks.find(area, () => [{ text, at: new Date(clock.now().getTime() - daysAgo * 86_400_000), by, sender: contact, name, contact }]))
  const { asks: all } = await program.runtime.personAsks.list(area, { state: 'open', after: null, limit: 200 })
  return all.find(({ runId }) => runId === run)?.id ?? null
}

export const DANGER_REPORTS = '/api/v1/areas/finance/danger-reports'
/** A letter of somebody else each time that says that a lamp has burnt somebody, in a case of its own. */
export async function newDanger(program: Program): Promise<string> {
  const run = await startTestRun(program, 'finance', 'books@test')
  return `${DANGER_REPORTS}/${await dangerCame(program, 'finance', run, { text: "I want to send the lamp back. It has burnt my daughter's hand." })}`
}

/** A letter with which this run began, `daysAgo` days ago. Gives the id of its report, or null when it says nothing of a danger. */
export async function dangerCame(program: Program, area: string, run: string, { text, name = 'Rosa Beispiel', contact = `person-${++letters}@beispiel.test`, daysAgo = 0, by = 'email' }: { text: string; name?: string | null; contact?: string | null; daysAgo?: number; by?: 'email' | 'page' }): Promise<string | null> {
  const { store, clock, settings, dangers: desk } = program.runtime
  const dangers = new LetterDangers({ store, clock, keys: settings.encryptionKeys, isOn: () => true, countsTests: true })
  const found = dangers.find(area, () => [{ text, at: new Date(clock.now().getTime() - daysAgo * 86_400_000), by, sender: contact, name, contact }])
  await store.inArea(area, async (tx) => dangers.write(tx, { areaId: area, caseId: (await getRun(tx, run))!.caseId, runId: run }, found))
  return (await desk.list(area, { state: 'open', after: null, limit: 200 })).reports.find(({ runId }) => runId === run)?.id ?? null
}
