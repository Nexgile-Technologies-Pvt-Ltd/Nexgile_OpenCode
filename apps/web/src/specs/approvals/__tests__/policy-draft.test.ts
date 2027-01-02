/**
 * SGN-1 on the web as data: a policy while it is edited (steps with their turns, side by side, moved and removed), what
 * is sent of a change, what a step still misses, and the steps nobody could complete, said before the policy is saved.
 */
import { describe, expect, test } from 'bun:test'
import { ApprovalPolicy, DEFAULT_APPROVAL_POLICY, UpdateApprovalPolicyBody, type ApprovalStep } from '@nexgile/platform-client'
import { broughtBack, draftComplete, draftOf, freshStepId, listOfSteps, moveStep, policyChanges, policyOfBoth, policyOfDraft, removeStep, shortOf, stepFaults, stepIdsOf, turnsOf, unfinishedScopes, type PolicyCandidate, type PolicyDraft, type StepDraft } from '../policy-draft'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const [ANN, BEN, CAT] = [id(1), id(2), id(3)]
const step = (name: string, order: number, extra: Partial<ApprovalStep> = {}): ApprovalStep => ({ id: name.toLowerCase(), name, order, approverRoles: ['editor'], approvers: [], required: 1, ...extra })
const policy = (steps: ApprovalStep[], extra: Partial<ApprovalPolicy> = {}): ApprovalPolicy =>
  ApprovalPolicy.parse({ ...DEFAULT_APPROVAL_POLICY, approverRoles: ['editor'], required: Math.min(5, steps.reduce((n, s) => n + s.required, 0)), steps, ...extra })
const three = () => policy([step('Legal', 1), step('Security', 2, { required: 2 }), step('Business', 3)])
const names = (steps: readonly StepDraft[]) => steps.map((s, i) => `${turnsOf(steps)[i]} ${s.name}`)
const edited = (from: ApprovalPolicy, change: (steps: StepDraft[]) => StepDraft[] | null): PolicyDraft => {
  const draft = draftOf(from)
  return { ...draft, rule: { ...draft.rule, steps: change(draft.rule.steps!) } }
}

