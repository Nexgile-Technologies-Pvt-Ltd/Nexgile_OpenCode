import { describe, expect, test } from 'bun:test'
import {
  approvalProgress,
  DEFAULT_STEP_ID,
  hasSteps,
  openStepNames,
  refitApprovals,
  requiredInAll,
  shortSteps,
  stepsOfPhase,
  stepToApprove,
  turnToApprove,
  type ApprovalStepRule,
  type GivenApproval,
  type PhasedApprovalRule,
} from '../approval-steps'

const step = (id: string, order: number, required = 1, approvers: string[] = []): ApprovalStepRule & { name: string } => ({ id, name: id[0]!.toUpperCase() + id.slice(1), order, approverRoles: [], approvers, required })
const gave = (userId: string | null, stepId: string, outdated = false): GivenApproval => ({ id: `${userId ?? 'gone'}-${stepId}`, userId, stepId, ...(outdated ? { outdated } : {}) })
const states = (steps: ApprovalStepRule[], given: GivenApproval[]) => approvalProgress(steps, given).steps.map((s) => `${s.step.id}:${s.state}:${s.count}`)
const named = (s: ApprovalStepRule) => s.approvers
const may = (userId: string) => (s: ApprovalStepRule) => s.approvers.includes(userId)

describe('the steps of a policy', () => {
  test('a policy of before steps is one step with its own people and number; its approvals are in that step', () => {
    const today = { approverRoles: ['owner', 'admin'], approvers: ['ada'], required: 2 }
    expect(hasSteps(today, 'design')).toBe(false)
    expect(stepsOfPhase(today, 'design')).toEqual([{ id: DEFAULT_STEP_ID, name: null, order: 1, ...today }])
    expect(states(stepsOfPhase(today, 'design'), [gave('ada', DEFAULT_STEP_ID)])).toEqual(['default:open:1'])
    expect(approvalProgress(stepsOfPhase(today, 'design'), [gave('ada', DEFAULT_STEP_ID), gave('ben', DEFAULT_STEP_ID)])).toMatchObject({ complete: true, count: 2, required: 2 })
    // an empty list of steps is no steps
    expect(hasSteps({ ...today, steps: [] }, 'design')).toBe(false)
  })

  test('a phase goes by its own rule, the others by the policy', () => {
    const policy: PhasedApprovalRule<'requirements' | 'design'> = { approverRoles: ['owner'], approvers: [], required: 1, steps: [step('legal', 1)], phases: { design: { approverRoles: ['editor'], approvers: [], required: 3 } } }
    expect(stepsOfPhase(policy, 'requirements').map((s) => s.id)).toEqual(['legal'])
    expect(hasSteps(policy, 'design')).toBe(false)
    expect(stepsOfPhase(policy, 'design')).toMatchObject([{ id: DEFAULT_STEP_ID, approverRoles: ['editor'], required: 3 }])
  })

  test('steps are in the order of their numbers, equal numbers as listed', () => {
    const policy = { approverRoles: [], approvers: [], required: 1, steps: [step('business', 3), step('security', 2), step('legal', 2), step('team', 1)] }
    expect(stepsOfPhase(policy, 'design').map((s) => s.id)).toEqual(['team', 'security', 'legal', 'business'])
    expect(requiredInAll(stepsOfPhase(policy, 'design'))).toBe(4)
  })
})

describe('where a phase stands', () => {
  const three = [step('legal', 1), step('security', 2, 2), step('business', 3)]

  test('one step is open at a time; an approval of a later step does not open it', () => {
    expect(states(three, [])).toEqual(['legal:open:0', 'security:waiting:0', 'business:waiting:0'])
    expect(states(three, [gave('l', 'legal'), gave('s', 'security')])).toEqual(['legal:done:1', 'security:open:1', 'business:waiting:0'])
    expect(openStepNames(approvalProgress(three, [gave('l', 'legal')]))).toEqual(['Security'])
    expect(approvalProgress(three, [gave('l', 'legal'), gave('s', 'security'), gave('t', 'security'), gave('b', 'business')])).toMatchObject({ complete: true, count: 4, required: 4 })
  })

  test('steps of one number are open side by side; the next opens when all of them are done', () => {
    const sideBySide = [step('legal', 1), step('security', 1), step('business', 2)]
    expect(states(sideBySide, [])).toEqual(['legal:open:0', 'security:open:0', 'business:waiting:0'])
    expect(states(sideBySide, [gave('s', 'security')])).toEqual(['legal:open:0', 'security:done:1', 'business:waiting:0'])
    expect(states(sideBySide, [gave('s', 'security'), gave('l', 'legal')])).toEqual(['legal:done:1', 'security:done:1', 'business:open:0'])
  })

  test('an approval of an earlier text does not count, and opens its step again before the later ones', () => {
    expect(states(three, [gave('l', 'legal', true), gave('s', 'security')])).toEqual(['legal:open:0', 'security:waiting:1', 'business:waiting:0'])
  })

  test('more approvals than a step needs count once each, at most its number in the total', () => {
    expect(approvalProgress(three, [gave('l', 'legal'), gave('m', 'legal'), gave(null, 'security')])).toMatchObject({ count: 2, required: 4, complete: false })
  })
})

