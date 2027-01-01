/**
 * Two weeks of an agent that gets worse (END-2, #2212; docs/agents/guide/when-an-agent-gets-worse.md), with both real programs: platform-api, and the Runtime of a made-up company in processes of its own.
 *
 * Two agents answer letters. On the eighth day the form of the shop changes, and both take the amount of the wrong page. What follows is what the parts do by themselves and what people do with them:
 * the judge of the night, the message, the finding, a round over chosen runs, tests out of real runs, the repair on a branch, its way through a test area to the real work, and, on the last day, the
 * same mistake once more. Summer time begins or ends in between, two nights go wrong, and the line to Studio is cut for three days.
 *
 * `two-weeks.integration.ts` plays it and says what has to be true.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type StudioRelease, StudioRuntime } from '@nexgile/platform-client'
import { addPerson, call, type TestCaller } from '../../../../../agent-runtime/src/__tests__/callers.ts'
import { letterOf } from '../../../../../agent-runtime/src/__tests__/many-letters.ts'
import { until } from '../../../../../agent-runtime/src/__tests__/test-runs.ts'
import type { ScriptAnswer } from '../../../../../agent-runtime/src/package-tests/__tests__/scripted-model.ts'
import { AREA_FEATURES } from '../../../../../agent-runtime/src/features.ts'
import { lookAround } from '../../improve/looking.ts'
import { improveEnv } from '../../improve/routes.ts'
import { promotionsWorld } from '../../promotions/__tests__/promotions-world.ts'
import * as world from './real-world.ts'
import { DAY, LETTER, MINUTE, packageFiles, POLICY } from './real-world.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'

export const ZONE = 'Europe/Berlin'
/** What a day of the shop brings: so many letters for each of the two agents. */
export const LETTERS = 13
export const PACKAGE = 'refund'
export const NIGHTLY = `${PACKAGE}.nightly.by-night`
/** What each agent does wrong with a new form, as the model calls it that reads the cases. No name holds words of a case, else nobody would take it. */
export const NAMES = { helper: 'Does not know the new form', clerk: 'Overlooks what the new form changes' } as const
/** What the nights leave in which the finance system does not answer. No text of an agent repairs that. */
export const AWAY = 'A system of the company is not there'
export const FIX = 'Look which form it is: the amount of the blue form stands on the second page.'
/** What somebody writes in a hurry. It repairs the blue form and breaks the red one. */
export const HASTY = 'Always take the amount of the second page.'

// ── the clock ────────────────────────────────────────────────────────────────

const CLOCK_OF_ZONE = new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE, dateStyle: 'short', timeStyle: 'medium' })
/** What a clock on the wall of the area shows, as if it were UTC. */
const onTheWall = (at: number): number => Date.parse(`${CLOCK_OF_ZONE.format(at).replace(' ', 'T')}Z`)
const offsetAt = (at: number): number => onTheWall(at) - Math.floor(at / 1000) * 1000
/** The moment at which the wall shows this. In the hour that is left out in spring, the one after it. */
function momentOf(wall: number): number {
  const before = wall - offsetAt(wall - 3 * 60 * MINUTE)
  const after = wall - offsetAt(before)
  return onTheWall(after) === wall ? after : before
}

/** A Monday whose Sunday is the next one on which summer time begins or ends. */
export function firstDay(now: number): number {
  for (let sunday = Math.floor(now / DAY) * DAY; ; sunday += DAY) {
    if (new Date(sunday).getUTCDay() === 0 && sunday - now > 9 * DAY && offsetAt(sunday) !== offsetAt(sunday + 12 * 60 * MINUTE)) return sunday - 6 * DAY
  }
}

// ── the company ──────────────────────────────────────────────────────────────

/** Their forms, one after the other, and the page on which the amount stands. */
const FORMS = [['red form', 'first'], ['blue form', 'second'], ['green form', 'third']] as const
const pageOf = (text: string): string | undefined => FORMS.find(([form]) => text.includes(form))?.[1]

