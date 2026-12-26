/**
 * What the matrix, the gaps and a control's dialog show (SCP-7), without React: the words of a state and of its reasons,
 * what a person does about a gap, what the tests of a control say together, and the form of a proof.
 */
import {
  CONTROL_GAP_REASONS,
  CONTROL_LIMITS,
  CONTROL_STATES,
  isExternalUrl,
  type Control,
  type ControlCounts,
  type ControlGapReason,
  type ControlProofKind,
  type ControlReason,
  type ControlState,
  type ControlTest,
  type CreateControlProofBody,
} from '@nexgile/platform-client'
import { serverNow } from '../../server-clock'
import { characters } from '../demands/model'

export const CONTROL_STATE_KEYS: Readonly<Record<ControlState, string>> = {
  covered_proved: 'specs.controls.state.covered_proved',
  covered_no_proof: 'specs.controls.state.covered_no_proof',
  proof_too_old: 'specs.controls.state.proof_too_old',
  not_covered: 'specs.controls.state.not_covered',
  not_relevant: 'specs.controls.state.not_relevant',
}
export const CONTROL_REASON_KEYS: Readonly<Record<ControlReason, string>> = {
  control_changed: 'specs.controls.reason.control_changed',
  test_failed: 'specs.controls.reason.test_failed',
  proof_ended: 'specs.controls.reason.proof_ended',
  not_tested: 'specs.controls.reason.not_tested',
  requirement_gone: 'specs.controls.reason.requirement_gone',
  no_requirement: 'specs.controls.reason.no_requirement',
  organisation: 'specs.controls.reason.organisation',
}
/** What closes a gap. */
export const GAP_STEP_KEYS: Readonly<Record<ControlGapReason, string>> = {
  test_failed: 'specs.controls.gaps.step.testFailed',
  control_changed: 'specs.controls.gaps.step.controlChanged',
  proof_ended: 'specs.controls.gaps.step.proofEnded',
  not_tested: 'specs.controls.gaps.step.notTested',
  requirement_gone: 'specs.controls.gaps.step.requirementGone',
  no_requirement: 'specs.controls.gaps.step.noRequirement',
}
export const PROOF_KIND_KEYS: Readonly<Record<ControlProofKind, string>> = {
  link: 'specs.controls.proof.kind.link',
  document: 'specs.controls.proof.kind.document',
  file: 'specs.controls.proof.kind.file',
}

/** Every control of a list has one state, so its states add up to all of them. */
export const totalOf = (counts: ControlCounts): number => CONTROL_STATES.reduce((sum, s) => sum + counts[s], 0)

/** The reasons a person can do something about, in the order the API gives them. */
export const gapReasons = (control: Pick<Control, 'reasons'>): ControlGapReason[] => control.reasons.filter((r): r is ControlGapReason => (CONTROL_GAP_REASONS as readonly string[]).includes(r))

export interface TestsSaid {
  /** Test cases of all requirements, each once. */
  total: number
  passed: number
  failed: ControlTest[]
}

/** What the test cases of a control say together; null when the person may not read the project's tests. */
export function testsOf(control: Pick<Control, 'requirements'>): TestsSaid | null {
  if (control.requirements.some((r) => r.tests === null)) return null
  const all = new Map(control.requirements.flatMap((r) => r.tests!.map((test) => [test.caseId, test] as const)))
  const tests = [...all.values()]
  return { total: tests.length, passed: tests.filter((test) => test.result === 'pass').length, failed: tests.filter((test) => test.result === 'fail') }
}

/** For who may not read the tests: whether the requirements passed them. */
export const testedOf = (control: Pick<Control, 'requirements'>): 'passed' | 'failed' | 'open' | null => {
  const said = control.requirements.map((r) => r.tested)
  return said.length === 0 ? null : said.includes('failed') ? 'failed' : said.includes('open') ? 'open' : 'passed'
}

// ---- a proof ----

export interface ProofForm {
  kind: ControlProofKind
  title: string
  url: string
  document: { id: string; title: string } | null
  file: File | null
  goodUntil: string
}
export const NO_PROOF: ProofForm = { kind: 'link', title: '', url: '', document: null, file: null, goodUntil: '' }

/** Today in UTC: a proof is good until the end of its last day there. */
export const todayUtc = (now: number = serverNow()): string => new Date(now).toISOString().slice(0, 10)
export const lastDay = (today: string): string => `${Number(today.slice(0, 4)) + CONTROL_LIMITS.proofYears}${today.slice(4)}`

export interface FormFault {
  field: 'title' | 'url' | 'document' | 'file' | 'goodUntil'
  key: string
  values?: Record<string, number>
}

/** Whether a day is one a proof can be good until, as an i18n key with its values. */
export function dayFault(day: string, today: string): Omit<FormFault, 'field'> | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { key: 'specs.controls.proof.errors.day' }
  return day < today || day > lastDay(today) ? { key: 'specs.controls.errors.goodUntil', values: { years: CONTROL_LIMITS.proofYears } } : null
}

/** The first thing that is missing or wrong, in the order of the fields. */
export function proofFault(form: ProofForm, today: string): FormFault | null {
  if (form.kind === 'link' && !isExternalUrl(form.url.trim())) return { field: 'url', key: 'specs.controls.errors.url' }
  if (form.kind === 'document' && form.document === null) return { field: 'document', key: 'specs.controls.proof.errors.document' }
  if (form.kind === 'file' && form.file === null) return { field: 'file', key: 'specs.controls.proof.errors.file' }
  const title = proofTitle(form)
  if (title === '') return { field: 'title', key: 'specs.controls.proof.errors.title' }
  if (characters(title) > CONTROL_LIMITS.proofTitleChars) return { field: 'title', key: 'specs.controls.proof.errors.titleTooLong', values: { max: CONTROL_LIMITS.proofTitleChars } }
  const day = dayFault(form.goodUntil, today)
  return day && { field: 'goodUntil', ...day }
}

/** A document or a file has a name of its own; a person can give the proof another one. */
export const proofTitle = (form: ProofForm): string =>
  form.title.trim() || Array.from((form.kind === 'document' ? (form.document?.title ?? '') : form.kind === 'file' ? (form.file?.name ?? '') : '').trim()).slice(0, CONTROL_LIMITS.proofTitleChars).join('')

/** What a proof calls a document that was chosen: "Design" alone says nothing to an auditor where each spec has one, so the spec or the file stands with it. */
export const documentName = ({ text, note }: { text: string; note: string }): string => (note === '' || note.toLowerCase() === text.trim().toLowerCase() ? text : `${text} (${note})`)

export function proofBody(form: ProofForm): CreateControlProofBody {
  const common = { title: proofTitle(form), goodUntil: form.goodUntil }
  if (form.kind === 'link') return { kind: 'link', url: form.url.trim(), ...common }
  return form.kind === 'document' ? { kind: 'document', documentId: form.document!.id, ...common } : { kind: 'file', ...common }
}

// ---- the official text ----

/** The address and the day of a law's official text; empty fields take it away. */
export function officialFault(url: string): { key: string } | null {
  return url.trim() === '' || isExternalUrl(url.trim()) ? null : { key: 'specs.controls.errors.url' }
}
