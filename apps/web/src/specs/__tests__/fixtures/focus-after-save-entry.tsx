/**
 * Browser fixture of ../focus-after-save.browser.test.ts: the rule changes of a spec and the test accounts of a project,
 * each with a client that answers from here.
 */
import { createRoot } from 'react-dom/client'
import { initReactI18next } from 'react-i18next'
import { setupI18n } from '@nexgile/shared/i18n'
import type { SpecProjectDetail, SpecRuleChange } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import type { SpecDocumentContext } from '../../editor/registries'
import { RuleChangesPanel } from '../../feature-rules/RuleChangesPanel'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { TestAccountsSettings } from '../../tests/TestAccountsSettings'

setupI18n([initReactI18next])

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const AT = '2026-12-25T10:00:00.000Z'
const RULE = { id: id(1), ref: 'REQ-PAY-001', text: 'The system shall take cards.' }
const FEATURE = { id: id(2), name: 'checkout', title: 'Checkout' }

const links: SpecRuleChange[] = []
const accounts = { approval: null, secrets: [{ key: 'buyer.password', updatedBy: null, updatedAt: AT }], mayManage: true }
const answers: Record<string, (input: { body?: Record<string, unknown> }) => unknown> = {
  'specs.ruleChanges.list': () => ({ specId: id(3), state: 'planned', finishedAt: null, criteria: [{ id: '1.1', text: 'The system SHALL take cards.' }], items: [...links] }),
  'specs.ruleChanges.create': ({ body }) => {
    links.push({ id: id(10 + links.length), criterionId: '1.1', wording: 'The system SHALL take cards.', action: 'change', reason: null, status: 'active', rule: { ...RULE, section: 'requirements', inText: true }, feature: FEATURE, landedAt: null, source: 'person', createdBy: null, createdAt: AT, ...body } as SpecRuleChange)
    return links.at(-1)
  },
  'specs.features.ofSpec': () => ({ items: [FEATURE] }),
  'specs.featureRules.list': () => ({ items: [{ ...RULE, inText: true }] }),
  'specs.testAccounts.get': () => accounts,
  'specs.testAccounts.setSecret': () => accounts,
}
const client = {
  call: async (name: string, input: { body?: Record<string, unknown> }) => {
    await new Promise((resolve) => setTimeout(resolve, 20))
    const answer = answers[name]
    if (!answer) throw new Error(`no answer for ${name}`)
    return answer(input)
  },
} as unknown as SpecsClient

const ctx: SpecDocumentContext = { orgId: id(4), projectId: id(5), specId: id(3), documentId: id(6), kind: 'requirements', editor: null, selection: null, allowed: ['document.edit'], mode: 'editing', shared: true }

createRoot(document.getElementById('root')!).render(
  <>
    <RuleChangesPanel ctx={ctx} client={client} />
    <TestAccountsSettings org={{ orgId: id(4) } as CurrentOrg} project={{ id: id(5) } as SpecProjectDetail} client={client} onNotAllowed={() => {}} />
  </>,
)
