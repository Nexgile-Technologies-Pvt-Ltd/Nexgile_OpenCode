/** On the tab Drafts: a repository as the home of the map (USE-9, docs/cloud/company-map-as-code.md). Where it is, how the two stand, what waits on which side, and why nothing goes on. */
import { CircleCheck, GitBranch, GitPullRequest, LoaderCircle, Pause } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapHome, CompanyMapHomeAnswer } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadingStatus } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { useReadAgain } from '../../studio/changes/use-read'
import type { StudioClient } from '../../studio/home-store'
import { CARD, ICON_TILE, SECTION_TITLE } from '../../studio/layout'
import { LINK, Problem } from '../../studio/ontology/parts'
import { mapPath } from '../paths'
import { HomeForm, type HomeFormProps } from './HomeForm'
import { HomeStore, readAgainMs, standingOf, type HomeClient, type Standing } from './home-store'
import { Mistakes } from './mistakes'

const OUT = { target: '_blank', rel: 'noreferrer' } as const
const ICONS = { looking: LoaderCircle, in_step: CircleCheck, apart: GitPullRequest, stopped: Pause } as const satisfies Record<Standing, unknown>
const WORDS = { looking: 'companyMap.home.state.looking', in_step: 'companyMap.home.state.inStep', apart: 'companyMap.home.state.apart', stopped: 'companyMap.home.state.stopped' } as const satisfies Record<Standing, string>

export function HomeCard({ client, org }: { client: HomeClient & StudioClient; org: HomeFormProps['org'] }) {
  const store = useMemo(() => new HomeStore(client, org.orgId), [client, org.orgId])
  const { answer, error } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const again = useReadAgain(useCallback(() => void store.read(), [store]), error)
  useEffect(() => {
    void store.read()
    const back = () => { if (document.visibilityState === 'visible') void store.read() }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [store])
  const wait = readAgainMs(answer)
  useEffect(() => {
    if (wait === null) return
    const timer = setTimeout(() => { if (document.visibilityState === 'visible') void store.read() }, wait)
    return () => clearTimeout(timer)
  }, [store, answer, error, wait])
  return <HomeView answer={answer} error={error} onRetry={again} org={org} client={client} onChoose={store.choose} onLook={store.look} onLeave={store.leave} />
}

export interface HomeViewProps extends Pick<HomeFormProps, 'client' | 'org' | 'onChoose'> {
  answer: CompanyMapHomeAnswer | null
  error: unknown
  onRetry(): void
  onLook(): Promise<void>
  onLeave(): Promise<void>
}

export function HomeView({ answer, error, onRetry, org, client, onChoose, onLook, onLeave }: HomeViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isChoosing, setChoosing] = useState(false)
  const [isLeaving, setLeaving] = useState(false)
  const [looked, setLooked] = useState<'asking' | { error: unknown } | null>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const home = answer?.home ?? null
  const look = async () => {
    if (looked === 'asking') return
    setLooked('asking')
    await onLook().then(() => setLooked(null), (failed: unknown) => setLooked({ error: failed }))
  }
  // the button that opened it is gone by then
  const close = () => { setChoosing(false); title.current?.focus() }
  return (
    <section aria-labelledby={id} className={CARD} data-map-home={answer === null ? 'reading' : home ? standingOf(home) : answer.isHidden ? 'hidden' : 'none'}>
      <div className="flex min-w-0 items-start gap-4 max-sm:flex-col">
        <span className={ICON_TILE}><GitBranch aria-hidden="true" className="size-5" /></span>
        <div className="flex w-full min-w-0 flex-1 flex-col gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <h2 id={id} ref={title} tabIndex={-1} className={SECTION_TITLE}>{t('companyMap.home.title')}</h2>
            {!home && <p className="max-w-2xl text-secondary">{t('companyMap.home.about')}</p>}
          </div>
          {answer === null && (error === null ? <LoadingStatus>{t('companyMap.loading')}</LoadingStatus> : <Problem error={error} onRetry={onRetry} />)}
          {answer?.isHidden && <p className="max-w-2xl" data-home-hidden="">{t('companyMap.home.hidden')}</p>}
          {answer !== null && !home && !answer.isHidden && !answer.mayChoose && <Notice tone="info">{t('companyMap.home.mayNot')}</Notice>}
          {home && <Where home={home} slug={org.slug} />}
          {looked !== null && looked !== 'asking' && <Problem error={looked.error} />}
          {home && !isChoosing && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SecondaryButton onClick={() => void look()} aria-disabled={looked === 'asking' || home.isLooking || undefined} data-home-look="">{t('studio.git.where.look')}</SecondaryButton>
              {answer!.mayChoose && <SecondaryButton onClick={() => setChoosing(true)} data-home-change="">{t('companyMap.home.another')}</SecondaryButton>}
              {answer!.mayChoose && <SecondaryButton onClick={() => setLeaving(true)} data-home-leave="">{t('companyMap.home.leave.open')}</SecondaryButton>}
            </div>
          )}
          {answer !== null && !home && !answer.isHidden && answer.mayChoose && !isChoosing && <div><SecondaryButton onClick={() => setChoosing(true)} data-home-choose="">{t('studio.git.form.choose')}</SecondaryButton></div>}
          {isChoosing && <HomeForm client={client} org={org} home={home} onChoose={async (body) => { await onChoose(body); close() }} onCancel={close} />}
        </div>
      </div>
      {isLeaving && home && (
        <ConfirmDialog
          title={t('companyMap.home.leave.title', { repository: home.repository.name })} description={t('companyMap.home.leave.text')} confirmLabel={t('companyMap.home.leave.open')} busyLabel={t('companyMap.home.leave.busy')} name="home-leave"
          onConfirm={async () => { await onLeave(); setLeaving(false); title.current?.focus() }} onClose={() => setLeaving(false)}
        />
      )}
    </section>
  )
}

