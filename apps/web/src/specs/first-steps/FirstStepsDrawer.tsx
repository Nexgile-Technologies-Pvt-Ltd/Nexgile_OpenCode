/**
 * HLP-1: the drawer with the six steps to the first change that is built, beside every page of a project until they are done.
 *
 * - Beside the page from 1280 px, over it below that, and the whole window on a phone, like the agent's drawer. Escape closes it.
 * - Which steps are done comes from the server (`use-first-steps.ts`); the words, the next step and where each leads are in
 *   `first-steps.ts`. A step that somebody finished gets its tick, which a screen reader says once; one that is undone loses it silently.
 * - The step that connected the code says how much of it is read (HLP-4).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, CircleCheck, X } from 'lucide-react'
import type { ProjectFirstStep, ProjectFirstSteps, SpecProjectDetail } from '@nexgile/platform-client'
import { formatList } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useFlag, useFlagOffByDefault } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellPath } from '../../shell/router'
import { CodeReadList, CodeReadLoading } from '../code/CodeReadState'
import { useCodeReads } from '../code/use-code-reads'
import { ShellLink } from '../components/parts'
import type { PlaceId } from '../components/project-places'
import { useProjectPlaces } from '../components/use-project-places'
import { NewChecksOffer } from '../differences/ChecksOffer'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { KNOWLEDGE_RECORDINGS_FLAG } from '../knowledge/recordings-model'
import { projectPath, projectSettingsPath } from '../paths'
import { projectAllows } from '../permissions'
import { START_SAYS, START_TITLE } from '../recovery/start-words'
import { doneOf, FIRST_STEP_GROUPS, FIRST_STEP_WORDS, firstStepTitle, isAllDone, newlyDone, nextOf, waysOn } from './first-steps'
import { FIRST_STEPS_ID, type FirstSteps } from './use-first-steps'
import './first-steps.css'

export interface FirstStepsDrawerProps {
  org: CurrentOrg
  project: SpecProjectDetail
  steps: FirstSteps
  client?: SpecsClient
}

export function FirstStepsDrawer({ org, project, steps, client = platform }: FirstStepsDrawerProps) {
  const { places } = useProjectPlaces(project)
  const path = useShellPath()
  // the home and the page that connects it ask themselves (DFT-6)
  const hasOffer = [projectPath(org.slug, project.key), projectSettingsPath(org.slug, project.key, 'repositories')].includes(path)
  const isCodeThere = steps.now?.steps.some((one) => one.step === 'code' && one.done) ?? false
  const pathOf = (id: PlaceId) => places.find((place) => place.id === id)?.path(org.slug, project) ?? null
  // WHL-6: a product that exists is written down in one go; what an old system does is asked on that page too
  const whole = isCodeThere && projectAllows(project, 'document.edit') ? pathOf('wholeProduct') : null
  const oldSystem = pathOf('recovery')
  const takesRecordings = useFlagOffByDefault(KNOWLEDGE_RECORDINGS_FLAG, org.orgId) === 'on'
  const usesAi = useFlag('cloud.ai', org.orgId)
  const code = useCodeReads(isCodeThere ? { client, orgId: org.orgId, orgSlug: org.slug, projectId: project.id, projectKey: project.key } : null)
  return (
    <FirstStepsView
      steps={steps}
      mayConnect={projectAllows(project, 'repositories.manage')}
      takesRecordings={takesRecordings}
      ways={waysOn({ orgSlug: org.slug, projectKey: project.key, mayAddPeople: !org.personal && projectAllows(project, 'members.manage'), usesAi })}
      wholeHref={whole && !path.startsWith(whole) ? whole : null}
      oldSystemHref={usesAi && oldSystem && !path.startsWith(oldSystem) ? oldSystem : null}
      code={
        <>
          {code.reads && (code.state.code ? <CodeReadList repositories={code.state.code.repositories} reads={code.reads} /> : code.state.status !== 'failed' && <CodeReadLoading />)}
          {isCodeThere && !hasOffer && <div className="mt-3 text-foreground"><NewChecksOffer client={client} org={org} project={project} at="start" level={3} /></div>}
        </>
      }
    />
  )
}

export interface FirstStepsViewProps {
  steps: FirstSteps
  mayConnect: boolean
  /** The organisation takes recordings of meetings as knowledge. */
  takesRecordings: boolean
  ways: ReturnType<typeof waysOn>
  /** WHL-6: where the whole product is written down; null: there is no code to read yet, or the person is there. */
  wholeHref?: string | null
  /** Null: the person has no way for old systems here, or is on it. */
  oldSystemHref: string | null
  /** How much of the connected code is read. */
  code: ReactNode
}