describe('a policy as a draft and back', () => {
  test('without steps, with steps in any order, with rules by phase and every setting: nothing is lost', () => {
    const all = policy([step('Legal', 1), step('Security', 2), step('Privacy', 2)], {
      phases: { design: { approverRoles: ['owner'], approvers: [ANN], required: 1 }, tasks: { approverRoles: ['editor'], approvers: [], required: 1, steps: [step('Leads', 1)] } },
      allowSamePerson: true,
      earlierApprovals: 'keep',
      remindAfterDays: 5,
    })
    for (const p of [DEFAULT_APPROVAL_POLICY, three(), all]) {
      expect(policyOfDraft(draftOf(p))).toEqual(p)
      expect(policyChanges(p, policyOfDraft(draftOf(p)))).toEqual({})
    }
    // stored out of order, and with gaps between the numbers: listed by turn, saved as 1, 2, 3
    const gaps = policy([step('Business', 9), step('Legal', 2), step('Security', 5), step('Privacy', 5)])
    expect(names(draftOf(gaps).rule.steps!)).toEqual(['1 Legal', '2 Security', '2 Privacy', '3 Business'])
  })

  test('one list instead of steps names the people whom the steps name now, not those of the policy as it was saved', () => {
    const saved = draftOf(policy([step('Legal', 1, { approverRoles: [], approvers: [ANN] }), step('Business', 2, { approverRoles: ['owner'], approvers: [], required: 2 })])).rule
    const changed = { ...saved, steps: saved.steps!.map((s) => (s.name === 'Legal' ? { ...s, approvers: [BEN] } : s)) }
    expect(listOfSteps(changed)).toEqual({ approverRoles: ['owner'], approvers: [BEN], required: 3, steps: null })
    // steps that name nobody yet leave the list as it was, and five approvals are the most
    expect(listOfSteps({ ...changed, steps: [{ ...changed.steps[0]!, approvers: [] }] })).toEqual({ ...saved, steps: null })
    expect(listOfSteps({ ...changed, steps: changed.steps.map((s) => ({ ...s, required: 4 })) }).required).toBe(5)
  })

  test('the steps come back with their names when nothing was changed in the list that they became', () => {
    const was = draftOf(three()).rule
    const became = listOfSteps(was)
    expect(broughtBack({ was, became }, { ...became })).toBe(was)
    expect(broughtBack({ was, became }, { ...became, required: 1 })).toBeNull()
    expect(broughtBack({ was, became }, { ...became, approvers: [ANN] })).toBeNull()
    expect(broughtBack(undefined, became)).toBeNull()
  })

  test('a change of the steps sends the steps, and never the list and number that follow from them', () => {
    const before = three()
    const after = policyOfDraft(edited(before, (s) => moveStep(s, 2, -1)))
    expect(Object.keys(policyChanges(before, after))).toEqual(['steps'])
    expect(after.steps!.map((s) => `${s.order} ${s.name} ${s.id}`)).toEqual(['1 Legal legal', '2 Business business', '3 Security security'])
    // steps set up on a policy of one list
    const first = policyChanges(DEFAULT_APPROVAL_POLICY, before)
    expect(Object.keys(first)).toEqual(['steps'])
    // and taken away again: `null`, with the list that applies now
    const back = policyChanges(before, { ...DEFAULT_APPROVAL_POLICY })
    expect(back).toEqual({ approverRoles: ['owner', 'admin'], required: 1, steps: null })
    for (const body of [first, back, policyChanges(before, after)]) expect(UpdateApprovalPolicyBody.safeParse(body).success).toBe(true)
  })

  test('RPL-2’s rehearsal is sent when it changes, and kept beside steps', () => {
    const on: ApprovalPolicy = { ...three(), requireRehearsal: true }
    expect(policyChanges(three(), on)).toEqual({ requireRehearsal: true })
    expect(policyChanges(on, three())).toEqual({ requireRehearsal: false })
    expect(policyOfDraft(draftOf(on)).requireRehearsal).toBe(true)
  })

  test('IMP-1’s look at the impact is sent when it changes, and kept beside steps', () => {
    const on: ApprovalPolicy = { ...three(), requireImpactLookedAt: true }
    expect(policyChanges(three(), on)).toEqual({ requireImpactLookedAt: true })
    expect(policyChanges(on, three())).toEqual({ requireImpactLookedAt: false })
    expect(policyOfDraft(draftOf(on)).requireImpactLookedAt).toBe(true)
  })

  test('IMP-4’s plan for breaking changes is sent when it changes, and kept beside steps', () => {
    const on: ApprovalPolicy = { ...three(), requireBreakingChangePlans: true }
    expect(policyChanges(three(), on)).toEqual({ requireBreakingChangePlans: true })
    expect(policyChanges(on, three())).toEqual({ requireBreakingChangePlans: false })
    expect(policyOfDraft(draftOf(on)).requireBreakingChangePlans).toBe(true)
    // a policy of before IMP-4 does not have it, and is not changed by looking at it
    expect(policyChanges(three(), policyOfDraft(draftOf(three())))).toEqual({})
  })

  test('a rule of one phase, one person in several steps, earlier approvals and reminders: sent when they change, `null` to take them away', () => {
    const own = { ...three(), phases: { design: { approverRoles: ['owner' as const], approvers: [], required: 1 } }, remindAfterDays: 3, allowSamePerson: true, earlierApprovals: 'withdraw' as const }
    expect(policyChanges(three(), own)).toEqual({ phases: own.phases, remindAfterDays: 3, allowSamePerson: true, earlierApprovals: 'withdraw' })
    expect(policyChanges(own, three())).toEqual({ phases: null, remindAfterDays: null, allowSamePerson: false, earlierApprovals: 'again_if_changed' })
    const other = { ...own, phases: { design: { ...own.phases.design, required: 2 } } }
    expect(policyChanges(own, other)).toEqual({ phases: other.phases })
  })
})