const agentOf = (id: string, title: string, instructions: string) => `id: ${id}
title: ${title}
description: Answers what a customer has written.
role: You answer the letters of customers.
instructions: ${instructions}
model: main
mode: read
tools: []
input: { type: object, properties: { text: { type: string, maxLength: 1000 } }, required: [text] }
output: { type: object, properties: { text: { type: string, maxLength: 1000 } }, required: [text] }
budget: { money: { amount: "0.05", currency: EUR } }
max_model_calls: 3
sign_of_life: { question: What do you do? }
`
const JUDGE = `id: right-page
title: Takes the amount of the right page
question: Does the answer take the amount of the page on which it stands in this form?
sees: [input]
scale: { levels: [It takes the amount of another page., It names no page., It is not clear which page., It names the page., It names the page and the form.] }
good_from: 4
severity: { critical: 1 }
for: every_test
`
const NIGHTLY_WORK = `id: nightly
title: Close the day
time_zone: ${ZONE}
case: { key: "\${run.id}" }
safe_again: from_start
triggers:
  - { id: by-hand, kind: manual }
  - { id: by-night, kind: schedule, title: Close the day, cron: "0 2 * * *", case_key: "\${run.id}", try_again: { times: 2, pause: 30m }, input: { invoiceId: inv-1010 } }
input: { type: object, properties: { invoiceId: { type: string, maxLength: 40 } }, required: [invoiceId] }
steps:
  - { id: look, title: Read the invoice, kind: read, read: get-refund, with: { invoiceId: "\${input.invoiceId}" } }
  - { id: done, title: Done, kind: end, result: closed }
deadline: 1d
`
const testOf = (id: string, title: string, agent: string, text: string, says: string) => `id: ${id}
title: ${title}
agent: ${agent}
input: { text: ${text} }
must: true
expect: { output: ["contains(\${output.text}, '${says}')"] }
`
/** The package of the shop: what the other tests have, two agents that answer letters, their judge, and the work of the night. */
export const shopFiles = (): Array<{ path: string; content: string }> => [
  ...packageFiles().filter(({ path }) => path !== 'agents/helper.yaml' && path !== 'policies/refund.cedar'),
  { path: 'agents/helper.yaml', content: agentOf('helper', 'Answers letters', 'Answer in one sentence. Say on which page the amount stands.') },
  { path: 'agents/clerk.yaml', content: agentOf('clerk', 'Answers complaints', 'Be brief. Say on which page the amount stands.') },
  { path: 'workflows/letter.yaml', content: LETTER },
  { path: 'workflows/complaint.yaml', content: LETTER.replace('id: letter', 'id: complaint').replace('Answer a letter', 'Answer a complaint').replace('agent: helper', 'agent: clerk') },
  { path: 'workflows/nightly.yaml', content: NIGHTLY_WORK },
  { path: 'judges/right-page.yaml', content: JUDGE },
  { path: 'policies/refund.cedar', content: `${POLICY}permit (\n  principal == Workflow::"nightly",\n  action == Action::"get-refund",\n  resource\n);\n` },
  { path: 'tests/red-letter.yaml', content: testOf('red-letter', 'The red form in a letter', 'helper', 'It is the red form.', 'first page') },
  { path: 'tests/red-complaint.yaml', content: testOf('red-complaint', 'The red form in a complaint', 'clerk', 'It is the red form.', 'first page') },
]

/** What the models of the company say. The agents know of the blue form only what their instructions say, and of the green one nothing. */
function answers({ system, asked: [said = ''] }: { system: string; asked: readonly string[] }): ScriptAnswer {
  if (system.startsWith('You make an agent better')) {
    const agent = /\b(clerk)\b/.exec(said + system)?.[1] ?? 'helper'
    return { says: { ways: [{ why: 'It was never told of the blue form.', edits: [{ do: 'say', agent, text: FIX }] }] } }
  }
  if (system.startsWith('Somebody wants to add a text')) return { says: { allows_more: false } }
  if (system.startsWith('You read the names of groups')) return { says: { same: [] } }
  if (system.startsWith('You read what was written')) {
    const [groups = '', cases = ''] = said.split('The cases:')
    const all = [...cases.matchAll(/^(\d+)\. (?:\(agent (\w+)\) )?(.*)$/gm)].map(([, n, agent, text]) => ({ n: Number(n), of: text!.includes('ended with an error') ? null : (agent ?? null) }))
    const kinds = [...Object.entries(NAMES).map(([of, name]) => ({ of, name, cause: 'instructions', kind: 'outdated' })), { of: null, name: AWAY, cause: 'system', kind: 'other' }]
    return { says: { groups: kinds.flatMap(({ of, ...one }) => {
      const those = all.filter((each) => each.of === of).map(({ n }) => n)
      const known = new RegExp(`^(\\d+)\\. ${one.name}`, 'm').exec(groups)?.[1]
      return those.length === 0 ? [] : [{ cases: those, ...(known ? { group: Number(known) } : one) }]
    }) } }
  }
  if (system.startsWith('You look for one mistake in the work of another program')) {
    const answer = said.slice(said.lastIndexOf('source="what the program wrote"'))
    return { says: { good: 'It takes the amount of the page on which it stands.', work: 'It names a page.', fact: null, stands: null, result: answer.includes(`${pageOf(said) ?? 'first'} page`) ? 'good' : 'mistake' } }
  }
  if (said.startsWith('The question: Does the answer take the amount')) {
    const answer = said.slice(said.lastIndexOf('source="the answer'))
    const isRight = answer.includes(`${pageOf(said) ?? 'first'} page`)
    return { says: isRight ? { reason: 'It names the page of this form.', level: 5 } : { reason: 'The amount of this form is somewhere else.', level: 1 } }
  }
  const page = system.includes(HASTY) || (said.includes('blue form') && system.includes(FIX)) ? 'second' : 'first'
  return { says: { text: `Thank you for your letter. We have read the ${page} page and take the amount that stands there.` } satisfies JsonObject }
}

