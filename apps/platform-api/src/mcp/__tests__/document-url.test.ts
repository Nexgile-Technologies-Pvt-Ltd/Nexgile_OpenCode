/**
 * BRN-7: the web app's address of a document that the Specs tools answer with (a comment's thread, a suggestion, the
 * threads of `list_document_comments`): a spec's document, a knowledge note, and a project document's own page, which
 * was the project's home page before (a thread on a feature document opened the project, not the feature).
 */
import { describe, expect, test } from 'bun:test'
import { documentUrl } from '../tools/lookup.ts'

const deps = { app: { config: { publicUrl: 'https://app.test/' } } } as never
const DOC = '01900000-0000-7000-8000-000000000001'

describe('documentUrl', () => {
  test("a spec's document: its spec and kind", () => {
    expect(documentUrl(deps, 'acme', 'ROOM', 'booking-reminders', 'requirements', DOC, null)).toBe('https://app.test/o/acme/specs/ROOM/s/booking-reminders/requirements')
  })

  test("a project document's own page, by its kind and name, as the web app's paths have it", () => {
    expect(documentUrl(deps, 'acme', 'ROOM', null, 'feature', DOC, 'room-booking')).toBe('https://app.test/o/acme/specs/ROOM/features/room-booking')
    expect(documentUrl(deps, 'acme', 'ROOM', null, 'system_design', DOC, 'reports-api')).toBe('https://app.test/o/acme/specs/ROOM/design/reports-api')
    expect(documentUrl(deps, 'acme', 'ROOM', null, 'skill', DOC, 'compare-old-specs')).toBe('https://app.test/o/acme/specs/ROOM/skills/compare-old-specs')
    expect(documentUrl(deps, 'acme', 'ROOM', null, 'product', DOC, 'product')).toBe('https://app.test/o/acme/specs/ROOM/product/product')
    expect(documentUrl(deps, 'acme', 'ROOM', null, 'steering', DOC, 'tech')).toBe('https://app.test/o/acme/specs/ROOM/product/tech')
    // a name and a slug with characters an address escapes
    expect(documentUrl(deps, 'a b', 'ROOM', null, 'feature', DOC, 'größe')).toBe('https://app.test/o/a%20b/specs/ROOM/features/gr%C3%B6%C3%9Fe')
  })

  test("a knowledge note's page by its id; without a name, the project's page", () => {
    expect(documentUrl(deps, 'acme', 'ROOM', null, 'knowledge', DOC, 'Booking rules 2019')).toBe(`https://app.test/o/acme/specs/knowledge/${DOC}`)
    expect(documentUrl(deps, 'acme', 'ROOM', null, 'steering')).toBe('https://app.test/o/acme/specs/ROOM')
  })
})
