/**
 * The page of who looks after a published creation (SHW-3): the creation as the others see it, and beside it **Publish** and **Versions**.
 *
 * `/o/<slug>/agents/published/of/<workspace>/<creation>` is where **Publish** on a creation leads, published or not; `…/published/<id>` is one that is.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Globe } from 'lucide-react'
import type { PublicationDetail, PublicationMay } from '@nexgile/platform-client'
import { PAGE_TITLE, PROJECT_BACK } from '../../pages/page-headings'
import { SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { nameProps, shortName } from '../../shell/display'
import { LoadingScreen } from '../../shell/LoadingScreen'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { navigateShell, useWayFromHere } from '../../shell/router'
import { useKnownSession } from '../../shell/session'
import { ShellLink } from '../../shell/ShellLink'
import { useShellTitle } from '../../shell/titles'
import type { AgentsProblem } from '../agents/agents-errors'
import { CARD } from '../looks'
import { nameOf, publishedPagesPath, publishedPath } from './paths'
import { PublishCard } from './PublishCard'
import { PublishedFrame } from './PublishedFrame'
import { dayWords, publishProblem } from './published-model'
import { useLook } from './use-look'
import { usePublished } from './use-published'
import { VersionsCard } from './VersionsCard'
import type { VisitClient } from './visit'

export type OneOf = { publicationId: string } | { workspaceId: string; creationId: string }

interface Known { detail: PublicationDetail | null; may: PublicationMay; workspaceId: string | null; creationId: string }

type State = { status: 'loading' } | { status: 'gone' } | { status: 'failed'; problem: AgentsProblem } | { status: 'ready'; known: Known }

const isOfCreation = (of: OneOf): of is { workspaceId: string; creationId: string } => 'creationId' in of

const isShown = ({ detail, workspaceId, creationId }: Known, of: OneOf): boolean =>
  isOfCreation(of) ? workspaceId === of.workspaceId && creationId === of.creationId : detail?.publication.id === of.publicationId

async function readOne(client: VisitClient, orgId: string, of: OneOf): Promise<Known> {
  if (isOfCreation(of)) {
    const { detail, may } = await client.call('publications.ofCreation', { params: { orgId, workspaceId: of.workspaceId }, query: { creationId: of.creationId } })
    return { detail, may, ...of }
  }
  const detail = await client.call('publications.get', { params: { orgId, publicationId: of.publicationId } })
  return { detail, may: detail.may, workspaceId: detail.publication.workspaceId, creationId: detail.publication.creationId }
}

export function OnePublished({ client, of }: { client: VisitClient; of: OneOf }) {
  const { t } = useTranslation()
  const { orgId, slug } = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [round, setRound] = useState(0)
  const [workspaceId, creationId, publicationId] = isOfCreation(of) ? [of.workspaceId, of.creationId, undefined] : [undefined, undefined, of.publicationId]
  useEffect(() => {
    let isOver = false
    const one: OneOf = publicationId !== undefined ? { publicationId } : { workspaceId: workspaceId!, creationId: creationId! }
    setState((was) => (was.status === 'ready' && isShown(was.known, one) ? was : { status: 'loading' }))
    void readOne(client, orgId, one).then(
      (known) => {
        if (isOver) return
        // One address for each: this one stays the same when the creation is published
        if (known.detail && publicationId === undefined) navigateShell(publishedPath(slug, known.detail.publication.id), { replace: true })
        else setState({ status: 'ready', known })
      },
      (error: unknown) => {
        const problem = publishProblem(error)
        if (isOver || problem.silent) return
        const isGone = codeOf(error) === 'not_found'
        // What is there already stays when it could not be read once more
        setState((was) => (isGone ? { status: 'gone' } : was.status === 'ready' ? was : { status: 'failed', problem }))
      },
    )
    return () => { isOver = true }
  }, [client, creationId, orgId, publicationId, round, slug, workspaceId])

  if (state.status === 'loading') return <LoadingScreen />
  if (state.status === 'ready') return <Manage client={client} known={state.known} onKnown={(known) => setState({ status: 'ready', known })} onEndedMeanwhile={() => setState({ status: 'gone' })} />
  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-center" data-published-one={state.status}>
      <h1 ref={heading} tabIndex={-1} className="text-title font-semibold outline-none wrap-anywhere">{t(state.status === 'gone' ? 'cloud.published.gone.title' : 'cloud.published.failed.title')}</h1>
      <p className="max-w-md text-label text-secondary wrap-anywhere">{state.status === 'gone' ? t('cloud.published.gone.manage') : t(state.problem.key, state.problem.values)}</p>
      {state.status === 'failed' && <SecondaryButton onClick={() => { setState({ status: 'loading' }); setRound((n) => n + 1) }}>{t('web.shell.retry')}</SecondaryButton>}
      <ShellLink href={publishedPagesPath(slug)} className="text-label-sm text-accent underline-offset-4 hover:underline">{t('web.titles.published')}</ShellLink>
    </div>
  )
}

function Manage({ client, known, onKnown, onEndedMeanwhile }: { client: VisitClient; known: Known; onKnown(known: Known): void; onEndedMeanwhile(): void }) {
  const leadOn = useWayFromHere()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const org = useCurrentOrg()
  const heading = usePageHeadingFocus()
  const { session } = useKnownSession()
  const { detail, may, workspaceId, creationId } = known
  const publication = detail?.publication ?? null
  const mayLook = may.change && workspaceId !== null
  // Whoever comes from the creation has its workspace awake; one that sleeps stays asleep until they say so
  const creation = useLook(client, mayLook ? { orgId: org.orgId, workspaceId, creationId } : null, publication === null)
  // Another version, another address or other visitors: the page beside the cards is read again
  const [round, setRound] = useState(0)
  const { visit, look, again, onGone, onSeen } = usePublished(client, publication ? nameOf(publication.url) : null, true, round)
  const onDetail = useCallback((next: PublicationDetail) => {
    if (publication === null) navigateShell(publishedPath(org.slug, next.publication.id), { replace: true })
    // Somebody opened it meanwhile: that is no other page
    if (next.publication.revision !== publication?.revision) setRound((n) => n + 1)
    onKnown({ detail: next, may: next.may, workspaceId: next.publication.workspaceId, creationId: next.publication.creationId })
  }, [onKnown, org.slug, publication])
  const readAgain = useCallback(async () => {
    const next = await readOne(client, org.orgId, publication ? { publicationId: publication.id } : { workspaceId: workspaceId!, creationId })
    return next.detail
  }, [client, creationId, org.orgId, publication, workspaceId])
  const title = publication?.title ?? (creation.state.status === 'ready' ? creation.state.look.name : t('cloud.published.new.title'))
  useShellTitle('cloud.published.titleOf', { name: shortName(title) })
  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,1fr)_26rem]" data-published-one={publication ? 'published' : 'new'}>
      <div className="flex min-w-0 flex-col gap-3">
        <ShellLink href={publishedPagesPath(org.slug)} className={`${PROJECT_BACK} self-start`}><ArrowLeft aria-hidden="true" className="size-4" />{t('web.titles.published')}</ShellLink>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <h1 ref={heading} tabIndex={-1} className={`${PAGE_TITLE} min-w-0 flex-1 basis-60`} {...nameProps(title, 200)} />
          {publication && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-secondary">
              <span className="rounded-full bg-success-tint px-2.5 py-0.5 font-medium text-success" data-published-badge={publication.version}>{t('cloud.published.badge', { version: publication.version })}</span>
              <span className="min-w-0 wrap-anywhere">{t('cloud.published.by', { name: shortName(publication.createdBy?.displayName ?? t('web.settings.previews.unnamed'), 80), date: dayWords(publication.publishedAt, locale) })}</span>
            </div>
          )}
        </div>
        <div className={`${CARD} relative flex h-[70vh] min-h-96 flex-col overflow-hidden lg:h-[calc(100vh-13rem)]`}>
          {publication === null && <Empty title={t('cloud.published.new.emptyTitle')} text={t('cloud.published.new.empty')} />}
          {publication && look.status === 'loading' && <LoadingScreen />}
          {look.status === 'open' && visit && <PublishedFrame key={look.page.version} visit={visit} page={look.page} html={look.html} onGone={onGone} onSeen={onSeen} className="h-full" />}
          {publication && (look.status === 'ask' || look.status === 'gone') && <Empty title={t('cloud.published.hidden.title')} text={t('cloud.published.hidden.text')} />}
          {publication && (look.status === 'failed' || look.status === 'refused') && (
            <Empty title={t('cloud.published.failed.title')} text={t('cloud.published.failed.text')}><SecondaryButton onClick={again}>{t('web.shell.retry')}</SecondaryButton></Empty>
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-4">
        <PublishCard
          client={client} org={org} userId={session?.user.id} workspaceId={workspaceId} creationId={creationId} detail={detail} may={may} creation={creation} onDetail={onDetail} readAgain={readAgain} onEndedMeanwhile={onEndedMeanwhile}
          onEnded={() => leadOn(publishedPagesPath(org.slug), { replace: true })}
        />
        {detail && <VersionsCard client={client} orgId={org.orgId} detail={detail} onDetail={onDetail} />}
      </div>
    </div>
  )
}

function Empty({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-10 text-center" data-published-empty="">
      <Globe aria-hidden="true" className="size-7 text-tertiary" strokeWidth={1.5} />
      <p className="text-label font-medium wrap-anywhere">{title}</p>
      <p className="max-w-md text-label-sm text-secondary wrap-anywhere">{text}</p>
      {children}
    </div>
  )
}
