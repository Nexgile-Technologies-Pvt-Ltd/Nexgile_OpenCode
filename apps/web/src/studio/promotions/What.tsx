/** What a branch would change in another one, one line for each thing that a person looks at before they say yes (BLD-9): in words, the files, the picture, the tests, and what the other branch has. */
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, X } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioComparison, StudioPromotionLook, StudioPromotionStep } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import type { Form, TitlesOf } from '../changes/comparison'
import { LINK } from '../changes/parts'
import type { Answer } from '../changes/use-read'
import { studioProjectPath } from '../paths'
import { studioProblem } from '../studio-errors'
import { fieldName } from './decide'
import { LookLink } from './Look'
import { BADGE, changedSteps, conditionsOf, firstSentences, isHeld, quoted, someOf } from './words'

/** Sentences and files that the panel says itself. Everything is one press away. */
const SENTENCES = 3
const FILES = 2

export function Row({ name, label, children }: { name: string; label: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(6.5rem,8.5rem)_minmax(0,1fr)] gap-x-3 border-t border-border py-2.5 first:border-t-0 max-[26rem]:grid-cols-1" data-row={name}>
      <dt dir="auto" className="min-w-0 pt-0.5 text-label-sm wrap-anywhere">{label}</dt>
      <dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 text-label-sm">{children}</dd>
    </div>
  )
}

function Tests({ tests: { state, cases, notPassed, at }, orgSlug, projectId }: { tests: StudioPromotionLook['tests']; orgSlug: string; projectId: string }) {
  const { t } = useTranslation()
  const number = formatNumber(cases)
  const look = state === 'passed' ? 'bg-success-tint text-success' : state === 'failed' ? 'bg-destructive-tint text-destructive' : 'bg-fill-selected text-foreground'
  const words = state === 'passed' ? t('studio.promotions.tests.passed', { count: cases, number }) : state === 'failed' ? t('studio.promotions.tests.failed', { count: cases, number, failed: formatNumber(notPassed) }) : state === 'old' ? t('studio.promotions.tests.old') : t('studio.promotions.tests.none')
  return (
    <>
      <span className={`${BADGE} ${look}`} data-tests={state}>{words}</span>
      {at && <span className="text-secondary" data-tests-at="">{formatDateTime(at)}</span>}
      {state !== 'passed' && <ShellLink href={studioProjectPath(orgSlug, projectId, 'tests')} className={LINK}>{t('studio.promotions.tests.open')}</ShellLink>}
    </>
  )
}