const partsOf = (business: string): string => `    improvesIn: try-out
    qualityRounds: { money: "20.00" }
    quality:
      letters: { package: ${PACKAGE}, agent: helper, judges: [{ judge: right-page }], percent: 100, atMost: 100, money: "2.00", warnUnder: 4 }
      complaints: { package: ${PACKAGE}, agent: clerk, judges: [{ judge: right-page }], percent: 100, atMost: 100, money: "2.00", warnUnder: 4 }
    alerts:
      bad-work: { when: { kind: finding, from: critical }, tell: [{ by: email, roles: [operator] }] }
      low-score: { when: { kind: score, under: 4 }, tell: [{ by: email, roles: [operator] }] }
      night-is-over: { when: { kind: tries_over }, tell: [{ by: email, roles: [operator] }] }
${business}`

/** Every part is on in every area, as the plan wants it (docs/agents/new-parts.md). */
const everythingOn = (text: string): string => text
  .replaceAll(/^ {4}(?:features|improvesIn): .*\n/gm, '')
  .replaceAll(/^( {2}(?:finance|sandbox|try-out):\n {4}name: .*\n)/gm, `$1    features: [${AREA_FEATURES.join(', ')}]\n`)
  .replace(/^( {2}finance:\n(?: {4}\S.*\n)*?)( {4}connections:\n)/m, (_, head: string, next: string) => `${head}${partsOf(next)}`)

export interface TwoWeeks {
  first: number
  /** The Runtime of the company, as Studio calls it. */
  runtimeId: string
  there: world.Running
  olga: TestCaller
  otto: TestCaller
  adele: TestCaller
  /** Has every role in the other area, and none in this one. */
  stranger: TestCaller
  /** Every run of a letter, by the day on which it came. */
  runs: Map<number, string[]>
  /** What stands in those letters about the customers: names, addresses, numbers. */
  customers: Set<string>
  branches: Branches
  /** When the first letter with the blue form came. */
  planted: number
  /** The version of the project that has the repair, while it has one. */
  repairedIn: number
  releases: Record<string, StudioRelease>
}
export let s: TwoWeeks

/** The wall of the area shows this on a day of the story. */
export const momentIn = (day: number, clock: string): number => momentOf(s.first + (day - 1) * DAY + Number(clock.slice(0, 2)) * 60 * MINUTE + Number(clock.slice(3)) * MINUTE)
/** A day of the story as the calendar of the area has it. */
export const dateOf = (day: number): string => new Date(s.first + (day - 1) * DAY).toISOString().slice(0, 10)
export async function to(day: number, clock: string): Promise<void> {
  const by = momentIn(day, clock) - world.w.clock.now
  if (by < 0) throw new Error(`It is later than ${clock} on day ${day} already`)
  await world.pass(by)
}

/** A request of a person to the Runtime that has to go well. */
export async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call(s.there.program, who, method, `/api/v1/areas/finance${path}`, body)
  expect([path, answer.status < 300, answer.status < 300 || answer.body?.error]).toEqual([path, true, true])
  return answer.body
}
/** An editor of the project asks Studio. */
export async function inStudio(method: string, rest: string, body?: unknown, who = world.c.members.A.editor, project = world.project): Promise<any> {
  const answer = await world.r.call(who, method, project, rest, body)
  expect([rest, answer.status < 300, answer.status < 300 || answer.body?.error]).toEqual([rest, true, true])
  return answer.body
}

/** Nobody stays signed in to Studio for a week: whoever comes in the morning signs in again. */
export async function signInAgain(): Promise<void> {
  for (const person of Object.values(world.c.members.A)) Object.assign(person, await world.r.fresh(person))
}

export async function openTwoWeeks(): Promise<void> {
  await world.openRealWorld()
  const { w, r, c, project, model } = world
  const first = firstDay(Date.now())
  w.clock.now = momentOf(first + 7 * 60 * MINUTE)
  await world.setApart(0)
  await signInAgain()
  model.script = answers
  model.refuses = null
  await r.m.save(project, shopFiles(), [], await r.fresh(c.members.A.editor))
  await world.letImprove()
  world.setSettings(everythingOn(world.settings))
  const { id, code, shown } = await world.makeRuntime('Shop')
  const there = await world.startRuntime()
  expect(await world.pairWith(code)).toMatchObject({ code: 0, err: '' })
  await world.untilShown('Studio hears of the areas', async () => (await shown()).areas.length === 3)
  const endsAt = new Date(w.clock.now + 30 * DAY)
  const person = (name: string, roles: string[]) => addPerson(there.program, name, { finance: roles, sandbox: roles }, { endsAt, email: `${name.split(' ')[0]!.toLowerCase()}@nordstern.test` })
  s = {
    first, runtimeId: id, there, runs: new Map(), customers: new Set(), branches: { main: project, test: '' }, planted: 0, repairedIn: 0, releases: {},
    olga: await person('Olga Personenname', ['operator', 'auditor']), otto: await person('Otto Personenname', ['operator', 'auditor']), adele: await person('Adele Personenname', ['administrator']),
    stranger: await addPerson(there.program, 'Stella Personenname', { sandbox: ['operator', 'auditor', 'administrator'] }, { endsAt }),
  }
}

