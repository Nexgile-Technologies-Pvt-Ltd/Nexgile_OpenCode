/**
 * The ready project "Prepare a visit" (APP-1) through a whole program, with the made-up Apollo, LinkedIn and Google Maps: who the company is, who works there and how to get there stand on one page, with a map
 * beside it. A company that somebody has saved costs nothing. For another one a person sees the price first, and it is paid once.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { filesOfReady } from '@nexgile/agent-spec/app-store'
import { unzipSync } from 'fflate'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { VISIT_KEYS, withVisits } from '../package-tests/__tests__/visit-connections.ts'
import { AccountsWorld, pageOf } from './accounts-world.ts'
import type { TestBrowser } from './browser.ts'
import { installedRelease } from './installed-release.ts'
import { until } from './test-runs.ts'

const AREA = '/api/v1/areas/finance'
const POINTS = ['The lamps for the hall are open: ask what is still missing for a yes.', 'Ask which of their two sites needs the next ones.']
/** The people of the package are those of this installation. */
const ROLES = [['role:sales-team', 'role:operator'], ['role:sales-lead', 'role:administrator']] as const

let world: AccountsWorld
let model: ScriptedModelServer
let [olivia, otto, adam] = [] as unknown as [TestBrowser, TestBrowser, TestBrowser]
/** What the agent was given. */
const given: unknown[] = []

beforeAll(async () => {
  model = startScriptedModel()
  model.script = ({ input }) => (given.push(input), { says: { points: POINTS } })
  world = await AccountsWorld.open((_, apps) => withVisits(apps)('    connections:\n').split('    connections:\n')[1]!, VISIT_KEYS, `
exchangeRates: { EUR: "1.10" }
  connections: { own: { kind: openai-compatible, address: "${model.url}", key: none } }
  areas: { finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } } }
`.replace('\nexchange', '\nmodels:\n  exchange'), 'features: [connections, files, runs, flows]')
  const opened = await world.openAs('olivia', pageOf('linkedin'))
  olivia = opened.browser
  // an administrator of the company agrees at LinkedIn
  const { status, to } = await world.press(olivia, opened.visit)
  expect([status, new URL(to).pathname]).toEqual([303, '/www.linkedin.com/oauth/v2/authorization'])
  await olivia.open(`${to}&as=mia`)
  ;[otto, adam] = await Promise.all(['otto', 'adam'].map(async (name) => (await world.openAs(name, '/sign-in')).browser)) as [TestBrowser, TestBrowser]
  const decoder = new TextDecoder()
  const files = new Map([...(await filesOfReady('prepare-visit'))].map(([path, bytes]) => [path, ROLES.reduce((text, [from, into]) => text.replaceAll(from, into), decoder.decode(bytes))]).map(([path, text]) => [path!, new TextEncoder().encode(text)]))
  const release = await installedRelease(world.program, { files })
  expect((await world.ask(otto, 'POST', `${AREA}/releases/${release}/activate`, { reason: 'For a test' })).status).toBe(200)
  const { id: sponsor } = (await world.ask(olivia, 'GET', '/api/v1/me')).body
  const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  const connections = { apollo: 'apollo', 'google-maps': 'google-maps', linkedin: 'linkedin' }
  expect((await world.ask(olivia, 'PUT', `${AREA}/identities/workflow/prepare-visit/visit`, { sponsor, until: day, connections })).status).toBe(200)
  expect((await world.ask(olivia, 'PUT', `${AREA}/identities/agent/prepare-visit/talk-writer`, { sponsor, until: day, connections: {} })).status).toBe(200)
}, 60_000)
afterAll(async () => {
  await world?.drop()
  await model?.stop()
})

