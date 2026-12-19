import { describe, expect, it } from 'bun:test'
import { roundTrip } from '../codec.ts'
import { headingOfHref, itemMentionHref, mentionLinkText, parseItemMention, type ItemMention } from '../mentions.ts'

const ORIGIN = 'https://app.example.com'
const FILE = '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b'

describe('parseItemMention (DOC-4)', () => {
  const cases: [string, ItemMention][] = [
    [`${ORIGIN}/o/acme/specs/NEX/items/NEX-41`, { kind: 'work_item', orgSlug: 'acme', projectKey: 'NEX', ref: 'NEX-41' }],
    [`${ORIGIN}/o/acme-dev/specs/NEX/feedback/FB-7`, { kind: 'feedback', orgSlug: 'acme-dev', projectKey: 'NEX', ref: 'FB-7' }],
    [`${ORIGIN}/o/acme/specs/NEX/feedback/themes/THM-2`, { kind: 'theme', orgSlug: 'acme', projectKey: 'NEX', ref: 'THM-2' }],
    [`${ORIGIN}/o/acme/specs/NEX/knowledge?file=${FILE}`, { kind: 'knowledge', orgSlug: 'acme', projectKey: 'NEX', ref: FILE }],
    // another host, a trailing slash, a hash and http: still the item
    [`http://localhost:5180/o/acme/specs/NEX/items/NEX-41/#x`, { kind: 'work_item', orgSlug: 'acme', projectKey: 'NEX', ref: 'NEX-41' }],
    [`${ORIGIN}/o/acme/specs/NEX/knowledge?file=${FILE.toUpperCase()}`, { kind: 'knowledge', orgSlug: 'acme', projectKey: 'NEX', ref: FILE }],
    // leading zeros name the same item
    [`${ORIGIN}/o/acme/specs/NEX/items/NEX-041`, { kind: 'work_item', orgSlug: 'acme', projectKey: 'NEX', ref: 'NEX-41' }],
    [`${ORIGIN}/o/acme/specs/N2/items/N2-7`, { kind: 'work_item', orgSlug: 'acme', projectKey: 'N2', ref: 'N2-7' }],
    // a component or model of the registry (DOC-3), in any script; NFD reads as NFC
    [`${ORIGIN}/o/acme/specs/NEX/design/components/BillingService`, { kind: 'component', orgSlug: 'acme', projectKey: 'NEX', ref: 'BillingService' }],
    [`${ORIGIN}/o/acme/specs/NEX/design/components/${encodeURIComponent('Größe_2.v1')}`, { kind: 'component', orgSlug: 'acme', projectKey: 'NEX', ref: 'Größe_2.v1' }],
    [`${ORIGIN}/o/acme/specs/NEX/design/components/${encodeURIComponent('Cafe\u0301')}`, { kind: 'component', orgSlug: 'acme', projectKey: 'NEX', ref: 'Café' }],
  ]
  for (const [href, want] of cases) it(`reads ${href}`, () => expect(parseItemMention(href)).toEqual(want))

  const not = [
    '../checkout/requirements.md',
    '#heading',
    'mailto:someone@example.com',
    `${ORIGIN}/o/acme/specs/NEX/items`,
    `${ORIGIN}/o/acme/specs/NEX/items/NEX-0`,
    `${ORIGIN}/o/acme/specs/NEX/items/NEX-000`,
    `${ORIGIN}/o/acme/specs/NE/items/NEX-4`,
    `${ORIGIN}/o/acme/specs/NEX/items/OTHER-41`,
    `${ORIGIN}/o/acme/specs/NEX/items/NEX-41/extra`,
    `${ORIGIN}/o/acme/specs/nex/items/NEX-41`,
    `${ORIGIN}/o/ACME/specs/NEX/items/NEX-41`,
    `${ORIGIN}/o/acme/specs/NEX/feedback/FB-0`,
    `${ORIGIN}/o/acme/specs/NEX/feedback/themes/FB-2`,
    `${ORIGIN}/o/acme/specs/NEX/knowledge`,
    `${ORIGIN}/o/acme/specs/NEX/knowledge?file=not-a-uuid`,
    `${ORIGIN}/x/acme/specs/NEX/items/NEX-41`,
    `${ORIGIN}/o/acme/agents/NEX/items/NEX-41`,
    `javascript:alert(1)//o/acme/specs/NEX/items/NEX-41`,
    `${ORIGIN}/o/acme/specs/NEX/items/%E0%A4%A`,
    `${ORIGIN}/o/acme/specs/NEX/items/NEX-41?${'x'.repeat(2048)}`,
    `${ORIGIN}/o/acme/specs/NEX/design/components`,
    `${ORIGIN}/o/acme/specs/NEX/design/components/2fa`,
    `${ORIGIN}/o/acme/specs/NEX/design/components/Billing%20Service`,
    `${ORIGIN}/o/acme/specs/NEX/design/components/${'A'.repeat(65)}`,
    `${ORIGIN}/o/acme/specs/NEX/design/components/A/B`,
    `${ORIGIN}/o/acme/specs/NEX/design/BillingService`,
  ]
  for (const href of not) it(`leaves ${JSON.stringify(href.slice(0, 80))} alone`, () => expect(parseItemMention(href)).toBeNull())

  it('writes the address it reads back, for every kind', () => {
    for (const [, mention] of [...cases.slice(0, 4), ...cases.slice(-3)]) expect(parseItemMention(itemMentionHref(`${ORIGIN}/`, mention))).toEqual(mention)
    expect(itemMentionHref(ORIGIN, cases.at(-3)![1])).toBe(`${ORIGIN}/o/acme/specs/NEX/design/components/BillingService`)
    expect(itemMentionHref(ORIGIN, cases[0]![1])).toBe(`${ORIGIN}/o/acme/specs/NEX/items/NEX-41`)
    expect(itemMentionHref(ORIGIN, cases[3]![1])).toBe(`${ORIGIN}/o/acme/specs/NEX/knowledge?file=${FILE}`)
  })
})