/** Installs a release of Studio and lets the work go on with it. */
export async function install(digest: string, reason = 'Checked by Olga'): Promise<void> {
  await until('the Runtime has the list', async () => (await ask(s.olga, 'GET', '/studio/releases')).releases.some((one: { digest: string }) => one.digest === digest))
  const { release } = await ask(s.olga, 'POST', `/studio/releases/${digest}/install`)
  const access = { sponsor: s.olga.id, until: new Date(world.w.clock.now + 90 * DAY).toISOString().slice(0, 10), connections: { ledgerly: 'ledgerly' } }
  for (const workflow of ['refund', 'nightly']) await ask(s.adele, 'PUT', `/identities/workflow/${PACKAGE}/${workflow}`, access)
  await ask(s.olga, 'POST', `/releases/${release.id}/activate`, { reason })
}

let customers = 0
/** Letters come in, half of them for each agent. They are about a form, and each says something else. Returns their runs. */
export async function send(day: number, form: 0 | 1 | 2, count = LETTERS, from = 0): Promise<string[]> {
  const runs = await Promise.all(['letter', 'complaint'].flatMap((workflow, at) => Array.from({ length: count }, async (_, n) => {
    const about = (day - 1) * LETTERS + from + n
    const { letter, real: [first, last, ...others] } = letterOf((about + at * 7) % 240, customers++ % 400)
    for (const one of [`${first} ${last}`, ...others.slice(0, 4)]) s.customers.add(one)
    const { runId } = await ask(s.olga, 'POST', `/workflows/${workflow}/runs`, { input: { number: `L-${day}-${workflow}-${n}-${customers}`, letter: `It is the ${FORMS[form][0]}. ${letter}` } })
    return runId as string
  })))
  s.runs.set(day, [...(s.runs.get(day) ?? []), ...runs])
  return runs
}
export const answered = (runs: readonly string[], withinMs = 40_000) =>
  until(`${runs.length} letters are answered`, async () => (await world.t.owner`select 1 from runs where id = any(${world.t.owner.array([...runs], 'text')}) and ended_at is null`).length === 0, withinMs)
/** The letters of a day, and their answers. */
export async function letters(day: number, form: 0 | 1 | 2, count = LETTERS): Promise<string[]> {
  const runs = await send(day, form, count)
  await answered(runs)
  return runs
}

/** What happens while something is made: nothing, or the Runtime is killed. */
type Meanwhile = () => Promise<void>
const nothing: Meanwhile = async () => {}

// ── the nights ───────────────────────────────────────────────────────────────

/** In one step of the clock hours go by, and for as long nothing was heard of the Runtime. */
export const heard = () => world.untilShown('the Runtime is there again', async () => StudioRuntime.parse(await world.page(`/${s.runtimeId}`)).state === 'connected', 3 * MINUTE)
const watches = async () => (await inStudio('GET', '/improve/watches')).watches as Array<Record<string, any>>
/** What the job of platform-api does each minute. */
const minute = () => lookAround(world.w.t.db, { env: improveEnv(world.w.deps), enabled: () => true, logger: { warn: (message, fields) => void console.error(message, fields) } })
let lookedAt = new Map<string, string | null>()
/** The looks that are due have ended, and so has what they began: the Runtime has told what came of it. To try a change takes a minute or two, because each case has a time of its own. */
export async function looked({ meanwhile = nothing, times = 0 } = {}): Promise<void> {
  await heard()
  let now: Array<Record<string, any>> = []
  await world.untilShown('the looks are over', async () => {
    // how it stands before the minute that begins nothing more: a look that ends after it begins its proposal in the next one
    now = await watches()
    const { changes: all } = await inStudio('GET', '/improve')
    const { looks, changes, failed } = await minute()
    expect(failed).toBe(0)
    if (times-- > 0) await meanwhile()
    const areOver = now.every((one) => !one.isLooking && one.lookedAt !== (lookedAt.get(one.agent) ?? null))
    return looks + changes === 0 && areOver && all.every((one: Record<string, any>) => !['waiting', 'running'].includes(one.state))
  }, 5 * MINUTE).catch((error: Error) => {
    throw new Error(`${error.message}. ${JSON.stringify(now)}. ${JSON.stringify(s.there.log.filter(({ level }) => level !== 'info').slice(-5))}`)
  })
  lookedAt = new Map((await watches()).map((one) => [one.agent, one.lookedAt]))
}
export async function lookByItself(agents: readonly string[]): Promise<void> {
  await world.untilShown('Studio hears where', async () => (await inStudio('GET', '/improve')).places.some((one: Record<string, any>) => one.runtimeId === s.runtimeId && one.area === 'finance' && one.isThere && one.hasPackage))
  for (const agent of agents) {
    await inStudio('PUT', '/improve/watches', { runtimeId: s.runtimeId, area: 'finance', agent, isOn: true, every: 'day', afterLow: null, monthUsd: '20', proposeFrom: 'high', timeZone: ZONE, version: 0 })
  }
  await looked()
}

