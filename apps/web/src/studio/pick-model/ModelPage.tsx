/**
 * Studio proposes a model for an agent of the draft (BLD-2, docs/agents/models.md#studio-proposes-one): how hard its work is and why, the proposal beside a cheaper model and a stronger
 * one, and what goes into the draft. It is a page of the step Procedure, behind the switch `studio.gaps.mdl`. It asks no model and runs no test before somebody presses, and nothing but
 * the button of a card changes the draft.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft } from 'lucide-react'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import type { TaskLevel } from '@nexgile/agent-spec/pick-model'
import { filePath } from '@nexgile/agent-spec/schema'
import { START_RULES } from '@nexgile/agent-spec/test-report'
import type { StudioModelChoice } from '@nexgile/platform-client'
import { formatDollars, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { LoadingRows } from '../../shell/LoadingState'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, Problem, SCROLLS } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { AGAIN_MS, useAgain } from '../improve/use-change'
import { FIELD, Labelled } from '../judges/parts'
import { CARD, PAGE_STACK, SECTION_TITLE } from '../layout'
import { useOnce } from '../once'
import { studioProjectPath, studioRuntimesPath } from '../paths'
import type { ProjectViewProps } from '../project/views'
import { useNameInTitle } from '../project/title'
import { useStep } from '../release/parts'
import { useKeptFresh } from '../tests/use-kept'
import { Cards } from './Cards'
import { IntoDraft } from './IntoDraft'
import { isInDraft, type Take, takeOf } from './into'
import { Chip, Refused } from './parts'
import { modelPath, type ModelPlace } from './place'
import { Why } from './Why'
import { LEVELS, pickProblem, reasonWords } from './words'

type Place = StudioModelChoice['places'][number]
const keyOf = ({ runtimeId, area }: Pick<Place, 'runtimeId' | 'area'>): string => `${runtimeId}/${area}`

/** The tests cost what the same number of runs costs, as far as somebody knows the prices. */
function costOfTry({ picked, tests }: StudioModelChoice): number | null {
  const each = picked.map(({ costOf1000 }) => costOf1000?.usd ?? null)
  return each.includes(null) ? null : each.reduce<number>((sum, usd) => sum + (usd! / 1_000) * tests * START_RULES.runs, 0)
}

/** Why nothing can be proposed here, with the way on. */
function NothingHere({ choice, orgSlug }: { choice: StudioModelChoice; orgSlug: string }) {
  const { t } = useTranslation()
  if (choice.place && choice.models > 0) return <div className={CARD} data-pick-nothing="left"><p>{t('studio.pick.nothing.left', { area: choice.place.area })}</p></div>
  return (
    <div className={CARD} data-pick-nothing={choice.place ? 'models' : 'place'}>
      <h3 className={SECTION_TITLE}>{t(choice.place ? 'studio.pick.nothing.noModels' : 'studio.pick.nothing.noPlace', { area: choice.place?.area ?? '' })}</h3>
      <p>{t(choice.place ? 'studio.pick.nothing.noModelsAbout' : 'studio.pick.nothing.noPlaceAbout')}</p>
      <p><ShellLink href={studioRuntimesPath(orgSlug)} className={LINK} data-to-runtimes="">{t('studio.releases.run.toRuntimes')}</ShellLink></p>
    </div>
  )
}

/** Runs the tests with each of the models that are shown, or says why it cannot. */
function TryThem({ choice, at, busy, testsHref, onTry, onStop }: { choice: StudioModelChoice; at: Place; busy: string | null; testsHref: string; onTry(): void; onStop(setId: string): void }) {
  const { t } = useTranslation()
  const { picked, tests, lastTry } = choice
  if (lastTry?.isOpen) {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" data-try-open={lastTry.id}>
        <p role="status" dir="auto" className="min-w-0 wrap-anywhere">{t('studio.pick.try.open', { count: lastTry.models.length, number: formatNumber(lastTry.models.length), runtime: lastTry.runtime, area: lastTry.area })}</p>
        <SecondaryButton onClick={() => onStop(lastTry.id)} disabled={busy !== null} data-stop-try="">{t('studio.releases.run.stop')}</SecondaryButton>
      </div>
    )
  }
  if (tests === 0) return <p data-try-not="tests">{t('studio.pick.tests.none')} <ShellLink href={testsHref} className={LINK}>{t('studio.pick.tests.toTests')}</ShellLink></p>
  if (!at.isThere) return <p data-try-not="away">{t('studio.releases.run.away')}</p>
  if (!at.takesTests) return <p dir="auto" className="wrap-anywhere" data-try-not="settings">{t('studio.pick.try.notTaken', { area: at.area })}</p>
  const usd = costOfTry(choice)
  const values = { count: tests, number: formatNumber(tests), times: formatNumber(START_RULES.runs), area: at.area, usd: usd === null ? '' : formatDollars(usd) }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
      <SecondaryButton onClick={onTry} disabled={busy !== null} data-try-them={picked.length}>{t(picked.length === 1 ? 'studio.pick.try.one' : picked.length === 2 ? 'studio.pick.try.both' : 'studio.pick.try.three')}</SecondaryButton>
      <p dir="auto" className="min-w-0 flex-1 basis-64 text-label-sm text-secondary wrap-anywhere" data-try-cost={usd ?? 'unknown'}>{t('studio.pick.try.about', values)} {t(usd === null ? 'studio.pick.try.noPrice' : 'studio.pick.try.costs', values)}</p>
    </div>
  )
}

