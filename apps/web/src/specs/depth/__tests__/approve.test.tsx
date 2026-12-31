/** DPH-6: what the Approve dialog says of the cases of a page that have no answer. */
import { describe, expect, test } from 'bun:test'
import type { DocumentCaseStates, RequirementCaseState } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { CasesApproveView, openCasesOf } from '../CasesApproveNotice'

const NAMES = { normal: 'Normal way', limits: 'Just below and above a limit', undo: 'Taken back' }
type Said = Partial<Record<keyof typeof NAMES, RequirementCaseState['state']>>
/** A page whose requirements say this of the cases; what is left out nobody looked at. */
const page = (...requirements: Array<[anchor: string, said: Said]>) =>
  ({
    enabled: true,
    revision: 1,
    cases: Object.entries(NAMES).map(([id, name]) => ({ id, isOwn: false, name, question: '?' })),
    requirements: requirements.map(([anchor, said]) => ({ anchor, title: `Title of ${anchor}`, criteria: 2, cases: Object.entries(said).map(([caseId, state]) => ({ caseId, state, criteria: state === 'answered' ? ['1.1'] : [], reason: null, source: 'agent', byName: null, at: null, threadId: null, isOutdated: false, applies: true })) })),
  }) as unknown as DocumentCaseStates

const HREF = '/o/acme/specs/SHOP/s/pay/requirements?depth=open'
const view = (said: DocumentCaseStates) => {
  const value = openCasesOf(said)
  return value && render(<CasesApproveView value={value} href={HREF} />)
}

describe('cases without an answer in the Approve dialog', () => {
  test('names each of them at its requirement, a question too, and leads to them', () => {
    const html = view(page(['REQ-PAY-003', { normal: 'answered', limits: 'missing', undo: 'question' }], ['REQ-PAY-004', { normal: 'answered', limits: 'not_needed', undo: 'answered' }], ['3', { normal: 'missing' }]))!
    expect(textOf(html)).toContain('3 cases have no answer yet. You can approve anyway.')
    expect(textOf(html)).toMatch(/PAY-003\s*: Just below and above a limit, Taken back/)
    expect(textOf(html)).toMatch(/Requirement 3\s*: Normal way/)
    expect(textOf(html)).not.toContain('PAY-004')
    expect(html).toContain(`href="${HREF}"`)
    expect(html).toContain('data-approve-open-cases="3"')
    expect(textOf(view(page(['REQ-PAY-003', { undo: 'missing' }]))!)).toContain('1 case has no answer yet. You can approve anyway.')
  })
  test('five requirements by name, the cases of the rest as a number', () => {
    const html = view(page(...Array.from({ length: 8 }, (_, i): [string, Said] => [`REQ-PAY-00${i + 1}`, { limits: 'missing', undo: 'missing' }])))!
    expect(textOf(html)).toContain('16 cases have no answer yet.')
    expect(textOf(html)).toContain('and 6 more')
    expect(textOf(html)).toContain('PAY-005')
    expect(textOf(html)).not.toContain('PAY-006')
  })
  test('nothing for a page without open cases, without requirements, or that nobody looked at', () => {
    expect([view(page(['1', { normal: 'answered', limits: 'not_needed', undo: 'answered' }])), view(page()), view(page(['1', {}]))]).toEqual([null, null, null])
  })
})