describe('the step an approval counts in', () => {
  const steps = [step('legal', 1, 1, ['ada', 'ben']), step('security', 1, 1, ['ada']), step('business', 2, 1, ['cy', 'ben'])]
  const pick = (userId: string, given: GivenApproval[], opts: Parameters<typeof stepToApprove>[4] = {}) => stepToApprove(approvalProgress(steps, given), given, userId, may(userId), opts)?.id ?? null

  test('only an open step of the person, one step for each person', () => {
    expect(pick('ben', [])).toBe('legal')
    expect(pick('cy', [])).toBeNull()
    expect(pick('eve', [])).toBeNull()
    // Ben counted in Legal: not in Business too
    const both = [gave('ben', 'legal'), gave('ada', 'security')]
    expect(pick('ben', both)).toBeNull()
    expect(pick('ben', both, { allowSamePerson: true })).toBe('business')
    expect(pick('cy', both)).toBe('business')
  })

  test('someone of two open steps is counted where the rest can still be filled, or where they say', () => {
    const leavesRoom = (s: ApprovalStepRule) => shortSteps(steps, named, { given: [gave('ada', s.id)] }).length === 0
    expect(pick('ada', [])).toBe('legal')
    expect(pick('ada', [], { leavesRoom })).toBe('security')
    expect(pick('ada', [], { stepId: 'legal', leavesRoom })).toBe('legal')
    expect(pick('ada', [], { stepId: 'business' })).toBeNull()
  })

  test('an approval of an earlier text is given again in its own step', () => {
    expect(pick('ada', [gave('ada', 'security', true)])).toBe('security')
  })
})

