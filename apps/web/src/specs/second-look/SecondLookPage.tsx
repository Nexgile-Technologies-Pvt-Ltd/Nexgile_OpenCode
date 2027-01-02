/**
 * RUL-6, `/o/:orgSlug/specs/:projectKey/features/:name/second-look`: the rules an agent writes when it reads the code of a
 * feature once more without seeing the document, beside the rules the document has (docs/specs/second-look.md).
 *
 * - What the two say differently comes first, then what only one of them has. What both say is closed.
 * - Nothing here changes the document. **Take over** makes suggestions there; **Ask which is right** makes an open point.
 *   A rule that a person confirmed offers only the second one.
 * - Everyone who reads the project's documents reads the page; who suggests changes in the feature presses its buttons.
 *
 * While the agent reads, the page asks again every few seconds: not every step is a project event.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ScanSearch } from 'lucide-react'
import type { ModelWord, ProjectDocumentSummary, SecondLook, SecondLookResult, SpecProjectDetail, TakeSecondLookBody } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatDate, formatList, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useJobInLine } from '../../cloud/line/JobInLine'
import { useLoaded } from '../../settings/components/use-loaded'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { JobTrouble } from '../agent/JobTrouble'
import { costWords } from '../agent/model'
import { useWhoCan } from '../components/only-read'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { shortSha } from '../design-docs/links-model'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { mayChooseModel } from '../model-words/model-words'
import { useModelWords } from '../model-words/use-model-words'
import { WithProject } from '../pages/WithProject'
import { featurePath } from '../paths'
import { docCalled, MOST_NAME } from '../product-docs/project-doc'
import { WorkWord } from '../recovery/WorkModel'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { alsoOf, failedKey, foundAgain, GROUP_WORDS, groupsOf, lookProblem, takesTogether } from './model'
import { PairRow, type LookPlace, type PairActions } from './PairRow'

const AT_WORK_MS = 4_000

export interface SecondLookViewProps extends PairActions {
  look: SecondLook
  place: LookPlace
  onStart(): void
  onStop(): void
  /** TIM-3: how strong the model is, beside the button that starts. */
  choice?: ReactNode
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function SecondLookView({ look, place, busy, onTake, onStart, onStop, choice = null }: SecondLookViewProps) {
  const { t, i18n } = useTranslation()
  const who = useWhoCan()
  const locale = i18n.language || 'en'
  const { state, result, mayStart, mayStop } = look
  const waits = useJobInLine({ projectId: place.projectId, jobId: state === 'reading' ? look.jobId : null })
  if (state === 'none' && !result) {
    return (
      <ProjectEmpty icon={ScanSearch} data-look-none="">
        <h2 className="text-label-lg font-semibold">{t('specs.secondLook.none')}</h2>
        <p className="max-w-xl text-label-sm text-foreground/70">{who(mayStart ? 'specs.secondLook.noneHow' : 'specs.secondLook.noneReader')}</p>
        {mayStart && choice}
        {mayStart && <PrimaryButton disabled={busy} onClick={onStart} data-look-start="">{t('specs.secondLook.start')}</PrimaryButton>}
      </ProjectEmpty>
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-6" data-look={state}>
      <section className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} aria-label={t('specs.secondLook.result')}>
        {waits.card}
        {waits.live}
        {state !== 'done' && (!waits.card || result) && (
          <div className="flex min-w-0 flex-col gap-1.5" role="status">
            {!waits.card && <p className="min-w-0 text-label wrap-anywhere">{state === 'reading' ? t('specs.secondLook.run.reading') : <>{t('specs.secondLook.run.failed')} {t(failedKey(look.errorCode))}</>}</p>}
            {result && <p className="text-label-sm text-foreground/70">{t('specs.secondLook.run.before')}</p>}
          </div>
        )}
        {state === 'failed' && look.startedAt && <JobTrouble projectId={place.projectId} errorCode={look.errorCode} at={look.startedAt} />}
        {result && <Found result={result} by={state === 'done' ? look.startedBy : null} locale={locale} />}
        {look.costUsd > 0 && <p className="text-label-sm text-foreground/70" data-look-cost={look.costUsd}>{t('specs.secondLook.cost', { cost: costWords(look.costUsd, locale) })}</p>}
        {look.approved && result && <p className="text-label-sm" data-look-approved="">{t('specs.secondLook.approved')}</p>}
        {(mayStart || (mayStop && !waits.card)) && (
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {mayStart && choice}
            {mayStop && !waits.card && <SecondaryButton disabled={busy} onClick={onStop} data-look-stop="">{t('specs.secondLook.stop')}</SecondaryButton>}
            {mayStart && <SecondaryButton disabled={busy} onClick={onStart} data-look-start="">{t('specs.secondLook.again')}</SecondaryButton>}
          </div>
        )}
      </section>
      {result &&
        groupsOf(result.pairs).map(({ group, pairs }) => {
          const together = group === 'more' ? takesTogether(pairs) : []
          return (
            <Rules key={group} name={group} title={t(GROUP_WORDS[group].title)} count={formatNumber(pairs.length, { locale })} help={GROUP_WORDS[group].help && t(GROUP_WORDS[group].help)} closed={group === 'same'}>
              {together.length > 1 && (
                <div>
                  <PrimaryButton disabled={busy} onClick={() => onTake('suggestion', together)} data-look-take-all={together.length}>{t('specs.secondLook.take.all', { count: together.length, number: formatNumber(together.length, { locale }) })}</PrimaryButton>
                </div>
              )}
              <ul role="list" className={`${SPECS_PANEL} divide-y divide-border`} aria-label={t(GROUP_WORDS[group].title)}>
                {pairs.map((p) => <PairRow key={p.n} pair={p} also={alsoOf(result.pairs, p)} place={place} busy={busy} onTake={onTake} />)}
              </ul>
            </Rules>
          )
        })}
    </div>
  )
}