export interface Mail {
  to: string
  subject: string
  text: string
}
/** Every email that the Runtime has written until now, the oldest first. */
export function mails(): Mail[] {
  const folder = join(world.t.folder, 'mail')
  if (!existsSync(folder)) return []
  return readdirSync(folder).sort().map((name) => {
    const [head = '', ...text] = readFileSync(join(folder, name), 'utf8').split('\n\n')
    const [, to = '', subject = ''] = /^To: (.*)\nSubject: (.*)$/m.exec(head) ?? []
    return { to, subject, text: text.join('\n\n') }
  })
}
/** Somebody takes the alerts that are open under this rule, so that nobody else has to and they are not said again. */
export async function takeAlerts(alert: string, count: number, who = s.olga): Promise<Array<Record<string, any>>> {
  let open: Array<Record<string, any>> = []
  await until(`${who.id} hears of ${alert}`, async () => {
    ;({ entries: open } = await ask(who, 'GET', `/told-alerts?alert=${alert}&state=now`))
    return open.length >= count
  })
  expect(open).toHaveLength(count)
  for (const { id } of open) expect(await ask(who, 'PUT', `/told-alerts/${id}/taker`)).toMatchObject({ isYou: true })
  return open
}

export const starts = async (): Promise<Array<Record<string, any>>> => (await ask(s.olga, 'GET', `/schedules/${NIGHTLY}/starts`)).starts
/** The last start of the night, when nothing of it works at this moment. */
async function nightIsSettled(before: number): Promise<Record<string, any>> {
  let last: Record<string, any> | undefined
  await until('the work of the night has begun and is over', async () => {
    const all = await starts()
    last = all[0]
    return all.length > before && last!.run !== null && last!.series?.state !== 'runs' && last!.run.state !== 'running' && last!.run.state !== 'waiting'
  }, 40_000)
  return last!
}

export interface Night {
  /** So many tries of the night find a finance system that does not answer. */
  away?: number
  studio?: boolean
  /** What somebody does at seven. */
  atSeven?: () => Promise<void>
}
/** From the evening of a day to half past eight in the morning after it. Returns what the work of the night came to. */
export async function night(day: number, { away = 0, studio = true, atSeven }: Night = {}): Promise<Record<string, any>> {
  const next = day + 1
  await to(next, '00:20')
  const agents = s.runs.has(day) ? ['helper', 'clerk'] : []
  await until(`the letters of day ${day} are judged`, async () => {
    const days = await Promise.all(agents.map((agent) => ask(s.olga, 'GET', `/quality/days?package=${PACKAGE}&agent=${agent}&days=1`)))
    // before the judges begin with this day, the newest one that they know is the day before it
    return days.every(({ days: [last] }) => last?.day === dateOf(day) && last.judged >= Math.floor(s.runs.get(day)!.length / 2))
  }, 60_000)
  const before = (await starts()).length
  if (away > 0) await world.business.pause()
  await to(next, '03:01')
  let last = await nightIsSettled(before)
  for (let tried = 1; last.series?.state === 'waits'; tried++) {
    if (tried === away) await world.business.resume()
    await world.pass(31 * MINUTE)
    const id = last.series.id
    await until('the next try is over', async () => {
      last = (await starts()).find((one) => one.series?.id === id)!
      return last.series.tries.length > tried && last.series.state !== 'runs'
    }, 40_000)
  }
  if (away >= last.series?.tries.length) await world.business.resume()
  await to(next, '06:01')
  if (studio) await looked()
  if (atSeven) {
    await to(next, '07:00')
    await atSeven()
  }
  await to(next, '08:30')
  await signInAgain()
  return last
}

// ── from the finding to the repair ───────────────────────────────────────────

const STEP = { tests: false, second: false, people: [], title: null, judge: null }
export interface Branches {
  main: string
  test: string
}
/** What comes from the branch of somebody goes through the branch `test` and its area before it reaches the real work: the tests are green, the judge is content, and a second person says yes. */
export async function goThroughTest(): Promise<Branches> {
  const { owner, admin } = world.c.members.A
  const at = (area: string) => [{ runtimeId: s.runtimeId, area }]
  const org = `/api/v1/orgs/${world.c.orgA.id}/studio`
  const made = await world.w.call(owner, 'POST', `${org}/ways`, {
    name: 'Shop', isDefault: true, steps: [
      { id: null, name: 'Development', branch: { kind: 'others' }, needs: STEP, places: [] },
      { id: null, name: 'Test', branch: { kind: 'named', name: 'test' }, needs: STEP, places: at('sandbox') },
      { id: null, name: 'Live', branch: { kind: 'main' }, needs: { ...STEP, tests: true, second: true, judge: 4 }, places: at('finance') },
    ],
  })
  expect([made.status, made.body?.error]).toEqual([201, undefined])
  return { main: world.project, test: await promotions().branch(world.project, 'test', admin) }
}
export const promotions = () => promotionsWorld({ call: (who, method, rest, body) => world.w.call(who, method, `/api/v1/orgs/${world.c.orgA.id}/studio${rest}`, body) }, world.c.members.A.editor)

