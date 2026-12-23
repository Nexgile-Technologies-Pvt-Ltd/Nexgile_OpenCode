/** SCP-7 test data: a control with its tests and proofs, and one of the organisation, as the service returns them. */
import { Control, OrgControl, type ControlProof, type ControlTest } from '@nexgile/platform-client'
import { AT, demand, EDDIE, id } from '../../demands/__tests__/fixtures'

export const COUNTS = { covered_proved: 0, covered_no_proof: 0, proof_too_old: 0, not_covered: 0, not_relevant: 0 }
export const GAPS = { test_failed: 0, control_changed: 0, proof_ended: 0, not_tested: 0, requirement_gone: 0, no_requirement: 0 }
export const testCase = (n: number, result: ControlTest['result']): ControlTest => ({ caseId: id(100 + n), key: `TC-${n}`, title: `Case ${n}`, result, resultAt: result && AT, runId: result && id(200 + n) })
export const proof = (over: Partial<ControlProof> = {}): ControlProof => ({
  id: id(40), kind: 'link', title: 'Certificate', url: 'https://example.test/certificate', document: null, file: null, goodUntil: '2027-12-31', isEnded: false, isThere: true, revision: 1, createdBy: EDDIE.userId, createdByName: EDDIE.name, createdAt: AT, ...over,
})
export const control = (over: Partial<Control> = {}): Control =>
  Control.parse({ demand: demand({ title: 'Backups' }), state: 'not_covered', reasons: ['no_requirement'], since: null, notRelevant: null, requirements: [], proofs: [], ...over })
export const orgControl = (over: Partial<OrgControl> = {}): OrgControl =>
  OrgControl.parse({ demandId: id(10), number: '1.1', title: 'Backups', text: 'Keep a copy.', state: 'not_covered', reasons: ['no_requirement'], notRelevant: null, ownerUserId: null, ownerName: null, projects: [], ...over })