describe('the order of the steps', () => {
  test('a step trades places with its neighbour, to both ends and no further', () => {
    const steps = draftOf(three()).rule.steps!
    expect(names(moveStep(steps, 2, -1))).toEqual(['1 Legal', '2 Business', '3 Security'])
    expect(names(moveStep(moveStep(steps, 2, -1), 1, -1))).toEqual(['1 Business', '2 Legal', '3 Security'])
    expect(names(moveStep(steps, 0, -1))).toEqual(names(steps))
    expect(names(moveStep(steps, 2, 1))).toEqual(names(steps))
  })

  test('what runs at the same time belongs to the places, and the first step never joins one', () => {
    const steps = draftOf(policy([step('Legal', 1), step('Security', 2), step('Privacy', 2), step('Business', 3)])).rule.steps!
    expect(names(steps)).toEqual(['1 Legal', '2 Security', '2 Privacy', '3 Business'])
    expect(names(moveStep(steps, 3, -1))).toEqual(['1 Legal', '2 Security', '2 Business', '3 Privacy'])
    expect(names(removeStep(steps, 1))).toEqual(['1 Legal', '2 Privacy', '3 Business'])
    expect(names(removeStep(steps, 2))).toEqual(['1 Legal', '2 Security', '3 Business'])
    const pair = draftOf(policy([step('Legal', 1), step('Security', 1)])).rule.steps!
    expect(names(pair)).toEqual(['1 Legal', '1 Security'])
    expect(removeStep(pair, 0).map((s) => s.together)).toEqual([false])
    expect(moveStep(pair, 1, -1).map((s) => s.together)).toEqual([false, true])
  })

  test('a new step gets an id that no step has or had: an approval names the step it was given in', () => {
    const saved = policy([{ ...step('Legal', 1), id: 'step-1' }, { ...step('Security', 2), id: 'step-2' }])
    const draft = edited(saved, (s) => removeStep(s, 1))
    expect(freshStepId(draft)).toBe('step-2')
    expect(freshStepId(draft, stepIdsOf(saved))).toBe('step-3')
  })
})

describe('what is said before a policy is saved', () => {
  const people: PolicyCandidate[] = [
    { userId: ANN, displayName: 'Ann', role: 'owner' },
    { userId: BEN, displayName: 'Ben', role: 'editor' },
    { userId: CAT, displayName: 'Cat', role: 'editor' },
  ]
  test('a name that is missing, twice or too long, nobody chosen, and a number out of range', () => {
    const steps = draftOf(three()).rule.steps!
    expect(stepFaults([{ ...steps[0]!, name: '  ' }, { ...steps[1]!, name: 'x'.repeat(61) }, { ...steps[2]!, approverRoles: [], required: Number.NaN }])).toEqual([['nameEmpty'], ['nameTooLong'], ['nobody', 'required']])
    expect(stepFaults([steps[0]!, { ...steps[1]!, name: ' LEGAL ' }])).toEqual([[], ['nameTwice']])
    expect(stepFaults([steps[0]!, { ...steps[1]!, name: 'Board \u202Eton' }])).toEqual([[], ['nameTurned']])
    expect(draftComplete(draftOf(three()))).toBe(true)
    expect(draftComplete(edited(three(), (s) => [{ ...s[0]!, name: '' }]))).toBe(false)
    expect(draftComplete({ ...draftOf(three()), remindAfterDays: 31 })).toBe(false)
    expect(draftComplete({ ...draftOf(three()), remindAfterDays: Number.NaN })).toBe(false)
    // the page shows the rule of one phase or of all: it says which other rule keeps Save off
    const whole = draftOf(three())
    const nameless = { ...whole.rule, steps: [{ ...whole.rule.steps![0]!, name: '' }] }
    expect(unfinishedScopes(whole)).toEqual([])
    expect(unfinishedScopes({ ...whole, rule: nameless, phases: { design: whole.rule } })).toEqual([null])
    expect(unfinishedScopes({ ...whole, phases: { design: nameless, tasks: whole.rule } })).toEqual(['design'])
  })

  test('a step with fewer people than approvals, people that two steps need, and none of it when one person may count twice', () => {
    expect(shortOf(draftOf(policy([step('Legal', 1, { approverRoles: ['owner'], required: 2 }), step('Security', 2)])), people)).toEqual([{ scope: null, step: 'Legal', people: 1, required: 2, shared: false }])
    // Legal and Security both need Ben and Cat, and Business one of them
    const tight = policy([step('Legal', 1), step('Security', 2), step('Business', 3)])
    expect(shortOf(draftOf(tight), people)).toEqual([{ scope: null, step: 'Business', people: 2, required: 1, shared: true }])
    expect(shortOf({ ...draftOf(tight), allowSamePerson: true }, people)).toEqual([])
    // the same sentence for one list, and for the rule of one phase
    expect(shortOf(draftOf({ ...DEFAULT_APPROVAL_POLICY, required: 2 }), people)).toEqual([{ scope: null, step: null, people: 1, required: 2, shared: false }])
    const own = policy([step('Legal', 1)], { phases: { design: { approverRoles: ['admin'], approvers: [], required: 1 } } })
    expect(shortOf(draftOf(own), people)).toEqual([{ scope: 'design', step: null, people: 0, required: 1, shared: false }])
  })

  test('a person named who is no longer an Editor does not count; a named one with a role that counts is one person', () => {
    const named = policy([step('Legal', 1, { approverRoles: [], approvers: [ANN, id(99)], required: 2 })])
    expect(shortOf(draftOf(named), people)).toEqual([{ scope: null, step: 'Legal', people: 1, required: 2, shared: false }])
    expect(shortOf(draftOf(policy([step('Legal', 1, { approvers: [BEN], required: 2 })])), people)).toEqual([])
  })

  test('a guest who may approve counts for the phases they were invited for: in a list as anyone, in a step when named', () => {
    const GUS = id(41)
    const phases = ['requirements', 'design', 'tasks'] as const
    const withGuest: PolicyCandidate[] = [...people, { userId: GUS, displayName: 'Gus', role: 'guest', guest: { domain: 'client.test', phases: ['requirements'] } }]
    const all: PolicyCandidate[] = [...people, { userId: GUS, displayName: 'Gus', role: 'guest', guest: { domain: 'client.test', phases: [...phases] } }]
    const list = draftOf({ ...DEFAULT_APPROVAL_POLICY, approverRoles: ['owner'], required: 2 })
    expect(shortOf(list, all, phases)).toEqual([])
    expect(shortOf(list, withGuest, phases)).toEqual([{ scope: null, step: null, people: 1, required: 2, shared: false }])
    const client = (approvers: string[]) => policy([step('Client', 1, { approverRoles: [], approvers })])
    expect(shortOf(draftOf(client([GUS])), all, phases)).toEqual([])
    // no role of a step takes a guest in
    expect(shortOf(draftOf(policy([step('Client', 1, { approverRoles: ['admin'], approvers: [] })])), all, phases)).toEqual([{ scope: null, step: 'Client', people: 0, required: 1, shared: false }])
    // named for every phase, and invited for one: the others could not be approved
    expect(shortOf(draftOf(client([GUS])), withGuest, phases)).toEqual([{ scope: null, step: 'Client', people: 0, required: 1, shared: false, guests: [{ name: 'Gus', phases: ['design', 'tasks'] }] }])
    const onlyThere = { ...policy([step('Legal', 1)]), phases: { requirements: { approverRoles: [], approvers: [], required: 1, steps: [step('Client', 1, { approverRoles: [], approvers: [GUS] })] } } }
    expect(shortOf(draftOf(onlyThere), withGuest, phases)).toEqual([])
  })

  test('an organisation’s template: a role stands for anyone who gets it, a list of names for itself', () => {
    const members = people.map(({ userId, displayName }) => ({ userId, displayName }))
    expect(shortOf(draftOf(policy([step('Legal', 1, { required: 5 }), step('Security', 2, { required: 5 })])), members)).toEqual([])
    expect(shortOf(draftOf(policy([step('Legal', 1, { approverRoles: [], approvers: [ANN], required: 2 })])), members)).toEqual([{ scope: null, step: 'Legal', people: 1, required: 2, shared: false }])
  })
})

