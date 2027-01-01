/** MCH-1: the card of a thread's machine and what becomes of it, as they are drawn. What a press does is in the browser tests. */
import { afterEach, describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { flagsStore } from '../../../shell/flags'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import { lineClient, ORG } from '../../line/__tests__/fixtures'
import { createMachinesStore, type ThreadMachineNow } from '../machines-store'
import { MachineCard, MachineEnd, threadMachines } from '../ThreadMachine'
import { line, load, machine } from './fixtures'

const { client } = lineClient({})
const store = createMachinesStore({ client, orgId: ORG, workspaceId: ORG })
const plain = (s: string) => textOf(s).replace(/[\u2066-\u2069]/g, '').replace(/\u202f|\u00a0/g, ' ').replace(/ :/g, ':')
const card = (now: Partial<ThreadMachineNow>, onWho?: () => void, isShown?: boolean) => render(createElement(MachineCard, {
  now: { machine: null, load: null, ...now }, store, ...(onWho ? { onWho } : {}), ...(isShown === undefined ? {} : { screen: { isShown, toggle() {} } }),
}))
const end = (over: Parameters<typeof machine>[0] = {}) => render(createElement(MachineEnd, { now: { machine: machine(over), load: null }, store }))

describe('the card', () => {
  test('a machine that runs: its size, three bars that a screen reader can read, and how soon and for how much', () => {
    const html = card({ machine: machine(), load: load() })
    expect(plain(html)).toBe('Its own machine 2 processors, 4 GB, 20 GB Processor Memory 2.9 of 4 GB Disk 6.1 of 20 GB Ready in 21s, with the files and packages of the workspace $0.04 so far')
    expect(html.match(/role="meter"/g)?.length).toBe(3)
    expect(html).toMatch(/role="meter" aria-labelledby="([^"]+)" aria-valuemin="0" aria-valuemax="100" aria-valuenow="73" aria-valuetext="73%"/)
    expect(html).not.toContain('<button')
  })

  test('a disk or memory that is nearly full is marked, a busy processor is not', () => {
    const full = card({ machine: machine(), load: load({ cpuPercent: 100, diskBytes: 19.6 * 1024 ** 3 }) })
    expect(full.match(/bg-destructive/g)?.length).toBe(1)
  })

  test('in line: whoever may, takes it out; the list of who is busy only where it is offered', () => {
    const mine = card({ machine: machine({ state: 'waiting', line: line(), readySeconds: null, costMicroUsd: null }) }, () => {})
    expect(plain(mine)).toContain('Waits for a machine, place 1. 3 of 3 workspaces are busy. It starts by itself, in about 6 minutes.')
    expect(mine).toContain('data-thread-machine-out')
    expect(mine).toMatch(/role="status"[^>]*>Place 1 of 2 in line/)
    const theirs = card({ machine: machine({ state: 'waiting', line: line(), canChange: false }) })
    expect(theirs).not.toContain('<button')
  })

  test('one that did not start says why, and is started again by those who may; not one whose thread is over', () => {
    const failed = { state: 'failed', problem: 'copy_failed' } as const
    expect(plain(card({ machine: machine(failed) }))).toContain('The disk of the workspace could not be copied.')
    expect(card({ machine: machine(failed) })).toContain('data-thread-machine-again')
    expect(card({ machine: machine({ ...failed, canChange: false }) })).not.toContain('data-thread-machine-again')
    expect(card({ machine: machine({ ...failed, overAt: '2026-12-30T10:00:00.000Z' }) })).not.toContain('data-thread-machine-again')
    expect(card({ machine: machine({ state: 'stopped' }) })).not.toContain('data-thread-machine-again')
  })

  test('its screen is shown and hidden from here, also by a person who may only read', () => {
    const readOnly = { machine: machine({ canChange: false }) }
    expect(card(readOnly, undefined, false)).toMatch(/<button[^>]*aria-pressed="false"[^>]*data-thread-machine-screen=""/)
    expect(plain(card(readOnly, undefined, true))).toContain('2 processors, 4 GB, 20 GB Screen')
    expect(card(readOnly, undefined, true)).toContain('aria-pressed="true"')
  })

  test('a thread without a machine has no card', () => {
    expect(card({})).toBe('')
  })
})

describe('what becomes of it', () => {
  test('Keep it, and no more of it; a person who may only read has the sentence alone', () => {
    expect(plain(end())).toBe('When the thread is over: branch pushed, machine and disk deleted after 6 hours. Keep it')
    expect(plain(end({ isKept: true }))).toBe('When the thread is over: branch pushed, machine and disk kept for 30 days. Do not keep it')
    expect(end({ canChange: false })).not.toContain('<button')
  })

  test('a thread that is over: when it goes, and Delete now; nothing while it is being deleted', () => {
    const over = { overAt: '2026-12-30T10:00:00.000Z', deleteAt: '2026-12-30T16:00:00.000Z' }
    expect(plain(end(over))).toMatch(/are deleted on .* Delete now Keep it$/)
    expect(end({ ...over, state: 'deleting' })).toBe('')
  })
})

describe('the switch', () => {
  afterEach(() => flagsStore.setSession(null))
  const drawn = (isOn: boolean) => {
    flagsStore.setSession(null)
    flagsStore.setSession({ session: { id: 'made-up' }, memberships: [{ orgId: ORG, suspended: false }], productFlags: { [ORG]: { 'specs.enabled': true, 'cloud.thread_machines': isOn } } } as never)
    const { client, calls } = lineClient({ 'threadMachines.list': [{ items: [machine()] }] })
    const host = threadMachines({ client, orgId: ORG, workspaceId: ORG })
    return { calls, html: render(createElement(host.Card, { threadId: 'thr_voucher' })) + render(createElement(host.End, { threadId: 'thr_voucher' })) }
  }
  test('off: nothing is drawn', () => {
    expect(drawn(false)).toEqual({ calls: [], html: '' })
  })
})
