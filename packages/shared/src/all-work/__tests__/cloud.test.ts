/** The cloud's part of the list of all work (CLI-8): asked again and again, one organisation by itself. */
import { afterEach, describe, expect, test } from 'bun:test'
import { answerRefusal, CloudWork, cloudPathOf, partAfter, type CloudWorkList, type PlatformRefusal } from '../cloud.ts'
import type { WorkEntry } from '../types.ts'

class Refused extends Error {
  constructor(readonly refusal: PlatformRefusal | null) { super('refused') }
}
const OFF = new Refused({ status: 403, code: 'feature_disabled' })
const LOCKED = new Refused({ status: 403, code: 'sso_required' })
const GONE_LINE = new Refused(null)

const entry = (id: string, more: Partial<WorkEntry> = {}): WorkEntry => ({
  kind: 'chat', id, project: null, title: `Chat ${id}`, state: 'finished', isWaiting: false, isInTurn: false, ask: null, doing: null, result: null, repository: null, folder: null, branch: null,
  costUsd: 0, pullRequest: null, isClosed: false, startedAt: '2026-12-31T08:00:00.000Z', changedAt: '2026-12-31T09:00:00.000Z', ...more,
})
const asks = (id: string, askId = 'a1'): WorkEntry => entry(id, { state: 'waits', isWaiting: true, isInTurn: true, ask: { id: askId, kind: 'question', text: 'CSV or JSON?', choices: ['CSV'] } })

/** An organisation as platform-api answers for it. */
class Org {
  workspaces = [{ id: 'w1', name: 'shop', isAwake: true, mayApprove: true, mayStart: true }]
  entries = new Map<string, WorkEntry & { workspaceId: string }>()
  calls: Array<{ after?: string; words?: string } | 'waiting'> = []
  refuses: Refused | null = null
  /** An answer waits until it is let go. */
  held: Promise<void> | null = null
  private changes: string[] = []

  set(one: WorkEntry, workspaceId = 'w1'): void {
    this.entries.set(one.id, { ...one, workspaceId })
    this.changes.push(one.id)
  }
  drop(id: string): void {
    this.entries.delete(id)
    this.changes.push(id)
  }
  async list(query: { after?: string; words?: string }): Promise<CloudWorkList> {
    this.calls.push(query)
    await this.held
    if (this.refuses) throw this.refuses
    const base = { cursor: String(this.changes.length), hasMore: false, workspaces: this.workspaces }
    if (query.words) return { ...base, isWhole: true, entries: [...this.entries.values()].filter(({ title }) => title.includes(query.words!)), gone: [] }
    if (!query.after) return { ...base, isWhole: true, entries: [...this.entries.values()], gone: [] }
    const ids = [...new Set(this.changes.slice(Number(query.after)))]
    return { ...base, isWhole: false, entries: ids.flatMap(id => this.entries.get(id) ?? []), gone: ids.filter(id => !this.entries.has(id)).map(id => ({ workspaceId: 'w1', kind: 'chat' as const, id })) }
  }
}

let work: CloudWork | null = null
afterEach(() => work?.end())

function world(names: string[], { answers = async () => 'taken' as const }: { answers?: (at: { orgId: string }) => Promise<'taken' | 'over'> } = {}) {
  const orgs = new Map(names.map(name => [name, new Org()]))
  const told = { count: 0 }
  // 5 s are 5 ms here
  work = new CloudWork({
    list: (id, query) => orgs.get(id)!.list(query),
    waiting: async id => {
      const org = orgs.get(id)!
      org.calls.push('waiting')
      if (org.refuses) throw org.refuses
      return [...org.entries.values()].filter(({ isWaiting }) => isWaiting).length
    },
    answer: answers,
    refusal: error => (error as Refused).refusal ?? null,
    changed: () => { told.count++ },
    timeScale: 0.001,
  })
  work.setOrganisations(names.map(name => ({ id: name, slug: name, name: name.toUpperCase() })))
  return { work, org: (name: string) => orgs.get(name)!, told }
}
const until = async (what: () => boolean) => {
  for (let i = 0; i < 400 && !what(); i++) await Bun.sleep(5)
  expect(what()).toBe(true)
}

