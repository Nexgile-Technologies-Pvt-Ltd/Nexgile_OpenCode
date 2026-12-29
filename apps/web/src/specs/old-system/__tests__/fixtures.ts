/** OLD-1 test data: a made-up insurer's old system as the platform answers it. */
import { OLD_SPEC_DIFFERENCE_KINDS, type CodeSort, type CodeSortPiece, type OldSpecDifferenceKind, type OldSpecKindCounts, type OldSystem, type OldSystemNumbers, type OldSystemReason, type OldSystemState, type OldSystemStep, type OldSystemStepName } from '@nexgile/platform-client'
import { AT, OLIVIA, uid } from '../../parity/__tests__/fixtures'

export { AT, OLIVIA, uid }
export const SYSTEM = uid(1)
export const POLICY = { id: uid(50), fullName: 'acme/policy' }
export const BILLING = { id: uid(51), fullName: 'acme/billing' }

/** The differences by kind: those that wait, and for a kind with others the ones with an expert and the decided ones. */
export const kinds = (of: Partial<Record<OldSpecDifferenceKind, number | [open: number, asked: number, decided: number]>> = {}): OldSpecKindCounts =>
  OLD_SPEC_DIFFERENCE_KINDS.map((kind) => {
    const [open, asked, decided] = [of[kind] ?? 0].flat() as [number, number?, number?]
    return { kind, open, asked: asked ?? 0, decided: decided ?? 0 }
  })

type Numbers = { [N in OldSystemStepName]?: Partial<OldSystemNumbers<N>> | null }
const DONE: { [N in OldSystemStepName]: OldSystemNumbers<N> } = {
  read: { files: 2_200, programs: 1_900, jobs: 240, lines: 1_812_345, unreadable: 0, truncated: false, unknown: [], languages: [{ language: 'COBOL', files: 1_700, lines: 1_500_000 }, { language: 'Assembly', files: 500, lines: 312_345 }], repositories: { all: 1, read: 1, failed: 0 } },
  sort: { pieces: 48_000, sorted: 48_000, waiting: 0, person: 0, businessShare: 60.6, sortIds: [uid(60)] },
  write: { rules: 8_420, features: 610, runId: uid(70), areas: { all: 40, done: 40, failed: 0 }, toReview: 0, toReviewBy: null, toAccept: 0, firstToAccept: null, rulesWaiting: 0 },
  check: { rules: { withCode: 8_420, agree: 8_102, again: 318, toAccept: 0, toAcceptIn: [], person: 0, personIn: [], decided: 0, hidden: 0, left: 0, noCode: 0, reworded: 0, rewordedFirst: [] }, runId: uid(71), features: 610, looked: 610, same: 8_102, different: 200, onlyDocument: 100, onlyCode: 18 },
  compare: { planId: uid(80), name: 'Handbook 2009', files: 31, compared: 31, rules: { all: 5_120, looked: 5_120, left: 0 }, kinds: kinds({ value: 104, condition: 48, period: 23, only_code: 71, only_handbook: 20 }), same: 4_880 },
  experts: { asked: 400, confirmed: 148, waiting: 252, toRead: 0, sample: null },
  publish: { newest: null },
}
export const step = <N extends OldSystemStepName>(name: N, state: OldSystemState = 'done', over: Numbers[N] = {}, reason: OldSystemReason | null = null): OldSystemStep =>
  ({ step: name, state, reason, numbers: over === null ? null : { ...DONE[name], ...over } }) as unknown as OldSystemStep
export const STEPS: OldSystemStep[] = [step('read'), step('sort'), step('write'), step('check'), step('compare'), step('experts', 'going'), step('publish', 'not_begun')]
/** The numbers of the rules that were read beside their code (OLD-3), with other ones. */
export const checked = (over: Partial<NonNullable<OldSystemNumbers<'check'>['rules']>> = {}): Pick<OldSystemNumbers<'check'>, 'rules'> => ({ rules: { ...DONE.check.rules!, ...over } })
/** The steps with some of them in another state. */
export const steps = (...others: OldSystemStep[]): OldSystemStep[] => STEPS.map((s) => others.find((o) => o.step === s.step) ?? s)

export const system = (over: Partial<OldSystem> = {}): OldSystem => ({ id: SYSTEM, name: 'Policy administration', createdAt: AT, createdBy: OLIVIA, repositories: [POLICY], steps: STEPS, next: null, spentUsd: 12.5, auto: null, ...over })

const none = { pieces: 0, lines: 0 }
export const sort = (over: Partial<CodeSort> = {}): CodeSort => ({
  id: uid(60),
  state: 'draft',
  pause: null,
  error: null,
  budgetUsd: null,
  spentUsd: 0,
  createdAt: AT,
  createdBy: OLIVIA,
  startedAt: null,
  startedBy: null,
  endedAt: null,
  repositories: [{ ...POLICY, state: 'read', error: null, commitSha: 'a'.repeat(40), files: 26, unreadable: 0, truncated: false, unknown: [], pieces: 160, readAt: AT }],
  all: { pieces: 160, lines: 1_165 },
  kinds: { business: none, technical: none, mixed: none },
  settledBy: { two: none, three: none, person: none },
  waiting: { pieces: 160, lines: 1_165 },
  person: none,
  businessShare: null,
  estimate: { lowUsd: 0.11, highUsd: 1.07, measured: false },
  allowed: ['start', 'decide', 'delete'],
  ...over,
})

export const piece = (over: Partial<CodeSortPiece> = {}): CodeSortPiece => ({
  id: uid(500),
  repositoryId: POLICY.id,
  path: 'cobol/PRMDUE01.cbl',
  name: '2200-REMIND',
  what: 'paragraph',
  part: null,
  lineFrom: 40,
  lineTo: 61,
  codeLines: 18,
  commitSha: 'a'.repeat(40),
  url: 'https://github.com/acme/policy/blob/aaaa/cobol/PRMDUE01.cbl#L40-L61',
  state: 'person',
  kind: null,
  why: null,
  settledBy: null,
  decidedBy: null,
  decidedAt: null,
  looks: { first: { kind: 'business', why: 'It sends a reminder after 14 days.' }, second: { kind: 'technical', why: 'It only writes a file.' }, third: null },
  ...over,
})
