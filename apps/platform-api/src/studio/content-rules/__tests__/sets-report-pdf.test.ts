/** The words of people in the PDF for an auditor: in which order they stand in a sentence of ours. The PDF itself: `sets.integration.ts`. */
import { expect, test } from 'bun:test'
import type { StudioRulesReport } from '@nexgile/platform-client'
import type { JSONContent } from '@tiptap/core'
import { apart, isRightToLeft } from '../../../doc-files/scripts.ts'
import { translator } from '../../../specs/doc-files/words.ts'
import { reportPdf } from '../sets-report-pdf.ts'

const at = '2026-12-29T10:00:00.000Z'
const NAME = 'مدير الحماية (100 %)'
const report = (name: string): StudioRulesReport => ({
  format: 'nexgile.rules-report/v1', made_at: at, made_by: name, organization: { id: 'o', name: 'Acme' }, notes: [], counts: { kept: 1, not_kept: 0, needs_answer: 0, old: 0, not_ours: 0, not_known: 0 }, projects: [],
  set: { id: 'gdpr', title: 'GDPR', law: 'EU 2016/679', edition: 1, as_of: '2026-01-01', since: null, lawyer: { name, on: '2026-01-02', written_by: null, written_at: null } },
  version: { number: 1, digest: `sha256:${'a'.repeat(64)}`, key: 'k', signed_at: at },
  rules: [{
    id: 'r', place: 'Art. 9', url: 'https://example.test', title: 'Rule', law: 'Asks', here: 'Here', state: 'kept', why: null, since: { number: 1, at, by: name, or_earlier: false }, adds: [], stricter: [], question: 'Do you?',
    answer: { says: 'yes', words: name, by: name, at, on: null, value: null }, test: { file: 'a.test.ts', name: 'x' }, proof: [{ kind: 'texts', title: 'Texts', runtime: name, area: name, state: 'there', count: 1, first: at, last: at }],
  }],
  areas: [],
  versions: [{ number: 1, signed_at: at, digest: `sha256:${'a'.repeat(64)}`, written_by: [name, null], reason: name, approved_by: name, approved_at: at, approved_words: `${name}\n${name}` }],
})
/** Each line of the document as one text, as a paragraph is read. */
const linesOf = (node: JSONContent): string[] => {
  const own = (node.content ?? []).some(({ type }) => type === 'text') ? [(node.content ?? []).map(({ type, text }) => (type === 'text' ? text : '\n')).join('')] : []
  return [...own, ...(node.content ?? []).flatMap(linesOf)]
}
const printed = (name: string): string[] => {
  const { job, document } = reportPdf(report(name), translator(), 'UTC')
  return [...job.head.subtitles, ...linesOf((document.text as { json: JSONContent }).json)]
}

test('a name written from right to left is set apart in each sentence, so the sentence stays one of English', () => {
  const lines = printed(NAME)
  const set = `\u2068${NAME}\u2069`
  for (const line of [`Made on 29 December 2026 at 10:00 (UTC) by ${set}`, `${set}, on 2 January 2026`, `Version 1, signed on 29 December 2026, approved by ${set}`, `Yes. ${set}, on 29 December 2026\n${NAME}`, `${set}, somebody whose account was deleted`, `${set}, on 29 December 2026: ${set}\n${set}`]) {
    expect(lines).toContain(line)
    expect(isRightToLeft(line)).toBe(false)
  }
  // what stands alone reads from its own side
  expect(lines).toContain(NAME)
  expect(isRightToLeft(NAME)).toBe(true)
})

test('any other name stays as it was typed, and nobody turns the words behind their name around', () => {
  expect(printed('Zoë Müller').join()).not.toMatch(/[\u2066-\u2069]/)
  expect(printed('\u202EMia').slice(0, 3).join()).toContain('by Mia')
  expect([apart('Mia'), apart('\u2069\u202Eمدير\u202C'), apart('a\nمدير'), apart('')]).toEqual(['Mia', '\u2068مدير\u2069', 'a\n\u2068مدير\u2069', ''])
  expect(['\u2068مدير\u2069 5', '\u2068مدير', '\u2069مدير', '\u2068a\u2069 مدير', '5 مدير'].map(isRightToLeft)).toEqual([false, false, true, true, true])
})