describe('a policy that somebody else saved meanwhile (#1148)', () => {
  test('theirs, with what this person changed: people one by one, any other rule as a whole', () => {
    const before = policy([], { steps: undefined, approverRoles: ['owner'], approvers: [ANN], required: 1 })
    const mine = { ...draftOf(before), blockOnAssumptions: true }
    mine.rule = { ...mine.rule, approvers: [ANN, BEN] }
    const now: ApprovalPolicy = { ...before, approvers: [ANN, CAT], required: 2, blockOnOpenComments: true, allowSamePerson: true }
    expect(policyOfDraft(policyOfBoth(mine, before, now))).toEqual({ ...now, approvers: [ANN, CAT, BEN], blockOnAssumptions: true })
    // nothing of one's own: theirs as it is, also where a rule that is off is not named
    expect(policyOfBoth(draftOf(before), before, now)).toEqual(draftOf(now))
    expect(policyChanges(now, policyOfDraft(policyOfBoth(mine, before, now)))).toEqual({ approvers: [ANN, CAT, BEN], blockOnAssumptions: true })
  })

  test('steps that both changed: what this person sees stands, and is saved only once they pressed Save again', () => {
    const before = three()
    const mine = edited(before, (steps) => removeStep(steps, 0))
    const now = policy([step('Legal', 1), step('Security', 2, { required: 1 }), step('Business', 3)], { remindAfterDays: 3 })
    const both = policyOfBoth(mine, before, now)
    expect(names(both.rule.steps!)).toEqual(names(mine.rule.steps!))
    expect(both.remindAfterDays).toBe(3)
    // steps that only the other one changed are theirs
    expect(policyOfBoth({ ...draftOf(before), blockOnOpenComments: true }, before, now).rule.steps!.map((s) => s.required)).toEqual([1, 1, 1])
  })
})
