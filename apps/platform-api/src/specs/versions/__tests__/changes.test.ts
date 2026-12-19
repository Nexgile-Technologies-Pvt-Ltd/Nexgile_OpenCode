/**
 * SYNC-3: `changesHunks`, the hunks `get_document_changes` answers from SPC-06's comparison: each with a unified diff
 * (` `, `-`, `+`), within the answer's budget of hunks and bytes, and the line numbers of an empty side.
 */
import { describe, expect, test } from 'bun:test'
import { changesHunks } from '../changes.ts'
import { compareMarkdown } from '../compare.ts'

const lines = (n: number, word: string) => Array.from({ length: n }, (_, i) => `${word} ${i + 1}.`)

describe('changesHunks', () => {
  test('a changed line is a hunk with its context, removed then added; the same text has none', () => {
    const from = ['# Payments', '', '- `charge(orderId, amountCents)` charges the card.', '- `refund(chargeId)` refunds it.', ''].join('\n')
    const to = from.replace('charge(orderId, amountCents)', 'charge(orderId, amount, currency)')
    const out = changesHunks(compareMarkdown(from, to, 'system_design'))
    expect(out.complete).toBe(true)
    expect(out.hunks).toHaveLength(1)
    expect(out.hunks[0]!.diff.split('\n')).toEqual(expect.arrayContaining(['-- `charge(orderId, amountCents)` charges the card.', '+- `charge(orderId, amount, currency)` charges the card.']))
    expect(out.hunks[0]!.from.startLine).toBe(out.hunks[0]!.to.startLine)
    expect(changesHunks(compareMarkdown(from, from, 'system_design'))).toEqual({ hunks: [], complete: true })
  })

  test('other scripts and emoji keep their characters; text added at the end, or all of it removed, starts on a line of at least 1', () => {
    const from = '# 決済\n\n支払いは円で行う。\n'
    const to = '# 決済\n\n支払いは円で行う。\n\n返金は 🔁 で示す。\n'
    const added = changesHunks(compareMarkdown(from, to, 'design'))
    expect(added.hunks.map((h) => h.diff).join('\n')).toContain('+返金は 🔁 で示す。')
    const emptied = changesHunks(compareMarkdown(to, '', 'design'))
    expect(emptied.hunks.length).toBeGreaterThan(0)
    for (const h of [...added.hunks, ...emptied.hunks]) {
      expect(h.from.startLine).toBeGreaterThanOrEqual(1)
      expect(h.to.startLine).toBeGreaterThanOrEqual(1)
    }
    expect(emptied.hunks.at(-1)!.to.lineCount).toBe(0)
  })

  test('past the budget of hunks or of bytes, the rest is left out and the answer is not complete; a hunk is never cut', () => {
    // twenty paragraphs, every other one changed: ten regions
    const from = lines(20, 'Paragraph').join('\n\n')
    const to = lines(20, 'Paragraph')
      .map((l, i) => (i % 2 === 0 ? `${l} Changed.` : l))
      .join('\n\n')
    const result = compareMarkdown(from, to, 'design')
    const all = changesHunks(result)
    expect(all.complete).toBe(true)
    expect(all.hunks.length).toBeGreaterThan(3)
    const few = changesHunks(result, { hunks: 3, bytes: 1_000_000 })
    expect(few).toEqual({ hunks: all.hunks.slice(0, 3), complete: false })
    // a byte budget that the first hunk fits and the second does not
    const first = new TextEncoder().encode(all.hunks[0]!.diff).byteLength
    const cut = changesHunks(result, { hunks: 200, bytes: first + 1 })
    expect(cut).toEqual({ hunks: [all.hunks[0]!], complete: false })
    expect(changesHunks(result, { hunks: 200, bytes: first - 1 })).toEqual({ hunks: [], complete: false })
    // bytes are UTF-8: a budget counted in characters would let more through
    const wide = compareMarkdown('é', 'ü'.repeat(10), 'design')
    const bytes = new TextEncoder().encode(changesHunks(wide).hunks[0]!.diff).byteLength
    expect(changesHunks(wide, { hunks: 1, bytes: bytes - 1 }).complete).toBe(false)
  })
})
