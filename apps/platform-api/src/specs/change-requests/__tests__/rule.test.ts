/** SCP-3: the rule an approval template gives a project's change requests. A pure rule, without a database. */
import { describe, expect, test } from 'bun:test'
import { DEFAULT_APPROVAL_POLICY, type ApprovalPolicy } from '@nexgile/platform-client'
import { basePolicyOf, stepRulesOf } from '../../approval-policy.ts'
import { changeRequestSettingsOf, ruleOfTemplate } from '../store.ts'

const ANA = '01a2b400-0000-7000-8000-00000000000a'
const BEN = '01a2b400-0000-7000-8000-00000000000b'
const step = (id: string, name: string, order: number, ...approvers: string[]) => ({ id, name, order, required: 1, approverRoles: [], approvers })
/** A template as its row keeps it: the policy's own fields in one column, its steps and phases in the other. */
const stored = (policy: ApprovalPolicy) => ({ policy: basePolicyOf(policy), steps: stepRulesOf(policy) })

describe('the rule of a template', () => {
  test('without one, and for a template that says nothing more: one Owner or Admin', () => {
    const standard = [{ id: 'default', name: null, order: 1, approverRoles: ['owner', 'admin'], approvers: [], required: 1 }]
    expect(ruleOfTemplate({ policy: null, steps: null })).toEqual({ steps: standard, allowSamePerson: false })
    expect(ruleOfTemplate(stored({ ...DEFAULT_APPROVAL_POLICY })).steps).toEqual(standard)
  })

  test('steps for every phase hold for requests, in their order', () => {
    const rule = ruleOfTemplate(stored({ ...DEFAULT_APPROVAL_POLICY, steps: [step('money', 'Money', 2, BEN), step('legal', 'Legal', 1, ANA)], allowSamePerson: true }))
    expect(rule.steps.map((s) => [s.id, s.approvers])).toEqual([['legal', [ANA]], ['money', [BEN]]])
    expect(rule.allowSamePerson).toBe(true)
  })

  test('#1118: a rule of its own for the Requirements phase is the one that decides requests', () => {
    const template = { ...DEFAULT_APPROVAL_POLICY, phases: { requirements: { approverRoles: [], approvers: [ANA, BEN], required: 2, steps: [step('product', 'Product', 1, ANA), step('office', 'Office', 2, BEN)] } } }
    expect(ruleOfTemplate(stored(template)).steps.map((s) => [s.id, s.approvers])).toEqual([['product', [ANA]], ['office', [BEN]]])
    // without steps too: two named people, both needed
    const named = { ...DEFAULT_APPROVAL_POLICY, phases: { requirements: { approverRoles: [], approvers: [ANA, BEN], required: 2 } } }
    expect(ruleOfTemplate(stored(named)).steps).toEqual([{ id: 'default', name: null, order: 1, approverRoles: [], approvers: [ANA, BEN], required: 2 }])
    // a rule for another phase says nothing about requests
    const design = { ...DEFAULT_APPROVAL_POLICY, phases: { design: { approverRoles: [], approvers: [ANA], required: 1 } } }
    expect(ruleOfTemplate(stored(design)).steps.map((s) => s.approverRoles)).toEqual([['owner', 'admin']])
  })
})

test('the settings of a project: a field that only a later release knows leaves the rest as it was set', () => {
  const settings = { changeRequests: { required: true, templateId: ANA, remindAfterDays: 3 }, other: 1 }
  expect(changeRequestSettingsOf(settings)).toEqual({ required: true, templateId: ANA })
  for (const nothing of [null, {}, { changeRequests: { required: 'yes' } }]) expect(changeRequestSettingsOf(nothing)).toEqual({ required: false, templateId: null })
})
