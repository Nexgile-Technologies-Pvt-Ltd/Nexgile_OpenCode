/** DSI-4: the terms a project's open documents use: read once, kept for a while, never a reason to wait or to fail. */
import { describe, expect, test } from 'bun:test'
import { ORG_ID, PROJECT_ID } from '../../__tests__/fixtures'
import { agreedTerms, forgetProjectTerms, projectTerms } from '../project-terms'
import { specTerm } from './fixtures'

describe('the terms of the open documents', () => {
  test('agreed terms only, the project’s own in the place of the organisation’s', () => {
    const items = [
      specTerm({ scope: 'organisation', term: 'Customer', meaning: 'Anyone.' }),
      specTerm({ term: 'customer', meaning: 'A company that buys from us.' }),
      specTerm({ scope: 'organisation', term: 'invoice', meaning: 'What we send.', avoid: ['bill'] }),
      specTerm({ term: 'basket', state: 'proposed' }),
    ]
    expect(agreedTerms(items).map((term) => [term.term, term.meaning]).sort()).toEqual([
      ['customer', 'A company that buys from us.'],
      ['invoice', 'What we send.'],
    ])
  })

  test('one read serves every reader until it is old; a change made here is read at once', async () => {
    let calls = 0
    let clock = 0
    const api = { call: async () => ({ enabled: true, items: [specTerm({ term: `customer ${++calls}` })] }) } as never
    const read = () => projectTerms(api, ORG_ID, PROJECT_ID, { now: () => clock })
    const [a, b] = await Promise.all([read(), read()])
    expect(a).toBe(b)
    clock = 29_999
    expect((await read())[0]!.term).toBe('customer 1')
    clock = 30_000
    expect((await read())[0]!.term).toBe('customer 2')
    forgetProjectTerms()
    expect((await read())[0]!.term).toBe('customer 3')
    expect(calls).toBe(3)
  })

  test('the switch off, no right and a project that is gone are an empty list; another failure keeps the last list', async () => {
    let clock = 0
    let answer: () => Promise<unknown> = async () => ({ enabled: true, items: [specTerm()] })
    const api = { call: () => answer() } as never
    const read = () => projectTerms(api, ORG_ID, PROJECT_ID, { now: () => (clock += 60_000) })
    expect(await read()).toHaveLength(1)
    answer = async () => Promise.reject(Object.assign(new Error('x'), { status: 503, code: 'unavailable' }))
    expect(await read()).toHaveLength(1)
    answer = async () => ({ enabled: false, items: [specTerm()] })
    expect(await read()).toHaveLength(0)
    for (const refusal of [{ status: 403, code: 'forbidden' }, { status: 404, code: 'not_found' }]) {
      answer = async () => ({ enabled: true, items: [specTerm()] })
      expect(await read()).toHaveLength(1)
      answer = async () => Promise.reject(Object.assign(new Error('x'), refusal))
      expect(await read()).toHaveLength(0)
    }
  })
})