export function FirstStepsView({ steps, mayConnect, takesRecordings, ways, wholeHref = null, oldSystemHref, code }: FirstStepsViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { now, isFailed } = steps
  const said = useSaid(now, takesRecordings, steps.isNew)
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    steps.close()
  }
  return (
    <aside id={FIRST_STEPS_ID} aria-labelledby={`${id}-title`} className="first-steps" onKeyDown={onKeyDown} data-first-steps={now ? doneOf(now.steps) : ''} data-print-hide="">
      <header className="first-steps-bar">
        <h2 id={`${id}-title`} tabIndex={-1} data-first-steps-title="">{t('specs.menu.place.getStarted')}</h2>
        <button type="button" onClick={steps.close} aria-label={t('specs.firstSteps.close')} title={t('specs.firstSteps.close')} data-first-steps-close=""><X aria-hidden="true" /></button>
      </header>
      <div className="first-steps-body">
        {isFailed && (
          <p className="first-steps-failed" role="alert" data-first-steps-failed="">
            {t(now ? 'specs.firstSteps.failedOld' : 'specs.firstSteps.failed')}{' '}
            <button type="button" onClick={steps.retry}>{t('specs.firstSteps.retry')}</button>
          </p>
        )}
        {now === null ? !isFailed && <Waiting /> : isAllDone(now.steps) ? <Built ways={ways} /> : <Steps now={now} isNew={steps.isNew} mayConnect={mayConnect} takesRecordings={takesRecordings} code={code} onGo={steps.goOn} />}
        {wholeHref && now !== null && !isAllDone(now.steps) && (
          <ShellLink href={wholeHref} className="first-steps-old" data-first-steps-whole="">
            <strong>{t(START_TITLE)}</strong>
            <span>{t(START_SAYS)}</span>
          </ShellLink>
        )}
        {oldSystemHref && now !== null && !isAllDone(now.steps) && (
          // whoever goes this way has another first step: two lists of what is next would stand side by side
          <ShellLink href={oldSystemHref} className="first-steps-old" onClick={steps.leave} data-first-steps-old="">
            <strong>{t('specs.firstSteps.oldSystem')}</strong>
            <span>{t('specs.firstSteps.oldSystemSays')}</span>
          </ShellLink>
        )}
      </div>
      <p className="sr-only" role="status" data-first-steps-said="">{said}</p>
    </aside>
  )
}

/** What a screen reader hears: the steps that were open when the drawer read them before and are done now. */
function useSaid(now: ProjectFirstSteps | null, takesRecordings: boolean, isNew: boolean): string {
  const { t } = useTranslation()
  const [said, setSaid] = useState('')
  const before = useRef<ProjectFirstSteps | null>(null)
  useEffect(() => {
    if (!now) return
    const done = before.current ? newlyDone(before.current.steps, now.steps) : []
    before.current = now
    if (done.length === 0) return
    const names = formatList(done.map((step) => t(firstStepTitle(step, takesRecordings))))
    const next = nextOf(now.steps, isNew)
    setSaid(next ? t('specs.firstSteps.saidDone', { steps: names, next: t(firstStepTitle(next, takesRecordings)) }) : t('specs.firstSteps.saidAll', { steps: names }))
  }, [now, takesRecordings, isNew, t])
  return said
}