describe('headingOfHref and mentionLinkText', () => {
  it('reads a heading, never a line anchor', () => {
    expect(headingOfHref('../checkout/requirements.md#session-timeout')).toBe('session-timeout')
    expect(headingOfHref('design.md#s%C3%A9curit%C3%A9')).toBe('sécurité')
    expect(headingOfHref('design.md')).toBeNull()
    expect(headingOfHref('design.md#')).toBeNull()
    expect(headingOfHref('src/a.ts#L10')).toBeNull()
    expect(headingOfHref('src/a.ts#L10-L20')).toBeNull()
    expect(headingOfHref('a.md#%E0%A4%A')).toBeNull()
  })

  it('makes one line of at most 200 characters', () => {
    expect(mentionLinkText('  Session\n timeout ')).toBe('Session timeout')
    expect([...mentionLinkText('é'.repeat(300))].length).toBe(200)
  })
})

describe('mentions keep their Markdown byte for byte (SPC-15 round trip)', () => {
  const docs = [
    `# Checkout\n\nBlocked by [NEX-41](${ORIGIN}/o/acme/specs/NEX/items/NEX-41) and [THM-2](${ORIGIN}/o/acme/specs/NEX/feedback/themes/THM-2).\n`,
    `See [Checkout › Session timeout](../checkout/requirements.md#session-timeout), [FB-7](${ORIGIN}/o/acme/specs/NEX/feedback/FB-7).\n`,
    `- [ ] Read [interviews.pdf](${ORIGIN}/o/acme/specs/NEX/knowledge?file=${FILE})\n- [NEX-1](${ORIGIN}/o/acme/specs/NEX/items/NEX-1)\n`,
    `| Item | Why |\n| --- | --- |\n| [NEX-41](${ORIGIN}/o/acme/specs/NEX/items/NEX-41) | [Design](design.md#data-model) |\n`,
    `**[NEX-41](${ORIGIN}/o/acme/specs/NEX/items/NEX-41)** and _[Overview](../../steering/product.md)_\n`,
  ]
  for (const kind of ['requirements', 'design', 'product', 'system_design'] as const) {
    for (const [i, md] of docs.entries()) it(`${kind} ${i + 1}`, () => expect(roundTrip(md, kind)).toBe(md))
  }
})
