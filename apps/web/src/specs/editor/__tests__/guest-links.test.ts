/** SGN-2.2: which links of a document a guest can follow: the rest would answer "nothing is here". */
import { expect, test } from 'bun:test'
import { Mark } from '@tiptap/core'
import { guestMayFollow, linkForGuests } from '../guest-links'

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

test('a link to another document that is shared with them too leads to its page for guests; the document keeps what was written', () => {
  const pathOf = (href: string) => (href === '../payments.md#limits' ? `/shared/acme/${DOC}#limits` : null)
  const drawn = (href: string, guest: Parameters<typeof linkForGuests>[1] = { orgId: ORG, pathOf }) => {
    const mark = Mark.create({ name: 'link', renderHTML: ({ HTMLAttributes }) => ['a', HTMLAttributes, 0] })
    const extension = linkForGuests(mark, guest, ORIGIN)
    return (extension.config as unknown as { renderHTML: (this: object, props: object) => unknown }).renderHTML.call({ parent: mark.config.renderHTML }, { HTMLAttributes: { href } })
  }
  expect(drawn('../payments.md#limits')).toEqual(['a', { href: `/shared/acme/${DOC}#limits`, 'data-guest-own-link': '' }, 0])
  expect(drawn('../secret.md')).toEqual(['span', { 'data-guest-plain-link': '' }, 0])
  expect(drawn('../payments.md#limits', { orgId: ORG })).toEqual(['span', { 'data-guest-plain-link': '' }, 0])
  expect(drawn('https://example.com')).toEqual(['a', { href: 'https://example.com' }, 0])
})