const NORTHWIND = { company: 'Northwind Lamps', domain: 'northwind.test', address: 'Industriestraße 12, 53721 Siegburg', begins: '2030-04-04T09:00:00+02:00', from: 'Hafenstraße 4, 50676 Köln', by: 'car' }
async function begin(input: object): Promise<string> {
  const { status, body } = await world.ask(otto, 'POST', `${AREA}/workflows/visit/runs`, { input })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
async function now(id: string, ...states: string[]): Promise<any> {
  let run: any
  await until(`the run is ${states.join(' or ')}`, async () => [...states, 'failed'].includes((run = (await world.ask(otto, 'GET', `${AREA}/runs/${id}`)).body).state), 30_000)
  expect([run.state, run.error]).toEqual([expect.stringMatching(states.join('|')), null])
  return run
}
const eventsOf = async (id: string): Promise<any[]> => (await world.ask(otto, 'GET', `${AREA}/runs/${id}/events?limit=200`)).body.events
const resultOf = async (id: string): Promise<any> => (await eventsOf(id)).find(({ event }) => event.type === 'run.finished').event.output
const bytesOf = async (file: string): Promise<Uint8Array> => {
  const answer = await otto.send(`${world.address}${AREA}/files/${file}/content`, {})
  expect(answer.status).toBe(200)
  return new Uint8Array(await answer.arrayBuffer())
}
/** The lines of a document of Word. */
const linesOf = (word: Uint8Array): string[] =>
  new TextDecoder().decode(unzipSync(word)['word/document.xml']!).split('</w:p>').map((line) => line.replace(/<[^>]+>/g, '').replaceAll('&amp;', '&').trim()).filter(Boolean)
const creditsUsed = (): number => world.apps.state('apollo').find(({ team }: any) => team === 'fabrikam').credits.used

test('a company that is saved: who it is, who works there and how to get there on one page, and nothing of it costs a credit', async () => {
  const before = creditsUsed()
  const run = await now(await begin({ visitId: 'v-1', ...NORTHWIND, page: 'northwind-lamps' }), 'done')
  const { page, map, points, address } = await resultOf(run.id)
  expect([points, address]).toEqual([POINTS, 'Industriestraße 12, 53721 Siegburg, Germany'])
  const lines = linesOf(await bytesOf(page))
  expect(lines.slice(0, 8)).toEqual(['Visit at Northwind Lamps', 'Thursday, 4 April 2030, 09:00, Industriestraße 12, 53721 Siegburg, Germany', 'What to talk about', ...POINTS, 'The company', 'Lamps for halls and offices, from two sites.', '420 people work there'])
  // the deal that is open, and not the one that was won; the people of this company, and not those of the other one with its name
  expect(lines.filter((line) => line.startsWith('Open deal'))).toEqual(['Open deal: Lamps for the hall, 9,150 EUR, Offer'])
  expect(lines.slice(lines.indexOf('Who works there') + 1, lines.indexOf('How to get there'))).toEqual(['Nele Nordmann, Managing Director', 'Kim Kunde, Lighting Engineer', 'Otto Outside, Head of Purchasing, +4922410000004'])
  expect(lines).toContain('Its page at LinkedIn, with its last posts: https://www.linkedin.com/company/northwind-lamps/ (12345 people follow it)')
  expect(lines.at(-1)).toMatch(/^Leave at 08:1\d\. The way takes 3\d minutes with the traffic of that day, and you are there by 08:50\. The way at Google Maps: https:\/\/www\.google\.com\/maps\/dir\/\?api=1&origin=/)
  expect([...(await bytesOf(map)).slice(1, 4)]).toEqual([...'PNG'].map((one) => one.charCodeAt(0)))
  expect(creditsUsed()).toBe(before)
  // the agent hears no name of a person and no amount
  expect(given.at(-1)).toEqual({ company: 'Northwind Lamps', about: 'Lamps for halls and offices, from two sites.', deals: [{ name: 'Lamps for the hall' }], jobs: ['Managing Director', 'Lighting Engineer', 'Head of Purchasing'] })

  // after the run the answers of Google and LinkedIn leave the record. What the agent wrote stays, and the page is there for a day
  let told: any
  await until('what may not be kept is gone', async () => (told = (await eventsOf(run.id)).find(({ event }) => event.type === 'results.left')?.event) !== undefined, 75_000)
  expect(told.systems.map(({ name }: any) => name).sort()).toEqual(['Google Maps', 'LinkedIn'])
  const after = await eventsOf(run.id)
  const answers = after.filter(({ event }) => event.type === 'action.done')
  expect(answers.filter(({ values }) => values === 'shown').map(({ event }) => event.connection ?? null)).toHaveLength(4)
  expect(await resultOf(run.id)).toMatchObject({ points: POINTS })
  expect(linesOf(await bytesOf(page))).toEqual(lines)
}, 110_000)

/** A visit at a company that nobody has saved. */
const FAIRS = { ...NORTHWIND, company: 'Muster Fairs', domain: 'muster.test', address: 'Hauptstraße 5, 10827 Berlin' }

test('a company that nobody has saved: a person sees what it costs before it is asked for, and it is paid once', async () => {
  const before = creditsUsed()
  const id = await begin({ visitId: 'v-2', ...FAIRS })
  const { waitsFor: [asked] } = await now(id, 'waiting')
  const { body: approval } = await world.ask(adam, 'GET', `${AREA}/approvals/${asked.id}`)
  expect(approval).toMatchObject({ state: 'open', role: 'administrator', standIn: 'operator', shows: { facts: [{ kind: 'costs', value: '1 credit at most' }, { kind: 'left', value: 'At least 7000' }], parts: [{ to: 'muster.test' }] } })
  expect(creditsUsed()).toBe(before)
  expect((await world.ask(adam, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'yes', reason: null })).body.outcome).toBe('taken')
  await now(id, 'done')
  const lines = linesOf(await bytesOf((await resultOf(id)).page))
  expect(lines).toContain('1200 people work there')
  // the last names of those whom nobody has saved stay hidden: they would cost a credit each
  expect(lines.slice(lines.indexOf('Who works there') + 1, lines.indexOf('How to get there'))).toEqual(['Ada Sa***A, Fair Manager', 'Bo Sa***A, Exhibitor Support', 'Cleo Sa***A, Exhibitor Support', 'Dee Sa***A, Exhibitor Support', 'Eli Sa***A, Exhibitor Support'])
  expect(creditsUsed()).toBe(before + 1)
}, 60_000)

