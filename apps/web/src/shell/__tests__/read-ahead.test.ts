/**
 * What the address of a project's page asks for while the code of the page is on the way (`read-ahead.ts`): the project, and
 * for a document its spec and the document, in this order, once each, taken once, forgotten after a failure and after 30 seconds.
 */
import { describe, expect, test } from 'bun:test'
import { COUNTS_KEPT_MS, KEPT_MS, projectAddress, ReadAhead } from '../read-ahead'
import type { SessionSnapshot } from '../session'

const SHOP = { orgId: 'org-shop', slug: 'shop', name: 'Shop', role: 'editor' as const }
const session = (over: Record<string, unknown> = {}): SessionSnapshot => ({
  state: 'signed-in',
  session: { user: { id: 'u' }, memberships: [SHOP], currentOrgId: SHOP.orgId, ...over },
}) as unknown as SessionSnapshot
const PROJECT = { id: 'p1', key: 'SHOP' }
const SPEC = { id: 's1', documents: [{ kind: 'requirements', id: 'd1' }, { kind: 'design', id: 'd2' }] }
const PHASES = { items: [] }
const ANSWERS: Record<string, unknown> = { 'specs.phases.list': PHASES, 'specs.workItems.groups': { groups: [] }, 'specs.projects.getByKey': PROJECT, 'specs.specs.getBySlug': SPEC, 'specs.document.get': { id: 'd1' } }

function harness(answers: Record<string, unknown> = ANSWERS) {
  const calls: Array<[string, unknown]> = []
  const clock = { now: 1_000 }
  const client = {
    async call(id: string, input: { params: unknown }) {
      calls.push([id, input.params])
      if (answers[id] instanceof Error) throw answers[id]
      return answers[id]
    },
  }
  const tickets: string[] = []
  return { calls, clock, tickets, ahead: new ReadAhead(() => client as never, () => clock.now, (orgId, documentId) => void tickets.push(`${orgId} ${documentId}`)) }
}
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

describe('the address of a project', () => {
  test('its organisation, project, spec and document; without a document the spec chooses', () => {
    expect(projectAddress('/o/shop/specs/SHOP/s/keep-the-basket/design')).toEqual({ org: 'shop', project: 'SHOP', spec: 'keep-the-basket', document: 'design' })
    expect(projectAddress('/o/shop/specs/SHOP/s/keep-the-basket/')).toEqual({ org: 'shop', project: 'SHOP', spec: 'keep-the-basket', document: null })
  })
  test('any other page of the project names the project alone', () => {
    for (const path of ['/o/shop/specs/SHOP', '/o/shop/specs/SHOP/', '/o/shop/specs/SHOP/items/SHOP-1', '/o/shop/specs/SHOP/s/', '/o/shop/specs/SHOP/s/a/b/c']) {
      expect(projectAddress(path), path).toEqual({ org: 'shop', project: 'SHOP', spec: null, document: null })
    }
  })
  test('any other address is none', () => {
    for (const path of ['/', '/o/shop/specs', '/o/shop/specs/search', '/o/shop/specs/new', '/o/shop/specs/TOOLONGAKEYFORONE', '/g/shop/specs/SHOP/s/x', '/o/shop/specs/SHOP/s/%E0%A4%A/design']) expect(projectAddress(path), path).toBeNull()
  })
})