export function StepConditions({ step }: { step: StudioPromotionStep }) {
  const { t } = useTranslation()
  if (step.kind === 'skips') return <span data-step-kind="skips">{t('studio.promotions.step.skips', { from: step.from.name, to: step.to.name, before: step.before?.name ?? '' })}</span>
  const conditions = step.kind === 'back' ? [] : conditionsOf(t, step)
  return (
    <span className="flex min-w-0 flex-col gap-1" data-step-kind={step.kind}>
      <span className="wrap-anywhere">{t(step.kind === 'back' ? 'studio.promotions.step.back' : 'studio.promotions.step.next', { from: step.from.name, to: step.to.name })}</span>
      {conditions.map(({ name, text, ok }) => (
        <span key={name} className="flex min-w-0 items-start gap-1.5" data-condition={name} data-holds={ok ? 'yes' : 'no'}>
          {ok ? <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" /> : <X aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />}
          <span className="min-w-0 wrap-anywhere"><span className="sr-only">{t(ok ? 'studio.promotions.step.holds' : 'studio.promotions.step.holdsNot')} </span>{text}</span>
        </span>
      ))}
    </span>
  )
}

export interface WhatProps {
  look: StudioPromotionLook
  compared: Answer<StudioComparison>
  titles: TitlesOf
  orgSlug: string
  /** The branch that comes. */
  projectId: string
  lookPath(form: Form): string
  /** What both changed, with the button that goes through it. */
  both: ReactNode
  /** Who has to say yes. */
  yes: ReactNode
}

export function What({ look, compared: { value: comparison, error }, titles, orgSlug, projectId, lookPath, both, yes }: WhatProps) {
  const { t } = useTranslation()
  const { source, target, files, more, kept, needs } = look
  const words = comparison && firstSentences(t, comparison, titles, SENTENCES)
  const steps = comparison ? changedSteps(comparison) : 0
  const wait = error === null ? t('studio.changes.reading') : t(studioProblem(error).key, studioProblem(error).values)
  const names = files.first.slice(0, files.total > FILES + 1 ? FILES : FILES + 1)
  return (
    <dl className="m-0 min-w-0">
      <Row name="words" label={t('studio.changes.form.words')}>
        {words ? (
          <>
            <span className="flex min-w-0 basis-full flex-col gap-1">
              {words.sentences.map((sentence, at) => <span key={at} dir="auto" className="line-clamp-3 wrap-anywhere">{sentence}</span>)}
              {words.sentences.length === 0 && <span>{t('studio.changes.note.sameMeaning')}</span>}
            </span>
            {words.more > 0 && <span className="text-secondary">{t('studio.promotions.what.more', { count: words.more, number: formatNumber(words.more) })}</span>}
            {words.sentences.length > 0 && <LookLink href={lookPath('words')} name="words" label={t('studio.promotions.what.lookWords')} />}
          </>
        ) : <span className="text-secondary" role={error === null ? undefined : 'alert'}>{wait}</span>}
      </Row>
      <Row name="files" label={t('studio.changes.form.files')}>
        <span className="min-w-0 wrap-anywhere">{names.map(({ path }) => path).join(', ')}{files.total > names.length && `, ${t('studio.promotions.what.moreFiles', { count: files.total - names.length, number: formatNumber(files.total - names.length) })}`}</span>
        <LookLink href={lookPath('files')} name="files" label={t('studio.promotions.what.lookFiles')} />
      </Row>
      <Row name="picture" label={t('studio.changes.form.picture')}>
        {comparison ? <span data-changed-steps={steps}>{steps === 0 ? t('studio.promotions.what.noStep') : t('studio.promotions.what.steps', { count: steps, number: formatNumber(steps) })}</span> : <span className="text-secondary">{error === null ? wait : t('studio.promotions.what.notKnown')}</span>}
        {steps > 0 && <LookLink href={lookPath('picture')} name="picture" label={t('studio.promotions.what.lookPicture')} />}
      </Row>
      <Row name="tests" label={t('studio.promotions.what.tests')}><Tests tests={look.tests} orgSlug={orgSlug} projectId={projectId} /></Row>
      <Row name="more" label={t('studio.promotions.what.has', { name: target.name })}>
        <span className="min-w-0 wrap-anywhere" data-more={more}>{more === 0 ? t('studio.promotions.what.hasNothing', { name: source.name }) : t('studio.promotions.what.hasMore', { count: more, number: formatNumber(more), name: source.name })}</span>
      </Row>
      {both}
      {kept.total > 0 && (
        <Row name="kept" label={t('studio.promotions.what.kept')}>
          <span className="min-w-0 wrap-anywhere" data-kept={kept.total}>{t('studio.promotions.what.keptText', { count: kept.total, number: formatNumber(kept.total), name: target.name, places: someOf(t, kept.first.map(({ file, path }) => (path.length > 0 ? path.filter((one) => one !== 'properties').map(fieldName).join(' › ') : file)), kept.total) })}</span>
        </Row>
      )}
      {needs.step && <Row name="step" label={t('studio.promotions.what.step', { name: needs.step.way.name })}><StepConditions step={needs.step} /></Row>}
      {yes}
    </dl>
  )
}

/** Why nobody brings it in now, however much they want: the way of the organisation says no. */
export function heldWords(t: ReturnType<typeof useTranslation>['t'], look: StudioPromotionLook): string | null {
  const { step } = look.needs
  if (!isHeld(step)) return null
  if (step!.kind === 'skips') return t('studio.promotions.held.skips', { name: written(step!.before?.name ?? '') })
  return t(step!.tests?.ok === false ? 'studio.promotions.held.tests' : 'studio.promotions.held.judge', { name: quoted(t, step!.to.name) })
}
