/** SGN-2.2: which links of a document a guest can follow: the rest would answer "nothing is here". */
import { expect, test } from 'bun:test'
import { guestMayFollow } from '../guest-links'

const ORG = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b2'
const DOC = '01a2273d-97a2-7000-9e62-000000000003'
const ORIGIN = 'https://app.nexgile.test'
const follow = (href: string) => guestMayFollow(href, ORG, ORIGIN)

test('a place in the document, an attachment of the organisation, a guest page and another site stay links', () => {
  for (const href of ['#requirement-3', `/api/v1/orgs/${ORG}/attachments/${DOC}`, `${ORIGIN}/api/v1/orgs/${ORG}/attachments/${DOC}`, `/shared/acme/${DOC}`, '/shared/acme', 'https://example.com/o/acme/specs', 'mailto:lena@client.test'])
    expect({ href, follow: follow(href) }).toEqual({ href, follow: true })
})

test("the organisation's pages, another file of the spec, another organisation's files, the API and unsafe links are text", () => {
  for (const href of [
    '/o/acme/specs/NEX/s/billing/design',
    `${ORIGIN}/o/acme/specs`,
    '//app.nexgile.test/o/acme/specs',
    'design.md',
    './design.md#auth',
    '../other/requirements.md',
    `/api/v1/orgs/${OTHER}/attachments/${DOC}`,
    `/api/v1/orgs/${ORG}/attachments/../members`,
    `/api/v1/orgs/${ORG}/spec-projects`,
    '/',
    '',
    '  ',
    'javascript:alert(1)',
    'https://',
  ])
    expect({ href, follow: follow(href) }).toEqual({ href, follow: false })
})