/** When and what was read, and how much of the document was found again. */
function Found({ result, by, locale }: { result: SecondLookResult; by: string | null; locale: string }) {
  const { t } = useTranslation()
  const date = formatDate(result.at, { locale })
  const { found, of } = foundAgain(result.pairs)
  const quiet = found === of && result.pairs.every((p) => p.first && p.difference === null)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="min-w-0 text-label font-semibold wrap-anywhere" data-look-found={`${found}/${of}`}>
        {of === 0 ? t('specs.secondLook.found.nothing') : t('specs.secondLook.found.again', { count: of, number: formatNumber(of, { locale }), found: formatNumber(found, { locale }) })}
        {of > 0 && quiet && ` ${t('specs.secondLook.found.same')}`}
      </p>
      <p className="min-w-0 text-label-sm text-foreground/70 wrap-anywhere">
        {by ? t('specs.secondLook.readBy', { date, name: by }) : t('specs.secondLook.readOn', { date })} {t('specs.secondLook.at', { repository: result.repository, commit: shortSha(result.commit) })}
        {result.model && <span data-look-model={result.model}> {t('specs.secondLook.byModel', { model: result.model })}</span>}
      </p>
      {result.otherRepositories.length > 0 && <p className="min-w-0 text-label-sm wrap-anywhere" data-look-others={result.otherRepositories.length}>{t('specs.secondLook.others', { names: formatList(result.otherRepositories, { locale }) })}</p>}
      {result.left > 0 && <p className="text-label-sm" data-look-left={result.left}>{t('specs.secondLook.left', { count: result.left, number: formatNumber(result.left, { locale }) })}</p>}
    </div>
  )
}

function Rules({ name, title, count, help, closed, children }: { name: string; title: string; count: string; help: string | null; closed: boolean; children: ReactNode }) {
  const id = useId()
  const heading = <h2 id={id} className="inline text-label-lg font-semibold">{title} <span className="font-normal text-foreground/70">({count})</span></h2>
  const list = <>{help && <p className="max-w-3xl text-label-sm text-foreground/70">{help}</p>}{children}</>
  if (!closed) return <section className="flex min-w-0 flex-col gap-2" aria-labelledby={id} data-look-group={name}>{heading}{list}</section>
  return (
    <details className="min-w-0" data-look-group={name}>
      <summary className="w-fit cursor-pointer rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{heading}</summary>
      <div className="mt-2 flex min-w-0 flex-col gap-2">{list}</div>
    </details>
  )
}

