import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startMailServer, type TestMailServer } from '@nexgile/agent-runtime/people/testing'
import { Receiver } from '@nexgile/agent-runtime/programs/testing'
import { startReceiver, testCertificates, type TestReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { addPerson } from './callers.ts'
import { type Area, AREAS, letterOf, openWaysWorld, SECRET, WAYS_FILES, type WaysWorld } from './classes-ways-world.ts'
import { ROUTES } from '../routes/index.ts'
import { MovedClock } from './quality-world.ts'
import { madeUpChannels, seenThere } from './made-up-channels.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(90_000)
let w: WaysWorld
let mails: TestMailServer
let monitoring: TestReceiver
let programs: Receiver
const clock = new MovedClock()
const chats = { ...madeUpChannels({ finance: [['chat']], sales: [['chat']] }), answers: { approvals: 'all' as const, questions: true, alsoForGood: true, tellsWhatWaits: false } }
/** The runs of the letter with a class, in each area. */
const runs = {} as Record<Area, string>

const ASKS = `id: tells
title: Tell everybody
time_zone: Europe/Berlin
case: { key: "\${input.number}" }
triggers: [{ id: tells-by-hand, kind: manual }]
input: { type: object, properties: { number: { type: string, maxLength: 100 }, letter: { type: string, maxLength: 20000 } }, required: [number, letter] }
output: { told: "\${input.letter}" }
deadline: 2d
steps:
  - { id: write, title: Write about it, kind: agent, agent: lead, with: { number: "\${input.number}", letter: "\${input.letter}" } }
  - { id: sure, title: Is it sure?, kind: ask, to: role:operator, question: "Is \${input.number} right?", form: [{ id: note, label: Why?, kind: text, required: true, max_length: 1000 }], deadline: 48h }
`

beforeAll(async () => {
  const { ca, server } = await testCertificates()
  ;[mails, monitoring, programs] = [await startMailServer(), startReceiver(), new Receiver(server)]
  w = await openWaysWorld({
    files: { ...WAYS_FILES, 'workflows/tells.yaml': ASKS },
    features: ['quality', 'run_questions', 'programs', 'channels'],
    area: `    quality: { letters: { package: orders, agent: lead, judges: [{ ready: answers-question, version: 1 }], percent: 100, atMost: 50, money: "5.00", warnUnder: 4 } }\n`,
    settings: (text) => `${text.replace('  folder: ./mail', `  smtp: { url: { env: SMTP_URL }, from: 'Agents <agents@example.com>', requireTls: false }`).replace('areas:\n', `telemetry:\n  record: { url: '${monitoring.url}', personalData: true, headers: { Authorization: { env: CLIENT_SECRET } } }\nareas:\n`)}network: { insideHosts: [localhost], certificates: [./ca.pem] }\n`,
    async prepare(t) {
      t.env.SMTP_URL = mails.url
      await writeFile(join(t.folder, 'ca.pem'), ca)
    },
    options: { clock, channels: chats, qualityTimes: { everyMs: 50 } },
  })
  // two more people of each area hear of what waits in a chat program, and by no mail
  for (const area of AREAS) for (const [name, roles] of [['Kim', ['operator', 'case-officer']], ['Lee', ['operator']]] as const) await seenThere(w.program, { area, name, person: (await addPerson(w.program, `${name} of ${area}`, { [area]: [...roles] })).id })
  for (const area of AREAS) {
    const added = await w.program.runtime.programs.webhooks.add(area, { address: programs.address(area), events: ['run.done', 'run.waits'], workflows: null, withOutput: true, secret: null, reason: 'For a test', actor: { kind: 'person', id: w.people[area].ada.id } })
    if (added.kind !== 'done') throw new Error(added.message)
    const { status, body } = await w.ask(area, 'POST', '/workflows/tells/runs', { input: { number: `${SECRET}-1`, letter: letterOf('Where is it?') } })
    expect([area, status, body.error]).toEqual([area, 201, undefined])
    runs[area] = body.runId
  }
  for (const area of AREAS) await until(`the run of ${area} waits`, async () => (await w.ask(area, 'GET', `/runs/${runs[area]}`)).body.state === 'waiting').catch(async (e) => { console.log(JSON.stringify((await w.ask(area, 'GET', `/runs/${runs[area]}`)).body).slice(0, 1500)); throw e })
})
afterAll(async () => {
  await w?.stop()
  await Promise.all([mails?.stop(), monitoring?.stop(), programs?.stop()])
})

/** The day of this moment in the area, and when its sample is taken: a little after the end of that day. */
function morningOf(at: Date, timeZone: string): { day: string; morning: Date } {
  const dayAt = (time: number) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(time)
  const [day, quarter] = [dayAt(at.getTime()), 15 * 60_000]
  let time = Math.ceil(at.getTime() / quarter) * quarter
  while (dayAt(time) === day) time += quarter
  return { day, morning: new Date(time + quarter) }
}

const has = (text: string, area: Area) => text.includes(runs[area])

test('only who may see the case gets a mail that it waits', async () => {
  const to = () => mails.mails.map((mail) => /^To: "?(\S+) of" <(\w+)-/m.exec(mail)).map((found) => `${found?.[1]} of ${found?.[2]}`).toSorted()
  await until('three people have a mail', () => mails.mails.length >= 3)
  await Bun.sleep(300)
  expect(to()).toEqual(['person-Cara of finance', 'person-Cara of sales', 'person-Otto of sales'])
})

test('a chat program that the class does not name gets nothing of the case, and one of the other area shows the question', async () => {
  const sentIn = (area: Area) => chats.areas.get(area)![0]!.channel.sent.map(({ message }) => JSON.stringify(message))
  await until('sales has read the question there', async () => sentIn('sales').filter((text) => text.includes(SECRET)).length >= 2)
  await Bun.sleep(500)
  // Kim may see the case, and reads there that something waits and where. Lee hears nothing at all
  expect(sentIn('finance')).toEqual([expect.stringContaining('/areas/finance/inbox/')])
  expect(sentIn('finance').join()).not.toContain(SECRET)
})

test('no page shows anything of the case to somebody who may not see it, and the same page of the other area does', async () => {
  const names = (area: Area): Record<string, string> => ({ area, run: runs[area] })
  const told = { finance: [] as string[], sales: [] as string[], refused: [] as string[] }
  for (const { method, path, id } of ROUTES) {
    const open = path.replace('/api/v1/areas/:area', '').match(/:\w+/g) ?? []
    if (method !== 'GET' || !path.startsWith('/api/v1/areas/:area/') || open.some((one) => one !== ':run')) continue
    for (const area of AREAS) {
      const { status, body } = await w.ask(area, 'GET', path.replace('/api/v1/areas/:area', '').replace(':run', names(area).run!), undefined, w.people[area].otto)
      const text = typeof body === 'string' ? body : JSON.stringify(body ?? null)
      if (status >= 500) told.refused.push(`${id} ${status}`)
      if (text.includes(SECRET) || (has(text, area) && status < 400)) told[area].push(id)
    }
  }
  expect(told.refused).toEqual([])
  expect(told.finance).toEqual([])
  // each of these shows it where nothing is asked of a class
  expect(told.sales).toEqual(expect.arrayContaining(['runs.list', 'runs.get', 'runs.events', 'runs.export', 'runs.rows', 'runs.times', 'inbox.list']))
})

test('no program that is told of runs, no monitoring and no log hears of the case', async () => {
  for (const area of AREAS) {
    const { body: { entries: [question] } } = await w.ask(area, 'GET', '/inbox')
    expect((await w.ask(area, 'POST', `/questions/${question.id}/answer`, { answer: { note: `${SECRET} is right.` } })).status).toBe(200)
    await until(`the run of ${area} is over`, async () => (await w.ask(area, 'GET', `/runs/${runs[area]}`)).body.state === 'done')
  }
  await until('the program of the other area has heard it', () => programs.got.length >= 2)
  // its lines say which run it was and how it went, and nothing of what stands in the case
  const linesOf = (area: Area) => monitoring.lines().map((line) => JSON.stringify(line)).filter((line) => has(line, area))
  await until('the monitoring has heard both runs', () => AREAS.every((area) => linesOf(area).some((line) => line.includes('run.finished'))))
  await Bun.sleep(1_000)
  // it hears that a run is over, without the name of the case and without what came out
  const toldOf = (area: Area) => programs.got.filter(({ path }) => path === `/${area}`)
  for (const area of AREAS) expect(toldOf(area).map(({ body }) => body.type).toSorted()).toEqual(['run.done', 'run.waits'])
  for (const { text } of toldOf('sales')) expect(text).toContain(SECRET)
  for (const { text } of toldOf('finance')) expect(text).not.toContain(SECRET)
  expect(linesOf('sales').join()).toContain(SECRET)
  expect(linesOf('finance').join()).not.toContain(SECRET)
  expect(JSON.stringify(w.t.lines)).not.toContain(SECRET)
})

test('a question about runs is answered without the case: the model that reads the runs hears of the other area only', async () => {
  w.forget()
  for (const area of AREAS) {
    const { status, body } = await w.ask(area, 'POST', '/run-questions', { id: crypto.randomUUID(), text: 'What took the longest?', filter: {} }, w.people[area].otto)
    expect([area, status, body.error]).toEqual([area, 200, undefined])
  }
  const answersOf = (area: Area) => [...w.models[area].main.requests!, ...w.models[area].own.requests!].join()
  const found = (area: Area) => /There (?:are|is) \{f1\}=(\d+)/.exec(answersOf(area))?.[1]
  await until('both have looked', () => AREAS.every((area) => found(area) !== undefined)).catch((e) => { console.log(AREAS.map((area) => answersOf(area).match(/role.{0,5}tool.{0,400}/g))); throw e })
  expect([found('sales'), found('finance')]).toEqual(['1', '0'])
})

test('a judge of quality reads the answers of the other area only', async () => {
  w.forget()
  const ended = await w.t.owner<Array<{ area: Area; at: Date; timeZone: string }>>`select r.area_id as area, r.ended_at as at, a.time_zone as "timeZone" from runs r join areas a on a.id = r.area_id where r.id = any(array[${runs.finance}, ${runs.sales}]::text[])`
  // one area is in Berlin and the other in New York: each has its sample of the day of its run, in the order in which their mornings come
  const mornings = ended.map(({ area, at, timeZone }) => ({ area, ...morningOf(at, timeZone) })).toSorted((a, b) => a.morning.getTime() - b.morning.getTime())
  for (const { area, day, morning } of mornings) {
    if (morning > clock.now()) clock.goTo(morning)
    await until(`the sample of ${area} is taken`, async () => (await w.t.owner`select 1 from quality_agents where area_id = ${area} and chosen_until >= ${day}::text::date`).length > 0, 9_000)
  }
  await until('the judge has read', () => w.hasHeard('sales', 'judge', SECRET), 9_000)
  await Bun.sleep(500)
  expect([w.hasHeard('finance', 'judge'), w.hasHeard('finance', 'own')]).toEqual([false, false])
})
