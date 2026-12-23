/** SCP-5: what the schemas of the quality entries and `@nexgile/spec-model` share stays equal, and every product entry fits the schema. */
import { expect, test } from 'bun:test'
import { PutSpecQualityEntryBody, QUALITY_ENTRY_SYSTEMS, QUALITY_ENTRY_TOPICS, SPEC_QUALITY_LIMITS, SpecQualityEntryContent, SpecQualityEntryId } from '@nexgile/platform-client'
import { QUALITY_CATALOGUE, QUALITY_SYSTEMS, QUALITY_TOPICS } from '@nexgile/spec-model/quality-catalogue'
import { QUALITY_ENTRY_LIMITS } from '@nexgile/spec-model/quality-entries'

test('the kinds of system, the topics and the limits are the same in the client and the model', () => {
  expect([...QUALITY_ENTRY_SYSTEMS]).toEqual([...QUALITY_SYSTEMS])
  expect([...QUALITY_ENTRY_TOPICS]).toEqual([...QUALITY_TOPICS])
  const { ownPerOrg: _own, ...limits } = SPEC_QUALITY_LIMITS
  expect(limits).toEqual(QUALITY_ENTRY_LIMITS)
})

test('an organisation can start from every entry of the product', () => {
  for (const { id, ...entry } of QUALITY_CATALOGUE) {
    expect(SpecQualityEntryId.parse(id)).toBe(id)
    // through JSON, as the page sends it
    const sent = JSON.parse(JSON.stringify(entry))
    expect([id, SpecQualityEntryContent.safeParse(sent).error?.issues ?? null]).toEqual([id, null])
  }
})

test('an entry whose every text is as long as it may be, all of it escaped, fits the size of a request', () => {
  const long = (n: number) => '\u00e4'.repeat(n)
  const per = (n: number) => ({ en: long(n), de: long(n), fr: long(n) })
  const L = SPEC_QUALITY_LIMITS
  const entry = {
    topic: 'answer_time', name: per(L.name), systems: [...QUALITY_ENTRY_SYSTEMS], question: long(L.question), sentence: per(L.sentence),
    blanks: Array.from({ length: L.blanks }, (_, i) => ({ id: `b${i}${'x'.repeat(28)}`, label: long(L.blankLabel), kind: 'text', example: per(L.blankExample) })),
    usual: Array.from({ length: L.usual }, () => ({ text: long(L.usualText), source: { title: long(L.sourceTitle), url: `https://${long(L.sourceUrl - 8)}`, read: '2026-12-22' }, systems: [...QUALITY_ENTRY_SYSTEMS] })),
    proof: long(L.proof),
  }
  const body = { revision: 2_147_483_647, hidden: false, entry }
  expect(PutSpecQualityEntryBody.safeParse(body).success).toBe(true)
  const escaped = JSON.stringify(body).replace(/\u00e4/g, '\\u00e4')
  expect(escaped.length).toBeLessThan(96 * 1024)
  // and the column's own check
  expect(Buffer.byteLength(JSON.stringify(entry))).toBeLessThan(65_536)
})