function Steps({ now, isNew, mayConnect, takesRecordings, code, onGo }: { now: ProjectFirstSteps; isNew: boolean; mayConnect: boolean; takesRecordings: boolean; code: ReactNode; onGo: FirstSteps['goOn'] }) {
  const { t } = useTranslation()
  const id = useId()
  const [done, total, next] = [doneOf(now.steps), now.steps.length, nextOf(now.steps, isNew)]
  const count = t('specs.firstSteps.count', { done, total })
  const isDone = (step: ProjectFirstStep) => now.steps.some((one) => one.step === step && one.done)
  return (
    <>
      <div className="flex flex-col gap-2">
        <h3 id={`${id}-heading`} className="text-lg font-semibold tracking-tight">{t('specs.firstSteps.title')}</h3>
        <div className="flex items-center gap-3">
          <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-foreground/10" role="progressbar" aria-labelledby={`${id}-heading`} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={count}>
            <div className="h-full rounded-full bg-accent" style={{ width: `${(done / total) * 100}%` }} />
          </div>
          <span aria-hidden="true" className="shrink-0 text-label-sm text-secondary tabular-nums" data-first-steps-count="">{count}</span>
        </div>
        {next && <p className="text-label-sm text-secondary" data-first-steps-next={next}>{t('specs.firstSteps.next', { step: t(firstStepTitle(next, takesRecordings)) })}</p>}
      </div>
      {FIRST_STEP_GROUPS.map((group) => (
        <section key={group.id} aria-labelledby={`${id}-${group.id}`} className="flex flex-col gap-1">
          <h4 id={`${id}-${group.id}`} className="text-label-sm font-semibold text-secondary">{t(group.title)}</h4>
          <ol className="flex flex-col">
            {group.steps.map((step) => (
              <Step key={step} step={step} name={t(firstStepTitle(step, takesRecordings))} isDone={isDone(step)} isNext={step === next} isAsked={step === 'code' && !mayConnect} onGo={onGo}>
                {!isDone(step)
                  ? step === 'code' && !mayConnect
                    ? now.connectors.length > 0 ? t('specs.firstSteps.codeAsk', { names: formatList(now.connectors, { type: 'disjunction' }) }) : t('specs.firstSteps.codeAskNobody')
                    : t(FIRST_STEP_WORDS[step].open)
                  : step === 'documents' ? t('specs.firstSteps.files', { count: now.files })
                  : step === 'code' ? code
                  : null}
              </Step>
            ))}
          </ol>
        </section>
      ))}
    </>
  )
}

/** `isAsked`: another person has to do it. */
function Step({ step, name, isDone, isNext, isAsked, onGo, children }: { step: ProjectFirstStep; name: string; isDone: boolean; isNext: boolean; isAsked: boolean; onGo: FirstSteps['goOn']; children: ReactNode }) {
  const { t } = useTranslation()
  const Button = isNext ? PrimaryButton : SecondaryButton
  const words = t(isNext ? 'specs.firstSteps.goOn' : 'specs.firstSteps.open')
  return (
    <li className="first-step" aria-current={isNext ? 'step' : undefined} data-first-step={step} data-done={isDone}>
      {isDone ? <CircleCheck aria-hidden="true" className="text-accent" /> : <span aria-hidden="true" className="first-step-open" />}
      <div className="min-w-0 flex-1">
        <p className={isDone ? 'text-secondary' : 'font-semibold'}>
          <span className="sr-only">{t(isDone ? 'specs.firstSteps.isDone' : 'specs.firstSteps.isOpen')}: </span>
          {name}
        </p>
        {children && <div className="text-label-sm text-secondary">{children}</div>}
      </div>
      {!isDone && !isAsked && <Button onClick={(event) => onGo(step, event.currentTarget)} aria-label={`${words}: ${name}`} data-first-step-go="">{words}</Button>}
    </li>
  )
}

function Built({ ways }: { ways: FirstStepsViewProps['ways'] }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4" data-first-steps-built="">
      <div className="flex flex-col gap-2">
        <CircleCheck aria-hidden="true" className="size-7 text-accent" strokeWidth={1.5} />
        <h3 className="text-lg font-semibold tracking-tight">{t('specs.firstSteps.built')}</h3>
        <p className="text-label text-secondary">{t('specs.firstSteps.builtSays')}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {ways.map((way) => (
          <li key={way.id}>
            <ShellLink href={way.href} className="first-steps-way" data-first-steps-way={way.id}>
              <span className="min-w-0 flex-1"><strong>{t(way.title)}</strong><span>{t(way.says)}</span></span>
              <ArrowRight aria-hidden="true" className="rtl:rotate-180" />
            </ShellLink>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Before the first answer: the room of the steps. */
function Waiting() {
  const { t } = useTranslation()
  return (
    <div className="flex flex-col gap-4" role="status" data-first-steps-waiting="">
      <span className="sr-only">{t('specs.firstSteps.waiting')}</span>
      {Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden="true" className="first-steps-wait" />)}
    </div>
  )
}