describe('steps nobody can fulfil', () => {
  test('too few people; people two steps need, when one person counts once', () => {
    expect(shortSteps([step('legal', 1, 2, ['ada'])], named)).toEqual([{ stepId: 'legal', name: 'Legal', people: 1, required: 2 }])
    const shared = [step('legal', 1, 1, ['ada']), step('security', 2, 1, ['ada'])]
    expect(shortSteps(shared, named)).toMatchObject([{ stepId: 'security', people: 1, required: 1 }])
    expect(shortSteps(shared, named, { allowSamePerson: true })).toEqual([])
    // Ben can take Security, which a first come count would miss
    expect(shortSteps([step('legal', 1, 1, ['ben', 'ada']), step('security', 2, 1, ['ben'])], named)).toEqual([])
    expect(shortSteps([step('legal', 1, 1, [])], named, { allowSamePerson: true })).toHaveLength(1)
  })

  test('what was approved already counts, and uses its person up', () => {
    const steps = [step('legal', 1, 1, ['ada', 'ben']), step('security', 2, 1, ['ben'])]
    expect(shortSteps(steps, named, { given: [gave('ada', 'legal')] })).toEqual([])
    expect(shortSteps(steps, named, { given: [gave('ben', 'legal')] }).map((s) => s.stepId)).toEqual(['security'])
    // an approver who left: their approval stays counted
    expect(shortSteps(steps, () => ['ben'], { given: [gave(null, 'legal')] })).toEqual([])
  })

  test('ten steps of five approvals and fifty people are worked out at once', () => {
    const people = Array.from({ length: 50 }, (_, i) => `p${i}`)
    const steps = Array.from({ length: 10 }, (_, i) => step(`s${i}`, i + 1, 5, people))
    const started = performance.now()
    expect(shortSteps(steps, named)).toEqual([])
    expect(shortSteps(steps, () => people.slice(0, 49))).toHaveLength(1)
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('a changed policy keeps the approvals that still fit', () => {
  const refit = (steps: ApprovalStepRule[], given: GivenApproval[], allowSamePerson = false) => {
    const { kept, dropped } = refitApprovals(steps, given, (userId, s) => s.approvers.includes(userId), { allowSamePerson })
    return { kept: Object.fromEntries(kept), dropped }
  }

  test('in their own step while it exists and its person belongs to it', () => {
    const steps = [step('legal', 1, 1, ['ada']), step('security', 2, 1, ['ben'])]
    expect(refit(steps, [gave('ada', 'legal'), gave('ben', 'security')])).toEqual({ kept: { 'ada-legal': 'legal', 'ben-security': 'security' }, dropped: [] })
    expect(refit(steps, [gave('ben', 'legal')])).toEqual({ kept: {}, dropped: ['ben-legal'] })
  })

  test('from one list to steps: each into the first open step of its person, which can open the next', () => {
    const steps = [step('legal', 1, 1, ['ada']), step('security', 2, 1, ['ben']), step('business', 3, 1, ['cy'])]
    expect(refit(steps, [gave('ben', DEFAULT_STEP_ID), gave('ada', DEFAULT_STEP_ID)])).toEqual({ kept: { 'ada-default': 'legal', 'ben-default': 'security' }, dropped: [] })
    // Cy's step stays closed: that approval fits nowhere
    expect(refit(steps, [gave('ada', DEFAULT_STEP_ID), gave('cy', DEFAULT_STEP_ID)])).toEqual({ kept: { 'ada-default': 'legal' }, dropped: ['cy-default'] })
  })

  test('from steps to one list: one approval of each person who may approve', () => {
    const one: ApprovalStepRule[] = [{ id: DEFAULT_STEP_ID, name: null, order: 1, approverRoles: [], approvers: ['ada', 'ben'], required: 1 }]
    expect(refit(one, [gave('ada', 'legal'), gave('ada', 'security'), gave('ben', 'security'), gave('cy', 'business')])).toEqual({
      kept: { 'ada-legal': 'default', 'ben-security': 'default' },
      dropped: ['ada-security', 'cy-business'],
    })
  })

  test('one person in two steps is kept once, unless the policy allows more; an approval of nobody known stays in its step only', () => {
    const steps = [step('legal', 1, 1, ['ada']), step('security', 1, 1, ['ada'])]
    const given = [gave('ada', 'legal'), gave('ada', 'security')]
    expect(refit(steps, given)).toEqual({ kept: { 'ada-legal': 'legal' }, dropped: ['ada-security'] })
    expect(refit(steps, given, true).dropped).toEqual([])
    expect(refit(steps, [gave(null, 'legal'), gave(null, 'gone')])).toEqual({ kept: { 'gone-legal': 'legal' }, dropped: ['gone-gone'] })
  })
})

describe('an approval a deputy gives (SGN-8)', () => {
  const dana = { userId: 'dana', mayApprove: may('dana'), standsInFor: [{ userId: 'kim', mayApprove: may('kim') }, { userId: 'lou', mayApprove: may('lou') }] }
  const forKim = (stepId: string, outdated = false): GivenApproval => ({ ...gave('dana', stepId, outdated), id: `kim-${stepId}`, forUserId: 'kim' })
  const turn = (steps: ApprovalStepRule[], given: GivenApproval[], opts: Parameters<typeof turnToApprove>[3] = {}) => {
    const t = turnToApprove(approvalProgress(steps, given), given, dana, opts)
    return t && [t.step.id, t.forUserId]
  }

  test('is for the first person whose step it is and who has not approved; their own right comes first', () => {
    const steps = [step('legal', 1, 1, ['kim']), step('board', 2, 1, ['dana', 'kim'])]
    expect(turn(steps, [])).toEqual(['legal', 'kim'])
    expect(turn(steps, [gave('someone', 'legal')])).toEqual(['board', null])
    expect(turn([step('legal', 1, 2, ['kim', 'lou'])], [gave('kim', 'legal')])).toEqual(['legal', 'lou'])
    expect(turn([step('legal', 1, 2, ['kim', 'max'])], [gave('kim', 'legal')])).toBeNull()
    expect(turn([step('legal', 1, 1, ['max'])], [])).toBeNull()
    expect(turn(steps, [], { stepId: 'board' })).toBeNull()
  })

  test('takes the turn of both, in every step unless one person may count in several', () => {
    const steps = [step('legal', 1, 1, ['kim']), step('board', 2, 2, ['dana', 'kim', 'lou'])]
    const given = [forKim('legal')]
    expect(turn(steps, given)).toBeNull()
    expect(stepToApprove(approvalProgress(steps, given), given, 'kim', may('kim'))).toBeNull()
    expect(turn(steps, given, { allowSamePerson: true })).toEqual(['board', null])
    expect(stepToApprove(approvalProgress(steps, given), given, 'kim', may('kim'), { allowSamePerson: true })?.id).toBe('board')
    // one approval, whoever it is of
    expect(states(steps, given)).toEqual(['legal:done:1', 'board:open:0'])
    // of an earlier text it is given again, by either
    expect(turn(steps, [forKim('legal', true)])).toEqual(['legal', 'kim'])
  })

  test('uses up both people where a step counts who is left', () => {
    const steps = [step('legal', 1, 1, ['kim']), step('board', 2, 2, ['dana', 'kim', 'max'])]
    expect(shortSteps(steps, named, { given: [] })).toEqual([])
    expect(shortSteps(steps, named, { given: [forKim('legal')] }).map((s) => s.stepId)).toEqual(['board'])
  })

  test('a changed policy asks for both, and keeps one approval of either', () => {
    const mayStay = (userId: string, s: ApprovalStepRule, forUserId: string | null) => s.approvers.includes(forUserId ?? userId)
    const both = [forKim('legal'), gave('kim', 'board')]
    expect(refitApprovals([step('legal', 1, 1, ['kim']), step('board', 2, 1, ['kim'])], both, mayStay)).toEqual({ kept: new Map([['kim-legal', 'legal']]), dropped: ['kim-board'] })
    expect(refitApprovals([step('legal', 1, 1, ['max'])], [forKim('legal')], mayStay).dropped).toEqual(['kim-legal'])
    expect([...refitApprovals([step('law', 1, 1, ['kim'])], [forKim('legal')], mayStay).kept]).toEqual([['kim-legal', 'law']])
  })
})
