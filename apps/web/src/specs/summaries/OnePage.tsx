/**
 * The page of a one-page summary (PGE-7), and **One-page summary** in the menu of what one can be made of.
 *
 * - A summary is a product document, so its page is theirs. Its bar says that it is a draft, from how many pages it is and when it was last
 *   compared with them, and has **Share**, for whoever may, and **This is right**. **PDF** takes the place of the one that is not there, and is
 *   in the menu otherwise, with Copy as text and Bring it up to date, which the alert of the panel presses too (`PageAlerts.tsx`).
 * - "This is right" is of the text and the sources that the person sees. The text is open in front of them, so another state of it is asked
 *   for once more by itself; when a source is another one meanwhile, they look at the page again. With sources that changed since the page
 *   was compared with them, the button asks first.
 * - Beside the text stands what it was made from, with what is newer.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleCheck, ClipboardCopy, FileDown, PencilLine, RefreshCw, ScrollText } from 'lucide-react'
import type { OnePageSource, OnePageSummary, OnePageSummaryList } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { formatDate, formatList } from '../../format'
import { serverNow } from '../../server-clock'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { codeOf } from '../../shell/errors'
import { useFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellPath } from '../../shell/router'
import { copyText } from '../components/copy-text'
import { ShellLink } from '../components/parts'
import { SPECS_LINK } from '../components/specs-styles'
import { makeNow } from '../doc-files/make-now'
import { DOCUMENT_FILES_FLAG, usualPaper } from '../doc-files/model'
import { InFrame } from '../editor/DocumentFrame'
import { DocumentMenuContext, InDocumentMenu, SaidProblem, useOwnBar } from '../editor/document-menu'
import type { SpecDocumentContext } from '../editor/registries'
import { useQuietRead } from '../feature-rules/useQuietRead'
import { useLastRead } from '../hooks/useLastRead'
import { useNewScreens } from '../hooks/useNewScreens'
import { docChangesHref, projectDocPath, projectOfPath } from '../paths'
import { SHARE_ACTION_ID } from '../shares'
import { askForUpdate, openOrMakeSummary, useSummaryAgent, type SummaryPlace } from './ask-agent'
import { areSourcesAsShown, changedSources, CHANGED_MEANWHILE, dayWords, summaryProblem, UPDATE_ENTRY, type SummaryOf } from './model'
import { openOnePage } from './open-page'
import { textOfPage, useSummaryLook } from './summary-text'

/** How many sources stand in the question before "This is right". */
const NAMED = 5

/** Draws nothing where the page is none: the entry is in the menu of the document. */
export function OnePageOfDocument({ ctx }: { ctx: SpecDocumentContext }) {
  const org = useOptionalCurrentOrg()
  const project = projectOfPath(useShellPath())
  const newScreens = useNewScreens()
  if (!newScreens || !org || !project) return null
  const place: SummaryPlace = { client: platform, orgId: ctx.orgId, orgSlug: org.slug, projectId: ctx.projectId, projectKey: project.key, documentId: ctx.documentId }
  return ctx.specId === null ? <OfProjectDocument ctx={ctx} place={place} /> : <OfSpec ctx={ctx} place={place} specId={ctx.specId} />
}

/** Whether the person may ask the agent for a summary here. */
function useMayMake(ctx: SpecDocumentContext): boolean {
  const isOn = useSummaryAgent(ctx.orgId)
  return isOn && !ctx.withoutAgent && ctx.allowed.includes('spec.create')
}

function MakeEntry({ place, of }: { place: SummaryPlace; of: SummaryOf }) {
  const { t } = useTranslation()
  return <InDocumentMenu owner="one-page" entries={[{ id: 'one-page', group: 'agent', order: 90, icon: ScrollText, label: t('specs.summary.action'), data: { 'data-one-page-make': of.kind }, onSelect: async (from) => void (await openOrMakeSummary(place, of, from)) }]} />
}

function OfSpec({ ctx, place, specId }: { ctx: SpecDocumentContext; place: SummaryPlace; specId: string }) {
  const slug = /\/s\/([^/]+)/.exec(useShellPath())?.[1]
  const mayMake = useMayMake(ctx)
  return mayMake && slug ? <MakeEntry place={place} of={{ kind: 'spec', id: specId, slug: decodeURIComponent(slug), title: ctx.specTitle ?? '' }} /> : null
}

function OfProjectDocument({ ctx, place }: { ctx: SpecDocumentContext; place: SummaryPlace }) {
  const { t } = useTranslation()
  const { client, orgId, projectId } = place
  const read = useCallback((): Promise<OnePageSummaryList> => client.call('specs.summaries.list', { params: { orgId, projectId } }), [client, orgId, projectId])
  const { state } = useQuietRead(read, orgId, projectId)
  const list = useLastRead(`one-page:${projectId}`, state)
  const mayMake = useMayMake(ctx)
  if (list.status !== 'ready') return null
  const { items, overviewId } = list.value
  if (items.some(({ documentId }) => documentId === ctx.documentId)) return <OnePage key={ctx.documentId} ctx={ctx} place={place} />
  if (overviewId !== ctx.documentId) return null
  const there = items.find(({ about }) => about.kind === 'product')
  if (there) return <InDocumentMenu owner="one-page" entries={[{ id: 'one-page', group: 'see', order: 50, icon: ScrollText, label: t('specs.summary.action'), data: { 'data-one-page-open': '' }, href: projectDocPath(place.orgSlug, place.projectKey, there.name) }]} />
  return mayMake ? <MakeEntry place={place} of={{ kind: 'product' }} /> : null
}

