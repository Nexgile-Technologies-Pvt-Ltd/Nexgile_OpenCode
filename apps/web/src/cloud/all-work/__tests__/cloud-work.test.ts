/** The list of all work in the web app (CLI-8): whom it asks as whom, and what a tab in the background asks. */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PlatformApiError } from '@nexgile/platform-client'
import type { Membership } from '../../../shell/session'
import { answerWords, refusalOf, WebWork, type WorkClient } from '../cloud-work'
import { allWorkPath, hostAllWork } from '../waiting'

const HERE = '01a2273d-97a2-7000-9e62-918f72541c91'
const THERE = '01a2273d-97a2-7000-9e62-918f72541c92'
const CLOSED = '01a2273d-97a2-7000-9e62-918f72541c93'
const member = (orgId: string, more: Partial<Membership> = {}): Membership => ({ orgId, slug: orgId.slice(-2), name: orgId.slice(-2), ...more }) as Membership

const refused = (status: number, code: 'sso_required' | 'conflict', details?: Record<string, unknown>) => new PlatformApiError({ status, code, message: 'no', routeId: 'allWork.list', details })

/** A tab, as far as the list looks at it. */
const tab = { hidden: false, listeners: new Set<() => void>(), addEventListener: (_: string, listener: () => void) => { tab.listeners.add(listener) }, removeEventListener: (_: string, listener: () => void) => { tab.listeners.delete(listener) } }
const before = Object.getOwnPropertyDescriptor(globalThis, 'document')
beforeEach(() => {
  tab.hidden = false
  Object.defineProperty(globalThis, 'document', { value: tab, configurable: true })
})
afterEach(() => {
  if (before) Object.defineProperty(globalThis, 'document', before)
  else delete (globalThis as { document?: unknown }).document
})

function client(refuses: string[] = []) {
  const asked: string[] = []
  const call = async (id: string, { params }: { params: { orgId: string } }) => {
    asked.push(`${id} ${params.orgId.slice(-2)}`)
    if (refuses.includes(params.orgId)) throw refused(403, 'sso_required')
    if (id === 'allWork.waiting') return { waiting: 1 }
    return { cursor: 'c', isWhole: true, hasMore: false, workspaces: [], entries: [], gone: [] }
  }
  return { asked, client: { call } as unknown as WorkClient }
}
async function until(is: () => boolean): Promise<void> {
  const end = Date.now() + 3_000
  while (!is()) {
    if (Date.now() > end) throw new Error('It did not come')
    await Bun.sleep(5)
  }
}

test('its own organisation is asked as every page asks, another one so that its refusal does not take the tab away; a suspended one not at all', async () => {
  const [own, other] = [client(), client([THERE])]
  const work = new WebWork(HERE, own.client, () => other.client)
  work.setMemberships([member(THERE), member(CLOSED, { suspended: true } as Partial<Membership>), member(HERE)])
  const stop = work.start('page')
  await until(() => own.asked.length === 1 && other.asked.length === 1)
  expect(own.asked).toEqual(['allWork.list 91'])
  expect(other.asked).toEqual(['allWork.list 92'])
  await until(() => work.cloud.sources.some(({ state }) => state === 'locked'))
  // The one whose page is open is first
  expect(work.cloud.sources.map(({ id, state }) => [id, state])).toEqual([[HERE, 'ok'], [THERE, 'locked']])
  stop()
  expect(tab.listeners.size).toBe(0)
})

test('a tab in the background asks for the number only, and for the list when somebody looks at it again', async () => {
  const own = client()
  const work = new WebWork(HERE, own.client)
  work.setMemberships([member(HERE)])
  tab.hidden = true
  const stop = work.start('page')
  await until(() => own.asked.length === 1)
  expect(own.asked).toEqual(['allWork.waiting 91'])
  expect(work.cloud.waiting).toBe(1)
  tab.hidden = false
  for (const listener of tab.listeners) listener()
  await until(() => own.asked.length === 2)
  expect(own.asked[1]).toBe('allWork.list 91')
  stop()
})

test('a line that broke is no refusal', () => {
  expect(refusalOf(new TypeError('Failed to fetch'))).toBeNull()
  expect(refusalOf(refused(409, 'conflict', { reason: 'workspace_outdated' }))).toEqual({ status: 409, code: 'conflict', reason: 'workspace_outdated' })
})

test('only a missing right is said to be about the roles of the person', () => {
  const words = (status: number, code: ConstructorParameters<typeof PlatformApiError>[0]['code'], details?: Record<string, unknown>) => answerWords(new PlatformApiError({ status, code, message: 'no', details, retryAfterSeconds: 20, routeId: 'allWork.answer' }))
  expect(words(403, 'forbidden')).toEqual({ key: 'allWork.refused.right' })
  expect(words(403, 'feature_disabled')).toEqual({ key: 'web.flags.disabled' })
  expect(words(403, 'workspace_suspended')).toEqual({ key: 'cloud.errors.workspaceSuspended' })
  expect(words(402, 'quota_exceeded', { limitKey: 'runner.seconds.monthly' })).toMatchObject({ key: 'cloud.agents.quota.runnerTime' })
  expect(words(429, 'rate_limited')).toMatchObject({ key: 'web.common.rateLimited', values: { seconds: 20 } })
  expect([words(404, 'not_found'), words(409, 'conflict', { reason: 'workspace_outdated' }), words(500, 'internal')].map(({ key }) => key)).toEqual(['allWork.refused.gone', 'allWork.refused.outdated', 'allWork.refused.failed'])
  expect(answerWords(new TypeError('Failed to fetch'))).toEqual({ key: 'allWork.refused.offline' })
})

test('the way there, and to the next one that waits', () => {
  expect(allWorkPath('acme')).toBe('/o/acme/agents/work')
  expect(allWorkPath('a b', true)).toBe('/o/a%20b/agents/work?next')
  expect(Object.keys(hostAllWork(HERE, 'acme')).sort()).toEqual(['open', 'useWaiting'])
})