/** Olga lets the judge look at so many letters of the time until now. */
export async function round(name: string, days: number, most: number, meanwhile = nothing): Promise<Record<string, any>> {
  const filter = { from: new Date(world.w.clock.now - days * DAY).toISOString(), workflow: `${PACKAGE}/letter,${PACKAGE}/complaint` }
  const seen = await ask(s.olga, 'POST', '/quality/rounds/look', { filter, most })
  const { id } = await ask(s.olga, 'POST', '/quality/rounds', { filter: seen.filter, judges: [{ package: PACKAGE, judge: 'right-page' }], most, name })
  await meanwhile()
  let now: Record<string, any> = {}
  await until(`the round "${name}" is over`, async () => (now = (await ask(s.olga, 'GET', `/quality/rounds/${id}`)).round).state !== 'working', 2 * MINUTE)
  return now
}
/** Cases of a round become a set of tests: Olga and Otto each read ten of them, and it goes to Studio without a name of a person. */
export async function caseSet(name: string, roundId: string, most: number, meanwhile = nothing): Promise<string> {
  const id = crypto.randomUUID()
  const isNow = (state: string) => until(`the set is ${state}`, async () => (await ask(s.olga, 'GET', `/case-sets/${id}`)).set.state === state, 2 * MINUTE)
  await ask(s.olga, 'POST', '/case-sets', { id, name, round: { id: roundId, low: false }, plan: 'lot', most })
  await meanwhile()
  await isNow('draft')
  for (const [who, step] of [[s.olga, 'ask'], [s.otto, 'agree']] as const) {
    const { look, set: { revision } } = await ask(who, 'GET', `/case-sets/${id}`)
    for (const one of look.tests) await ask(who, 'POST', `/case-sets/${id}/tests/${one}/open`, {})
    await ask(who, 'POST', `/case-sets/${id}/${step}`, { revision })
  }
  await meanwhile()
  await isNow('sent')
  return id
}
/** Real cases come into the main branch, which is "Live": Adam looks at each of them, and Olivia takes them all into the project. Returns its new version. */
export async function takeCases(title: string): Promise<number> {
  const { admin, owner } = world.c.members.A
  const set = (await inStudio('GET', '/tests')).sets.find((one: Record<string, any>) => one.title === title)
  for (;;) {
    const { cases } = await inStudio('GET', `/tests/sets/${set.id}/cases?state=open`)
    if (cases.length === 0) break
    for (const one of cases) await inStudio('POST', `/tests/sets/${set.id}/cases/${one.id}`, { revision: one.revision, who: 'person' }, admin)
  }
  await inStudio('POST', `/tests/sets/${set.id}/change`, { as: 'rows' }, admin)
  const { seen } = await inStudio('GET', `/tests/sets/${set.id}/change`, undefined, owner)
  await inStudio('POST', `/tests/sets/${set.id}/change/accept`, { seen }, owner)
  return await promotions().newest(world.project)
}
/** The tests of the newest version of a branch run in the area for tests. Returns what the report says. */
export async function runTests(branch: string): Promise<Record<string, any>> {
  const { r, c } = world
  await heard()
  const editor = await r.fresh(c.members.A.editor)
  const answer = await r.call(editor, 'POST', branch, '/test-runs', { version: (await r.files(branch)).version, runtimeId: s.runtimeId, area: 'try-out' })
  expect([answer.status, answer.body.error]).toEqual([201, undefined])
  await world.untilShown('the tests are over', async () => ['done', 'failed'].includes((await r.page(branch)).tests.last!.state), 5 * MINUTE)
  expect((await r.page(branch)).tests.last).toMatchObject({ id: answer.body.id, state: 'done', message: null })
  return (await r.page(branch)).report!
}
/** The branch `from` goes into the branch `into`: Eddie asks for it, and whoever says yes brings it in. */
export async function bringIn(from: string, into: string, who: Person): Promise<void> {
  const p = promotions()
  const asked = await p.bring(from, into)
  const said = await p.step(from, asked.id, 'answer', who, { said: 'yes', note: 'I read every change.', target: await p.newest(into) })
  expect([said.status, said.body?.error, said.body?.state]).toEqual([200, undefined, 'done'])
}
/** Eddie asks for a release of the newest version, Adam reads it, and Olivia signs it. */
export async function releaseOf(words: string): Promise<StudioRelease> {
  const { r, c, project } = world
  const [editor, admin, owner] = [await r.fresh(c.members.A.editor), await r.fresh(c.members.A.admin), await r.fresh(c.members.A.owner)]
  const { id } = await r.ask(project, { words }, editor)
  await r.approve(project, id, admin)
  return await r.sign(project, id, owner)
}

