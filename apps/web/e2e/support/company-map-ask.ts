/**
 * Ask of the company map (USE-10, docs/cloud/company-map-ask.md) on the local stack: the made-up company with its notes, its two switches, and a model that asks the company what a test says.
 * The platform asks the model itself, so no workspace and no runner container is needed.
 */
import { randomUUID } from 'node:crypto'
import { expect, type Locator, type Page } from '@playwright/test'
import { type FakeResponder, type FakeTurn, lastUserText, offeredToolName } from '../../../electron/e2e/support/fake-llm-server.ts'
import { setFlag } from './admin.ts'
import { openCompanyFor } from './data-chats.ts'
import { openShop, setDatabases, type Shop } from './databases.ts'
import type { ScriptedModel, TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { signInNew } from './people.ts'
import { en } from './session-checks.ts'
import { asOwner } from './workspace.ts'

export const words = (key: string, values?: Record<string, string | number>): string => en(`companyMap.ask.${key}`, values)
export const pathOf = (org: Pick<TestOrg, 'slug'>, id?: string): string => `/o/${org.slug}/map/ask${id ? `?question=${id}` : ''}`

/** The tours of the map come to nobody by themselves: a card would lie on a page that the test is not about. `company-map-tours.e2e.ts` walks them, with people who are new. */
export const noMapTours = (page: Page, org: Pick<TestOrg, 'id'>): Promise<void> =>
  platformClient(page.request).call('companyMapTours.keep', { params: { orgId: org.id, tour: 'map_graph' }, body: { step: null, address: null, quiet: true } })

export async function setCompanyMap(page: Page, org: TestOrg, on: boolean): Promise<void> {
  await setFlag('cloud.company_map', on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(page.request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.company_map'], { timeout: 30_000 }).toBe(on)
  if (on) await noMapTours(page, org)
}

/**
 * The personal space of somebody who is new. A space stays with its account, with what an earlier run left in it, and two tests that use the space of the same person at the same time take the
 * switches and the sources away from each other.
 */
export async function ownSpace(page: Page, org: TestOrg, returnTo = '/account'): Promise<TestOrg> {
  const email = `alone-${randomUUID().slice(0, 8)}@example.test`
  await signInNew(page, email, returnTo)
  const { org: personal } = await platformClient(page.request).call('me.personalSpace.create', {})
  return { ...org, id: personal.id, slug: personal.slug, name: personal.name, owner: { ...org.owner, email } }
}

/**
 * The switches are on, and the company is connected with what its people wrote about it. Out of that the platform makes drafts by itself, a little later (CMP-6), so a test
 * that says exactly what is in the map takes the company without it (`notes: false`).
 */
export async function askable(page: Page, org: TestOrg, { notes = true }: { notes?: boolean } = {}): Promise<{ shop: Shop; connectionId: string }> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  const shop = await openShop(`ask_${randomUUID().slice(0, 8)}`)
  return { shop, connectionId: (await openCompanyFor(page, org, shop, { notes })).connectionId }
}
/** The model of the organisation, as the platform asks it. */
export async function useModel(org: TestOrg, { model }: Pick<ScriptedModel, 'model'>): Promise<void> {
  const name = `direct/${model}`
  await asOwner(org, (client) => client.call('ai.connections.create', {
    params: { orgId: org.id }, body: { slug: 'quick', name: 'Quick', presetId: 'deepseek', providerType: 'pi', models: [name], defaultModel: name, apiKey: 'made-up-key-0123456789', workspaceScope: 'all' },
  }))
}

/** A personal space outlives the test: the model that a run left there which was stopped half way goes before the next one. */
export async function forgetOwnModel(page: Page, org: Pick<TestOrg, 'id'>): Promise<void> {
  const [client, params] = [platformClient(page.request), { orgId: org.id }]
  const left = (await client.call('ai.connections.list', { params })).items.find(({ slug }) => slug === 'quick-ask')
  if (left) await client.call('ai.connections.delete', { params: { ...params, connectionId: left.id } })
}

interface Turn { role: string; content?: unknown }
/** How many answers of tools the model has since the question. */
export const resultsOf = (body: unknown): number => {
  const { messages } = body as { messages: Turn[] }
  return messages.length - 1 - messages.findLastIndex(({ role }) => role === 'user')
}
export const call = (name: string, args: Record<string, unknown>) => ({ toolCalls: [{ name, arguments: args }] })
/** The question that the model is asked now. */
export const questionOf = (body: unknown): string => lastUserText(body)
const OURS = 'not is_test and deleted_at is null'
export const counted = (args: Record<string, unknown> = {}) => call('count', {
  source: 'company', sql: `select count(*) as n from shop.customers where ${OURS}`, check_sql: `select sum(n) as n from (select country, count(*) as n from shop.customers where ${OURS} group by country) c`,
  row: 'last', unit: 'customers', checked_how: 'As the sum of the countries', ...args,
})
export const inCountry = (country: string, question: string) => counted({
  sql: `select count(*) as n from shop.customers where ${OURS} and country = '${country}'`, check_sql: `select sum(case when country = '${country}' then 1 else 0 end) as n from shop.customers where ${OURS}`,
  checked_how: 'With a one for each of them', whole_question: question,
})
export const byCountry = () => counted({
  sql: `select country, count(*) as n from shop.customers where ${OURS} group by country order by n desc`, check_sql: `select count(*) as n from shop.customers where ${OURS}`,
  value_column: 'n', label_column: 'country', row: 'all', checked_how: 'All of them together',
})

// ── the page ──
export const line = (page: Page): Locator => page.locator('[data-ask-line="new"] textarea')
export const after = (page: Page): Locator => page.locator('[data-ask-line="after"] textarea')
export const asked = (page: Page): Locator => page.locator('[data-asked]')
export const before = (page: Page): Locator => page.locator('[data-asked-before-one]')
export async function openAsk(page: Page, org: TestOrg): Promise<void> {
  await page.goto(pathOf(org))
  await expect(page.locator('[data-ask-page]')).toBeVisible({ timeout: 60_000 })
}
export async function ask(page: Page, question: string): Promise<Locator> {
  await line(page).fill(question)
  await line(page).press('Enter')
  const one = asked(page).filter({ hasText: question }).last()
  await expect(one).toBeVisible()
  return one
}
export const ended = (one: Locator, how: 'card' | 'none' | 'no' | 'which' | 'failed' | 'stopped' | 'rule') => expect(one).toHaveAttribute('data-asked-state', how, { timeout: 30_000 })

/** What the model says, by the words of the question; for anything else, that it is no question for a source. In the chat of Cowork the same model hands a question for a number over. */
export const answersWith = (answers: ReadonlyArray<readonly [string, FakeTurn]>): FakeResponder => (body) => {
  const question = questionOf(body)
  const offers = offeredToolName(body, /^ask_company_data$/)
  const found = answers.find(([words]) => question.includes(words))
  if (offers !== undefined) return found ? call('ask_company_data', {}) : { text: `Hello. You said: ${question.slice(0, 40)}` }
  return found?.[1] ?? call('cannot_answer', { reasons: [{ why: 'other' }], closest: [] })
}

/** Everything that this browser keeps for the page, as one text: both storages, each record of each database, and each answer in a cache (PRV-3). */
export const keptInBrowser = (page: Page): Promise<string> => page.evaluate(async () => {
  const of = <T>(wanted: IDBRequest<T>) => new Promise<T>((done, failed) => { wanted.onsuccess = () => done(wanted.result); wanted.onerror = () => failed(wanted.error) })
  const kept: unknown[] = [{ ...localStorage }, { ...sessionStorage }]
  for (const { name } of await indexedDB.databases()) {
    const base = await of(indexedDB.open(name!))
    for (const store of base.objectStoreNames) kept.push([name, store, await of(base.transaction(store).objectStore(store).getAll())])
    base.close()
  }
  for (const name of await caches.keys()) {
    const cache = await caches.open(name)
    for (const request of await cache.keys()) kept.push([request.url, await (await cache.match(request))?.text()])
  }
  return JSON.stringify(kept)
})
/** One record, one line and one answer, to see that `keptInBrowser` finds each of them. */
export const plantInBrowser = (page: Page, value: string): Promise<void> => page.evaluate(async (value) => {
  sessionStorage.setItem('planted', `${value}-session`)
  await new Promise<void>((done, failed) => {
    const open = indexedDB.open('planted', 1)
    open.onupgradeneeded = () => { open.result.createObjectStore('rows').put({ deep: [value] }, 1) }
    open.onsuccess = () => { open.result.close(); done() }
    open.onerror = () => failed(open.error)
  })
  await (await caches.open('planted')).put('/planted', new Response(`${value}-cache`))
}, value)
