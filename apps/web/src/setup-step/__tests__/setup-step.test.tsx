/**
 * A step of a setup that was handed to a colleague (docs/cloud/setup.md), without a browser: the page of each step, which
 * handover opens it, the list the tab keeps of the signed-in person's steps, and what the colleague reads above the page.
 */
import { describe, expect, test } from 'bun:test'
import { MySetupHandover, roleAllows, SETUP_HANDOVER_STEPS } from '@nexgile/platform-client'
import { orgSettingsRegistry } from '../../settings/pages'
import { settingsPath } from '../../settings/registry'
import { PersonList } from '../../shell/person-list'
import type { SessionSnapshot } from '../../shell/session'
import { en, render, textOf } from '../../specs/__tests__/fixtures'
import { handoverOf } from '../handovers'
import { HandedStep } from '../HandedStep'
import { STEP_ACTIONS, STEP_PAGES, STEP_ROLES, stepOfPage, stepOfPath } from '../steps'
import { ASK_KEYS } from '../words'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const NOW = Date.parse('2026-12-27T10:00:00.000Z')
const handed = (extra: Partial<MySetupHandover> = {}): MySetupHandover =>
  MySetupHandover.parse({ id: id(1), orgId: id(2), slug: 'acme', orgName: 'Acme', step: 'git', askedBy: 'Olivia Owner', expiresAt: '2027-01-03T10:00:00.000Z', ...extra })

describe('the page of a step', () => {
  test('each step has a page of the settings, a role that has its right, and words for the email', () => {
    expect(Object.keys(STEP_PAGES).sort()).toEqual([...SETUP_HANDOVER_STEPS].sort())
    for (const step of SETUP_HANDOVER_STEPS) {
      const page = orgSettingsRegistry.page(STEP_PAGES[step])
      expect(page && (page.action ?? STEP_ACTIONS[step]), step).toBe(STEP_ACTIONS[step])
      expect(roleAllows(STEP_ROLES[step], STEP_ACTIONS[step]), step).toBe(true)
      expect(stepOfPage(STEP_PAGES[step])).toBe(step)
      expect(stepOfPath(settingsPath('acme', STEP_PAGES[step]))).toBe(step)
      expect([ASK_KEYS[step].named, ASK_KEYS[step].anonymous, ASK_KEYS[step].body].map(key => en(key)).every(Boolean)).toBe(true)
    }
  })
  test('no step for any other page', () => {
    expect(['/o/acme/settings/members', '/o/acme/settings', '/o/acme/settings/git/hosts', '/o/acme/specs/git', '/settings/git', '/'].map(stepOfPath)).toEqual([null, null, null, null, null, null])
  })
})

describe('which handover opens a page', () => {
  test('the one of this organisation and this step, while it is open', () => {
    const items = [handed(), handed({ id: id(3), slug: 'globex', step: 'limits' })]
    expect(handoverOf(items, 'acme', 'git', NOW)?.id).toBe(id(1))
    expect(handoverOf(items, 'globex', 'limits', NOW)?.id).toBe(id(3))
    expect([handoverOf(items, 'acme', 'limits', NOW), handoverOf(items, 'globex', 'git', NOW), handoverOf(items, 'acme', null, NOW)]).toEqual([undefined, undefined, undefined])
  })
  test('none after its last moment, even while the tab still has it in its list', () => {
    const items = [handed()]
    const ends = Date.parse(items[0]!.expiresAt)
    expect([handoverOf(items, 'acme', 'git', ends - 1)?.id, handoverOf(items, 'acme', 'git', ends)]).toEqual([id(1), undefined])
  })
})

describe('the list the tab keeps', () => {
  function sessionOf(first: string | null) {
    let user = first
    const listeners = new Set<() => void>()
    return {
      session: {
        snapshot: () => ({ session: user === null ? null : { user: { id: user } } }) as unknown as SessionSnapshot,
        subscribe: (listener: () => void) => (listeners.add(listener), () => void listeners.delete(listener)),
      },
      become(next: string | null) {
        user = next
        for (const listener of listeners) listener()
      },
    }
  }

  test('asks once for a person, again on refresh, and one request at a time', async () => {
    let asked = 0
    const list = new PersonList<number>(async () => [++asked], sessionOf(id(9)).session)
    expect(await Promise.all([list.load(), list.load()])).toEqual([{ status: 'ready', items: [1] }, { status: 'ready', items: [1] }])
    await list.load()
    expect(asked).toBe(1)
    await list.refresh()
    expect(list.snapshot()).toEqual({ status: 'ready', items: [2] })
  })
  test('nothing is asked for while nobody is signed in, and a sign-out forgets the list', async () => {
    let asked = 0
    const { session, become } = sessionOf(null)
    const list = new PersonList<number>(async () => [++asked], session)
    expect([(await list.load()).status, asked]).toEqual(['unknown', 0])
    become(id(9))
    await list.load()
    become(null)
    expect(list.snapshot()).toEqual({ status: 'unknown', items: [] })
  })
  test('an answer for somebody who is not signed in any more is dropped', async () => {
    const { session, become } = sessionOf(id(9))
    let answer = (_: number[]) => {}
    const list = new PersonList<number>(() => new Promise((resolve) => { answer = resolve }), session)
    const first = list.load()
    become(id(8))
    answer([1])
    await first
    expect(list.snapshot()).toEqual({ status: 'unknown', items: [] })
  })
  test('a read that fails keeps what the tab knew, says so, and is tried again', async () => {
    const answers: (() => Promise<number[]>)[] = [async () => [1], async () => { throw new Error('offline') }, async () => [3]]
    const list = new PersonList<number>(() => answers.shift()!(), sessionOf(id(9)).session)
    await list.load()
    expect(await list.refresh()).toMatchObject({ status: 'error', items: [1] })
    expect(await list.load()).toEqual({ status: 'ready', items: [3] })
  })
})

describe('above the page', () => {
  test('who handed the step over, for which organisation and until when', () => {
    const text = textOf(render(<HandedStep handover={handed()}><p>the page</p></HandedStep>))
    expect(text).toContain('Olivia Owner handed you this step of setting up Acme.')
    expect(text).toContain('Jan 3, 2027')
    expect(text).toContain('the page')
    expect(text).toContain('I’m done')
  })
  test('nobody is named when whoever handed it over has no name', () => {
    expect(textOf(render(<HandedStep handover={handed({ askedBy: null })}><p>the page</p></HandedStep>))).toContain('This step of setting up Acme was handed to you.')
  })
})