// ---- the page of one ----

function OnePage({ ctx, place }: { ctx: SpecDocumentContext; place: SummaryPlace }) {
  const { client, orgId, projectId } = place
  const { documentId, editor } = ctx
  const params = { orgId, documentId }
  const read = useCallback((): Promise<OnePageSummary> => client.call('specs.summaries.get', { params: { orgId, documentId } }), [client, orgId, documentId])
  const { state, reload } = useQuietRead(read, orgId, projectId)
  // what a press answered counts until the page is read again
  const [answered, setAnswered] = useState<{ after: unknown; value: OnePageSummary } | null>(null)
  const last = useLastRead(`one-page-of:${documentId}`, state)
  const summary = answered && answered.after === state ? answered.value : last.status === 'ready' ? last.value : null
  const show = (value: OnePageSummary) => setAnswered({ after: state, value })
  useEffect(() => openOnePage(documentId), [documentId])
  useSummaryLook(editor)

  const say = async (right: boolean, seen: OnePageSummary): Promise<void> => {
    const call = (as: OnePageSummary) => client.call('specs.summaries.confirm', { params, body: { right, seen: as.seen } })
    try {
      return show(await call(seen))
    } catch (error) {
      if (codeOf(error) !== 'stale') throw new SaidProblem(summaryProblem(error))
    }
    try {
      const now = await read()
      show(now)
      // only the text is another one, and the person sees it as it is: they may just have corrected it
      if (areSourcesAsShown(now, seen)) return show(await call(now))
    } catch (error) {
      throw new SaidProblem(summaryProblem(error))
    }
    throw new SaidProblem(CHANGED_MEANWHILE)
  }
  return summary && <Summary ctx={ctx} place={place} summary={summary} onSay={say} onReload={() => void reload(true)} />
}

/** "This is right" is gone once it is said: the keyboard goes on at the menu, which has the way back. */
const goOnAtMenu = () => focusSoon(() => document.querySelector<HTMLElement>('[data-page-bar-menu]'), { preventScroll: true })

interface SummaryProps {
  ctx: SpecDocumentContext
  place: SummaryPlace
  summary: OnePageSummary
  /** Throws a `SaidProblem`. */
  onSay(right: boolean, seen: OnePageSummary): Promise<void>
  onReload(): void
}

function Summary({ ctx, place, summary, onSay, onReload }: SummaryProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const { client, orgId } = place
  const [asks, setAsks] = useState<OnePageSummary | null>(null)
  const hasFiles = useFlag(DOCUMENT_FILES_FLAG, orgId)
  const hasAgent = useSummaryAgent(orgId)
  const isGone = useRef(false)
  useEffect(() => {
    isGone.current = false
    return () => {
      isGone.current = true
    }
  }, [])

  const menu = useContext(DocumentMenuContext)
  const { right, mayConfirm, mayMake } = summary
  const pages = summary.sources.length + summary.hidden
  const when = dayWords(summary.comparedAt, serverNow(), locale)
  const confirm = async () => {
    if (changedSources(summary).length > 0) return void setAsks(summary)
    await onSay(true, summary)
    goOnAtMenu()
    return t('specs.summary.saidRight')
  }
  const copy = async () => {
    try {
      await copyText(textOfPage(ctx.editor))
    } catch {
      throw new SaidProblem({ key: 'specs.summary.errors.copy' })
    }
    return t('specs.summary.copied')
  }
  useOwnBar('one-page', {
    id: 'one-page',
    state: right ? { label: t('specs.summary.state.right'), tone: 'good', icon: CircleCheck } : { label: t('specs.frame.state.draft'), tone: 'wait' },
    fact: pages === 0 ? t('specs.summary.factWithout', { when }) : t('specs.summary.fact', { count: pages, when }),
    buttons: [
      ...(hasFiles
        ? [{
            id: 'one-page-pdf',
            label: t('specs.summary.pdf'),
            icon: FileDown,
            data: { 'data-one-page-pdf': '' } as const,
            onSelect: () => makeNow({ client, orgId, target: { of: 'document', documentId: ctx.documentId, projectId: ctx.projectId, kind: ctx.kind, shared: false }, format: 'pdf', onePage: usualPaper(), isGone: () => isGone.current }),
          }]
        : []),
      ...(mayConfirm && !right ? [{ id: 'one-page-right', label: t('specs.summary.right'), primary: true, data: { 'data-one-page-right': '' } as const, onSelect: confirm }] : []),
    ],
    ahead: SHARE_ACTION_ID,
    yields: 'one-page-pdf',
  })
  return (
    <>
      <InDocumentMenu
        owner="one-page"
        entries={[
          mayMake && hasAgent && !ctx.withoutAgent && { id: UPDATE_ENTRY, group: 'agent', order: 10, icon: RefreshCw, label: t('specs.summary.update'), data: { 'data-one-page-update': '' }, onSelect: async (from) => void (await askForUpdate(ctx, from)) },
          { id: 'one-page-copy', group: 'take', order: 10, icon: ClipboardCopy, label: t('specs.summary.copy'), data: { 'data-one-page-copy': '' }, onSelect: copy },
          mayConfirm && right !== null && { id: 'one-page-draft', group: 'work', order: 90, icon: PencilLine, label: t('specs.summary.takeBack'), data: { 'data-one-page-draft': '' }, onSelect: () => onSay(false, summary) },
        ]}
      />
      <InFrame part="about"><MadeFrom summary={summary} locale={locale} /></InFrame>
      {asks && (
        <ConfirmDialog
          name="one-page-right"
          title={t('specs.summary.ask.title', { count: changedSources(asks).length })}
          description={<ChangedWords sources={changedSources(asks)} locale={locale} />}
          confirmLabel={t('specs.summary.right')}
          busyLabel={t('specs.summary.saying')}
          describe={(error) => (error instanceof SaidProblem ? error.problem : summaryProblem(error))}
          onConfirm={async () => {
            await onSay(true, asks)
            setAsks(null)
            goOnAtMenu()
            menu?.say(t('specs.summary.saidRight'))
          }}
          onClose={() => {
            setAsks(null)
            onReload()
          }}
        />
      )}
    </>
  )
}

