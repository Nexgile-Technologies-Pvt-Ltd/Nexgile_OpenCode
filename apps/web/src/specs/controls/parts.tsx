/** Small pieces the matrix, the gaps and a control's dialog share (SCP-7): a state with its reasons, tests, proofs. */
import { useTranslation } from 'react-i18next'
import type { Control, ControlProof, ControlReason, ControlState, ControlTest, DemandList } from '@nexgile/platform-client'
import { documentPath } from '../agent/chat/answer-changes'
import { ShellLink } from '../components/parts'
import { testCasePath, testRunPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { CONTROL_REASON_KEYS, CONTROL_STATE_KEYS, testedOf, testsOf } from './model'

const LOOKS: Readonly<Record<ControlState, string>> = {
  covered_proved: 'border-success/40 text-success',
  covered_no_proof: 'border-info-border text-info-text',
  proof_too_old: 'border-info-border text-info-text',
  not_covered: 'border-destructive/40 text-destructive',
  not_relevant: 'border-border text-foreground/70',
}
const LINK = 'underline underline-offset-2'

/** The state in words, never by colour alone. */
export function ControlBadge({ state }: { state: ControlState }) {
  const { t } = useTranslation()
  return <span className={`inline-block rounded border px-1.5 py-0.5 text-label-sm ${LOOKS[state]}`} data-control-state={state}>{t(CONTROL_STATE_KEYS[state])}</span>
}

/** Why a control is not proved, the worst first. */
export function Reasons({ reasons }: { reasons: readonly ControlReason[] }) {
  const { t } = useTranslation()
  if (reasons.length === 0) return null
  return (
    <ul className="flex min-w-0 flex-col gap-0.5 text-label-sm" aria-label={t('specs.controls.matrix.why')}>
      {reasons.map((r) => <li key={r} data-control-reason={r}>{t(CONTROL_REASON_KEYS[r])}</li>)}
    </ul>
  )
}

export interface ProjectPlace {
  orgSlug: string
  projectKey: string
}

/** `TC-12` is number 12. */
const caseNumber = (key: string): number => Number(/(\d+)$/.exec(key)?.[1] ?? 0)

/** A test case that failed, with its run. */
export function FailedTest({ at, test }: { at: ProjectPlace; test: ControlTest }) {
  const { t } = useTranslation()
  return (
    <>
      <ShellLink href={testCasePath(at.orgSlug, at.projectKey, caseNumber(test.key))} className={LINK}>{test.key}</ShellLink>
      {test.runId && <> (<ShellLink href={testRunPath(at.orgSlug, at.projectKey, test.runId)} className={LINK} aria-label={t('specs.controls.tests.runOf', { test: test.key })} data-control-run={test.runId}>{t('specs.controls.tests.run')}</ShellLink>)</>}
    </>
  )
}

const TESTED_KEYS = { passed: 'specs.controls.tests.passed', failed: 'specs.controls.reason.test_failed', open: 'specs.controls.reason.not_tested' } as const

/** What the test cases of a control's requirements say. Who may not read the tests sees only whether they passed. */
export function TestsSummary({ control, at }: { control: Pick<Control, 'requirements'>; at: ProjectPlace }) {
  const { t } = useTranslation()
  const tests = testsOf(control)
  const tested = testedOf(control)
  if (tested === null) return <span className="text-foreground/70">{t('specs.controls.tests.none')}</span>
  if (tests === null) return <span data-control-tested={tested}>{t(TESTED_KEYS[tested])}</span>
  if (tests.total === 0) return <span className="text-foreground/70">{t('specs.controls.tests.none')}</span>
  return (
    <span className="flex min-w-0 flex-col gap-0.5" data-control-tests={tests.total} data-control-tests-passed={tests.passed}>
      <span>{t('specs.controls.file.passed', { passed: tests.passed, count: tests.total })}</span>
      {tests.failed.map((test) => <span key={test.caseId} className="text-destructive">{t('specs.controls.result.fail')}: <FailedTest at={at} test={test} /></span>)}
    </span>
  )
}

/** A proof's name, as a link to what it is while that is there. */
export function ProofName({ proof: p, at }: { proof: ControlProof; at: ProjectPlace }) {
  const { t } = useTranslation()
  const name = <span dir="auto" className="wrap-anywhere">{p.title}</span>
  if (!p.isThere) return <>{name} <span className="text-destructive" data-proof-gone="">({t(p.kind === 'file' ? 'specs.controls.proof.noFile' : 'specs.controls.file.proofGone')})</span></>
  if (p.url) return <a href={p.url} target="_blank" rel="noreferrer noopener" className={LINK}>{name}</a>
  if (p.file) return <a href={p.file.url} className={LINK} aria-label={t('specs.workItems.attachments.download', { name: p.title })}>{name}</a>
  const href = p.document && documentPath({ documentId: p.document.id, specSlug: p.document.specSlug, kind: p.document.kind, name: p.document.name }, at)
  return href ? <ShellLink href={href} className={LINK}>{name}</ShellLink> : name
}

/** "good until 3 Jan 2028", or that it ended. */
export function GoodUntil({ proof }: { proof: Pick<ControlProof, 'goodUntil' | 'isEnded'> }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  return <span className={proof.isEnded ? 'text-destructive' : 'text-foreground/70'} data-proof-ended={proof.isEnded}>{t(proof.isEnded ? 'specs.controls.proof.ended' : 'specs.controls.file.until', { day: day(proof.goodUntil) })}</span>
}

/** Who said that a control is not relevant, and why. */
export function NotRelevant({ said }: { said: NonNullable<Control['notRelevant']> }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const who = said.name ?? t('specs.demands.owner.former')
  return (
    <span className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-control-not-relevant={said.by}>
      <span className="wrap-anywhere" dir="auto">{said.reason}</span>
      <span className="text-foreground/70">{said.at === null ? who : t('specs.controls.notRelevantBy', { name: who, at: dateTime(said.at) })}</span>
    </span>
  )
}

/** Where the official text of a public law is, and which version is meant. */
export function OfficialText({ list }: { list: Pick<DemandList, 'sourceUrl' | 'sourceOn'> }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  if (list.sourceUrl === null) return null
  return (
    <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70" data-list-official="">
      {t('specs.controls.file.official')}: <a href={list.sourceUrl} target="_blank" rel="noreferrer noopener" className={LINK}>{list.sourceUrl}</a>
      {list.sourceOn !== null && ` (${t('specs.controls.official.asOf', { day: day(list.sourceOn) })})`}
    </p>
  )
}
