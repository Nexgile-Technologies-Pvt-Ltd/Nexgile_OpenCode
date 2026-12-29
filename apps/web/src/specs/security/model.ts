/** The words and rules of the security findings' pages (IMP-10), with no React. */
import {
  SECURITY_FINDING_STATES,
  type SecurityFinding,
  type SecurityFindingEvidence,
  type SecurityFindingKind,
  type SecurityFindingSeverity,
  type SecurityFindingState,
} from '@nexgile/platform-client'
import { codeOf, invalidFields, reasonOf, statusOf } from '../../shell/errors'
import { limitWords } from '../refusal-words'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const KIND_KEYS: Readonly<Record<SecurityFindingKind, string>> = {
  access_check: 'specs.security.kind.accessCheck',
  authentication: 'specs.security.kind.authentication',
  injection: 'specs.security.kind.injection',
  cross_site: 'specs.security.kind.crossSite',
  input_check: 'specs.security.kind.inputCheck',
  secret_in_code: 'specs.security.kind.secretInCode',
  data_exposure: 'specs.security.kind.dataExposure',
  file_access: 'specs.security.kind.fileAccess',
  cryptography: 'specs.security.kind.cryptography',
  other: 'specs.security.kind.other',
}

export const SEVERITY_KEYS: Readonly<Record<SecurityFindingSeverity, string>> = {
  critical: 'specs.security.severity.critical',
  high: 'specs.security.severity.high',
  medium: 'specs.security.severity.medium',
  low: 'specs.security.severity.low',
}

export const STATE_KEYS: Readonly<Record<SecurityFindingState, string>> = {
  open: 'specs.security.state.open',
  fixed: 'specs.security.state.fixed',
  dismissed: 'specs.security.state.dismissed',
}

/** The list's filter in the address (`?state=open`); anything else shows every finding. */
export function stateFilterOf(search: string): SecurityFindingState | null {
  const value = new URLSearchParams(search).get('state')
  return SECURITY_FINDING_STATES.find(s => s === value) ?? null
}

export function stateFilterSearch(state: SecurityFindingState | null): string {
  return state ? `?state=${state}` : ''
}

/** A place in the code as one line: `src/prices.ts:12-20`. */
export function placeLine(place: SecurityFindingEvidence): string {
  if (place.startLine === null) return place.path
  const last = place.endLine !== null && place.endLine !== place.startLine ? `-${place.endLine}` : ''
  return `${place.path}:${place.startLine}${last}`
}

/** The file the work item's proposed title names: everyone reads the title, so it says where to look and never why. */
export function fileOf(finding: Pick<SecurityFinding, 'evidence'>): string | null {
  return finding.evidence[0]?.path.split('/').filter(Boolean).at(-1) ?? null
}

export interface FindingProblem extends SpecsProblem {
  /** 409 `version_conflict`: somebody else changed the finding; the page reads it again. */
  conflict?: boolean
}

export function findingProblem(error: unknown): FindingProblem {
  const code = codeOf(error)
  if (code === 'version_conflict') return { key: 'specs.security.errors.changed', conflict: true }
  if (code === 'conflict' || statusOf(error) === 409) {
    const reason = reasonOf(error)
    if (reason === 'last_person') return { key: 'specs.security.errors.lastPerson' }
    if (reason === 'has_work_item') return { key: 'specs.security.errors.hasWorkItem', conflict: true }
  }
  if (code === 'limit_reached') return limitWords(error) ?? { key: 'specs.security.errors.full' }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    // `params.userId` (a person added to a finding) is read as `params`
    if (fields.some(f => f === 'userIds' || f === 'params')) return { key: 'specs.security.errors.noRole' }
    if (fields.some(f => f === 'title' || f === 'purpose')) return { key: 'specs.security.errors.tellsWhat' }
  }
  return specsProblem(error)
}
