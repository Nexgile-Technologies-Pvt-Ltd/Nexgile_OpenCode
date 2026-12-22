/** A term as the server answers it, for the tests of DSI-4. */
import type { SpecTerm } from '@nexgile/platform-client'

let n = 0
export function specTerm(overrides: Partial<SpecTerm> = {}): SpecTerm {
  n++
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    scope: 'project',
    term: 'customer',
    meaning: 'A company that buys from us.',
    allowed: [],
    avoid: ['client'],
    exceptions: ['HTTP client'],
    codeName: null,
    language: 'en',
    state: 'agreed',
    source: 'person',
    ownerUserId: null,
    ownerName: null,
    revision: 1,
    updatedBy: null,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
    ...overrides,
  }
}
