/**
 * Every place of the Console where a click changes something: how to come to the button, the request that it sends, what the page shows when it
 * was done, and how often it was done, asked of the Runtime itself. `buttons.e2e.ts` presses each of them while the answer goes wrong.
 */
import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { filesOfDelivery, zipOf } from '../../../../infra/dev/made-up-data-clerk.ts'
import { API_ROUTES, type RouteId } from '../../src/api/routes.ts'
import { BASE_AREA, type GivenBase, type GivenText, handIn, madeBase, rule } from './bases.ts'
import type { Bench } from './bench.ts'
import { toByHand } from './by-hand.ts'
import { endCheck, endProof, type LastCheck, type LastProof, PROVED, type Proved } from './checks.ts'
import { DOCUMENT_AREA, documentBase, madeLibrary } from './documents.ts'
import { FACT_AREA, KINDS, PLANT, PLANT_FACTS } from './facts.ts'
import { connectGraph, newGraph, READS, typed, typeGraph, worksWell } from './graphs.ts'
import { own, parcel } from './flows.ts'
import { type GivenIndex, INDEX_AREA, testedWell, typeIndex, typeProject, type AtGoogle } from './indexes.ts'
import { settled } from './settled.ts'
import { madeSite, readSite, SITE_AREA, type SiteOfBase } from './sites.ts'
import { began, studioOfModels } from './studio-of-models.ts'
import { atStop } from './stopped.ts'
import { studioToTry } from './studio-to-try.ts'
import { answerOf, invoice, read, summed, talking } from './talk.ts'
import { atWork } from './work.ts'

export interface Opened {
  page: Page
  /** What sends it. A file is sent as soon as it is chosen. */
  button(): Locator
  file?: { name: string; mimeType: string; buffer: Buffer }
  /** The bytes of a file in the request. Playwright does not see them in WebKit, and would send the request on without them. */
  carries?: Buffer
  /** How often it was done. */
  count(): Promise<number>
  /** What the page shows after it was done, whether the answer came or got lost. */
  shows(): Promise<void>
  /** What the person wrote or chose, which has to be there while it was not done. */
  written?: () => Locator
  /** The value of that field. */
  words?: string
  /** What the Runtime answers and does, where no real one can be asked in a test. */
  made?(): object
}

export interface PressedButton {
  /** The route that it calls. */
  route: RouteId
  /** The page cannot find out by itself whether it was done. It says that a second press does no harm, and that one tells it. */
  isToldBySecond?: true
  /** What it does is done already when the session is over. */
  endsSession?: true
  /** Nobody is signed in there. What happens after the hour of that page is in outside-answer.e2e.ts. */
  isOfStranger?: true
  /**
   * What a person hears who does not see the page, after it was done and whichever way the page has learned of it. Null: another page of the Runtime
   * comes, which is read from its top.
   */
  hears: RegExp | null
  /** What came of it can look the same as before, to the letter. Every other press leaves something else in the window. */
  looksAsBefore?: true
  open(bench: Bench, context: BrowserContext): Promise<Opened>
}

/** Somebody outside of whom one has to say yes, and more people can be asked. */
const SEVERAL = { enough: 'one' }

/** One sender has begun three runs at a start that lets in one of each within an hour, and an operator decides about the other two. */
async function manyOfOne(bench: Bench, context: BrowserContext, label: string, question: string, now: string): Promise<Opened> {
  const email = `${unique('camera')}@warehouse.test`
  const triggers = '- { id: from-shop, kind: api, title: From the shop, from: "${input.email}", limit: { per_sender: 1 } }'
  await bench.tell('starts', { area: AREA, triggers, more: '    email: { type: string, maxLength: 200 }\n', senders: [email, email, email] })
  const { page, get } = await at(bench, context, AREA, 'starts/systems', ['operator'])
  const held = async (): Promise<Array<{ runId: string }>> => (await get('starts')).starts.flatMap((one: { held: Array<{ runId: string }> }) => one.held)
  const mine = (await held()).at(-1)!.runId
  const line = main(page).getByRole('listitem').filter({ has: page.locator(`a[href$="/runs/${mine}"]`) }).last()
  const form = await inDialog(page, line.getByRole('button', { name: label }), question, now)
  return { page, ...form, shows: isGone(() => line), count: async () => ((await held()).some(({ runId }) => runId === mine) ? 0 : 1) }
}

/**
 * A list of starts with three lines, of which the first one has begun. Its run waits at a stop, so the list neither ends nor asks for anybody by itself. `isHeld`: somebody holds it already.
 */
async function startList(bench: Bench, context: BrowserContext, { isHeld = false } = {}) {
  const [list, order] = [crypto.randomUUID(), unique('L')]
  await bench.tell('starts', { area: LIST_AREA, triggers: '- { id: desk, kind: manual, title: Taken back at the desk }', heldSince: new Date().toISOString() })
  const { page, get } = await at(bench, context, LIST_AREA, `starts/lists/${list}`, ['operator'], {
    first: async (send) => {
      await send('POST', 'start-lists', { start: 'orders.returns.desk', columns: ['order'], lines: [2, 3, 4].map((line) => ({ line, cells: [`${order}-${line}`] })), id: list, name: `Orders of ${order}`, first: 1 })
      if (isHeld) await send('POST', `start-lists/${list}/hold`)
    },
  })
  return { page, main: main(page), count: (state: 'going' | 'held' | 'over') => async () => ((await get(`start-lists/${list}`)).list.state === state ? 1 : 0) }
}

/** The page of somebody outside the company, in the browser of a phone that has never been in the Console. `isOpen`: the code is typed. */
async function stranger(bench: Bench, context: BrowserContext, { isOpen = false, area = AREA, ...more }: { isOpen?: boolean; area?: string; about?: string; rule?: object } = {}) {
  const email = `${unique('jonas')}@weber.test`
  const asked = await bench.tell('outsider', { area, person: { email }, ...more })
  const page = await context.newPage()
  await page.goto(asked.page)
  const button = (name: string) => (): Locator => main(page).getByRole('button', { name, exact: true })
  const press = async (name: string): Promise<void> => {
    await expect(button(name)()).toBeVisible()
    await settled(page)
    await button(name)().click()
  }
  const codes = async (): Promise<string[]> => (await bench.tell('mails', { to: email, words: 'Your code is' })).texts
  const typeCode = async (): Promise<void> => {
    await press('Send me the code')
    const field = page.getByLabel('The code from the email')
    await expect(field).toBeFocused()
    await field.fill(/\d{3} \d{3}/.exec((await codes()).at(-1)!)![0])
  }
  if (isOpen) {
    await typeCode()
    await press('Open the page')
    await expect(page.getByRole('heading', { name: 'Jonas Weber, you are asked for an answer' })).toBeVisible()
  }
  await settled(page)
  const seen = (): Promise<any> => bench.tell('outsideIs', { area, invitation: asked.invitation })
  return { page, button, codes, typeCode, seen }
}

/** Whether this is the request of a route. */
export function isOf(route: RouteId, method: string, url: string): boolean {
  const { method: its, path } = API_ROUTES[route]
  return method === its && new RegExp(`${path.replace(/\{\w+\}/g, '[^/]+')}$`).test(new URL(url).pathname)
}

const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
/** A text that stands on the page, once or more. What the voice reads out nobody sees. */
const says = (page: Page, text: string | RegExp) => () => expect(page.getByText(text).and(page.locator(':not([role=status] *)')).first()).toBeVisible()
/** Its button is there no more, and the page goes on without another word. */
const isGone = (button: () => Locator) => async () => {
  await expect(button()).toHaveCount(0)
}
/** A day as a field wants it. */
const inDays = (days: number): string => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
const absenceHere = async (bench: Bench, page: Page): Promise<object | null> => (await (await page.request.get(`${bench.address}/api/v1/me`)).json()).areas.find(({ id }: { id: string }) => id === AREA).absence
const unique = (start: string): string => `${start}-${crypto.randomUUID().slice(0, 8)}`
const THINGS = 'lamps chairs kettles tables shelves cups plates bottles carpets curtains mirrors candles clocks baskets blankets pillows drawers benches buckets ladders'.split(' ')
/** Everyday words: the name of a set goes to Studio, and letters that are no word, or a run of digits, can be the name or the number of a person. */
const uniqueQuestions = (): string => `Questions about ${[...crypto.getRandomValues(new Uint8Array(4))].map((n) => THINGS[n % THINGS.length]).join(', ')}`
const euro = (value: string) => ({ value, currency: 'EUR' })
const LIMIT = (max: string) => `{ sum_of: "\${input.amount}", currency: EUR, max: "${max}", per: day, for: agent }`
const AREA = 'echo'
const LIST_AREA = 'cloche'

/** Sends a request of the person, as another window of theirs would. */
type Send = (method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', of: string, data?: object) => Promise<void>
type Get = (path: string) => Promise<any>
/** `first`: what they have done before this page opens. */
async function at(bench: Bench, context: BrowserContext, area: string, path: string, roles: string[], { name = unique('Pia'), others = [], first }: { name?: string; /** Areas in which they have these roles too. */ others?: string[]; first?: (send: Send, get: Get) => Promise<unknown> } = {}): Promise<{ page: Page; id: string; name: string; get: Get }> {
  const { id } = await bench.signInAs(context, name, Object.fromEntries([area, ...others].map((one) => [one, roles])))
  const get: Get = async (of) => {
    const answer = await context.request.get(`${bench.address}/api/v1/areas/${area}/${of}`)
    if (!answer.ok()) throw new Error(`${of}: ${answer.status()} ${await answer.text()}`)
    return answer.json()
  }
  await first?.(async (method, of, data) => {
    const answer = await context.request.fetch(`${bench.address}/api/v1/areas/${area}/${of}`, { method, headers: { origin: new URL(bench.address).origin }, data })
    if (!answer.ok()) throw new Error(`${of}: ${answer.status()} ${await answer.text()}`)
  }, get)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  return { page, id, name, get }
}

/** The form in which a person tries one action of the made-up GitHub, with its own words in this field. `tries`: those of this person. */
async function toTry(bench: Bench, context: BrowserContext, action: string, field?: RegExp) {
  const { page, id, get } = await at(bench, context, 'toolroom', `connections/ready/github?connection=code&action=${action}`, ['operator'])
  const form = main(page).getByRole('region', { name: /^Try it: / })
  const words = unique('Tried')
  const written = (): Locator => form.getByLabel(field!)
  if (field) await written().fill(words)
  // the list of the actions is long, and the form can come after its first button
  await expect(form.getByRole('button', { name: 'Try it', exact: true })).toBeVisible()
  await settled(page)
  const tries = async (): Promise<Array<{ state: string }>> => (await get('runs?limit=100')).runs.filter((run: any) => run.startedBy.id === id && run.workflow === `action:${action}`)
  return { page, form, words, tries, ...(field && { written }) }
}

/**
 * The page "Check everything" of a connection of `assay`, on which nothing is at work any more. `begin`: a new check runs. Whoever stops one has seen the page of it before.
 * `before`: which one was the last.
 */
async function toCheck(bench: Bench, context: BrowserContext, system: string, connection: string, begin?: { what: 'reads' | 'changes'; account: string | null; lasts?: boolean }, meanwhile?: () => Promise<unknown>) {
  const path = `connections/${connection}/check`
  const { page, get } = await at(bench, context, 'assay', `connections/ready/${system}/check?connection=${connection}`, ['administrator'], {
    async first(send) {
      await endCheck(bench, context, connection)
      await bench.tell('wholeChecks', { slowMs: 60 })
      if (begin) await send('POST', path, { id: crypto.randomUUID(), given: {}, lasts: false, ...begin })
      await meanwhile?.()
    },
  })
  await settled(page)
  const last = async (): Promise<LastCheck> => (await get(path)).last
  return { page, last, before: (await last())?.id ?? null }
}

/** "Check everything" of a database, an index, a model or a service that looks at texts (RDY-4). `begin`: one is at work already. */
async function toProof(bench: Bench, context: BrowserContext, [kind, name]: Proved, begin?: { makes: boolean }, meanwhile?: () => Promise<unknown>) {
  const path = `checks-of-everything/${kind}/${name}`
  const { page, get } = await at(bench, context, PROVED, path, ['administrator'], {
    async first(send) {
      await endProof(bench, context, [kind, name])
      if (!begin) return
      const { can } = await (await context.request.get(`${bench.address}/api/v1/areas/${PROVED}/${path}`)).json()
      await bench.tell('clouds', { status: null, slowMs: 1_000 })
      await send('POST', path, { id: crypto.randomUUID(), given: { makes: begin.makes, costs: false, schema: null }, place: begin.makes ? can.place : null })
      await meanwhile?.()
    },
  })
  await settled(page)
  const last = async (): Promise<LastProof> => (await get(path)).last
  return { page, last, before: (await last())?.id ?? null }
}

/** The panel "Ask about runs", for somebody with a conversation of their own. `isAsked`: with one question. */
async function askingAboutRuns(bench: Bench, context: BrowserContext, { waitMs = 0, isAsked = false }: { waitMs?: number; isAsked?: boolean } = {}) {
  const area = 'sibyl'
  const { releaseId } = await bench.tell('bookings', { area, looks: true, pays: true })
  await bench.tell('runsToFind', { area, count: 40, release: releaseId })
  await bench.tell('askedRuns', { area, waitMs })
  const { page, get } = await at(bench, context, area, 'runs', ['administrator'], { first: async (send) => (isAsked ? send('POST', 'run-questions', { id: crypto.randomUUID(), text: 'How many runs were there?' }) : undefined) })
  const box = main(page).getByRole('region', { name: 'Ask about runs' })
  await expect(box.getByRole('textbox')).toBeVisible()
  await settled(page)
  return { page, box, questions: async (): Promise<Array<{ text: string; state: string }>> => (await get('run-questions')).questions, money: async (): Promise<string> => (await get('run-questions')).money }
}

/** An approval or a question whose texts a model can put into the language of whoever decides. The record says each time that somebody reads one for the first time. */
async function toTranslate(bench: Bench, context: BrowserContext, deed: 'ask' | 'question') {
  const area = 'dragoman'
  const { id, run } = await bench.tell(deed, { area, title: deed === 'ask' ? 'Send the answer to the customer' : 'Has the box come back?' })
  const { page, get } = await at(bench, context, area, `inbox/${id}`, ['approver', 'operator'])
  await main(page).getByLabel('Read it in').selectOption('de')
  await settled(page)
  const button = (): Locator => main(page).getByRole('button', { name: 'Translate', exact: true })
  const count = async (): Promise<number> => (await get(`runs/${run}/events?limit=200`)).events.filter(({ event }: { event: { type: string } }) => event.type === 'text.translated').length
  return { page, button, shows: () => expect(main(page).locator('[data-translated]').first()).toBeVisible(), count }
}

/** The rules of the organisation, for an administrator of every area. */
async function atRules(bench: Bench, context: BrowserContext) {
  await bench.tell('endRules')
  const { areas } = await bench.tell('rules', { number: 1, rules: {} })
  await bench.signInAs(context, unique('Pia'), Object.fromEntries(areas.map((area: string) => [area, ['administrator']])))
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/overview`)
  const rules = async (): Promise<any> => (await page.request.get(`${bench.address}/api/v1/areas/${AREA}/organization-rules`)).json()
  return { page, rules, version: (await rules()).version?.number ?? null }
}

/** The page "People outside" with a design of its own (STP-3), for somebody who administers every area. */
async function atDesigns(bench: Bench, context: BrowserContext, first?: (send: Send) => Promise<unknown>) {
  await bench.tell('noDesign', {})
  const name = unique('design')
  const { areas } = await bench.tell('design', { name, title: name })
  const { page, get } = await at(bench, context, AREA, 'outside', ['administrator'], { others: areas, ...(first && { first }) })
  await settled(page)
  return { page, name, designs: () => get('mail-designs') }
}

/** An area of its own: whoever looks at the agents of another one would meet these stops there. */
const WITH_STOPS = 'reamer'
/** The page of a stop at which one case waits that began with an older version than new ones take. */
async function heldCases(bench: Bench, context: BrowserContext) {
  const { page, pkg, stop, runs: [run], get } = await atStop(bench, context, WITH_STOPS, { waiting: 1, name: unique('Pia'), unique: unique('').toLowerCase(), ofRelease: true })
  await page.goto(`${bench.address}/areas/${WITH_STOPS}/runs/stopped/${stop}`)
  await expect(main(page).locator(`[data-run="${run}"]`)).toBeVisible()
  const isHeld = async (): Promise<boolean> => (await get(`stops/${stop}/cases?run=${run}`)).cases.some(({ said }: { said: unknown }) => said === null)
  return { page, pkg, stop, get, isHeld, row: () => main(page).locator(`[data-run="${run}"]`) }
}

/** The page "Studio", for somebody who administers every area. What another administrator does is a request of their own. */
async function atStudio(bench: Bench, context: BrowserContext, { isConnected = false } = {}) {
  await bench.tell('leaveStudio')
  const name = unique('key')
  const { ids: [id], publicKeys: [publicKey], areas } = await bench.tell('studio', { keys: [name] })
  const roles = Object.fromEntries(areas.map((area: string) => [area, ['administrator']]))
  const other = (await context.browser()!.newContext())
  await bench.signInAs(other, unique('Adam'), roles)
  await bench.signInAs(context, unique('Pia'), roles)
  const from = `${bench.address}/api/v1/areas/${AREA}/studio`
  const sendAs = (who: BrowserContext) => async (path: string, data: object): Promise<any> => {
    const answer = await who.request.post(`${from}${path}`, { headers: { origin: new URL(bench.address).origin }, data })
    if (!answer.ok()) throw new Error(`${path}: ${await answer.text()}`)
    return answer.json()
  }
  const [mine, theirs] = [sendAs(context), sendAs(other)]
  const reason = 'For a test'
  const code = async (): Promise<string> => {
    const word = [...crypto.getRandomValues(new Uint8Array(16))].map((n) => '0123456789ABCDEFGHJKMNPQRSTVWXYZ'[n % 32]).join('').replace(/(.{4})(?=.)/g, '$1-')
    await bench.tell('studio', { code: word })
    return word
  }
  if (isConnected) await mine('/connection', { code: await code() })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/studio`)
  await settled(page)
  const now = async (): Promise<any> => (await other.request.get(from)).json()
  const card = main(page).getByRole('listitem', { name, exact: true })
  /** Opens the dialog of a button of the page and writes a reason. */
  const inDialog = async (button: Locator, does: string) => {
    await button.click()
    const form = dialog(page)
    await form.getByLabel('Reason, for the record').fill(reason)
    return { page, written: () => form.getByLabel('Reason, for the record'), words: reason, button: () => form.getByRole('button', { name: does, exact: true }) }
  }
  return { page, name, id, publicKey, card, code, now, mine, theirs, reason, inDialog }
}

/** The page "Help from Nexgile", with one door that waits for an administrator, or that one has opened. */
async function atHelp(bench: Bench, context: BrowserContext, { isOpen = false } = {}) {
  const [name, id] = [unique('Kim'), crypto.randomUUID()]
  await bench.tell('help', { area: AREA, doors: [{ id, person: name, reason: 'Runs wait since noon', withTexts: false, areas: [], hours: 4, askedBy: 'Olivia Owner', askedAt: new Date().toISOString(), ended: null }] })
  await bench.signInAs(context, unique('Pia'), { [AREA]: ['administrator'] })
  const from = `${bench.address}/api/v1/areas/${AREA}/help-doors`
  if (isOpen) await context.request.post(`${from}/${id}/open`, { headers: { origin: new URL(bench.address).origin } })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${AREA}/help`)
  await settled(page)
  const card = main(page).getByRole('listitem', { name: `${name}, support of Nexgile`, exact: true })
  const now = async (): Promise<any> => (await (await context.request.get(from)).json()).doors.find((one: { id: string }) => one.id === id)
  return { page, name, card, now }
}

/** An area with files. */
const PHOTO_AREA = 'darkroom'
/** Where a made-up reader finds everything on a page (BLD-4). */
const READER_AREA = 'lens'
/** An area of the page that says who reads the pages. */
const ABOUT_READER = 'duplicator'
/** An area with the made-up Todoist. */
const APP_AREA = 'grindery'
/** Somebody has agreed on the page of the made-up Todoist, for the area or for themselves. */
async function agreed(bench: Bench, context: BrowserContext, connection: string): Promise<void> {
  const begun = await context.request.post(`${bench.address}/api/v1/areas/${APP_AREA}/${connection}/connect`, { headers: { origin: new URL(bench.address).origin }, maxRedirects: 0 })
  const done = await context.request.get(`${begun.headers().location}&as=eddie`)
  if (!done.ok()) throw new Error(`${connection}: ${done.status()} ${await done.text()}`)
}

/** A page of a knowledge base of its own, for an administrator who owns it (#1996). */
async function ofBase(bench: Bench, context: BrowserContext, path: string, { files = [], ...base }: GivenBase & { files?: string[] } = {}, first?: (send: Send, id: string) => Promise<unknown>) {
  const id = await madeBase(bench, base)
  const opened = await at(bench, context, base.area ?? BASE_AREA, `knowledge-bases/${id}${path}`, ['administrator', 'support'], {
    async first(send) {
      for (const file of files) await handIn(bench, context, id, file, '%PDF-1.7 nothing')
      await first?.(send, id)
    },
  })
  const { page, get } = opened
  // the way back to all of them, or from a document to its base
  await expect(main(page).getByRole('link', { name: path.startsWith('/document') ? 'Refund rules' : 'Knowledge bases' })).toBeVisible()
  await settled(page)
  const button = (name: string) => (): Locator => main(page).getByRole('button', { name, exact: true })
  /** In the dialog that `opener` opens. */
  const confirm = async (opener: string, name: string): Promise<{ button(): Locator }> => {
    await button(opener)().click()
    return { button: () => dialog(page).getByRole('button', { name, exact: true }) }
  }
  const its = (more = ''): Promise<any> => get(`knowledge-bases/${id}${more}`)
  return { page, id, button, confirm, its }
}

/** The page that connects an index of the company, with everything typed for one (KBS-7). `isTested`: and tested. */
async function ofIndex(bench: Bench, context: BrowserContext, { isTested = false } = {}) {
  const id = await madeBase(bench, { area: INDEX_AREA, title: 'Help desk' })
  const given = (await bench.tell('index')) as GivenIndex
  const { page, get } = await at(bench, context, INDEX_AREA, `knowledge-bases/${id}/index?store=qdrant`, ['administrator'])
  const button = (name: string) => (): Locator => main(page).getByRole('button', { name, exact: true })
  await expect(button('Test it')()).toBeVisible()
  await typeIndex(page, given)
  await settled(page)
  if (isTested) {
    await button('Test it')().click()
    await testedWell(page)
  }
  return { page, id, given, button, now: async (): Promise<any> => (await get(`knowledge-bases/${id}/index`)).now }
}

const NOTE_ON_PAGE = { kind: 'handwriting', text: 'two pumps', certainty: 60, place: { x: 620, y: 500, w: 400, h: 60 } }
/** The page of a photo that a run began with. The made-up reader finds a note by hand on each. */
async function ofPage(bench: Bench, context: BrowserContext, more: object = {}) {
  await bench.tell('pageReader', { area: READER_AREA, says: { pieces: [NOTE_ON_PAGE] } })
  const { run, files } = await bench.tell('files', { area: READER_AREA, files: [{ name: 'note.png', pages: [['Pumps | 12']], ...more }] })
  const { page, get } = await at(bench, context, READER_AREA, `file/${files[0]}/1`, ['operator'])
  await expect(main(page).getByRole('region', { name: 'What was found' })).toBeVisible()
  await settled(page)
  return { page, events: async (type: string): Promise<any[]> => (await get(`runs/${run}/events?limit=200`)).events.filter(({ event }: any) => event.type === type) }
}

/** A file that opens only with a password (docs/agents/locked-files.md), in an area in which none is written down. */
const LOCKED_AREA = 'deedbox'
const OPENS_LETTER = 'maple-42'
const lockedLetter = (): Buffer => readFileSync(resolve(import.meta.dirname, '../../../../packages/file-readers/src/__tests__/fixtures/locked/letter.docx'))

const AZURE = 'pageServices.azure-document-intelligence'
/** The page that says who reads the pages of an area (BLD-4). `isConnected`: a service can read them too. Its measurement goes on until somebody ends it. */
async function whoReads(bench: Bench, context: BrowserContext, { isConnected = false, isMeasuring = false } = {}) {
  await bench.tell('pageReader', { area: ABOUT_READER, says: null })
  const { address, key } = await bench.tell('pageService', { says: { lines: [] } })
  // given by this person: a value of somebody else goes to no new place before a second administrator agrees
  const secret = unique('scan').toLowerCase()
  const first = async (send: Send, get: Get): Promise<void> => {
    const { tests } = await get('page-reading')
    for (const { id, state } of tests) if (state === 'running') await send('POST', `page-reading/tests/${id}/stop`, {})
    if (isMeasuring) await send('POST', 'page-reading/tests', { pages: 10 })
    await send('POST', 'secrets', { name: secret, value: key, reason: 'For a test' })
    const now = (await get('settings')).settings.find(({ name }: { name: string }) => name === AZURE)
    const value = { address, signIn: 'key', key: { named: secret }, extras: [], priceOf1000: String(10 + Math.floor(Math.random() * 1e6) / 100), pagesLeaveTheNetwork: true }
    if (isConnected) await send('PUT', `settings/${AZURE}`, { value, replaces: now?.change?.number ?? null, reason: 'For a test' })
    else if (now?.value) await send('POST', `settings/${AZURE}/back`, { to: 0, replaces: now.change.number, reason: 'For a test' })
  }
  const { page, get } = await at(bench, context, ABOUT_READER, 'page-reading', ['administrator'], { first })
  await settled(page)
  const region = (name: string): Locator => main(page).getByRole('region', { name })
  const service = region('Who could read them').getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Azure Document Intelligence', exact: true }) })
  const now = async (name: string): Promise<any> => (await get('settings')).settings.find((one: { name: string }) => one.name === name)
  return { page, address, secret, region, service, now, get }
}

/** One with a question whose answer is known (#1998). */
const withQuestion = (bench: Bench, context: BrowserContext, path = '/test/questions', first?: (send: Send, id: string) => Promise<unknown>, area = BASE_AREA) =>
  ofBase(bench, context, path, { area, changes: [[rule('late')]] }, async (send, id) => {
    await send('POST', `knowledge-bases/${id}/questions`, { question: 'How much of a late order?', right: [{ document: 'late' }] })
    await first?.(send, id)
  })
/** The page "Test a search" for two bases that are searched as one (KNW-8), with so many known questions. `isLong`: a slow model writes for each of them first. */
async function ofGroup(bench: Bench, context: BrowserContext, { questions = 1, area = BASE_AREA, isLong = false, age, path = async () => '', first }: { questions?: number; area?: string; /** Of the first of the two. */ age?: object; isLong?: boolean; path?: (get: Get, label: string) => Promise<string>; first?: (send: Send, label: string) => Promise<unknown> } = {}) {
  const label = unique('group')
  const one = await madeBase(bench, { area, labels: [label], changes: [[rule('late')]] })
  await madeBase(bench, { area, labels: [label], title: 'Shops', changes: [[rule('shops', 5)]] })
  let place = ''
  const { page, get } = await at(bench, context, area, 'knowledge-bases', ['administrator', 'support'], {
    async first(send, look) {
      if (age) {
        const { seen } = await look(`knowledge-bases/${one}/settings`)
        await send('PATCH', `knowledge-bases/${one}/settings`, { age, seen })
      }
      if (isLong) {
        const { seen } = await look(`knowledge-bases/${one}/settings`)
        await send('PATCH', `knowledge-bases/${one}/settings`, { draft: true, seen })
      }
      for (let i = 0; i < questions; i++) await send('POST', `knowledge-bases/${one}/questions`, { question: `How much of a late order of the kind ${i}?`, right: [{ document: 'late' }] })
      await first?.(send, label)
      place = await path(look, label)
    },
  })
  await page.goto(`${bench.address}/areas/${area}/knowledge-bases/_test${place}?label=${label}`)
  await settled(page)
  const button = (name: string) => (): Locator => main(page).getByRole('button', { name, exact: true })
  return { page, one, label, button, get, measured: (): Promise<any> => get(`knowledge-groups/measured?label=${label}`) }
}
/** A measurement of two bases as one that goes on until somebody stops it. */
async function measuringGroup(bench: Bench, context: BrowserContext, path?: (get: Get, label: string) => Promise<string>) {
  await bench.tell('holdMeaning', { isHeld: false, writesMs: 3_000 })
  const opened = await ofGroup(bench, context, { area: 'papyrus', questions: 12, isLong: true, ...(path && { path }), first: (send, label) => send('POST', 'knowledge-groups/measurements', { in: { label } }) })
  return { page: opened.page, button: opened.button('Stop'), shows: isGone(opened.button('Stop')), count: async () => ((await opened.measured()).newest.state === 'open' ? 0 : 1) }
}
/** The tab "Sources" of a base with a website that is read already (#1999), for an administrator who owns the base. */
async function withSite(bench: Bench, context: BrowserContext, { path, first }: { path?: (id: string) => string; first?: (site: SiteOfBase) => Promise<unknown> } = {}) {
  await bench.signInAs(context, unique('Pia'), { [SITE_AREA]: ['administrator', 'support'] })
  const site = await readSite(bench, context)
  await first?.(site)
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${SITE_AREA}/knowledge-bases/${site.base}/sources${path?.(site.id) ?? ''}`)
  await expect(main(page).getByRole('button', { name: /^Read now/ })).toBeVisible()
  await settled(page)
  const button = (name: string) => (): Locator => main(page).getByRole('button', { name, exact: true })
  const its = async (): Promise<any> => (await site.get('/sources')).sources[0]
  const readings = async (): Promise<number> => (({ open, last }) => (open ?? last).number)(await its())
  return { page, site, button, its, readings }
}
/** Long enough that a model finds a question in it. */
const toAsk = (key: string): GivenText => ({ key, title: `Rule for ${key}`, text: `# ${key}\n\nWhoever waits longer than ten days for an order of the kind ${key} gets a fifth of the price back, and the whole price after thirty days.` })
/** And one with a question that a model has written, before a person has looked at it. */
async function withDraft(bench: Bench, context: BrowserContext, count = 1) {
  await bench.tell('holdMeaning', { isHeld: false, writesMs: 0 })
  const opened = await ofBase(bench, context, '/test/questions?state=draft', { area: 'papyrus', changes: [Array.from({ length: count }, (_, i) => toAsk(`late-${i}`))] }, (send, id) => send('POST', `knowledge-bases/${id}/questions/drafting`, { count }))
  await expect(main(opened.page).locator('[data-question]')).toHaveCount(count)
  await read(main(opened.page).locator('[data-question]').first())
  return opened
}

/** The facts of a plant (KBS-9), with the kinds of things already. `isWaiting`: nobody has approved one yet. */
async function ofFacts(bench: Bench, context: BrowserContext, path: string, { facts = [], isWaiting = false, writesMs = 0, more = 0 }: { facts?: typeof PLANT_FACTS; isWaiting?: boolean; writesMs?: number; /** Documents without a fact. */ more?: number } = {}, first?: (send: Send, id: string) => Promise<unknown>) {
  await bench.tell('holdMeaning', { isHeld: false, writesMs })
  const opened = await ofBase(bench, context, `/facts${path}`, { area: FACT_AREA, title: 'The plant', changes: [[...PLANT, ...Array.from({ length: more }, (_, i) => toAsk(`more-${i}`))]] }, async (send, id) => {
    await bench.tell('facts', { area: FACT_AREA, base: id, ...KINDS, facts, isWaiting })
    await first?.(send, id)
  })
  return { ...opened, facts: (more = ''): Promise<any> => opened.its(`/facts${more}`) }
}
/** A base whose documents name customers of the map (USE-11): one the same name as another one has. `isTaken`: the customers are in it, and it is compared. */
async function ofMap(bench: Bench, context: BrowserContext, { isTaken = true, before }: { isTaken?: boolean; /** What somebody has decided about the name already. */ before?: (name: any) => object } = {}) {
  const area = 'papers-one'
  const base = unique('contracts').toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')
  await bench.tell('papers', { area, base, put: [{ key: 'call.md', title: 'Note of a call', text: '# Call\n\nAlderhain Technik asked when we deliver.' }] })
  const from = `knowledge-bases/${base}/records`
  const { page, get } = await at(bench, context, area, `knowledge-bases/${base}/map`, ['administrator', 'finance-lead', 'operator', 'staff'], {
    async first(send, get) {
      if (!isTaken) return
      await send('POST', from, { package: 'customer-papers', thing: 'customer' })
      await expect.poll(async () => (await get(from)).kinds.every((one: any) => !one.isComparing && one.lookedAt !== null), { timeout: 30_000 }).toBe(true)
      const [name] = (await get(`${from}/names`)).names
      if (before) await send('POST', `${from}/names/${name.id}`, before(name))
    },
  })
  await expect(main(page).getByRole('heading', { name: 'Things of the company map' })).toBeVisible()
  await settled(page)
  const button = (name: string | RegExp) => (): Locator => main(page).getByRole('button', { name, ...(typeof name === 'string' && { exact: true }) })
  return { page, button, kinds: async (): Promise<any[]> => (await get(from)).kinds, names: async (state: 'open' | 'decided'): Promise<any[]> => (await get(`${from}/names?state=${state}`)).names }
}
/** The same with a Neo4j of the company (KNW-4), in which the facts lie too. `isTyped`: somebody has typed only how to get there. `isChanged`: somebody has deleted the pump P-18 there. */
async function ofGraph(bench: Bench, context: BrowserContext, path: string, { about, isTyped = false, isChanged = false }: { about?: Parameters<typeof connectGraph>[4]; isTyped?: boolean; isChanged?: boolean } = {}) {
  const graph = await newGraph(bench)
  const opened = await ofFacts(bench, context, isTyped ? path : '', { facts: PLANT_FACTS })
  const { page, id, its } = opened
  if (isTyped) await typeGraph(page, graph)
  else await connectGraph(bench, context.request, id, graph, about)
  const changed = async (): Promise<any[]> => (await its('/graph/differences')).differences
  if (isChanged) {
    await typed(bench, graph, "MATCH (n:Nx_Thing { name: 'P-18' }) DETACH DELETE n")
    // whoever asks finds out at once that something is gone
    await context.request.post(`${bench.address}/api/v1/areas/${FACT_AREA}/knowledge-bases/${id}/facts/questions`, { headers: { origin: new URL(bench.address).origin }, data: { question: 'Which orders wait because of pump P-18?' } })
    await expect.poll(async () => (await changed()).length, { timeout: 20_000 }).toBe(1)
  }
  if (!isTyped) await page.goto(`${bench.address}/areas/${FACT_AREA}/knowledge-bases/${id}/facts${path}`)
  await expect(main(page).getByRole(isTyped ? 'button' : 'radio').first()).toBeVisible()
  await settled(page)
  const now = async (): Promise<any> => (await its('/graph')).now
  return { ...opened, graph, now, changed, asked: (): Promise<{ tests: number; looks: number }> => bench.tell('graph', { base: id }) }
}
/** The order 4711, about which there is one fact. */
async function ofThing(bench: Bench, context: BrowserContext) {
  const opened = await ofFacts(bench, context, '', { facts: PLANT_FACTS })
  const { things } = await opened.facts('/things?search=4711')
  await opened.page.goto(`${opened.page.url()}?thing=${things[0].id}`)
  await read(opened.button('Not true')())
  return opened
}
/** A model reads documents for facts, for no more than this amount. `isLong`: longer than a test takes. */
async function factsBeingRead(bench: Bench, context: BrowserContext, mostUsd: number, isLong = false) {
  const opened = await ofFacts(bench, context, '', isLong ? { writesMs: 4_000, more: 40 } : {}, (send, id) => send('POST', `knowledge-bases/${id}/facts/readings`, { mostUsd }))
  const reading = main(opened.page).locator('[data-reading]')
  return { ...opened, reading, state: async (): Promise<string> => (await opened.facts()).readings[0].state }
}

/** A measurement that takes a while: each question waits for a draft of its answer. */
async function measuring(bench: Bench, context: BrowserContext, path: string) {
  await bench.tell('holdMeaning', { isHeld: false, writesMs: 3_000 })
  const opened = await withQuestion(bench, context, path, async (send, id) => {
    const { seen } = await (await context.request.get(`${bench.address}/api/v1/areas/papyrus/knowledge-bases/${id}/settings`)).json()
    await send('PATCH', `knowledge-bases/${id}/settings`, { draft: true, seen })
    for (let i = 0; i < 12; i++) await send('POST', `knowledge-bases/${id}/questions`, { question: `And what of number ${i}?`, right: [{ document: 'late' }] })
    await send('POST', `knowledge-bases/${id}/measurements`, {})
  }, 'papyrus')
  return { ...opened, state: async (): Promise<string> => (await opened.its('/measured')).newest.state }
}

/** An approval that waits for a role of its own, open on the page. */
async function approval(bench: Bench, context: BrowserContext, more: object = {}) {
  const role = unique('lead')
  const { id } = await bench.tell('ask', { role, hours: 20, ...more })
  const opened = await at(bench, context, 'finance', `inbox/${id}`, [role, 'approver'])
  await settled(opened.page)
  const view = (): Promise<any> => opened.get(`approvals/${id}`)
  return { ...opened, role, view, button: (name: string | RegExp) => main(opened.page).getByRole('button', { name }) }
}

/** In this area a decision can be taken back for ten minutes, which is as long as it goes (docs/agents/approvals.md). */
async function withTime(bench: Bench): Promise<string> {
  const change = { name: 'takeBackSeconds', value: 600, reason: 'For a test' }
  await bench.tell('settings', { area: 'ebb', by: 'person-1', changes: [change] }).catch((err: Error) => {
    if (!/holds already/.test(err.message)) throw err
  })
  return 'ebb'
}

/** Somebody has said yes a moment ago, and it does not count yet. `isThere`: they stand on the page of the request, and not on the next one. */
async function saidYes(bench: Bench, context: BrowserContext, { isThere = false }: { isThere?: boolean } = {}) {
  const [area, role] = [await withTime(bench), unique('lead')]
  const { id } = await bench.tell('ask', { area, role, hours: 20 })
  const { page, get } = await at(bench, context, area, `inbox/${id}`, [role, 'approver'])
  await settled(page)
  const view = (): Promise<any> => get(`approvals/${id}`)
  await main(page).getByRole('button', { name: /^Book the refund: EUR/ }).click()
  const bar = page.getByRole('region', { name: 'What you have decided a moment ago' })
  await expect(bar).toBeVisible()
  if (isThere) await page.goto(`${bench.address}/areas/${area}/inbox/${id}`)
  await settled(page)
  const takenBack = async (): Promise<number> => (await view()).decisions.filter(({ takenBackAt }: { takenBackAt: string | null }) => takenBackAt !== null).length
  return { page, bar, view, takenBack }
}

/** A post that everybody would see waits for a yes. `isLater`: it has one, and goes out in some hours. */
async function publicPost(bench: Bench, context: BrowserContext, { isLater = false, ...more }: { isLater?: boolean; agent?: string } = {}) {
  const text = 'Our reading lamp is back.'
  const opened = await approval(bench, context, { hours: 48, title: 'Write a post on X', actionId: 'tell', amount: null, limits: [], asksFirst: ['public'], waitsUntil: null, input: { text }, shows: { as: { name: 'Fabrikam', handle: '@fabrikam' }, parts: [{ to: null, title: null, text }] }, ...more })
  const { page } = opened
  const where = page.url()
  const when = main(page).getByRole('combobox', { name: 'When' })
  if (isLater) {
    await when.selectOption('tomorrow')
    await opened.button('Write a post on X').click()
    await expect(main(page)).toContainText('Goes out later')
    await page.goto(where)
    await expect(opened.button('Do not send it')).toBeVisible()
    await settled(page)
  }
  return { ...opened, when, decisions: async (): Promise<any[]> => (await opened.view()).decisions }
}

/** A card in a conversation that waits for a yes of the person who talks. */
async function talkCard(bench: Bench, context: BrowserContext) {
  const number = invoice()
  const talk = await talking(bench, context, `Please pay 20.00 back for ${number}`, { area: 'talk-two', invoices: { [number]: '20.00' } })
  const button = (name: string): Locator => talk.card('Book a refund: EUR 20.00').getByRole('button', { name, exact: true })
  await read(button('Yes, do it'))
  return { ...talk, button, decisions: async (): Promise<number> => (await answerOf(talk, 1)).parts.find(({ kind }: { kind: string }) => kind === 'approval').decisions.length }
}

/** An answer in a conversation, below which a person says what they think of it. `isBad`: they have said already that it is not good. */
async function answerToMark(bench: Bench, context: BrowserContext, isBad = false) {
  const talk = await talking(bench, context, 'Hello', { area: 'desk-one' })
  const answer = talk.page.getByRole('list', { name: 'Messages' }).getByRole('listitem').filter({ hasText: 'We are open until six.' })
  const thumb = (): Locator => answer.getByRole('button', { name: 'This answer is not good' })
  await read(thumb())
  if (isBad) {
    await thumb().click()
    await expect(thumb()).toHaveAttribute('aria-pressed', 'true')
  }
  const marks = async (): Promise<any[]> => (await talk.get(`runs/${(await answerOf(talk, 1)).run}/quality`)).marks
  return { ...talk, answer, thumb, marks }
}

/** The tab "Sources" of a base for places in SharePoint, for an administrator there. `isThere`: with a source that is read already. */
async function withLibrary(bench: Bench, context: BrowserContext, isThere: boolean) {
  await bench.signInAs(context, 'Adam Admin', { [DOCUMENT_AREA]: ['administrator', 'support'] }, { email: 'adam.admin@acme.test' })
  const [base, library] = [await documentBase(bench, context), await madeLibrary(bench, { 'Guides/Laptops.md': '# Laptops\n\nA lost laptop is locked within 15 minutes.\n' })]
  const source = isThere ? await base.add('company-sharepoint', ['IT Service', library.name, 'Guides']) : null
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${DOCUMENT_AREA}/knowledge-bases/${base.id}/sources/${source?.id ?? 'new'}`)
  const button = (name: string) => (): Locator => main(page).getByRole('button', { name, exact: true })
  return { page, library, button, sources: async (): Promise<any[]> => (await base.get('/sources')).sources }
}

async function question(bench: Bench, context: BrowserContext, form: object, more: object = {}) {
  const role = unique('lead')
  const { id } = await bench.tell('question', { role, form, ...more })
  const opened = await at(bench, context, 'finance', `inbox/${id}`, [role, 'approver'])
  await settled(opened.page)
  return { ...opened, view: (): Promise<any> => opened.get(`questions/${id}`) }
}

async function unknown(bench: Bench, context: BrowserContext, more: object = {}) {
  const { id } = await bench.tell('unknown', { caseKey: unique('LOST'), ...more })
  const opened = await at(bench, context, 'finance', `inbox/unknown/${id}`, ['operator'])
  await settled(opened.page)
  return { ...opened, view: (): Promise<any> => opened.get(`unknown-results/${id}`) }
}

/** The rules for harmful content on the overview of an area of its own. `isAsked`: another administrator wants to let more through. */
async function rules(bench: Bench, context: BrowserContext, isAsked = false) {
  const area = 'refuge'
  const strict = { places: { input: { threats: 'refuse' } } }
  const { page, get } = await at(bench, context, area, 'overview', ['administrator'], {
    async first() {
      const waiting = await context.request.get(`${bench.address}/api/v1/areas/${area}/settings/proposals`)
      const { proposals } = await waiting.json()
      for (const { id } of proposals) await context.request.post(`${bench.address}/api/v1/areas/${area}/settings/proposals/${id}/refuse`, { headers: { origin: new URL(bench.address).origin }, data: { reason: 'For a test' } })
      await bench.tell('harm', { area, harm: { ...strict, says: { refused: { en: `Please call us at once: ${unique('0800')}.` } } } })
      if (isAsked) await bench.tell('harm', { area, harm: {} })
    },
  })
  // the page has no button before a rule is changed, so it is the card that shows it is there
  await expect(main(page).getByRole('region', { name: 'Harmful content' })).toBeVisible()
  await page.waitForTimeout(800)
  const change = async (): Promise<number> => (await get('settings')).settings.find(({ name }: { name: string }) => name === 'content').change?.number ?? 0
  return { page, change, waits: async (): Promise<boolean> => (await get('settings/proposals')).proposals.length > 0 }
}

/** The checks of the company on the overview of an area of its own, where one server is asked. `isAsked`: another administrator wants none any more. */
async function checks(bench: Bench, context: BrowserContext, isAsked = false) {
  const area = 'turnpike'
  const { page, get } = await at(bench, context, area, 'overview', ['administrator'], {
    async first() {
      const waiting = await context.request.get(`${bench.address}/api/v1/areas/${area}/settings/proposals`)
      const { proposals } = await waiting.json()
      for (const { id } of proposals) await context.request.post(`${bench.address}/api/v1/areas/${area}/settings/proposals/${id}/refuse`, { headers: { origin: new URL(bench.address).origin }, data: { reason: 'For a test' } })
      const value = { prices: { away: 'ask' } }
      const settings = await (await context.request.get(`${bench.address}/api/v1/areas/${area}/settings`)).json()
      const now = settings.settings.find(({ name }: { name: string }) => name === 'checks').value
      if (JSON.stringify(now) !== JSON.stringify(value)) await bench.tell('settings', { area, by: 'person-1', agreedBy: 'person-2', changes: [{ name: 'checks', value, reason: 'For a test' }] })
      if (isAsked) await bench.tell('settings', { area, by: 'person-1', changes: [{ name: 'checks', value: {}, reason: 'For a test' }] })
    },
  })
  const card = main(page).getByRole('region', { name: 'Checks of your own' })
  await expect(card).toBeVisible()
  await page.waitForTimeout(800)
  const change = async (): Promise<number> => (await get('settings')).settings.find(({ name }: { name: string }) => name === 'checks').change?.number ?? 0
  return { page, card, change, waits: async (): Promise<boolean> => (await get('settings/proposals')).proposals.length > 0 }
}

const saw = (what: string): PressedButton['open'] => async (bench, context) => {
  const { page, view } = await unknown(bench, context)
  const answer = page.getByRole('region', { name: 'What did you see?' })
  await answer.getByRole('radio', { name: what }).check()
  await answer.getByLabel('Where did you look?').fill('The list of refunds')
  const written = (): Locator => answer.getByLabel('What did you see there?')
  await written().fill('Seen with my own eyes.')
  return { page, written, words: 'Seen with my own eyes.', button: () => answer.getByRole('button', { name: `Send: ${what}` }), shows: says(page, what === 'I cannot tell' ? 'That you looked stands in the record.' : 'Your answer stands in the record, and the run goes on from it.'), count: async () => (await view()).looks.length + ((await view()).answered ? 1 : 0) }
}

const CLASS_AREA = 'keep'
const OFFICER = ['operator', 'case-officer']
const PROTECTED = 'PROTECTED\n\nThe visit is on Friday.\n\nPROTECTED'
/** The page of a run about this letter, in an area with rules for classes of information. `askedFor`: this person has asked for that lower class already. */
async function classed(bench: Bench, context: BrowserContext, note: string, { askedFor }: { askedFor?: string } = {}) {
  await bench.tell('starts', { area: CLASS_AREA, triggers: '- { id: desk, kind: manual }' })
  let run = ''
  const { page, get } = await at(bench, context, CLASS_AREA, 'runs', OFFICER, { first: async (send, get) => {
    const order = unique('C')
    await send('POST', 'workflows/returns/runs', { input: { order, note } })
    run = (await get(`runs?q=${order}`)).runs[0].id
    if (askedFor) await send('POST', `runs/${run}/class-changes`, { from: 'protected', to: askedFor, reason: 'It is over' })
  } })
  await page.goto(`${bench.address}/areas/${CLASS_AREA}/runs/${run}`)
  await settled(page)
  return { page, run, get }
}

/** Opens the dialog of a button and writes a reason into it. */
/** `button`: what opens it. Null: it is open. */
async function inDialog(page: Page, button: Locator | null, label: string, confirm: string): Promise<Pick<Opened, 'button' | 'written' | 'words'>> {
  await button?.click()
  const written = (): Locator => dialog(page).getByLabel(label)
  await written().fill('For a good reason.')
  return { written, words: 'For a good reason.', button: () => dialog(page).getByRole('button', { name: confirm }) }
}

/** The page of the agent with which people without an account talk (`PublicDesk`), or the list as long as nobody has opened it. */
async function publicAgent(bench: Bench, context: BrowserContext, state: 'none' | 'open' | 'closed') {
  const { id } = await bench.tell('publicAgent', { state })
  const { page, get } = await at(bench, context, 'kiosk', id === null ? 'public-agents' : `public-agents/${id}`, ['administrator'])
  await settled(page)
  /** Each change makes the next version. */
  return { page, count: async (): Promise<number> => (await get('public-agents')).agents[0]?.version ?? 0 }
}

/** The page of a connection with a secret of its own, in an area that also has one with a name (`name`) and the same value. */
async function usingSecrets(bench: Bench, context: BrowserContext) {
  const { ledgerly } = await bench.tell('systems')
  const own = unique('own')
  const opened = await secretOf(bench, context, { value: ledgerly.key, path: `connections/all/${own}` })
  const answer = await context.request.put(`${bench.address}/api/v1/areas/latchkey/connections/${own}`, {
    headers: { origin: new URL(bench.address).origin },
    data: { kind: 'http', settings: { url: ledgerly.url, sign_in: { header: 'X-Api-Key' }, test_path: '/customers' }, secret: { key: ledgerly.key }, test: false, replaces: null, reason: 'For a test.' },
  })
  if (!answer.ok()) throw new Error(`${own}: ${await answer.text()}`)
  await opened.page.reload()
  await expect(main(opened.page).getByRole('button', { name: /^Make a named secret out of it/ })).toBeVisible()
  return { ...opened, shop: own }
}

/**
 * The page of a secret of the area (`secrets.get`). `next`: another value waits beside the one that holds, and with `isTested` nothing stands in its way any more.
 * `isUsed`: a connection signs in with it. `isRenewed`: the one of before goes on. `path`: another page than its own.
 */
async function secretOf(bench: Bench, context: BrowserContext, { value = 'made-up-first', next = null, isTested = false, isUsed = false, isRenewed = false, path }: { value?: string | null; next?: string | null; isTested?: boolean; isUsed?: boolean; isRenewed?: boolean; path?: string } = {}) {
  const [title, reason, shop] = [unique('Shop key'), 'For a test.', unique('shop')]
  const name = title.toLowerCase().replaceAll(' ', '-')
  const { ledgerly } = await bench.tell('systems')
  const opened = await at(bench, context, 'latchkey', path ?? `secrets/${name}`, ['administrator'], {
    first: async (send, get) => {
      await send('POST', 'secrets', { title, place: 'stored', ...(value !== null && { value }), reason })
      if (isUsed) await send('PUT', `connections/${shop}`, { kind: 'http', settings: { url: ledgerly.url, sign_in: { header: 'X-Api-Key' }, test_path: '/customers' }, secret: null, named: { '': name }, test: false, replaces: null, reason })
      const waits = async (text: string): Promise<void> => send('POST', `secrets/${name}/value`, { value: text, replaces: null })
      if (isRenewed) {
        await waits('made-up-second')
        await send('POST', `secrets/${name}/take`, { id: (await get(`secrets/${name}`)).next.id })
      }
      if (next !== null) await waits(next)
      if (isTested) await send('POST', `secrets/${name}/test`, {})
    },
  })
  const one = async (): Promise<any> => opened.get(`secrets/${name}`)
  /** How often this stands in its history. */
  const did = async (type: string): Promise<number> => (await opened.get(`secrets/${name}/history`)).events.filter((event: any) => event.what === type).length
  const card = (of: string): Locator => main(opened.page).getByRole('region', { name: `${of} “${title}”` })
  return { ...opened, title, name, shop, key: ledgerly.key as string, one, did, card, history: card('History of') }
}

/** The page of a secret that is a key for steps, `old`: with one of before (`secrets.key`). */
async function keyOf(bench: Bench, context: BrowserContext, { hasKey = true, old = null }: { hasKey?: boolean; old?: string | null } = {}) {
  const title = unique('Key')
  const name = title.toLowerCase().replaceAll(' ', '-')
  const opened = await at(bench, context, 'locksmith', `secrets/${name}`, ['administrator'], {
    first: async (send) => {
      await send('POST', 'secrets', { title, place: 'stored', purposes: ['lock'], ...(hasKey && { newKey: { kind: 'secret' } }), reason: 'For a test.' })
      if (old !== null) await send('POST', `secrets/${name}/old-keys`, { value: old })
    },
  })
  return { ...opened, card: main(opened.page).getByRole('region', { name: `The key “${title}”` }), count: async (): Promise<any> => opened.get(`secrets/${name}/key`) }
}

/**
 * The page of an area whose memory is in the database alone, or with `isThere` at the made-up memory service of another company. `isChanged`: somebody has
 * taken an entry away there. `isLeft`: the service does not answer while it is to delete everything.
 */
async function memoryPlace(bench: Bench, context: BrowserContext, { path = 'memory/where?service=mem0', isThere = true, isChanged = false, isLeft = false } = {}) {
  const [area, text] = ['icehouse', `Wants mail, ${unique('mark')}.`]
  const { address } = await bench.tell('memoryService', { fault: 'none' })
  const opened = await at(bench, context, area, path, ['administrator', 'operator'], {
    first: async (send, get) => {
      const state = async (): Promise<string | null> => (await get('memory-service')).service?.state ?? null
      const leave = async (): Promise<void> => send('POST', 'settings/memoryServices.mem0/back', { to: 0, replaces: (await get('memory-service')).offers[0].change, reason: 'For a test.' })
      if (!['leaving', null].includes(await state())) await leave()
      await expect.poll(state, { timeout: 60_000 }).toBeNull()
      await bench.tell('remembered', { area, value: unique('C'), texts: [text] })
      if (!isThere) return
      await send('PUT', 'memory-service/mem0', { address, key: { value: 'm0-first' }, textsLeaveTheNetwork: true, replaces: null, reason: 'For a test.' })
      await expect.poll(state, { timeout: 60_000 }).toBe('used')
      if (isChanged) {
        await bench.tell('memoryService', { take: [text] })
        await bench.tell('lookAtMemoryService', { area })
        await expect.poll(async () => (await get('memory-service-differences')).entries.length, { timeout: 60_000 }).toBe(1)
      }
      if (isLeft) {
        await bench.tell('memoryService', { fault: { status: 503 } })
        await leave()
      }
    },
  })
  return { ...opened, address, card: main(opened.page).getByRole('region', { name: 'How it is now' }), now: () => opened.get('memory-service'), changed: async (): Promise<number> => (await opened.get('memory-service-differences')).entries.length }
}

/** What a workflow keeps for one customer, or the list of what it has seen, open on the page. */
async function kept(bench: Bench, context: BrowserContext, what: { name: 'letters-of-customer' | 'seen'; value: unknown; key?: string }) {
  const { id } = await bench.tell('kept', what)
  const opened = await at(bench, context, 'mailroom', `memory/values/${id}`, ['operator'])
  await settled(opened.page)
  /** Null: it is deleted. */
  const now = async (): Promise<any> => {
    const answer = await opened.page.request.get(`${bench.address}/api/v1/areas/mailroom/kept/${id}`)
    return answer.status() === 404 ? null : answer.json()
  }
  return { ...opened, now }
}

/** The page Files with one case of two files, which both are ticked. */
async function drawer(bench: Bench, context: BrowserContext) {
  const key = unique('claim')
  await bench.tell('filesOfArea', { area: 'drawer', cases: [{ key, daysAgo: 3, files: [{ name: 'letter.txt' }, { name: 'answer.txt' }] }] })
  const { page, get } = await at(bench, context, 'drawer', `files?search=${key}`, ['operator'])
  for (const name of ['letter.txt', 'answer.txt']) await main(page).getByRole('checkbox', { name: `Choose: ${name}` }).check()
  await settled(page)
  return { page, key, get, chosen: main(page).getByRole('region', { name: /files? (chosen|deleted)|No file chosen/ }), there: async () => (await get(`files?search=${key}`)).files }
}

/** What an agent remembers about a customer of its own: two entries, open on the page. */
async function memory(bench: Bench, context: BrowserContext, area: 'finance' | 'annals' | 'cabinet-pressed' = 'finance') {
  const { id } = await bench.tell('remembered', { area, value: unique('C'), texts: ['Wants letters on paper.', 'Pays late.'] })
  const opened = await at(bench, context, area, `memory/${id}`, ['operator'])
  const first = (): Locator => main(opened.page).getByRole('listitem').filter({ hasText: /Entry 1\.\d/ })
  await settled(opened.page)
  /** Null: everything in it is deleted. */
  const entries = async (): Promise<any[] | null> => {
    const answer = await opened.page.request.get(`${bench.address}/api/v1/areas/${area}/memory/${id}`)
    return answer.status() === 404 ? null : (await answer.json()).entries
  }
  return { ...opened, first, entries }
}

/** What agents remember about an employee who signs in without a role: two entries, open on the page about themselves. */
async function aboutMe(bench: Bench, context: BrowserContext) {
  const number = unique('S')
  await bench.tell('remembered', { area: 'annals', field: 'employee_id', value: number, texts: ['Wants letters on paper.', 'Travels by train.'] })
  await bench.signInAs(context, 'Mia', {}, { groups: [`staff-${number}`] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/annals/memory/me`)
  const first = (): Locator => main(page).getByRole('listitem').filter({ hasText: /Entry 1\.\d/ })
  await settled(page)
  const entries = async (): Promise<any[]> => {
    const answer = await page.request.get(`${bench.address}/api/v1/areas/annals/my-memory`)
    return answer.status() === 404 ? [] : (await answer.json()).entries
  }
  /** A dialog that asks for no reason. */
  const inDialog = async (opens: Locator, confirm: string): Promise<{ button(): Locator }> => {
    await opens.click()
    await expect(dialog(page)).toBeVisible()
    return { button: () => dialog(page).getByRole('button', { name: confirm }) }
  }
  return { page, first, entries, inDialog }
}

/** The plan of a run whose workers for the prices wait for the test. */
async function planned(bench: Bench, context: BrowserContext) {
  const [area, number] = ['parts-large', unique('R')]
  await bench.tell('partsOffer', { area })
  await bench.tell('partsHeld', { request: number, shares: ['P-'] })
  const { page, get } = await at(bench, context, area, 'overview', ['operator'])
  const started = await context.request.post(`${bench.address}/api/v1/areas/${area}/workflows/offer/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { number, request: `${number}: 2 parts, 1 for a worker` } } })
  const { runId } = await started.json()
  const events = async (type: string): Promise<number> => (await get(`runs/${runId}/events`)).events.filter(({ event }: { event: { type: string } }) => event.type === type).length
  await expect.poll(() => events('job.asked')).toBeGreaterThan(1)
  await page.goto(`${bench.address}/areas/${area}/runs/${runId}/plan`)
  return { page, events }
}

/** The computer of a run whose agent waits for the test. `isTaken`: the person has it. */
async function onComputer(bench: Bench, context: BrowserContext, isTaken: boolean) {
  const area = 'suppliers-many'
  await bench.tell('suppliers', { area, waitsFrom: 1 })
  const { page, get } = await at(bench, context, area, 'overview', ['operator', 'purchasing'])
  const headers = { origin: new URL(bench.address).origin }
  const api = `${bench.address}/api/v1/areas/${area}`
  const { runId } = await (await context.request.post(`${api}/workflows/prices/runs`, { headers, data: { input: { number: unique('P') } } })).json()
  const events = async (type: string): Promise<any[]> => (await get(`runs/${runId}/events?limit=500`)).events.filter(({ event }: { event: { type: string } }) => event.type === type)
  await expect.poll(async () => (await events('computer.acted')).length, { timeout: 30_000 }).toBe(2)
  if (isTaken) expect((await context.request.post(`${api}/runs/${runId}/computers/take`, { headers, data: { step: 'fetch' } })).status()).toBe(204)
  await page.goto(`${bench.address}/areas/${area}/runs/${runId}/computer`)
  await expect(main(page).getByRole('button', { name: isTaken ? 'Give it back to the agent' : 'I do this step myself' })).toBeVisible()
  await settled(page)
  return { page, events, pill: page.locator('[data-computer]').getByText(/, \d+:\d\d$/) }
}

/** The workbench of a run whose agent waits for the test. `isTaken`: the person has it. */
async function onWorkbench(bench: Bench, context: BrowserContext, isTaken: boolean) {
  const area = 'deliveries-buttons'
  await bench.tell('deliveries', { area, waitsFrom: 1 })
  const { page, get } = await at(bench, context, area, 'overview', ['operator', 'data-team'])
  const headers = { origin: new URL(bench.address).origin }
  const api = `${bench.address}/api/v1/areas/${area}`
  const given = await (await context.request.post(`${api}/files?name=delivery.zip`, { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from(zipOf(filesOfDelivery())) })).json()
  const { runId } = await (await context.request.post(`${api}/workflows/check-delivery/runs`, { headers, data: { input: { number: unique('D'), archive: given.id } } })).json()
  const events = async (type: string): Promise<any[]> => (await get(`runs/${runId}/events?limit=500`)).events.filter(({ event }: { event: { type: string } }) => event.type === type)
  await expect.poll(async () => (await events('workbench.did')).length, { timeout: 30_000 }).toBe(1)
  if (isTaken) expect((await context.request.post(`${api}/runs/${runId}/workbenches/take`, { headers, data: { step: 'repair' } })).status()).toBe(204)
  await page.goto(`${bench.address}/areas/${area}/runs/${runId}/workbench`)
  await expect(main(page).getByRole('button', { name: isTaken ? 'Give it back to the agent' : 'Take over' })).toBeVisible()
  await settled(page)
  return { page, events }
}

/** The workbench of a run whose agent asks for a pull request, for somebody of the team that decides. */
async function onRepair(bench: Bench, context: BrowserContext) {
  const area = 'repairs-buttons'
  const { repository, issue } = await bench.tell('repairs', { area })
  // nobody says yes to what they have started themselves
  const starter = await context.browser()!.newContext()
  await bench.signInAs(starter, 'Olga Operator', { [area]: ['operator'] })
  const started = await starter.request.post(`${bench.address}/api/v1/areas/${area}/workflows/repair-issue/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { repository, issue: `${issue}?${unique('R')}` } } })
  const { runId } = await started.json()
  await starter.close()
  const { page, get } = await at(bench, context, area, `runs/${runId}/workbench`, ['operator', 'shop-team'])
  const question = page.locator('[data-asks]')
  const button = () => question.getByRole('button', { name: 'Open a pull request' })
  await expect(button()).toBeVisible({ timeout: 30_000 })
  await settled(page)
  const events = async (type: string): Promise<any[]> => (await get(`runs/${runId}/events?limit=500`)).events.filter(({ event }: { event: { type: string } }) => event.type === type)
  return { page, button, question, count: async () => (await events('approval.decided')).length }
}

/** The page of an address that is called. */
async function hookPage(bench: Bench, context: BrowserContext) {
  const host = `${unique('erp')}.acme.test`
  const { id } = await bench.tell('hook', { area: AREA, address: `https://${host}/agents` })
  const opened = await at(bench, context, AREA, `programs/${id}`, ['administrator'])
  const hook = async (): Promise<any> => (await opened.get('webhooks')).webhooks.find((one: { id: string }) => one.id === id)
  await settled(opened.page)
  return { ...opened, id, host, hook, since: (await hook()).secret.since }
}

/** A release that is installed, and not active. */
async function release(bench: Bench, context: BrowserContext) {
  await bench.tell('bookings', { area: AREA, limit: LIMIT('5000.00') })
  const { releaseId } = await bench.tell('bookingRelease', { area: AREA, limit: LIMIT(`${Math.floor(Math.random() * 90_000) + 6000}.00`) })
  const opened = await at(bench, context, AREA, `releases/${releaseId}`, ['operator'])
  const one = async (): Promise<any> => (await opened.get('releases?limit=100')).releases.find(({ id }: { id: string }) => id === releaseId) ?? null
  return { ...opened, one }
}

/** A person who finds runs by everything (#2047), with a view of their own. `view`: what it is now. */
async function views(bench: Bench, context: BrowserContext) {
  const name = unique('Slow refunds')
  const opened = await at(bench, context, 'plain', 'runs?longerThanMs=5000', ['operator'], { first: (send) => send('POST', 'run-views', { name, isShared: false, filter: { longerThanMs: '5000' } }) })
  const view = async (named = name): Promise<any> => (await opened.get('run-views')).views.find((one: any) => one.name === named)
  const { id } = await view()
  await opened.page.goto(`${bench.address}/areas/plain/runs?longerThanMs=5000&view=${id}`)
  await settled(opened.page)
  return { ...opened, viewName: name, view, chosen: () => main(opened.page).getByRole('combobox', { name: 'View' }).locator('option:checked') }
}

/** Opens a dialog from the menu "Save as" above the table of the runs. */
async function saveAs(page: Page, what: string): Promise<void> {
  await main(page).locator('summary', { hasText: 'Save as' }).click()
  await main(page).getByRole('button', { name: what }).click()
}

/** The place where runs are saved as a file, for somebody who has none yet, or one (`isThere`). */
async function fileOfRuns(bench: Bench, context: BrowserContext, { isThere = false } = {}) {
  const area = 'dossier'
  const { releaseId } = await bench.tell('bookings', { area, looks: true, pays: true })
  await bench.tell('runsToFind', { area, count: 3, release: releaseId })
  const opened = await at(bench, context, area, 'runs', ['operator'], { first: async (send) => isThere && send('POST', 'run-files', { filter: {}, rows: 'run', sort: 'at', order: 'desc', columns: ['name', 'state'], format: 'jsonl' }) })
  await settled(opened.page)
  await saveAs(opened.page, 'File for programs (JSON lines) …')
  const place = main(opened.page).getByRole('region', { name: 'Save the list for programs' })
  await expect(place.getByRole('heading', { name: 'Your files', exact: true })).toBeVisible()
  return { ...opened, place, files: async (): Promise<Array<{ state: string }>> => (await opened.get('run-files')).files }
}

const KEEPS = 'The shop needs it.'
/** An MCP server that an administrator is about to save (#2019). `isThere`: it is saved already, with nothing open, and the page shows what it offers. */
async function mcpServer(bench: Bench, context: BrowserContext, { isThere = false } = {}) {
  const connection = unique('desk').toLowerCase()
  const { handbook } = await bench.tell('mcpServers')
  const nothing = { tools: [], texts: [], prompts: [] }
  const opened = await at(bench, context, 'pottery', isThere ? `connections/${connection}` : 'connections/new-mcp', ['administrator'], {
    first: async (send) => isThere && send('PUT', `mcp-servers/${connection}`, { address: handbook, signIn: { way: 'none' }, passOn: [], allow: nothing, test: false, replaces: null, reason: 'First' }),
  })
  const { page } = opened
  await settled(page)
  if (!isThere) {
    await main(page).getByLabel('Or an address').fill(handbook)
    await main(page).getByRole('button', { name: 'Look at it', exact: true }).click()
  }
  await expect(main(page).getByRole('heading', { name: 'Tools: 1 found' })).toBeVisible()
  const written = (): Locator => main(page).getByLabel('Reason, for the record')
  const one = async (): Promise<any> => (await opened.get('mcp-servers')).connections.find(({ name }: { name: string }) => name === connection)
  return { ...opened, connection, one, written, tool: main(page).getByRole('region', { name: /^Tools/ }).getByRole('switch').first() }
}

const channelRow = (page: Page): Locator => main(page).getByRole('region', { name: 'The channels of this area' }).getByRole('listitem')
async function fillTeams(box: Locator, { appId, tenant, secret }: Record<string, string>): Promise<void> {
  await box.getByLabel('Microsoft App ID').fill(appId!)
  await box.getByLabel('Tenant').fill(tenant!)
  await box.getByLabel('Name of the bot').fill('Finance agents')
  await box.getByLabel('Secret of the bot, never shown again').fill(secret!)
  await box.getByRole('checkbox', { name: /^Help desk/ }).check()
}
/** The box of Telegram, which is set up in an area of its own. `isAgreed`: an administrator has said yes to it. */
async function telegram(bench: Bench, context: BrowserContext, isAgreed: boolean) {
  const { token } = await bench.tell('telegramBot')
  const { page, get } = await at(bench, context, 'towpath', 'channels?open=telegram', ['administrator'], {
    async first(send) {
      const { change } = await (await context.request.get(`${bench.address}/api/v1/areas/towpath/channels/telegram`)).json()
      if (change === null) await send('PUT', 'channels/telegram', { settings: { agents: ['help.desk'] }, secrets: { botToken: token }, replaces: null, reason: 'For a test' })
      await send('PUT', 'channels/telegram/agreement', { agrees: isAgreed, reason: 'For a test' })
    },
  })
  await settled(page)
  return { page, box: main(page).getByRole('region', { name: 'Telegram', exact: true }), count: async () => (((await get('channels/telegram')).agreement.by === null) === isAgreed ? 1 : 0) }
}

/** The box in which Microsoft Teams is set up, in an area of its own. */
async function teams(bench: Bench, context: BrowserContext, isThere = false) {
  const bot = await bench.tell('teamsBot', { area: 'quay' })
  const { appId, tenant, secret } = bot
  const { page, get } = await at(bench, context, 'quay', 'channels?open=teams', ['administrator'], {
    async first(send) {
      const now = async (): Promise<{ from: string | null; change: number | null }> => (await context.request.get(`${bench.address}/api/v1/areas/quay/channels/teams`)).json()
      const { from, change } = await now()
      if (from !== null) await send('POST', 'settings/channels.teams/back', { to: 0, replaces: change, reason: 'For a test' })
      if (isThere) await send('PUT', 'channels/teams', { settings: { appId, tenant, name: 'Finance agents', agents: ['help.desk'] }, secrets: { secret }, replaces: (await now()).change, reason: 'For a test' })
    },
  })
  await settled(page)
  return { page, bot, box: main(page).getByRole('region', { name: isThere ? 'Microsoft Teams' : 'Add Microsoft Teams', exact: true }), one: () => get('channels/teams') }
}

/** The page on which ours are asked (#2060), with a workflow and a program of its own. `isOn`: whether anybody can ask in this area. */
async function askedOf(bench: Bench, context: BrowserContext, isOn: boolean) {
  const [id, caller] = [unique('refund').toLowerCase(), unique('Freight')]
  const title = `Pay back ${id}`
  await bench.tell('offers', { area: 'plaza', workflows: [{ id, title }] })
  await bench.tell('caller', { area: 'plaza', name: caller })
  const opened = await at(bench, context, 'plaza', 'connections?list=agents', ['administrator'], {
    async first(send) {
      const asked = await (await context.request.get(`${bench.address}/api/v1/areas/plaza/asked`)).json()
      if (asked.on !== isOn) await send('POST', 'asked/switch', { on: isOn, seen: asked.version, reason: 'First' })
    },
  })
  return { ...opened, id, title, caller, asked: (): Promise<any> => opened.get('asked') }
}

/** The page with ready code (TLK-3) for a workflow of its own, or for the help desk. */
async function codeOf(bench: Bench, context: BrowserContext, { isAgent = false, way = 'wait', roles = ['operator'], first = false }: { isAgent?: boolean; way?: string; roles?: string[]; /** Somebody has let others ask in this area already. */ first?: boolean }) {
  const area = isAgent ? 'lexicon' : 'syntax'
  const name = unique('Send')
  const flow = isAgent ? null : await own(bench, parcel(), { name })
  if (isAgent) await bench.tell('helpDesk', { area })
  const opened = await at(bench, context, area, `${flow ? flow.path : 'agents/helpdesk/refunds'}/code?way=${way}`, roles, {
    async first(send) {
      if (!first && !isAgent) return
      const asked = async (): Promise<any> => (await context.request.get(`${bench.address}/api/v1/areas/${area}/asked`)).json()
      const { on, version } = await asked()
      if (!on) await send('POST', 'asked/switch', { on: true, seen: version, reason: 'First' })
      const agent = isAgent ? (await asked()).offers.find((one: { kind: string; name: string }) => one.kind === 'agent' && one.name === 'refunds') : null
      if (agent && !agent.on) await send('POST', 'asked/offers', { kind: 'agent', package: 'helpdesk', name: 'refunds', on: true, callers: [], seen: agent.version, reason: 'First' })
    },
  })
  await expect(main(opened.page).getByRole('region', { name: 'The example', exact: true })).toBeVisible()
  return { ...opened, flow, name }
}
/** "Try it here", with words of the person that a run or a conversation is found by. */
async function tryOf(bench: Bench, context: BrowserContext, isAgent: boolean, way: string): Promise<Opened> {
  const { page, get, flow } = await codeOf(bench, context, { isAgent, way, roles: isAgent ? ['employee', 'administrator'] : ['operator'] })
  await main(page).getByRole('button', { name: 'Use your own values' }).click()
  const written = (): Locator => main(page).getByLabel(isAgent ? 'What is said to the agent' : 'receiver', { exact: true })
  const words = unique('When do you open, please')
  await written().fill(words)
  const count = async (): Promise<number> => (isAgent ? (await get('conversations')).conversations.filter(({ title }: { title: string }) => title.includes(words)).length : (await get(`runs?workflow=${flow!.id}`)).runs.length)
  return { page, written, words, button: () => main(page).getByRole('button', { name: 'Try it here' }), shows: () => expect(main(page).getByRole('link', { name: isAgent ? 'Open the conversation' : 'Open the run' })).toBeVisible({ timeout: 20_000 }), count }
}

/** An agent of another platform that takes a key (#2059), with its page open. `isThere`: it is saved already. */
async function otherAgent(bench: Bench, context: BrowserContext, { isThere = false } = {}) {
  const connection = unique('freight').toLowerCase()
  const { id, address, key } = await bench.tell('freight')
  await bench.tell('inFreight', { id, command: 'card', input: { sign_in: 'key' } })
  const settings = { url: `${address}/.well-known/agent-card.json`, sign_in: { header: key.header }, skills: { 'find-shipment': 'reads' } }
  const opened = await at(bench, context, 'shipyard', isThere ? `connections/a2a/${connection}` : 'connections/new-a2a', ['administrator'], {
    first: async (send) => isThere && send('PUT', `other-agents/${connection}`, { settings, secret: { key: key.value }, test: false, replaces: null, reason: 'First' }),
  })
  const { page } = opened
  await settled(page)
  if (!isThere) {
    await main(page).getByLabel('Address of the agent').fill(address)
    await main(page).getByRole('button', { name: 'Look at it', exact: true }).click()
  }
  const skill = (name: string): Locator => main(page).getByRole('switch', { name, exact: true })
  await expect(skill('Find a shipment')).toBeVisible()
  if (!isThere) {
    await skill('Find a shipment').check()
    await main(page).getByLabel('Key, never shown again').fill(key.value)
    await main(page).getByLabel('Name of the connection').fill(connection)
  }
  const one = async (): Promise<any> => {
    const answer = await page.request.get(`${bench.address}/api/v1/areas/shipyard/other-agents/${connection}`)
    return answer.ok() ? answer.json() : null
  }
  return { ...opened, connection, one, skill }
}

/** A service over HTTP with a password (#2021), with its page open. `isThere`: it is saved already. `hasOld`: it has a key, and the one of before goes on beside it. */
async function httpService(bench: Bench, context: BrowserContext, { isThere = false, hasOld = false } = {}) {
  const connection = unique('yard').toLowerCase()
  const { plain, signIns: { soap } } = await bench.tell('yardly')
  const settings = { url: plain, sign_in: hasOld ? 'bearer' : { soap_header: { user: soap.user } } }
  const opened = await at(bench, context, 'hopyard', isThere ? `connections/http/${connection}` : 'connections/new-http', ['administrator'], {
    first: async (send) => {
      if (!isThere) return
      await send('PUT', `connections/${connection}`, { kind: 'http', settings, secret: hasOld ? { token: 'yard-key-one' } : { password: soap.password }, test: false, replaces: null, reason: 'First' })
      if (hasOld) await send('PUT', `connections/${connection}/secret`, { parts: { token: 'yard-key-two' }, oldUntil: new Date(Date.now() + 86_400_000).toISOString() })
    },
  })
  const { page } = opened
  await settled(page)
  const signIn = main(page).getByRole('region', { name: 'How it signs in' })
  const secret = signIn.getByLabel('Password, never shown again')
  if (!isThere) {
    await main(page).getByLabel('Name of the connection').fill(connection)
    await main(page).getByLabel('Address', { exact: true }).fill(plain)
    await signIn.getByRole('radio', { name: 'Password in a SOAP message' }).check()
    await signIn.getByLabel('Name', { exact: true }).fill(soap.user)
    await secret.fill(soap.password)
  }
  const one = async (): Promise<any> => (await page.request.get(`${bench.address}/api/v1/areas/hopyard/connections/${connection}`)).json()
  /** How often somebody gave it a secret. */
  const secrets = async (): Promise<number> => (await opened.get(`connections/${connection}/changes`)).changes.length
  return { ...opened, connection, soap, signIn, secret, one, secrets, delivery: (): Promise<string> => bench.tell('delivery', { area: 'hopyard', connection }) }
}

/** A made-up Snowflake (#2004), with its page filled in. `isTested`: it can be kept. */
async function database(bench: Bench, context: BrowserContext, { isTested = false } = {}) {
  const connection = unique('stock').toLowerCase()
  const { snowflake: { reads: { settings, secret } } } = await bench.tell('databases')
  const opened = await at(bench, context, 'smeltery', 'connections/new-database?system=snowflake', ['administrator'])
  const { page } = opened
  await settled(page)
  const field = (label: string): Locator => main(page).getByLabel(label, { exact: true })
  await main(page).getByText('More: port, encryption').click()
  for (const [label, name] of Object.entries({ Account: 'host', Warehouse: 'warehouse', Database: 'database', 'Role, only with SELECT': 'role', User: 'user', Port: 'port', 'Name of the account': 'account' })) await field(label).fill(String(settings[name]))
  await field('Encryption').selectOption({ value: 'off' })
  await field('Private key, never shown again').fill(secret.private_key)
  await field('Name of the connection').fill(connection)
  if (isTested) {
    await main(page).getByRole('button', { name: 'Test now' }).click()
    await expect(main(page)).toContainText('You can keep it now.')
  }
  return { ...opened, field, connection, user: String(settings.user), isThere: async (): Promise<boolean> => (await opened.get('connections')).connections.some(({ name }: { name: string }) => name === connection) }
}

const DAYS = 'Days to confirm an entry of the business map'
/** The page of the changed settings, and the changes that somebody has made there: each has its own reason. */
async function settings(bench: Bench, context: BrowserContext, changes: readonly string[] = []) {
  const opened = await at(bench, context, 'salon', 'changes', ['administrator'])
  const now = async (): Promise<number> => (await opened.get('settings')).settings.find((one: any) => one.name === 'confirmWithinDays').value
  for (const reason of changes) await bench.tell('settings', { area: 'salon', by: opened.id, changes: [{ name: 'confirmWithinDays', value: ((await now()) % 80) + 1, reason }] })
  await opened.page.reload()
  await settled(opened.page)
  const count = async (): Promise<number> => (await opened.get('settings/changes?limit=200')).changes.length
  return { ...opened, now, count, before: await count(), row: main(opened.page).getByRole('region', { name: 'Settings of this area' }).getByRole('listitem', { name: DAYS }), all: main(opened.page).getByRole('region', { name: 'All changes' }) }
}

/** A new line under "Worth a look" on the page "Changes": somebody has given a role. `seen`: whoever opens the page has seen it already, with a note. */
async function lookWithNote(bench: Bench, context: BrowserContext, { seen }: { seen?: string } = {}) {
  const area = 'watchtower'
  const [name, { id: by }] = [unique('Omar'), await bench.tell('person', { name: unique('Ada'), roles: { [area]: ['administrator'] } })]
  const { id: person } = await bench.tell('person', { name, roles: { [area]: ['operator'] } })
  await bench.tell('areaEvents', { area, events: [{ type: 'role.given', by, details: { person, role: 'approver', source: 'hand', reason: 'Stands in' } }] })
  const { page, get } = await at(bench, context, area, 'changes', ['auditor'], {
    first: async (send, of) => {
      if (seen === undefined) return
      const { looks } = await of('changes/looks?days=30')
      await send('POST', 'changes/looks/seen', { id: looks.find((one: any) => one.to?.id === person).id, note: seen })
    },
  })
  const count = async (): Promise<number> => ((await get('changes/looks?days=30')).looks.find((one: any) => one.to?.id === person).seen === null ? 0 : 1)
  const all = main(page).getByRole('region', { name: 'Worth a look' })
  const row = all.getByRole('row').filter({ hasText: name })
  const more = all.getByRole('button', { name: /^Show all/ })
  await expect(row.or(more).first()).toBeVisible()
  if (!(await row.isVisible())) await more.click()
  return { page, row, count }
}

/** The models of the role `judge`, a new one each time, open on the page. */
async function judgeOf(bench: Bench, context: BrowserContext, area: string, role: string) {
  const { id } = await bench.tell('person', { name: 'Walter', roles: { [area]: ['administrator'] } })
  await bench.tell('settings', { area, by: id, changes: [{ name: 'models.judge', value: { connection: 'in-our-network', model: unique('model') }, reason: 'For a test' }] })
  const opened = await at(bench, context, area, 'models', [role])
  const judge = main(opened.page).getByRole('region', { name: 'Role “judge”' })
  await settled(opened.page)
  return { ...opened, judge, saved: async (): Promise<any> => (await opened.get('models')).roles.find((one: any) => one.role === 'judge') }
}

/** A model of the company's own that no list has (#2032): what the area has written down about it, open on the page of the model, or with `isThere: false` the list of all. */
async function ownModel(bench: Bench, context: BrowserContext, { isThere = true, isToTry = false } = {}) {
  const [area, forTests, model] = ['trellis', 'maquette', unique('own').toLowerCase()]
  const { id } = await bench.tell('person', { name: 'Walter', roles: { [area]: ['administrator'] } })
  const key = model.replaceAll(/[^a-z0-9]+/g, '-')
  if (isThere) await bench.tell('settings', { area, by: id, changes: [{ name: `modelFacts.${key}`, value: { connection: 'in-our-network', model, prices: { input: '0.10', output: '0.40' } }, reason: 'What it costs us' }] })
  if (isToTry) {
    await bench.tell('testedBookings', { area, models: ['large'], talks: true })
    await studioToTry(bench, context, area, [{ id: forTests, name: 'Maquette' }])
    // one session has both areas
    await bench.signInAs(context, unique('Pia'), { [area]: ['administrator'], [forTests]: ['administrator'] })
  }
  const path = isThere ? `one?${new URLSearchParams({ model: `in-our-network/${model}` }).toString()}` : ''
  const page = isToTry ? await context.newPage() : (await at(bench, context, area, `models/choose/${path}`, ['administrator'])).page
  if (isToTry) await page.goto(`${bench.address}/areas/${area}/models/choose/${path}`)
  await settled(page)
  const get = async (of: string, where = area): Promise<any> => (await context.request.get(`${bench.address}/api/v1/areas/${where}/${of}`)).json()
  const known = async (): Promise<any> => (await get('models/catalogue')).models.find((one: any) => one.model === model)
  return { page, model, known, roles: async (): Promise<string[]> => (await get('models', forTests)).roles.map((one: any) => one.role), said: main(page).getByRole('region', { name: 'What this area has written down' }) }
}

/** A resource in Azure (#2029) with its card open on the page: without a key, or with one that nobody has given yet. */
async function provider(bench: Bench, context: BrowserContext, { isThere = true, hasKey = false } = {}) {
  const { address, key } = await bench.tell('cloud')
  const name = unique('azure').toLowerCase()
  const value = { kind: 'azure-openai', address, ...(hasKey ? { key: 'stored' } : { access: 'machine' }) }
  const opened = await at(bench, context, 'smelter', `models?search=${name}`, ['administrator'], {
    first: async (send) => isThere && send('PUT', `models/connections/${name}`, { value, keys: null, replaces: null, reason: 'First' }),
  })
  await settled(opened.page)
  const one = async (): Promise<any> => (await opened.get('models')).connections.find((each: any) => each.name === name)
  return { ...opened, name, address, key, one, card: main(opened.page).getByRole('region', { name, exact: true }) }
}

/** The policies of `echo` for programs with a model of their own. `made`: one is there. */
async function policiesOf(bench: Bench, context: BrowserContext, path: (name: string) => string, made?: 'made') {
  const name = unique('p').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')
  const opened = await at(bench, context, 'echo', path(name), ['administrator'], {
    first: async (send) => made && send('PUT', `settings/guards.${name}`, { value: { rules: { data: [{ kinds: ['iban'], then: 'hide' }] } }, replaces: null, reason: 'For the chat of the shop' }),
  })
  await settled(opened.page)
  const changes = async (): Promise<number> => (await opened.get('settings/changes?limit=200')).changes.filter((one: any) => one.name === `guards.${name}`).length
  return { ...opened, name, changes }
}

/** The budgets of `echo`. `made`: a new one for an agent, which is so large that no other test comes to its end, and its row is open. */
async function budgetsOf(bench: Bench, context: BrowserContext, made?: 'made') {
  const opened = await at(bench, context, 'echo', 'limits', ['administrator'])
  const id = made && unique('b').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')
  if (id) await bench.tell('settings', { area: 'echo', by: opened.id, changes: [{ name: `budgets.${id}`, value: { for: 'agent', package: 'bookings', agent: id, per: 'month', money: '1000', atEnd: 'warn' }, reason: 'For the handbook' }] })
  await opened.page.reload()
  const budgets = main(opened.page).getByRole('region', { name: 'Limits', exact: true })
  if (id) await budgets.getByRole('button', { name: id }).click()
  await settled(opened.page)
  const rows = async (): Promise<any[]> => (await opened.get('budgets')).budgets
  /** How often the setting of a budget was changed. */
  const changes = async (budget: string): Promise<number> => (await opened.get('settings/changes?limit=200')).changes.filter((one: any) => one.name === `budgets.${budget}`).length
  return { ...opened, budgets, id, rows, changes, before: (await rows()).length, row: budgets.getByRole('row').filter({ has: opened.page.getByRole('rowheader').getByText(id ?? '') }) }
}

/** The schedules of an area of their own, with one that the area has made, open below the list. `isPaused`: and its time has come and gone since. */
async function schedulesOf(bench: Bench, context: BrowserContext, { isPaused = false, isNew = false } = {}) {
  const area = 'metronome'
  const name = `_${unique('').replaceAll('-', '')}`
  const id = `orders.returns.${name}`
  const title = `Letters ${name.slice(1)}`
  const opened = await at(bench, context, area, `starts/clock?${isNew ? 'new=yes' : `open=${id}`}`, ['administrator'], {
    first: async (send) => {
      // a release that is active is not made active again
      await bench.tell('starts', { area, triggers: '- { id: desk, kind: manual }' })
      if (isNew) return
      await send('PUT', `settings/schedules.orders_returns_${name}`, { value: { title, at: ['0 7 * * *'], timeZone: 'Europe/Berlin', input: { order: { time: 'day' } }, case: 'each_time' }, replaces: null, reason: 'For the handbook' })
      if (isPaused) await send('POST', `schedules/${id}/pause`)
    },
  })
  const { page, get } = opened
  const row = page.locator(`[data-schedule="${id}"]`)
  const one = (): Promise<any> => get(`schedules/${id}`)
  const changes = async (): Promise<number> => (await get('settings/changes?limit=200')).changes.filter((each: any) => each.name === `schedules.orders_returns_${name}`).length
  await settled(page)
  /** The dialog of a button of the list, which asks once and wants no reason. */
  const asked = async (button: string): Promise<{ button(): Locator }> => {
    await row.getByRole('button', { name: `${button}: ${title}` }).click()
    await expect(dialog(page)).toBeVisible()
    return { button: () => dialog(page).getByRole('button', { name: button, exact: true }) }
  }
  return { ...opened, id, title, row, one, changes, asked }
}

/** A night whose run has failed and waits for its next try, in an area of their own. `isOnRun`: on the page of that run, in place of the history of the schedule. */
async function triesOf(bench: Bench, context: BrowserContext, { isOnRun = false } = {}) {
  const area = 'vigil'
  await bench.tell('nights', { area, tryAgain: '{ times: 5, pause: 10h }' })
  const { run } = (await bench.tell('night', { area, books: ['away'] })) as { run: string }
  // what a test before has left waiting is a night of its own
  await bench.tell('booksAre', { area, books: 'there' })
  const { page, get } = await at(bench, context, area, isOnRun ? `runs/${run}` : 'starts/clock?open=repairs.repair.nightly', ['operator'])
  const part = page.locator(`[data-open-tries="${run}"]`)
  await expect(part).toBeVisible()
  await settled(page)
  const series = async (): Promise<any> => (await get(`runs/${run}/tries`)).series
  const press = async (button: string, reason?: string): Promise<{ button(): Locator }> => {
    await part.getByRole('button', { name: button }).click()
    await expect(dialog(page)).toBeVisible()
    if (reason) await dialog(page).getByLabel('Reason, for the record').fill(reason)
    return { button: () => dialog(page).getByRole('button', { name: button, exact: true }) }
  }
  return { page, part, series, press }
}

/** The addresses for events of an area of their own, with one that the area has made, open below the list. `isRefused`: an event was refused there, and the address was repaired since. */
async function addressesOf(bench: Bench, context: BrowserContext, { isNew = false, secrets = 0, isRefused = false } = {}) {
  const area = 'wicket'
  const name = `_${unique('').replaceAll('-', '')}`
  const id = `orders.returns.${name}`
  const title = `Shop ${name.slice(1)}`
  const opened = await at(bench, context, area, `starts/systems?${isNew ? 'new=yes' : `open=${id}`}`, ['administrator', 'operator'], {
    first: async (send, get) => {
      // a release that is active is not made active again
      await bench.tell('starts', { area, triggers: '- { id: desk, kind: manual }' })
      if (isNew) return
      const says = (from: string, replaces: number | null) => send('PUT', `settings/eventAddresses.orders_returns_${name}`, { value: { title, sign: { form: 'github' }, take: ['order.returned'], input: { order: { from } } }, replaces, reason: 'For the handbook' })
      await says(isRefused ? 'body.number' : 'body.id', null)
      for (let made = 0; made < secrets; made++) await send('POST', `event-addresses/${id}/secret`, {})
      if (!isRefused) return
      await send('POST', `event-addresses/${id}/example`, { event: 'order.returned', body: JSON.stringify({ id: name }) })
      await says('body.id', (await get(`event-addresses/${id}`)).setting.change.number)
    },
  })
  const { page, get } = opened
  const row = page.locator(`[data-address="${id}"]`)
  const its = main(page).getByRole('region', { name: title, exact: true })
  const one = (): Promise<any> => get(`event-addresses/${id}`)
  const arrivals = async (): Promise<any[]> => (await get(`event-addresses/${id}/arrivals`)).arrivals
  const changes = async (): Promise<number> => (await get('settings/changes?limit=200')).changes.filter((each: any) => each.name === `eventAddresses.orders_returns_${name}`).length
  /** The dialog of a button of the form. */
  const asked = async (button: string, confirm: string): Promise<{ button(): Locator }> => {
    await its.getByRole('button', { name: button, exact: true }).click()
    await expect(dialog(page)).toBeVisible()
    return { button: () => dialog(page).getByRole('button', { name: confirm, exact: true }) }
  }
  await settled(page)
  return { ...opened, id, title, row, its, one, arrivals, changes, asked }
}

/** The alerts of an area of their own. `made`: a new one that tells a webhook, open beside the list. `told`: one of which somebody was told, on its own page. */
async function alertsOf(bench: Bench, context: BrowserContext, made?: 'made' | 'told') {
  const area = 'moidore'
  const alert = unique('a').toLowerCase()
  const opened = await at(bench, context, area, 'alerts', ['administrator'], {
    first: async (send) => {
      if (made) await send('PUT', `alerts/${alert}`, { rule: { when: { kind: 'runs_failed', percent: 5 }, tell: [{ by: 'webhook', address: `https://${alert}.acme.test/hook` }] }, secrets: { 0: `whsec_${btoa(alert.repeat(4))}` }, replaces: null, reason: 'For the handbook' })
      if (made === 'told') await bench.tell('endedRuns', { area, state: 'failed', count: 5 })
    },
  })
  const one = async (): Promise<any> => (await opened.get('alerts')).alerts.find((each: any) => each.alert === alert)
  /** How often the setting of an alert was changed. */
  const changes = async (): Promise<number> => (await opened.get('settings/changes?limit=200')).changes.filter((each: any) => each.name === `alerts.${alert}`).length
  if (made === 'told') {
    await expect.poll(async () => (await one()).now.length, { timeout: 20_000 }).toBe(1)
    await opened.page.goto(`${bench.address}/areas/${area}/alerts/${(await one()).now[0].id}`)
  } else if (made) await opened.page.goto(`${bench.address}/areas/${area}/alerts?open=${alert}`)
  // with every proposal turned on there is no button on the page, only links and switches
  await expect(main(opened.page).locator('[data-alert], button').first()).toBeVisible()
  await opened.page.waitForTimeout(800)
  const { page } = opened
  const row = page.locator(`[data-alert="${alert}"]`)
  return { ...opened, alert, one, changes, row, box: main(page).getByRole('region', { name: made ? 'More than 5 % of runs fail' : 'New alert', exact: true }) }
}

/** The reports of an area that go out by themselves. `made`: with one of its own that goes to a program. */
async function reportsOf(bench: Bench, context: BrowserContext, made?: 'made') {
  const report = unique('r').toLowerCase()
  const opened = await at(bench, context, 'bezant', 'cost', ['administrator'], {
    first: async (send) => {
      if (!made) return
      await send('POST', 'secrets', { name: report, value: `whsec_${btoa(report.repeat(4))}`, reason: 'For the handbook' })
      await send('PUT', `settings/reports.${report}`, { value: { title: report, what: { time: 'last_month', by: 'agent' }, each: 'month', to: { by: 'webhook', address: `https://${report}.acme.test/use`, secret: { named: report } } }, replaces: null, reason: 'For the handbook' })
    },
  })
  const { page, get } = opened
  const card = main(page).getByRole('region', { name: 'Reports by themselves' })
  await expect(card).toBeVisible()
  // what was used stands above it, and the card goes down when it comes
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(800)
  const one = async (): Promise<any> => (await get('usage/planned')).reports.find((each: any) => each.report === report)
  return { ...opened, report, card, one, row: page.locator(`[data-report="${report}"]`) }
}

/** A change of another administrator that waits, open on the page. */
async function waitingChange(bench: Bench, context: BrowserContext) {
  const { id } = await bench.tell('person', { name: 'Walter', roles: { salon: ['administrator'] } })
  await bench.tell('settings', { area: 'salon', by: id, changes: [{ name: 'pageOwners', value: [unique('lead').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')], reason: 'For the handbook' }] })
  const opened = await settings(bench, context)
  return { ...opened, waiting: (): Locator => main(opened.page).getByRole('region', { name: 'Waits for another administrator' }) }
}

/** An agent of its own in the area where work is judged, open on the page "What is judged". `isJudged`: it has its entry there. */
async function judgedAgent(bench: Bench, context: BrowserContext, { isJudged = false } = {}) {
  const [area, name] = ['refrain', unique('desk')]
  await bench.tell('service', { area, name, agents: { [name]: name } })
  const opened = await at(bench, context, area, 'overview', ['administrator'])
  if (isJudged) await bench.tell('settings', { area, by: opened.id, changes: [{ name: `quality.${name}`, value: { package: name, agent: name, judges: [{ judge: 'polite' }], percent: 5, atMost: 20, money: '1.00' }, reason: 'For the handbook' }] })
  await opened.page.goto(`${bench.address}/areas/${area}/quality/judged`)
  await settled(opened.page)
  const saved = async (): Promise<any> => (await opened.get('quality')).agents.find((one: any) => one.package === name && one.setting !== null)
  return { ...opened, name, saved, entry: main(opened.page).getByRole('listitem').filter({ has: opened.page.getByRole('heading', { name }) }) }
}

/** A run that is over, open on its page. `line`: the person has said that it was not good, and why. */
async function runToMark(bench: Bench, context: BrowserContext, line?: string) {
  const [area, name] = ['refrain', unique('desk')]
  await bench.tell('service', { area, name, agents: { [name]: name } })
  const { runs: [run] } = await bench.tell('judged', { area, runs: [{ agent: name, number: unique('ticket') }] })
  const opened = await at(bench, context, area, `runs/${run}`, ['operator'], { first: async (send) => line !== undefined && send('PUT', `runs/${run}/mark`, { good: false, why: line }) })
  const place = main(opened.page).getByRole('region', { name: 'How good was it?' })
  await expect(place.getByRole('button', { name: 'Good', exact: true })).toBeVisible()
  await settled(opened.page)
  const mine = async (): Promise<any> => (await opened.get(`runs/${run}/quality`)).marks.find((one: any) => one.isMine)
  return { ...opened, run, place, mine, thumb: (name: string) => place.getByRole('button', { name, exact: true }) }
}

/** A test out of a real case, open on its page. Somebody else has made it. `mine`: this person has sent it for the second look, `theirs`: that somebody has, and `agreed`: a third person has agreed. */
async function caseTest(bench: Bench, context: BrowserContext, is: 'draft' | 'mine' | 'theirs' | 'agreed') {
  const [area, agent] = ['rhapsody', 'help-desk']
  await bench.tell('service', { area })
  const { runs: [run] } = await bench.tell('judged', { area, runs: [{ agent, number: unique('ticket'), question: 'Nobody finds the key to room 214.' }] })
  const { id, revision } = await bench.tell('caseTest', { area, run, isAsked: is !== 'draft', isAgreed: is === 'agreed' })
  const opened = await at(bench, context, area, 'overview', ['operator'])
  if (is === 'mine') await bench.tell('caseTestIsOf', { area, id, person: opened.id })
  await opened.page.goto(`${bench.address}/areas/${area}/quality/tests/${id}`)
  await expect(main(opened.page).getByRole('region', { name: 'What goes into the test' })).toBeVisible()
  await settled(opened.page)
  const now = async (): Promise<any> => (await opened.get('case-tests')).tests.find((one: any) => one.id === id)
  return { ...opened, area, run, id, revision, now, view: (): Promise<any> => opened.get(`case-tests/${id}`), button: (name: string) => () => main(opened.page).getByRole('button', { name, exact: true }) }
}

/** A round of judging that this person has asked for (EVA-4), over or, with `waits`, one for which the money of today is not enough. */
async function roundOfJudging(bench: Bench, context: BrowserContext, { waits = false } = {}) {
  const [area, name, id] = [waits ? 'serenade' : 'capriccio', unique('desk'), crypto.randomUUID()]
  await bench.tell('service', { area, name, agents: { [name]: name } })
  const { runs } = await bench.tell('judged', { area, runs: Array.from({ length: waits ? 5 : 1 }, () => ({ agent: name, number: unique('ticket') })) })
  const opened = await at(bench, context, area, `quality/rounds/${id}`, ['operator'], { first: (send) => send('POST', 'quality/rounds', { id, runs, name, judges: [{ package: name, judge: waits ? 'polite' : 'short' }] }) })
  const round = async (): Promise<any> => (await opened.get(`quality/rounds/${id}`)).round
  await expect.poll(async () => { const { state, problem } = await round(); return waits ? problem : state }, { timeout: 20_000 }).toBe(waits ? 'no_money' : 'done')
  await expect(main(opened.page).locator('[data-state]')).toHaveText(waits ? /, waits$/ : '1 judged')
  await settled(opened.page)
  const named = async (words: string): Promise<number> => (await opened.get(`quality/rounds?search=${encodeURIComponent(words)}`)).rounds.length
  return { ...opened, name, round, named, press: (words: string) => () => main(opened.page).getByRole('button', { name: words, exact: true }) }
}

/** Tests out of three runs (EVA-6) on the page of their set, each of them looked at. `mine`: this person has asked for the second look, and `theirs`: somebody else has. */
async function setOfTests(bench: Bench, context: BrowserContext, is: 'draft' | 'mine' | 'theirs' = 'draft', path = '') {
  const [area, agent, name, id] = ['arietta', unique('desk'), uniqueQuestions(), crypto.randomUUID()]
  await bench.tell('service', { area, name: agent, agents: { [agent]: agent } })
  const { runs } = await bench.tell('judged', { area, runs: ['lamp', 'chair', 'kettle'].map((thing) => ({ agent, number: unique('ticket'), question: `Where is my ${thing}? I live in room 214.` })) })
  const made = async (send: Send, get: Get): Promise<void> => {
    await send('POST', 'case-sets', { id, name, runs })
    await expect.poll(async () => (await get(`case-sets/${id}`)).set.state, { timeout: 30_000 }).toBe('draft')
    await looked(send, get)
    if (is !== 'draft') await send('POST', `case-sets/${id}/ask`, { revision: (await get(`case-sets/${id}`)).set.revision })
  }
  const looked = async (send: Send, get: Get): Promise<void> => {
    for (const test of (await get(`case-sets/${id}`)).look.tests) await send('POST', `case-sets/${id}/tests/${test}/open`)
  }
  if (is === 'theirs') {
    const other = await context.browser()!.newContext()
    await (await at(bench, other, area, 'overview', ['operator'], { first: made })).page.close()
  }
  const opened = await at(bench, context, area, `quality/test-sets/${id}`, ['operator'], { first: is === 'theirs' ? looked : made })
  await expect(main(opened.page).getByText('You have looked at 3 of 3.')).toBeVisible()
  if (path !== '') await main(opened.page).getByRole('link', { name: path }).click()
  await settled(opened.page)
  const set = async (): Promise<any> => (await opened.get(`case-sets/${id}`)).set
  const named = async (words: string): Promise<number> => (await opened.get(`case-sets?search=${encodeURIComponent(words)}`)).sets.length
  return { ...opened, id, name, runs, set, named, press: (words: string) => () => main(opened.page).getByRole('button', { name: words, exact: true }) }
}

/** The page of a recheck of `count` runs that are done. `first`: what was said, or done, before the page is opened. */
async function recheckOf(bench: Bench, context: BrowserContext, count = 1, { path = '', first, filter }: { path?: string; first?(send: Send, runs: string[], id: string): Promise<void>; /** The runs that this finds now, and not those alone. */ filter?: Record<string, string> } = {}) {
  const [area, name, id] = ['adze', unique('Net'), crypto.randomUUID()]
  const runs: string[] = []
  for (let at = 1; at <= count; at++) runs.push((await bench.tell('repair', { area, invoiceId: unique('INV'), amount: '20.00' })).runId)
  const opened = await at(bench, context, area, `runs/rechecks/${id}${path === 'case' ? `?run=${runs[0]}` : path}`, ['operator'], {
    first: async (send) => {
      await send('POST', 'rechecks', { id, name, why: 'Compare it with the invoice.', ...(filter === undefined ? { runs } : { filter }) })
      await first?.(send, runs, id)
    },
  })
  await expect(opened.page.getByRole('heading', { level: 1, name })).toBeVisible()
  await settled(opened.page)
  const now = async (): Promise<any> => (await opened.get(`rechecks/${id}`)).recheck
  return { ...opened, id, name, runs, now, press: (words: string | RegExp) => (): Locator => main(opened.page).getByRole('button', { name: words, ...(typeof words === 'string' && { exact: true }) }) }
}

/** The page "New parts" of an area, with the chat on or off. `asked`: whether somebody waits for a second administrator to turn it on: this person, or another one. */
async function partToTurn(bench: Bench, context: BrowserContext, { isOn = false, asked }: { isOn?: boolean; asked?: 'me' | 'another' } = {}) {
  const area = asked ? 'interlock' : 'marshalling'
  const { id: other } = await bench.signInAs(await context.browser()!.newContext(), unique('Max'), { [area]: ['administrator'] })
  const { page, get } = await at(bench, context, area, 'new-parts', ['administrator'], {
    first: async (send, look) => {
      const { parts, waiting } = await look('new-parts')
      const { state, change } = parts.find(({ name }: { name: string }) => name === 'chat')
      for (const one of waiting) await send('POST', `new-parts/waiting/${one.id}/refuse`, { reason: 'For a test.' })
      if ((state === 'on') !== isOn) await bench.tell('settings', { area, by: other, agreedBy: 'person-2', changes: [{ name: 'parts.chat', value: isOn, replaces: change?.number ?? null, reason: 'For a test.' }] })
      if (asked === 'another') await bench.tell('settings', { area, by: other, changes: [{ name: 'parts.chat', value: true, reason: unique('Because') }] })
      if (asked === 'me') await send('POST', 'new-parts', { parts: [{ part: 'chat', on: true, replaces: (await look('new-parts')).parts.find(({ name }: { name: string }) => name === 'chat').change?.number ?? null }], reason: 'For a test.' })
    },
  })
  const row = main(page).getByRole('row').filter({ has: page.getByRole('link', { name: 'Chat', exact: true }) })
  const waits = main(page).getByRole('region', { name: 'Waits for a second administrator' })
  await expect(row).toBeVisible()
  await settled(page)
  return { page, row, waits, state: async (): Promise<string> => (await get('new-parts')).parts.find(({ name }: { name: string }) => name === 'chat').state, turns: async (): Promise<number> => (await get('new-parts/changes?part=chat&limit=200')).changes.length, waiting: async (): Promise<number> => (await get('new-parts')).waiting.length }
}

/** A request of a person about their data (GRD-2). `isProven`: one case of theirs was found, and the program has looked through every place. `keep`: they decided that it stays. */
async function dataRequest(bench: Bench, context: BrowserContext, { isProven = false, keep = false }: { isProven?: boolean; keep?: boolean } = {}) {
  const [area, who] = ['appeal', unique('Rosa Beispiel')]
  if (isProven) await bench.tell('run', { area, caseKey: who })
  let number = 0
  const { page, get } = await at(bench, context, area, 'overview', ['operator'], {
    first: async (send, get) => {
      await send('POST', 'person-requests', { key: crypto.randomUUID(), what: 'delete', laws: ['gdpr'], came: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' }), by: 'email', name: who, contact: null, texts: [who] })
      number = (await get(`person-requests?search=${encodeURIComponent(who)}`)).requests[0].number
      if (!isProven) return
      await send('POST', `person-requests/${number}/proof`, { version: 1, how: 'paper' })
      await expect.poll(async () => (await get(`person-requests/${number}`)).work, { timeout: 30_000 }).toBeNull()
      if (keep) await send('POST', `person-requests/${number}/decisions`, { version: 2, place: 'cases', ids: null, as: 'stays' })
    },
  })
  await page.goto(`${bench.address}/areas/${area}/requests/${number}`)
  await settled(page)
  const now = (): Promise<any> => get(`person-requests/${number}`)
  const region = (name: string): Locator => main(page).getByRole('region', { name, exact: true })
  return { page, who, now, get, region }
}

export const BUTTONS: Record<string, PressedButton> = {
  'runs that judges are to look at now': {
    route: 'quality_rounds.start',
    hears: /^The judges have begun\./,
    async open(bench, context) {
      const [area, name, words] = ['capriccio', unique('desk'), unique('Round')]
      await bench.tell('service', { area, name, agents: { [name]: name } })
      const { runs } = await bench.tell('judged', { area, runs: [{ agent: name, number: unique('ticket') }] })
      const { page, get } = await at(bench, context, area, `quality/judge-runs?runs=${runs[0]}`, ['operator'])
      await main(page).getByRole('switch', { name: 'Is short' }).click()
      const written = (): Locator => main(page).getByLabel('Name of this round')
      await written().fill(words)
      return { page, written, words, button: () => main(page).getByRole('button', { name: 'Judge them' }), shows: () => expect(page.getByRole('heading', { level: 1, name: words })).toBeFocused(), count: async () => (await get(`quality/rounds?search=${encodeURIComponent(words)}`)).rounds.length }
    },
  },
  'a round of judging that is stopped': {
    route: 'quality_rounds.stop',
    hears: /^It stops\./,
    async open(bench, context) {
      const { page, round, press } = await roundOfJudging(bench, context, { waits: true })
      return { page, button: press('Stop'), shows: () => expect(main(page).locator('[data-state]')).toHaveText(/^Stopped after \d of 5$/), count: async () => ((await round()).state === 'stopped' ? 1 : 0) }
    },
  },
  'the name of a round of judging': {
    route: 'quality_rounds.change',
    hears: /^It has its new name\./,
    async open(bench, context) {
      const { page, press, named } = await roundOfJudging(bench, context)
      await press('Rename')().click()
      const words = unique('Named')
      const written = (): Locator => main(page).getByLabel('Name of this round')
      await written().fill(words)
      return { page, written, words, button: press('Save the name'), shows: () => expect(page.getByRole('heading', { level: 1, name: words })).toBeVisible(), count: () => named(words) }
    },
  },
  'a round of judging that is deleted': {
    route: 'quality_rounds.delete',
    hears: /^“.+” is deleted\./,
    async open(bench, context) {
      const { page, press, named, name } = await roundOfJudging(bench, context)
      await press('Delete')().click()
      return { page, button: press('Delete this round'), shows: () => expect(page.getByRole('heading', { level: 1, name: 'Rounds of judging' })).toBeVisible(), count: async () => 1 - (await named(name)) }
    },
  },
  'a part of the area that goes on': {
    route: 'new_parts.turn',
    hears: /^“Chat” is on\./,
    async open(bench, context) {
      const { page, row, turns } = await partToTurn(bench, context)
      const form = await inDialog(page, row.getByRole('button', { name: 'Turn on … Chat' }), 'Why? It goes into the record.', 'Turn it on')
      return { page, ...form, shows: () => expect(row.getByRole('switch')).toBeChecked(), count: turns }
    },
  },
  'a part of the area that goes off': {
    route: 'new_parts.turn',
    hears: /^“Chat” is off\./,
    async open(bench, context) {
      const { page, row, turns } = await partToTurn(bench, context, { isOn: true })
      const form = await inDialog(page, row.getByRole('switch'), 'Why? It goes into the record.', 'Turn it off')
      await expect(dialog(page)).toContainText('Nothing works with it at the moment.')
      return { page, ...form, shows: () => expect(row.getByRole('button', { name: 'Turn on … Chat' })).toBeVisible(), count: turns }
    },
  },
  'yes to a part that another administrator wants': {
    route: 'new_parts.approve',
    hears: /^You agreed\. It holds within five seconds\./,
    async open(bench, context) {
      const { page, row, waits, turns } = await partToTurn(bench, context, { asked: 'another' })
      await waits.getByRole('button', { name: /^Agree/ }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Agree now' }), shows: () => expect(row.getByRole('switch')).toBeChecked(), count: turns }
    },
  },
  'no to a part that another administrator wants': {
    route: 'new_parts.refuse',
    hears: /^It is refused\. Everything stays as it is\./,
    async open(bench, context) {
      const { page, waits, waiting } = await partToTurn(bench, context, { asked: 'another' })
      const form = await inDialog(page, waits.getByRole('button', { name: /^Refuse/ }), 'Why? It goes into the record.', 'Refuse now')
      return { page, ...form, shows: () => expect(waits).toHaveCount(0), count: async () => 1 - (await waiting()) }
    },
  },
  'a part that somebody wants no longer': {
    route: 'new_parts.refuse',
    hears: /^You took it back\. Everything stays as it is\./,
    async open(bench, context) {
      const { page, waits, waiting } = await partToTurn(bench, context, { asked: 'me' })
      const form = await inDialog(page, waits.getByRole('button', { name: /^Take it back/ }), 'Why? It goes into the record.', 'Take it back now')
      return { page, ...form, shows: () => expect(waits).toHaveCount(0), count: async () => 1 - (await waiting()) }
    },
  },
  'a test out of a real case': {
    route: 'case_tests.make',
    // the page of the test comes
    hears: null,
    async open(bench, context) {
      const { page, get, run } = await runToMark(bench, context)
      return { page, button: () => main(page).getByRole('button', { name: /^Make a test from ticket-/ }), shows: () => expect(page.getByRole('heading', { level: 1, name: /^Make a test from ticket-/ })).toBeFocused(), count: async () => ((await get(`runs/${run}/quality`)).caseTest ? 1 : 0) }
    },
  },
  'something of a person in a test out of a case': {
    route: 'case_tests.replace',
    hears: /^It is replaced everywhere\./,
    async open(bench, context) {
      const { page, view, button } = await caseTest(bench, context, 'draft')
      const written = (): Locator => main(page).getByLabel('Is something of a real person still in it?')
      await written().fill('room 214')
      const look = main(page).getByRole('region', { name: 'What goes into the test' })
      return { page, button: button('Replace it everywhere'), written, words: 'room 214', shows: async () => (await expect(look).not.toContainText('214'), await expect(written()).toHaveValue('')), count: async () => ((await view()).revision - 1) }
    },
  },
  'the second look at a test out of a case': {
    route: 'case_tests.ask',
    hears: /^You sent it for a second look on /,
    async open(bench, context) {
      const { page, now, button } = await caseTest(bench, context, 'draft')
      const written = (): Locator => main(page).getByLabel('What would have been right', { exact: true })
      await written().fill(KEEPS)
      return { page, button: button('Send for a second look'), written, words: KEEPS, shows: () => expect(button('Take it back')()).toBeVisible(), count: async () => ((await now()).state === 'asked' ? 1 : 0) }
    },
  },
  'a test out of a case that is taken back': {
    route: 'case_tests.return',
    hears: /^Personal data is replaced by made-up data\./,
    async open(bench, context) {
      const { page, now, button } = await caseTest(bench, context, 'mine')
      await button('Take it back')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Take it back' }), shows: () => expect(button('Send for a second look')()).toBeVisible(), count: async () => ((await now()).state === 'draft' ? 1 : 0) }
    },
  },
  'no to a test out of a case': {
    route: 'case_tests.return',
    hears: /^Personal data is replaced by made-up data\./,
    async open(bench, context) {
      const { page, now, button } = await caseTest(bench, context, 'theirs')
      const form = await inDialog(page, button('Send it back')(), 'What is not right yet', 'Send it back')
      return { page, ...form, shows: () => expect(main(page).getByText(/ sent it back on /)).toBeVisible(), count: async () => ((await now()).state === 'draft' ? 1 : 0) }
    },
  },
  'yes to a test out of a case': {
    route: 'case_tests.agree',
    hears: /made it, and Pia-\w+ agreed on /,
    async open(bench, context) {
      const { page, now, button } = await caseTest(bench, context, 'theirs')
      await button('Agree')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Agree, and send it' }), shows: says(page, /It goes to Studio by itself\./), count: async () => ((await now()).state === 'agreed' ? 1 : 0) }
    },
  },
  'a test out of a case that is deleted': {
    route: 'case_tests.withdraw',
    hears: /^The test is deleted\./,
    async open(bench, context) {
      const { page, now, button } = await caseTest(bench, context, 'agreed')
      await button('Delete the test')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Delete it' }), shows: () => expect(page.getByRole('heading', { level: 1, name: 'Tests from real cases' })).toBeVisible(), count: async () => ((await now()) ? 0 : 1) }
    },
  },
  'runs that become tests in one go': {
    route: 'case_sets.make',
    hears: /^A program makes the tests now\./,
    async open(bench, context) {
      const [area, name, words] = ['arietta', unique('desk'), uniqueQuestions()]
      await bench.tell('service', { area, name, agents: { [name]: name } })
      const { runs } = await bench.tell('judged', { area, runs: [{ agent: name, number: unique('ticket') }] })
      const { page, get } = await at(bench, context, area, `quality/make-tests?runs=${runs[0]}`, ['operator'])
      const written = (): Locator => main(page).getByLabel('Name of the test set')
      await written().fill(words)
      return { page, written, words, button: () => main(page).getByRole('button', { name: 'Make a test of 1 run' }), shows: () => expect(page.getByRole('heading', { level: 1, name: words })).toBeFocused(), count: async () => (await get(`case-sets?search=${encodeURIComponent(words)}`)).sets.length }
    },
  },
  'something of a person in all tests of a set': {
    route: 'case_sets.replace',
    hears: /^It is replaced in all tests\./,
    async open(bench, context) {
      const { page, press, set } = await setOfTests(bench, context, 'draft', 'Test 1, you have looked at it')
      const written = (): Locator => main(page).getByLabel('Is something of a real person still in it?')
      await written().fill('room 214')
      const before = (await set()).revision
      return { page, button: press('Replace it in all tests'), written, words: 'room 214', shows: async () => (await expect(main(page).getByRole('region', { name: 'What goes into the test' })).not.toContainText('214'), await expect(written()).toHaveValue('')), count: async () => (await set()).revision - before }
    },
  },
  'a test that is taken out of a set': {
    route: 'case_sets.leave_out',
    hears: /^The test is out of the set\./,
    async open(bench, context) {
      const { page, press, set } = await setOfTests(bench, context, 'draft', 'Test 1, you have looked at it')
      await press('Take it out')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Take it out' }), shows: () => expect(main(page).locator('[data-number="left_out"]')).toHaveText(/^1\s*taken out$/), count: async () => (await set()).counts.left_out }
    },
  },
  'the second look at a set of tests': {
    route: 'case_sets.ask',
    hears: /^You sent them for a second look on /,
    async open(bench, context) {
      const { page, press, set } = await setOfTests(bench, context)
      await press('Send for a second look')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Send for a second look' }), shows: () => expect(press('Take it back')()).toBeVisible(), count: async () => ((await set()).state === 'asked' ? 1 : 0) }
    },
  },
  'a set of tests that is taken back': {
    route: 'case_sets.return',
    hears: /^The tests are drafts, /,
    async open(bench, context) {
      const { page, press, set } = await setOfTests(bench, context, 'mine')
      await press('Take it back')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Take it back' }), shows: () => expect(press('Send for a second look')()).toBeVisible(), count: async () => ((await set()).state === 'draft' ? 1 : 0) }
    },
  },
  'no to a set of tests': {
    route: 'case_sets.return',
    hears: /^The tests are drafts, /,
    async open(bench, context) {
      const { page, press, set } = await setOfTests(bench, context, 'theirs')
      const form = await inDialog(page, press('Send it back')(), 'What is not right yet', 'Send it back')
      return { page, ...form, shows: () => expect(main(page).getByText(/ sent it back on /)).toBeVisible(), count: async () => ((await set()).state === 'draft' ? 1 : 0) }
    },
  },
  'yes to a set of tests': {
    route: 'case_sets.agree',
    hears: /made them, and Pia-\w+ agreed on /,
    async open(bench, context) {
      const { page, press, set } = await setOfTests(bench, context, 'theirs')
      await press('Agree')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Agree, and send it' }), shows: says(page, /They go to Studio by themselves\./), count: async () => ((await set()).state === 'agreed' ? 1 : 0) }
    },
  },
  'the name of a set of tests': {
    route: 'case_sets.change',
    hears: /^The name is saved\./,
    async open(bench, context) {
      const { page, press, named } = await setOfTests(bench, context)
      await press('Rename')().click()
      const words = unique('Named')
      const written = (): Locator => main(page).getByLabel('Name of the test set')
      await written().fill(words)
      return { page, written, words, button: press('Save the name'), shows: () => expect(page.getByRole('heading', { level: 1, name: words })).toBeVisible(), count: () => named(words) }
    },
  },
  'a set of tests that is deleted': {
    route: 'case_sets.delete',
    hears: /^“.+” is deleted\./,
    async open(bench, context) {
      const { page, press, named, name } = await setOfTests(bench, context)
      await press('Delete')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Delete it' }), shows: () => expect(page.getByRole('heading', { level: 1, name: 'Tests out of many runs' })).toBeVisible(), count: async () => 1 - (await named(name)) }
    },
  },
  'a recheck of runs that begins': {
    route: 'rechecks.begin',
    hears: /^The recheck has begun\./,
    async open(bench, context) {
      const area = 'adze'
      const { runId } = await bench.tell('repair', { area, invoiceId: unique('INV'), amount: '20.00' })
      const { page, get } = await at(bench, context, area, `runs/recheck?runs=${runId}`, ['operator'])
      const words = unique('Compare')
      const written = (): Locator => main(page).getByLabel('What was wrong?')
      await written().fill(words)
      const shows = async (): Promise<void> => (await expect(page.getByRole('heading', { level: 1, name: /^Recheck of / })).toBeFocused(), await expect(main(page).getByText(words)).toBeVisible())
      return { page, written, words, button: () => main(page).getByRole('button', { name: 'Begin with 1 run' }), shows, count: async () => (await get(`runs/${runId}/rechecks`)).rechecks.length }
    },
  },
  'what came of a run that is looked at again': {
    route: 'rechecks.decide',
    hears: /^Said: Put right\./,
    async open(bench, context) {
      const { page, press, now } = await recheckOf(bench, context, 2, { path: 'case' })
      const written = (): Locator => main(page).getByLabel('What was done')
      await written().fill('20.00 booked by hand')
      // it is theirs for half an hour, and the list can be asked for what a person has
      await expect(main(page).locator('[data-cases] select[name="by"]')).toBeVisible()
      await settled(page)
      return { page, written, words: '20.00 booked by hand', button: press(/^Put right/), shows: async () => (await expect(main(page).locator('[data-then]')).toContainText('Said: Put right.'), await expect(written()).toHaveValue('')), count: async () => (await now()).counts.repaired }
    },
  },
  'what came of several runs that are looked at again': {
    route: 'rechecks.decide',
    hears: /^Said of 2 runs: Nothing to do\./,
    async open(bench, context) {
      // the list shows the open ones alone, and is empty when it was done
      const { page, press, now } = await recheckOf(bench, context, 2, { path: '?state=open' })
      await main(page).getByLabel('All 2 runs on this page').check()
      const { written, words, button } = await inDialog(page, press('Say what came of them')(), 'What was done', 'Say it')
      await dialog(page).getByLabel('Nothing to do').check()
      return { page, written, words, button, shows: () => expect(main(page).locator('[data-cases]')).toContainText('Said of 2 runs: Nothing to do.'), count: async () => ((await now()).counts.fine === 2 ? 1 : 0) }
    },
  },
  'a recheck that is ended': {
    route: 'rechecks.end',
    hears: /^The recheck is ended\./,
    async open(bench, context) {
      const { page, press, now } = await recheckOf(bench, context)
      const form = await inDialog(page, press('End')(), 'Why are runs left open?', 'End it')
      return { page, ...form, shows: () => expect(main(page).getByText(/^Pia-\w+ ended this recheck, /)).toBeVisible(), count: async () => ((await now()).ended === null ? 0 : 1) }
    },
  },
  'a recheck that is opened again': {
    route: 'rechecks.again',
    hears: /^The recheck is open again\./,
    async open(bench, context) {
      const { page, press, now } = await recheckOf(bench, context, 1, { first: (send, _, id) => send('POST', `rechecks/${id}/end`, { why: 'For now.' }) })
      return { page, button: press('Open again'), shows: async () => (await expect(press('End')()).toBeVisible(), await expect(main(page).getByText(/ ended this recheck, /)).toHaveCount(0)), count: async () => ((await now()).ended === null ? 1 : 0) }
    },
  },
  'the name of a recheck': {
    route: 'rechecks.change',
    hears: /^The recheck is changed\./,
    async open(bench, context) {
      const { page, press, now } = await recheckOf(bench, context)
      const before = (await now()).revision
      await press('Change')().click()
      const words = unique('Gross')
      const written = (): Locator => main(page).getByLabel('Name')
      await written().fill(words)
      return { page, written, words, button: press('Save'), shows: () => expect(page.getByRole('heading', { level: 1, name: words })).toBeVisible(), count: async () => (await now()).revision - before }
    },
  },
  'later runs that a recheck takes in': {
    route: 'rechecks.take_more',
    hears: /^They are taken in\./,
    async open(bench, context) {
      const late = async (): Promise<void> => void (await bench.tell('repair', { area: 'adze', invoiceId: unique('INV'), amount: '20.00' }))
      const { page, press, now } = await recheckOf(bench, context, 1, { filter: { last: '24h', workflow: 'repair', package: 'repairs' }, first: late })
      const before = (await now()).runs
      await expect(press(/^Take in \d+ runs?$/)()).toBeVisible()
      await settled(page)
      return { page, button: press(/^Take in \d+ runs?$/), shows: () => expect(press(/^Take in \d+ runs?$/)()).toHaveCount(0), count: async () => ((await now()).runs > before ? 1 : 0) }
    },
  },
  'an agent whose work is judged': {
    route: 'settings.set',
    hears: /^It is on\. (?:Its runs of yesterday are|What it did yesterday is) judged now/,
    async open(bench, context) {
      const { page, name, saved, entry } = await judgedAgent(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Judge an agent' }), 'Reason, for the record', 'Turn it on')
      await dialog(page).getByLabel('Which agent').selectOption({ label: `${name} (Customer service)` })
      await dialog(page).getByRole('checkbox', { name: 'Speaks with respect' }).check()
      return { page, ...form, shows: () => expect(entry).toContainText('Speaks with respect'), count: async () => ((await saved()) ? 1 : 0) }
    },
  },
  'a note that somebody has seen what is worth a look': {
    route: 'changes.see',
    hears: /^Saved\. Everybody who opens the page sees your note\./,
    async open(bench, context) {
      const { page, row, count } = await lookWithNote(bench, context)
      const form = await inDialog(page, row.getByRole('button', { name: /^Seen …/ }), 'What did you find out?', 'Save')
      return {
        page, ...form,
        // the dialog lies in the row too
        shows: () => expect(row).toContainText(/seen by Pia-\S+: For a good reason\./), count,
      }
    },
  },
  'a note under what is worth a look that is taken back': {
    route: 'changes.unsee',
    hears: /^Taken back\. The line waits for somebody again\./,
    async open(bench, context) {
      const { page, row, count } = await lookWithNote(bench, context, { seen: 'Planned.' })
      return { page, button: () => row.getByRole('button', { name: /^Take back/ }), shows: () => expect(row.getByRole('button', { name: /^Seen …/ })).toBeVisible(), count: async () => 1 - (await count()) }
    },
  },
  'how the work of an agent is judged': {
    route: 'settings.set',
    hears: /^It is changed, and holds within five seconds\./,
    async open(bench, context) {
      const { page, saved, entry } = await judgedAgent(bench, context, { isJudged: true })
      const form = await inDialog(page, entry.getByRole('button', { name: 'Change', exact: true }), 'Reason, for the record', 'Save')
      await dialog(page).getByLabel('At most, a day').fill('30')
      return { page, ...form, shows: () => expect(entry).toContainText(/at most:? ?30/i), count: async () => ((await saved()).setting.atMost === 30 ? 1 : 0) }
    },
  },
  'an agent whose work is judged no longer': {
    route: 'settings.back',
    hears: /^It is off\. The scores of the past stay\./,
    async open(bench, context) {
      const { page, saved, entry } = await judgedAgent(bench, context, { isJudged: true })
      const form = await inDialog(page, entry.getByRole('button', { name: 'Turn it off' }), 'Reason, for the record', 'Turn the judging off')
      return { page, ...form, shows: () => expect(entry).toHaveCount(0), count: async () => ((await saved()) ? 0 : 1) }
    },
  },
  'a thumb for a run': {
    route: 'quality.mark',
    hears: /^Thank you\. You said that it was not good\./,
    async open(bench, context) {
      const { page, place, mine, thumb } = await runToMark(bench, context)
      return { page, button: () => thumb('Not good'), shows: () => expect(place.getByRole('button', { name: 'Not good', pressed: true })).toBeVisible(), count: async () => ((await mine()) ? 1 : 0) }
    },
  },
  'the line beside a thumb': {
    route: 'quality.mark',
    hears: /^The line is saved\./,
    async open(bench, context) {
      const { page, place, mine, thumb } = await runToMark(bench, context, 'Too long')
      const written = (): Locator => place.getByLabel('Why, in one line')
      await written().fill(KEEPS)
      return { page, button: () => thumb('Save the line'), written, words: KEEPS, shows: () => expect(place.getByRole('paragraph').filter({ hasText: 'The line is saved.' })).toBeVisible(), count: async () => ((await mine()).why === KEEPS ? 1 : 0) }
    },
  },
  'a thumb that is taken back': {
    route: 'quality.unmark',
    hears: /^You took it back\./,
    async open(bench, context) {
      const { page, place, mine, thumb } = await runToMark(bench, context, 'Too long')
      return { page, button: () => thumb('Not good'), shows: () => expect(place.getByRole('button', { pressed: true })).toHaveCount(0), count: async () => ((await mine()) ? 0 : 1) }
    },
  },
  'yes to an approval': {
    route: 'approvals.decide',
    hears: /^You said yes to “Book the refund: EUR 800\.00”\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, view, button } = await approval(bench, context)
      return { page, button: () => button(/^Book the refund: EUR/), shows: says(page, /^You said yes to “Book the refund|^Your answer arrived\./), count: async () => (await view()).decisions.length }
    },
  },
  'no to an approval': {
    route: 'approvals.decide',
    hears: /^You said no to “Book the refund: EUR 800\.00”\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, view, button } = await approval(bench, context)
      await button('No, with a reason').click()
      const written = (): Locator => page.getByLabel('Why not?')
      await written().fill('It was paid before.')
      return { page, written, words: 'It was paid before.', button: () => button('Say no'), shows: says(page, /^You said no to “Book the refund|^Your answer arrived\./), count: async () => (await view()).decisions.length }
    },
  },
  'a yes that is taken back in the bar over every page': {
    route: 'approvals.take_back',
    hears: /^Taken back\. “Book the refund: EUR 800\.00” waits for a decision again\./,
    async open(bench, context) {
      const { page, bar, takenBack } = await saidYes(bench, context)
      return { page, button: () => bar.getByRole('button', { name: 'Take it back' }), shows: says(page, 'Taken back. “Book the refund: EUR 800.00” waits for a decision again.'), count: takenBack }
    },
  },
  'a yes that is taken back on its page': {
    route: 'approvals.take_back',
    hears: /^Taken back\. It is as if you had not decided\./,
    async open(bench, context) {
      const { page, takenBack } = await saidYes(bench, context, { isThere: true })
      return { page, button: () => main(page).getByRole('button', { name: 'Take it back' }), shows: says(page, 'Taken back. It is as if you had not decided.'), count: takenBack }
    },
  },
  'a yes that does not wait': {
    route: 'approvals.decide',
    hears: /^It counts now\./,
    async open(bench, context) {
      const { page, bar, view } = await saidYes(bench, context)
      return { page, button: () => bar.getByRole('button', { name: 'Do not wait' }), shows: () => expect(bar).toHaveCount(0), count: async () => ((await view()).state === 'given' ? 1 : 0) }
    },
  },
  'one no that puts several things right': {
    route: 'approvals.decide',
    hears: /^You said no to “Book the refund: EUR 800\.00”\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, view, button } = await approval(bench, context, {
        agent: 'desk', input: { to: 'ana@hill.test', day: '2027-04-03' }, unread: [{ path: '/to', address: 'ana@hill.test', near: ['anna@hill.test'] }],
        twoWays: [{ kind: 'day', path: '/day', written: '03/04/2027', took: '2027-04-03', other: '2027-03-04', tells: 'nothing' }],
      })
      await button('No, and put it right').click()
      await page.getByLabel('What “03/04/2027” means').selectOption({ index: 1 })
      const written = (): Locator => page.getByLabel('What else is wrong (if anything)')
      await written().fill('Write it in English.')
      return { page, written, words: 'Write it in English.', button: () => button('Say no, and give it this'), shows: says(page, /^You said no to “Book the refund|^Your answer arrived\./), count: async () => (await view()).decisions.length }
    },
  },
  'a yes for a later time': {
    route: 'approvals.decide',
    hears: /^You said yes to “Write a post on X”\. It goes out on |^Your answer arrived\./,
    async open(bench, context) {
      const { page, when, button, decisions } = await publicPost(bench, context)
      await when.selectOption('tomorrow')
      return { page, written: () => when, words: 'tomorrow', button: () => button('Write a post on X'), shows: says(page, /^You said yes to “Write a post on X”\. It goes out on |^Your answer arrived\./), count: async () => (await decisions()).length }
    },
  },
  'another time for a yes': {
    route: 'approvals.decide',
    hears: /^You said yes to “Write a post on X”\. It goes out on |^Your answer arrived\./,
    async open(bench, context) {
      const { page, when, button, view } = await publicPost(bench, context, { isLater: true })
      const { goesAt: before } = await view()
      await button('Another time').click()
      await when.selectOption('at')
      const written = (): Locator => main(page).getByLabel('Day and time')
      const words = new Date(Date.parse(before) + 3_600_000).toISOString().slice(0, 16)
      await written().fill(words)
      return { page, written, words, button: () => button('Take this time'), shows: says(page, /^You said yes to “Write a post on X”\. It goes out on |^Your answer arrived\./), count: async () => ((await view()).goesAt === before ? 0 : 1) }
    },
  },
  'a yes for a later time that is stopped': {
    route: 'approvals.decide',
    hears: /^You said no to “Write a post on X”\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, button, view } = await publicPost(bench, context, { isLater: true })
      await button('Do not send it').click()
      const written = (): Locator => page.getByLabel('Why not?')
      await written().fill('The lamp is not here yet.')
      return { page, written, words: 'The lamp is not here yet.', button: () => button('Say no'), shows: says(page, /^You said no to “Write a post on X”|^Your answer arrived\./), count: async () => ((await view()).state === 'refused' ? 1 : 0) }
    },
  },
  'another text for an agent': {
    route: 'approvals.decide',
    hears: /^You said no to “Write a post on X”, and the agent has your text\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, button, decisions } = await publicPost(bench, context, { agent: 'news-of-the-shop' })
      await button('Change the text').click()
      const written = (): Locator => main(page).getByRole('textbox', { name: /text/i })
      await written().fill('Our reading lamp is back. 30 days to try it at home.')
      return { page, written, words: 'Our reading lamp is back. 30 days to try it at home.', button: () => button('Give the agent this text'), shows: says(page, /and the agent has your text|^Your answer arrived\./), count: async () => (await decisions()).length }
    },
  },
  'a question before the decision': {
    route: 'approvals.ask_back',
    hears: /^Your question is on its way\./,
    async open(bench, context) {
      const { id: olga } = await bench.tell('person', { name: 'Olga', roles: { finance: ['operator'] } })
      const { page, view, button } = await approval(bench, context, { startedBy: { kind: 'person', id: olga } })
      await button('Ask first').click()
      const written = (): Locator => page.getByLabel('What do you want to know before you decide?')
      await written().fill('Was it paid before?')
      return { page, written, words: 'Was it paid before?', button: () => button('Send the question'), shows: says(page, 'Your question is on its way.'), count: async () => (await view()).questions.length }
    },
  },
  'an approval for the stand-in': {
    route: 'approvals.hand_over',
    hears: / can decide “Book the refund: EUR 800\.00” now\./,
    async open(bench, context) {
      const { page, view, button } = await approval(bench, context, { standIn: unique('head') })
      await button('Give it to the stand-in').click()
      return { page, button: () => button(/^Give it to (?!the stand-in)/), shows: says(page, 'can decide “Book the refund: EUR 800.00” now.'), count: async () => ((await view()).handedOverBy === null ? 0 : 1) }
    },
  },
  'yes to several at once': {
    route: 'approvals.decide_together',
    hears: /^You said yes to 2 requests\./,
    async open(bench, context) {
      const role = unique('lead')
      const small: string[] = []
      for (const n of [1, 2, 3]) small.push((await bench.tell('ask', { role, caseKey: `SMALL-${n}`, hours: 20 + n, input: { invoice_id: `INV-${n}`, amount: `${n}.10`, currency: 'EUR' }, amount: euro(`${n}.10`), together: 'Refunds below 25 EUR are alike.' })).id)
      const { page, get } = await at(bench, context, 'finance', `inbox/${small[0]}`, [role, 'approver'])
      const others = page.getByRole('region', { name: 'Others like this one' })
      for (const n of [1, 2]) await others.getByRole('checkbox', { name: `SMALL-${n}` }).check()
      await settled(page)
      return { page, button: () => others.getByRole('button', { name: /^Say yes to 2/ }), shows: says(page, 'You said yes to 2 requests.'), count: async () => (await Promise.all(small.map((id) => get(`approvals/${id}`)))).filter(({ state }) => state === 'given').length / 2 }
    },
  },
  'a thumb below an answer in a conversation': {
    route: 'quality.mark',
    hears: /^You said that this answer is not good\.$/,
    async open(bench, context) {
      const { page, thumb, marks } = await answerToMark(bench, context)
      return { page, button: thumb, shows: () => expect(thumb()).toHaveAttribute('aria-pressed', 'true'), count: async () => (await marks()).length }
    },
  },
  'a thumb below an answer in a conversation that is taken back': {
    route: 'quality.unmark',
    hears: /^You took back what you said about this answer\.$/,
    async open(bench, context) {
      const { page, thumb, marks } = await answerToMark(bench, context, true)
      return { page, button: thumb, shows: () => expect(thumb()).toHaveAttribute('aria-pressed', 'false'), count: async () => 1 - (await marks()).length }
    },
  },
  'why an answer in a conversation was not good': {
    route: 'quality.mark',
    hears: /^Your reason was taken\.$/,
    async open(bench, context) {
      const { page, answer, marks } = await answerToMark(bench, context, true)
      const written = (): Locator => answer.getByRole('textbox', { name: /^What was wrong/ })
      await written().fill('We close at five.')
      return { page, button: () => answer.getByRole('button', { name: 'Send', exact: true }), written, words: 'We close at five.', shows: isGone(written), count: async () => (await marks()).filter(({ why }) => why === 'We close at five.').length }
    },
  },
  'the answer to a question': {
    route: 'questions.answer',
    hears: /^Your answer to “.*” is in\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, view } = await question(bench, context, { type: 'object', properties: { why: { type: 'string', title: 'Why was it late?' } }, required: ['why'] })
      const written = (): Locator => page.getByLabel('Why was it late?')
      await written().fill('The truck broke down.')
      return { page, written, words: 'The truck broke down.', button: () => page.getByRole('button', { name: 'Send the answer' }), shows: says(page, /^Your answer to “.*” is in\.|^Your answer arrived\./), count: async () => ((await view()).state === 'answered' ? 1 : 0) }
    },
  },
  'no answer to a system that asks': {
    route: 'questions.answer',
    hears: /^“.*” is over without an answer\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, view } = await question(bench, context, { type: 'object', properties: { floor: { type: 'string', title: 'Floor' } }, required: ['floor'] }, { system: 'rooms' })
      return { page, button: () => page.getByRole('button', { name: 'Do not answer' }), shows: says(page, /^“.*” is over without an answer\.|^Your answer arrived\./), count: async () => ((await view()).state === 'answered' ? 1 : 0) }
    },
  },
  'a file for a question': {
    route: 'questions.add_file',
    hears: /^letter\.txt \(.*\) is here/,
    async open(bench, context) {
      const { page, view } = await question(bench, context, { type: 'object', properties: { letter: { type: 'string', format: 'file', title: 'The letter' }, why: { type: 'string', title: 'Why was it late?' } }, required: ['letter'] })
      const written = (): Locator => page.getByLabel(/^Why was it late\?/)
      await written().fill('The truck broke down.')
      const carries = Buffer.from('Dear customer')
      return { page, written, words: 'The truck broke down.', button: () => page.getByLabel('The letter'), file: { name: 'letter.txt', mimeType: 'text/plain', buffer: carries }, carries, shows: says(page, /^letter\.txt \(.*\) is here/), count: async () => (await view()).files.length }
    },
  },
  'yes on a card in a conversation': {
    route: 'approvals.decide',
    hears: /^You said yes to “Book a refund: EUR 20\.00”\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, button, decisions } = await talkCard(bench, context)
      return { page, button: () => button('Yes, do it'), shows: says(page, /^Mia said yes\./), count: decisions }
    },
  },
  'no on a card in a conversation': {
    route: 'approvals.decide',
    hears: /^You said no to “Book a refund: EUR 20\.00”\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, button, decisions } = await talkCard(bench, context)
      await button('No').click()
      const written = (): Locator => page.getByLabel('Why not?')
      await written().fill('It was paid before.')
      return { page, written, words: 'It was paid before.', button: () => button('Say no'), shows: says(page, /^Mia said no\./), count: decisions }
    },
  },
  'the answer to a question in a conversation': {
    route: 'questions.answer',
    hears: /^Your answer to “Is the parcel damaged\?” is in\.|^Your answer arrived\./,
    async open(bench, context) {
      const talk = await talking(bench, context, `Is the parcel of ${invoice()} damaged?`)
      const card = talk.card('Is the parcel damaged?')
      await card.getByRole('radio', { name: 'dented' }).check()
      const written = (): Locator => card.getByLabel(/^In your words/)
      await written().fill('One corner.')
      await read(card.getByRole('button', { name: 'Send the answer' }))
      return { page: talk.page, written, words: 'One corner.', button: () => card.getByRole('button', { name: 'Send the answer' }), shows: says(talk.page, 'Answered'), count: async () => (await answerOf(talk, 1)).parts.filter((part: { kind: string; state: string }) => part.kind === 'question' && part.state === 'answered').length }
    },
  },
  'the first message of a conversation': {
    route: 'conversations.begin',
    hears: /^Your message was sent\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, get } = await atWork(bench, context, { name: unique('Mia'), path: 'chat' })
      const written = (): Locator => page.getByRole('textbox', { name: /^Write to/ })
      await written().fill('When do you open?')
      return { page, written, words: 'When do you open?', button: () => page.getByRole('button', { name: 'Send', exact: true }), shows: () => expect(page.getByRole('list', { name: 'Messages' }).getByText('When do you open?')).toBeVisible(), count: async () => (await get('conversations')).conversations.length }
    },
  },
  'a question to a database, on its own page': {
    route: 'conversations.begin',
    hears: /^Your message was sent\./,
    isToldBySecond: true,
    async open(bench, context) {
      const area = 'figures-six'
      await bench.tell('figures', { area })
      await bench.signInAs(context, unique('Mia'), { [area]: ['builder', 'finance-lead'] })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/${area}/connections/all/warehouse/questions`)
      const written = (): Locator => page.getByRole('textbox', { name: /^Write to/ })
      await written().fill('Turnover by country, please')
      return {
        page, written, words: 'Turnover by country, please', button: () => page.getByRole('button', { name: 'Send', exact: true }), shows: () => expect(page.getByRole('list', { name: 'Messages' }).getByText('Turnover by country, please')).toBeVisible(),
        count: async () => (await (await context.request.get(`${bench.address}/api/v1/areas/${area}/conversations`)).json()).conversations.length,
      }
    },
  },
  'another name for a conversation': {
    route: 'conversations.rename',
    hears: /^The conversation has another name now\./,
    async open(bench, context) {
      const talk = await talking(bench, context, 'Hello')
      await main(talk.page).getByRole('button', { name: 'Rename', exact: true }).click()
      const written = (): Locator => dialog(talk.page).getByLabel('Name')
      await written().fill('The lamp from Porto')
      return { page: talk.page, written, words: 'The lamp from Porto', button: () => dialog(talk.page).getByRole('button', { name: 'Rename it' }), shows: () => expect(talk.page.getByRole('heading', { level: 1, name: 'The lamp from Porto' })).toBeVisible(), count: async () => ((await talk.get(`conversations/${talk.conversation}`)).title === 'The lamp from Porto' ? 1 : 0) }
    },
  },
  'a conversation that is deleted': {
    route: 'conversations.delete',
    hears: /^The conversation is deleted\./,
    async open(bench, context) {
      const talk = await talking(bench, context, 'Hello', { name: unique('Mia') })
      await says(talk.page, 'We are open until six.')()
      await main(talk.page).getByRole('button', { name: 'Delete', exact: true }).click()
      return { page: talk.page, button: () => dialog(talk.page).getByRole('button', { name: 'Delete it for ever' }), shows: () => expect(talk.page).toHaveURL(/\/work\/talk-one\/chat$/), count: async () => 1 - (await talk.get('conversations')).conversations.length }
    },
  },
  'a summary that is corrected': {
    route: 'conversations.correct_summary',
    hears: /^The summary is corrected\./,
    async open(bench, context) {
      const talk = await talking(bench, context, 'Hello')
      await summed(bench, context, talk)
      await main(talk.page).getByRole('button', { name: 'Show the summary' }).click()
      await dialog(talk.page).getByRole('button', { name: 'Correct it' }).click()
      const written = (): Locator => dialog(talk.page).getByRole('textbox', { name: /^What the agent shall know/ })
      await written().fill('- The lamp is from Porto')
      return { page: talk.page, written, words: '- The lamp is from Porto', button: () => dialog(talk.page).getByRole('button', { name: 'Save it' }), shows: () => expect(main(talk.page).getByText('were put into a summary. You corrected it.')).toBeVisible(), count: async () => ((await talk.get(`conversations/${talk.conversation}/summary`)).by === 'person' ? 1 : 0) }
    },
  },
  'a sheet beside a conversation that somebody changes': {
    route: 'conversations.change_sheet',
    hears: /^Saved as version 2\./,
    async open(bench, context) {
      const words = 'By the hand of a person'
      await bench.tell('sheets', { area: 'sheet-nine', says: { 'Write a note': [{ tool: 'show-sheet', input: { kind: 'document', title: 'A note', text: 'Only a line.' } }, 'It is there.'] } })
      const talk = await talking(bench, context, 'Hello', { area: 'sheet-nine' })
      await talk.write('Write a note')
      const sheet = talk.page.getByRole('complementary')
      await sheet.getByRole('button', { name: 'Change by hand' }).click()
      const written = (): Locator => sheet.getByRole('textbox', { name: 'Name of the sheet' })
      await written().fill(words)
      return { page: talk.page, written, words, button: () => sheet.getByRole('button', { name: 'Save as version 2' }), shows: () => expect(sheet.getByRole('heading', { name: words })).toBeVisible(), count: async () => (await talk.get(`conversations/${talk.conversation}/sheets/1`)).versions.length - 1 }
    },
  },
  'a message in a conversation': {
    route: 'conversations.send',
    hears: /^Your message was sent\./,
    async open(bench, context) {
      const talk = await talking(bench, context, 'Hello')
      await says(talk.page, 'We are open until six.')()
      const written = (): Locator => talk.page.getByRole('textbox', { name: /^Write to/ })
      await written().fill('When do you open? Write slowly')
      return { page: talk.page, written, words: 'When do you open? Write slowly', button: () => talk.page.getByRole('button', { name: 'Send', exact: true }), shows: () => expect(talk.page.getByRole('list', { name: 'Messages' }).getByText('When do you open? Write slowly')).toBeVisible(), count: async () => (await talk.get(`conversations/${talk.conversation}/messages`)).messages.length / 2 }
    },
  },
  'an answer that is stopped': {
    route: 'conversations.stop',
    hears: /This answer was stopped\.$/,
    async open(bench, context) {
      const { page, get, conversation } = await talkCard(bench, context)
      return { page, button: () => page.getByRole('button', { name: 'Stop this answer' }), shows: says(page, 'This answer was stopped.'), count: async () => ((await answerOf({ get, conversation }, 1)).state === 'stopped' ? 1 : 0) }
    },
  },
  'an answer that failed, once more': {
    route: 'conversations.again',
    hears: /We are open until six\.$/,
    async open(bench, context) {
      const talk = await talking(bench, context, `Break once: ${unique('again')}`)
      const button = (): Locator => talk.page.getByRole('button', { name: 'Try again' })
      await expect(button()).toBeVisible()
      return { page: talk.page, button, shows: says(talk.page, 'We are open until six.'), count: async () => ((await answerOf(talk, 1)).state === 'failed' ? 0 : 1) }
    },
  },
  'what became of a lost result': { route: 'unknown_results.answer', hears: /^Your answer stands in the record, and the run goes on from it\./, open: saw('It happened') },
  'that nobody can tell it': { route: 'unknown_results.answer', hears: /^That you looked stands in the record\./, open: saw('I cannot tell') },
  'note of a result that was another one': {
    route: 'unknown_results.note',
    hears: /You have taken note of it\.|Somebody has taken note of it\./,
    async open(bench, context) {
      const { page, view } = await unknown(bench, context, { loud: true })
      return { page, button: () => page.getByRole('button', { name: 'I have taken note' }), shows: says(page, 'Somebody has taken note of it.'), count: async () => ((await view()).contradiction.isNoted ? 1 : 0) }
    },
  },
  'what a system keeps otherwise, and is put right': {
    route: 'kept_otherwise.end',
    hears: /^Noted: it is put right\./,
    async open(bench, context) {
      const field = unique('field')
      await bench.tell('unknown', { caseKey: unique('CUT'), kept: { package: 'refunds', connection: 'ledgerly', fields: [{ field, how: 'cut', by: 40, isForPerson: false, now: 'The customer pays late' }], whole: [] } })
      const { page, get } = await at(bench, context, AREA, 'problems/kept', ['operator'])
      const button = (): Locator => main(page).getByRole('listitem').filter({ hasText: field }).getByRole('button', { name: 'It is put right' })
      return { page, button, shows: isGone(button), count: async () => ((await get('kept-otherwise')).kept.find((one: { field: string }) => one.field === field).state === 'over' ? 1 : 0) }
    },
  },
  'an area after a restore': {
    route: 'recovery.open',
    hears: /^The area is open again\./,
    async open(bench, context) {
      await bench.tell('restored', { area: 'abbey', notThere: 1 })
      const { page, get } = await at(bench, context, 'abbey', 'overview', ['operator'])
      const banner = page.getByRole('region', { name: 'After a restore, no action leaves this area' })
      await banner.getByRole('button', { name: 'Open the area…' }).click()
      const written = (): Locator => banner.getByRole('textbox')
      await written().fill('Compared it.')
      return { page, written, words: 'Compared it.', button: () => banner.getByRole('button', { name: 'Open the area now' }), shows: says(page, 'The area is open again.'), count: async () => ((await get('recovery')).recovery?.openedAt === null ? 0 : 1) }
    },
  },
  'an action that is taken back': {
    route: 'actions.undo',
    hears: / took it back on /,
    async open(bench, context) {
      const refund = await bench.tell('refund')
      const { page } = await at(bench, context, 'finance', `runs/${refund.run}/actions/${refund.receipt}`, ['operator'])
      await settled(page)
      return { page, button: () => main(page).getByRole('button', { name: 'Take it back: Cancel a refund' }), shows: says(page, ' took it back on '), count: async () => (await bench.tell('refundsOf', { invoice: refund.invoice })).filter((state: string) => state === 'cancelled').length }
    },
  },
  'a step once more': {
    route: 'runs.retry_step',
    hears: /^The step is tried once more\./,
    async open(bench, context) {
      await bench.tell('bookings', { area: AREA, sponsor: 'Paula Sponsor' })
      const invoiceId = unique('INV')
      await bench.tell('refuses', { invoiceId, status: 404, isModel: true })
      const { runId } = await bench.tell('book', { area: AREA, invoiceId })
      await bench.tell('refuses', { invoiceId, isModel: true })
      const { page, get } = await at(bench, context, AREA, `runs/${runId}`, ['operator', 'auditor'])
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Try the step again' }), 'Why?', 'Try again now')
      const again = async (): Promise<number> => (await get(`runs/${runId}/events`)).events.filter(({ event }: { event: { type: string } }) => event.type === 'step.retried').length
      return { page, ...form, shows: says(page, / let .* try again\./), count: again }
    },
  },
  'a run in which nothing is left to do': {
    route: 'runs.settle',
    hears: /^It is written down\.$/,
    async open(bench, context) {
      const area = 'burnisher'
      const { runId } = await bench.tell('repair', { area, refuses: true })
      const { page, get } = await at(bench, context, area, `runs/${runId}`, ['operator', 'auditor'])
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Nothing is left to do here …' }), 'What was done, or why does nothing have to be done?', 'Nothing is left to do')
      const count = async (): Promise<number> => (await get(`runs/${runId}/events`)).events.filter(({ event }: { event: { type: string } }) => event.type === 'run.settled').length
      return { page, ...form, shows: () => expect(main(page).locator('[data-left-behind]')).toContainText(/ said on .* that nothing is left to do here:/), count }
    },
  },
  'chosen runs in which nothing is left to do': {
    route: 'runs.settle',
    hears: /^It is written down\.$/,
    isToldBySecond: true,
    async open(bench, context) {
      const area = 'burnisher'
      const { runId, invoiceId } = await bench.tell('repair', { area, refuses: true, others: [unique('GA')] })
      const { page, get } = await at(bench, context, area, `runs?has=left&search=${invoiceId}`, ['operator', 'auditor'])
      await main(page).getByRole('row').filter({ hasText: invoiceId }).getByRole('checkbox').check()
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Nothing is left to do in these …' }), 'What was done, or why does nothing have to be done?', 'Nothing is left to do')
      const count = async (): Promise<number> => (await get(`runs/${runId}/events`)).events.filter(({ event }: { event: { type: string } }) => event.type === 'run.settled').length
      return { page, ...form, shows: () => expect(main(page).getByRole('row').filter({ hasText: invoiceId })).toHaveCount(0), count }
    },
  },
  'what came later for a case': {
    route: 'runs.read_came_again',
    hears: /^Your name stands in the record, with the time\.$/,
    async open(bench, context) {
      const area = 'dovetail'
      const { runId } = await bench.tell('secondLetter', { area, comes: [{ amount: '900.00' }, { amount: '90.00' }] })
      const { page, get } = await at(bench, context, area, `runs/${runId}`, ['operator', 'auditor'])
      const part = main(page).locator('[data-came-later]')
      const count = async (): Promise<number> => (await get(`runs/${runId}/events`)).events.filter(({ event }: { event: { type: string } }) => event.type === 'case.looked_at').length
      return { page, button: () => part.getByRole('button', { name: 'I have read it' }), shows: () => expect(part).toContainText(/ read it on .*\./), count }
    },
  },
  'a run that is repeated': {
    route: 'runs.repeat',
    isToldBySecond: true,
    hears: /^The new run has begun\./,
    async open(bench, context) {
      const area = 'hacksaw'
      const { runId, invoiceId } = await bench.tell('repair', { area, refuses: true })
      const { page, get } = await at(bench, context, area, `runs/${runId}/repeat?step=book`, ['operator', 'auditor'])
      const written = (): Locator => page.getByLabel('Why?')
      const words = 'It takes refunds again'
      await written().fill(words)
      await settled(page)
      const shows = async (): Promise<void> => {
        await expect(page.getByRole('heading', { level: 1, name: invoiceId, exact: true })).toBeVisible()
        await expect(main(page).getByText('Repeats', { exact: true })).toBeVisible()
      }
      return { page, written, words, button: () => page.getByRole('button', { name: 'Repeat from “Book the refund”' }), shows, count: async () => (await get(`runs/${runId}`)).repeatedBy.length }
    },
  },
  'a worker of a plan that is stopped': {
    route: 'runs.stop_worker',
    hears: /^Worker 1 is stopped\./,
    async open(bench, context) {
      const { page, events } = await planned(bench, context)
      await main(page).getByText('Prices of 2 parts', { exact: true }).click()
      await settled(page)
      await main(page).getByRole('button', { name: 'Stop Worker 1' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Stop', exact: true }), shows: () => expect(main(page).locator('[data-worker="1"]')).toContainText('stopped · after'), count: () => events('job.stopped') }
    },
  },
  'a computer that a person takes over': {
    route: 'runs.take_computer',
    hears: /^The computer is yours, and the agent waits\.$/,
    async open(bench, context) {
      const { page, events, pill } = await onComputer(bench, context, false)
      return { page, button: () => main(page).getByRole('button', { name: 'I do this step myself' }), shows: () => expect(pill).toContainText('works on it'), count: async () => (await events('computer.taken')).length }
    },
  },
  'a computer that is given back': {
    route: 'runs.give_computer_back',
    hears: /^The agent goes on from here\.$/,
    async open(bench, context) {
      const { page, events, pill } = await onComputer(bench, context, true)
      return { page, button: () => main(page).getByRole('button', { name: 'Give it back to the agent' }), shows: () => expect(pill).toContainText('Works'), count: async () => (await events('computer.given_back')).length }
    },
  },
  'a press on a computer with their own hands': {
    route: 'runs.use_computer',
    // the page can be the same after a press, so only a second one says whether it was done
    isToldBySecond: true,
    hears: /^It is done on the page\./,
    async open(bench, context) {
      const { page, events } = await onComputer(bench, context, true)
      const byHand = async (): Promise<number> => (await events('computer.acted')).filter(({ actor }) => actor.kind === 'person').length
      return { page, button: () => main(page).getByRole('button', { name: 'Next field' }), shows: () => expect(page.locator('[data-hands]')).toContainText('The keyboard of the page is at'), count: byHand }
    },
  },
  'a workbench that a person takes over': {
    route: 'runs.take_workbench',
    hears: /^The workbench is yours, and the agent waits\.$/,
    async open(bench, context) {
      const { page, events } = await onWorkbench(bench, context, false)
      return { page, button: () => main(page).getByRole('button', { name: 'Take over' }), shows: () => expect(main(page).getByText(/ works on it$/)).toBeVisible(), count: async () => (await events('workbench.taken')).length }
    },
  },
  'a workbench that is given back': {
    route: 'runs.give_workbench_back',
    hears: /^The agent goes on from here\.$/,
    async open(bench, context) {
      const { page, events } = await onWorkbench(bench, context, true)
      return { page, button: () => main(page).getByRole('button', { name: 'Give it back to the agent' }), shows: () => expect(main(page).getByText('Works now', { exact: true })).toBeVisible(), count: async () => (await events('workbench.given_back')).length }
    },
  },
  'yes to a pull request beside the work': {
    route: 'approvals.decide',
    hears: /^You said yes to “Open a pull request”\.|^Your answer arrived\./,
    async open(bench, context) {
      const { page, button, question, count } = await onRepair(bench, context)
      return { page, button, shows: () => expect(question).toHaveCount(0), count }
    },
  },
  'a command of their own on a workbench': {
    route: 'runs.use_workbench',
    // the command can be over before the page looks again, so only a second press says whether it ran
    isToldBySecond: true,
    hears: /^The command has begun\.$/,
    async open(bench, context) {
      const { page, events } = await onWorkbench(bench, context, true)
      const command = main(page).getByRole('textbox', { name: 'Your command' })
      const written = 'echo "by hand" >> note.txt; wc -l note.txt'
      await command.fill(written)
      const byHand = async (): Promise<number> => (await events('workbench.did')).filter(({ actor }) => actor.kind === 'person').length
      return { page, button: () => main(page).getByRole('button', { name: 'Run it' }), shows: () => expect(main(page).locator('[data-shell]')).toContainText('1 note.txt'), count: byHand, written: () => command, words: written }
    },
  },
  'words for the planner': {
    route: 'runs.tell_plan',
    hears: /^The planner has your words, and looks at its plan once more\.$/,
    async open(bench, context) {
      const { page, events } = await planned(bench, context)
      const written = (): Locator => main(page).getByRole('textbox', { name: 'Say something to the planner' })
      const words = 'The customer wants to know the packing too.'
      await written().fill(words)
      return { page, written, words, button: () => main(page).getByRole('button', { name: 'Say it' }), shows: () => expect(main(page).getByRole('region', { name: 'How the plan came to be' })).toContainText(words), count: () => events('plan.told') }
    },
  },
  'many runs that go on together': {
    route: 'runs.retry_steps',
    hears: /^2 runs go on\.|^No answer came, but they go on\./,
    async open(bench, context) {
      await bench.tell('bookings', { area: AREA, sponsor: 'Paula Sponsor', looksOnce: true })
      const { runIds } = await bench.tell('outage', { area: AREA, invoices: [unique('INV'), unique('INV')] })
      const { page, get } = await at(bench, context, AREA, 'problems/failed', ['operator', 'auditor'])
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Let 2 runs go on' }), 'Why?', 'Go on now')
      const again = async (): Promise<number> => (await get(`runs/${runIds[0]}/events`)).events.filter(({ event }: { event: { type: string } }) => event.type === 'step.retried').length
      const shows = async (): Promise<void> => {
        await says(page, /^2 runs go on\.|^No answer came, but they go on\./)()
        // the record says it as soon as a worker has the run, and that can be after the answer
        await expect.poll(async () => (await get(`runs/${runIds[0]}`)).state).toBe('done')
      }
      return { page, ...form, shows, count: again }
    },
  },
  'a run by hand': {
    route: 'runs.start',
    hears: /^The run has been started\.|^This case has a run already/,
    isToldBySecond: true,
    async open(bench, context) {
      await bench.tell('starts', { area: AREA, triggers: '- { id: desk, kind: manual, title: Taken back at the desk }' })
      const { page, get } = await at(bench, context, AREA, 'starts', ['operator'])
      await page.getByRole('link', { name: 'Start “Taken back at the desk”' }).click()
      const order = unique('A')
      const written = (): Locator => page.getByLabel('order')
      await written().fill(order)
      await settled(page)
      return { page, written, words: order, button: () => page.getByRole('button', { name: 'Start the run' }), shows: async () => expect(page.getByRole('heading', { level: 1, name: order }).or(page.getByText('This case has a run already'))).toBeVisible(), count: async () => (await get(`runs?search=${order}`)).runs.length }
    },
  },
  'a run for each line of a table': {
    route: 'start_lists.begin',
    hears: /^The list has begun\./,
    isToldBySecond: true,
    async open(bench, context) {
      await bench.tell('starts', { area: LIST_AREA, triggers: '- { id: desk, kind: manual, title: Taken back at the desk }', heldSince: new Date().toISOString() })
      const { page, get } = await at(bench, context, LIST_AREA, 'starts/orders.returns.desk/table', ['operator'])
      const name = `Orders of ${unique('May')}`
      await page.getByLabel('A file').setInputFiles({ name: 'Orders.csv', mimeType: 'text/csv', buffer: Buffer.from(`order\n${unique('M')}\n${unique('M')}\n`) })
      const written = (): Locator => page.getByLabel('Name of the list')
      await written().fill(name)
      const button = (): Locator => page.getByRole('button', { name: 'Start 2 runs' })
      await expect(button()).toBeEnabled()
      await settled(page)
      return { page, written, words: name, button, shows: async () => expect(page.getByRole('heading', { level: 1, name })).toBeVisible(), count: async () => (await get('start-lists?mine=true')).lists.filter((one: { name: string }) => one.name === name).length }
    },
  },
  'a list of starts that is held': {
    route: 'start_lists.hold',
    hears: /^The list waits\./,
    async open(bench, context) {
      const { page, main, count } = await startList(bench, context)
      return { page, button: () => main.getByRole('button', { name: 'Hold it' }), count: count('held'), shows: async () => expect(main.locator('[data-why="person"]')).toBeVisible() }
    },
  },
  'a list of starts that goes on': {
    route: 'start_lists.go_on',
    hears: /^The list goes on\./,
    async open(bench, context) {
      const { page, main, count } = await startList(bench, context, { isHeld: true })
      return { page, button: () => main.getByRole('button', { name: 'Go on' }), count: count('going'), shows: async () => expect(main.getByRole('button', { name: 'Hold it' })).toBeVisible() }
    },
  },
  'a list of starts that is stopped': {
    route: 'start_lists.stop',
    hears: /^The list is stopped\./,
    async open(bench, context) {
      const { page, main, count } = await startList(bench, context)
      await main.getByRole('button', { name: 'Stop it' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Stop the list' }), count: count('over'), shows: async () => expect(main.locator('[data-why="stopped"]')).toBeVisible() }
    },
  },
  'the many runs of one sender go on': {
    route: 'starts.sender_goes_on',
    hears: /^They go on\./,
    open: async (bench, context) => manyOfOne(bench, context, 'Let them go on', 'Why may they go on?', 'Let all of them go on'),
  },
  'the many runs of one sender are canceled': {
    route: 'starts.sender_cancel',
    hears: /^They are canceled\./,
    open: async (bench, context) => manyOfOne(bench, context, 'Cancel them all', 'Why are they canceled?', 'Cancel all of them'),
  },
  'a stop': {
    route: 'stops.set',
    hears: /^Stopped: the agent “Books refunds”\./,
    async open(bench, context) {
      await bench.tell('bookings', { area: AREA, sponsor: 'Paula Sponsor' })
      const { page, id, name, get } = await at(bench, context, AREA, 'agents/bookings/refund-booker', ['operator'])
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Stop', exact: true }), 'Why?', 'Stop now')
      return { page, ...form, shows: () => expect(main(page).getByRole('listitem').filter({ hasText: /^Stopped/ }).filter({ hasText: name })).toBeVisible(), count: async () => (await get('stops')).stops.filter(({ by }: { by: string }) => by === id).length }
    },
  },
  'the end of a stop': {
    route: 'stops.lift',
    hears: /^The stop is taken away: the agent “Books refunds”\./,
    async open(bench, context) {
      await bench.tell('bookings', { area: AREA, sponsor: 'Paula Sponsor' })
      const { page, name, id, get } = await at(bench, context, AREA, 'agents/bookings/refund-booker', ['operator'])
      const first = await inDialog(page, main(page).getByRole('button', { name: 'Stop', exact: true }), 'Why?', 'Stop now')
      await first.button().click()
      // the person hears it before they go on. While the next dialog is open, it would wait
      await expect(page.getByRole('status')).toContainText('Stopped: the agent')
      const mine = main(page).getByRole('listitem').filter({ hasText: /^Stopped/ }).filter({ hasText: name })
      const form = await inDialog(page, mine.getByRole('button', { name: 'Let it go on' }), 'Why may it go on?', 'Take the stop away')
      return { page, ...form, shows: isGone(() => mine), count: async () => ((await get('stops')).stops.some(({ by }: { by: string }) => by === id) ? 0 : 1) }
    },
  },
  'the end of a stop at which cases wait that began with an older version': {
    route: 'stops.lift',
    hears: /^The stop is taken away: /,
    async open(bench, context) {
      const { page, pkg, stop, get } = await heldCases(bench, context)
      await page.goto(`${bench.address}/areas/${WITH_STOPS}/agents`)
      const mine = main(page).getByRole('listitem').filter({ hasText: `Stopped: the release “${pkg} 1.` })
      const form = await inDialog(page, mine.getByRole('button', { name: 'Let it go on' }), 'Why may it go on?', 'Take the stop away')
      await expect(dialog(page)).toContainText('1 case that waits began with an older version.')
      return { page, ...form, shows: isGone(() => mine), count: async () => ((await get('stops')).stops.some(({ stopId }: { stopId: string }) => stopId === stop) ? 0 : 1) }
    },
  },
  'a case at a stop that goes before the others': {
    route: 'stops.cases_go',
    hears: /^It was decided how 1 case goes on\./,
    async open(bench, context) {
      const { page, row, isHeld } = await heldCases(bench, context)
      await row().getByRole('checkbox').check()
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Let it go on…' }), 'Why?', 'Do it')
      return { page, ...form, shows: isGone(row), count: async () => ((await isHeld()) ? 0 : 1) }
    },
  },
  'a case at a stop that somebody has done by hand': {
    route: 'stops.cases_by_hand',
    hears: /^1 case has ended, because somebody has done it by hand\./,
    async open(bench, context) {
      const { page, row, isHeld } = await heldCases(bench, context)
      await row().getByRole('checkbox').check()
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Done by hand…' }), 'What was done, and by whom?', 'End them')
      return { page, ...form, shows: isGone(row), count: async () => ((await isHeld()) ? 0 : 1) }
    },
  },
  'another end of a pause': {
    route: 'stops.until',
    hears: /^The end is changed\./,
    async open(bench, context) {
      await bench.tell('bookings', { area: AREA, sponsor: 'Paula Sponsor' })
      const { page, name, id, get } = await at(bench, context, AREA, 'agents/bookings/refund-booker', ['operator'], {
        first: (send) => send('POST', 'stops', { covers: 'agent', id: 'refund-booker', form: 'pause', reason: 'For this test.', until: new Date(Date.now() + 86_400_000).toISOString() }),
      })
      const mine = main(page).getByRole('listitem').filter({ hasText: /^(Paused|Stopped)/ }).filter({ hasText: name })
      await expect(mine).toContainText('Paused until')
      const form = await inDialog(page, mine.getByRole('button', { name: 'Change the end' }), 'Why does it end at another time?', 'Change it')
      await dialog(page).getByLabel('Until when').selectOption('Until somebody takes the stop away')
      return { page, ...form, shows: () => expect(mine).toContainText(/^Stopped/), count: async () => (await get('stops')).stops.filter(({ by, until }: { by: string; until: string | null }) => by === id && until === null).length }
    },
  },
  'a pause that is planned': {
    route: 'planned_pauses.add',
    hears: /^The pause is planned\./,
    async open(bench, context) {
      const { page, name, id, get } = await at(bench, context, AREA, 'agents', ['operator'])
      const card = main(page).getByRole('region', { name: 'Pauses and maintenance' })
      const form = await inDialog(page, card.getByRole('button', { name: 'Plan a pause' }), 'What is done in this time?', 'Plan it')
      return { page, ...form, shows: () => expect(card.getByRole('listitem').filter({ hasText: name })).toBeVisible(), count: async () => (await get('planned-pauses')).plans.filter(({ by }: { by: string }) => by === id).length }
    },
  },
  'a planned pause that is not needed any more': {
    route: 'planned_pauses.delete',
    hears: /^The plan is deleted\./,
    async open(bench, context) {
      const { page, name, id, get } = await at(bench, context, AREA, 'agents', ['operator'], {
        first: (send) => send('POST', 'planned-pauses', { covers: 'tool', id: 'book-refund', reason: 'For this test.', eachWeek: { days: [7], from: '02:00', to: '06:00' } }),
      })
      const mine = main(page).getByRole('region', { name: 'Pauses and maintenance' }).getByRole('listitem').filter({ hasText: name })
      const form = await inDialog(page, mine.getByRole('button', { name: 'Delete the plan' }), 'Why is it not needed any more?', 'Delete it')
      return { page, ...form, shows: isGone(() => mine), count: async () => ((await get('planned-pauses')).plans.some(({ by }: { by: string }) => by === id) ? 0 : 1) }
    },
  },
  'code that may run in an area': {
    route: 'box.set',
    hears: /^On: code may run in this area\./,
    async open(bench, context) {
      const { page, get } = await at(bench, context, AREA, 'sealed-box', ['administrator'], { first: (send) => send('PUT', 'box', { isOn: false, reason: 'For the next test.' }) })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Allow code' }), 'Reason, for the record', 'Allow it now')
      return { page, ...form, shows: says(page, 'On: code may run in this area.'), count: async () => ((await get('box')).switch?.isOn ? 1 : 0) }
    },
  },
  'a setting that gets a new value': {
    route: 'settings.set',
    hears: /^It is changed, and holds within five seconds\./,
    async open(bench, context) {
      const { page, row, now, count, before } = await settings(bench, context)
      const form = await inDialog(page, row.getByRole('button', { name: 'Change', exact: true }), 'Reason, for the record', 'Save')
      const value = ((await now()) % 80) + 1
      await dialog(page).getByLabel('The new value').fill(String(value))
      return { page, ...form, shows: () => expect(row).toContainText(new RegExp(`map${value}Set here`)), count: async () => (await count()) - before }
    },
  },
  'the test of a database before it is kept': {
    route: 'connections.try',
    hears: /^Everything is right: the account can read, and it cannot write\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, field, connection, user } = await database(bench, context)
      const isTried = async (): Promise<number> => ((await bench.tell('tried', { connection })).isTried ? 1 : 0)
      return { page, button: () => main(page).getByRole('button', { name: 'Test now' }), shows: () => expect(main(page).getByRole('button', { name: 'Keep it' })).toBeVisible(), written: () => field('User'), words: user, count: isTried }
    },
  },
  'a database that is kept': {
    route: 'connections.save',
    hears: /^It is saved, and holds within five seconds\./,
    async open(bench, context) {
      const { page, connection, isThere } = await database(bench, context, { isTested: true })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Keep it' }), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(page.getByRole('heading', { name: connection, exact: true })).toBeVisible(), count: async () => ((await isThere()) ? 1 : 0) }
    },
  },
  'a check of everything with a connection': {
    route: 'connections.check.begin',
    hears: /^The check has begun\./,
    async open(bench, context) {
      const { page, last, before } = await toCheck(bench, context, 'todoist', 'tasks')
      const again = main(page).getByRole('button', { name: 'Check once more' })
      if (before !== null) await again.click()
      const shows = () => expect(again.or(main(page).getByRole('button', { name: 'Stop', exact: true }))).toBeVisible()
      return { page, shows, button: () => main(page).getByRole('button', { name: 'Begin', exact: true }), count: async () => Number(((await last())?.id ?? null) !== before) }
    },
  },
  'the end of a check': {
    route: 'connections.check.stop',
    hears: /^It stops after the request that is on its way/,
    async open(bench, context) {
      const { page, last } = await toCheck(bench, context, 'linear', 'issues', { what: 'reads', account: null }, () => bench.tell('wholeChecks', { slowMs: 20_000 }))
      return { page, button: () => main(page).getByRole('button', { name: 'Stop', exact: true }), shows: says(page, /It stops after the request that is on its way/), count: async () => Number((await last())!.isStopAsked) }
    },
  },
  'the yes to what a check asks': {
    route: 'connections.check.answer',
    hears: /^The check looks for it, for ten minutes at most\./,
    async open(bench, context) {
      const { page, last } = await toCheck(bench, context, 'calendly', 'bookings', { what: 'changes', account: 'Mia Member', lasts: true })
      return { page, button: () => main(page).getByRole('button', { name: 'I do it now' }), shows: says(page, 'The check looks for it, for ten minutes at most.'), count: async () => Number((await last())!.question!.isAgreed) }
    },
  },
  'taking away what a check has left': {
    route: 'connections.check.clean_up',
    hears: /^The check tries once more to take it away\./,
    async open(bench, context) {
      const { page, last } = await toCheck(bench, context, 'zendesk', 'tickets', { what: 'changes', account: 'Adam Admin' }, async () => {
        // slow enough to do something between two of its requests
        await bench.tell('wholeChecks', { slowMs: 400 })
        await expect.poll(async () => (await bench.tell('marksOfChecks', { name: 'tickets' })).marks.length, { timeout: 30_000, intervals: [50] }).toBeGreaterThan(0)
        await bench.tell('wholeChecks', { slowMs: 0, isSignInOver: true })
      })
      const left = main(page).getByRole('region', { name: /left over there$/ })
      await expect(left).toBeVisible({ timeout: 30_000 })
      await bench.tell('wholeChecks', { slowMs: 1_500, isSignInOver: false })
      const isTaken = ({ state, left }: NonNullable<LastCheck>): boolean => state === 'leaving' || left.length === 0
      return { page, button: () => left.getByRole('button', { name: 'Try again' }), shows: says(page, 'The check takes away what it has made'), count: async () => Number(isTaken((await last())!)) }
    },
  },
  'a check of everything with a model': {
    route: 'proofs.begin',
    hears: /^The check has begun\./,
    async open(bench, context) {
      const { page, last, before } = await toProof(bench, context, ['model', 'main'])
      const again = main(page).getByRole('button', { name: 'Check once more' })
      if (before !== null) await again.click()
      const shows = () => expect(again.or(main(page).getByRole('button', { name: 'Stop', exact: true }))).toBeVisible()
      return { page, shows, button: () => main(page).getByRole('button', { name: 'Begin', exact: true }), count: async () => Number(((await last())?.id ?? null) !== before) }
    },
  },
  'the end of a check of a service that looks at texts': {
    route: 'proofs.stop',
    hears: /^It stops after the request that is on its way/,
    async open(bench, context) {
      const { page, last } = await toProof(bench, context, ['cloud-check', 'content-safety'], { makes: false })
      const shows = () => expect(main(page).getByText(/It stops after the request that is on its way|Somebody stopped the check/).first()).toBeVisible()
      return { page, shows, button: () => main(page).getByRole('button', { name: 'Stop', exact: true }), count: async () => Number((await last())!.isStopAsked) }
    },
  },
  'taking away what a check of an index has left': {
    route: 'proofs.clean_up',
    hears: /^The check tries once more to take it away\./,
    async open(bench, context) {
      const { page, last } = await toProof(bench, context, ['index', 'handbooks'], { makes: true }, async () => {
        await expect.poll(async () => (await bench.tell('indexesThere', {})).there.length, { timeout: 30_000, intervals: [30] }).toBeGreaterThan(0)
        await bench.tell('wholeProofs', { isStoreSignInOver: true })
      })
      const again = main(page).getByRole('region', { name: /left over there$/ }).getByRole('button', { name: 'Try again' })
      await expect(again).toBeVisible({ timeout: 60_000 })
      await bench.tell('wholeProofs', { isStoreSignInOver: false })
      const isTaken = ({ state, left }: NonNullable<LastProof>): boolean => state === 'leaving' || left.length === 0
      return { page, button: () => again, shows: isGone(() => again), count: async () => Number(isTaken((await last())!)) }
    },
  },
  'a try of an action of a ready connection': {
    route: 'connections.tries.start',
    hears: /^Write a comment: the try has begun\./,
    // the same values are the same try
    isToldBySecond: true,
    async open(bench, context) {
      const { page, form, written, words, tries } = await toTry(bench, context, 'write-comment', /^Text/)
      const back = main(page).getByRole('region', { name: 'What came back' })
      return { page, written, words, button: () => form.getByRole('button', { name: 'Try it', exact: true }), shows: () => expect(back.getByRole('button', { name: 'Show the answer' })).toBeVisible(), count: async () => (await tries()).length }
    },
  },
  'the yes to what a try asks': {
    route: 'connections.tries.answer',
    // the first thing that GitHub says of it
    hears: /^Start a workflow: Number of the run: /,
    async open(bench, context) {
      const { page, form, tries } = await toTry(bench, context, 'start-workflow')
      await form.getByRole('button', { name: 'Try it', exact: true }).click()
      const back = main(page).getByRole('region', { name: 'What came back' })
      const button = (): Locator => back.getByRole('button', { name: 'Yes, do it' })
      await expect(button()).toBeEnabled()
      await settled(page)
      return { page, button, shows: () => expect(back.locator('[data-state="done"]')).toHaveCount(1), count: async () => (await tries()).filter(({ state }) => state === 'done').length }
    },
  },
  'the test of a model': {
    route: 'models.test',
    hears: /^The test is over: 1 of 1 is good\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, judge, saved } = await judgeOf(bench, context, 'anvil', 'operator')
      return { page, button: () => judge.getByRole('button', { name: 'Test', exact: true }), shows: () => expect(judge.getByRole('listitem')).toContainText('tools work'), count: async () => ((await saved()).models[0].test === null ? 0 : 1) }
    },
  },
  'the test of a model of a search': {
    route: 'models.test_search',
    hears: /^The test is over: 1 of 1 is good\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'papyrus', 'models', ['operator'])
      const card = main(page).getByRole('region', { name: 'Role “embedding”' })
      await settled(page)
      const at_ = async (): Promise<string> => (await get('models')).roles.find((one: any) => one.role === 'embedding').models[0].test?.at ?? ''
      const before = await at_()
      return { page, button: () => card.getByRole('button', { name: 'Test', exact: true }), shows: () => expect(card.getByRole('listitem')).toContainText(/\d s, works/), count: async () => ((await at_()) === before ? 0 : 1) }
    },
  },
  'the tests of a package, once more': {
    route: 'models.run_tests',
    hears: /^The tests are started\./,
    async open(bench, context) {
      const me = { id: '', name: 'Pia' }
      const studio = await studioOfModels(context, 'anvil', () => me)
      const again = { why: 'other_model', was: 'large-1', message: null } as const
      studio.usedBy = [{ package: 'refund', title: 'Refunds', version: '1.0.0', agents: [{ id: 'reader', title: 'Reads letters' }], moreAgents: false, tests: { at: '2026-12-01T10:00:00.000Z', again, last: null } }]
      const { page, id } = await at(bench, context, 'anvil', 'models', ['operator'])
      me.id = id
      const used = main(page).getByRole('region', { name: 'Used by' })
      await settled(page)
      await used.getByRole('button', { name: 'Run the tests again' }).click()
      let count = 0
      const made = (): object => {
        count += 1
        const { id, state, at, place, by } = began(studio, 'sandbox', me)
        return { id, state, at, place, by }
      }
      return { page, made, button: () => dialog(page).getByRole('button', { name: 'Run the tests' }), shows: () => expect(used).toContainText('They begin in a moment.'), count: async () => count }
    },
  },
  'the models of a role': {
    route: 'settings.set',
    hears: /^Saved\./,
    async open(bench, context) {
      const { page, judge, saved } = await judgeOf(bench, context, 'anvil', 'administrator')
      const { number } = (await saved()).setting.change
      await judge.getByRole('slider', { name: /^Temperature/ }).press('ArrowLeft')
      const form = await inDialog(page, judge.getByRole('button', { name: 'Save' }), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(judge.getByText('It is not saved yet')).toHaveCount(0), count: async () => ((await saved()).setting.change.number > number ? 1 : 0) }
    },
  },
  'a model that the list does not have': {
    route: 'settings.set',
    hears: /^It is written down, and holds within five seconds\./,
    async open(bench, context) {
      const { page, model, known } = await ownModel(bench, context, { isThere: false })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Add a model' }), 'Reason, for the record', 'Save')
      await dialog(page).getByRole('combobox', { name: 'Provider' }).selectOption('in-our-network')
      await dialog(page).getByRole('textbox', { name: 'Name of the model', exact: true }).fill(model)
      await dialog(page).getByRole('textbox', { name: 'What it reads' }).fill('0.10')
      await dialog(page).getByRole('textbox', { name: 'What it writes' }).fill('0.40')
      return { page, ...form, shows: () => expect(main(page).getByRole('link', { name: model, exact: true })).toBeVisible(), count: async () => ((await known()) ? 1 : 0) }
    },
  },
  'something else that is known about a model': {
    route: 'settings.set',
    hears: /^It is written down, and holds within five seconds\./,
    async open(bench, context) {
      const { page, known, said } = await ownModel(bench, context)
      const form = await inDialog(page, said.getByRole('button', { name: 'Change', exact: true }), 'Reason, for the record', 'Save')
      await dialog(page).getByRole('combobox', { name: 'Calls tools' }).selectOption('Yes')
      return { page, ...form, shows: () => expect(main(page)).toContainText('Yes (written down here)'), count: async () => ((await known()).tools?.yes ? 1 : 0) }
    },
  },
  'what is known about a model, forgotten': {
    route: 'settings.back',
    hears: /^It is forgotten\./,
    async open(bench, context) {
      const { page, known, said } = await ownModel(bench, context)
      const form = await inDialog(page, said.getByRole('button', { name: 'Forget it' }), 'Reason, for the record', 'Forget it')
      return { page, ...form, shows: () => expect(main(page)).toContainText('There is no such model here.'), count: async () => ((await known()) ? 0 : 1) }
    },
  },
  'a role to try a model': {
    route: 'settings.set',
    hears: /^The roles are there\. Studio hears of them within a minute\./,
    async open(bench, context) {
      const { page, model, roles } = await ownModel(bench, context, { isToTry: true })
      const tries = main(page).getByRole('region', { name: 'Try it' })
      const form = await inDialog(page, tries.getByRole('button', { name: 'Give it a role there' }), 'Reason, for the record', 'Give the roles')
      return { page, ...form, shows: () => expect(tries).toContainText('has the role “try-own'), count: async () => (await roles()).filter((one) => one === `try-${model.replaceAll(/[^a-z0-9]+/g, '-')}`).length }
    },
  },
  'a provider that is added': {
    route: 'models.save_connection',
    hears: /^Saved\. It holds within five seconds\./,
    async open(bench, context) {
      const { page, name, address, one, card } = await provider(bench, context, { isThere: false })
      const form = await inDialog(page, await toByHand(page), 'Reason, for the record', 'Add it')
      await dialog(page).getByLabel('Name', { exact: true }).fill(name)
      await dialog(page).getByLabel('Address', { exact: true }).fill(address)
      return { page, ...form, shows: () => expect(card).toContainText('No key is stored.'), count: async () => ((await one()) ? 1 : 0) }
    },
  },
  'a maker of models that is added with nothing but its key': {
    route: 'models.save_connection',
    hears: /^Saved\. It holds within five seconds\./,
    async open(bench, context) {
      const { key, models } = await bench.tell('maker', { maker: 'deepseek' })
      const name = unique('deep').toLowerCase()
      const { page, get } = await at(bench, context, 'casting', 'models/add?maker=deepseek', ['administrator'])
      await main(page).getByLabel('Key', { exact: true }).fill(key)
      await settled(page)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Add this provider' }), 'Reason, for the record', 'Add it')
      await dialog(page).getByLabel('Name', { exact: true }).fill(name)
      return {
        page,
        ...form,
        // the page of its models, which asks the maker for them with the key that is kept now
        shows: () => expect(main(page).getByRole('rowheader', { name: models[0] })).toBeVisible(),
        count: async () => (await get('models')).connections.filter((one: any) => one.name === name && one.key === 'kept').length,
      }
    },
  },
  'a provider that signs in in another way': {
    route: 'models.save_connection',
    hears: /^Saved\. It holds within five seconds\./,
    async open(bench, context) {
      const { page, key, one, card } = await provider(bench, context)
      await card.getByRole('radio', { name: 'Key' }).check()
      await card.getByLabel('Key, never shown again').fill(key)
      const form = await inDialog(page, card.getByRole('button', { name: 'Save' }), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(card).toContainText('Its key is stored encrypted'), count: async () => ((await one()).key === 'kept' ? 1 : 0) }
    },
  },
  'the key of a provider': {
    route: 'models.give_key',
    hears: /^The new key is kept\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, key, one, card } = await provider(bench, context, { hasKey: true })
      await card.getByRole('button', { name: 'Give the key' }).click()
      await card.getByLabel('Key, never shown again').fill(key)
      await card.getByRole('button', { name: 'Save' }).click()
      const button = (): Locator => dialog(page).getByRole('button', { name: 'Save now' })
      return { page, button, shows: () => expect(card).toContainText('Its key is stored encrypted'), count: async () => ((await one()).key === 'kept' ? 1 : 0) }
    },
  },
  'the test of a provider': {
    route: 'models.test',
    hears: /^The test is over: 1 of 1 is good\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, one, card } = await provider(bench, context)
      await card.getByLabel('Name of a deployment').fill('large')
      // after the first test another button stands there, which tests all of them once more
      const button = (): Locator => card.getByRole('button', { name: 'Test' }).first()
      return { page, button, shows: () => expect(card).toContainText('may use 1 deployment'), count: async () => (await one()).tested.length }
    },
  },
  'a provider that is taken away': {
    route: 'settings.back',
    hears: /^“azure-.*” is taken away\./,
    async open(bench, context) {
      const { page, one, card } = await provider(bench, context)
      const form = await inDialog(page, card.getByRole('button', { name: 'Take it away' }), 'Reason, for the record', 'Take it away')
      return { page, ...form, shows: () => expect(card).toHaveCount(0), count: async () => ((await one()) ? 0 : 1) }
    },
  },
  'a setting that goes back': {
    route: 'settings.back',
    hears: /^It is changed, and holds within five seconds\./,
    async open(bench, context) {
      const reason = unique('Quarter end')
      const { page, all, count, before } = await settings(bench, context, [reason, 'Too long'])
      const older = all.getByRole('listitem').filter({ hasText: reason })
      const form = await inDialog(page, older.getByRole('button', { name: 'Go back to this' }), 'Reason, for the record', 'Take this value again')
      return { page, ...form, shows: () => expect(all.getByRole('listitem').first()).toContainText(/The value of change \d+ again\./), count: async () => (await count()) - before }
    },
  },
  'an MCP server that is added': {
    route: 'mcp_servers.save',
    hears: /^Saved\. It holds at once\./,
    async open(bench, context) {
      const { page, connection, one, written, tool } = await mcpServer(bench, context)
      await tool.check()
      await main(page).getByLabel('Name of the connection').fill(connection)
      await written().fill(KEEPS)
      const button = (): Locator => main(page).getByRole('button', { name: 'Save the connection' })
      return { page, button, written, words: KEEPS, shows: () => expect(page.getByRole('heading', { level: 1, name: connection })).toBeVisible(), count: async () => ((await one()) ? 1 : 0) }
    },
  },
  'an MCP server of which another tool is allowed': {
    route: 'mcp_servers.save',
    hears: /^Saved\. It holds at once\./,
    async open(bench, context) {
      const { page, one, written, tool } = await mcpServer(bench, context, { isThere: true })
      await tool.check()
      await written().fill(KEEPS)
      const button = (): Locator => main(page).getByRole('button', { name: 'Save', exact: true })
      return { page, button, written, words: KEEPS, shows: () => expect(written()).toHaveValue(''), count: async () => (await one()).allow.tools.length }
    },
  },
  'an MCP server that is taken away': {
    route: 'settings.back',
    hears: /^“desk-.*” is taken away\./,
    async open(bench, context) {
      const { page, one } = await mcpServer(bench, context, { isThere: true })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Take it away' }), 'Reason, for the record', 'Take it away')
      return { page, ...form, shows: () => expect(page.getByRole('heading', { level: 1, name: 'MCP servers' })).toBeVisible(), count: async () => ((await one()) ? 0 : 1) }
    },
  },
  'a service that is connected': {
    route: 'connections.save',
    hears: /^It is saved, and holds within five seconds\./,
    async open(bench, context) {
      const { page, connection, one, delivery } = await httpService(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Connect it' }), 'Reason, for the record', 'Save now')
      // with its secret: an agent reads over it as soon as the page says that it is there
      const shows = async (): Promise<void> => {
        await expect(page.getByRole('heading', { name: connection, exact: true })).toBeVisible()
        expect(await delivery()).toBe('W-77')
      }
      return { page, ...form, shows, count: async () => ((await one()).secret === 'kept' ? 1 : 0) }
    },
  },
  'a service of which something is changed': {
    route: 'connections.save',
    hears: /^It is saved, and holds within five seconds\./,
    async open(bench, context) {
      const { page, one } = await httpService(bench, context, { isThere: true })
      await main(page).getByText('Its own authority, a description and limits').click()
      const most = main(page).getByLabel('Most requests at the same time')
      await most.fill('3')
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Save', exact: true }), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(main(page).getByText('You have changed this connection. It is not saved yet.')).toHaveCount(0), count: async () => ((await one()).settings.at_once === 3 ? 1 : 0) }
    },
  },
  'the secret for the events of a ready connection': {
    route: 'connections.put_secret',
    hears: /^The new secret is kept\.$/,
    isToldBySecond: true,
    async open(bench, context) {
      const { todoist } = await bench.tell('systems')
      const name = unique('told')
      const { page, get } = await at(bench, context, 'coppersmith', `connections/all/${name}`, ['administrator'], {
        first: (send) => send('PUT', `connections/${name}`, { kind: 'app', settings: { app: 'todoist', sign_in: 'key', made_up: todoist.url }, secret: { token: todoist.key }, test: true, replaces: null, reason: 'First' }),
      })
      const card = main(page).getByRole('region', { name: 'Secret of its events' })
      await card.getByRole('button', { name: 'Give the secret' }).click()
      const written = (): Locator => card.getByLabel(/^Secret of its events/)
      await written().fill('first-of-the-events-0123456789')
      // a second time does no harm: it counts whether there is one
      return { page, button: () => card.getByRole('button', { name: 'Keep the new secret' }), written, words: 'first-of-the-events-0123456789', shows: () => expect(card).toContainText('The new secret is kept.'), count: async () => Number((await get(`connections/${name}`)).eventSecret.state === 'kept') }
    },
  },
  'another secret of a service': {
    route: 'connections.put_secret',
    hears: /^The new secret is kept\.$/,
    // nobody can read a secret back, so a page cannot see whether this one arrived
    isToldBySecond: true,
    async open(bench, context) {
      const { page, soap, signIn, secret, secrets, one } = await httpService(bench, context, { isThere: true })
      await signIn.getByRole('button', { name: 'Replace the secret' }).click()
      // the one that is kept already would be no change
      await secret.fill(`another-${soap.password}`)
      await main(page).getByRole('button', { name: 'Keep the new secret' }).click()
      const before = await secrets()
      // a second time does no harm: it counts whether there is one
      return { page, button: () => dialog(page).getByRole('button', { name: 'Keep it' }), shows: () => expect(signIn.getByRole('button', { name: 'Replace the secret' })).toBeVisible(), count: async () => Number((await secrets()) > before && (await one()).secret === 'kept') }
    },
  },
  'a service that is removed': {
    route: 'settings.back',
    hears: /^“yard-.*” is removed\./,
    async open(bench, context) {
      const { page, get, connection } = await httpService(bench, context, { isThere: true })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Remove', exact: true }), 'Reason, for the record', 'Remove it now')
      const isThere = async (): Promise<boolean> => (await get('connections')).connections.some(({ name }: { name: string }) => name === connection)
      return { page, ...form, shows: () => expect(page.getByRole('table', { name: 'Connections' }).getByRole('rowheader', { name: connection })).toHaveCount(0), count: async () => ((await isThere()) ? 0 : 1) }
    },
  },
  'the day on which a secret ends': {
    route: 'connections.set_secret_end',
    hears: /^The day is kept\.$/,
    async open(bench, context) {
      const { page, one } = await httpService(bench, context, { isThere: true })
      await main(page).getByRole('button', { name: 'Say when it ends' }).click()
      const day = main(page).getByLabel('Ends on')
      await day.fill('2090-12-24')
      const shows = (): Promise<void> => expect(main(page).getByText('It ends on 24 Dec 2090.')).toBeVisible()
      return { page, button: () => main(page).getByRole('button', { name: 'Keep this day' }), written: () => day, words: '2090-12-24', shows, count: async () => ((await one()).endsAt === null ? 0 : 1) }
    },
  },
  'the secret of before that is ended': {
    route: 'connections.end_old_secret',
    hears: /^The secret of before has ended\.$/,
    async open(bench, context) {
      const { page, one } = await httpService(bench, context, { isThere: true, hasOld: true })
      const goesOn = main(page).getByText('The one of before goes on until')
      await expect(goesOn).toBeVisible()
      await settled(page)
      await main(page).getByRole('button', { name: 'End it now' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'End it now' }), shows: () => expect(goesOn).toHaveCount(0), count: async () => ((await one()).oldUntil === null ? 1 : 0) }
    },
  },
  'a connection of the settings file that is taken over': {
    route: 'connections.take_over',
    hears: /^“ledgerly” is taken over\. This page changes it now\./,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'candlery', 'connections/all/ledgerly', ['administrator'], {
        // the test before this one has taken it over
        first: async (send, get) => {
          const { from, change } = await get('connections/ledgerly')
          if (from === 'page') await send('POST', 'settings/connections.ledgerly/back', { to: 0, replaces: change, reason: 'Back to the file' })
        },
      })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Take it over' }), 'Reason, for the record', 'Take it over')
      return { page, ...form, shows: () => expect(main(page).getByRole('button', { name: 'Take it over' })).toHaveCount(0), count: async () => ((await get('connections/ledgerly')).from === 'page' ? 1 : 0) }
    },
  },
  'an agent of another platform that is added': {
    route: 'other_agents.save',
    hears: /^It is saved, and holds within five seconds\./,
    async open(bench, context) {
      const { page, connection, one } = await otherAgent(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Add this agent' }), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(page.getByRole('heading', { level: 1, name: connection })).toBeVisible(), count: async () => ((await one())?.secret === 'kept' ? 1 : 0) }
    },
  },
  'an agent of another platform of which something more may be used': {
    route: 'other_agents.save',
    hears: /^It is saved, and holds within five seconds\./,
    async open(bench, context) {
      const { page, one, skill } = await otherAgent(bench, context, { isThere: true })
      await skill('Change a delivery day').check()
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Save', exact: true }), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(main(page).getByText('You have changed this connection. It is not saved yet.')).toHaveCount(0), count: async () => Object.keys((await one()).settings.skills).length - 1 }
    },
  },
  'that agents of other platforms may ask ours': {
    route: 'asked.switch',
    hears: /^Agents of other platforms can ask ours now\./,
    async open(bench, context) {
      const { page, asked } = await askedOf(bench, context, false)
      await settled(page)
      await main(page).getByRole('switch', { name: 'They ask ours' }).click()
      const form = await inDialog(page, null, 'Reason, for the record', 'Let them ask')
      const { version } = await asked()
      return { page, ...form, shows: () => expect(main(page).getByRole('switch', { name: 'They ask ours' })).toBeChecked(), count: async () => (await asked()).version - version }
    },
  },
  'a workflow that agents of other platforms may ask': {
    route: 'asked.change',
    hears: /^Others can ask “.+” now\./,
    async open(bench, context) {
      const { page, asked, id, title, caller } = await askedOf(bench, context, true)
      await settled(page)
      const turn = (): Locator => main(page).getByRole('switch', { name: `Others may ask “${title}”` })
      await turn().click()
      await dialog(page).getByRole('checkbox', { name: new RegExp(`^${caller}`) }).check()
      const form = await inDialog(page, null, 'Reason, for the record', 'Let them ask')
      return { page, ...form, shows: () => expect(turn()).toBeChecked(), count: async () => (await asked()).offers.find(({ name }: { name: string }) => name === id).version }
    },
  },
  'a workflow that is opened for programs beside its code': {
    route: 'asked.change',
    hears: /^“Send-.+” is open for programs now\./,
    async open(bench, context) {
      const { page, get, flow } = await codeOf(bench, context, { way: 'a2a', roles: ['administrator'], first: true })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Open it for programs' }), 'Reason, for the record', 'Open it')
      return { page, ...form, shows: () => expect(main(page).getByRole('button', { name: 'Copy', exact: true })).toBeVisible(), count: async () => ((await get('asked')).offers.find(({ name }: { name: string }) => name === flow!.id).on ? 1 : 0) }
    },
  },
  'a key for an example': {
    route: 'access_keys.create',
    hears: /^The key of “|^The key was made, but the answer with it got lost/,
    async open(bench, context) {
      const { page, get, name } = await codeOf(bench, context, { roles: ['administrator'] })
      const card = main(page).getByRole('region', { name: 'Make a key', exact: true })
      const written = (): Locator => card.getByLabel('How long the key works')
      await written().selectOption('30')
      await settled(page)
      return { page, written, words: '30', button: () => card.getByRole('button', { name: 'Make it' }), shows: says(page, /^The key of “|^The key was made, but the answer with it got lost/), count: async () => (await get('access-keys')).keys.filter((key: { name: string }) => key.name === `${name}: Start and wait`).length }
    },
  },
  'a try of a workflow beside its code': { route: 'runs.start', hears: /^The answer is there\./, isToldBySecond: true, open: (bench, context) => tryOf(bench, context, false, 'wait') },
  'a try of a workflow as a tool': { route: 'ready_tool.workflow', hears: /^The answer is there\./, isToldBySecond: true, open: (bench, context) => tryOf(bench, context, false, 'mcp') },
  'a try of an agent beside its code': { route: 'conversations.begin', hears: /^The answer is there\./, isToldBySecond: true, open: (bench, context) => tryOf(bench, context, true, 'wait') },
  'a try of an agent as a tool': { route: 'ready_tool.agent', hears: /^The answer is there\./, isToldBySecond: true, open: (bench, context) => tryOf(bench, context, true, 'mcp') },
  'an agent of another platform that is removed': {
    route: 'settings.back',
    hears: /^“freight-.*” is removed\./,
    async open(bench, context) {
      const { page, one } = await otherAgent(bench, context, { isThere: true })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Remove', exact: true }), 'Reason, for the record', 'Remove it now')
      return { page, ...form, shows: () => expect(page.getByRole('heading', { level: 1, name: 'Agents of other platforms' })).toBeVisible(), count: async () => ((await one()) === null ? 1 : 0) }
    },
  },
  'a chat program that is added': {
    route: 'channels.save',
    hears: /^Microsoft Teams is added\.$/,
    async open(bench, context) {
      const { page, bot, box, one } = await teams(bench, context)
      await fillTeams(box, bot)
      const form = await inDialog(page, box.getByRole('button', { name: 'Add it' }), 'Reason, for the record', 'Add it')
      return { page, ...form, shows: () => expect(channelRow(page)).toContainText('Works'), count: async () => ((await one()).isReady ? 1 : 0) }
    },
  },
  'settings of a chat program': {
    route: 'channels.save',
    hears: /^The settings of Microsoft Teams are saved, and hold within five seconds\.$/,
    async open(bench, context) {
      const { page, box, one } = await teams(bench, context, true)
      await box.getByLabel('Name of the bot').fill('Quay agents')
      const form = await inDialog(page, box.getByRole('button', { name: 'Save', exact: true }), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(box.getByText('You have changed something here. It is not saved yet.')).toHaveCount(0), count: async () => ((await one()).settings.name === 'Quay agents' ? 1 : 0) }
    },
  },
  'another secret of a bot': {
    route: 'channels.put_secret',
    hears: /^The new secret is kept\. The table shows whether Microsoft Teams takes it\.$/,
    // nobody can read a secret back, so a page cannot see whether this one arrived
    isToldBySecond: true,
    async open(bench, context) {
      const { page, bot, box, one } = await teams(bench, context, true)
      const replace = box.getByRole('button', { name: 'Replace: Secret of the bot' })
      await replace.click()
      await box.getByLabel('Secret of the bot, never shown again').fill(bot.secret)
      await box.getByRole('button', { name: 'Keep the new secret' }).click()
      const since = async (): Promise<string> => (await one()).secrets[0].changedAt
      const before = await since()
      // a second time does no harm: it counts whether there is one
      return { page, button: () => dialog(page).getByRole('button', { name: 'Keep it' }), shows: () => expect(replace).toBeVisible(), count: async () => Number((await since()) !== before) }
    },
  },
  'a chat program of another company that somebody agrees to': {
    route: 'channels.agree',
    hears: /^You agreed to Telegram\.$/,
    async open(bench, context) {
      const { page, box, count } = await telegram(bench, context, false)
      const form = await inDialog(page, box.getByRole('button', { name: 'Agree to Telegram' }), 'Reason, for the record', 'Agree')
      return { page, ...form, shows: () => expect(channelRow(page)).toContainText('Works'), count }
    },
  },
  'an agreement to a chat program that is taken back': {
    route: 'channels.agree',
    hears: /^The agreement to Telegram is taken back\. Nobody gets an answer there any more\.$/,
    async open(bench, context) {
      const { page, box, count } = await telegram(bench, context, true)
      const form = await inDialog(page, box.getByRole('button', { name: 'Take back the agreement' }), 'Reason, for the record', 'Take it back')
      return { page, ...form, shows: () => expect(channelRow(page)).toContainText('Nobody has agreed to it yet'), count }
    },
  },
  'a chat program that is removed': {
    route: 'settings.back',
    hears: /^Microsoft Teams is removed\. Nobody gets an answer there any more\.$/,
    async open(bench, context) {
      const { page, box, one } = await teams(bench, context, true)
      const form = await inDialog(page, box.getByRole('button', { name: 'Remove', exact: true }), 'Reason, for the record', 'Remove it now')
      return { page, ...form, shows: () => expect(channelRow(page)).toHaveCount(0), count: async () => ((await one()).from === null ? 1 : 0) }
    },
  },
  'a new limit': {
    route: 'settings.set',
    hears: /^The limit is kept, and holds within five seconds\./,
    async open(bench, context) {
      const { page, budgets, rows, before } = await budgetsOf(bench, context)
      await main(page).getByRole('link', { name: 'New limit' }).click()
      const box = main(page).getByRole('region', { name: 'New limit', exact: true })
      await box.getByLabel('At most').fill('1000')
      await settled(page)
      const form = await inDialog(page, box.getByRole('button', { name: 'Keep', exact: true }), 'Reason, for the record', 'Keep it')
      return { page, ...form, shows: () => expect(budgets.getByRole('rowheader')).toHaveCount(before + 1), count: async () => (await rows()).length }
    },
  },
  'a policy for programs that is made': {
    route: 'settings.set',
    hears: /^The policy is there\. A program can ask with it within five seconds\./,
    async open(bench, context) {
      const { page, name, changes } = await policiesOf(bench, context, () => 'programs/guard/new')
      await main(page).getByLabel('Name in the request').fill(name)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Keep the policy' }), 'Reason, for the record', 'Keep it')
      return { page, ...form, shows: () => expect(page.getByRole('heading', { level: 1, name: `Policy ${name}` })).toBeVisible(), count: changes }
    },
  },
  'a policy for programs that gets a next version': {
    route: 'settings.set',
    hears: /^The new version is there, and holds within five seconds\./,
    async open(bench, context) {
      const { page, name, changes } = await policiesOf(bench, context, (one) => `programs/guard/policies/${one}/change`, 'made')
      await main(page).getByLabel('Phone numbers').selectOption('refuse')
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Keep as the next version' }), 'Reason, for the record', 'Keep it')
      return { page, ...form, shows: () => expect(page.getByRole('heading', { level: 1, name: `Policy ${name}` })).toBeVisible(), count: changes }
    },
  },
  'a policy for programs that is taken away': {
    route: 'settings.back',
    hears: /^The policy is gone\. A question that names it is refused\./,
    async open(bench, context) {
      const { page, name, changes } = await policiesOf(bench, context, (one) => `programs/guard/policies/${one}`, 'made')
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Take it away' }), 'Reason, for the record', 'Take the policy away')
      return {
        page, ...form, count: changes,
        async shows() {
          await expect(page.getByRole('heading', { level: 1, name: 'Guardrails as a service' })).toBeVisible()
          await expect(main(page).getByText(name, { exact: true })).toHaveCount(0)
        },
      }
    },
  },
  'a limit that gets another amount': {
    route: 'settings.set',
    hears: /^It is changed, and holds within five seconds\./,
    async open(bench, context) {
      const { page, budgets, id, row, changes } = await budgetsOf(bench, context, 'made')
      const form = await inDialog(page, budgets.getByRole('button', { name: 'Change', exact: true }), 'Reason, for the record', 'Save')
      await dialog(page).getByLabel('At most').fill('2000')
      return { page, ...form, shows: () => expect(row).toContainText(/2,000\.00.*each month/), count: () => changes(id!) }
    },
  },
  'a limit that is taken away': {
    route: 'settings.back',
    hears: /^The limit is gone\./,
    async open(bench, context) {
      const { page, budgets, id, row, changes } = await budgetsOf(bench, context, 'made')
      const form = await inDialog(page, budgets.getByRole('button', { name: 'Take it away' }), 'Reason, for the record', 'Take the limit away')
      return { page, ...form, shows: () => expect(row).toHaveCount(0), count: () => changes(id!) }
    },
  },
  'a schedule that is started now': {
    route: 'schedules.start',
    // after an answer that got lost, the second press finds the run of the first
    hears: /^“Letters \w+” is started\.|^Nothing new was started: the case of “Letters \w+” has a run already\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, get, id, row, asked } = await schedulesOf(bench, context)
      return { page, ...(await asked('Start now')), shows: () => expect(row).toContainText('by Pia'), count: async () => (await get(`schedules/${id}/starts`)).starts.length }
    },
  },
  'a schedule that is paused': {
    route: 'schedules.pause',
    hears: /^“Letters \w+” is paused\./,
    async open(bench, context) {
      const { page, row, one, asked } = await schedulesOf(bench, context)
      return { page, ...(await asked('Pause')), shows: () => expect(row).toContainText('Paused by Pia'), count: async () => ((await one()).schedule.paused === null ? 0 : 1) }
    },
  },
  'a schedule that goes on': {
    route: 'schedules.go_on',
    hears: /^“Letters \w+” goes on\./,
    async open(bench, context) {
      const { page, row, one, asked } = await schedulesOf(bench, context, { isPaused: true })
      return { page, ...(await asked('Go on')), shows: () => expect(row).not.toContainText('Paused'), count: async () => ((await one()).schedule.paused === null ? 1 : 0) }
    },
  },
  'a schedule that gets another time': {
    route: 'settings.set',
    hears: /^Kept\. It holds from now on\./,
    async open(bench, context) {
      const { page, title, row, changes } = await schedulesOf(bench, context)
      const its = main(page).getByRole('region', { name: `When “${title}” starts` })
      await its.locator('input[type="time"]').fill('06:15')
      const form = await inDialog(page, its.getByRole('button', { name: 'Keep', exact: true }), 'Reason, for the record', 'Keep it')
      return { page, ...form, shows: () => expect(row).toContainText('Every day at 06:15, Berlin'), count: changes }
    },
  },
  'a new schedule': {
    route: 'settings.set',
    hears: /^The schedule is made\./,
    async open(bench, context) {
      const { page, get } = await schedulesOf(bench, context, { isNew: true })
      const title = unique('Report')
      const its = main(page).getByRole('region', { name: 'New schedule' })
      await its.getByRole('combobox', { name: 'What starts' }).selectOption('Take back an order')
      await its.getByRole('textbox', { name: 'Title' }).fill(title)
      await its.getByRole('combobox', { name: 'order', exact: true }).selectOption('a value that goes with the time')
      const form = await inDialog(page, its.getByRole('button', { name: 'Keep', exact: true }), 'Reason, for the record', 'Keep it')
      return { page, ...form, shows: () => expect(page.locator('[data-schedule]').filter({ hasText: title })).toHaveCount(1), count: async () => (await get(`schedules?search=${title}`)).schedules.length }
    },
  },
  'a call that somebody makes at once, before they keep it': {
    route: 'schedules.try_call',
    // the second press has the name of the first, so nothing goes out twice
    hears: /^Called\. What came back stands under “Last calls”\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page } = await at(bench, context, 'teletype', 'starts/clock?new=call', ['administrator'])
      const its = main(page).getByRole('region', { name: 'Call an address' })
      const path = `/${unique('call')}`
      await its.getByRole('combobox', { name: 'Connection' }).selectOption('stock')
      await its.getByLabel('Path').fill(path)
      await its.getByRole('button', { name: 'Call now' }).click()
      return {
        page, button: () => dialog(page).getByRole('button', { name: 'Call now' }),
        shows: () => expect(main(page).getByRole('region', { name: 'Last calls' })).toContainText('204 as expected'),
        count: async () => (await bench.tell('stock', { area: 'teletype' })).asked.filter((one: any) => one.path === path).length,
      }
    },
  },
  'the next try of a run that begins now': {
    route: 'runs.try_now',
    hears: /The next try has begun\./,
    async open(bench, context) {
      const { page, part, series, press } = await triesOf(bench, context)
      // how long the try itself takes is the matter of the machine: until it is over, the part says "The second try works now"
      return { page, ...(await press('Try now')), shows: () => expect(part.getByRole('button', { name: 'Try now' })).toHaveCount(0), count: async () => (await series()).tries.length }
    },
  },
  'the tries of a run that are stopped': {
    route: 'runs.stop_tries',
    hears: /The tries are stopped\./,
    async open(bench, context) {
      const { page, part, series, press } = await triesOf(bench, context, { isOnRun: true })
      return { page, ...(await press('Stop the tries', 'The bank is closed today')), shows: () => expect(part).toHaveCount(0), count: async () => ((await series()).state === 'stopped' ? 1 : 0) }
    },
  },
  'a schedule that is taken away': {
    route: 'settings.back',
    hears: /^The schedule is taken away\./,
    async open(bench, context) {
      const { page, row, changes } = await schedulesOf(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Take it away' }), 'Reason, for the record', 'Take it away')
      return { page, ...form, shows: () => expect(row).toHaveCount(0), count: changes }
    },
  },
  'an address for events that says something else': {
    route: 'settings.set',
    hears: /^Kept\. It holds from now on\./,
    async open(bench, context) {
      const { page, its, one, changes } = await addressesOf(bench, context, { secrets: 1 })
      await its.getByRole('textbox', { name: 'Take only the event' }).fill('order.*')
      const form = await inDialog(page, its.getByRole('button', { name: 'Keep', exact: true }), 'Reason, for the record', 'Keep it')
      return { page, ...form, shows: () => expect.poll(async () => (await one()).value.take).toEqual(['order.*']), count: changes }
    },
  },
  'a new address for events': {
    route: 'settings.set',
    hears: /^The address is made\./,
    async open(bench, context) {
      const { page, get } = await addressesOf(bench, context, { isNew: true })
      const title = unique('Shop')
      const its = main(page).getByRole('region', { name: 'New address' })
      await its.getByRole('combobox', { name: 'What starts' }).selectOption('Take back an order')
      await its.getByRole('textbox', { name: 'Title' }).fill(title)
      await its.getByRole('combobox', { name: 'How it signs' }).selectOption('GitHub: X-Hub-Signature-256')
      await its.getByRole('radio', { name: /^The message itself/ }).check()
      const form = await inDialog(page, its.getByRole('button', { name: 'Keep', exact: true }), 'Reason, for the record', 'Keep it')
      return { page, ...form, shows: () => expect(page.locator('[data-address]').filter({ hasText: title })).toHaveCount(1), count: async () => (await get(`event-addresses?search=${title}`)).addresses.length }
    },
  },
  'an address for events that is taken away': {
    route: 'settings.back',
    hears: /^The address is taken away\./,
    async open(bench, context) {
      const { page, row, changes } = await addressesOf(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Take it away' }), 'Reason, for the record', 'Take it away')
      return { page, ...form, shows: () => expect(row).toHaveCount(0), count: changes }
    },
  },
  'the secret of an address for events': {
    route: 'event_addresses.make_secret',
    // nobody can read a secret a second time, so whoever did not get the answer renews it
    hears: /^The secret of “Shop \w+”|^A new secret was made, and the answer with it got lost\./,
    async open(bench, context) {
      const { page, one, asked } = await addressesOf(bench, context)
      return { page, ...(await asked('Make a secret', 'Make it')), shows: says(page, /The secret of “Shop \w+”|A new secret was made, and the answer with it got lost\./), count: async () => (await one()).address.secret.all.length }
    },
  },
  'the secrets of before that end': {
    route: 'event_addresses.end_old_secrets',
    hears: /^The secrets of before have ended\./,
    async open(bench, context) {
      const { page, its, one, asked } = await addressesOf(bench, context, { secrets: 2 })
      return { page, ...(await asked('End it now', 'End it now')), shows: () => expect(its).not.toContainText('The one of before'), count: async () => 2 - (await one()).address.secret.all.length }
    },
  },
  'an example that is sent to an address for events': {
    route: 'event_addresses.send_example',
    // after an answer that got lost, the second press finds the run of the first
    hears: /^The example is sent\. (A run began|The same event was here before, so no second run began)\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, arrivals, asked } = await addressesOf(bench, context, { secrets: 1 })
      const { button } = await asked('Send an example', 'Send it')
      return { page, button, shows: () => expect(main(page).locator('[data-arrival]').first()).toContainText('Example of'), count: async () => (await arrivals()).filter(({ outcome }) => outcome === 'started').length }
    },
  },
  'an event that is taken again': {
    route: 'event_addresses.take_again',
    hears: /^The message was read once more\. (A run began|The same event was here before, so no second run began)\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, arrivals } = await addressesOf(bench, context, { secrets: 1, isRefused: true })
      const button = (): Locator => main(page).locator('[data-arrival]').last().getByRole('button', { name: /^Take again/ })
      await expect(button()).toBeVisible()
      return { page, button, shows: () => expect(main(page).locator('[data-arrival]').first()).toContainText('Taken again by'), count: async () => (await arrivals()).filter(({ outcome }) => outcome === 'started').length }
    },
  },
  'the alerts that are proposed': {
    route: 'alerts.turn_on',
    hears: /^\d+ alerts? (is|are) on\./,
    async open(bench, context) {
      const { page, get } = await alertsOf(bench, context)
      const count = async (): Promise<number> => (await get('alerts')).proposals.length === 0 ? 1 : 0
      // whoever pressed before has them all. One that is taken away is proposed again
      const [had] = (await get('alerts')).alerts.filter((one: any) => one.alert === 'score-falls')
      if (had) {
        await page.request.post(`${bench.address}/api/v1/areas/moidore/settings/alerts.score-falls/back`, { headers: { origin: new URL(bench.address).origin }, data: { to: 0, replaces: had.change, reason: 'For the handbook' } })
        await page.reload()
      }
      const form = await inDialog(page, main(page).getByRole('button', { name: /^Turn (on all \d+|it on)$/ }), 'Reason, for the record', 'Turn on now')
      return { page, ...form, shows: () => expect(main(page).getByRole('link', { name: 'The score of an agent falls under 4.0' })).toBeVisible(), count }
    },
  },
  'a new alert': {
    route: 'alerts.save',
    hears: /^The alert is kept, and holds within five seconds\./,
    async open(bench, context) {
      const { page, get, box } = await alertsOf(bench, context)
      const name = unique('desk')
      const those = async (): Promise<any[]> => (await get('alerts')).alerts.filter((one: any) => JSON.stringify(one.rule.tell).includes(name))
      await main(page).getByRole('link', { name: 'New alert' }).click()
      await box.getByLabel('And these people').fill(`${name}@acme.test`)
      await settled(page)
      const form = await inDialog(page, box.getByRole('button', { name: 'Keep', exact: true }), 'Reason, for the record', 'Keep it now')
      return { page, ...form, shows: () => expect(page.getByRole('row').filter({ hasText: `${name}@acme.test` })).toBeVisible(), count: async () => (await those()).length }
    },
  },
  'an alert that asks something else': {
    route: 'alerts.save',
    hears: /^The alert is kept, and holds within five seconds\./,
    async open(bench, context) {
      const { page, box, row, changes } = await alertsOf(bench, context, 'made')
      await box.getByLabel('More than').fill('7')
      const form = await inDialog(page, box.getByRole('button', { name: 'Keep', exact: true }), 'Reason, for the record', 'Keep it now')
      return { page, ...form, shows: () => expect(row).toContainText('More than 7 % of runs fail'), count: async () => (await changes()) - 1 }
    },
  },
  'the switch of an alert': {
    route: 'alerts.save',
    hears: /^The alert “More than 5 % of runs fail” is off\.$/,
    async open(bench, context) {
      const { page, row, one, changes } = await alertsOf(bench, context, 'made')
      const form = await inDialog(page, row.getByRole('switch'), 'Reason, for the record', 'Switch it off now')
      return { page, ...form, shows: () => expect(row.getByRole('switch')).not.toBeChecked(), count: async () => ((await one()).rule.on ? 0 : (await changes()) - 1) }
    },
  },
  'an alert that is taken away': {
    route: 'settings.back',
    hears: /^The alert is taken away\.$/,
    async open(bench, context) {
      const { page, box, row, one } = await alertsOf(bench, context, 'made')
      const form = await inDialog(page, box.getByRole('button', { name: 'Take the alert away' }), 'Reason, for the record', 'Take it away now')
      return { page, ...form, shows: () => expect(row).toHaveCount(0), count: async () => ((await one()) ? 0 : 1) }
    },
  },
  'the test of an alert': {
    route: 'alerts.test',
    isToldBySecond: true,
    hears: /^The test has arrived everywhere\.$/,
    async open(bench, context) {
      const { page, box, alert } = await alertsOf(bench, context, 'made')
      return { page, button: () => box.getByRole('button', { name: 'Send a test' }), shows: says(page, /^The test arrived/), count: async () => ((await bench.tell('saidAt', { host: `${alert}.acme.test` })).texts.length > 0 ? 1 : 0) }
    },
  },
  'a report that goes out by itself': {
    route: 'settings.set',
    hears: /^The report is kept\. It goes out for the first time on /,
    async open(bench, context) {
      const { page, card, report, row, one } = await reportsOf(bench, context)
      await card.getByRole('button', { name: 'Report: make a new one' }).click()
      await card.getByLabel('Name', { exact: true }).fill(report)
      const form = await inDialog(page, card.getByRole('button', { name: 'Keep', exact: true }), 'Reason, for the record', 'Keep it now')
      return { page, ...form, shows: () => expect(row).toContainText('by email as Excel'), count: async () => ((await one()) ? 1 : 0) }
    },
  },
  'a report that goes out by itself no longer': {
    route: 'settings.back',
    hears: /^The report is taken away\.$/,
    async open(bench, context) {
      const { page, card, report, row, one } = await reportsOf(bench, context, 'made')
      await row.getByRole('button', { name: report }).click()
      const form = await inDialog(page, card.getByRole('button', { name: 'Take the report away' }), 'Reason, for the record', 'Take it away now')
      return { page, ...form, shows: () => expect(row).toHaveCount(0), count: async () => ((await one()) ? 0 : 1) }
    },
  },
  'a report that is sent now': {
    route: 'usage.send_planned',
    isToldBySecond: true,
    hears: /^The program has taken it: 200$/,
    async open(bench, context) {
      const { page, card, report, row } = await reportsOf(bench, context, 'made')
      await row.getByRole('button', { name: report }).click()
      return { page, button: () => card.getByRole('button', { name: 'Send it now' }), shows: says(page, /^The program has taken it/), count: async () => ((await bench.tell('saidAt', { host: `${report}.acme.test` })).texts.length > 0 ? 1 : 0) }
    },
  },
  'a secret for a report': {
    route: 'secrets.make',
    hears: /^The secret is made\. /,
    async open(bench, context) {
      const { page, card, report, get } = await reportsOf(bench, context)
      await card.getByRole('button', { name: 'Report: make a new one' }).click()
      await card.getByRole('radio', { name: 'The address of a program' }).check()
      const form = await inDialog(page, card.getByRole('button', { name: 'Make a new secret' }), 'Reason, for the record', 'Make it now')
      await dialog(page).getByLabel('Its name').fill(report)
      return { page, ...form, shows: () => expect(card.getByRole('region', { name: `The secret “${report}”` })).toContainText('whsec_'), count: async () => (await get('secret-choices')).secrets.filter((one: any) => one.name === report).length }
    },
  },
  'an alert that somebody takes': {
    route: 'alerts.take',
    hears: /^You look after it\./,
    async open(bench, context) {
      const { page, name, one } = await alertsOf(bench, context, 'told')
      return { page, button: () => main(page).getByRole('button', { name: 'I take it' }), shows: () => expect(main(page)).toContainText(`Taken by ${name}`), count: async () => ((await one()).now[0].isTaken ? 1 : 0) }
    },
  },
  'an alert that somebody gives back': {
    route: 'alerts.give_back',
    hears: /^Nobody looks after it now\. It is told again until somebody takes it\.$/,
    async open(bench, context) {
      const { page, one, get } = await alertsOf(bench, context, 'told')
      const { id } = (await one()).now[0]
      await main(page).getByRole('button', { name: 'I take it' }).click()
      const button = (): Locator => main(page).getByRole('button', { name: 'Give it back' })
      await expect(button()).toBeEnabled()
      await settled(page)
      return { page, button, shows: () => expect(main(page).getByRole('button', { name: 'I take it' })).toBeVisible(), count: async () => ((await get(`told-alerts/${id}`)).taken === null ? 1 : 0) }
    },
  },
  'more of a limit, for this month': {
    route: 'budgets.give',
    hears: /^You gave USD\s50\.00 more, only for this month\./,
    async open(bench, context) {
      const { page, budgets, id, rows } = await budgetsOf(bench, context, 'made')
      await budgets.getByRole('button', { name: /^Give more: / }).click()
      const card = main(page).getByRole('region', { name: /^More for: / })
      await card.getByLabel('Give more').fill('50')
      const reason = unique('Month end')
      await card.getByLabel('Why').fill(reason)
      await settled(page)
      return {
        page, button: () => card.getByRole('button', { name: 'Give it' }), written: () => card.getByLabel('Why'), words: reason,
        shows: () => expect(budgets).toContainText(reason),
        count: async () => (await rows()).find((one: any) => one.id === id)!.all.given.length,
      }
    },
  },
  'a change that a second administrator agrees to': {
    route: 'settings.approve',
    hears: /^You agreed\. The change holds now\./,
    async open(bench, context) {
      const { page, waiting, count, before } = await waitingChange(bench, context)
      await waiting().getByRole('button', { name: 'Agree' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Agree now' }), shows: isGone(waiting), count: async () => (await count()) - before }
    },
  },
  'a change that a second administrator refuses': {
    route: 'settings.refuse',
    hears: /^The change is refused\./,
    async open(bench, context) {
      const { page, waiting, get } = await waitingChange(bench, context)
      const form = await inDialog(page, waiting().getByRole('button', { name: 'Refuse' }), 'Reason, for the record', 'Refuse it')
      return { page, ...form, shows: isGone(waiting), count: async () => ((await get('settings/proposals')).proposals.length === 0 ? 1 : 0) }
    },
  },
  'a release that is activated': {
    route: 'releases.activate',
    hears: /^bookings \S+ is active now\./,
    async open(bench, context) {
      const { page, one } = await release(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: /^Activate/ }), 'Why?', 'Activate now')
      return { page, ...form, shows: says(page, /^Active$/), count: async () => ((await one()).isActive ? 1 : 0) }
    },
  },
  'a release that is retired': {
    route: 'releases.retire',
    hears: /^bookings \S+ is retired\./,
    async open(bench, context) {
      const { page, one } = await release(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Retire it' }), 'Why?', 'Retire now')
      return { page, ...form, shows: says(page, /^Retired$/), count: async () => ((await one()).state === 'retired' ? 1 : 0) }
    },
  },
  'a release that is deleted': {
    route: 'releases.delete',
    hears: /^bookings \S+ is deleted\./,
    async open(bench, context) {
      const { page, one } = await release(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Delete it' }), 'Why?', 'Delete now')
      return { page, ...form, shows: () => expect(page.getByRole('heading', { level: 1, name: 'Releases' })).toBeVisible(), count: async () => ((await one()) === null ? 1 : 0) }
    },
  },
  'a release from a file': {
    route: 'releases.install',
    hears: /^bookings \S+ is installed\./,
    async open(bench, context) {
      const { base64 } = await bench.tell('bookingRelease', { area: AREA, limit: LIMIT('8000.00'), asFile: true })
      const carries = Buffer.from(base64, 'base64')
      const { page, get } = await at(bench, context, AREA, 'releases', ['operator'])
      const before = (await get('releases?limit=100')).releases.length
      const install = main(page).getByRole('region', { name: 'Install a release from a file' })
      await install.getByLabel('A signed release, such as').setInputFiles({ name: 'bookings.release.tar.gz', mimeType: 'application/gzip', buffer: carries })
      return { page, carries, button: () => install.getByRole('button', { name: 'Install' }), shows: says(page, /^bookings .* is installed$/), count: async () => (await get('releases?limit=100')).releases.length - before }
    },
  },
  // the rules of the organisation hold in every area, so whoever brings them in administers all of them
  'rules of the organization from a file': {
    route: 'organization_rules.take',
    hears: /^Version \d+ holds in every area now\./,
    async open(bench, context) {
      const { page, version, rules } = await atRules(bench, context)
      const number = (version ?? 0) + 1
      const { file } = await bench.tell('rules', { number, rules: {} })
      const carries = Buffer.from(file, 'base64')
      const card = main(page).getByRole('region', { name: 'Rules of the organization' })
      await card.getByLabel('Signed file').setInputFiles({ name: 'rules.json', mimeType: 'application/json', buffer: carries })
      return { page, carries, button: () => card.getByRole('button', { name: 'Take this version' }), shows: says(page, `Version ${number} holds in every area now.`), count: async () => ((await rules()).version?.number ?? 0) - (version ?? 0) }
    },
  },
  'what Studio gets to know of the use': {
    route: 'settings.set',
    hears: /^It waits for another administrator\. Nothing has changed yet\./,
    async open(bench, context) {
      // an area with the reports of use, where nothing of it leaves the network yet
      const area = 'guinea'
      const { page, code } = await atStudio(bench, context)
      const headers = { origin: new URL(bench.address).origin }
      const from = `${bench.address}/api/v1/areas/${area}`
      const waiting = async (): Promise<{ id: string; name: string }[]> => (await (await context.request.get(`${from}/settings/proposals`)).json()).proposals
      for (const { id } of await waiting()) await context.request.post(`${from}/settings/proposals/${id}/refuse`, { headers, data: { reason: 'For a test' } })
      const connected = await context.request.post(`${from}/studio/connection`, { headers, data: { code: await code() } })
      if (!connected.ok()) throw new Error(await connected.text())
      await page.goto(`${bench.address}/areas/${area}/studio`)
      await settled(page)
      const card = main(page).getByRole('region', { name: 'What Studio gets to know of the use' })
      const form = await inDialog(page, card.getByRole('button', { name: 'Change what Studio gets to know of the use' }), 'Reason, for the record', 'Save')
      await dialog(page).getByRole('radio', { name: /^All numbers, and nobody by name/ }).check()
      return {
        page,
        ...form,
        shows: () => expect(card).toContainText('A change of it waits for another administrator.'),
        count: async () => (await waiting()).filter(({ name }) => name === 'tellsUse').length,
      }
    },
  },
  'the rules of Studio come in': {
    route: 'organization_rules.choose',
    hears: /^New versions from Studio come in from now on\./,
    async open(bench, context) {
      // no Studio is here: that this Runtime is connected with one is made up, and nothing else
      await context.route('**/organization-rules', async (route) => {
        const answer = await route.fetch()
        return route.fulfill({ response: answer, json: { ...(await answer.json()), studio: { organization: 'Acme' } } })
      })
      const { page, rules } = await atRules(bench, context)
      await expect(main(page).getByRole('button', { name: 'Take the rules from Studio', exact: true })).toBeVisible()
      await settled(page)
      await main(page).getByRole('button', { name: 'Take the rules from Studio', exact: true }).click()
      const form = page.getByRole('dialog')
      const words = 'We follow the organization'
      await form.getByRole('textbox').fill(words)
      return { page, written: () => form.getByRole('textbox'), words, button: () => form.getByRole('button', { name: 'Take them from now on' }), shows: says(page, 'What Acme approves in Studio holds here within a minute.'), count: async () => ((await rules()).takes === true ? 1 : 0) }
    },
  },
  'let the support look inside': {
    route: 'help_doors.open',
    hears: /can look inside now\./,
    async open(bench, context) {
      const { page, name, card, now } = await atHelp(bench, context)
      await card.getByRole('button', { name: `Let in ${name} …` }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Let in for 4 hours' }), shows: () => expect(card).toContainText('Can look inside'), count: async () => ((await now()).isYes ? 1 : 0) }
    },
  },
  'end a look of the support': {
    route: 'help_doors.close',
    hears: /cannot look inside\./,
    async open(bench, context) {
      const { page, name, card, now } = await atHelp(bench, context, { isOpen: true })
      await card.getByRole('button', { name: `End it now for ${name} …` }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'End it now' }), shows: () => expect(card).toContainText('Over'), count: async () => ((await now()).state === 'ended' ? 1 : 0) }
    },
  },
  'connect with Studio': {
    route: 'studio.connect',
    hears: /^This Runtime is connected with Acme GmbH\./,
    async open(bench, context) {
      const { page, code, now } = await atStudio(bench, context)
      const words = await code()
      const field = () => page.getByLabel('Code from Studio')
      await field().fill(words)
      return { page, written: field, words, button: () => main(page).getByRole('button', { name: 'Connect', exact: true }), shows: says(page, 'Connected with Acme GmbH'), count: async () => ((await now()).connection ? 1 : 0) }
    },
  },
  'disconnect from Studio': {
    route: 'studio.leave',
    hears: /^This Runtime is not connected any more\./,
    async open(bench, context) {
      const { page, now, inDialog } = await atStudio(bench, context, { isConnected: true })
      return { ...(await inDialog(main(page).getByRole('button', { name: 'Disconnect' }), 'Disconnect now')), shows: says(page, /^Not connected\./), count: async () => ((await now()).connection ? 0 : 1) }
    },
  },
  'ask to trust a key': {
    route: 'studio.ask_key',
    hears: /^Asked\. Somebody else has to agree\./,
    async open(bench, context) {
      const { page, name, publicKey, card, now, inDialog } = await atStudio(bench, context)
      const opened = await inDialog(main(page).getByRole('button', { name: 'Add another key' }), 'Ask now')
      await dialog(page).getByLabel('Name of the key').fill(name)
      await dialog(page).getByLabel('Public key').fill(publicKey)
      // a key that a test before asked for can still wait there
      return { ...opened, shows: () => expect(card).toContainText('Waits for a second person'), count: async () => (await now()).requests.filter((one: { name: string }) => one.name === name).length }
    },
  },
  'agree to a key': {
    route: 'studio.agree_key',
    hears: /^The key counts in every area now\./,
    async open(bench, context) {
      const { page, name, publicKey, card, now, theirs, reason, inDialog } = await atStudio(bench, context)
      await theirs('/keys', { name, publicKey, reason })
      await page.reload()
      await settled(page)
      return { ...(await inDialog(card.getByRole('button', { name: `Agree: ${name}` }), 'Trust it now')), shows: () => expect(card).toContainText('Counts'), count: async () => (await now()).keys.filter((one: { name: string }) => one.name === name).length }
    },
  },
  'refuse a key': {
    route: 'studio.refuse_key',
    hears: /^Refused\. The key does not count here\./,
    async open(bench, context) {
      const { page, name, publicKey, card, now, theirs, reason, inDialog } = await atStudio(bench, context)
      await theirs('/keys', { name, publicKey, reason })
      await page.reload()
      await settled(page)
      return { ...(await inDialog(card.getByRole('button', { name: `Refuse: ${name}` }), 'Refuse now')), shows: () => expect(card).toHaveCount(0), count: async () => 1 - (await now()).requests.filter((one: { name: string }) => one.name === name).length }
    },
  },
  'take a key back': {
    route: 'studio.end_key',
    hears: /^The key does not count any more\./,
    async open(bench, context) {
      const { page, name, publicKey, card, now, mine, theirs, reason, inDialog } = await atStudio(bench, context)
      const { requests } = await mine('/keys', { name, publicKey, reason })
      await theirs(`/keys/requests/${requests.find((one: { name: string }) => one.name === name).request}/agree`, { reason })
      await page.reload()
      await settled(page)
      return { ...(await inDialog(card.getByRole('button', { name: `Take back: ${name}` }), 'Take it back now')), shows: () => expect(card).toContainText('Taken back'), count: async () => (await now()).keys.filter((one: { name: string; state: string }) => one.name === name && one.state === 'revoked').length }
    },
  },
  // no Studio is here: what it has is made up, and `studio.integration.ts` holds the way of a file from the real one
  'a release of Studio': {
    route: 'studio.install',
    hears: /^refund 3\.0\.0 is installed\./,
    async open(bench, context) {
      const of = { id: crypto.randomUUID(), package: 'refund', version: '3.0.0' }
      const digest = 'a'.repeat(64)
      let count = 0
      const releases = () => [{ ...of, digest, bytes: 1, state: 'published', installed: count === 0 ? null : { id: of.id, state: 'installed', isActive: false } }]
      await context.route('**/studio/releases', (route) => route.fulfill({ json: { connection: { name: 'Hall 3', organization: 'Acme', heardAt: null, refused: null, clockBehindMs: 0 }, releases: releases() } }))
      const { page } = await at(bench, context, AREA, 'releases', ['operator'])
      const made = (): object => {
        count += 1
        return { release: of, missingConnections: [], missingModels: [], missingReserves: [], missingAccess: [] }
      }
      return { page, made, button: () => page.getByRole('button', { name: 'Install refund 3.0.0 from Studio' }), shows: says(page, 'refund 3.0.0 is installed'), count: async () => count }
    },
  },
  'access for an agent': {
    route: 'identities.put',
    hears: /^This holds from its next call on\./,
    async open(bench, context) {
      const sponsor = unique('Paula')
      await bench.tell('bookings', { area: AREA, sponsor })
      const { page, id, get } = await at(bench, context, AREA, 'access', ['administrator'])
      const list = page.getByRole('region', { name: 'Who answers for agents, and what they may use' })
      await list.getByRole('button', { name: 'Change who answers for “Books refunds”' }).click()
      const day = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10)
      const written = (): Locator => page.getByRole('form', { name: /^Who answers for / }).getByLabel('Last day')
      await written().fill(day)
      await settled(page)
      return { page, written, words: day, button: () => page.getByRole('button', { name: 'Save' }), shows: says(page, 'This holds from its next call on.'), count: async () => (await get('identities')).identities.filter(({ changedBy }: any) => changedBy.id === id).length }
    },
  },
  'the end of the access of an agent': {
    route: 'identities.remove',
    hears: /^“Books refunds” may use no system any more\./,
    async open(bench, context) {
      await bench.tell('bookings', { area: AREA, sponsor: unique('Paula') })
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'])
      await page.getByRole('button', { name: 'Take away the access of “Books refunds”' }).click()
      return { page, button: () => page.getByRole('button', { name: 'Take the access away' }), shows: says(page, '“Books refunds” may use no system any more.'), count: async () => ((await get('identities')).identities.some(({ id }: any) => id === 'refund-booker') ? 0 : 1) }
    },
  },
  'a key': {
    route: 'access_keys.create',
    hears: /^The key of “|^The key was made, but the answer with it got lost/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'])
      await page.getByRole('button', { name: 'Make an access key' }).click()
      const form = page.getByRole('form', { name: 'Make an access key' })
      const name = unique('Export')
      const written = (): Locator => form.getByLabel('What is the program called?')
      await written().fill(name)
      await form.getByRole('radio', { name: 'Auditor' }).check()
      await settled(page)
      return { page, written, words: name, button: () => form.getByRole('button', { name: 'Make the key' }), shows: says(page, /^The key of “|^The key was made, but the answer with it got lost/), count: async () => (await get('access-keys')).keys.filter((key: any) => key.name === name).length }
    },
  },
  'a program of the sign-in service that may ask ours': {
    route: 'access_keys.create',
    hears: /^“.+” can come now with a token of the sign-in service\./,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'plaza', 'access', ['administrator'])
      await page.getByRole('button', { name: 'Make an access key' }).click()
      const form = page.getByRole('form', { name: 'Make an access key' })
      const name = unique('Shop')
      const written = (): Locator => form.getByLabel('What is the program called?')
      await written().fill(name)
      await form.getByRole('radio', { name: /^Platform that asks our agents/ }).check()
      await form.getByRole('radio', { name: /^With a token of the sign-in service/ }).check()
      await form.getByLabel('Its number or name at the sign-in service').fill(name.toLowerCase())
      await settled(page)
      return { page, written, words: name, button: () => form.getByRole('button', { name: 'Add the program' }), shows: says(page, `“${name}” can come now with a token of the sign-in service.`), count: async () => (await get('access-keys')).keys.filter((one: { name: string }) => one.name === name).length }
    },
  },
  'a key that is taken back': {
    route: 'access_keys.revoke',
    hears: /^The key of “.*” does not work any more\./,
    async open(bench, context) {
      const name = unique('Export')
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'], { first: (send) => send('POST', 'access-keys', { name, role: 'auditor', endsAt: new Date(Date.now() + 86_400_000).toISOString() }) })
      await page.getByRole('button', { name: `Take back “${name}”` }).click()
      return { page, button: () => page.getByRole('button', { name: 'Take the key back' }), shows: says(page, `The key of “${name}” does not work any more.`), count: async () => (await get('access-keys')).keys.filter((key: any) => key.name === name && key.revokedAt !== null).length }
    },
  },
  'somebody has left': {
    route: 'people.has_left',
    hears: / has no role in this area any more\./,
    async open(bench, context) {
      const leaves = unique('Ludo')
      await bench.tell('person', { name: leaves, roles: { [AREA]: ['approver'] } })
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'])
      await page.getByRole('button', { name: `${leaves} has left` }).click()
      return { page, button: () => page.getByRole('button', { name: 'Take every role away' }), shows: says(page, `${leaves} has no role in this area any more.`), count: async () => ((await get(`people?search=${leaves}`)).people.length === 0 ? 1 : 0) }
    },
  },
  'somebody is here again': {
    route: 'people.is_back',
    hears: / has the roles of their groups again from the next sign-in on\./,
    async open(bench, context) {
      const back = unique('Luzi')
      const { id } = await bench.tell('person', { name: back, roles: { [AREA]: ['approver'] } })
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'], { first: (send) => send('DELETE', `people/${id}`) })
      await page.getByRole('button', { name: `${back} is here again` }).click()
      return { page, button: () => page.getByRole('button', { name: 'Give the roles of the groups back' }), shows: says(page, `${back} has the roles of their groups again from the next sign-in on.`), count: async () => ((await get(`people-who-left?search=${back}`)).people.length === 0 ? 1 : 0) }
    },
  },
  'that I am away': {
    route: 'me.set_absence',
    hears: /^Saved\. It holds in every area/,
    async open(bench, context) {
      const { page } = await at(bench, context, AREA, 'inbox', ['approver'])
      await page.getByRole('button', { name: 'I am away…' }).click()
      await dialog(page).getByLabel('Last day').fill(inDays(5))
      return { page, button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: says(page, /^You are away until/), count: async () => ((await absenceHere(bench, page)) ? 1 : 0) }
    },
  },
  'that I am back': {
    route: 'me.end_absence',
    hears: /^You are here again\./,
    async open(bench, context) {
      const { page } = await at(bench, context, AREA, 'inbox', ['approver'])
      await page.getByRole('button', { name: 'I am away…' }).click()
      await dialog(page).getByLabel('Last day').fill(inDays(5))
      await dialog(page).getByRole('button', { name: 'Save' }).click()
      const button = (): Locator => page.getByRole('button', { name: 'I am back' })
      await expect(button()).toBeVisible()
      // what was said about the day before is over
      await page.reload()
      return { page, button, shows: says(page, /^You are here again\./), count: async () => ((await absenceHere(bench, page)) ? 0 : 1) }
    },
  },
  'that somebody is away': {
    route: 'people.set_absence',
    hears: /^Saved\. .* is away from /,
    async open(bench, context) {
      const name = unique('Nele')
      await bench.tell('person', { name, roles: { [AREA]: ['approver'] } })
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'])
      await page.getByRole('button', { name: `${name} is away` }).click()
      await dialog(page).getByLabel('Last day').fill(inDays(5))
      return { page, button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: says(page, `Saved. ${name} is away from`), count: async () => ((await get(`people?search=${name}`)).people[0].absence ? 1 : 0) }
    },
  },
  'that somebody is back': {
    route: 'people.end_absence',
    hears: / is back\.$/,
    async open(bench, context) {
      const name = unique('Nele')
      const { id } = await bench.tell('person', { name, roles: { [AREA]: ['approver'] } })
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'], { first: (send) => send('PUT', `people/${id}/absence`, { lastDay: inDays(5) }) })
      await page.getByRole('button', { name: `${name} is back` }).click()
      return { page, button: () => page.getByRole('button', { name: 'Yes, they are back' }), shows: says(page, `${name} is back.`), count: async () => ((await get(`people?search=${name}`)).people[0].absence ? 0 : 1) }
    },
  },
  'another last day of a role': {
    route: 'people.change_role',
    hears: / has the role “Operator” until /,
    async open(bench, context) {
      const name = unique('Nele')
      const { id } = await bench.tell('person', { name, roles: { [AREA]: ['approver'] } })
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'], { first: (send) => send('POST', `people/${id}/roles`, { role: 'operator', do: 'give', reason: 'Stands in.' }) })
      await page.getByRole('button', { name: `Another last day for: Operator of ${name}` }).click()
      const words = 'Until the end of the week.'
      const written = (): Locator => dialog(page).getByLabel('Why? It stands in the record')
      await dialog(page).getByLabel('Last day, if it ends by itself').fill(inDays(5))
      await written().fill(words)
      const count = async (): Promise<number> => (await get(`people?search=${name}`)).people[0].roles.filter(({ untilDay }: { untilDay: string | null }) => untilDay !== null).length
      return { page, written, words, button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: says(page, new RegExp(`^${name} has the role “Operator” until `)), count }
    },
  },
  'a role that is given': {
    route: 'people.change_role',
    hears: / has the role “Auditor” now\./,
    async open(bench, context) {
      const name = unique('Nele')
      await bench.tell('person', { name, roles: { [AREA]: ['approver'] } })
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'])
      await page.getByRole('button', { name: `Give a role to ${name}` }).click()
      const dialog = page.getByRole('dialog', { name: `Give a role to ${name}` })
      const words = 'Checks the books.'
      const written = (): Locator => dialog.getByLabel('Why? It stands in the record')
      await dialog.getByLabel('Role').selectOption('Auditor')
      await written().fill(words)
      return { page, written, words, button: () => dialog.getByRole('button', { name: 'Give the role' }), shows: says(page, `${name} has the role “Auditor” now.`), count: async () => (await get(`role-times?search=${name}&role=auditor`)).times.length }
    },
  },
  'a role that is taken back': {
    route: 'people.change_role',
    hears: / does not have the role “Approver” any more\./,
    async open(bench, context) {
      const name = unique('Nele')
      await bench.tell('person', { name, roles: { [AREA]: ['approver', 'operator'] } })
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'])
      await page.getByRole('button', { name: `Take back: Approver of ${name}` }).click()
      const dialog = page.getByRole('dialog', { name: `Take the role “Approver” back from ${name}?` })
      const words = 'Another team.'
      const written = (): Locator => dialog.getByLabel('Why? It stands in the record')
      await written().fill(words)
      return { page, written, words, button: () => dialog.getByRole('button', { name: 'Take the role back' }), shows: says(page, `${name} does not have the role “Approver” any more.`), count: async () => (await get(`role-times?search=${name}&role=approver`)).times.filter((one: { until: string | null }) => one.until !== null).length }
    },
  },
  'a test message': {
    route: 'channels.test',
    hears: /^The message is on its way to you\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, id } = await at(bench, context, AREA, 'channels', ['operator'])
      const link = await bench.tell('channelPerson', { area: AREA, name: unique('pia'), person: id })
      const arrived = async () => (await bench.tell('channelSays', { area: AREA, kind: 'chat', link: link.id })).texts.length
      return {
        page, button: () => page.getByRole('button', { name: 'Send a test message in Made-up chat' }),
        // it is sent after the page has its answer
        shows: async () => {
          await says(page, /^The message is on its way to you\./)()
          await expect.poll(arrived).toBeGreaterThan(0)
        },
        // two of them do no harm: it counts whether there is one
        count: async () => Math.min(1, await arrived()),
      }
    },
  },
  'the link of somebody': {
    route: 'channel_links.undo',
    hears: / gets no answers in Made-up chat any more\./,
    async open(bench, context) {
      const name = unique('ludo')
      const { id: person } = await bench.tell('person', { name: 'Ludo', roles: { [AREA]: ['approver'] } })
      await bench.tell('channelPerson', { area: AREA, name, person })
      const { page, get } = await at(bench, context, AREA, 'channels', ['administrator'])
      await page.getByRole('button', { name: `Undo the link of ${name} in Made-up chat` }).click()
      return { page, button: () => page.getByRole('button', { name: 'Undo the link', exact: true }), shows: says(page, `${name} gets no answers in Made-up chat any more.`), count: async () => (await get(`channel-links?search=${name}&state=not_linked`)).links.length }
    },
  },
  'an own link': {
    route: 'my_channel_links.undo',
    hears: /^Your link in Made-up chat is undone\./,
    async open(bench, context) {
      const name = unique('Pia')
      const { page, id, get } = await at(bench, context, AREA, 'overview', ['approver'], { name })
      await bench.tell('channelPerson', { area: AREA, name, person: id })
      await page.goto(`${bench.address}/areas/${AREA}/channels`)
      await page.getByRole('button', { name: 'Undo your link in Made-up chat' }).click()
      return { page, button: () => page.getByRole('button', { name: 'Undo the link', exact: true }), shows: says(page, 'Your link in Made-up chat is undone.'), count: async () => 1 - (await get('my-channel-links')).links.length }
    },
  },
  'a test of a ready connection': {
    route: 'connections.test',
    hears: /^Todoist answers, and the account works\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, get } = await at(bench, context, APP_AREA, 'connections/ready/todoist/test', ['operator'])
      const last = async (): Promise<string | null> => ((await get('connections')).connections as Array<{ name: string; ready?: { look: { at: string } | null } }>).find(({ name }) => name === 'with-key')!.ready!.look?.at ?? null
      const before = await last()
      // two of them do no harm: it counts whether there is one
      return { page, button: () => page.getByRole('button', { name: 'Test “with-key”' }), shows: says(page, 'Todoist answers, and the account works.'), count: async () => Number((await last()) !== before) }
    },
  },
  'the account of the area': {
    route: 'connections.take_back_account',
    hears: /^The account of “to-dos” is taken back\./,
    async open(bench, context) {
      const { page, get } = await at(bench, context, APP_AREA, 'overview', ['administrator'])
      await agreed(bench, context, 'connections/to-dos')
      await page.goto(`${bench.address}/areas/${APP_AREA}/connections/ready/todoist/accounts`)
      await page.getByRole('button', { name: 'Take back the account of “to-dos”' }).click()
      const isThere = async (): Promise<boolean> => ((await get('connections')).connections as Array<{ name: string; ready?: { account: { state: string } | null } }>).find(({ name }) => name === 'to-dos')!.ready!.account!.state === 'ready'
      return { page, button: () => page.getByRole('button', { name: 'Yes, take it back' }), shows: says(page, 'The account of “to-dos” is taken back.'), count: async () => Number(!(await isThere())) }
    },
  },
  'an own account': {
    route: 'my_connections.take_back',
    hears: /^The account of “of-each” is taken back\./,
    async open(bench, context) {
      const { page, get } = await at(bench, context, APP_AREA, 'overview', ['builder'])
      await agreed(bench, context, 'my-connections/of-each')
      await page.goto(`${bench.address}/areas/${APP_AREA}/connections/ready/todoist/accounts`)
      await page.getByRole('button', { name: 'Take back your own account of “of-each”' }).click()
      const isThere = async (): Promise<boolean> => ((await get('my-connections')).connections as Array<{ connection: string; state: string }>).find(({ connection }) => connection === 'of-each')!.state === 'ready'
      return { page, button: () => page.getByRole('button', { name: 'Yes, take it back' }), shows: says(page, 'The account of “of-each” is taken back.'), count: async () => Number(!(await isThere())) }
    },
  },
  'values in the traces': {
    route: 'telemetry.show_content',
    hears: /^The traces hold the values of the cases until/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'], { first: (send) => send('DELETE', 'telemetry/content') })
      const written = (): Locator => page.getByLabel('Why the values are needed')
      await written().fill('A step is slow.')
      return { page, written, words: 'A step is slow.', button: () => page.getByRole('button', { name: 'Let the traces hold the values' }), shows: says(page, /^The traces hold the values of the cases until/), count: async () => ((await get('telemetry/content')).until === null ? 0 : 1) }
    },
  },
  'no values in the traces': {
    route: 'telemetry.hide_content',
    hears: /^The traces that go to your collector hold no values of the cases/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, AREA, 'access', ['administrator'], { first: (send) => send('PUT', 'telemetry/content', { reason: 'For a test', until: new Date(Date.now() + 3_600_000).toISOString() }) })
      return { page, button: () => page.getByRole('button', { name: 'Take the values out again now' }), shows: says(page, 'The traces that go to your collector hold no values of the cases'), count: async () => ((await get('telemetry/content')).until === null ? 1 : 0) }
    },
  },
  'a document that is approved': {
    route: 'pages.approve',
    hears: /^It is approved\. Agents may decide with it\./,
    async open(bench, context) {
      const role = unique('lead')
      const name = await bench.tell('document', { owners: [role], title: unique('Returns'), text: 'Within 14 days.' })
      const { page, get } = await at(bench, context, 'finance', `pages/${name.connection}/${encodeURIComponent(name.page)}`, [role])
      const written = (): Locator => page.getByLabel('Note (optional)')
      await written().fill('Checked with the legal team.')
      return { page, written, words: 'Checked with the legal team.', button: () => page.getByRole('button', { name: /^Approve version/ }), shows: says(page, 'It is approved. Agents may decide with it.'), count: async () => (await get('pages')).pages.filter((one: any) => one.page === name.page).length }
    },
  },
  'the approval of a document, withdrawn': {
    route: 'pages.withdraw',
    hears: /^The approval is withdrawn\./,
    async open(bench, context) {
      const role = unique('lead')
      const name = await bench.tell('approvedPage', { owner: role, title: unique('Returns'), text: 'Within 14 days.' })
      const { page, get } = await at(bench, context, 'finance', `pages/${name.connection}/${encodeURIComponent(name.page)}`, [role])
      await page.getByRole('button', { name: 'Withdraw', exact: true }).click()
      return { page, button: () => page.getByRole('button', { name: 'Withdraw the approval' }), shows: says(page, 'The approval is withdrawn.'), count: async () => ((await get('pages')).pages.some((one: any) => one.page === name.page) ? 0 : 1) }
    },
  },
  'a memory service that is connected': {
    route: 'memory.connect_service',
    hears: /^The service is connected\. The entries are on their way\.$/,
    async open(bench, context) {
      const { page, address, card, now } = await memoryPlace(bench, context, { isThere: false })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Connect: Mem0' }), 'Reason, for the record', 'Try it and connect')
      await dialog(page).getByLabel('Address').fill(address)
      await dialog(page).getByLabel('Key', { exact: true }).fill('m0-first')
      await dialog(page).getByRole('checkbox', { name: /^I agree/ }).check()
      return { page, ...form, shows: () => expect(card).toContainText('leaves your network and goes to Mem0.'), count: async () => Number((await now()).service !== null) }
    },
  },
  'a memory service that is tried once more': {
    route: 'memory.try_service',
    hears: /^It does what it should\.$/,
    async open(bench, context) {
      const { page, now } = await memoryPlace(bench, context)
      const before = (await now()).service.tried?.at
      const card = main(page).getByRole('region', { name: 'Mem0' })
      await settled(page)
      return {
        page, button: () => card.getByRole('button', { name: 'Try it again' }),
        // "Tried on ... It does what it should." stands there since it was connected: this is what is said after the press
        shows: () => expect(card.getByText('It does what it should.', { exact: true })).toBeVisible(), count: async () => Number((await now()).service.tried?.at !== before),
      }
    },
  },
  'conversations that are kept at a memory service too': {
    route: 'memory.service_talks',
    hears: /^The conversations are on their way there\.$/,
    async open(bench, context) {
      const { key: _key, texts: _texts, ...where } = await bench.tell('memoryCloud', { kind: 'vertex', fault: 'none' })
      const opened = await at(bench, context, 'sessions-pressed', 'memory/where?service=vertex', ['administrator', 'operator'], {
        first: async (send, get) => {
          const reason = 'For a test.'
          const vertex = async () => (await get('memory-service')).offers.find(({ id }: { id: string }) => id === 'vertex')
          if ((await get('memory-service')).service === null) await send('PUT', 'memory-service/vertex', { ...where, textsLeaveTheNetwork: true, replaces: null, reason })
          else await send('PUT', 'memory-service/vertex/talks', { isOn: false, replaces: (await vertex()).change, reason })
          await expect.poll(async () => { const { service } = await get('memory-service'); return [service.state, service.talks] }, { timeout: 60_000 }).toEqual(['used', null])
        },
      })
      const card = main(opened.page).getByRole('region', { name: 'How it is now' })
      const form = await inDialog(opened.page, card.getByRole('button', { name: 'Keep conversations there too' }), 'Reason, for the record', 'Try it and switch it on')
      await dialog(opened.page).getByRole('checkbox', { name: /^I agree/ }).check()
      return { page: opened.page, ...form, shows: () => expect(card).toContainText('0 conversations stand at Vertex AI Sessions too.'), count: async () => Number((await opened.get('memory-service')).service.talks !== null) }
    },
  },
  'the key of a memory service': {
    route: 'memory.give_service_key',
    hears: /^The key is saved\.$/,
    async open(bench, context) {
      const { page, card, now } = await memoryPlace(bench, context)
      const before = (await now()).service.keyGivenAt
      await card.getByRole('button', { name: 'Another key' }).click()
      const written = (): Locator => dialog(page).getByLabel('Key', { exact: true })
      await written().fill('m0-again')
      return { page, written, words: 'm0-again', button: () => dialog(page).getByRole('button', { name: 'Try it and save' }), shows: () => expect(dialog(page)).toHaveCount(0), count: async () => Number((await now()).service.keyGivenAt !== before) }
    },
  },
  'a memory that comes back from a service': {
    route: 'settings.back',
    hears: /^Agents read from the database of this Runtime again\.$/,
    async open(bench, context) {
      const { page, card, now } = await memoryPlace(bench, context)
      const form = await inDialog(page, card.getByRole('button', { name: 'Bring it back' }), 'Reason, for the record', 'Bring it back')
      return { page, ...form, shows: () => expect(card.getByRole('listitem').first()).toContainText('Used now'), count: async () => Number([undefined, 'leaving'].includes((await now()).service?.state)) }
    },
  },
  'an entry that is written to a memory service again': {
    route: 'memory.settle_differences',
    hears: /^1 entry is written there again\.$/,
    async open(bench, context) {
      const { page, changed } = await memoryPlace(bench, context, { path: 'memory/service', isChanged: true })
      await main(page).getByRole('checkbox', { name: 'This one' }).check()
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Write them there again' }), 'Reason, for the record', 'Write them there again')
      return { page, ...form, shows: says(page, 'Everything stands there as it stands here.'), count: async () => 1 - (await changed()) }
    },
  },
  'an entry that is deleted here as in a memory service': {
    route: 'memory.settle_differences',
    hears: /^1 entry is deleted here too\.$/,
    async open(bench, context) {
      const { page, changed } = await memoryPlace(bench, context, { path: 'memory/service', isChanged: true })
      await main(page).getByRole('checkbox', { name: 'This one' }).check()
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Delete them here too' }), 'Reason, for the record', 'Delete them here too')
      return { page, ...form, shows: says(page, 'Everything stands there as it stands here.'), count: async () => 1 - (await changed()) }
    },
  },
  'a memory service that nobody asks to delete any more': {
    route: 'memory.give_up_service',
    hears: /^Nobody asks the service any more\.$/,
    async open(bench, context) {
      const { page, card, now } = await memoryPlace(bench, context, { isLeft: true })
      const form = await inDialog(page, card.getByRole('button', { name: 'Stop asking' }), 'Reason, for the record', 'Stop asking')
      return { page, ...form, shows: () => expect(card).toContainText(/nobody asks for (it|them) any more\./), count: async () => Number((await now()).service === null) }
    },
  },
  'something found worth keeping that is kept': {
    route: 'memory.answer_proposal',
    hears: /^(Kept\. The agent reads it in later cases|It does not wait any more)\.$/,
    async open(bench, context) {
      const { id, run } = await bench.tell('remembered', { area: 'annals', value: unique('C'), texts: ['Pays late.'] })
      const text = `Wants mail, ${id}.`
      await bench.tell('proposed', { area: 'annals', memory: id, run, facts: [{ text, sentence: 'Please write mails.' }] })
      const { page, get } = await at(bench, context, 'annals', 'memory/waiting', ['operator'])
      const waits = (): Locator => main(page).getByRole('listitem', { name: text })
      return { page, button: () => waits().getByRole('button', { name: 'Keep', exact: true }), shows: isGone(waits), count: async () => (await get(`memory/${id}`)).entries.length - 1 }
    },
  },
  'two entries that say the same, of which one stays': {
    route: 'memory.repair',
    hears: /^(Joined\. One entry stays, and the other one is deleted|It does not have to be repaired any more)\.$/,
    async open(bench, context) {
      await bench.tell('forgotten')
      const customer = unique('C')
      await bench.tell('sentByProgram', { area: 'darning', entries: ['Wants mails.', 'wants mails'].map((text) => ({ owner: { customer }, text })) })
      await bench.tell('lookedAtMemory')
      const { page, get } = await at(bench, context, 'darning', 'memory/repair?what=same', ['operator'])
      const found = (): Locator => main(page).locator('[data-finding]').filter({ hasText: customer })
      await expect(found()).toBeVisible()
      await settled(page)
      return { page, button: () => found().getByRole('button', { name: 'Join' }), shows: isGone(found), count: async () => 2 - (await get(`memory?search=${customer}`)).memories.reduce((sum: number, one: { entries: number }) => sum + one.entries, 0) }
    },
  },
  'old entries that the nightly look has found, deleted together': {
    route: 'memory.delete_found',
    hears: /^(1 entry is deleted\.|They are deleted\.)$/,
    async open(bench, context) {
      await bench.tell('forgotten')
      await bench.tell('leftBehind', { value: unique('C'), texts: ['Had a fax once.'], days: 50 })
      await bench.tell('lookedAtMemory')
      const { page, get } = await at(bench, context, 'darning', 'memory/repair?what=old', ['operator'])
      await settled(page)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Delete all of them' }), 'Why?', 'Delete them')
      return { page, ...form, shows: says(page, 'Nothing of this kind has to be repaired.'), count: async () => 1 - (await get('memory-health')).open.old }
    },
  },
  'a look at the memory before the night': {
    route: 'memory.look',
    // it says when somebody last looked, in minutes: twice in one minute is the same sentence
    looksAsBefore: true,
    hears: /^The Runtime has looked at everything\.$/,
    async open(bench, context) {
      await bench.tell('forgotten')
      await bench.tell('lookedAtMemory')
      const { page } = await at(bench, context, 'darning', 'memory/repair', ['operator'])
      const button = (): Locator => main(page).getByRole('button', { name: 'Look now' })
      await expect(button()).toBeEnabled()
      await settled(page)
      return { page, button, shows: () => expect(button()).toBeEnabled({ timeout: 15_000 }), count: async () => (await bench.tell('looksAtMemory')).count }
    },
  },
  'entries from before there were kinds that get one': {
    route: 'memory.give_old_kinds',
    hears: /^(It has begun\. It goes on when you leave this page|The entries have been looked at)\.$/,
    async open(bench, context) {
      const area = 'labelling-pressed'
      await bench.tell('forgotten', { area })
      await bench.tell('remembered', { area, value: unique('C'), texts: ['Pays within 45 days.', 'ok'], isOld: true })
      const { page, get } = await at(bench, context, area, 'memory', ['operator'])
      await main(page).getByRole('button', { name: 'Give them a kind' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Begin' }), shows: isGone(() => main(page).getByRole('button', { name: 'Give them a kind' })), count: async () => (await get('memory-old-kinds')).job?.number ?? 0 }
    },
  },
  'an entry of a memory that is corrected': {
    route: 'memory.correct',
    hears: /^The entry is corrected\./,
    async open(bench, context) {
      const { page, first, entries } = await memory(bench, context)
      const form = await inDialog(page, first().getByRole('button', { name: 'Correct' }), 'Why?', 'Save')
      const written = (): Locator => dialog(page).getByLabel('What the agent remembers')
      await written().fill('Wants mail.')
      return { page, ...form, written, words: 'Wants mail.', shows: async () => { await expect(dialog(page)).toHaveCount(0); await expect(first()).toContainText('Wants mail.') }, count: async () => (await entries())![0].versions.length - 1 }
    },
  },
  'the kind and the weight of an entry of a memory': {
    route: 'memory.set_entry',
    hears: /^The kind and the weight are saved\./,
    async open(bench, context) {
      const { page, first, entries } = await memory(bench, context, 'cabinet-pressed')
      await first().getByRole('button', { name: 'Kind and weight' }).click()
      await page.waitForTimeout(750)
      const written = (): Locator => dialog(page).getByRole('combobox', { name: 'Kind', exact: true })
      await written().selectOption('Preference')
      return {
        page, button: () => dialog(page).getByRole('button', { name: 'Save' }), written, words: 'preference',
        shows: async () => { await expect(dialog(page)).toHaveCount(0); await expect(first()).toContainText('Preference') }, count: async () => Number((await entries())!.find(({ number }) => number === 1).kindBy === 'person'),
      }
    },
  },
  'an entry of a memory that is deleted': {
    route: 'memory.delete_entry',
    hears: /^The entry is deleted\./,
    async open(bench, context) {
      const { page, first, entries } = await memory(bench, context)
      const form = await inDialog(page, first().getByRole('button', { name: 'Delete' }), 'Why?', 'Delete it')
      return { page, ...form, shows: isGone(first), count: async () => 2 - (await entries())!.length }
    },
  },
  'a memory that is deleted': {
    route: 'memory.delete',
    hears: /^Everything in this memory is deleted\./,
    async open(bench, context) {
      const { page, entries } = await memory(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Delete everything' }), 'Why?', 'Delete everything')
      return { page, ...form, shows: () => expect(page.getByLabel(/, or the number of a customer$/)).toBeVisible(), count: async () => ((await entries()) === null ? 1 : 0) }
    },
  },
  'a memory that has to stay for a legal case': {
    route: 'memory.hold',
    hears: /^From now on nothing deletes this memory\.$/,
    async open(bench, context) {
      const { page, entries } = await memory(bench, context, 'annals')
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Keep for a legal case' }), 'Why?', 'Keep it')
      return { page, ...form, shows: () => expect(main(page)).toContainText('This has to stay for a legal case.'), count: async () => Number((await entries())!.every((one) => one.isHeld)) }
    },
  },
  'a memory that may go again': {
    route: 'memory.end_hold',
    hears: /^The entries can be deleted again\.$/,
    async open(bench, context) {
      const { page, entries } = await memory(bench, context, 'annals')
      const { button } = await inDialog(page, main(page).getByRole('button', { name: 'Keep for a legal case' }), 'Why?', 'Keep it')
      await button().click()
      await expect(dialog(page)).toHaveCount(0)
      await settled(page)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'It may go again' }), 'Why?', 'Let it go again')
      return { page, ...form, shows: isGone(() => main(page).getByText('This has to stay for a legal case.')), count: async () => Number((await entries())!.every((one) => !one.isHeld)) }
    },
  },
  'everything about somebody that is deleted with every agent': {
    route: 'memory.delete_subject',
    hears: /^(2 entries are deleted|Everything about it is deleted)\.$/,
    async open(bench, context) {
      const value = unique('S')
      const { id } = await bench.tell('remembered', { area: 'annals', field: 'employee_id', value, name: 'travel', agent: 'trip-booker', texts: ['Travels by train.'] })
      await bench.tell('remembered', { area: 'annals', field: 'employee_id', value, name: 'expenses', agent: 'receipt-reader', texts: ['Pays late.'] })
      const { page, get } = await at(bench, context, 'annals', `memory/${id}`, ['operator'])
      await settled(page)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Delete with every agent' }), 'Why?', 'Delete everything about it')
      return { page, ...form, shows: () => expect(page.getByLabel(/, or the number of a customer$/)).toBeVisible(), count: async () => ((await get(`memory?search=${value}`)).memories.length === 0 ? 1 : 0) }
    },
  },
  'everything about a number that is brought to another one': {
    route: 'memory.move',
    hears: /^2 entries are at C-\S+ now\.$/,
    async open(bench, context) {
      const [value, to] = [unique('S'), unique('C')]
      const { id } = await bench.tell('remembered', { area: 'annals', field: 'employee_id', value, name: 'travel', agent: 'trip-booker', texts: ['Travels by train.'] })
      await bench.tell('remembered', { area: 'annals', field: 'employee_id', value, name: 'expenses', agent: 'receipt-reader', texts: ['Pays late.'] })
      const { page, get } = await at(bench, context, 'annals', `memory/${id}`, ['operator'])
      await settled(page)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Bring to another number' }), 'Why?', 'Bring it there')
      await dialog(page).getByLabel('Number, name or address of the record that is left').fill(to)
      return { page, ...form, shows: () => expect(main(page).getByText(`employee_id ${to}`).first()).toBeVisible(), count: async () => (await get(`memory?search=${to}`)).memories.length / 2 }
    },
  },
  'entries that nobody has used for a year, deleted together': {
    route: 'memory.delete_unused',
    hears: /^(\d+ entr(y is|ies are) deleted\.|What nobody has used is deleted\.$)/,
    async open(bench, context) {
      const { id } = await bench.tell('remembered', { area: 'annals', value: unique('C'), texts: ['Wants letters on paper.'] })
      await bench.tell('longAgo', { memory: id, days: 500 })
      const { page, get } = await at(bench, context, 'annals', 'memory/unused', ['operator'])
      await settled(page)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Delete them together' }), 'Why?', 'Delete them')
      return { page, ...form, shows: () => expect(main(page)).toContainText('Every entry was used or written within the last year.'), count: async () => ((await get('memory-unused')).entries.length === 0 ? 1 : 0) }
    },
  },
  'something found about me that I refuse': {
    route: 'my_memory.refuse_proposal',
    hears: /^(Not kept\. The same sentence is not proposed again|It does not wait any more)\.$/,
    async open(bench, context) {
      const email = `${unique('mia')}@acme.test`
      const { id, run } = await bench.tell('remembered', { area: 'annals', field: 'employee_email', value: email, texts: ['Prefers trains.'] })
      await bench.tell('proposed', { area: 'annals', memory: id, run, facts: [{ text: 'Works from home.', sentence: 'I am at home on Fridays.' }] })
      await bench.signInAs(context, 'Mia', {}, { email })
      const page = await context.newPage()
      await page.goto(`${bench.address}/areas/annals/memory/me`)
      const waits = (): Locator => main(page).getByRole('listitem', { name: 'Works from home.' })
      return { page, button: () => waits().getByRole('button', { name: 'Not', exact: true }), shows: isGone(waits), count: async () => 1 - (await (await page.request.get(`${bench.address}/api/v1/areas/annals/my-memory`)).json()).proposals.length }
    },
  },
  'an entry about me that I correct': {
    route: 'my_memory.correct',
    hears: /^The entry is corrected\./,
    async open(bench, context) {
      const { page, first, entries, inDialog } = await aboutMe(bench, context)
      const form = await inDialog(first().getByRole('button', { name: 'Correct' }), 'Save')
      const written = (): Locator => dialog(page).getByLabel('What the agent remembers')
      await written().fill('Wants mail.')
      return { page, ...form, written, words: 'Wants mail.', shows: async () => { await expect(dialog(page)).toHaveCount(0); await expect(first()).toContainText('Wants mail.') }, count: async () => (await entries()).find((one) => one.number === 1).older.length }
    },
  },
  'an entry about me that I delete': {
    route: 'my_memory.delete_entry',
    hears: /^The entry is deleted\./,
    async open(bench, context) {
      const { page, first, entries, inDialog } = await aboutMe(bench, context)
      return { page, ...(await inDialog(first().getByRole('button', { name: 'Delete' }), 'Delete it')), shows: isGone(first), count: async () => 2 - (await entries()).length }
    },
  },
  'that nothing new is remembered about me': {
    route: 'my_memory.object',
    hears: /^From now on nothing new is remembered about you\.$/,
    async open(bench, context) {
      const { page, inDialog } = await aboutMe(bench, context)
      const since = async (): Promise<number> => ((await (await page.request.get(`${bench.address}/api/v1/areas/annals/my-memory`)).json()).objectedAt === null ? 0 : 1)
      return { page, ...(await inDialog(main(page).getByRole('button', { name: 'Remember nothing about me' }), 'Remember nothing new')), shows: () => expect(main(page)).toContainText(/Since .+ nothing new is remembered about you/), count: since }
    },
  },
  'that something is remembered about me again': {
    route: 'my_memory.end_objection',
    hears: /^Something can be remembered about you again\.$/,
    async open(bench, context) {
      const { page, inDialog } = await aboutMe(bench, context)
      const since = async (): Promise<number> => ((await (await page.request.get(`${bench.address}/api/v1/areas/annals/my-memory`)).json()).objectedAt === null ? 1 : 0)
      await (await inDialog(main(page).getByRole('button', { name: 'Remember nothing about me' }), 'Remember nothing new')).button().click()
      await expect(dialog(page)).toHaveCount(0)
      return { page, ...(await inDialog(main(page).getByRole('button', { name: 'Allow it again' }), 'Yes, allow it')), shows: () => expect(main(page).getByRole('button', { name: 'Remember nothing about me' })).toBeVisible(), count: since }
    },
  },
  'everything about me that I delete': {
    route: 'my_memory.delete',
    hears: /^(2 entries are deleted|Nothing is kept about you any more)\.$/,
    async open(bench, context) {
      const { page, entries, inDialog } = await aboutMe(bench, context)
      return { page, ...(await inDialog(main(page).getByRole('button', { name: 'Delete all' }), 'Delete all of it')), shows: () => expect(main(page)).toContainText('Nothing is kept about you any more.'), count: async () => ((await entries()).length === 0 ? 1 : 0) }
    },
  },
  'a value of a workflow that is corrected': {
    route: 'kept.correct',
    hears: /^The value is corrected\./,
    async open(bench, context) {
      const { page, now } = await kept(bench, context, { name: 'letters-of-customer', value: 6, key: unique('C') })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Correct' }), 'Why?', 'Save')
      const written = (): Locator => dialog(page).getByLabel('New value')
      await written().fill('4')
      return { page, ...form, written, words: '4', shows: async () => { await expect(dialog(page)).toHaveCount(0); await expect(main(page).getByRole('figure')).toContainText('4') }, count: async () => (await now()).changes.filter((one: any) => one.by !== null).length }
    },
  },
  'an entry that is taken out of a long list': {
    route: 'kept.delete_entry',
    hears: /^The entry is taken out\./,
    async open(bench, context) {
      const print = unique('paper')
      const { page, now } = await kept(bench, context, { name: 'seen', value: [print, unique('paper')] })
      await page.getByLabel('Is this in the list?').fill(print)
      await page.getByRole('button', { name: 'Look' }).click()
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Take it out' }), 'Why?', 'Take it out')
      return { page, ...form, shows: isGone(() => main(page).getByRole('button', { name: 'Take it out' })), count: async () => (await now()).changes.filter((one: any) => one.by !== null).length }
    },
  },
  'a value of a workflow that is deleted': {
    route: 'kept.delete',
    hears: /^The value is deleted\./,
    async open(bench, context) {
      const { page, now } = await kept(bench, context, { name: 'letters-of-customer', value: 6, key: unique('C') })
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Delete' }), 'Why?', 'Delete it')
      return { page, ...form, shows: () => expect(page.getByLabel(/, or the number of a customer$/)).toBeVisible(), count: async () => ((await now()) === null ? 1 : 0) }
    },
  },
  'a changed source that is still right': {
    route: 'sources.confirm',
    hears: /^This entry is right again, or its owner has confirmed it\./,
    async open(bench, context) {
      const id = unique('bill')
      await bench.tell('changedSource', { id })
      const { page, get } = await at(bench, context, 'finance', `sources/refunds/object/${id}`, ['finance-lead'])
      return { page, button: () => page.getByRole('button', { name: 'It is still right' }), shows: says(page, 'This entry is right again, or its owner has confirmed it.'), count: async () => (JSON.stringify(await get('source-changes')).includes(id) ? 0 : 1) }
    },
  },
  'an answer that was not right, and its owner has looked at it': {
    route: 'sources.end_not_right',
    hears: /^You have looked at it\. When somebody says it again, it comes back\./,
    async open(bench, context) {
      const area = 'figures-five'
      await bench.tell('figures', { area })
      const { page, get } = await at(bench, context, area, 'sources', ['finance-lead', 'sales-head'], { first: async (send, get) => {
        await send('POST', 'conversations', { package: 'figures', agent: 'figures', text: 'How did turnover change by month in 2026, compared with 2025?' })
        const [{ id }] = (await get('conversations')).conversations
        const answer = async (): Promise<any> => (await get(`conversations/${id}/messages`)).messages[1]
        await expect.poll(async () => (await answer()).state).toBe('answered')
        const { run } = await answer()
        await expect.poll(async () => (await get(`runs/${run}/quality`)).mayMark).toBe(true)
        await send('PUT', `runs/${run}/mark`, { good: false, wrong: 'time' })
      } })
      const mine = async (): Promise<number> => (await get('answers-not-right')).entries.filter(({ mayEnd }: { mayEnd: boolean }) => mayEnd).length
      const before = await mine()
      return { page, button: () => page.getByRole('button', { name: 'I have looked at it' }).first(), shows: () => expect(page.getByRole('button', { name: 'I have looked at it' })).toHaveCount(before - 1), count: async () => before - (await mine()) }
    },
  },
  'a changed tool': {
    route: 'tools.confirm_change',
    hears: /^This tool is right again, or its owner has confirmed it\./,
    async open(bench, context) {
      const id = unique('pay')
      await bench.tell('changedTool', { id })
      const { page, get } = await at(bench, context, 'finance', `tools/refunds/action/${id}`, ['finance-lead'])
      return { page, button: () => page.getByRole('button', { name: 'Use the new tool' }), shows: says(page, 'This tool is right again, or its owner has confirmed it.'), count: async () => (JSON.stringify(await get('tool-changes')).includes(id) ? 0 : 1) }
    },
  },
  'a higher class of a case': {
    route: 'runs.raise_class',
    hears: /^It is OFFICIAL from now on\./,
    async open(bench, context) {
      const { page, run, get } = await classed(bench, context, 'Good morning')
      await main(page).getByRole('button', { name: 'Give it a class' }).click()
      const written = (): Locator => dialog(page).getByLabel('New class')
      await written().selectOption('official')
      return {
        page, written, words: 'official', button: () => dialog(page).getByRole('button', { name: 'Give it this class' }), shows: () => expect(page.locator('[data-class=official]')).toBeVisible(),
        count: async () => (await get(`runs/${run}/class`)).why.length,
      }
    },
  },
  'a message that waits for the morning, and cannot': {
    route: 'runs.let_out',
    hears: /^It goes out now\.$/,
    async open(bench, context) {
      const area = 'nightwatch'
      const { id: sponsor } = await bench.signInAs(context, unique('Ada'), { [area]: ['administrator'] })
      const { hours } = await bench.tell('textsPeople', { area, sponsor })
      const text = unique('Your invoice is open')
      let run = ''
      const { page } = await at(bench, context, area, 'runs', ['operator', 'administrator'], {
        async first(send, get) {
          const now = (await get('settings')).settings.find((one: { name: string }) => one.name === 'nightRest')
          if (now?.value?.hours !== hours) await send('PUT', 'settings/nightRest', { value: { hours, freeDays: [] }, replaces: now?.change?.number ?? null, reason: 'Nobody wants this at night' })
          run = (await bench.tell('speaks', { area, workflow: 'text-at-once', input: { to: '+81 3 1234 5678', text } })).runId
          await expect.poll(async () => (await get(`runs/${run}`)).waitsFor?.length ?? 0, { timeout: 20_000 }).toBe(1)
        },
      })
      await page.goto(`${bench.address}/areas/${area}/runs/${run}`)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Send it now', exact: true }), 'Why can it not wait?', 'Send it at once')
      const sent = async (): Promise<number> => (await bench.tell('stock', { area })).asked.filter(({ body }: { body: string }) => body.includes(text)).length
      return { page, ...form, shows: says(page, / did not let .* wait for the morning\./), count: sent }
    },
  },
  'a lower class that somebody asks for': {
    route: 'runs.ask_lower_class',
    hears: /^Asked\. Until another person agrees, the class stays as it is\./,
    async open(bench, context) {
      const { page, run, get } = await classed(bench, context, PROTECTED)
      const opened = await inDialog(page, main(page).getByRole('button', { name: 'Ask for a lower class' }), 'Why it can be lower', 'Ask')
      await dialog(page).getByLabel(/^Now it is PROTECTED/).selectOption('official')
      return { page, ...opened, shows: () => expect(page.locator('[data-change]')).toBeVisible(), count: async () => (await get(`runs/${run}/class`)).changes.length }
    },
  },
  'a second person who agrees to a lower class': {
    route: 'class_changes.decide',
    hears: /^The lower class counts from now on\./,
    async open(bench, context) {
      const other = await context.browser()!.newContext()
      const { run } = await classed(bench, other, PROTECTED, { askedFor: 'official' })
      await other.close()
      const { page, get } = await at(bench, context, CLASS_AREA, `runs/${run}`, OFFICER)
      await main(page).getByRole('button', { name: 'Agree: The case itself', exact: true }).click()
      const written = (): Locator => dialog(page).getByRole('textbox')
      await written().fill('Seen in the papers.')
      return {
        page, written, words: 'Seen in the papers.', button: () => dialog(page).getByRole('button', { name: 'Agree', exact: true }), shows: () => expect(page.locator('[data-class=official]')).toBeVisible(),
        count: async () => (await get(`runs/${run}/class`)).changes.filter(({ decided }: { decided: object | null }) => decided !== null).length,
      }
    },
  },
  'a problem that somebody has seen': {
    route: 'troubles.note',
    hears: /^Noted: you have seen it\./,
    async open(bench, context) {
      const message = unique('Something')
      await bench.tell('trouble', { area: AREA, code: `moon.${message.toLowerCase()}`, about: {}, message })
      const { page, get } = await at(bench, context, AREA, 'problems', ['operator'])
      const entry = main(page).getByRole('listitem').filter({ hasText: message })
      const button = (): Locator => entry.getByRole('button', { name: 'I have seen it' })
      return { page, button, shows: isGone(button), count: async () => (JSON.stringify(await get('troubles')).includes(message) ? 0 : 1) }
    },
  },
  'a choice of the numbers above the runs': {
    route: 'run_look.choose',
    hears: /^Your choice is kept\./,
    async open(bench, context) {
      const { releaseId } = await bench.tell('bookings', { area: 'odometer', looks: true, pays: true })
      await bench.tell('runsWithNumbers', { area: 'odometer', release: releaseId, groups: [{ name: 'few', count: 3, from: 3, to: 0.1 }] })
      const { page, get } = await at(bench, context, 'odometer', 'runs', ['operator'])
      const cards = main(page).locator('[data-card]')
      await expect(cards).toHaveCount(6)
      await settled(page)
      await main(page).getByRole('button', { name: 'Choose six of twelve' }).click()
      await dialog(page).getByRole('checkbox', { name: /^Tokens/ }).uncheck()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Show these' }), shows: () => expect(cards).toHaveCount(5), count: async () => ((await get('run-look')).cards.length === 5 ? 1 : 0) }
    },
  },
  'the columns of the table of runs': {
    route: 'run_look.choose',
    hears: /^The columns are changed\./,
    async open(bench, context) {
      const { releaseId } = await bench.tell('bookings', { area: 'colonnade', looks: true, pays: true })
      await bench.tell('runsToFind', { area: 'colonnade', count: 3, release: releaseId })
      const { page, get } = await at(bench, context, 'colonnade', 'runs', ['operator'])
      const heads = main(page).getByRole('columnheader')
      const files = heads.filter({ hasText: 'Files' })
      await expect(files).toHaveCount(0)
      await settled(page)
      await main(page).getByRole('button', { name: /^Columns/ }).click()
      await dialog(page).getByRole('checkbox', { name: 'Files', exact: true }).check()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Use these' }), shows: () => expect(files).toHaveCount(1), count: async () => ((await get('run-look')).chosen.includes('run') ? 1 : 0) }
    },
  },
  'runs that are saved as a file': {
    route: 'run_files.make',
    hears: /^The file is being made\./,
    async open(bench, context) {
      const { page, place, files } = await fileOfRuns(bench, context)
      // it is ready within a second, and then the button makes another one
      return { page, button: () => place.getByRole('button', { name: /^(?:Save the file|It is being made …|Make a new one)$/ }), shows: () => expect(place.getByRole('listitem')).toHaveCount(1), count: async () => (await files()).length }
    },
  },
  'a file of runs that is deleted': {
    route: 'run_files.delete',
    hears: /^The file .+ is deleted\./,
    async open(bench, context) {
      const { page, place, files } = await fileOfRuns(bench, context, { isThere: true })
      await expect(place.getByRole('link', { name: /^Save/ })).toBeVisible()
      const button = (): Locator => place.getByRole('button', { name: /^Delete/ })
      return { page, button, shows: isGone(button), count: async () => 1 - (await files()).length }
    },
  },
  'a view of the runs that is saved': {
    route: 'run_views.add',
    hears: /^The view “.+” is saved\./,
    async open(bench, context) {
      const { page, view, chosen } = await views(bench, context)
      const name = unique('Last week')
      await saveAs(page, 'This view …')
      const written = (): Locator => dialog(page).getByLabel('Name')
      await written().fill(name)
      return { page, written, words: name, button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: () => expect(chosen()).toHaveText(name), count: async () => ((await view(name)) ? 1 : 0) }
    },
  },
  'a view of the runs that shows something else from now on': {
    route: 'run_views.change',
    hears: /^The view “.+” is saved\./,
    async open(bench, context) {
      const { page, view, viewName, chosen } = await views(bench, context)
      await page.goto(page.url().replace('5000', '9000'))
      await settled(page)
      await saveAs(page, 'This view …')
      await dialog(page).getByRole('radio', { name: `Change the view “${viewName}”` }).check()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: async () => { await expect(dialog(page)).toHaveCount(0); await expect(chosen()).toHaveText(viewName) }, count: async () => (await view()).version - 1 }
    },
  },
  'a view of the runs that is shared': {
    route: 'run_views.change',
    hears: /^The view “.+” is changed\./,
    async open(bench, context) {
      const { page, view, viewName } = await views(bench, context)
      await main(page).getByRole('button', { name: 'Rename or share' }).click()
      await dialog(page).getByRole('checkbox', { name: /^Share it with everybody/ }).check()
      return { page, written: () => dialog(page).getByLabel('Name'), words: viewName, button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: () => expect(dialog(page)).toHaveCount(0), count: async () => (await view()).version - 1 }
    },
  },
  'a view of the runs that is deleted': {
    route: 'run_views.delete',
    hears: /^The view “.+” is deleted\./,
    async open(bench, context) {
      const { page, view } = await views(bench, context)
      const button = (): Locator => main(page).getByRole('button', { name: 'Delete view' })
      await button().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Delete it' }), shows: isGone(button), count: async () => ((await view()) ? 0 : 1) }
    },
  },
  'a question about runs': {
    route: 'run_questions.ask',
    hears: /^Your question is on its way\./,
    async open(bench, context) {
      const { page, box, questions } = await askingAboutRuns(bench, context)
      const words = unique('How many runs were there with')
      const written = (): Locator => box.getByRole('textbox', { name: 'Your question about runs' })
      await written().fill(words)
      const asked = async (): Promise<number> => (await questions()).filter(({ text }) => text === words).length
      return { page, written, words, button: () => box.getByRole('button', { name: 'Ask', exact: true }), shows: () => expect(box.getByRole('region').getByText(words)).toBeVisible(), count: asked }
    },
  },
  'a question about runs that is stopped': {
    route: 'run_questions.stop',
    hears: /^The question is stopped\./,
    async open(bench, context) {
      const { page, box, questions } = await askingAboutRuns(bench, context, { waitMs: 15_000, isAsked: true })
      const button = (): Locator => box.getByRole('button', { name: 'Stop', exact: true })
      return { page, button, shows: () => expect(box.getByText('You have stopped this question.')).toBeVisible(), count: async () => ((await questions())[0]!.state === 'stopped' ? 1 : 0) }
    },
  },
  'a conversation about runs that begins again': {
    route: 'run_questions.forget',
    hears: /^Your questions and answers are deleted\./,
    async open(bench, context) {
      const { page, box, questions } = await askingAboutRuns(bench, context, { isAsked: true })
      const button = (): Locator => box.getByRole('button', { name: 'Start again' })
      return { page, button, shows: isGone(button), count: async () => ((await questions()).length === 0 ? 1 : 0) }
    },
  },
  'the model and the money of questions about runs': {
    route: 'settings.set',
    hears: /^It is changed, and holds within five seconds\./,
    async open(bench, context) {
      const { page, box, money } = await askingAboutRuns(bench, context)
      const form = await inDialog(page, box.getByRole('button', { name: 'Model and money' }), 'Reason, for the record', 'Save')
      const next = `${(Number(await money()) % 80) + 1}.00`
      await dialog(page).getByLabel('US dollars for a day').fill(next)
      return { page, ...form, shows: () => expect(box).toContainText(new RegExp(`of USD\\s${next.replace('.', '\\.')} used today`)), count: async () => ((await money()) === next || Number(await money()) === Number(next) ? 1 : 0) }
    },
  },
  'the translation of an approval': {
    route: 'approvals.translate',
    isToldBySecond: true,
    hears: /Below each text stands what it says in German/,
    open: (bench, context) => toTranslate(bench, context, 'ask'),
  },
  'the translation of a question': {
    route: 'questions.translate',
    isToldBySecond: true,
    hears: /Below each text stands what it says in German/,
    open: (bench, context) => toTranslate(bench, context, 'question'),
  },
  'the model and the money of translations': {
    route: 'settings.set',
    hears: /^It is changed, and holds within five seconds\./,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'dragoman', 'models', ['administrator'])
      const card = main(page).getByRole('region', { name: 'Reading in your own language' })
      const money = async (): Promise<string> => (await get('settings')).settings.find(({ name }: { name: string }) => name === 'translations').value.money
      const form = await inDialog(page, card.getByRole('button', { name: 'Model and money' }), 'Reason, for the record', 'Save')
      const next = `${(Number(await money()) % 80) + 1}.00`
      await dialog(page).getByLabel('US dollars for a day').fill(next)
      return { page, ...form, shows: () => expect(card).toContainText(new RegExp(`USD\\s${next.replace('.', '\\.')}`)), count: async () => (Number(await money()) === Number(next) ? 1 : 0) }
    },
  },
  'a tag on a run': {
    route: 'runs.tag',
    hears: /^“.+” is a tag of this run now\./,
    async open(bench, context) {
      const { releaseId } = await bench.tell('bookings', { area: 'knoll', looks: true, pays: true })
      await bench.tell('runsToFind', { area: 'knoll', count: 3, release: releaseId })
      const tag = unique('to look at')
      const { page, get } = await at(bench, context, 'knoll', 'runs/found-knoll-1', ['operator'])
      await settled(page)
      const written = (): Locator => main(page).getByRole('textbox', { name: 'New tag' })
      await written().fill(tag)
      return { page, written, words: tag, button: () => main(page).getByRole('button', { name: 'Add', exact: true }), shows: () => expect(main(page).getByRole('listitem').filter({ hasText: tag })).toBeVisible(), count: async () => (await get('runs/found-knoll-1')).facts.tags.filter((one: string) => one === tag).length }
    },
  },
  'a domain whose people may be asked': {
    route: 'outside_rules.allow_domain',
    hears: /^People at .+ may be asked\./,
    async open(bench, context) {
      const domain = `${unique('partner')}.test`
      const { page, get } = await at(bench, context, AREA, 'outside', ['administrator'])
      await main(page).getByRole('button', { name: 'Allow a domain' }).click()
      await dialog(page).getByLabel('Domain').fill(domain)
      const form = await inDialog(page, null, 'Reason, for the record', 'Allow it')
      return { page, ...form, shows: says(page, domain), count: async () => (await get('outside')).domains.filter((one: { domain: string }) => one.domain === domain).length }
    },
  },
  'a domain that is allowed no more': {
    route: 'outside_rules.forbid_domain',
    hears: /^Nobody at .+ is asked any more\./,
    async open(bench, context) {
      const domain = `${unique('partner')}.test`
      const { page, get } = await at(bench, context, AREA, 'outside', ['administrator'], { first: (send) => send('PUT', `outside/domains/${domain}`, { packages: null, seen: null, reason: 'For the next test.' }) })
      const row = main(page).getByRole('listitem').filter({ hasText: domain })
      const form = await inDialog(page, row.getByRole('button', { name: 'Allow no more' }), 'Reason, for the record', 'Allow it no more')
      return { page, ...form, shows: () => expect(row).toHaveCount(0), count: async () => ((await get('outside')).domains.some((one: { domain: string }) => one.domain === domain) ? 0 : 1) }
    },
  },
  'what an email may say': {
    route: 'outside_rules.allow_kinds',
    hears: /^It holds for the emails from now on\./,
    async open(bench, context) {
      const { page, get } = await at(bench, context, AREA, 'outside', ['administrator'], { first: () => bench.tell('noKinds', { area: AREA }) })
      await main(page).getByRole('button', { name: 'Change what emails may say' }).click()
      await dialog(page).getByRole('checkbox', { name: 'amounts' }).check()
      const form = await inDialog(page, null, 'Reason, for the record', 'Change it')
      return { page, ...form, shows: says(page, /^Allowed$/), count: async () => (await get('outside')).kinds?.kinds.length ?? 0 }
    },
  },
  'the design of the emails of an area': {
    route: 'mail_designs.choose',
    hears: /^The emails of this area look like “.+” from now on\./,
    async open(bench, context) {
      const { page, name, designs } = await atDesigns(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: `Use here: ${name}` }), 'Reason, for the record', 'Use it now')
      return { page, ...form, shows: () => expect(main(page).getByRole('listitem').filter({ hasText: name })).toContainText('Used here'), count: async () => ((await designs()).choice?.design === name ? 1 : 0) }
    },
  },
  'a page in front of the answer': {
    route: 'mail_designs.allow_front',
    hears: /^The page is allowed\./,
    async open(bench, context) {
      const { page, designs } = await atDesigns(bench, context)
      const address = `https://${unique('front')}.test/answer`
      await main(page).getByRole('button', { name: 'Allow a page' }).click()
      await dialog(page).getByLabel('Address of the page').fill(address)
      const form = await inDialog(page, null, 'Reason, for the record', 'Allow it')
      return { page, ...form, shows: says(page, address), count: async () => (await designs()).fronts.filter((one: { address: string }) => one.address === address).length }
    },
  },
  'a page in front of the answer that is allowed no more': {
    route: 'mail_designs.forbid_front',
    hears: /^The page is not allowed any more\./,
    async open(bench, context) {
      const address = `https://${unique('front')}.test/answer`
      const { page, designs } = await atDesigns(bench, context, (send) => send('PUT', 'mail-designs/fronts', { address, reason: 'For the next test.' }))
      const row = main(page).getByRole('listitem').filter({ hasText: address })
      const form = await inDialog(page, row.getByRole('button', { name: 'Allow no more' }), 'Reason, for the record', 'Allow it no more')
      return { page, ...form, shows: () => expect(row).toHaveCount(0), count: async () => ((await designs()).fronts.some((one: { address: string }) => one.address === address) ? 0 : 1) }
    },
  },
  'a design for emails comes in as a file': {
    route: 'mail_designs.take',
    hears: /^The design is here\. Each area chooses for itself whether to use it\./,
    async open(bench, context) {
      const { page, designs } = await atDesigns(bench, context)
      const name = unique('brought')
      const carries = Buffer.from((await bench.tell('design', { name, title: name, isHere: false })).file, 'base64')
      await main(page).getByLabel('Signed file of the design').setInputFiles({ name: 'design.json', mimeType: 'application/json', buffer: carries })
      return { page, carries, button: () => main(page).getByRole('button', { name: 'Bring it in' }), shows: () => expect(main(page).getByRole('heading', { level: 3, name })).toBeVisible(), count: async () => (await designs()).designs.filter((one: { name: string }) => one.name === name).length }
    },
  },
  'a design for emails is taken away': {
    route: 'mail_designs.remove',
    hears: /^“.+” is not here any more\./,
    async open(bench, context) {
      const { page, name, designs } = await atDesigns(bench, context)
      const button = main(page).getByRole('button', { name: `Take away: ${name}` })
      const form = await inDialog(page, button, 'Reason, for the record', 'Take it away')
      return { page, ...form, shows: () => expect(button).toHaveCount(0), count: async () => ((await designs()).designs.some((one: { name: string }) => one.name === name) ? 0 : 1) }
    },
  },
  'an address that is called': {
    route: 'webhooks.add',
    hears: /^.+ is called from now on\./,
    async open(bench, context) {
      const host = `${unique('erp')}.acme.test`
      const { page, get } = await at(bench, context, AREA, 'programs', ['administrator'])
      await main(page).getByRole('button', { name: 'Add an address' }).click()
      await dialog(page).getByLabel('Address').fill(`https://${host}/agents`)
      const form = await inDialog(page, null, 'Reason, for the record', 'Add it')
      return { page, ...form, shows: says(page, `${host}/agents`), count: async () => (await get('webhooks')).webhooks.filter((one: { address: string }) => one.address.includes(host)).length }
    },
  },
  'a host at which a start may name an address': {
    route: 'webhooks.allow_host',
    hears: /^A start may name an address at .+ from now on\./,
    async open(bench, context) {
      const host = `${unique('erp')}.acme.test`
      const { page, get } = await at(bench, context, AREA, 'programs', ['administrator'])
      await main(page).getByRole('button', { name: 'Allow a host' }).click()
      await dialog(page).getByLabel('Host', { exact: true }).fill(host)
      const form = await inDialog(page, null, 'Reason, for the record', 'Allow it')
      return { page, ...form, shows: says(page, `Any address at ${host}`), count: async () => (await get('webhooks')).webhooks.filter((one: { address: string }) => one.address === host).length }
    },
  },
  'for what an address is called': {
    route: 'webhooks.change',
    hears: /^It holds for what happens from now on\./,
    async open(bench, context) {
      const { page, hook } = await hookPage(bench, context)
      await main(page).getByRole('button', { name: 'Change', exact: true }).click()
      await dialog(page).getByRole('checkbox', { name: /^run\.waits/ }).check()
      const form = await inDialog(page, null, 'Reason, for the record', 'Change it')
      return { page, ...form, shows: says(page, 'run.done, run.failed, run.waits'), count: async () => (await hook()).version - 1 }
    },
  },
  'an address that is switched off': {
    route: 'webhooks.switch',
    hears: /^.+ is switched off\./,
    async open(bench, context) {
      const { page, hook } = await hookPage(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Switch off' }), 'Reason, for the record', 'Switch it off')
      return { page, ...form, shows: says(page, /^Switched off$/), count: async () => (await hook()).version - 1 }
    },
  },
  'a new secret of an address': {
    route: 'webhooks.renew_secret',
    hears: /^.+ has a new secret\./,
    async open(bench, context) {
      const { page, hook, since } = await hookPage(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'New secret' }), 'Reason, for the record', 'Give it a new one')
      // where the answer got lost the page says that nobody has the secret
      return { page, ...form, shows: says(page, /^The secret for|with the secret for/), count: async () => ((await hook()).secret.since === since ? 0 : 1) }
    },
  },
  'an address that is removed': {
    route: 'webhooks.remove',
    hears: /^.+ was removed\./,
    async open(bench, context) {
      const { page, get, id } = await hookPage(bench, context)
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Remove' }), 'Reason, for the record', 'Remove it')
      return { page, ...form, shows: () => expect(page.getByRole('heading', { level: 1, name: 'For programs' })).toBeVisible(), count: async () => ((await get('webhooks')).webhooks.some((one: { id: string }) => one.id === id) ? 0 : 1) }
    },
  },
  'a test for an address': {
    route: 'webhooks.test',
    isToldBySecond: true,
    hears: /has taken the test/,
    async open(bench, context) {
      const { page, host } = await hookPage(bench, context)
      await main(page).getByRole('button', { name: 'Send a test' }).click()
      // two of them do no harm: it counts whether there is one
      return { page, button: () => dialog(page).getByRole('button', { name: 'Send it' }), shows: says(page, /has taken the test/), count: async () => Math.min(1, (await bench.tell('programGot', { host })).got.length) }
    },
  },
  'a call that is sent again': {
    route: 'webhook_calls.send_again',
    hears: /^It is on its way again\./,
    async open(bench, context) {
      const host = `${unique('erp')}.acme.test`
      const { id } = await bench.tell('hook', { area: AREA, address: `https://${host}/agents` })
      const { id: call } = await bench.tell('hookCalls', { area: AREA, webhook: id })
      const { page, get } = await at(bench, context, AREA, `programs/calls?webhook=${id}`, ['operator'])
      const button = (): Locator => main(page).getByRole('button', { name: 'Send again: run.done, event 1', exact: true })
      await settled(page)
      const now = async (): Promise<{ state: string; triedAt: string }> => (await get(`webhook-calls?webhook=${id}`)).calls.find((one: { id: string }) => one.id === call)
      const { triedAt } = await now()
      const isAgain = ({ state, triedAt: last }: Awaited<ReturnType<typeof now>>): boolean => state === 'waits' || last !== triedAt
      return { page, button, shows: says(page, /^It is on its way again\.$/), count: async () => Number(isAgain(await now())) }
    },
  },
  'an agent that is opened for people without an account': {
    route: 'public_agents.open',
    hears: /^“Help for the shop” is open\./,
    async open(bench, context) {
      const { page, count } = await publicAgent(bench, context, 'none')
      await main(page).getByRole('button', { name: 'Open an agent …' }).click()
      const form = dialog(page)
      await form.getByRole('checkbox', { name: 'In a window on our website' }).uncheck()
      await form.getByRole('checkbox', { name: 'On a page of its own, with a link' }).check()
      return { page, ...(await inDialog(page, null, 'Reason, for the record', 'Open it')), shows: () => expect(main(page).getByRole('button', { name: 'Close now: Help for the shop' })).toBeVisible(), count }
    },
  },
  'other limits for an agent for people without an account': {
    route: 'public_agents.change',
    hears: /^It holds from now on\./,
    async open(bench, context) {
      const { page, count } = await publicAgent(bench, context, 'open')
      await main(page).getByRole('button', { name: 'Change …: Help for the shop' }).click()
      await dialog(page).getByLabel('US dollars in a day').fill('20')
      return { page, ...(await inDialog(page, null, 'Reason, for the record', 'Change it')), shows: says(page, 'closes at 20 USD a day'), count }
    },
  },
  'an agent that opens again for people without an account': {
    route: 'public_agents.change',
    hears: /^“Help for the shop” is open again\./,
    async open(bench, context) {
      const { page, count } = await publicAgent(bench, context, 'closed')
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Open it again …: Help for the shop' }), 'Reason, for the record', 'Open it')
      return { page, ...form, shows: () => expect(main(page).getByRole('button', { name: 'Close now: Help for the shop' })).toBeVisible(), count }
    },
  },
  'an agent that closes for people without an account': {
    route: 'public_agents.close',
    hears: /^“Help for the shop” is closed\./,
    async open(bench, context) {
      const { page, count } = await publicAgent(bench, context, 'open')
      const form = await inDialog(page, main(page).getByRole('button', { name: 'Close now: Help for the shop' }), 'Why, if there is time for it', 'Close it')
      return { page, ...form, shows: says(page, /^Closed by Pia/), count }
    },
  },
  'a new link for somebody outside': {
    route: 'outside_people.renew',
    hears: /^A new link is on its way\./,
    async open(bench, context) {
      const { id, invitation } = await bench.tell('outsider', { area: AREA, person: { email: `${unique('jonas')}@weber.test` } })
      const { page } = await at(bench, context, AREA, `inbox/${id}`, ['approver'])
      await settled(page)
      return { page, button: () => main(page).getByRole('button', { name: 'Send a new link to Jonas Weber' }), shows: says(page, /^A new link is on its way\./), count: async () => (await bench.tell('outsideIs', { area: AREA, invitation })).link }
    },
  },
  'one more person outside': {
    route: 'outside_people.add',
    hears: /^An email with a link is on its way\./,
    async open(bench, context) {
      const { id } = await bench.tell('outsider', { area: AREA, person: { email: `${unique('jonas')}@weber.test` }, rule: SEVERAL })
      const { page } = await at(bench, context, AREA, `inbox/${id}`, ['approver'])
      await settled(page)
      await main(page).getByRole('button', { name: '+ Person' }).click()
      const written = (): Locator => dialog(page).getByLabel('Email address')
      const email = `${unique('anna')}@weber.test`
      await written().fill(email)
      return { page, written, words: email, button: () => dialog(page).getByRole('button', { name: 'Ask this person' }), shows: says(page, email), count: async () => (await bench.tell('outsiders', { area: AREA, id })).links.length - 1 }
    },
  },
  'the reminder of people outside at once': {
    route: 'outside_people.remind',
    hears: /^(A reminder is on its way to 1 person|The reminders are on their way)\./,
    async open(bench, context) {
      const { id, invitation } = await bench.tell('outsider', { area: AREA, person: { email: `${unique('jonas')}@weber.test` }, rule: SEVERAL })
      const { page } = await at(bench, context, AREA, `inbox/${id}`, ['approver'])
      await settled(page)
      return { page, button: () => main(page).getByRole('button', { name: 'Remind now' }), shows: says(page, 'Reminded once'), count: async () => ((await bench.tell('outsideIs', { area: AREA, invitation })).remindedAt === null ? 0 : 1) }
    },
  },
  'a question to somebody outside that is taken back': {
    route: 'outside_people.take_back',
    hears: /^It was taken back\./,
    async open(bench, context) {
      const { id, invitation } = await bench.tell('outsider', { area: AREA, person: { email: `${unique('jonas')}@weber.test` } })
      const { page } = await at(bench, context, AREA, `inbox/${id}`, ['approver'])
      await settled(page)
      await main(page).getByRole('button', { name: 'Take back the question to Jonas Weber' }).click()
      return { page, button: () => main(page).getByRole('button', { name: 'Take it back', exact: true }), shows: says(page, /^It was taken back\./), count: async () => ((await bench.tell('outsideIs', { area: AREA, invitation })).state === 'taken_back' ? 1 : 0) }
    },
  },
  'a code for somebody outside': {
    route: 'outside_page.code',
    hears: /^Look for the email with the code at /,
    isToldBySecond: true,
    isOfStranger: true,
    async open(bench, context) {
      const { page, button, codes } = await stranger(bench, context)
      return { page, button: () => button('Send me the code')().or(button('Send another code')()), shows: () => expect(page.getByLabel('The code from the email')).toBeVisible(), count: async () => (await codes()).length }
    },
  },
  'the code that somebody outside has typed': {
    route: 'outside_page.open',
    hears: null,
    isOfStranger: true,
    async open(bench, context) {
      const { page, button, typeCode, seen } = await stranger(bench, context)
      await typeCode()
      return { page, button: button('Open the page'), shows: () => expect(page.getByRole('heading', { name: 'Jonas Weber, you are asked for an answer' })).toBeVisible(), count: async () => ((await seen()).openedAt === null ? 0 : 1) }
    },
  },
  'the answer of somebody outside to a question': {
    route: 'outside_page.answer',
    hears: /^Your answer has arrived\./,
    isOfStranger: true,
    async open(bench, context) {
      const { page, button, seen } = await stranger(bench, context, { isOpen: true })
      await page.getByRole('radio', { name: 'new' }).check()
      const written = (): Locator => page.getByLabel('From when?')
      await written().fill('2027-02-01')
      return { page, written, words: '2027-02-01', button: button('Send the answer'), shows: says(page, 'Your answer has arrived.'), count: async () => ((await seen()).state === 'answered' ? 1 : 0) }
    },
  },
  'the answer of somebody outside': {
    route: 'outside_page.answer',
    hears: /^You said yes, and it has arrived\./,
    isOfStranger: true,
    async open(bench, context) {
      const { page, button, seen } = await stranger(bench, context, { isOpen: true, about: 'approval' })
      await page.getByRole('radio', { name: 'Yes' }).check()
      const written = (): Locator => main(page).getByRole('textbox')
      await written().fill('It fits.')
      return { page, written, words: 'It fits.', button: button('Send the answer'), shows: says(page, 'You said yes, and it has arrived.'), count: async () => ((await seen()).state === 'answered' ? 1 : 0) }
    },
  },
  'the answer that somebody outside takes back': {
    route: 'outside_page.take_back',
    hears: /^Taken back\. You can answer again\./,
    isOfStranger: true,
    async open(bench, context) {
      const { page, button, seen } = await stranger(bench, context, { isOpen: true, area: await withTime(bench), about: 'approval' })
      await page.getByRole('radio', { name: 'Yes' }).check()
      await button('Send the answer')().click()
      await expect(button('Take it back')()).toBeVisible()
      await settled(page)
      return { page, button: button('Take it back'), shows: says(page, 'Taken back. You can answer again.'), count: async () => ((await seen()).state === 'answered' ? 0 : 1) }
    },
  },
  'the no of somebody outside who does not answer the form': {
    route: 'outside_page.answer',
    hears: /^You said no, and it has arrived\./,
    isOfStranger: true,
    async open(bench, context) {
      const { page, button, seen } = await stranger(bench, context, { isOpen: true, rule: SEVERAL })
      await main(page).getByText('I do not answer this').click()
      const written = (): Locator => page.getByLabel('Why not?')
      await written().fill('We do not make this part.')
      return { page, written, words: 'We do not make this part.', button: button('Send this no'), shows: says(page, 'You said no, and it has arrived.'), count: async () => ((await seen()).state === 'answered' ? 1 : 0) }
    },
  },
  'a file of somebody outside': {
    route: 'outside_page.add_file',
    hears: /^letter\.txt \(.*\) is here/,
    isOfStranger: true,
    async open(bench, context) {
      const { page, seen } = await stranger(bench, context, { isOpen: true })
      const buffer = Buffer.from('Dear all')
      return {
        page, file: { name: 'letter.txt', mimeType: 'text/plain', buffer }, carries: buffer, button: () => page.getByLabel(/^The letter/), shows: says(page, /^letter\.txt \(.*\) is here/),
        count: async () => (await seen()).files,
      }
    },
  },
  'what stands at a word of a photo': {
    route: 'files.correct_word',
    hears: /^Saved: 12\. Every word of this page is sure or was checked\.$/,
    async open(bench, context) {
      const { run } = await bench.tell('files', { area: PHOTO_AREA, files: [{ name: 'note.png', pages: [['Pumps | l2?']] }] })
      const { page, get } = await at(bench, context, PHOTO_AREA, `runs/${run}/files`, ['operator'])
      await main(page).getByRole('button', { name: 'l2', exact: true }).click()
      const written = (): Locator => main(page).getByLabel('What stands there?')
      await written().fill('12')
      await settled(page)
      return {
        page, written, words: '12', button: () => main(page).getByRole('button', { name: 'Save', exact: true }), shows: says(page, 'Every word of this page is sure or was checked.'),
        count: async () => (await get(`runs/${run}/events?limit=200`)).events.filter(({ event }: any) => event.type === 'file.corrected').length,
      }
    },
  },
  'who reads the pages of an area, and how much': {
    route: 'settings.set',
    hears: /^It is changed, and holds within five seconds\./,
    async open(bench, context) {
      const { page, region, now } = await whoReads(bench, context)
      const before = (await now('pageReading'))?.value.pagesOfFile ?? 100
      const pages = (before % 900) + 1
      const form = await inDialog(page, region('How much, and by whom').getByRole('button', { name: 'Change', exact: true }), 'Reason, for the record', 'Save')
      await dialog(page).getByLabel('Pages of one file').fill(String(pages))
      return { page, ...form, shows: () => expect(region('How much, and by whom')).toContainText(`on ${pages} page`), count: async () => ((await now('pageReading'))?.value.pagesOfFile === pages ? 1 : 0) }
    },
  },
  'a service that reads pages': {
    route: 'settings.set',
    hears: /^The service is connected\. It reads nothing until somebody chooses it as the reader\./,
    async open(bench, context) {
      const { page, address, secret, service, now } = await whoReads(bench, context)
      const form = await inDialog(page, service.getByRole('button', { name: /^Connect/ }), 'Reason, for the record', 'Connect it')
      await dialog(page).getByLabel('Address', { exact: true }).fill(address)
      await dialog(page).getByLabel('Key', { exact: true }).selectOption({ label: `Secret of the area: ${secret}` })
      await dialog(page).getByLabel('Price of 1,000 pages').fill('10')
      await dialog(page).getByRole('checkbox', { name: /^Pages with all that is on them/ }).check()
      return { page, ...form, shows: () => expect(service).toContainText('The pages go to 127.0.0.1'), count: async () => ((await now(AZURE))?.value ? 1 : 0) }
    },
  },
  'a service that reads pages and is taken away': {
    route: 'settings.back',
    hears: /^The service is taken away\.$/,
    async open(bench, context) {
      const { page, service, now } = await whoReads(bench, context, { isConnected: true })
      const form = await inDialog(page, service.getByRole('button', { name: /^Take it away/ }), 'Reason, for the record', 'Take it away')
      return { page, ...form, shows: () => expect(service.getByRole('button', { name: /^Take it away/ })).toHaveCount(0), count: async () => ((await now(AZURE))?.value ? 0 : 1) }
    },
  },
  'a measurement of how well pages are read': {
    route: 'page_reading.begin_test',
    hears: /^The measurement has begun\. It goes on when you leave this page\./,
    async open(bench, context) {
      const { page, region, get } = await whoReads(bench, context)
      const count = async (): Promise<number> => (await get('page-reading')).tests.filter(({ state }: { state: string }) => state === 'running').length
      await region('How well it reads').getByRole('button', { name: /^Measure it/ }).click()
      await dialog(page).getByRole('radio', { name: '20', exact: true }).check()
      await settled(page)
      return { page, button: () => dialog(page).getByRole('button', { name: 'Begin' }), shows: () => expect(region('How well it reads')).toContainText('0 of 20 pages are read'), count }
    },
  },
  'the end of a measurement': {
    route: 'page_reading.stop_test',
    hears: /^The measurement is stopped\.$/,
    async open(bench, context) {
      const { page, region, get } = await whoReads(bench, context, { isMeasuring: true })
      const count = async (): Promise<number> => 1 - (await get('page-reading')).tests.filter(({ state }: { state: string }) => state === 'running').length
      return { page, button: () => region('How well it reads').getByRole('button', { name: 'Stop measuring' }), shows: () => expect(region('How well it reads').getByRole('progressbar')).toHaveCount(0), count }
    },
  },
  'what stands at a thing on a page': {
    route: 'files.correct_piece',
    hears: /^Saved\.$/,
    async open(bench, context) {
      const { page, events } = await ofPage(bench, context, { everything: { 1: { pieces: [NOTE_ON_PAGE] } } })
      await main(page).getByRole('button', { name: /^Put right/ }).click()
      const written = (): Locator => main(page).getByLabel('What stands there?')
      await written().fill('two missing')
      await settled(page)
      return { page, written, words: 'two missing', button: () => main(page).getByRole('button', { name: 'Save', exact: true }), shows: says(page, '“two missing”'), count: async () => (await events('file.piece_corrected')).length }
    },
  },
  'that nothing stands at a place of a page': {
    route: 'files.correct_piece',
    hears: /^Saved: nothing stands there\.$/,
    async open(bench, context) {
      const { page, events } = await ofPage(bench, context, { everything: { 1: { pieces: [NOTE_ON_PAGE] } } })
      await main(page).getByRole('button', { name: /^Put right/ }).click()
      await settled(page)
      return { page, button: () => main(page).getByRole('button', { name: 'Nothing stands there', exact: true }), shows: says(page, /said on .* that nothing stands there/), count: async () => (await events('file.piece_corrected')).length }
    },
  },
  'how much is read of a file': {
    route: 'files.set_reading',
    hears: /^Chosen: Everything on the page\.$/,
    async open(bench, context) {
      const { page, events } = await ofPage(bench, context)
      await main(page).getByRole('radio', { name: 'Everything on the page' }).check()
      await settled(page)
      return { page, button: () => main(page).getByRole('button', { name: 'Read them', exact: true }), shows: says(page, '“two pumps”'), count: async () => (await events('file.reading_asked')).length }
    },
  },
  'a page on which everything is read': {
    route: 'files.read_page',
    hears: null,
    async open(bench, context) {
      const { page, events } = await ofPage(bench, context)
      return { page, button: () => main(page).getByRole('button', { name: /^Read (everything on this page|this page once more)$/ }), shows: says(page, '“two pumps”'), count: async () => (await events('file.reading_asked')).length }
    },
  },
  'the password of a file': {
    route: 'files.open',
    hears: /^“letter\.docx” is open\.$/,
    async open(bench, context) {
      const { run, files } = await bench.tell('files', { area: LOCKED_AREA, caseKey: unique('letter'), files: [{ name: 'letter.docx', base64: lockedLetter().toString('base64') }] })
      const { page, get } = await at(bench, context, LOCKED_AREA, `runs/${run}/files/${files[0]}`, ['operator'])
      const word = (): Locator => main(page).getByLabel('Password of this file')
      await word().fill(OPENS_LETTER)
      return {
        page,
        button: () => main(page).getByRole('button', { name: 'Open “letter.docx”' }),
        shows: () => expect(main(page)).toContainText('somebody has typed it in here'),
        count: async () => (await get(`runs/${run}/events?limit=200`)).events.filter(({ event }: any) => event.type === 'file.unlocked').length,
        written: word,
        words: OPENS_LETTER,
      }
    },
  },
  'the rules for harmful content that are saved': {
    route: 'settings.set',
    hears: /^Saved\. It holds within five seconds\.$/,
    async open(bench, context) {
      const { page, change } = await rules(bench, context)
      const card = main(page).getByRole('region', { name: 'Harmful content' })
      await card.getByText('The levels, who is told, and what people read').click()
      await card.getByRole('group', { name: 'What somebody reads whose text is stopped' }).getByLabel('English').fill(`Please call us at 0800 123, and say ${unique('letter')}.`)
      await card.getByRole('button', { name: 'Save' }).click()
      const written = (): Locator => dialog(page).getByLabel('Why? It stands in the record.')
      await written().fill('The new number')
      return { page, written, words: 'The new number', button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: says(page, 'Saved. It holds within five seconds.'), count: change }
    },
  },
  'a change of the rules that another administrator agrees to': {
    route: 'settings.approve',
    hears: /^Saved\. It holds within five seconds\.$/,
    async open(bench, context) {
      const { page, change } = await rules(bench, context, true)
      const button = (): Locator => main(page).getByRole('button', { name: 'Agree' })
      await button().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Agree' }), shows: isGone(button), count: change }
    },
  },
  'a change of the rules that another administrator refuses': {
    route: 'settings.refuse',
    hears: /^Everything stays as it is\.$/,
    async open(bench, context) {
      const { page, waits } = await rules(bench, context, true)
      const button = (): Locator => main(page).getByRole('button', { name: 'Refuse' })
      await button().click()
      const written = (): Locator => dialog(page).getByLabel('Why? It stands in the record.')
      await written().fill('We need it')
      return { page, written, words: 'We need it', button: () => dialog(page).getByRole('button', { name: 'Refuse' }), shows: isGone(button), count: async () => ((await waits()) ? 0 : 1) }
    },
  },
  'the checks of the company that are saved': {
    route: 'settings.set',
    hears: /^Saved\. It holds within five seconds\.$/,
    async open(bench, context) {
      const { page, card, change } = await checks(bench, context)
      await card.getByRole('switch', { name: 'Export control' }).check()
      await card.getByRole('button', { name: 'Save' }).click()
      const written = (): Locator => dialog(page).getByLabel('Why? It stands in the record.')
      await written().fill('The new server is there')
      return { page, written, words: 'The new server is there', button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: says(page, 'Saved. It holds within five seconds.'), count: change }
    },
  },
  'the check of the cloud that is saved': {
    route: 'settings.set',
    hears: /^Saved\. It holds within five seconds\.$/,
    async open(bench, context) {
      const { page, change } = await checks(bench, context)
      const card = main(page).getByRole('region', { name: 'Check of your cloud' })
      await card.getByRole('switch', { name: 'Azure AI Content Safety' }).check()
      await card.getByRole('button', { name: 'Save' }).click()
      const written = (): Locator => dialog(page).getByLabel('Why? It stands in the record.')
      await written().fill('We pay for it already')
      return { page, written, words: 'We pay for it already', button: () => dialog(page).getByRole('button', { name: 'Save' }), shows: says(page, 'Saved. It holds within five seconds.'), count: change }
    },
  },
  'what a service of the cloud finds beside the Runtime': {
    route: 'checks.compare',
    hears: /^Both together found \d+ values\.$/,
    isToldBySecond: true,
    async open(bench, context) {
      const { page } = await at(bench, context, AREA, 'overview', ['administrator'])
      const times = async (): Promise<number> => (await bench.tell('cloudTests', {})).compared
      const before = await times()
      const card = main(page).getByRole('region', { name: 'Check of your cloud' })
      await card.getByText('Where they are asked, and a test').click()
      await settled(page)
      return { page, button: () => card.getByRole('button', { name: 'Compare “Azure AI Language” with the check of the Runtime' }), shows: says(page, 'Both together found'), count: async () => Number((await times()) > before) }
    },
  },
  'a test of a service of the cloud': {
    route: 'checks.test',
    hears: /^It answered in \d+ ms\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page } = await at(bench, context, AREA, 'overview', ['administrator'])
      const times = async (): Promise<number> => (await bench.tell('cloudTests', {})).times
      const before = await times()
      const card = main(page).getByRole('region', { name: 'Check of your cloud' })
      await card.getByText('Where they are asked, and a test').click()
      await settled(page)
      // two of them do no harm: it counts whether there is one
      return { page, button: () => card.getByRole('button', { name: 'Test “Azure AI Content Safety”' }), shows: says(page, 'It answered in'), count: async () => Number((await times()) > before) }
    },
  },
  'a change of the checks of the company that another administrator agrees to': {
    route: 'settings.approve',
    hears: /^Saved\. It holds within five seconds\.$/,
    async open(bench, context) {
      const { page, card, change } = await checks(bench, context, true)
      const button = (): Locator => card.getByRole('button', { name: 'Agree' })
      await button().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Agree' }), shows: isGone(button), count: change }
    },
  },
  'a change of the checks of the company that another administrator refuses': {
    route: 'settings.refuse',
    hears: /^Everything stays as it is\.$/,
    async open(bench, context) {
      const { page, card, waits } = await checks(bench, context, true)
      const button = (): Locator => card.getByRole('button', { name: 'Refuse' })
      await button().click()
      const written = (): Locator => dialog(page).getByLabel('Why? It stands in the record.')
      await written().fill('We need it')
      return { page, written, words: 'We need it', button: () => dialog(page).getByRole('button', { name: 'Refuse' }), shows: isGone(button), count: async () => ((await waits()) ? 0 : 1) }
    },
  },
  'a new knowledge base': {
    route: 'knowledge_bases.make',
    hears: /^The knowledge base is made\. Add its first documents now\./,
    async open(bench, context) {
      const title = unique('Rules')
      const { page, get } = await at(bench, context, BASE_AREA, 'knowledge-bases', ['administrator'])
      await main(page).getByRole('button', { name: 'New knowledge base' }).click()
      const written = (): Locator => dialog(page).getByLabel('Name', { exact: true })
      await written().fill(title)
      await dialog(page).getByLabel('Owner', { exact: true }).selectOption('administrator')
      return {
        page, written, words: title, button: () => dialog(page).getByRole('button', { name: 'Make it' }),
        shows: () => expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible(),
        count: async () => (await get('knowledge-bases')).bases.filter((base: any) => base.title === title).length,
      }
    },
  },
  'a knowledge base that is changed': {
    route: 'knowledge_bases.set',
    hears: /^It is saved\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '/who')
      const form = await confirm('Change', 'Save')
      const written = (): Locator => dialog(page).getByLabel('What is in it')
      await written().fill('What we pay back.')
      return { page, ...form, written, words: 'What we pay back.', shows: () => expect(main(page).getByRole('paragraph').filter({ hasText: 'What we pay back.' })).toBeVisible(), count: async () => ((await its()).about === '' ? 0 : 1) }
    },
  },
  'a knowledge base that is deleted': {
    route: 'knowledge_bases.delete',
    hears: /^“.*” is deleted\./,
    async open(bench, context) {
      const { page, id, confirm } = await ofBase(bench, context, '/who', { changes: [[rule('late')]] })
      const isThere = async (): Promise<boolean> => (await page.request.get(`${bench.address}/api/v1/areas/${BASE_AREA}/knowledge-bases/${id}`)).ok()
      return { page, ...(await confirm('Delete', 'Delete for ever')), shows: () => expect(page.getByRole('heading', { level: 1, name: 'Knowledge bases' })).toBeVisible(), count: async () => ((await isThere()) ? 0 : 1) }
    },
  },
  'documents that are taken out': {
    route: 'knowledge_bases.change',
    hears: /^2 documents are taken out\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '', { changes: [[rule('late'), rule('lost'), rule('broken')]] })
      for (const name of ['late', 'lost']) await main(page).getByRole('checkbox', { name: `Choose Rule for ${name}` }).check()
      return { page, ...(await confirm('Take out', 'Take out now')), shows: () => expect(main(page).locator('[data-document]')).toHaveCount(1), count: async () => (await its()).latest - 1 }
    },
  },
  'one document that is taken out on its page': {
    route: 'knowledge_bases.change',
    hears: /^The document is taken out\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '/document?name=late', { changes: [[rule('late'), rule('lost')]] })
      return { page, ...(await confirm('Take out', 'Take out now')), shows: () => expect(main(page).locator('[data-document]')).toHaveCount(1), count: async () => (await its()).latest - 1 }
    },
  },
  'the title of a document': {
    route: 'knowledge_bases.change',
    hears: /^It is saved, as a new version of the knowledge base\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '/document?name=late', { changes: [[rule('late')]] })
      const form = await confirm('Title and fields', 'Save')
      const written = (): Locator => dialog(page).getByLabel('Title', { exact: true })
      await written().fill('When a parcel is late')
      return { page, ...form, written, words: 'When a parcel is late', shows: () => expect(page.getByRole('heading', { level: 1, name: 'When a parcel is late' })).toBeVisible(), count: async () => (await its()).latest - 1 }
    },
  },
  'who may read a document': {
    route: 'knowledge_bases.set_readers',
    hears: /^Who may read the document is changed\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '/document?name=late', { changes: [[rule('late')]] })
      const form = await confirm('Who may read it', 'Save')
      await dialog(page).getByRole('radio', { name: 'Only some of them' }).check()
      await dialog(page).getByRole('checkbox', { name: /^support/ }).check()
      return { page, ...form, shows: () => expect(main(page).getByText('support', { exact: true })).toBeVisible(), count: async () => ((await its('/document?name=late')).readers === null ? 0 : 1) }
    },
  },
  'a document that is deleted from every version': {
    route: 'knowledge_bases.erase',
    hears: /^The document is deleted from every version\./,
    async open(bench, context) {
      const { page, id, confirm } = await ofBase(bench, context, '/document?name=late', { changes: [[rule('late'), rule('lost')]] })
      const isThere = async (): Promise<boolean> => (await page.request.get(`${bench.address}/api/v1/areas/${BASE_AREA}/knowledge-bases/${id}/document?name=late&version=1`)).ok()
      return { page, ...(await confirm('Delete for ever', 'Delete from every version')), shows: () => expect(main(page).locator('[data-document]')).toHaveCount(1), count: async () => ((await isThere()) ? 0 : 1) }
    },
  },
  'a file that nobody could read, taken off the list': {
    route: 'knowledge_bases.forget_unreadable',
    hears: /^Taken off the list\./,
    async open(bench, context) {
      const { page, button, its } = await ofBase(bench, context, '', { files: ['a.pdf', 'b.pdf'] })
      return { page, button: button('Take off the list: a.pdf'), shows: () => expect(main(page).locator('[data-unreadable]')).toHaveCount(1), count: async () => 2 - (await its()).unreadable }
    },
  },
  'the last file that nobody could read, taken off the list': {
    route: 'knowledge_bases.forget_unreadable',
    hears: /^Taken off the list\./,
    async open(bench, context) {
      const { page, button, its } = await ofBase(bench, context, '', { files: ['a.pdf'], changes: [[rule('late')]] })
      return { page, button: button('Take off the list: a.pdf'), shows: isGone(button('Take off the list: a.pdf')), count: async () => 1 - (await its()).unreadable }
    },
  },
  'a version of a knowledge base that is approved': {
    route: 'knowledge_bases.approve',
    hears: /^Version 1 answers now\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '', { needsApproval: true, changes: [[rule('late')]] })
      return { page, ...(await confirm('Approve', 'Approve now')), shows: () => expect(main(page).getByText('Ready', { exact: true })).toBeVisible(), count: async () => (await its()).inUse }
    },
  },
  'a version of a knowledge base that is refused': {
    route: 'knowledge_bases.refuse',
    hears: /^The version is refused\./,
    async open(bench, context) {
      const { page, button, its } = await ofBase(bench, context, '/versions', { needsApproval: true, changes: [[rule('late')]] })
      const form = await inDialog(page, button('Refuse')(), 'Why? Whoever made the change reads it.', 'Refuse now')
      return { page, ...form, shows: () => expect(main(page).getByText('“For a good reason.”')).toBeVisible(), count: async () => (await its('/versions')).versions.filter(({ state }: any) => state === 'refused').length }
    },
  },
  'an approval of a knowledge base that is withdrawn': {
    route: 'knowledge_bases.withdraw',
    hears: /^The approval is withdrawn\./,
    async open(bench, context) {
      const id = await madeBase(bench, { needsApproval: true, changes: [[rule('late')]] })
      const { page, get } = await at(bench, context, BASE_AREA, `knowledge-bases/${id}/versions`, ['administrator'], { first: (send) => send('POST', `knowledge-bases/${id}/approve`, { version: 1 }) })
      const button = main(page).getByRole('button', { name: 'Withdraw the approval' })
      await expect(button).toBeVisible()
      await settled(page)
      const form = await inDialog(page, button, 'Why?', 'Withdraw now')
      return { page, ...form, shows: isGone(() => button), count: async () => ((await get(`knowledge-bases/${id}/versions`)).versions[0].decision.until === null ? 1 : 0) }
    },
  },
  'an approval of a knowledge base that is given once more': {
    route: 'knowledge_bases.approve',
    hears: /^Agents may decide by version 1 until the new last day\./,
    async open(bench, context) {
      const id = await madeBase(bench, { needsApproval: true, changes: [[rule('late')]] })
      const { page, get } = await at(bench, context, BASE_AREA, `knowledge-bases/${id}/versions`, ['administrator'], { first: (send) => send('POST', `knowledge-bases/${id}/approve`, { version: 1 }) })
      await main(page).getByRole('button', { name: 'Approve again' }).click()
      const written = (): Locator => dialog(page).getByLabel('Last day')
      await written().fill('2030-03-31')
      return { page, written, words: '2030-03-31', button: () => dialog(page).getByRole('button', { name: 'Approve now' }), shows: () => expect(main(page).locator('[data-version="1"]')).toContainText('until 31 Mar 2030'), count: async () => ((await get(`knowledge-bases/${id}/versions`)).versions[0].decision.until === '2030-03-31' ? 1 : 0) }
    },
  },
  'the test of an index of the company': {
    route: 'knowledge_bases.test_index',
    hears: /^Answered in \d+ ms, 6 parts, 3 test questions found something\.$/,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, id, button } = await ofIndex(bench, context)
      return { page, button: button('Test it'), shows: () => testedWell(page), count: async () => ((await bench.tell('indexes', { base: id })).tests > 0 ? 1 : 0) }
    },
  },
  'which data stores the company has at Google': {
    route: 'knowledge_bases.list_indexes',
    hears: /^\d+ are there\.?$/,
    isToldBySecond: true,
    async open(bench, context) {
      const id = await madeBase(bench, { area: INDEX_AREA, title: 'Help desk' })
      const { page } = await at(bench, context, INDEX_AREA, `knowledge-bases/${id}/index?store=vertex-ai-search`, ['administrator'])
      await typeProject(page, (await bench.tell('google')) as AtGoogle)
      await settled(page)
      return { page, button: () => main(page).getByRole('button', { name: 'Look at it', exact: true }), shows: () => expect(main(page).getByRole('region', { name: /are there$/ })).toBeVisible(), count: async () => ((await bench.tell('indexes', { base: id })).lists > 0 ? 1 : 0) }
    },
  },
  'an index of the company in which a knowledge base is searched': {
    route: 'knowledge_bases.save_index',
    hears: /^It is saved, and holds within five seconds\./,
    async open(bench, context) {
      const { page, given, button, now } = await ofIndex(bench, context, { isTested: true })
      const form = await inDialog(page, button('Keep it')(), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(main(page).getByRole('region', { name: /Used now$/ })).toContainText(given.index), count: async () => ((await now()) === null ? 0 : 1) }
    },
  },
  'an index of the company that is taken away': {
    route: 'knowledge_bases.take_index_away',
    hears: /^The index was taken away\./,
    async open(bench, context) {
      const { page, button, now } = await ofIndex(bench, context, { isTested: true })
      const { button: keep } = await inDialog(page, button('Keep it')(), 'Reason, for the record', 'Save now')
      await keep().click()
      await expect(button('Take the index away')()).toBeVisible()
      await settled(page)
      const form = await inDialog(page, button('Take the index away')(), 'Reason, for the record', 'Take it away')
      return { page, ...form, shows: isGone(button('Take the index away')), count: async () => ((await now()) === null ? 1 : 0) }
    },
  },
  'a website that a knowledge base reads': {
    route: 'knowledge_bases.add_source',
    hears: /^The website is added and is being read now\./,
    async open(bench, context) {
      const site = await madeSite(bench)
      const { page, button, its } = await ofBase(bench, context, '/sources/new', { area: SITE_AREA })
      const written = (): Locator => main(page).getByLabel('Address of the website')
      await written().fill(site.origin)
      const all = async (): Promise<any[]> => (await its('/sources')).sources
      return { page, button: button('Add and read it'), written, words: site.origin, shows: () => expect(main(page).locator('[data-source]')).toHaveCount(1), count: async () => (await all()).length }
    },
  },
  'a folder of SharePoint that a knowledge base reads': {
    route: 'knowledge_bases.add_source',
    hears: /^The source is added, and SharePoint is being read now\./,
    async open(bench, context) {
      const { page, library, button, sources } = await withLibrary(bench, context, false)
      await main(page).getByRole('radio', { name: /^SharePoint/ }).check()
      const item = (name: string): Locator => main(page).getByRole('tree').getByRole('treeitem', { name }).last()
      for (const name of ['IT Service', library.name]) await item(name).locator('[data-door]').click()
      await item('Guides').click()
      const written = (): Locator => main(page).getByLabel('Name of the source').filter({ visible: true })
      await written().fill('Guides of the IT')
      return { page, button: button('Add and read it'), written, words: 'Guides of the IT', shows: () => expect(main(page).locator('[data-source]')).toHaveCount(1), count: async () => (await sources()).length }
    },
  },
  'when a folder of SharePoint is read again': {
    route: 'knowledge_bases.set_source',
    hears: /^The source is saved\./,
    async open(bench, context) {
      const { page, button, sources } = await withLibrary(bench, context, true)
      const written = (): Locator => main(page).getByLabel('Name of the source').filter({ visible: true })
      await written().fill('Guides of the IT')
      return { page, button: button('Save'), written, words: 'Guides of the IT', shows: isGone(button('Save')), count: async () => ((await sources())[0].title === 'Guides of the IT' ? 1 : 0) }
    },
  },
  'notices that a system is asked for again': {
    route: 'knowledge_bases.ask_for_notices',
    hears: /^SharePoint is asked for notices again\./,
    async open(bench, context) {
      const { page, button, sources } = await withLibrary(bench, context, true)
      const [{ id, title }] = await sources()
      await expect.poll(async () => (await sources())[0].news.state, { timeout: 30_000 }).toBe('arrive')
      expect(await bench.tell('notReached', { area: DOCUMENT_AREA, source: id })).toEqual({ isSet: true })
      await page.reload()
      await expect(main(page).locator('[data-news]')).toContainText('Microsoft cannot reach this Runtime from the internet.')
      const again = button(`Try again: ${title}`)
      return { page, button: again, shows: () => expect(again()).toHaveCount(0, { timeout: 30_000 }), count: async () => ((await sources())[0].news.state === 'looks' ? 0 : 1) }
    },
  },
  'which pages of a website are read': {
    route: 'knowledge_bases.set_source',
    hears: /^The source is saved, and it is being read now\./,
    async open(bench, context) {
      const { page, button, readings } = await withSite(bench, context)
      const written = (): Locator => main(page).getByLabel('Pages to take')
      await written().fill('/guides/*')
      return { page, button: button('Save'), written, words: '/guides/*', shows: isGone(button('Save')), count: readings }
    },
  },
  'a website that is read now': {
    route: 'knowledge_bases.read_source',
    hears: /^The source is being read\./,
    async open(bench, context) {
      const { page, button, site, readings } = await withSite(bench, context)
      await site.change({ path: '/prices', text: 'A parcel within Germany costs 5.90 euros.' })
      return { page, button: button('Read now: Help pages'), shows: () => expect(main(page).locator('[data-source]')).toContainText('1 changed', { timeout: 30_000 }), count: readings }
    },
  },
  'a website that is paused': {
    route: 'knowledge_bases.pause_source',
    hears: /^The source is not read any more until somebody lets it go on\./,
    async open(bench, context) {
      const { page, button, its } = await withSite(bench, context)
      return { page, button: button('Pause: Help pages'), shows: () => expect(button('Go on: Help pages')()).toBeVisible(), count: async () => ((await its()).pausedAt === null ? 0 : 1) }
    },
  },
  'a website that goes on': {
    route: 'knowledge_bases.resume_source',
    hears: /^The source is read by itself again\./,
    async open(bench, context) {
      const { page, button, its } = await withSite(bench, context, { first: ({ send, id }) => send('POST', `/sources/${id}/pause`) })
      return { page, button: button('Go on: Help pages'), shows: () => expect(button('Pause: Help pages')()).toBeVisible(), count: async () => ((await its()).pausedAt === null ? 1 : 0) }
    },
  },
  'a website that is read no more': {
    route: 'knowledge_bases.delete_source',
    hears: /^The source is deleted\./,
    async open(bench, context) {
      const { page, button, site } = await withSite(bench, context)
      await main(page).getByText('More settings').click()
      await button('Delete this source')().click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Delete', exact: true }), shows: () => expect(main(page)).toContainText('This knowledge base has no source yet'), count: async () => 1 - (await site.get('/sources')).sources.length }
    },
  },
  'a page of a website that comes back': {
    route: 'knowledge_bases.take_page_again',
    hears: /^The page comes back with the reading that begins now\./,
    async open(bench, context) {
      const { page, site, button, readings } = await withSite(bench, context, {
        path: (id) => `/${id}?show=left_out`,
        async first({ send, origin, id, isRead }) {
          await send('POST', '/changes', { remove: [`${origin}/prices`] })
          await send('POST', `/sources/${id}/read`)
          await isRead()
        },
      })
      const again = button(`Take it in again: ${site.origin}/prices`)
      return { page, button: again, shows: isGone(again), count: readings }
    },
  },
  'an older version of a knowledge base': {
    route: 'knowledge_bases.back',
    hears: /^The documents of version 1 answer again\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '/versions', { changes: [[rule('late')], [rule('late', 30)]] })
      return { page, ...(await confirm('Go back to it', 'Go back now')), shows: () => expect(main(page).locator('[data-version="3"]')).toContainText('Back to version 1'), count: async () => (await its()).latest - 2 }
    },
  },
  'how a knowledge base searches': {
    route: 'knowledge_bases.set_settings',
    hears: /^The settings hold now\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '/how', { changes: [[rule('late')]] })
      const written = (): Locator => main(page).getByLabel('Parts for the agent')
      await written().fill('12')
      return { page, ...(await confirm('Keep these settings', 'Keep them')), written, words: '12', shows: async () => {
        await expect(main(page).getByRole('button', { name: 'Keep these settings' })).toHaveCount(0)
        await expect(written()).toHaveValue('12')
      }, count: async () => (await its()).latest - 1 }
    },
  },
  'how much is read on the scans of a knowledge base': {
    route: 'knowledge_bases.set',
    hears: /^Chosen: Everything on the page\.$/,
    async open(bench, context) {
      const { page, its } = await ofBase(bench, context, '/how', { area: 'colophon' })
      const scans = main(page).getByRole('region', { name: 'Scans and photos' })
      await scans.getByRole('radio', { name: 'Everything on the page' }).check()
      await settled(page)
      return {
        page, button: () => scans.getByRole('button', { name: 'Choose it' }), count: async () => ((await its()).reading === 'everything' ? 1 : 0),
        async shows() {
          await expect(scans.getByRole('button')).toHaveCount(0)
          await expect(scans.getByRole('radio', { name: 'Everything on the page' })).toBeChecked()
        },
      }
    },
  },
  'documents of an older version that are read again': {
    route: 'knowledge_bases.read_again',
    hears: /^The older documents are being read again now\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '/how', { changes: [[rule('late')]] }, (_send, id) => bench.tell('readBefore', { area: BASE_AREA, base: id, others: ['late'] }))
      return { page, ...(await confirm('Read them again', 'Read them again')), shows: () => expect(main(page)).toContainText('Those with other parts are a new version now.'), count: async () => (await its()).latest - 1 }
    },
  },
  'a new length of the parts that is given up': {
    route: 'knowledge_bases.stop_rebuild',
    hears: /^The new length is given up\./,
    async open(bench, context) {
      // long enough that the new parts are others: the meaning of one that stays as it was is known already, and then nothing is left to give up
      const text = Array.from({ length: 40 }, (_, i) => `Rule ${i + 1}: an order that comes late is refunded with ${i + 1} percent.`).join('\n\n')
      const id = await madeBase(bench, { area: 'papyrus', changes: [[{ ...rule('late'), text }]] })
      const { page, get } = await at(bench, context, 'papyrus', `knowledge-bases/${id}/how`, ['administrator'], {
        async first(send) {
          await bench.tell('holdMeaning', { isHeld: true })
          const { seen } = await (await context.request.get(`${bench.address}/api/v1/areas/papyrus/knowledge-bases/${id}/settings`)).json()
          await send('PATCH', `knowledge-bases/${id}/settings`, { length: 700, shared: 0, seen })
        },
      })
      const button = main(page).getByRole('button', { name: 'Give it up' })
      await button.click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Give it up' }), shows: isGone(() => main(page).getByRole('progressbar')), count: async () => ((await get(`knowledge-bases/${id}/settings`)).rebuild === null ? 1 : 0) }
    },
  },
  'a part that answers a question': {
    route: 'knowledge_bases.mark_part',
    isToldBySecond: true,
    hears: /^Kept as a known question with this part as a right one/,
    async open(bench, context) {
      const { page, button, its } = await ofBase(bench, context, '/test', { changes: [[rule('late')]] })
      await main(page).getByLabel('Question', { exact: true }).fill('late order')
      await button('Search')().click()
      await read(button('Right one')())
      return { page, button: button('Right one'), shows: () => expect(button('Right one')()).toHaveAttribute('aria-pressed', 'true'), count: async () => (await its('/questions')).counts.marked }
    },
  },
  'a question whose answer is known': {
    route: 'knowledge_bases.add_question',
    isToldBySecond: true,
    hears: /^The question is kept\./,
    async open(bench, context) {
      const { page, confirm, its } = await ofBase(bench, context, '/test/questions', { changes: [[rule('late')]] })
      const form = await confirm('Add a question', 'Keep the question')
      const written = (): Locator => dialog(page).getByRole('textbox', { name: 'Question' })
      await written().fill('How much of a late order?')
      return { page, ...form, written, words: 'How much of a late order?', shows: () => expect(main(page).locator('[data-question]')).toContainText('How much of a late order?'), count: async () => (await its('/questions')).count }
    },
  },
  'other words of a known question': {
    route: 'knowledge_bases.set_question',
    hears: /^The question is kept\./,
    async open(bench, context) {
      const { page, confirm, its } = await withQuestion(bench, context)
      const form = await confirm('Change', 'Keep the question')
      const written = (): Locator => dialog(page).getByRole('textbox', { name: 'Question' })
      await written().fill('Another one?')
      return { page, ...form, written, words: 'Another one?', shows: () => expect(main(page).locator('[data-question] > h3')).toHaveText('Another one?'), count: async () => (await its('/questions')).questions.filter(({ question }: any) => question === 'Another one?').length }
    },
  },
  'a known question that is deleted': {
    route: 'knowledge_bases.remove_questions',
    hears: /^Deleted\./,
    async open(bench, context) {
      const { page, confirm, its } = await withQuestion(bench, context)
      return { page, ...(await confirm('Delete', 'Delete')), shows: () => expect(main(page).locator('[data-question]')).toHaveCount(0), count: async () => 1 - (await its('/questions')).count }
    },
  },
  'questions out of a table': {
    route: 'knowledge_bases.bring_questions',
    isToldBySecond: true,
    hears: /^2 questions are there and count from the next measurement on\./,
    async open(bench, context) {
      const { page, button, its } = await ofBase(bench, context, '/test/questions', { changes: [[rule('late')]] })
      await main(page).locator('input[type=file]').setInputFiles({ name: 'questions.csv', mimeType: 'text/csv', buffer: Buffer.from('question,document\nHow much?,late\nWhen?,late\n') })
      await expect(button('Bring 2 questions')()).toBeVisible()
      await settled(page)
      return { page, button: button('Bring 2 questions'), shows: () => expect(main(page).locator('[data-question]')).toHaveCount(2), count: async () => (await its('/questions')).count / 2 }
    },
  },
  'drafts of questions that a model writes': {
    route: 'knowledge_bases.draft_questions',
    hears: /^The model begins to write\./,
    async open(bench, context) {
      await bench.tell('holdMeaning', { isHeld: false, writesMs: 1_000 })
      const { page, confirm, its } = await ofBase(bench, context, '/test/questions', { area: 'papyrus', changes: [['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(toAsk)] })
      return { page, ...(await confirm('Let a model write drafts', 'Write drafts')), shows: () => expect(main(page)).toContainText(/A model writes questions: \d of 20/), count: async () => ((await its('/questions')).drafting === null ? 0 : 1) }
    },
  },
  'a model that writes no more drafts': {
    route: 'knowledge_bases.stop_drafting',
    hears: /^Somebody stopped it\./,
    async open(bench, context) {
      await bench.tell('holdMeaning', { isHeld: false, writesMs: 5_000 })
      const { page, button, its } = await ofBase(bench, context, '/test/questions', { area: 'papyrus', changes: [['a', 'b', 'c', 'd', 'e', 'f'].map(toAsk)] }, (send, id) => send('POST', `knowledge-bases/${id}/questions/drafting`, { count: 6 }))
      return { page, button: button('Stop'), shows: isGone(button('Stop')), count: async () => ((await its('/questions')).drafting.endedAt === null ? 0 : 1) }
    },
  },
  'a draft of a question that is right': {
    route: 'knowledge_bases.set_question',
    hears: /^The question counts from the next measurement on\./,
    async open(bench, context) {
      const { page, button, its } = await withDraft(bench, context)
      return { page, button: button('Right, use it'), shows: () => expect(main(page).locator('[data-question]')).toHaveCount(0), count: async () => (await its('/questions')).counts.known }
    },
  },
  'a draft of a question that is no good': {
    route: 'knowledge_bases.remove_questions',
    hears: /^Deleted\./,
    async open(bench, context) {
      const { page, button, its } = await withDraft(bench, context)
      return { page, button: button('Throw away'), shows: () => expect(main(page).locator('[data-question]')).toHaveCount(0), count: async () => 1 - (await its('/questions')).counts.drafts }
    },
  },
  'all drafts of questions, which are no good': {
    route: 'knowledge_bases.remove_questions',
    hears: /^Deleted\./,
    async open(bench, context) {
      const { page, confirm, its } = await withDraft(bench, context, 2)
      return { page, ...(await confirm('Throw away all drafts', 'Delete')), shows: () => expect(main(page).locator('[data-question]')).toHaveCount(0), count: async () => 1 - (await its('/questions')).counts.drafts / 2 }
    },
  },
  'a measurement of a knowledge base': {
    route: 'knowledge_bases.measure',
    hears: /^The measurement runs\./,
    async open(bench, context) {
      const { page, button, its } = await withQuestion(bench, context, '/test')
      return { page, button: button('Run them'), shows: () => expect(main(page).locator('[data-way=own]')).toBeVisible(), count: async () => (await its('/measurements')).measurements.length }
    },
  },
  'settings that are compared no more': {
    route: 'knowledge_bases.compare_no_more',
    hears: /^It is not compared any more/,
    async open(bench, context) {
      const { page, button, its } = await withQuestion(bench, context, '/test', async (send, id) => {
        await send('PUT', `knowledge-bases/${id}/measured/compared`, { limit: 2 })
        await send('POST', `knowledge-bases/${id}/measurements`, {})
      })
      const one = (): Locator => main(page).locator('[data-way=limit]').getByRole('button', { name: 'Compare no more' })
      await read(one())
      void button
      return { page, button: one, shows: isGone(one), count: async () => ((await its('/measured')).compared.some(({ tries }: any) => tries.limit === 2) ? 0 : 1) }
    },
  },
  'a measurement that is stopped': {
    route: 'knowledge_bases.stop_measuring',
    hears: /^Stopped\. What was measured stays\./,
    async open(bench, context) {
      const { page, button, state } = await measuring(bench, context, '/test')
      return { page, button: button('Stop'), shows: isGone(button('Stop')), count: async () => ((await state()) === 'open' ? 0 : 1) }
    },
  },
  'a measurement that is stopped on its own page': {
    route: 'knowledge_bases.stop_measuring',
    hears: /^Stopped\. What was measured stays\./,
    async open(bench, context) {
      const { page, button, state } = await measuring(bench, context, '/test/1')
      return { page, button: button('Stop'), shows: isGone(button('Stop')), count: async () => ((await state()) === 'open' ? 0 : 1) }
    },
  },
  'a part of one of several knowledge bases that answers a question': {
    route: 'knowledge_bases.mark_part',
    isToldBySecond: true,
    hears: /^Kept as a known question with this part as a right one/,
    async open(bench, context) {
      const { page, button, measured } = await ofGroup(bench, context, { questions: 0 })
      await main(page).getByLabel('Question', { exact: true }).fill('late order')
      await button('Search')().click()
      const first = (): Locator => button('Right one')().first()
      await read(first())
      return { page, button: first, shows: () => expect(first()).toHaveAttribute('aria-pressed', 'true'), count: async () => (await measured()).questions }
    },
  },
  'a measurement of several knowledge bases as one': {
    route: 'knowledge_groups.measure',
    hears: /^The measurement runs\./,
    async open(bench, context) {
      const { page, button, measured } = await ofGroup(bench, context)
      return { page, button: button('Run them'), shows: () => expect(main(page)).toContainText('In 1 of 1 question.'), count: async () => ((await measured()).newest === null ? 0 : 1) }
    },
  },
  'one way for the age of documents to count in several knowledge bases': {
    route: 'knowledge_bases.set_settings',
    hears: /^1 knowledge base has this setting now\./,
    async open(bench, context) {
      // each base is asked for on its own, so one of the two has it already
      const { page, button, get, label } = await ofGroup(bench, context, { questions: 0, age: { days: 400, floor: 0.3, day: 'changed', field: null } })
      const slider = (): Locator => main(page).getByRole('slider', { name: 'Newer counts more' })
      // it stands at that place already, and a press there means this place for all
      await slider().dispatchEvent('click')
      await button('Keep it for 1 knowledge base')().click()
      return {
        page, button: () => dialog(page).getByRole('button', { name: 'Keep them', exact: true }),
        async shows() {
          await expect(dialog(page)).toHaveCount(0)
          await expect(main(page).getByRole('button', { name: /^Keep it for/ })).toHaveCount(0)
          await expect(slider()).toHaveAttribute('aria-valuetext', /^After 400 days half as much/)
        },
        count: async () => ((await get(`knowledge-groups/days?label=${label}`)).bases as Array<{ age: unknown }>).every(({ age }) => age !== null) ? 1 : 0,
      }
    },
  },
  'the known questions with and without the age of the documents': {
    route: 'knowledge_groups.measure',
    hears: /^The measurement runs\./,
    async open(bench, context) {
      const { page, button, measured } = await ofGroup(bench, context)
      await main(page).getByRole('slider', { name: 'Newer counts more' }).fill('4')
      // the two bases were brought in the same moment, so which part comes first says nothing here
      return { page, button: button('Measure both'), shows: () => expect(main(page).locator('[data-way=own]')).toContainText('%'), count: async () => ((await measured()).newest === null ? 0 : 1) }
    },
  },
  'a measurement of several knowledge bases that is stopped': {
    route: 'knowledge_groups.stop_measuring',
    hears: /^Stopped\. What was measured stays\./,
    open: (bench, context) => measuringGroup(bench, context),
  },
  'a measurement of several knowledge bases that is stopped on its own page': {
    route: 'knowledge_groups.stop_measuring',
    hears: /^Stopped\. What was measured stays\./,
    open: (bench, context) => measuringGroup(bench, context, async (get, label) => `/${(await get(`knowledge-groups/measured?label=${label}`)).newest.id}`),
  },
  'how the knowledge bases of an area are chosen': {
    route: 'knowledge_groups.set_choosing',
    hears: /^It is saved\./,
    async open(bench, context) {
      const { page, button, get } = await ofGroup(bench, context, { questions: 0 })
      const usd = `${1 + Math.floor(Math.random() * 900)}.37`
      await button('Change')().click()
      await dialog(page).getByRole('radio', { name: /^By a model/ }).check()
      const written = (): Locator => dialog(page).getByRole('textbox', { name: 'US dollars a day at most' })
      await written().fill(usd)
      return {
        page, written, words: usd, button: () => dialog(page).getByRole('button', { name: 'Save', exact: true }), shows: () => expect(main(page)).toContainText(new RegExp(`Of more, a model chooses, for at most USD\\s${usd.replace('.', '\\.')} a day`)),
        count: async () => (({ by, mostUsd }) => Number(by === 'model' && Number(mostUsd) === Number(usd)))(await get('knowledge-groups/choosing')),
      }
    },
  },
  'the kinds of things of which facts are': {
    route: 'knowledge_facts.set_kinds',
    hears: /^Saved$/,
    async open(bench, context) {
      const { page, button, facts } = await ofFacts(bench, context, '/kinds')
      const written = (): Locator => main(page).getByLabel('Name', { exact: true }).first()
      await written().fill('Machine')
      return { page, button: button('Save'), written, words: 'Machine', shows: () => expect(main(page).getByText('Saved', { exact: true })).toBeVisible(), count: async () => (await facts()).kindsVersion }
    },
  },
  'documents that a model reads for facts': {
    route: 'knowledge_facts.read',
    hears: /^The model begins to read\.$/,
    async open(bench, context) {
      const { page, confirm, facts } = await ofFacts(bench, context, '')
      const form = await confirm('Let a model read them', 'Begin')
      const written = (): Locator => dialog(page).getByLabel('The most that it may cost, in US dollars')
      await written().fill('2.50')
      return { page, ...form, written, words: '2.50', shows: () => expect(main(page).locator('[data-reading]')).toContainText('of USD 2.50'), count: async () => (await facts()).readings.length }
    },
  },
  'a reading for facts that waits': {
    route: 'knowledge_facts.change_reading',
    hears: /^It waits now\.$/,
    async open(bench, context) {
      const { page, button, reading, state } = await factsBeingRead(bench, context, 5, true)
      return { page, button: button('Pause'), shows: () => expect(reading).toHaveAttribute('data-state', 'paused'), count: async () => ((await state()) === 'open' ? 0 : 1) }
    },
  },
  'a reading for facts that is ended': {
    route: 'knowledge_facts.change_reading',
    hears: /^Ended\. What was found stays\.$/,
    async open(bench, context) {
      const { page, button, reading, state } = await factsBeingRead(bench, context, 5, true)
      return { page, button: button('End it'), shows: () => expect(reading).toHaveAttribute('data-state', 'stopped'), count: async () => ((await state()) === 'stopped' ? 1 : 0) }
    },
  },
  'a reading for facts that goes on with more money': {
    route: 'knowledge_facts.change_reading',
    hears: /^It goes on\.$/,
    async open(bench, context) {
      const { page, button, reading, state } = await factsBeingRead(bench, context, 0.0001, true)
      const written = (): Locator => reading.getByLabel('The new amount, in US dollars')
      await written().fill('3')
      return { page, button: button('Go on'), written, words: '3', shows: () => expect(reading).toHaveAttribute('data-state', 'open'), count: async () => ((await state()) === 'paused' ? 0 : 1) }
    },
  },
  'facts that a person approves': {
    route: 'knowledge_facts.decide',
    hears: /^3 facts approved\.$/,
    async open(bench, context) {
      const { page, button, facts } = await ofFacts(bench, context, '/kinds', { facts: PLANT_FACTS, isWaiting: true })
      await page.goto(page.url().replace('kinds', 'waiting'))
      await main(page).getByRole('link', { name: 'Parts list' }).click()
      await read(button('Approve 3')())
      return { page, button: button('Approve 3'), shows: () => expect(main(page)).toContainText('3 facts approved.'), count: async () => (await facts()).counts.approved / 3 }
    },
  },
  'an approval of facts that is taken back': {
    route: 'knowledge_facts.decide',
    hears: /^Undone$/,
    async open(bench, context) {
      const { page, button, facts } = await ofFacts(bench, context, '/kinds', { facts: PLANT_FACTS, isWaiting: true })
      await page.goto(page.url().replace('kinds', 'waiting'))
      await main(page).getByRole('link', { name: 'Parts list' }).click()
      await button('Approve 3')().click()
      await read(button('Undo')())
      return { page, button: button('Undo'), shows: () => expect(main(page).locator('[data-fact]')).toHaveCount(3), count: async () => 1 - (await facts()).counts.approved / 3 }
    },
  },
  // nothing else says anything about this order, so the thing is gone with it
  'the last fact about a thing, which is not true': {
    route: 'knowledge_facts.decide',
    hears: /^Taken out of the answers$/,
    async open(bench, context) {
      const { page, button, facts } = await ofThing(bench, context)
      return { page, button: button('Not true'), shows: () => expect(button('Undo')()).toBeVisible(), count: async () => PLANT_FACTS.length - (await facts()).counts.approved }
    },
  },
  'the last fact about a thing, which is true after all': {
    route: 'knowledge_facts.decide',
    hears: /^Undone$/,
    async open(bench, context) {
      const { page, button, facts } = await ofThing(bench, context)
      await button('Not true')().click()
      await read(button('Undo')())
      return { page, button: button('Undo'), shows: () => expect(button('Not true')()).toBeVisible(), count: async () => (await facts()).counts.approved - PLANT_FACTS.length + 1 }
    },
  },
  'two names that mean the same': {
    route: 'knowledge_facts.decide_pair',
    hears: /are the same now\.$/,
    async open(bench, context) {
      const { page, button, facts } = await ofFacts(bench, context, '', { facts: PLANT_FACTS })
      return { page, button: button('The same'), shows: isGone(button('The same')), count: async () => 1 - (await facts()).counts.pairs }
    },
  },
  'customers of the company map that documents may name': {
    route: 'knowledge_records.add',
    hears: /^“Customer” is in this base now/,
    async open(bench, context) {
      const { page, button, kinds } = await ofMap(bench, context, { isTaken: false })
      const take = (): Locator => button('Take in')().first()
      return { page, button: take, shows: () => expect(button('Take out')()).toBeVisible(), count: async () => (await kinds()).length }
    },
  },
  'customers of the company map that are compared again': {
    route: 'knowledge_records.compare',
    hears: /^“Customer” is being compared again$/,
    // it was compared in this minute already, and nothing in the documents is another one
    looksAsBefore: true,
    async open(bench, context) {
      const { page, button, kinds } = await ofMap(bench, context)
      const [{ lookedAt }] = await kinds()
      const count = async (): Promise<number> => ((await kinds())[0].lookedAt === lookedAt ? 0 : 1)
      return {
        page, button: button('Compare again'), count,
        async shows() {
          await expect.poll(count, { timeout: 20_000 }).toBe(1)
          await expect(main(page).getByText('Compared', { exact: true })).toBeVisible()
        },
      }
    },
  },
  'customers of the company map that are taken out again': {
    route: 'knowledge_records.remove',
    hears: /^“Customer” is out of this base$/,
    async open(bench, context) {
      const { page, button, kinds } = await ofMap(bench, context)
      await button('Take out')().click()
      return { page, button: button('Take it out'), shows: () => expect(button('Take in')().first()).toBeVisible(), count: async () => 1 - (await kinds()).length }
    },
  },
  'which of two customers a document means': {
    route: 'knowledge_records.decide',
    hears: /^It is C-\d+ · Alderhain Technik/,
    async open(bench, context) {
      const { page, button, names } = await ofMap(bench, context)
      const one = (): Locator => button(/^C-\d+ · Alderhain/)().first()
      return { page, button: one, shows: isGone(one), count: async () => (await names('decided')).length }
    },
  },
  'a decision about a customer that is taken back': {
    route: 'knowledge_records.decide',
    hears: /^Taken back\./,
    async open(bench, context) {
      const { page, button, names } = await ofMap(bench, context, { before: ({ mayBe: [{ key }] }) => ({ is: 'one', at: 0, key }) })
      await button('Decided')().click()
      await expect(button('Take back')()).toBeVisible()
      await settled(page)
      return { page, button: button('Take back'), shows: isGone(button('Take back')), count: async () => 1 - (await names('decided')).length }
    },
  },
  'two names that mean two things, in the list of all': {
    route: 'knowledge_facts.decide_pair',
    hears: /are two things\.$/,
    async open(bench, context) {
      const { page, facts } = await ofFacts(bench, context, '/names', { facts: PLANT_FACTS })
      const one = (): Locator => main(page).getByRole('listitem').getByRole('button', { name: 'Two things' })
      return { page, button: one, shows: isGone(one), count: async () => 1 - (await facts()).counts.pairs }
    },
  },
  'what is there in the Neo4j of the company': {
    route: 'knowledge_facts.look_at_graph',
    hears: /^3 labels are there\./,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, button, asked } = await ofGraph(bench, context, '/graph', { isTyped: true })
      return { page, button: button('Look what is there'), shows: () => expect(main(page).getByRole('checkbox', { name: 'Hall' })).toBeVisible(), count: async () => ((await asked()).looks > 0 ? 1 : 0) }
    },
  },
  'the test of a Neo4j of the company': {
    route: 'knowledge_facts.test_graph',
    hears: /^It works: two nodes and a relation were written, read, and taken away again in [\d,]+ ms\.$/,
    isToldBySecond: true,
    async open(bench, context) {
      const { page, button, asked } = await ofGraph(bench, context, '/graph?facts=there', { isTyped: true })
      return { page, button: button('Test'), shows: () => worksWell(page), count: async () => ((await asked()).tests > 0 ? 1 : 0) }
    },
  },
  'a Neo4j of the company in which the facts lie from now on': {
    route: 'knowledge_facts.save_graph',
    hears: /^It is saved, and holds within five seconds\./,
    async open(bench, context) {
      const { page, button, now } = await ofGraph(bench, context, '/graph?facts=there', { isTyped: true })
      await button('Test')().click()
      await worksWell(page)
      const form = await inDialog(page, button('Keep this')(), 'Reason, for the record', 'Save now')
      return { page, ...form, shows: () => expect(button('Disconnect this database')()).toBeVisible(), count: async () => ((await now()) === null ? 0 : 1) }
    },
  },
  'our labels in the Neo4j of the company, which begin with other words': {
    route: 'knowledge_facts.save_graph',
    hears: /^They are being renamed\.$/,
    async open(bench, context) {
      const { page, button, now } = await ofGraph(bench, context, '')
      await main(page).getByRole('textbox', { name: 'before our labels' }).fill('Spares_')
      const form = await inDialog(page, button('Rename them')(), 'Reason, for the record', 'Rename them')
      return { page, ...form, shows: isGone(button('Rename them')), count: async () => ((await now()).settings.keeps.prefix === 'Spares_' ? 1 : 0) }
    },
  },
  'the facts that lie only here again, while agents go on reading in the Neo4j of the company': {
    route: 'knowledge_facts.save_graph',
    hears: /^The facts are moving here\.$/,
    async open(bench, context) {
      const { page, button, now } = await ofGraph(bench, context, '')
      const form = await inDialog(page, button('Move them here')(), 'Reason, for the record', 'Move them here')
      return { page, ...form, shows: isGone(button('Move them here')), count: async () => ('keeps' in (await now()).settings ? 0 : 1) }
    },
  },
  'a Neo4j of the company that is disconnected': {
    route: 'knowledge_facts.take_graph_away',
    hears: /^The database is disconnected\.$/,
    async open(bench, context) {
      const { page, button, now } = await ofGraph(bench, context, '', { about: { reads: READS } })
      await main(page).getByRole('link', { name: 'Choose what agents may read of your graph' }).click()
      await expect(button('Disconnect this database')()).toBeVisible()
      await settled(page)
      const form = await inDialog(page, button('Disconnect this database')(), 'Reason, for the record', 'Disconnect this database')
      return { page, ...form, shows: isGone(button('Disconnect this database')), count: async () => ((await now()) === null ? 1 : 0) }
    },
  },
  'something of ours that was deleted in the Neo4j of the company, and is put back': {
    route: 'knowledge_facts.settle_differences',
    hears: /^It is being put back\.$/,
    async open(bench, context) {
      const { page, button, changed } = await ofGraph(bench, context, '', { isChanged: true })
      return { page, button: button('Put back'), shows: isGone(button('Put back')), count: async () => 1 - (await changed()).length }
    },
  },
  'something of ours that was deleted in the Neo4j of the company, and is gone here too, in the list of all': {
    route: 'knowledge_facts.settle_differences',
    hears: /^Taken over$/,
    async open(bench, context) {
      const { page, changed } = await ofGraph(bench, context, '', { isChanged: true })
      await page.goto(`${page.url()}/changes`)
      const one = (): Locator => main(page).locator('li[data-difference]').getByRole('button', { name: 'Take over' })
      await read(one())
      return { page, button: one, shows: isGone(one), count: async () => 1 - (await changed()).length }
    },
  },
  'files that are deleted for ever': {
    route: 'files.delete',
    hears: /^2 files deleted\.$/,
    async open(bench, context) {
      const { page, chosen, there } = await drawer(bench, context)
      const form = await inDialog(page, chosen.getByRole('button', { name: 'Delete now' }), 'Why are they deleted?', 'Delete for ever')
      return { page, ...form, shows: () => expect(chosen).toContainText('2 files deleted.'), count: async () => ((await there()).length === 0 ? 1 : 0) }
    },
  },
  'a case that has to stay for a legal case': {
    route: 'holds.put',
    hears: /^The case is held\.$/,
    async open(bench, context) {
      const { page, key, chosen, get } = await drawer(bench, context)
      const form = await inDialog(page, chosen.getByRole('button', { name: 'Hold' }), 'Why does it have to stay?', 'Hold')
      return { page, ...form, shows: () => expect(main(page).getByRole('region', { name: 'Held for a legal case' })).toContainText(key), count: async () => (await get('holds')).holds.filter((hold: any) => hold.case === key).length }
    },
  },
  'a case that may go again': {
    route: 'holds.end',
    hears: /^The hold has ended\.$/,
    async open(bench, context) {
      const { page, key, chosen, get } = await drawer(bench, context)
      const { button } = await inDialog(page, chosen.getByRole('button', { name: 'Hold' }), 'Why does it have to stay?', 'Hold')
      await button().click()
      await expect(dialog(page)).toHaveCount(0)
      await settled(page)
      const end = (): Locator => main(page).getByRole('button', { name: `End the hold: ${key}` })
      const form = await inDialog(page, end(), 'Why does it end?', 'End the hold')
      return { page, ...form, shows: isGone(end), count: async () => ((await get('holds')).holds.some((hold: any) => hold.case === key) ? 0 : 1) }
    },
  },
  'how long files are kept': {
    route: 'settings.set',
    hears: /^Saved\. A shorter time counts one week from now\.$/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'sideboard', 'files', ['administrator'])
      const saved = async (): Promise<number> => (await get('settings')).settings.find(({ name }: { name: string }) => name === 'fileDays').change?.number ?? 0
      const [card, before] = [main(page).getByRole('region', { name: 'How long files are kept' }), await saved()]
      const choice = card.getByRole('combobox')
      // each time a shorter one than before: a longer time would wait for a second administrator
      const now = Number(await choice.inputValue())
      await choice.selectOption(['90', '60', '30', '14', '7'].find((days) => !(now <= Number(days)))!)
      const form = await inDialog(page, card.getByRole('button', { name: 'Save' }), 'Why? It stands in the record.', 'Save')
      return { page, ...form, shows: () => expect(card).toContainText('Saved. A shorter time counts one week from now.'), count: async () => ((await saved()) > before ? 1 : 0) }
    },
  },
  'how large files can be': {
    route: 'settings.set',
    hears: /^Saved\. It holds for every file that comes from now on\.$/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'sideboard', 'files', ['administrator'])
      const saved = async (): Promise<number> => (await get('settings')).settings.find(({ name }: { name: string }) => name === 'fileSizes').change?.number ?? 0
      const [card, before] = [main(page).getByRole('region', { name: 'How much this area takes' }), await saved()]
      const choice = card.getByRole('combobox', { name: 'One file' })
      await choice.selectOption((await choice.inputValue()) === '100' ? '75' : '100')
      const form = await inDialog(page, card.getByRole('button', { name: 'Save' }), 'Why? It stands in the record.', 'Save')
      return { page, ...form, shows: () => expect(card).toContainText('Saved. It holds for every file that comes from now on.'), count: async () => ((await saved()) > before ? 1 : 0) }
    },
  },
  'a system from which links to files are taken': {
    route: 'settings.set',
    hears: /^It is added\. People can hand in links to files there within five seconds\.$/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'gravel', 'files', ['administrator'])
      const [card, title] = [main(page).getByRole('region', { name: 'Larger files by a link' }), unique('Store')]
      const form = await inDialog(page, card.getByRole('button', { name: 'Add a system' }), 'Reason, for the record', 'Add')
      await dialog(page).getByLabel('Name for people').fill(title)
      await dialog(page).getByLabel('Connection').selectOption('plans')
      const made = async (): Promise<number> => (await get('settings')).settings.filter(({ name, value }: { name: string; value: { title?: string } | null }) => name.startsWith('linkPlaces.') && value?.title === title).length
      return { page, ...form, shows: () => expect(card.getByRole('listitem').filter({ hasText: title })).toBeVisible(), count: made }
    },
  },
  'a new secret of the area': {
    route: 'secrets.make',
    hears: /^The secret is there\.$/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'latchkey', 'secrets', ['administrator'])
      const title = unique('Made')
      await settled(page)
      await main(page).getByRole('button', { name: '+ New secret' }).click()
      await dialog(page).getByLabel('Name', { exact: true }).fill(title)
      await dialog(page).getByLabel('The value').fill('made-up-value')
      const form = await inDialog(page, null, 'Reason, for the record', 'Make the secret')
      return { page, ...form, shows: () => expect(main(page).getByRole('region', { name: `About “${title}”` })).toBeVisible(), count: async () => (await get(`secrets?search=${title}`)).secrets.length }
    },
  },
  'what stands about a secret of the area': {
    route: 'secrets.change',
    hears: /^It is changed, and holds within five seconds\.$/,
    async open(bench, context) {
      const { page, card, did } = await secretOf(bench, context)
      await settled(page)
      await card('About').getByRole('button', { name: 'Change' }).click()
      await dialog(page).getByLabel('What it is for').fill('Orders of the shop')
      const form = await inDialog(page, null, 'Reason, for the record', 'Save')
      return { page, ...form, shows: () => expect(card('About')).toContainText('Orders of the shop'), count: () => did('changed') }
    },
  },
  'a secret of the area that is deleted': {
    route: 'secrets.delete',
    hears: /^It is deleted\.$/,
    async open(bench, context) {
      const { page, card, title, name, get } = await secretOf(bench, context)
      await settled(page)
      const form = await inDialog(page, card('About').getByRole('button', { name: 'Delete' }), 'Reason, for the record', 'Delete')
      return { page, ...form, shows: () => expect(main(page).getByRole('link', { name: title })).toHaveCount(0), count: async () => ((await get(`secrets?search=${name}`)).secrets.length === 0 ? 1 : 0) }
    },
  },
  'a new value beside the one that holds': {
    route: 'secrets.put_value',
    hears: /^Every place that can be asked takes it\.$/,
    async open(bench, context) {
      const { page, card, did } = await secretOf(bench, context)
      const written = (): Locator => card('Renew').getByLabel('The new value')
      await written().fill('made-up-second')
      await settled(page)
      return { page, written, words: 'made-up-second', button: () => card('Renew').getByRole('button', { name: 'Test the new value' }), shows: () => expect(card('Renew')).toContainText('A new value waits.'), count: () => did('new_put') }
    },
  },
  'a new value that every place is asked about': {
    route: 'secrets.test',
    hears: /^1 place does not take it\.$/,
    async open(bench, context) {
      const { page, card, one, did } = await secretOf(bench, context, { isUsed: true, next: 'made-up-wrong' })
      await settled(page)
      return { page, button: () => card('Renew').getByRole('button', { name: /^Test/ }), shows: () => expect(card('Renew')).toContainText('refused'), count: async () => ((await one()).next.tested === null ? 0 : did('new_tested')) }
    },
  },
  'a new value that holds from now on': {
    route: 'secrets.take',
    hears: /^The new value holds now, for every place\.$/,
    async open(bench, context) {
      const { page, card, did } = await secretOf(bench, context, { next: 'made-up-second', isTested: true })
      await settled(page)
      await card('Renew').getByRole('button', { name: 'Take the new one' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Take the new one' }), shows: () => expect(card('Renew')).toContainText('The old value goes on until'), count: () => did('renewed') }
    },
  },
  'a new value that is forgotten': {
    route: 'secrets.drop',
    hears: /^The new value is gone\. The old one goes on\.$/,
    async open(bench, context) {
      const { page, card, did } = await secretOf(bench, context, { next: 'made-up-second' })
      await settled(page)
      return { page, button: () => card('Renew').getByRole('button', { name: 'Forget the new one' }), shows: () => expect(card('Renew').getByLabel('The new value')).toBeVisible(), count: () => did('new_dropped') }
    },
  },
  'the old value of a secret that ends': {
    route: 'secrets.end_old',
    hears: /^The old value has ended\.$/,
    async open(bench, context) {
      const { page, card, did } = await secretOf(bench, context, { isRenewed: true })
      await settled(page)
      await card('Renew').getByRole('button', { name: 'End the old one now' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'End the old one now' }), shows: () => expect(card('Renew')).not.toContainText('The old value goes on until'), count: () => did('old_ended') }
    },
  },
  'the first key for steps that encrypt': {
    route: 'secrets.make_key',
    hears: /^The key is there\. Steps use it from now on\.$/,
    async open(bench, context) {
      const { page, card, count } = await keyOf(bench, context, { hasKey: false })
      await settled(page)
      await card.getByRole('button', { name: 'Make or give the key' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Make the key' }), shows: () => expect(card).not.toContainText('There is no key yet'), count: async () => ((await count()).key === null ? 0 : 1) }
    },
  },
  'a key of before that still opens': {
    route: 'secrets.add_old_key',
    hears: /^Steps open with this key too now\.$/,
    async open(bench, context) {
      const { page, card, count } = await keyOf(bench, context)
      await settled(page)
      await card.getByRole('button', { name: 'Add a key of before' }).click()
      const [written, words] = [(): Locator => dialog(page).getByLabel('The key'), Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')]
      await written().fill(words)
      return { page, written, words, button: () => dialog(page).getByRole('button', { name: 'Keep the key' }), shows: () => expect(card.getByRole('table', { name: 'Keys of before' }).getByRole('row')).toHaveCount(2), count: async () => (await count()).old.length }
    },
  },
  'a key of before that is deleted': {
    route: 'secrets.delete_old_key',
    hears: /^The key is deleted\.$/,
    async open(bench, context) {
      const { page, card, count } = await keyOf(bench, context, { old: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64') })
      const [{ id }] = (await count()).old
      await settled(page)
      await card.getByRole('button', { name: `Delete: ${id}` }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Delete' }), shows: () => expect(card.getByRole('table', { name: 'Keys of before' })).toHaveCount(0), count: async () => 1 - (await count()).old.length }
    },
  },
  'a connection that signs in with a secret of the area': {
    route: 'secrets.use',
    hears: /^It signs in with this secret now\.$/,
    async open(bench, context) {
      const { page, title, shop, one, get } = await usingSecrets(bench, context)
      await settled(page)
      await main(page).getByRole('button', { name: /^Use a secret of the area/ }).click()
      await dialog(page).getByLabel('Secret of the area').selectOption({ label: title })
      const form = await inDialog(page, null, 'Reason, for the record', 'Use this one')
      return { page, ...form, shows: () => expect(main(page)).toContainText('It signs in with this secret of the area:'), count: async () => ((await one()).uses.length === 1 ? (await get(`settings/changes?name=connections.${shop}`)).changes.length - 1 : 0) }
    },
  },
  'the own secret of a connection that gets a name': {
    route: 'secrets.move',
    hears: /^The secret has a name now, and this place goes on with it\.$/,
    async open(bench, context) {
      const { page, get } = await usingSecrets(bench, context)
      const title = unique('Moved')
      await settled(page)
      await main(page).getByRole('button', { name: /^Make a named secret out of it/ }).click()
      await dialog(page).getByLabel('Name', { exact: true }).fill(title)
      const form = await inDialog(page, null, 'Reason, for the record', 'Make the secret')
      return { page, ...form, shows: () => expect(main(page)).toContainText('It signs in with this secret of the area:'), count: async () => (await get(`secrets?search=${title}`)).secrets.length }
    },
  },
  'a request of a person about their data that somebody notes': {
    route: 'person_requests.add',
    isToldBySecond: true,
    hears: /^Request no\. \d+ was noted\.$/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'appeal', 'requests/new', ['operator'])
      const who = unique('Paul Muster')
      const written = (): Locator => page.getByLabel('Name of the person')
      await written().fill(who)
      await main(page).getByRole('radio', { name: 'Delete their data' }).check()
      await expect(main(page).getByRole('region', { name: 'The days' })).toContainText('by')
      await settled(page)
      return {
        page, written, words: who, button: () => main(page).getByRole('button', { name: 'Note the request' }), shows: () => expect(page.getByRole('heading', { level: 1 })).toHaveText(`Delete their data: ${who}`),
        count: async () => (await get(`person-requests?search=${encodeURIComponent(who)}`)).requests.length,
      }
    },
  },
  'a sentence in a letter that asks for nothing': {
    route: 'person_asks.decide',
    hears: /^It is no request\.$/,
    async open(bench, context) {
      const name = unique('Rosa Beispiel')
      const { id } = (await bench.tell('letterCame', { area: 'addendum', name, text: 'Please delete all my data.' })) as { id: string }
      const { page, get } = await at(bench, context, 'addendum', 'requests', ['operator'])
      const row = (): Locator => page.locator(`[data-ask="${id}"]`)
      await settled(page, row())
      return { page, button: () => row().getByRole('button', { name: /^It is none/ }), shows: () => expect(row()).toContainText('Nobody has asked for anything here.'), count: async () => Number((await get(`person-asks/${id}`)).state === 'none') }
    },
  },
  'a sentence in a letter that somebody looks at after all': {
    route: 'person_asks.decide',
    hears: /^It waits for somebody again\.$/,
    async open(bench, context) {
      const name = unique('Rosa Beispiel')
      const { id } = (await bench.tell('letterCame', { area: 'addendum', name, text: 'Please delete all my data.' })) as { id: string }
      const { page, get } = await at(bench, context, 'addendum', 'requests', ['operator'])
      const row = (): Locator => page.locator(`[data-ask="${id}"]`)
      await settled(page, row())
      await row().getByRole('button', { name: /^It is none/ }).click()
      await expect(row()).toContainText('Nobody has asked for anything here.')
      await settled(page)
      return { page, button: () => row().getByRole('button', { name: /^Undo/ }), shows: () => expect(row().getByRole('button', { name: /^It is none/ })).toBeVisible(), count: async () => Number((await get(`person-asks/${id}`)).state === 'open') }
    },
  },
  'a death in a letter with nothing to do': {
    route: 'person_asks.decide',
    hears: /^Nothing is to be done about it\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('letterCame', { area: 'epitaph', name: unique('Anna Muster'), text: 'My husband died on 3 December.' })) as { id: string }
      const { page, get } = await at(bench, context, 'epitaph', 'requests', ['operator'])
      const row = (): Locator => page.locator(`[data-ask="${id}"]`)
      await settled(page, row())
      return { page, button: () => row().getByRole('button', { name: /^Nothing to do/ }), shows: () => expect(row()).toContainText('There is nothing to do here.'), count: async () => Number((await get(`person-asks/${id}`)).state === 'none') }
    },
  },
  'a death in a letter that somebody looks at after all': {
    route: 'person_asks.decide',
    hears: /^It waits for somebody again\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('letterCame', { area: 'epitaph', name: unique('Anna Muster'), text: 'My husband died on 3 December.' })) as { id: string }
      const { page, get } = await at(bench, context, 'epitaph', 'requests', ['operator'])
      const row = (): Locator => page.locator(`[data-ask="${id}"]`)
      await settled(page, row())
      await row().getByRole('button', { name: /^Nothing to do/ }).click()
      await expect(row()).toContainText('There is nothing to do here.')
      await settled(page)
      return { page, button: () => row().getByRole('button', { name: /^Undo/ }), shows: () => expect(row().getByRole('button', { name: /^Nothing to do/ })).toBeVisible(), count: async () => Number((await get(`person-asks/${id}`)).state === 'open') }
    },
  },
  'a letter that a person has answered': {
    route: 'person_asks.decide',
    hears: /^A person has answered\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('letterCame', { area: 'plaint', name: unique('Anna Muster'), text: 'Please let a person answer me.' })) as { id: string }
      const { page, get } = await at(bench, context, 'plaint', 'requests', ['operator'])
      const row = (): Locator => page.locator(`[data-ask="${id}"]`)
      await settled(page, row())
      return { page, button: () => row().getByRole('button', { name: /^A person has answered/ }), shows: () => expect(row()).toContainText('A person has answered.'), count: async () => Number((await get(`person-asks/${id}`)).state === 'noted') }
    },
  },
  'a letter that needs no answer of a person': {
    route: 'person_asks.decide',
    hears: /^No person has to answer here\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('letterCame', { area: 'plaint', name: unique('Anna Muster'), text: 'Please let a person answer me.' })) as { id: string }
      const { page, get } = await at(bench, context, 'plaint', 'requests', ['operator'])
      const row = (): Locator => page.locator(`[data-ask="${id}"]`)
      await settled(page, row())
      return { page, button: () => row().getByRole('button', { name: /^No person is needed/ }), shows: () => expect(row()).toContainText('No person has to answer here.'), count: async () => Number((await get(`person-asks/${id}`)).state === 'none') }
    },
  },
  'a letter that a person has not answered after all': {
    route: 'person_asks.decide',
    hears: /^It waits for somebody again\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('letterCame', { area: 'plaint', name: unique('Anna Muster'), text: 'Please let a person answer me.' })) as { id: string }
      const { page, get } = await at(bench, context, 'plaint', 'requests', ['operator'])
      const row = (): Locator => page.locator(`[data-ask="${id}"]`)
      await settled(page, row())
      await row().getByRole('button', { name: /^A person has answered/ }).click()
      await expect(row()).toContainText('A person has answered.')
      await settled(page)
      return { page, button: () => row().getByRole('button', { name: /^Undo/ }), shows: () => expect(row().getByRole('button', { name: /^A person has answered/ })).toBeVisible(), count: async () => Number((await get(`person-asks/${id}`)).state === 'open') }
    },
  },
  'whoever has died, as a letter says': {
    route: 'said_no.add',
    isToldBySecond: true,
    hears: /^(It holds now|This held already), as no\. \d+\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('letterCame', { area: 'epitaph', name: unique('Anna Muster'), text: 'My husband died on 3 December.' })) as { id: string }
      const { page, get } = await at(bench, context, 'epitaph', `requests/said-no/new?ask=${id}`, ['operator'])
      const who = `${unique('karl')}@muster.test`
      const written = (): Locator => main(page).getByLabel('Entry 1', { exact: true })
      await main(page).getByLabel('Kind of entry 1').selectOption('email')
      await written().fill(who)
      await settled(page)
      return {
        page, written, words: who, button: () => main(page).getByRole('button', { name: 'Add to the list' }), shows: () => expect(page.getByRole('heading', { level: 1 })).toHaveText('Requests of people'),
        count: async () => (await get(`said-no?search=${encodeURIComponent(who)}`)).list.length,
      }
    },
  },
  'a promise of an agent that somebody has kept': {
    route: 'promises.decide',
    hears: /^It is kept\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('promised', { area: 'addendum', text: `We will call you tomorrow about ${unique('lamp')}.` })) as { id: string }
      const { page, get } = await at(bench, context, 'addendum', 'promises', ['operator'])
      const row = (): Locator => page.locator(`[data-promise="${id}"]`)
      await settled(page)
      return { page, button: () => row().getByRole('button', { name: /^It is kept/ }), shows: () => expect(row()).toContainText('It is kept.'), count: async () => Number((await get(`promises/${id}`)).state === 'kept') }
    },
  },
  'a promise of an agent that waits for somebody after all': {
    route: 'promises.decide',
    hears: /^It is open again\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('promised', { area: 'addendum', text: `We will call you tomorrow about ${unique('lamp')}.` })) as { id: string }
      const { page, get } = await at(bench, context, 'addendum', 'promises', ['operator'])
      const row = (): Locator => page.locator(`[data-promise="${id}"]`)
      await settled(page)
      await row().getByRole('button', { name: /^It is no promise/ }).click()
      await expect(row()).toContainText('It is no promise.')
      await settled(page)
      return { page, button: () => row().getByRole('button', { name: /^Undo/ }), shows: () => expect(row().getByRole('button', { name: /^It is kept/ })).toBeVisible(), count: async () => Number((await get(`promises/${id}`)).state === 'open') }
    },
  },
  'a mail that came back, and somebody has seen to it': {
    route: 'came_back.decide',
    hears: /^Somebody has seen to it\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('mailCameBack', { area: 'addendum', to: `${unique('anna')}@example.test` })) as { id: string }
      const { page, get } = await at(bench, context, 'addendum', 'came-back', ['operator'])
      const row = (): Locator => page.locator(`[data-letter="${id}"]`)
      await settled(page)
      return { page, button: () => row().getByRole('button', { name: /^I have seen to it/ }), shows: () => expect(row()).toContainText('Somebody has seen to it.'), count: async () => Number((await get(`came-back/${id}`)).decision === 'done') }
    },
  },
  'a mail that came back, and its address is right after all': {
    route: 'came_back.decide',
    hears: /^The address is right\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('mailCameBack', { area: 'addendum', to: `${unique('anna')}@example.test` })) as { id: string }
      const { page, get } = await at(bench, context, 'addendum', 'came-back', ['operator'])
      const row = (): Locator => page.locator(`[data-letter="${id}"]`)
      await settled(page)
      return { page, button: () => row().getByRole('button', { name: /^The address is right/ }), shows: () => expect(row()).toContainText('The address is right.'), count: async () => Number((await get(`came-back/${id}`)).decision === 'right') }
    },
  },
  'a mail that came back, and it waits for somebody after all': {
    route: 'came_back.decide',
    hears: /^It is open again\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('mailCameBack', { area: 'addendum', to: `${unique('anna')}@example.test` })) as { id: string }
      const { page, get } = await at(bench, context, 'addendum', 'came-back', ['operator'])
      const row = (): Locator => page.locator(`[data-letter="${id}"]`)
      await settled(page)
      await row().getByRole('button', { name: /^I have seen to it/ }).click()
      await expect(row()).toContainText('Somebody has seen to it.')
      await settled(page)
      return { page, button: () => row().getByRole('button', { name: /^Undo/ }), shows: () => expect(row().getByRole('button', { name: /^I have seen to it/ })).toBeVisible(), count: async () => Number((await get(`came-back/${id}`)).decision === null) }
    },
  },
  'a letter that says that somebody was hurt, and somebody looks after it': {
    route: 'danger_reports.decide',
    hears: /^You look after it now\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('dangerCame', { area: 'jeopardy', text: 'The lamp has burnt my hand.' })) as { id: string }
      const { page, get } = await at(bench, context, 'jeopardy', `danger/${id}`, ['operator'])
      await settled(page)
      return { page, button: () => main(page).getByRole('button', { name: 'I look after it' }), shows: () => expect(main(page)).toContainText('You look after it since '), count: async () => Number((await get(`danger-reports/${id}`)).state === 'looked_after') }
    },
  },
  'a letter that says that somebody was hurt, and it is done': {
    route: 'danger_reports.decide',
    hears: /^It is done\.$/,
    async open(bench, context) {
      const { id } = (await bench.tell('dangerCame', { area: 'jeopardy', text: 'The lamp has burnt my hand.' })) as { id: string }
      const words = unique('I have called them')
      const { page, get } = await at(bench, context, 'jeopardy', `danger/${id}`, ['operator'])
      await settled(page)
      await main(page).getByRole('button', { name: 'I look after it' }).click()
      const written = (): Locator => main(page).getByLabel('What was done about it')
      await written().fill(words)
      await settled(page)
      return { page, written, words, button: () => main(page).getByRole('button', { name: 'It is done' }), shows: () => expect(main(page)).toContainText('that it is done'), count: async () => Number((await get(`danger-reports/${id}`)).state === 'done') }
    },
  },
  'a package whose letters are not read for a danger': {
    route: 'danger_reports.read_package',
    hears: /^Letters to “.+” are not read for a danger any more\.$/,
    async open(bench, context) {
      const name = unique('claims')
      await bench.tell('offers', { area: 'jeopardy', name, workflows: [{ id: 'claim', title: 'Look at a claim' }] })
      const words = unique('It takes in claims after accidents')
      const { page, get } = await at(bench, context, 'jeopardy', 'danger', ['administrator'])
      await settled(page)
      await main(page).getByRole('button', { name: 'Leave a package out' }).click()
      await dialog(page).getByLabel('Package').selectOption(name)
      const written = (): Locator => dialog(page).getByLabel('Why? It stands in the record.')
      await written().fill(words)
      await settled(page)
      const row = (): Locator => main(page).locator(`[data-package="${name}"]`)
      return { page, written, words, button: () => dialog(page).getByRole('button', { name: 'Leave a package out' }), shows: () => expect(row()).toContainText(words), count: async () => (await get('danger-reports')).notRead.filter((one: { package: string }) => one.package === name).length }
    },
  },
  'somebody who has said no to agents': {
    route: 'said_no.add',
    isToldBySecond: true,
    hears: /^(It holds now|This held already), as no\. \d+\.$/,
    async open(bench, context) {
      const { page, get } = await at(bench, context, 'appeal', 'requests/said-no/new', ['operator'])
      const who = `${unique('rosa')}@beispiel.test`
      const written = (): Locator => main(page).getByLabel('Entry 1', { exact: true })
      await written().fill(who)
      await main(page).getByRole('radio', { name: /^No agent writes to them/ }).check()
      await settled(page)
      return {
        page, written, words: who, button: () => main(page).getByRole('button', { name: 'Add to the list' }), shows: () => expect(page.getByRole('heading', { level: 1 })).toHaveText('Who has said no to agents'),
        count: async () => (await get(`said-no?search=${encodeURIComponent(who)}`)).list.length,
      }
    },
  },
  'somebody who takes back their no to agents': {
    route: 'said_no.end',
    hears: /^It does not hold any more\.$/,
    async open(bench, context) {
      const who = `${unique('rosa')}@beispiel.test`
      const { page, get } = await at(bench, context, 'appeal', `requests/said-no?search=${encodeURIComponent(who)}`, ['operator'], {
        first: async (send) => send('POST', 'said-no', { what: 'use', request: null, marks: [{ kind: 'email', is: who }] }),
      })
      await main(page).getByRole('button', { name: /^They took it back/ }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Yes, they did' }), shows: () => expect(main(page)).toContainText('Nobody with this stands in the list.'), count: async () => 1 - (await get(`said-no?search=${encodeURIComponent(who)}`)).list.length }
    },
  },
  'who it is that asks about their data': {
    route: 'person_requests.prove',
    hears: /^Noted\. The program begins to look\.$/,
    async open(bench, context) {
      const { page, now } = await dataRequest(bench, context)
      const written = (): Locator => main(page).getByRole('radio', { name: 'They showed an official paper' })
      await written().check()
      return { page, button: () => main(page).getByRole('button', { name: 'It is this person' }), shows: () => expect(main(page)).toContainText('They showed an official paper. Said on'), count: async () => ((await now()).proof ? 1 : 0) }
    },
  },
  'more time for a request of a person': {
    route: 'person_requests.longer',
    hears: /^The answer was put off\.$/,
    async open(bench, context) {
      const { page, now } = await dataRequest(bench, context)
      await main(page).getByRole('button', { name: 'Put it off once' }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Put it off', exact: true }), shows: () => expect(main(page)).toContainText('was put off once'), count: async () => ((await now()).wasDue ? 1 : 0) }
    },
  },
  'another look for the data of a person': {
    route: 'person_requests.look',
    hears: /^The program looks through every place once more\.$/,
    async open(bench, context) {
      const { page, who, now } = await dataRequest(bench, context, { isProven: true })
      await main(page).getByRole('button', { name: 'Look again' }).click()
      const written = (): Locator => dialog(page).getByLabel(/^What to look for/)
      const words = `${who}\n${who.toUpperCase()}`
      await written().fill(words)
      return { page, written, words, button: () => dialog(page).getByRole('button', { name: 'Look now' }), shows: () => expect(main(page).getByText(who.toUpperCase(), { exact: true })).toBeVisible(), count: async () => (await now()).who.texts.length - 1 }
    },
  },
  'something of a person that stays': {
    route: 'person_requests.decide',
    hears: /^Noted\.$/,
    async open(bench, context) {
      const { page, who, now, region } = await dataRequest(bench, context, { isProven: true })
      return { page, button: () => region('Cases and runs').getByRole('button', { name: `It stays: Case ${who}` }), shows: () => expect(region('Cases and runs')).toContainText('Stays: 1'), count: async () => (await now()).places.looked[0].found.stays }
    },
  },
  'something of a person that is deleted': {
    route: 'person_requests.decide',
    hears: /^Noted\.$/,
    async open(bench, context) {
      const { page, who, now, region } = await dataRequest(bench, context, { isProven: true })
      await region('Cases and runs').getByRole('button', { name: `Delete: Case ${who}` }).click()
      return { page, button: () => dialog(page).getByRole('button', { name: 'Delete', exact: true }), shows: () => expect(region('Cases and runs')).toContainText('Deleted: 1', { timeout: 30_000 }), count: async () => 1 - (await now()).places.looked[0].found.found }
    },
  },
  'a place in which somebody has looked for a person': {
    route: 'person_requests.place',
    hears: /^Noted\.$/,
    async open(bench, context) {
      const { page, now, region } = await dataRequest(bench, context, { isProven: true })
      const hand = region('Where you have to look yourself')
      return { page, button: () => hand.getByRole('button', { name: 'Nothing there: Studio' }), shows: () => expect(hand.getByRole('button', { name: 'Take back: Studio' })).toBeVisible(), count: async () => (await now()).places.byHand.filter((one: any) => one.state === 'nothing').length }
    },
  },
  'the answer to a person about their data': {
    route: 'person_requests.answer',
    hears: /^The answer was noted\.$/,
    async open(bench, context) {
      const { page, now } = await dataRequest(bench, context, { isProven: true, keep: true })
      await main(page).getByRole('radio', { name: 'Done in part' }).check()
      await page.getByLabel('Why not all of it?').selectOption('A law says that it has to be kept')
      const written = (): Locator => page.getByLabel(/^In your words/)
      await written().fill('It stays for ten years.')
      return { page, written, words: 'It stays for ten years.', button: () => main(page).getByRole('button', { name: 'The person has their answer' }), shows: () => expect(main(page)).toContainText('Who asked was deleted with the end of the request.'), count: async () => ((await now()).state === 'over' ? 1 : 0) }
    },
  },
  'the way out': {
    route: 'sign_in.end',
    endsSession: true,
    hears: null,
    async open(bench, context) {
      const { page } = await at(bench, context, AREA, 'overview', ['operator'])
      const isIn = async (): Promise<boolean> => (await page.request.get(`${bench.address}/api/v1/me`)).ok()
      return { page, button: () => page.getByRole('button', { name: 'Sign out' }), shows: () => expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible(), count: async () => ((await isIn()) ? 0 : 1) }
    },
  },
}