describe('reading ahead', () => {
  const path = '/o/shop/specs/SHOP/s/keep-the-basket/requirements'

  test('asks for project, spec and document, one after the other, and each is taken once', async () => {
    const { ahead, calls } = harness()
    await ahead.start(path, session())
    await settled()
    expect(calls).toEqual([
      ['specs.projects.getByKey', { orgId: 'org-shop', key: 'SHOP' }],
      ['specs.specs.getBySlug', { orgId: 'org-shop', projectId: 'p1', slug: 'keep-the-basket' }],
      ['specs.document.get', { orgId: 'org-shop', documentId: 'd1' }],
    ])
    expect(ahead.look('project', 'org-shop:SHOP')).toBe(PROJECT as never)
    expect(ahead.look('project', 'org-shop:SHOP')).toBe(PROJECT as never)
    expect(await ahead.take('project', 'org-shop:SHOP')).toBe(PROJECT as never)
    expect(ahead.look('project', 'org-shop:SHOP')).toBeUndefined()
    expect(ahead.askedAt('project', 'org-shop:SHOP')).toBeUndefined()
    expect(ahead.take('project', 'org-shop:SHOP')).toBeNull()
    expect(await ahead.take('spec', 'p1:keep-the-basket')).toBe(SPEC as never)
    expect(await ahead.take('document', 'd1')).toEqual({ id: 'd1' } as never)
  })

  test('an answer that is on the way is not there yet, and can be taken already', async () => {
    const { ahead } = harness()
    const started = ahead.start(path, session())
    expect(ahead.look('project', 'org-shop:SHOP')).toBeUndefined()
    expect(await ahead.take('project', 'org-shop:SHOP')).toBe(PROJECT as never)
    await started
  })

  test('says when the server was asked for an answer that is there, not when it came: what changed since then the page has to hear', async () => {
    let answer: (spec: unknown) => void = () => undefined
    const { ahead, clock } = harness({ ...ANSWERS, 'specs.specs.getBySlug': new Promise(resolve => { answer = resolve }) })
    const started = ahead.start(path, session())
    await settled()
    clock.now += 700
    expect(ahead.askedAt('spec', 'p1:keep-the-basket')).toBeUndefined()
    answer(SPEC)
    await started
    clock.now += 500
    expect(ahead.askedAt('spec', 'p1:keep-the-basket')).toBe(1_000)
    expect(ahead.askedAt('spec', 'p1:another')).toBeUndefined()
    clock.now += KEPT_MS
    expect(ahead.askedAt('spec', 'p1:keep-the-basket')).toBeUndefined()
  })

  test('the ticket of the live connection is asked for with the document, also when the document fails; never without one', async () => {
    const { ahead, tickets } = harness({ ...ANSWERS, 'specs.document.get': new Error('500') })
    await ahead.start(path, session())
    await settled()
    expect(tickets).toEqual(['org-shop d1'])
    await ahead.start('/o/shop/specs/SHOP/s/keep-the-basket', session())
    await ahead.start('/o/shop/specs/SHOP/s/keep-the-basket/tasks', session())
    await ahead.start('/o/shop/specs/SHOP/items', session())
    expect(tickets).toHaveLength(1)
  })

  test('without a document in the address only the spec is asked for: which one it opens on, the page decides', async () => {
    const { ahead, calls } = harness()
    await ahead.start('/o/shop/specs/SHOP/s/keep-the-basket', session())
    expect(calls.map(([id]) => id)).toEqual(['specs.projects.getByKey', 'specs.specs.getBySlug'])
  })

  test('at any other page of the project only the project is asked for', async () => {
    const { ahead, calls } = harness()
    await ahead.start('/o/shop/specs/SHOP/phases', session())
    expect(calls.map(([id]) => id)).toEqual(['specs.projects.getByKey'])
  })

  test('a page opened from another page asks for its project alone, and once when React begins it anew', async () => {
    const { ahead, calls, clock, tickets } = harness()
    await ahead.open(path, session())
    clock.now += KEPT_MS
    await ahead.open(path, session())
    expect(calls).toEqual([['specs.projects.getByKey', { orgId: 'org-shop', key: 'SHOP' }]])
    expect(tickets).toEqual([])
    expect(await ahead.take('project', 'org-shop:SHOP')).toBe(PROJECT as never)
  })

  test('the next page asks again: after the first took its answer, when nobody took it, and at another address', async () => {
    const { ahead, calls, clock } = harness()
    await ahead.open(path, session())
    await ahead.take('project', 'org-shop:SHOP')
    await ahead.open(path, session())
    expect(calls).toHaveLength(2)
    await ahead.open('/o/shop/specs/SHOP', session())
    expect(calls).toHaveLength(3)
    clock.now += KEPT_MS + 1
    await ahead.open('/o/shop/specs/SHOP', session())
    expect(calls).toHaveLength(4)
  })

  test('a page that is drawn while the address was read ahead does not ask a second time', async () => {
    const { ahead, calls } = harness()
    await ahead.start('/o/shop/specs/SHOP', session())
    await ahead.open('/o/shop/specs/SHOP', session())
    expect(calls).toHaveLength(1)
  })

  test('a failure of a page opened from another page is forgotten too: the page asks itself and says what is wrong', async () => {
    const { ahead, calls } = harness({ ...ANSWERS, 'specs.projects.getByKey': new Error('404') })
    await ahead.open('/o/shop/specs/SHOP/items', session())
    expect(ahead.take('project', 'org-shop:SHOP')).toBeNull()
    expect(calls).toHaveLength(1)
  })

  test('the list of work items: the phases and what each counts follow the project, on a first load and from another page', async () => {
    for (const way of ['start', 'open'] as const) {
      for (const address of ['/o/shop/specs/SHOP/items', '/o/shop/specs/SHOP/items/']) {
        const { ahead, calls, clock } = harness()
        await ahead[way](address, session())
        await settled()
        expect(calls, way).toEqual([
          ['specs.projects.getByKey', { orgId: 'org-shop', key: 'SHOP' }],
          ['specs.phases.list', { orgId: 'org-shop', projectId: 'p1' }],
          ['specs.workItems.groups', { orgId: 'org-shop', projectId: 'p1' }],
        ])
        expect(await ahead.take('phases', 'p1')).toBe(PHASES as never)
        // counts are soon old: somebody may have finished an item before the page was there to hear of it
        clock.now += COUNTS_KEPT_MS + 1
        expect(ahead.take('phaseGroups', 'p1')).toBeNull()
        expect(await ahead.take('project', 'org-shop:SHOP')).toBe(PROJECT as never)
      }
    }
  })

  test('a list with a filter or a view, the board and one item read something else: the project alone', async () => {
    const { ahead, calls } = harness()
    await ahead.open('/o/shop/specs/SHOP/items', session(), '?status=ready')
    await ahead.start('/o/shop/specs/SHOP/items', session(), '?look=table')
    await ahead.open('/o/shop/specs/SHOP/items/board', session())
    await ahead.open('/o/shop/specs/SHOP/items/SHOP-1', session())
    expect(calls.map(([id]) => id)).toEqual(Array(4).fill('specs.projects.getByKey'))
  })

  test('what the page of the list asked for by itself before that is not asked for a second time', async () => {
    let answer: (project: unknown) => void = () => undefined
    const { ahead, calls } = harness({ ...ANSWERS, 'specs.projects.getByKey': new Promise((resolve) => { answer = resolve }) })
    const opened = ahead.open('/o/shop/specs/SHOP/items', session())
    expect(ahead.take('phases', 'p1')).toBeNull()
    answer(PROJECT)
    await opened
    expect(calls.map(([id]) => id)).toEqual(['specs.projects.getByKey', 'specs.workItems.groups'])
    // the next time it is asked for again
    await ahead.take('project', 'org-shop:SHOP')
    await ahead.open('/o/shop/specs/SHOP/items', session())
    expect(calls.map(([id]) => id).slice(2)).toEqual(['specs.projects.getByKey', 'specs.phases.list', 'specs.workItems.groups'])
  })

  test('a failure of the phases or the counts is forgotten, and the rest is there', async () => {
    const { ahead } = harness({ ...ANSWERS, 'specs.workItems.groups': new Error('500') })
    await ahead.open('/o/shop/specs/SHOP/items', session())
    await settled()
    expect(ahead.take('phaseGroups', 'p1')).toBeNull()
    expect(await ahead.take('phases', 'p1')).toBe(PHASES as never)
  })

  test('a failure is forgotten, also for somebody who waits for it, and nothing after it is asked for', async () => {
    const { ahead, calls } = harness({ ...ANSWERS, 'specs.projects.getByKey': new Error('404') })
    const started = ahead.start(path, session())
    expect(await ahead.take('project', 'org-shop:SHOP')).toBeNull()
    await started
    const again = harness({ ...ANSWERS, 'specs.projects.getByKey': new Error('404') })
    await again.ahead.start(path, session())
    expect(again.ahead.take('project', 'org-shop:SHOP')).toBeNull()
    expect(calls).toHaveLength(1)
  })

  test('an answer older than 30 seconds is not used, nor any after signing out', async () => {
    const { ahead, clock } = harness()
    await ahead.start(path, session())
    clock.now += KEPT_MS + 1
    expect(ahead.look('project', 'org-shop:SHOP')).toBeUndefined()
    expect(ahead.take('spec', 'p1:keep-the-basket')).toBeNull()
    await ahead.start(path, session())
    ahead.forget()
    expect(ahead.look('project', 'org-shop:SHOP')).toBeUndefined()
  })

  test('nothing is asked for a guest, in another organisation than the current one, a suspended one, or signed out', async () => {
    const { ahead, calls } = harness()
    await ahead.start(path, session({ memberships: [] }))
    await ahead.start(path, session({ currentOrgId: 'org-other' }))
    await ahead.start(path, session({ memberships: [{ ...SHOP, suspended: true }] }))
    await ahead.start(path, { state: 'signed-out' })
    await ahead.start(path, { ...session(), state: 'legal' })
    await ahead.start('/o/shop/specs/search', session())
    ahead.open(path, session({ memberships: [] }))
    ahead.open(path, session({ currentOrgId: 'org-other' }))
    ahead.open(path, session({ memberships: [{ ...SHOP, suspended: true }] }))
    ahead.open(path, { state: 'signed-out' })
    ahead.open('/o/shop/specs/search', session())
    expect(calls).toEqual([])
  })
})
