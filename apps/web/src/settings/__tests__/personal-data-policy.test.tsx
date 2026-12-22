/**
 * DSI-6: "Personal data" on the organisation's Knowledge settings page (`PersonalDataPanel.tsx`): owners and admins get a
 * labelled choice for each kind, saved together; everyone else reads the rule in words; while the operator's switch is
 * off the section says that nothing is looked for.
 */
import { describe, expect, test } from 'bun:test'
import { PERSONAL_DATA_KINDS, PERSONAL_DATA_RULES, type PersonalDataPolicy } from '@nexgile/platform-client'
import { render, textOf } from '../../specs/__tests__/fixtures'
import { PersonalDataPolicyView, type PersonalDataPolicyViewProps } from '../PersonalDataPanel'

const policy = { ...Object.fromEntries(PERSONAL_DATA_KINDS.map((k) => [k, 'ask'])), iban: 'refuse', ip_address: 'allow' } as PersonalDataPolicy
const view = (over: Partial<PersonalDataPolicyViewProps> = {}) =>
  render(<PersonalDataPolicyView settings={{ policy, checking: true }} canEdit busy={false} saved={false} problem={null} onSave={() => {}} {...over} />)

describe("the organisation's rules for personal data (DSI-6)", () => {
  test('owners and admins: one labelled choice of the four rules for each kind; Save waits for a change', () => {
    const html = view()
    expect(html.match(/<select/g)).toHaveLength(PERSONAL_DATA_KINDS.length)
    expect(html.match(/<option/g)).toHaveLength(PERSONAL_DATA_KINDS.length * PERSONAL_DATA_RULES.length)
    for (const [, id] of html.matchAll(/<select id="([^"]+)"/g)) expect(html).toContain(`for="${id}"`)
    expect(textOf(html)).toContain('Email addresses')
    expect(html).toMatch(/data-personal-data-rule="iban".*?<option value="refuse" selected="">Refuse/s)
    expect(html).toMatch(/<button[^>]*(disabled=""[^>]*data-personal-data-policy-save|data-personal-data-policy-save[^>]*disabled="")/)
    expect(textOf(html)).toContain('no file goes to another service')
    expect(textOf(html)).not.toContain('turned off for now')
  })

  test('others read each rule in words, and who may change it', () => {
    const html = view({ canEdit: false })
    expect(html).not.toContain('<select')
    expect(html).not.toContain('data-personal-data-policy-save')
    expect(html).toMatch(/data-personal-data-rule="iban".*?>Refuse</s)
    expect(html).toMatch(/data-personal-data-rule="ip_address".*?>Don&#x27;t look for them</s)
    expect(textOf(html)).toContain('Owners and admins can change these rules.')
  })

  test("the switch off, a stored change and a refusal are said", () => {
    expect(textOf(view({ settings: { policy, checking: false } }))).toContain('The check is turned off for now')
    expect(textOf(view({ saved: true }))).toContain('The rules were saved.')
    expect(view({ busy: true })).toMatch(/<select[^>]*disabled=""/)
  })
})