describe('reading', () => {
  test('END-5: of forty organisations each one is asked less often, so that together they stay under two a second', async () => {
    const names = Array.from({ length: 40 }, (_, i) => `customer-${i}`)
    const { work, org } = world(names)
    const start = performance.now()
    work.setPace('page')
    await until(() => names.every(name => org(name).calls.length >= 3))
    // a second is a millisecond here: one of forty comes every 20 ms, and a timer is never early
    const mayAsk = (performance.now() - start) / 20 + 2
    for (const name of names) expect(org(name).calls.length).toBeLessThanOrEqual(mayAsk)
  })

  test('asks for everything once, then for what changed, and keeps what did not change as the same thing', async () => {
    const { work, org } = world(['acme'])
    org('acme').set(entry('one'))
    org('acme').set(asks('two'))
    work.setPace('page')
    await until(() => work.items.length === 2)
    const [one] = work.items
    expect(work.items.map(({ key }) => key)).toEqual(['cloud/w1/chat/one', 'cloud/w1/chat/two'])
    expect(work.waiting).toBe(1)
    expect(work.isOffered).toBe(true)
    expect(work.sources).toEqual([{ id: 'acme', name: 'ACME', state: 'ok', hasMore: false }])

    org('acme').set(entry('two', { state: 'works' }))
    org('acme').set(entry('three'))
    await until(() => work.items.length === 3)
    expect(work.waiting).toBe(0)
    expect(work.items[0]).toBe(one!)
    org('acme').drop('one')
    await until(() => work.items.length === 2)
    expect(org('acme').calls.filter(call => call !== 'waiting' && !call.after)).toHaveLength(1)
  })

  test('says nothing while nothing changes', async () => {
    const { work, org, told } = world(['acme'])
    org('acme').set(entry('one'))
    work.setPace('page')
    await until(() => work.items.length === 1)
    const [count, asked] = [told.count, org('acme').calls.length]
    await until(() => org('acme').calls.length > asked + 5)
    expect(told.count).toBe(count)
  })

  test('a workspace that is not there any more takes its entries along; one that falls asleep waits for nobody', async () => {
    const { work, org } = world(['acme'])
    org('acme').set(asks('one'))
    work.setPace('page')
    await until(() => work.waiting === 1)
    org('acme').workspaces = [{ ...org('acme').workspaces[0]!, isAwake: false }]
    await until(() => work.waiting === 0)
    expect(work.items[0]).toMatchObject({ state: 'stopped', ask: null, at: { isAsleep: true } })
    org('acme').workspaces = []
    await until(() => work.items.length === 0)
  })

  test('while only the number is shown nothing but the number is asked for', async () => {
    const { work, org } = world(['acme'])
    org('acme').set(asks('one'))
    work.setPace('count')
    await until(() => work.waiting === 1)
    expect(org('acme').calls).toEqual(['waiting'])
    work.setPace('page')
    await until(() => work.items.length === 1)
    work.setPace('off')
    const asked = org('acme').calls.length
    await Bun.sleep(40)
    expect(org('acme').calls.length).toBe(asked)
  })
})

describe('organisations', () => {
  test('three of them: the same chat id in each is three entries, and each answer goes to its own organisation', async () => {
    const answered: string[] = []
    const { work, org } = world(['acme', 'globex', 'umbra'], { answers: async ({ orgId }) => (answered.push(orgId), 'taken' as const) })
    for (const name of ['acme', 'globex', 'umbra']) {
      org(name).workspaces = [{ ...org(name).workspaces[0]!, id: `w-${name}` }]
      org(name).set(entry('one', { title: `Of ${name}`, isWaiting: true, isInTurn: true, state: 'waits', ask: { id: 'q', kind: 'approve', does: 'run', text: 'ls', reason: null } }), `w-${name}`)
    }
    work.setPace('page')
    await until(() => work.items.length === 3)
    expect(new Set(work.items.map(({ key }) => key)).size).toBe(3)
    for (const name of ['umbra', 'acme']) await work.answer(work.items.find(({ title }) => title === `Of ${name}`)!, 'q', { isAllowed: true })
    expect(answered).toEqual(['umbra', 'acme'])
  })

  test('one that does not answer keeps back none of the others, and what it said last stays', async () => {
    const { work, org } = world(['acme', 'globex'])
    org('acme').set(entry('one'))
    org('globex').set(entry('two'))
    work.setPace('page')
    await until(() => work.items.length === 2)
    org('globex').refuses = GONE_LINE
    await until(() => work.sources[1]!.state === 'failed')
    org('acme').set(entry('three'))
    await until(() => work.items.length === 3)
    expect(work.sources.map(({ state }) => state)).toEqual(['ok', 'failed'])
    org('globex').refuses = null
    org('globex').set(entry('four'))
    await work.readNow('globex')
    expect(work.sources[1]!.state).toBe('ok')
    expect(work.items).toHaveLength(4)
  })

  test('one that did not answer is asked later and later', async () => {
    const { work, org } = world(['acme'])
    org('acme').refuses = GONE_LINE
    work.setPace('page')
    await until(() => org('acme').calls.length === 5)
    // 5, 5, 10, 20 and 40 ms after each other; without that pause there were twenty
    expect(work.sources[0]!.state).toBe('failed')
    expect(work.isOffered).toBeNull()
  })

  test('one that has the list switched off is not named, and nothing of it stays', async () => {
    const { work, org } = world(['acme', 'globex'])
    org('acme').refuses = OFF
    org('globex').set(asks('two'))
    work.setPace('page')
    await until(() => work.items.length === 1 && work.sources.length === 1)
    expect(work.sources[0]!.id).toBe('globex')
    expect(work.isOffered).toBe(true)
    org('globex').refuses = OFF
    await until(() => work.isOffered === false)
    expect([work.items.length, work.waiting, work.sources.length]).toEqual([0, 0, 0])
  })

  test('one that lets nobody in like this says so, and does not make the list there', async () => {
    const { work, org } = world(['acme'])
    org('acme').refuses = LOCKED
    work.setPace('page')
    await until(() => work.sources[0]!.state === 'locked')
    expect(work.isOffered).toBeNull()
  })

  test('one that the person left is gone at once, also when it answers a moment later', async () => {
    const { work, org } = world(['acme', 'globex'])
    let letGo = () => {}
    org('globex').held = new Promise(resolve => { letGo = resolve })
    org('globex').set(entry('two'))
    org('acme').set(entry('one'))
    work.setPace('page')
    await until(() => work.items.length === 1)
    work.setOrganisations([{ id: 'acme', slug: 'acme', name: 'ACME' }])
    letGo()
    await Bun.sleep(20)
    expect(work.items.map(({ id }) => id)).toEqual(['one'])
  })
})

