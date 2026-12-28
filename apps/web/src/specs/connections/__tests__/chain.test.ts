/** The way from a gap to what fills it, and the run that a test's box speaks of (LNK-3). */
import { describe, expect, test } from 'bun:test'
import type { TestCaseExecution } from '@nexgile/platform-client'
import { lastRunOf } from '../ConnectionProof'
import { linkAt, linkSomething, linkWhenOpen, offerLinking } from '../pressed-place'

const run = (id: string, result: TestCaseExecution['result'], finishedAt: string | null) => ({ id, result, finishedAt }) as TestCaseExecution

describe('the last run of a test', () => {
  const runs = [run('open', 'untested', null), run('skipped', 'skipped', '2026-12-12T10:00:00Z'), run('new', 'fail', '2026-12-12T09:00:00.000Z'), run('old', 'pass', '2026-12-11T09:00:00Z')]
  test('is the one whose result the box says', () => {
    expect(lastRunOf(runs, '2026-12-12T09:00:00Z')?.id).toBe('new')
    expect(lastRunOf(runs, '2026-12-11T09:00:00Z')?.id).toBe('old')
  })
  test('else the newest that says something; one that is open or was skipped says nothing', () => {
    expect(lastRunOf(runs, null)?.id).toBe('new')
    expect(lastRunOf(runs, '2026-01-01T00:00:00Z')?.id).toBe('new')
    expect([lastRunOf(runs.slice(0, 2), null), lastRunOf([], null)]).toEqual([null, null])
  })
})

describe('naming the source of a criterion', () => {
  const text = () => {
    const asked: (string | undefined)[] = []
    return { asked, open: (documentId: string) => offerLinking({ documentId, link: (anchor) => void asked.push(anchor) }) }
  }
  test('in the text that is open, and in no other', () => {
    const { asked, open } = text()
    const close = open('one')
    linkAt('one')!('1.3')
    linkSomething()!()
    // read by React at each drawing: a new one each time would never come to an end
    expect(linkSomething()).toBe(linkSomething()!)
    expect(asked).toEqual(['1.3', undefined])
    expect(linkAt('two')).toBeNull()
    close()
    expect(linkAt('one')).toBeNull()
  })
  test('on a page without a text (a theme, a work item): its own form, and no requirement of a text', () => {
    let opened = 0
    linkWhenOpen('two', '1.2')
    const close = offerLinking({ documentId: null, link: () => void opened++ })
    linkSomething()!()
    expect([opened, linkAt('two')]).toEqual([1, null])
    close()
  })
  test('from another page: once, in the text it was asked for', () => {
    linkWhenOpen('two', '1.2')
    const other = text()
    other.open('one')()
    expect(other.asked).toEqual([])
    const { asked, open } = text()
    open('two')()
    open('two')()
    expect(asked).toEqual(['1.2'])
  })
})