function SecondLookOf({ org, project, feature, client }: { org: CurrentOrg; project: SpecProjectDetail; feature: ProjectDocumentSummary; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const params = useMemo(() => ({ orgId: org.orgId, documentId: feature.id }), [org.orgId, feature.id])
  const [look, setLook] = useState<SecondLook | null>(null)
  const [unread, setUnread] = useState<SpecsProblem | null>(null)
  const [refused, setRefused] = useState<SpecsProblem | null>(null)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  // TIM-3: how strong the model is that reads
  const words = useModelWords(client, org.orgId, useSetFlag('specs.full_depth', org.orgId) ? project.id : null, 'agent')
  const [model, setModel] = useState<ModelWord>('recommended')
  const round = useRef(0)
  const box = useRef<HTMLDivElement>(null)
  /** The rule whose button was pressed: the button goes away with the answer, and the focus stays at the rule. */
  const pressed = useRef<number | null>(null)

  const read = useCallback(async () => {
    const mine = ++round.current
    try {
      const answer = await client.call('specs.secondLook.get', { params })
      if (mine !== round.current) return
      setLook(answer)
      setUnread(null)
    } catch (error) {
      if (mine === round.current) setUnread(lookProblem(error))
    }
  }, [client, params])
  useEffect(() => {
    void read()
    return () => {
      // an answer after the page is left is nobody's
      round.current += 1
    }
  }, [read])
  const readAgain = useCallback(() => void read(), [read])
  useProjectEvents(org.orgId, project.id, readAgain)
  const reading = look?.state === 'reading'
  useEffect(() => {
    if (!reading) return
    const timer = setInterval(readAgain, AT_WORK_MS)
    return () => clearInterval(timer)
  }, [reading, readAgain])
  useEffect(() => {
    const n = pressed.current
    if (busy || n === null) return
    pressed.current = null
    if (isFocusLost()) box.current?.querySelector<HTMLElement>(`[data-look-rule="${n}"]`)?.focus()
  }, [busy])

  /** One press at a time; `send` answers the look as it is then, or null to read it again. */
  async function press(send: () => Promise<SecondLook | null>) {
    if (busy) return
    setBusy(true)
    setRefused(null)
    setSaid(null)
    try {
      const now = await send()
      if (now) {
        // a read that started before this answer is older than it
        round.current += 1
        setLook(now)
      } else await read()
    } catch (error) {
      const problem = lookProblem(error)
      setRefused(problem)
      if (problem.stale) await read()
    } finally {
      setBusy(false)
    }
  }
  const take = (as: TakeSecondLookBody['as'], rules: number[]) => {
    const jobId = look?.result?.jobId
    if (!jobId) return
    pressed.current = rules[0] ?? null
    void press(async () => {
      const { taken, left, look: now } = await client.call('specs.secondLook.take', { params, body: { jobId, as, rules } })
      const n = (count: number) => ({ count, number: formatNumber(count, { locale: i18n.language || 'en' }) })
      setSaid([...(taken > 0 ? [as === 'point' ? t('specs.secondLook.ask.done') : t('specs.secondLook.take.done', n(taken))] : []), ...(left > 0 ? [t('specs.secondLook.take.left', n(left))] : [])].join(' '))
      return now
    })
  }

  return (
    <div ref={box} className="flex min-w-0 flex-col gap-4">
      {look && !look.enabled && <p className="rounded-md border border-info/50 bg-info-tint px-3 py-2 text-label-sm" data-look-off="">{t('specs.secondLook.off')}</p>}
      {!look && !unread && <SkeletonRows rows={5} label={t('specs.secondLook.loading')} />}
      {unread && <SpecsProblemNotice problem={unread} onRetry={readAgain} />}
      {refused && <SpecsProblemNotice problem={refused} />}
      <p role="status" data-press-result="" className="rounded-md bg-accent/10 px-3 py-2 text-label-sm wrap-anywhere empty:hidden" data-look-said="">{said ?? ''}</p>
      {look && (
        <SecondLookView
          look={look}
          place={{ orgSlug: org.slug, projectId: project.id, projectKey: project.key, href: featurePath(org.slug, project.key, feature.name) }}
          busy={busy}
          choice={mayChooseModel(words) && <WorkWord words={words} value={model} busy={busy} onChange={setModel} />}
          onTake={take}
          onStart={() => void press(() => client.call('specs.secondLook.start', { params, ...(mayChooseModel(words) ? { body: { model } } : {}) }))}
          onStop={() =>
            void press(async () => {
              if (look.jobId) await client.call('specs.agentJobs.cancel', { params: { orgId: org.orgId, jobId: look.jobId } })
              return null
            })
          }
        />
      )}
    </div>
  )
}

function SecondLookOfName({ org, project, name, client }: { org: CurrentOrg; project: SpecProjectDetail; name: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const { state, reload } = useLoaded(`second-look:${project.id}:${name}`, async () =>
    name.length > MOST_NAME ? null : docCalled((await client.call('specs.projectDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: { kind: 'feature', called: name } })).items, name) ?? null)
  if (state.status === 'ready' && !state.data) return <NotFoundPage />
  const feature = state.status === 'ready' ? state.data : null
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.secondLook.title')}>
      <nav aria-label={t('specs.secondLook.backLabel')}>
        <ShellLink href={featurePath(org.slug, project.key, feature?.name ?? name)} className="text-label-sm text-foreground/70 hover:text-accent">{feature ? <span {...nameProps(feature.title, 160)} dir="auto" /> : t('specs.secondLook.back')}</ShellLink>
      </nav>
      <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.secondLook.intro')}</p>
      {state.status === 'loading' && <SkeletonRows rows={5} label={t('specs.secondLook.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={reload} />}
      {feature && <SecondLookOf org={org} project={project} feature={feature} client={client} />}
    </ProjectFrame>
  )
}

export default function SecondLookPage({ projectKey, name, client = platform }: { projectKey: string; name: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <SecondLookOfName key={`${org.orgId}:${project.id}`} org={org} project={project} name={name} client={client} />} />
}
