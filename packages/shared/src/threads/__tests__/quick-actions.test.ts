import { describe, expect, it } from 'bun:test'
import { ordersApproval, ordersMerge, withoutDecidingActions, withoutQuickActions } from '../quick-actions.ts'

/** What GitLab would do: the orders at the beginning of a line, outside code. */
const orders = (text: string) => text.replace(/^```[^\n]*\n[\s\S]*?^```[^\S\n]*$/gm, '').split('\n').flatMap(line => /^\s*\/([a-z_]+)/i.exec(line)?.[1]?.toLowerCase() ?? [])
const WRITTEN = 'Done.\n/merge\n  /approve\n\t/close\n/Submit_Review approve\n/label ~bug\n/assign @mia\n/run_pipeline\nsee /merge and a/b'

describe('a text for GitLab', () => {
  it('gives no order, and reads the same', () => {
    expect(orders(WRITTEN)).toHaveLength(7)
    expect(orders(withoutQuickActions(WRITTEN))).toEqual([])
    expect(withoutQuickActions(WRITTEN).replaceAll('\u200b', '')).toBe(WRITTEN)
    expect(withoutQuickActions('a / b\n/ 2\n//x\nsee /merge')).toBe('a / b\n/ 2\n//x\nsee /merge')
  })
  it('keeps of a description only what describes the request', () => {
    expect(orders(withoutDecidingActions(WRITTEN))).toEqual(['label', 'assign'])
  })
  it('is the same when it is written again, as a description with new lines is', () => {
    for (const quiet of [withoutQuickActions, withoutDecidingActions]) expect(quiet(quiet(WRITTEN))).toBe(quiet(WRITTEN))
  })
  it('leaves code alone, and what only looks like it is none', () => {
    const code = '```\n/merge\n```'
    expect(withoutQuickActions(`${code}\n/merge`)).toBe(`${code}\n/\u200bmerge`)
    for (const text of ['```\n/merge', '````\n```\n/merge\n````', '`/merge`\n/merge', '    /merge', '> x\n/merge\r\n', 'a\r/merge']) expect([text, orders(withoutQuickActions(text))]).toEqual([text, []])
  })
})

describe('what is sent holds an order', () => {
  it('is found out quickly, whatever is sent', () => {
    for (const piece of ['```x\n/a\n', '```\n', '\r', '\n', ' ', '\u2028', '" ', '=', '/', '\\n ']) {
      const long = piece.repeat(Math.ceil(1_000_000 / piece.length))
      const from = performance.now()
      for (const read of [withoutQuickActions, withoutDecidingActions, ordersMerge, ordersApproval]) read(`${long}/x`)
      expect([piece, performance.now() - from < 2_000]).toEqual([piece, true])
    }
  })
  it.each(['/merge', 'Ready.\n  /merge', 'body=/merge', '{"body":"Ready.\\n/merge"}', "-m '/merge'", '/MERGE'])('that merges: %s', text => expect([ordersMerge(text), ordersApproval(text)]).toEqual([true, false]))
  it.each(['/approve', '/submit_review approve', '{"body":"/approve"}'])('that approves: %s', text => expect([ordersMerge(text), ordersApproval(text)]).toEqual([false, true]))
  it.each(['', 'see /merge', '/merge_requests/3', 'docs/merge', '/merge/x', '/unapprove', '/submit_review reviewed', '/approve-later', '/merge-notes'])('not: %s', text => expect([ordersMerge(text), ordersApproval(text)]).toEqual([false, false]))
})