test('without the yes nothing is paid, and the page has everything else', async () => {
  const before = creditsUsed()
  const id = await begin({ visitId: 'v-3', ...FAIRS })
  const { waitsFor: [asked] } = await now(id, 'waiting')
  expect((await world.ask(adam, 'POST', `${AREA}/approvals/${asked.id}/decide`, { answer: 'no', reason: 'We know them' })).body.outcome).toBe('taken')
  await now(id, 'done')
  const lines = linesOf(await bytesOf((await resultOf(id)).page))
  expect(lines.slice(lines.indexOf('The company') + 1, lines.indexOf('Who works there'))).toEqual(['No deal is open'])
  expect(lines.at(-1)).toMatch(/^Leave at /)
  expect(creditsUsed()).toBe(before)
}, 60_000)

test('a street that is in five towns: a colleague is asked which one is meant, and nobody is sent to the wrong one', async () => {
  const id = await begin({ visitId: 'v-4', ...NORTHWIND, address: 'Hauptstraße 5' })
  const { waitsFor: [asked] } = await now(id, 'waiting')
  const { body: question } = await world.ask(olivia, 'GET', `${AREA}/questions/${asked.id}`)
  expect(question.text).toBe(`Where is the visit at Northwind Lamps? The address “Hauptstraße 5” is not clear. Google Maps has found 5 places for it. ${['50996 Köln', '53229 Bonn', '69117 Heidelberg', '10827 Berlin', '55120 Mainz'].map((town) => `Hauptstraße 5, ${town}, Germany`).join('; ')}`)
  expect((await world.ask(olivia, 'POST', `${AREA}/questions/${asked.id}/answer`, { answer: { address: 'Hauptstraße 5, 53229 Bonn' } })).body.outcome).toBe('taken')
  await now(id, 'done')
  expect(linesOf(await bytesOf((await resultOf(id)).page))[1]).toBe('Thursday, 4 April 2030, 09:00, Hauptstraße 5, 53229 Bonn')
}, 60_000)