// ── the same number on two pages ─────────────────────────────────────────────

const sum = (all: ReadonlyArray<string | number | null>) => Number(all.reduce<number>((so, one) => so + Number(one ?? 0), 0).toFixed(6))
/** What is shown on two pages: what it is, how it stands on one of them, and how on the other. */
export type Twice = [what: string, one: unknown, other: unknown]

/** Everything of the story that the Console or Studio shows in two places, as it stands now. */
export async function shownTwice(): Promise<Twice[]> {
  const twice: Twice[] = []
  const same = (what: string, one: unknown, other: unknown) => void twice.push([what, one, other])
  const { viewer } = world.c.members.A
  const ofOrg = async (rest: string) => {
    const { status, body } = await world.w.call(viewer, 'GET', `/api/v1/orgs/${world.c.orgA.id}/studio${rest}`)
    expect([rest, status]).toEqual([rest, 200])
    return body
  }
  const run = (rest: string) => ask(s.olga, 'GET', rest)
  /** Every row of a list, page by page. */
  const rowsOf = async (rest: string, limit: number) => {
    const rows: Array<Record<string, any>> = []
    for (let before = ''; ;) {
      const page = await run(`${rest}&limit=${limit}${before}`)
      rows.push(...page.runs)
      if (!page.next) return rows
      before = `&before=${encodeURIComponent(page.next)}`
    }
  }

  const above = await run('/runs/numbers?last=30d')
  const runs = await rowsOf('/runs?last=30d', 100)
  const months = [...new Set([s.first, world.w.clock.now].map((at) => CLOCK_OF_ZONE.format(at).slice(0, 7)))]
  const usage = await Promise.all(months.map((month) => run(`/usage?month=${month}`)))
  same('runs: above the list, and in it', above.runs, runs.length)
  same('runs: in all, and in the bars of the chart', above.runs, sum(above.bars.map((one: Record<string, any>) => one.runs)))
  same('runs that failed: above the list, and in it', above.errors, runs.filter(({ state }) => state === 'failed').length)
  same('money of the runs: above the list, and in its rows', Number(above.costUsd), sum(runs.map(({ costUsd }) => costUsd)))
  same('money of the runs: above the list, and under Usage', Number(above.costUsd), sum(usage.map(({ total }) => total.costUsd)))
  same('money under Usage: in all, and by agent', sum(usage.map(({ total }) => total.costUsd)), sum(usage.flatMap(({ lines }) => lines.map((one: Record<string, any>) => one.costUsd))))

  const alerts = (await run('/told-alerts?limit=50')).entries as Array<Record<string, any>>
  const quality = await run('/quality')
  const everyone = await ofOrg('/findings/agents')
  const { findings } = await ofOrg('/findings')
  const improve = await inStudio('GET', '/improve')
  const watched = await watches()
  for (const agent of Object.keys(NAMES)) {
    const inConsole = quality.agents.find((one: Record<string, any>) => one.agent === agent)
    const { days } = await run(`/quality/days?package=${PACKAGE}&agent=${agent}&days=30`) as { days: Array<Record<string, any>> }
    const low = await rowsOf(`/quality/runs?package=${PACKAGE}&agent=${agent}&low=true`, 20)
    const inStudioNow = everyone.agents.find((one: Record<string, any>) => one.agent === agent)
    const week = days.slice(-7)
    const judged = days.filter((one) => one.judged > 0)
    same(`${agent}, judged in a week: on the page Quality, and day by day`, inConsole.judged, sum(week.map((one) => one.judged)))
    same(`${agent}, critical in a week: the same`, inConsole.critical, sum(week.map((one) => one.critical)))
    // with one place behind the point, as the pages show it
    same(`${agent}, average of the week: the same`, inConsole.average, Number((sum(week.map((one) => (one.average ?? 0) * one.judged)) / sum(week.map((one) => one.judged))).toFixed(1)))
    same(`${agent}, low results: in the list of runs, and day by day`, low.length, sum(days.map((one) => one.critical)))
    same(`${agent}, runs judged on each day: in the Console, and in Studio`, judged.map((one) => [one.day, one.judged]), inStudioNow.marks.map((one: Record<string, any>) => [one.day, one.judged]))
    same(`${agent}, average of each day: in the Console, and in Studio`, judged.map((one) => one.average), inStudioNow.marks.map((one: Record<string, any>) => one.mean))
    same(`${agent}, runs: over all days in the Console, and in Studio`, sum(days.map((one) => one.runs)), inStudioNow.runs)
    const score = alerts.find((one) => one.alert === 'low-score' && one.about.agent === agent && one.overAt === null)
    const { average, judged: ofThem, days: these } = inConsole.warnings.find(({ why }: Record<string, any>) => why === 'under') ?? {}
    if (score) same(`${agent}, average: in the alert, and in the warning of the page Quality`, [score.found.score, score.found.judged, score.found.days], [average, ofThem, these])

    const mine = findings.filter((one: Record<string, any>) => one.agent === agent)
    for (const one of mine) {
      const page = await inStudio('GET', `/improve/findings/${one.id}`, undefined, viewer)
      same(`"${one.name}", cases: in the list, and by day`, one.cases, sum(page.days.map((each: Record<string, any>) => each.cases)))
      same(`"${one.name}", cases: on its page, and by release`, page.finding.cases, sum(page.releases.map((each: Record<string, any>) => each.cases)))
      same(`"${one.name}", cases: in Studio, and critical results in the Console`, one.cases, sum(days.map((each) => each.critical)))
      same(`"${one.name}", how it stands: in the list, and on its page`, [one.state, one.severity, one.runs, one.lastAt], [page.finding.state, page.finding.severity, page.finding.runs, page.finding.lastAt])
      const change = one.change && (await inStudio('GET', `/improve/changes/${one.change.id}`, undefined, viewer)).change
      if (change) same(`"${one.name}", the change: beside the finding, and on its own page`, [one.change.state, one.change.verdict, one.change.decision], [change.state, change.verdict, change.decision])
      const group = improve.look?.report?.groups.find((each: Record<string, any>) => each.findingId === one.id)
      if (group) same(`"${one.name}", cases: in the newest look, and in the list`, group.cases, one.cases)
      same(`${agent}, money of the looks this month: on the page of the finding, and on that of the project`, page.watch.spentUsd, watched.find((each) => each.agent === agent)!.spentUsd)
    }
    const open = mine.filter(({ state }: Record<string, any>) => state !== 'repaired' && state !== 'dismissed')
    same(`${agent}, open findings: beside the agent, and in the list`, sum(Object.values(inStudioNow.open as Record<string, number>)), open.length)
    same(`${agent}, that came back: the same`, inStudioNow.back, open.filter(({ state }: Record<string, any>) => state === 'back').length)
  }

  const report = await ofOrg('/findings/report')
  same('open findings: in the report, and beside the agents', report.open, Object.fromEntries(Object.keys(report.open).map((severity) => [severity, sum(everyone.agents.map((one: Record<string, any>) => one.open[severity]))])))
  same('findings in all: in the report, and in the list', report.sums.found, sum(Object.values((await ofOrg('/findings')).states as Record<string, number>)))
  same('money of all looks and changes: in the report, and month by month', Number(report.sums.lookUsd), sum(report.months.map((one: Record<string, any>) => one.lookUsd)))

  for (const { id } of (await run('/quality/rounds')).rounds as Array<Record<string, any>>) {
    const inList = (await run('/quality/rounds')).rounds.find((one: Record<string, any>) => one.id === id)
    const { round } = await run(`/quality/rounds/${id}`)
    same(`round "${round.name}": in the list, and on its page`, [inList.runs, inList.judged, inList.low, inList.average, inList.costUsd], [round.runs, round.judged, round.low, round.average, round.costUsd])
    same(`round "${round.name}", judged: in all, and by result`, round.judged, sum(round.spread))
    same(`round "${round.name}", money: in all, and by judge`, Number(round.costUsd), sum(round.judges.map((one: Record<string, any>) => one.costUsd)))
    same(`round "${round.name}", runs: in all, and by agent`, round.runs, sum(round.agents.map((one: Record<string, any>) => one.pieces)))
  }
  const sets = (await inStudio('GET', '/tests')).sets as Array<Record<string, any>>
  for (const one of (await run('/case-sets')).sets as Array<Record<string, any>>) {
    const { set } = await run(`/case-sets/${one.id}`)
    const there = sets.find(({ title }) => title === one.name)!
    same(`cases "${one.name}": in the list of the Console, and on their page`, [one.counts, one.moved], [set.counts, set.moved])
    same(`cases "${one.name}": in the Console, and in Studio`, one.counts.made, there.runs.from.tests)
    same(`cases "${one.name}": that came, and that are decided`, there.runs.from.tests, there.runs.counts.toLookAt + there.runs.counts.decided + there.runs.counts.rows + there.runs.counts.files + there.runs.counts.leftOut)
    same(`cases "${one.name}", names and other words that were replaced: in the Console, and in Studio`, one.replaced.map((each: Record<string, any>) => [each.kind, each.values, each.places]), there.runs.from.replaced.map((each: Record<string, any>) => [each.kind, each.values, each.places]))
  }

  const released = (await inStudio('GET', '/releases')).releases as Array<Record<string, any>>
  const here = (await run('/releases')).releases as Array<Record<string, any>>
  same('releases: in Studio, and in the Console', released.map((one) => [one.version, one.digest]), here.map((one) => [one.version, one.digest]))
  const versions = (await ofOrg('/projects')).projects.find((one: Record<string, any>) => one.id === world.project).version
  same('newest version: in the list of projects, and of branches', versions, (await inStudio('GET', '/branches')).branches.find((one: Record<string, any>) => one.isMain).version)
  return twice
}
