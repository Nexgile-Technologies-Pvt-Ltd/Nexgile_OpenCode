/**
 * HND-02: a workspace page opened with `returnTo` sends the person back once (`trust-return.ts`). The workspace they
 * open afterwards, through "Cowork", a link to a thread or Back, stays open. The router is the real one, on a stand-in
 * window; `connect-repository.e2e.ts` does the same in the app.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test'
import { currentPath, navigateShell, trackWorkspaceEntry, workspaceReturnUrl } from '../../../shell/router'
import { withReturnTo } from '../agents-model'
import { forgetTrustReturn, goBackAfterTrust, trustReturn } from '../trust-return'

const WORKSPACE = '/o/acme/agents/w/123'
const PLAN = '/o/acme/specs/HT/spec/habits/plan?workspace=123'

class FakeWindow extends EventTarget {
  location = { pathname: '/', search: '', hash: '' }
  entries: string[] = ['/']
  history = {
    state: null as unknown,
    pushState: (_state: unknown, _title: string, url: string) => {
      this.entries.push(url)
      this.go(url)
    },
    replaceState: (_state: unknown, _title: string, url: string) => {
      this.entries[this.entries.length - 1] = url
      this.go(url)
    },
  }
  private go(url: string) {
    const { pathname, search, hash } = new URL(url, 'http://localhost')
    this.location = { pathname, search, hash }
  }
}

let fake: FakeWindow
let leave: () => void
const original = (globalThis as { window?: unknown }).window

beforeEach(() => {
  fake = new FakeWindow()
  ;(globalThis as { window?: unknown }).window = fake
  navigateShell(withReturnTo(WORKSPACE, PLAN))
  leave = trackWorkspaceEntry(currentPath())
})
afterEach(() => {
  leave()
  ;(globalThis as { window?: unknown }).window = original
})

test('the person goes back once, and the workspace they open next keeps them', () => {
  expect(trustReturn()).toBe(PLAN)
  goBackAfterTrust(PLAN)
  expect(fake.location.pathname + fake.location.search).toBe(PLAN)
  // "Cowork" in the header goes to this address
  expect(workspaceReturnUrl()).toBe(WORKSPACE)
  navigateShell(workspaceReturnUrl()!)
  expect(trustReturn()).toBeNull()
  // Back from the plan comes to the workspace's entry, which sends nobody away either
  expect(fake.entries).toEqual(['/', WORKSPACE, PLAN, WORKSPACE])
})

test('a link to a thread stays, also when the person left before they trusted', () => {
  navigateShell('/o/acme/specs/HT')
  expect(trustReturn()).toBeNull()
  navigateShell(`${WORKSPACE}?route=allSessions/session/42`)
  expect(trustReturn()).toBeNull()
})

test('who left before they trusted still goes back after it, and a later plan has its own way back', () => {
  navigateShell('/o/acme/specs/HT')
  navigateShell(workspaceReturnUrl()!)
  expect(trustReturn()).toBe(PLAN)
  goBackAfterTrust(PLAN)
  const other = '/o/acme/specs/HT/spec/reminders/plan'
  navigateShell(withReturnTo(WORKSPACE, other))
  expect(trustReturn()).toBe(other)
})

test('another product’s own returnTo is not the workspace’s, and pressing Open workspace forgets it', () => {
  navigateShell('/o/acme/specs?returnTo=%2Fo%2Facme%2Fhome')
  expect(trustReturn()).toBeNull()
  navigateShell(workspaceReturnUrl()!)
  forgetTrustReturn()
  expect(trustReturn()).toBeNull()
  expect(fake.location).toEqual({ pathname: WORKSPACE, search: '', hash: '' })
})