describe('answers', () => {
  test('a question that was answered is not asked again, although its workspace tells it a moment longer', async () => {
    const { work, org } = world(['acme'])
    org('acme').set(asks('one'))
    work.setPace('page')
    await until(() => work.waiting === 1)
    expect(await work.answer(work.items[0]!, 'a1', { text: 'CSV' })).toBe('taken')
    expect(work.items[0]).toMatchObject({ state: 'works', isWaiting: false, ask: null })
    // The same question comes once more
    org('acme').set({ ...asks('one'), doing: 'Reading' })
    await until(() => work.items[0]!.doing === 'Reading')
    expect(work.waiting).toBe(0)
    // Another one is shown at once
    org('acme').set(asks('one', 'a2'))
    await until(() => work.waiting === 1)
    expect(work.items[0]!.ask!.id).toBe('a2')
  })

  test('an answer that did not arrive leaves the question where it is', async () => {
    const { work, org } = world(['acme'], { answers: () => Promise.reject(GONE_LINE) })
    org('acme').set(asks('one'))
    work.setPace('page')
    await until(() => work.waiting === 1)
    await expect(work.answer(work.items[0]!, 'a1', { text: 'CSV' })).rejects.toThrow('refused')
    expect(work.waiting).toBe(1)
  })
})

test('the search asks every organisation, and names the one that did not answer', async () => {
  const { work, org } = world(['acme', 'globex', 'third'])
  org('acme').set(entry('one', { title: 'Old invoices', isClosed: true }))
  org('third').set(entry('two', { title: 'Old invoices' }))
  work.setPace('page')
  await until(() => work.items.length === 2)
  org('globex').refuses = GONE_LINE
  org('third').refuses = OFF
  const found = await work.find('invoices')
  expect(found.items.map(({ id }) => id)).toEqual(['one'])
  expect(found.failed).toEqual(['globex'])
})

test('what a refusal means', () => {
  expect(partAfter({ status: 403, code: 'feature_disabled' })).toBe('off')
  expect(partAfter({ status: 404, code: 'not_found' })).toBe('off')
  expect(partAfter({ status: 403, code: 'address_refused' })).toBe('locked')
  expect(partAfter({ status: 500, code: 'internal' })).toBe('failed')
  expect(partAfter(null)).toBe('failed')
  const conflict = (reason: string) => answerRefusal({ status: 409, code: 'conflict', reason })
  expect([conflict('workspace_outdated'), conflict('workspace_unavailable'), conflict('budget_ended'), conflict('other')]).toEqual(['outdated', 'unavailable', 'budget', 'failed'])
  expect(answerRefusal({ status: 503, code: 'unavailable', reason: 'workspace_starting' })).toBe('starting')
  expect([answerRefusal(null), answerRefusal({ status: 401, code: 'unauthenticated' }), answerRefusal({ status: 404, code: 'not_found' }), answerRefusal({ status: 403, code: 'forbidden' })]).toEqual(['offline', 'signIn', 'gone', 'right'])
})

test('the address of a chat and of a thread in the web app', () => {
  const at = { side: 'cloud', orgId: 'o', orgSlug: 'acme dev', orgName: 'Acme', workspaceId: 'w1', workspaceName: 'shop', isAsleep: true, mayApprove: true, mayStart: true } as const
  expect(cloudPathOf({ kind: 'chat', id: 'calm-river', project: null, at })).toBe('/o/acme%20dev/agents/w/w1?route=allSessions%2Fsession%2Fcalm-river')
  expect(cloudPathOf({ kind: 'thread', id: 't/1', project: { id: 'p1', name: 'Shop' }, at }, true)).toBe('/o/acme%20dev/agents/w/w1?route=projects%2Fproject%2Fp1&thread=t%2F1&show=changes')
  expect(cloudPathOf({ kind: 'chat', id: 'x', project: null, at: { side: 'computer', workspaceId: 'w', workspaceName: 'here' } })).toBeNull()
})
