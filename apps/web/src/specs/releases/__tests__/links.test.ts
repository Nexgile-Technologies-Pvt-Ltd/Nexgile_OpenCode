/** SCP-4: a link in a frozen document stays in the release, or says that the release does not hold what it names. */
import { describe, expect, test } from 'bun:test'
import { frozenLink, linkedPath, type FrozenPlace } from '../links'
import { documents, RELEASE_ID, uid } from './fixtures'

const ORIGIN = 'https://app.nexgile.test'
const BASE = `/o/acme/specs/NEX/releases/${RELEASE_ID}`
const place: FrozenPlace = { orgSlug: 'acme', projectKey: 'NEX', releaseId: RELEASE_ID, document: documents[0]!, byPath: new Map(documents.map((d) => [d.path, d])), documents, origin: ORIGIN }
const to = (href: string) => frozenLink(href, place)

describe('documents of the release', () => {
  test('by their file, from the file they are named in', () => {
    expect(to('design.md')).toEqual({ kind: 'held', href: `${BASE}/${uid(11)}` })
    expect(to('./design.md#timeouts')).toEqual({ kind: 'held', href: `${BASE}/${uid(11)}#timeouts` })
    expect(to('../../steering/tech.md')).toEqual({ kind: 'held', href: `${BASE}/${uid(12)}` })
    expect(to('/.nexgile/features/payments.md')).toEqual({ kind: 'held', href: `${BASE}/${uid(14)}` })
    expect(to('#requirement-2')).toEqual({ kind: 'held', href: `${BASE}/${uid(10)}#requirement-2` })
  })

  test('by their address in the app, with or without its origin, also one of another deployment', () => {
    for (const origin of [ORIGIN, '', 'https://app.other.test']) {
      expect(to(`${origin}/o/acme/specs/NEX/s/checkout/design`)).toEqual({ kind: 'held', href: `${BASE}/${uid(11)}` })
      expect(to(`${origin}/o/acme/specs/NEX/features/cards`)).toEqual({ kind: 'held', href: `${BASE}/${uid(15)}` })
    }
    // DSI-1: an API contract by its id, or by its file
    expect(to(`${ORIGIN}/o/acme/specs/NEX/s/checkout/contract/${uid(16)}`)).toEqual({ kind: 'held', href: `${BASE}/${uid(16)}` })
    expect(to('api/orders.yaml')).toEqual({ kind: 'held', href: `${BASE}/${uid(16)}` })
    expect(to(`${ORIGIN}/o/acme/specs/NEX/s/checkout/contract/${uid(17)}`)).toMatchObject({ kind: 'elsewhere' })
    expect(to(`${ORIGIN}/o/acme/specs/NEX/skills/plan`)).toEqual({ kind: 'held', href: `${BASE}/${uid(13)}` })
  })

  test('a work item and a test case lead to the state the release recorded', () => {
    expect(to(`${ORIGIN}/o/acme/specs/NEX/items/NEX-41`)).toEqual({ kind: 'state', href: `${BASE}?view=items&item=NEX-41` })
    expect(to(`${ORIGIN}/o/acme/specs/NEX/tests/cases/3`)).toEqual({ kind: 'state', href: `${BASE}?view=tests&item=TC-3` })
  })
})

describe('what the release does not hold', () => {
  test('a file of the code, a document made later, another project and another page of the app', () => {
    expect(to('../../../src/pay.ts')).toEqual({ kind: 'elsewhere', now: null, path: 'src/pay.ts' })
    expect(to('../../../../../etc/passwd')).toEqual({ kind: 'elsewhere', now: null, path: null })
    expect(to(`${ORIGIN}/o/acme/specs/NEX/s/later/design#x`)).toEqual({ kind: 'elsewhere', now: '/o/acme/specs/NEX/s/later/design#x', path: null })
    expect(to(`${ORIGIN}/o/acme/specs/OTHER/s/checkout/design`)).toEqual({ kind: 'elsewhere', now: '/o/acme/specs/OTHER/s/checkout/design', path: null })
    expect(to(`${ORIGIN}/o/acme/settings`)).toEqual({ kind: 'elsewhere', now: '/o/acme/settings', path: null })
  })

  test('another site opens there', () => {
    expect(to('https://example.com/x')).toEqual({ kind: 'outside', href: 'https://example.com/x' })
    expect(to('mailto:a@acme.test')).toEqual({ kind: 'outside', href: 'mailto:a@acme.test' })
    expect(to('https://app.other.test/o/other/specs/NEX/s/checkout/design')?.kind).toBe('outside')
  })

  test('an address that could run something is no link at all', () => {
    for (const href of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', '']) expect(to(href)).toBeNull()
  })
})

test('the path of a relative link', () => {
  expect(linkedPath('a%20b.md?x#y', 'docs/one.md')).toBe('docs/a b.md')
  expect(linkedPath('../two.md', 'docs/one.md')).toBe('two.md')
  expect(linkedPath('../../two.md', 'docs/one.md')).toBeNull()
  expect(linkedPath('%E0%A4%A', 'one.md')).toBe('%E0%A4%A')
})