type ModelPageProps = Pick<ProjectViewProps, 'project' | 'version' | 'read' | 'mayEdit' | 'onReload' | 'onStep'> & { place: ModelPlace; client?: StudioClient }

export default function ModelPage({ project, version, read, mayEdit, onReload, onStep, place, client = platform }: ModelPageProps) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const choiceOfArea = useId()
  const { model, files } = read.package
  const { agent } = place
  const [runtimeId, area] = [place.at?.runtimeId, place.at?.area]
  const params = useMemo(() => ({ orgId, projectId: project.id, agent }), [orgId, project.id, agent])
  // one whose file has a mistake is there: the service says so, and what to do
  const isGone = !Object.hasOwn(model.agents, agent) && !files.has(filePath('agents', agent))
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new version of the project is a reason to ask again: the agent can be another one
  const ask = useCallback((signal: AbortSignal) => client.call('studio.modelChoice.get', { params, query: { ...(runtimeId && { runtimeId }), ...(area && { area }) } }, { signal }), [client, params, runtimeId, area, version])
  const answer = useKeptFresh(isGone ? null : ask)
  const { value: choice, again } = answer
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the same, and after a try there can be a new one
  const askHints = useCallback((signal: AbortSignal) => client.call('studio.modelChoice.hints', { params: { orgId, projectId: project.id } }, { signal }), [client, orgId, project.id, version])
  const hints = useKeptFresh(choice === null ? null : askHints).value?.hints.filter((hint) => hint.agent.id !== agent) ?? []
  const isAtWork = choice !== null && (choice.lastTry?.isOpen === true || choice.asked?.state === 'waiting' || choice.asked?.state === 'running')
  // the service reads the whole package for each look, so this page asks less often than others
  useAgain(isAtWork, again, AGAIN_MS * 2)

  const title = choice?.agent.title ?? model.agents[agent]?.title ?? agent
  useNameInTitle(title)
  /** What the person just did, for them to read and for a screen reader to say. */
  const [done, setDone] = useState<{ words: string; version?: number } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  // whoever came here with a button that is gone now goes on at the heading, and so does whoever pressed one that a card has no more
  const isShown = choice !== null || isGone
  useEffect(() => { if (isShown && isFocusLost()) heading.current?.focus({ preventScroll: true }) }, [isShown, done])

  const once = useOnce()
  const refresh = useCallback(() => {
    again()
    void onReload()
  }, [again, onReload])
  const doing = useStep(refresh, pickProblem)
  const at = choice?.place ? (choice.places.find((one) => keyOf(one) === keyOf(choice.place!)) ?? null) : null
  const now = choice && at && { version: choice.version, runtimeId: at.runtimeId, area: at.area }

  const askModel = () => void doing.run('ask', async () => {
    setDone(null)
    await once(['ask', now], (idempotencyKey) => client.call('studio.modelChoice.ask', { params, body: now! }, { idempotencyKey }))
    again()
  })
  const tryThem = () => void doing.run('try', async () => {
    setDone(null)
    const body = { ...now!, roles: choice!.picked.map(({ role }) => role) }
    await once(['try', body], (idempotencyKey) => client.call('studio.modelChoice.try', { params, body }, { idempotencyKey }))
    again()
  })
  const stop = (setId: string) => void doing.run('stop', async () => {
    await client.call('studio.modelChoice.stop', { params: { ...params, setId } })
    again()
    setDone({ words: t('studio.releases.run.done.stopped') })
  })
  const take = ({ role, reserve, isKept }: Take) => void doing.run('take', async () => {
    setDone(null)
    // a reserve that somebody wrote is not this page's to write again, and the area need not have it
    const body = { ...now!, role, reserve: isKept ? null : reserve }
    const { version: made } = await once(['take', body], (idempotencyKey) => client.call('studio.modelChoice.take', { params, body }, { idempotencyKey }))
    await onReload()
    again()
    onStep?.()
    setDone({ words: t('studio.pick.did.taken', { title, role, version: made.version }), version: made.version })
  })

  const level = choice && LEVELS[choice.level.level as TaskLevel]
  const writes = (picked: StudioModelChoice['picked'][number]) => {
    const one = takeOf(choice!, picked, model)
    return { ...one, isNow: isInDraft(one, agent, model) }
  }
  const testsHref = studioProjectPath(slug, project.id, 'tests')
  return (
    <div className={SCROLLS} data-keeps-place="page" data-model-page={agent} data-ready={isShown ? '' : undefined}>
      <div className={PAGE_STACK}>
        <p>
          <ShellLink href={studioProjectPath(slug, project.id, 'picture', { thing: isGone ? null : `agents/${agent}` })} className={`${LINK} inline-flex items-center gap-1.5 rounded-lg py-1`} data-pick-back="">
            <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('studio.pick.back')}
          </ShellLink>
        </p>
        <div role="status" className="rounded-md bg-fill-selected px-3 py-2 text-label-sm empty:sr-only" data-pick-done="">
          {done && (
            <p dir="auto" className="wrap-anywhere">
              {done.words}{done.version !== undefined && done.version > 1 && <> <ShellLink href={studioProjectPath(slug, project.id, 'versions', { from: String(done.version - 1), to: String(done.version) })} className={LINK} data-what-changed="">{t('studio.pick.did.look')}</ShellLink></>}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <h2 ref={heading} tabIndex={-1} dir="auto" className={`${SECTION_TITLE} min-w-0`}>{t('studio.pick.title', { title })}</h2>
          {level && <Chip look="info" name="level">{t(level)}</Chip>}
          {choice && <p className="min-w-0 basis-full text-secondary sm:basis-auto sm:flex-1" data-reasons={choice.level.reasons.map(({ reason }) => reason).join(' ')}>{reasonWords(t, choice)}</p>}
        </div>
        {isGone && <Notice tone="info"><span data-agent-gone="">{t('studio.pick.gone')}</span></Notice>}
        {answer.error !== null && (pickProblem(t, answer.error).isRefusal
          ? <><Refused error={answer.error} /><p><SecondaryButton onClick={again}>{t('common.retry')}</SecondaryButton></p></>
          : <Problem error={answer.error} onRetry={again} />)}
        {!choice && !isGone && answer.error === null && <div className={CARD}><LoadingRows label={t('studio.pick.reading')} /></div>}
        <Refused error={doing.error} />
        {choice && choice.places.length > 1 && (
          <div className="max-w-md">
            <Labelled id={choiceOfArea} label={t('studio.pick.where')}>
              <select id={choiceOfArea} value={choice.place ? keyOf(choice.place) : ''} className={`${FIELD} h-9 w-full`} data-pick-where=""
                onChange={(event) => { const to = choice.places.find((one) => keyOf(one) === event.target.value); if (to) navigateShell(modelPath(slug, project.id, agent, to), { replace: true }) }}
              >
                {choice.places.map((one) => <option key={keyOf(one)} value={keyOf(one)}>{t(one.isThere ? 'studio.releases.run.place' : 'studio.releases.run.placeAway', { runtime: one.name, area: one.area })}</option>)}
              </select>
            </Labelled>
          </div>
        )}
        {at && choice!.models > 0 && !at.tellsFacts && <Notice tone="info"><span dir="auto" className="wrap-anywhere" data-only-names="">{t('studio.pick.onlyNames', { area: at.area })}</span></Notice>}
        {choice && choice.picked.length === 0 && <NothingHere choice={choice} orgSlug={slug} />}
        {choice && at && choice.picked.length > 0 && (
          <>
            <Cards choice={choice} takeOf={writes} mayEdit={mayEdit} busy={doing.busy} onTake={take} />
            {mayEdit
              ? <TryThem choice={choice} at={at} busy={doing.busy} testsHref={testsHref} onTry={tryThem} onStop={stop} />
              : <p className="text-secondary" data-only-look="">{t('studio.pick.onlyLook')}</p>}
          </>
        )}
        {choice && at && (
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <Why choice={choice} testsHref={testsHref} busy={doing.busy} onAsk={mayEdit && at.isThere && at.takesQuestions ? askModel : null} />
            {choice.picked.length > 0 && <IntoDraft choice={choice} take={writes(choice.picked[0]!)} hints={hints} hrefOf={(id) => modelPath(slug, project.id, id, choice.place)} />}
          </div>
        )}
      </div>
    </div>
  )
}
