/** PGE-7: a press on One-page summary opens the page that is there, and says why none can be made. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PlatformApiError, type OnePageSummaryList } from '@nexgile/platform-client'
import { SaidProblem } from '../../editor/document-menu'
import { openOrMakeSummary, type SummaryPlace } from '../ask-agent'
import type { SummaryOf } from '../model'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const LIST: OnePageSummaryList = {
  items: [
    { documentId: ID(1), name: 'shop-on-one-page', title: 'Shop on one page', about: { kind: 'product', id: null } },
    { documentId: ID(2), name: 'checkout-on-one-page', title: 'Checkout on one page', about: { kind: 'folder', id: ID(12) } },
  ],
  overviewId: ID(3),
  mayMake: false,
}
const place = (answer: () => Promise<unknown>): SummaryPlace => ({ client: { call: answer as never }, orgId: ID(90), orgSlug: 'acme', projectId: ID(91), projectKey: 'SHOP' })
const press = (of: SummaryOf, answer: () => Promise<unknown> = async () => LIST) => openOrMakeSummary(place(answer), of, null).then((outcome) => outcome, (error: unknown) => (error instanceof SaidProblem ? error.problem.key : error))

describe('One-page summary', () => {
  const went: string[] = []
  const before = globalThis.window
  // the shell's router reads the page's address and writes the next one
  beforeEach(() => {
    went.length = 0
    globalThis.window = { location: { pathname: '/', search: '', hash: '', origin: 'http://localhost:5180', href: 'http://localhost:5180/' }, history: { state: null, pushState: (_state: unknown, _title: string, url: string) => went.push(url) }, dispatchEvent: () => true, addEventListener: () => {}, scrollTo: () => {} } as never
  })
  afterEach(() => {
    globalThis.window = before
  })

  test('that is there opens, also for somebody who may not make one', async () => {
    expect(await press({ kind: 'product' })).toBe('opened')
    expect(await press({ kind: 'folder', id: ID(12), title: 'Checkout' })).toBe('opened')
    expect(went).toEqual(['/o/acme/specs/SHOP/product/shop-on-one-page', '/o/acme/specs/SHOP/product/checkout-on-one-page'])
  })
  test('that is not there is for who may make one', async () => {
    expect(await press({ kind: 'spec', id: ID(12), slug: 'checkout', title: 'Checkout' })).toBe('specs.summary.errors.forbidden')
    expect(await press({ kind: 'folder', id: ID(13), title: 'Payments' })).toBe('specs.summary.errors.forbidden')
  })
  test('says what went wrong when the list cannot be read', async () => {
    const refuse = (code: 'feature_disabled' | 'unavailable', status: number) => async () => { throw new PlatformApiError({ status, code, message: code }) }
    expect(await press({ kind: 'product' }, refuse('feature_disabled', 403))).toBe('specs.summary.errors.off')
    expect(await press({ kind: 'product' }, refuse('unavailable', 503))).toBe('specs.project.errors.unavailable')
  })
})