function Where({ home, slug }: { home: CompanyMapHome; slug: string }) {
  const { t } = useTranslation()
  const { repository, branch, folder, commit, lookedAt, chosenAt, chosenBy, waits, request, problem } = home
  const standing = standingOf(home)
  const Icon = ICONS[standing]
  const facts: Array<[string, string, ReactNode]> = [
    ['repository', t('studio.git.form.repository'), repository.url === null ? repository.name : <a href={repository.url} {...OUT} className={LINK}>{repository.name}</a>],
    ['folder', t('studio.git.form.folder'), folder === '' ? t('studio.git.where.whole') : <span dir="ltr" className="font-mono">{folder}</span>],
    ['branch', t('studio.git.form.branch'), <span dir="ltr" className="font-mono">{branch}</span>],
    ['commit', t('companyMap.home.commit'), commit === null ? t('companyMap.home.noCommit') : <Commit {...commit} />],
  ]
  return (
    <>
      <p role="status" className="flex min-w-0 items-start gap-2 font-medium">
        <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${standing === 'looking' ? 'motion-safe:animate-spin' : standing === 'in_step' ? 'text-success' : ''}`} />
        <span className="min-w-0 wrap-anywhere">{t(WORDS[standing])}</span>
      </p>
      {problem && <WhyNot problem={problem} />}
      {waits > 0 && <p className="wrap-anywhere" data-home-waits={waits}>{t('companyMap.home.waits', { count: waits, number: formatNumber(waits) })} <ShellLink href={mapPath(slug, 'entries', 'state=open')} className={LINK}>{t('companyMap.files.done.look')}</ShellLink></p>}
      {request && request.state !== 'merged' && (
        <p className="wrap-anywhere" data-home-request={request.isTakenOver ? 'taken_over' : request.state}>
          {request.state === 'closed' ? t('companyMap.home.request.closed') : request.isTakenOver ? t('companyMap.home.request.takenOver') : t('companyMap.home.request.open', { count: request.entries, number: formatNumber(request.entries) })}
          {' '}<a href={request.url} {...OUT} className={LINK}>{t('studio.git.state.openRequest', { number: request.number })}</a>
        </p>
      )}
      <dl className="grid min-w-0 gap-x-6 gap-y-2 text-label-sm sm:grid-cols-2">
        {facts.map(([name, label, value]) => <div key={name} className="min-w-0" data-home-fact={name}><dt className="text-secondary">{label}</dt><dd className="min-w-0 wrap-anywhere">{value}</dd></div>)}
      </dl>
      <p className="text-label-sm text-secondary wrap-anywhere">{chosenBy?.name ? t('companyMap.home.by', { name: chosenBy.name, time: formatDateTime(chosenAt) }) : t('companyMap.home.at', { time: formatDateTime(chosenAt) })}{lookedAt !== null && ` ${t('studio.git.where.lookedAt', { time: formatDateTime(lookedAt) })}`}</p>
    </>
  )
}

function Commit({ id, url }: { id: string; url: string | null }) {
  const { t } = useTranslation()
  const short = id.slice(0, 8)
  return url === null ? <span className="font-mono">{short}</span> : <a href={url} {...OUT} className={`${LINK} font-mono`} aria-label={t('studio.git.commits.open', { commit: short })}>{short}</a>
}

function WhyNot({ problem: { code, since, said, commit, total, mistakes } }: { problem: NonNullable<CompanyMapHome['problem']> }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-2" data-home-problem={code}>
      <p className="max-w-2xl wrap-anywhere">{t(`companyMap.home.problem.${code}`, { count: total, number: formatNumber(total) })}{commit && <> <Commit {...commit} /></>}</p>
      {said !== null && said !== '' && <p className="text-label-sm text-secondary wrap-anywhere">{t('companyMap.home.said')} <bdi>{written(said)}</bdi></p>}
      {mistakes.length > 0 && <Mistakes mistakes={mistakes} total={total} first={10} />}
      <p className="text-label-sm text-secondary">{t('companyMap.home.since', { time: formatDateTime(since) })}</p>
    </div>
  )
}
