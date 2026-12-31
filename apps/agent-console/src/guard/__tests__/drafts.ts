import { QUESTIONS_OF_SET } from '../../rules/sets.ts'
import { FIRST_DRAFT, type PolicyDraft } from '../form.ts'

/** A policy with something in every field of the form. */
export const FULL: PolicyDraft = {
  ...FIRST_DRAFT, data: { ...FIRST_DRAFT.data, date: 'hide', link: 'refuse' }, as: { date: 'moved', link: 'person' }, title: ' Shop chat ', sense: true, harm: { ...FIRST_DRAFT.harm, threats: { then: 'ask', level: 'medium' } }, own: [{ name: 'Price list', words: 'secret price, rebate 40\nlist B', pattern: 'P-[0-9]{4}', then: 'refuse' }],
  topics: [{ name: 'Legal advice', about: 'Whether somebody can go to court', then: 'approval' }], only: [{ name: 'Furniture', about: 'Chairs and tables' }],
  sets: { finance: QUESTIONS_OF_SET.finance, 'pci-dss': ['keeps-card-code'] },
  worded: [{ name: ' Discounts, large ones ', rule: 'Nobody names a discount of more than 20 percent.', severity: 'critical', against: 'You get 40 percent, today only.\n\nHalf price for you.', fine: 'You get 5 percent.' }],
  tools: [
    { tool: 'pay', value: 'amount', when: 'moreThan', than: '1000', then: 'ask', reason: 'More than 1,000 EUR.' },
    { tool: 'send-*', value: '', when: 'notTo', than: 'acme.example\n*.acme.example', then: 'refuse', reason: '' },
    { tool: 'delete', value: 'not used', when: 'always', than: 'nor this', then: 'refuse', reason: '' },
  ],
  kept: 'program', time: '3', unit: 'hours', says: 'I may not say anything about that.', perMinute: '600', usdPerDay: '2,50',
}
