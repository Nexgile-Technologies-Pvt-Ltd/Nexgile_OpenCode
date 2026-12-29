/** What the picture of a workflow says about a step with scores (FLW-6) or a plan (FLW-7): what it came to in the newest try, and the way to the page that asks whether the scores are right. */
import { useCallback, useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { type Picture, type PictureStep, type StepMarks, textOf } from '@nexgile/agent-picture'
import { formatDateTime } from '../../format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { useRead } from '../changes/use-read'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { mostOfPlan } from '../canvas/facts'
import { studioProjectPath } from '../paths'
import { lastTry } from '../reshape/last-values'
import { queryOf } from '../try/place'
import { PlanBox, PlanOnCard } from '../try/Plan'
import { Answers, bestLine, ScoredOutput, ScoresOnCard } from '../try/Scores'
import { fieldsOfStep } from '../try/steps'
import { classesNow, givesScores, lastScoresOf, scoresOf } from './last-scores'

export interface ScoredHere {
  client: StudioClient
  projectId: string
  model: PackageModel
  workflow: string | undefined
  picture: Picture
}

/** For `WorkflowCanvas`. Undefined: nothing. */
export function useScoreMarks({ client, projectId, model, workflow, picture }: ScoredHere): StepMarks | undefined {
  const { t } = useTranslation()
  const { slug, orgId } = useCurrentOrg()
  const isOn = useGap('flw', orgId)
  const wanted = isOn && workflow !== undefined && givesScores(picture) ? workflow : null
  // The package changes with each edit, and what the try did does not. A try that cannot be read is no reason to disturb who edits: the picture says what it says without one
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const read = useCallback((signal: AbortSignal) => lastTry(client, { orgId, projectId }, wanted!, model, signal), [client, orgId, projectId, wanted])
  const { value: last } = useRead(wanted === null ? null : read)
  const scores = useMemo(() => last && lastScoresOf(last), [last])
  return useMemo(() => {
    if (!isOn || workflow === undefined) return undefined
    const of = (step: PictureStep) => scores && scoresOf(step, scores)
    return {
      wordOf: (step) => {
        const scored = of(step)
        return scored && bestLine(t, scored)
      },
      cameTo: (step, what) => {
        const scored = of(step)
        if (step.known === 'plan') return <PlanOnCard step={scored ?? null} most={mostOfPlan(t, step)} goal={textOf(step.value.goal)} what={what} />
        return scored && <ScoresOnCard scored={scored} step={classesNow(step)} what={what} />
      },
      about: (step) => {
        const scored = of(step)
        // the answers of `improve` are the ones of its agent
        const { output } = fieldsOfStep(model, { step: null, agent: typeof step.value.agent === 'string' ? step.value.agent : null })
        return (
          <>
            {scored && (
              <section aria-label={t('studio.classes.last.title')} className="flex min-w-0 flex-col gap-2 rounded-md border border-border p-3" data-last-scores={scored.kind}>
                <h4 className="text-label-sm font-medium">{t('studio.classes.last.title')}</h4>
                <p className="text-label-sm text-secondary">
                  {t('studio.classes.last.from', { time: formatDateTime(scores!.startedAt) })}{' '}
                  <ShellLink href={studioProjectPath(slug, projectId, 'try', queryOf({ open: scores!.tryId }))} className={LINK} data-to-last-try="">{t('studio.reshape.openTry')}</ShellLink>
                </p>
                {scored.plan
                  ? <PlanBox step={scored} />
                  : <><Answers answers={scored.answers ?? []} fields={output} /><ScoredOutput step={scored} inPackage={classesNow(step)} fields={output} /></>}
              </section>
            )}
            {step.known === 'classify' && step.id !== '' && (
              <p><ShellLink href={studioProjectPath(slug, projectId, 'tests', { page: 'scores', workflow, step: step.id })} className={LINK} data-scores-right="">{t('studio.classes.title')}</ShellLink></p>
            )}
          </>
        )
      },
    }
  }, [isOn, slug, projectId, workflow, model, scores, t])
}

/** What several parts of Studio say about the same steps. */
export function useJoinedMarks(first: StepMarks | undefined, second: StepMarks | undefined): StepMarks | undefined {
  return useMemo(() => {
    if (!first || !second) return first ?? second
    const together = (one: ReactNode, other: ReactNode): ReactNode => (one && other ? <>{one}{other}</> : one || other)
    return {
      wordOf: (step) => [first.wordOf(step), second.wordOf(step)].filter((word) => word !== null).join(' · ') || null,
      cameTo: (step, what) => first.cameTo?.(step, what) || second.cameTo?.(step, what) || null,
      about: (step) => together(first.about(step), second.about(step)),
    }
  }, [first, second])
}