function ChangedWords({ sources, locale }: { sources: readonly OnePageSource[]; locale: string }) {
  const { t } = useTranslation()
  const named = sources.filter(({ state }) => state === 'changed').slice(0, NAMED)
  return (
    <>
      {named.length > 0 && <p>{formatList(named.map(({ title }) => title), { locale })}</p>}
      <p>{t('specs.summary.ask.sure')}</p>
    </>
  )
}

const STATE_KEYS = { changed: 'specs.summary.from.changed', gone: 'specs.summary.from.gone' } as const

/** What the page was made from, each as it is now, with what is newer. */
function MadeFrom({ summary, locale }: { summary: OnePageSummary; locale: string }) {
  const { t } = useTranslation()
  const { sources, hidden, madeBy, madeAt, comparedAt, right } = summary
  return (
    <section className="side-section" aria-labelledby="one-page-from" data-one-page-from={sources.length}>
      <h2 id="one-page-from">{t('specs.summary.from.title')}</h2>
      <p className="text-label-sm text-secondary">{t('specs.summary.from.when', { date: formatDate(comparedAt, { locale }) })}</p>
      {sources.length > 0 && (
        <ul className="one-page-sources">
          {sources.map((source) => <li key={`${source.kind}:${source.id}`} data-one-page-source={source.state}><Source source={source} /></li>)}
        </ul>
      )}
      {hidden > 0 && <p className="text-label-sm text-secondary" data-one-page-hidden={hidden}>{t('specs.summary.from.hidden', { count: hidden })}</p>}
      <dl className="side-facts">
        <div>
          <dt>{t('specs.summary.from.words')}</dt>
          <dd>{t('specs.summary.from.wordsOf', { count: summary.words })}</dd>
        </div>
        <div>
          <dt>{t('specs.summary.from.madeBy')}</dt>
          <dd>{t('specs.summary.from.byOn', { name: madeBy ?? t('specs.summary.from.somebody'), date: formatDate(madeAt, { locale }) })}</dd>
        </div>
        {right && (
          <div>
            <dt>{t('specs.summary.from.right')}</dt>
            <dd>{t('specs.summary.from.byOn', { name: right.by ?? t('specs.summary.from.somebody'), date: formatDate(right.at, { locale }) })}</dd>
          </div>
        )}
      </dl>
    </section>
  )
}

function Source({ source: { title, path, state, versionId } }: { source: OnePageSource }) {
  const { t } = useTranslation()
  const name = title === '' ? t('specs.summary.from.unnamed') : title
  return (
    <>
      {path === null ? <span className="min-w-0 wrap-anywhere"><bdi>{name}</bdi></span> : <ShellLink href={path} className={`${SPECS_LINK} min-w-0 wrap-anywhere`}><bdi>{name}</bdi></ShellLink>}
      {state !== 'same' && <span className="one-page-newer">{t(STATE_KEYS[state])}</span>}
      {state === 'changed' && path !== null && versionId !== null && <ShellLink href={docChangesHref(path, versionId)} className={SPECS_LINK} aria-label={t('specs.summary.from.whatChangedIn', { title: name })}>{t('specs.summary.from.whatChanged')}</ShellLink>}
    </>
  )
}

