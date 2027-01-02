/** The file of evidence in the web app (LNK-4): of what one can be made, its paper, and the words of a refusal. */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, type Connections, type OpenConnectionNode } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { canBeEvidence, CODE_KEY, evidenceProblem, keepCode, keepPaper, keptCode, keptPaper, PAPER_KEY, paperOfLanguage } from '../evidence'

const DOC = '01a2ba2d-7680-7539-8277-9d2d780c6fa4'
const of = (kind: OpenConnectionNode['kind'], place: OpenConnectionNode['place'] = {}): Pick<Connections, 'of' | 'nodes'> => ({ of: 'it', nodes: [{ ref: 'it', kind, key: null, title: 'A title', state: null, fact: null, place }] })

test('a page, a requirement and a criterion can be evidence; a file, a contract, a heading and every other thing cannot', () => {
  const yes = [of('criterion', { documentId: DOC, documentKind: 'requirements', anchor: '1.3' }), of('requirement', { documentId: DOC, documentKind: 'feature', anchor: 'REQ-CHK-001' }), of('page', { documentId: DOC, documentKind: 'product' }), of('design', { documentId: DOC, documentKind: 'system_design' }), of('spec', { spec: 'basket' })]
  const no = [of('knowledge', { documentId: DOC, documentKind: 'knowledge' }), of('design', { documentId: DOC, documentKind: 'contract' }), of('requirement', { documentId: DOC, documentKind: 'requirements', anchor: '#introduction' }), of('work_item'), of('theme'), of('test'), { of: 'it', nodes: [{ ref: 'it', kind: 'page' as const, hidden: true as const }] }, { of: 'it', nodes: [] }]
  expect(yes.map(canBeEvidence)).toEqual(yes.map(() => true))
  expect(no.map(canBeEvidence)).toEqual(no.map(() => false))
})

describe('the paper', () => {
  test('that of the browser until the person chooses one', () => {
    expect(['en-US', 'en-CA', 'es-MX', 'es_us', 'zh-Hans-US'].map(paperOfLanguage)).toEqual(['letter', 'letter', 'letter', 'letter', 'letter'])
    expect(['en-GB', 'de', 'de-DE', 'ar-SA', 'zh-CN', '', undefined].map(paperOfLanguage)).toEqual(['a4', 'a4', 'a4', 'a4', 'a4', 'a4', 'a4'])
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    expect(keptPaper(storage, 'en-US')).toBe('letter')
    keepPaper('a4', storage)
    expect(keptPaper(storage, 'en-US')).toBe('a4')
    kept.set(PAPER_KEY, 'papyrus')
    expect(keptPaper(storage, 'en-US')).toBe('letter')
  })
  test('a browser that keeps nothing has one all the same', () => {
    const refuses = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } }
    expect([keptPaper(refuses, 'en-GB'), keptPaper(null, 'en-US')]).toEqual(['a4', 'letter'])
    expect(() => keepPaper('a4', refuses)).not.toThrow()
  })
})

test('the lines of code go with the file only when the person said so in this browser', () => {
  const kept = new Map<string, string>()
  const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
  expect(keptCode(storage)).toBe('place')
  keepCode('lines', storage)
  expect(keptCode(storage)).toBe('lines')
  kept.set(CODE_KEY, 'all of it')
  expect(keptCode(storage)).toBe('place')
  const refuses = { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } }
  expect([keptCode(refuses), keptCode(null)]).toEqual(['place', 'place'])
  expect(() => keepCode('lines', refuses)).not.toThrow()
})

test('a refusal is one clear sentence, and says when to try again', () => {
  const refused = (status: number, code: string, details?: unknown) => evidenceProblem(new PlatformApiError({ status, code, message: 'words of the server', ...(details ? { details } : {}) } as ConstructorParameters<typeof PlatformApiError>[0]))
  expect(refused(422, 'limit_reached', { limit: 'evidence_parts', count: 42, max: 30 })).toEqual({ key: 'specs.connections.evidence.errors.tooMany', values: { number: '42', max: 30 } })
  expect(refused(422, 'secret_in_export')).toEqual({ key: 'specs.connections.evidence.errors.secret' })
  expect(refused(409, 'conflict', { reason: 'no_font' })).toEqual({ key: 'specs.connections.evidence.errors.noFont' })
  expect(refused(409, 'conflict', { reason: 'page_changing' })).toEqual({ key: 'specs.connections.evidence.errors.changing', retryable: true })
  expect(refused(503, 'unavailable')).toEqual({ key: 'specs.connections.evidence.errors.unavailable', retryable: true })
  expect(refused(429, 'rate_limited').key).toBe('specs.project.errors.rateLimited')
  for (const { key } of [refused(422, 'limit_reached', { limit: 'evidence_parts' }), refused(422, 'secret_in_export'), refused(503, 'unavailable'), refused(404, 'not_found')]) expect((en as Record<string, string>)[key]).toBeString()
})
