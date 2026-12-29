/**
 * A frozen release or baseline, `/o/:orgSlug/specs/:projectKey/releases/:releaseId` (SCP-4): the project as it was in
 * that moment, read only, under a banner that says which release it is and when it was frozen.
 *
 * - **Documents**: every document it holds, by feature tree, project documents and spec, also those renamed or deleted
 *   since. One opens at `…/:documentId`, beside the list; its links stay in the release (`links.ts`), and one that leads
 *   to something the release does not hold says so and offers it as it is now.
 * - **Approvals**, **Work items**, **Test cases** and **Open points** (`?view=…`): the states it recorded.
 * - **Scope** (SCP-11): what was decided about its requirements, when something was.
 * - **Compare**, **Download** and, for a release that names code, **Ask about this release** (RPO-10).
 *
 * Nothing on this page writes: there is no editor bound to a document, no suggestion, no comment and no status to change.
 * A planned release has nothing to show yet, and one that was deleted is the not-found page.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import type { ReleaseContents, ReleaseDocument, SpecProjectDetail } from '@nexgile/platform-client'
import { ArrowLeft, Lock } from 'lucide-react'
import { SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { codeOf } from '../../shell/errors'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { approverName } from '../approvals/model'
import { nameWords } from '../approvals/name-words'
import { printedMoment } from '../signatures/model'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useNewScreens } from '../hooks/useNewScreens'
import { WithProject } from '../pages/ProjectHomePage'
import { RELEASE_VIEWS, releaseComparePath, releaseDocumentPath, releasePath, releasesPath, type ReleaseView } from '../paths'
import { FrozenScope } from '../scope/frozen'
import { useVersionTimes } from '../versions/parts'
import { AskAboutRelease } from './AskAgentButtons'
import { FrozenDocument } from './FrozenDocument'
import type { FrozenLink, FrozenPlace } from './links'
import { DOCUMENT_KIND_KEYS, documentGroups, filterGroups, releaseProblem, retryUnlessGone } from './model'
import { ApprovedMark, DownloadRelease, Fact, ReleaseKindBadge, useCodeWords, useFrozenWords, useHolds, useReleaseDownload, type ReleasesClient } from './parts'
import { ReleaseInShort, useReleaseInBar } from './ReleaseBar'
import { ReleaseControls } from './ReleaseControls'
import { ReleaseStates } from './ReleaseStates'
import { useLoaded, useReleaseContents } from './useFrozenRelease'

/** Documents from which the list has a filter. */
const FILTER_FROM = 12

const VIEW_KEYS: Readonly<Record<ReleaseView, string>> = {
  documents: 'specs.releases.view.documents',
  approvals: 'specs.releases.view.approvals',
  items: 'specs.releases.view.items',
  tests: 'specs.releases.view.tests',
  points: 'specs.releases.view.points',
  controls: 'specs.releases.view.controls',
  scope: 'specs.scope.title',
}
const SECTIONS = { items: 'workItems', tests: 'testCases', points: 'openPoints' } as const

export default function ReleasePage({ projectKey, releaseId, documentId, client = platform }: { projectKey: string; releaseId: string; documentId: string | null; client?: ReleasesClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Loader org={org} project={project} releaseId={releaseId} documentId={documentId} client={client} />} />
}

interface PageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  releaseId: string
  client: ReleasesClient
}

function Loader({ org, project, releaseId, documentId, client }: PageProps & { documentId: string | null }) {
  const { t } = useTranslation()
  const isNew = useNewScreens()
  const [contents, retry] = useReleaseContents(client, org.orgId, releaseId)
  const release = contents.status === 'ready' ? contents.value.release : null
  const download = useReleaseDownload(org.orgId, release, client)
  const own = useReleaseInBar(org, project, release, download)
  useShownAs(release?.id === releaseId && release.projectId === project.id ? release.name : null)
  if (contents.status === 'error' && releaseProblem(contents.error).gone) return <NotFoundPage />
  // a release of another project has its own address
  if (contents.status === 'ready' && contents.value.release.projectId !== project.id) return <NotFoundPage />
  return (
    <ProjectFrame
      orgSlug={org.slug}
      project={project}
      current="releases"
      title={<span {...nameProps(release?.name ?? t('specs.releases.title'), 100)} />}
      own={own}
    >
      {(!isNew || contents.status === 'error') && <BackToReleases orgSlug={org.slug} projectKey={project.key} />}
      {contents.status === 'loading' && <SkeletonRows rows={6} label={t('specs.releases.view.loading')} />}
      {contents.status === 'error' && <SpecsProblemNotice problem={releaseProblem(contents.error)} {...(codeOf(contents.error) === 'release_not_frozen' ? {} : { onRetry: retry })} />}
      {isNew && <SpecsProblemNotice problem={download.problem} />}
      {contents.status === 'ready' && <Frozen org={org} project={project} releaseId={releaseId} documentId={documentId} client={client} contents={contents.value} />}
    </ProjectFrame>
  )
}

export function BackToReleases({ orgSlug, projectKey }: { orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  return (
    <ShellLink href={releasesPath(orgSlug, projectKey)} className="inline-flex w-fit items-center gap-1.5 text-label-sm font-medium text-muted-foreground hover:text-accent" data-releases-back="">
      <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
      {t('specs.releases.back')}
    </ShellLink>
  )
}

/** The banner every view of a frozen release has: which one, from when, and that nothing in it changes. */
export function FrozenBanner({ orgSlug, projectKey, orgId, contents, client }: { orgSlug: string; projectKey: string; orgId: string; contents: ReleaseContents; client: ReleasesClient }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const holds = useHolds()
  const frozen = useFrozenWords()
  const code = useCodeWords()
  const r = contents.release
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-accent/40 bg-accent/5 p-4" aria-label={t('specs.releases.view.banner')} data-release-banner={r.id}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Lock aria-hidden="true" className="size-4 shrink-0 text-accent" />
        <ReleaseKindBadge kind={r.kind} />
        <p className="min-w-0 text-label-sm font-medium wrap-anywhere" data-release-frozen="">{frozen(r)}</p>
      </div>
      <p className="text-label-sm text-foreground/70">{t('specs.releases.view.readOnly')}</p>
      {r.note && <p className="max-w-3xl text-label-sm whitespace-pre-line wrap-anywhere" data-release-note="">{r.note}</p>}
      <dl className="flex min-w-0 flex-wrap gap-x-8 gap-y-2">
        <Fact label={t('specs.releases.view.holds')}>{holds(r)}</Fact>
        {r.date && <Fact label={t('specs.releases.form.date')}><time dateTime={r.date}>{day(r.date)}</time></Fact>}
        {r.repositories.length > 0 && <Fact label={t('specs.releases.form.code')}>{code(r)}</Fact>}
      </dl>
      <div className="flex min-w-0 flex-wrap gap-2">
        <ShellLink href={releaseComparePath(orgSlug, projectKey, r.id)} className={SECONDARY_BUTTON_CLASS} data-release-compare="">{t('specs.releases.compare.button')}</ShellLink>
        <DownloadRelease orgId={orgId} release={r} client={client} />
        <AskAboutRelease orgId={orgId} release={r} />
      </div>
    </section>
  )
}

function Frozen({ org, project, releaseId, documentId, client, contents }: PageProps & { documentId: string | null; contents: ReleaseContents }) {
  const { t } = useTranslation()
  const isNew = useNewScreens()
  const search = new URLSearchParams(useShellSearch())
  const asked = search.get('view')
  const view: ReleaseView = documentId === null && (RELEASE_VIEWS as readonly string[]).includes(asked ?? '') ? (asked as ReleaseView) : 'documents'
  const mark = search.get('item')
  const byId = useMemo(() => new Map(contents.documents.map((d) => [d.documentId, d])), [contents.documents])
  const counts = contents.release.counts!
  const tabs: Array<{ view: ReleaseView; count: number }> = [
    { view: 'documents', count: counts.documents },
    { view: 'approvals', count: contents.approvals.length },
    { view: 'items', count: counts.workItems },
    { view: 'tests', count: counts.testCases },
    { view: 'points', count: counts.openPoints },
    // SCP-7: only a release of the whole project records the lists of controls
    ...(contents.controlLists.length > 0 ? [{ view: 'controls' as const, count: contents.controlLists.length }] : []),
    ...(contents.requirementScope?.length || view === 'scope' ? [{ view: 'scope' as const, count: contents.requirementScope?.length ?? 0 }] : []),
  ]
  const documentPath = (id: string) => releaseDocumentPath(org.slug, project.key, releaseId, id)
  // the page's own heading takes the focus when the page shows; a document opened from here takes it after that
  const settled = useRef(false)
  useEffect(() => {
    settled.current = true
  }, [])
  return (
    <div className={`flex min-w-0 flex-col ${isNew ? 'gap-3' : 'gap-5'}`} data-release-page={releaseId}>
      {isNew ? <ReleaseInShort release={contents.release} /> : <FrozenBanner orgSlug={org.slug} projectKey={project.key} orgId={org.orgId} contents={contents} client={client} />}
      <nav aria-label={t('specs.releases.view.views')} className="min-w-0 overflow-x-auto">
        <ul data-specs-segments={isNew ? 'compact' : undefined} className={`flex w-max ${isNew ? 'gap-1' : 'gap-1.5'}`}>
          {tabs.map((tab) => (
            <li key={tab.view}>
              <ShellLink href={releasePath(org.slug, project.key, releaseId, tab.view)} aria-current={tab.view === view ? 'page' : undefined} className={isNew ? `inline-flex min-h-8 items-center gap-1.5 px-3 text-label-sm font-medium no-underline focus-visible:ring-inset ${tab.view === view ? 'bg-accent-tint text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}` : `inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-label-sm font-medium focus-visible:ring-inset ${tab.view === view ? 'border-accent bg-accent-tint text-accent' : 'border-border text-foreground hover:bg-fill-hover'}`} data-release-view={tab.view}>
                {t(VIEW_KEYS[tab.view])}
                <span className="tabular-nums">{tab.count}</span>
              </ShellLink>
            </li>
          ))}
        </ul>
      </nav>
      {view === 'documents' && <Documents org={org} project={project} releaseId={releaseId} documentId={documentId} client={client} contents={contents} settled={settled} />}
      {view === 'approvals' && <Approvals contents={contents} />}
      {view === 'controls' && <ReleaseControls orgId={org.orgId} release={contents.release} lists={contents.controlLists} client={client} />}
      {view === 'scope' && <FrozenScope contents={contents} documentPath={documentPath} />}
      {(view === 'items' || view === 'tests' || view === 'points') && (
        <section aria-label={t(VIEW_KEYS[view])}>
          <ReleaseStates key={`${releaseId}:${view}:${mark ?? ''}`} orgId={org.orgId} releaseId={releaseId} section={SECTIONS[view]} client={client} mark={mark} documents={byId} documentPath={documentPath} />
        </section>
      )}
    </div>
  )
}

function DocumentList({ contents, documentId, path }: { contents: ReleaseContents; documentId: string | null; path(id: string): string }) {
  const { t } = useTranslation()
  const nameInSpec = useNameInSpec()
  const [filter, setFilter] = useState('')
  const groups = useMemo(() => documentGroups(contents.documents, contents.specs), [contents.documents, contents.specs])
  const shown = filterGroups(groups, filter)
  const current = useRef<HTMLLIElement>(null)
  // the open document's entry shows in the list where the list scrolls by itself; the page stays where it is
  useEffect(() => {
    const entry = current.current
    const list = entry?.closest('nav')
    if (!entry || !list || list.scrollHeight <= list.clientHeight) return
    list.scrollTop += entry.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2
  }, [documentId])
  return (
    <nav aria-label={t('specs.releases.view.documentList')} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-3 ${documentId === null ? '' : 'lg:sticky lg:top-3 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto'}`} data-release-documents="">
      {contents.documents.length >= FILTER_FROM && <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} aria-label={t('specs.releases.view.filter')} placeholder={t('specs.releases.view.filter')} className="h-9 w-full min-w-0 shrink-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-release-documents-filter="" />}
      {shown.length === 0 && <p role="status" className="text-label-sm text-foreground/70">{t('specs.releases.view.noMatch')}</p>}
      <ul className={`flex min-w-0 flex-col gap-4 ${documentId === null ? 'sm:grid sm:grid-cols-2 xl:grid-cols-3' : ''}`}>
        {shown.map((g) => (
          <li key={g.id} className="flex min-w-0 flex-col gap-1" data-release-group={g.spec ? g.spec.slug : g.id}>
            <h3 className="px-2 text-label-sm font-semibold wrap-anywhere">{g.title ?? t(g.labelKey!)}</h3>
            <ul className="flex min-w-0 flex-col">
              {g.documents.map(({ document: d, depth }) => (
                <li key={d.documentId} ref={d.documentId === documentId ? current : undefined} style={{ paddingInlineStart: `${Math.min(depth, 8) * 0.75}rem` }}>
                  <ShellLink href={path(d.documentId)} aria-current={d.documentId === documentId ? 'page' : undefined} className={`flex min-w-0 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-label-sm focus-visible:ring-inset ${d.documentId === documentId ? 'bg-accent-tint font-medium text-accent' : 'hover:bg-fill-hover'}`} data-release-document={d.documentId}>
                    <span className="min-w-0 wrap-anywhere">{nameInSpec(d) ?? d.title}</span>
                    {d.approved && <span className="shrink-0 text-foreground/70">{t('specs.releases.view.approved')}</span>}
                  </ShellLink>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Documents({ org, project, releaseId, documentId, client, contents, settled }: PageProps & { documentId: string | null; contents: ReleaseContents; settled: RefObject<boolean> }) {
  const path = (id: string) => releaseDocumentPath(org.slug, project.key, releaseId, id)
  if (documentId === null) return <DocumentList contents={contents} documentId={null} path={path} />
  return (
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <div className="order-2 min-w-0 lg:order-1"><DocumentList contents={contents} documentId={documentId} path={path} /></div>
      <div className="order-1 min-w-0 lg:order-2"><OpenDocument key={documentId} org={org} project={project} releaseId={releaseId} documentId={documentId} client={client} contents={contents} settled={settled} /></div>
    </div>
  )
}

function OpenDocument({ org, project, releaseId, documentId, client, contents, settled }: PageProps & { documentId: string; contents: ReleaseContents; settled: RefObject<boolean> }) {
  const { t } = useTranslation()
  const documentName = useDocumentName()
  const [text, retry] = useLoaded(`${releaseId}:${documentId}`, () => client.call('specs.releases.document', { params: { orgId: org.orgId, releaseId, documentId } }))
  const [elsewhere, setElsewhere] = useState<Extract<FrozenLink, { kind: 'elsewhere' }> | null>(null)
  const notice = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLElement | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const held = contents.documents.find((d) => d.documentId === documentId)
  const place = useMemo<FrozenPlace | null>(
    () => (held ? { orgSlug: org.slug, projectKey: project.key, releaseId, document: held, byPath: new Map(contents.documents.map((d) => [d.path, d])), documents: contents.documents, origin: window.location.origin } : null),
    [contents.documents, held, org.slug, project.key, releaseId],
  )
  // a document chosen on this page: the reader is at its start
  useEffect(() => {
    if (settled.current && window.location.hash === '') heading.current?.focus()
  }, [settled])
  useEffect(() => {
    if (elsewhere) notice.current?.focus()
  }, [elsewhere])
  const close = () => {
    setElsewhere(null)
    back.current?.focus()
  }

  if (!held || !place) return <p role="status" className="text-label-sm" data-release-document-missing="">{t('specs.releases.view.documentNotHeld')}</p>
  const title = documentName(held)
  return (
    <article className="flex min-w-0 flex-col gap-3" data-release-open-document={documentId}>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 ref={heading} tabIndex={-1} className="text-xl font-semibold tracking-tight wrap-anywhere outline-none">{title}</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-label-sm text-foreground/70">
          {(!held.spec || held.kind === 'contract') && <span>{t(DOCUMENT_KIND_KEYS[held.kind])}</span>}
          {held.approved && <ApprovedMark approved />}
          <code className="min-w-0 font-mono wrap-anywhere">{held.path}</code>
        </div>
        <ShellLink href={releaseComparePath(org.slug, project.key, releaseId, null, documentId)} className="w-fit text-label-sm font-medium text-accent underline underline-offset-2" data-release-document-compare="">{t('specs.releases.view.compareDocument')}</ShellLink>
      </div>
      {elsewhere && (
        <div ref={notice} role="alert" tabIndex={-1} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-sunken p-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-frozen-notice={elsewhere.now ? 'app' : 'file'}>
          <p className="wrap-anywhere">{elsewhere.path ? t('specs.releases.view.linkFile', { path: elsewhere.path }) : elsewhere.now ? t('specs.releases.view.linkApp') : t('specs.releases.view.linkNothing')}</p>
          <div className="flex flex-wrap gap-2">
            {elsewhere.now && <a href={elsewhere.now} target="_blank" rel="noopener" className={SECONDARY_BUTTON_CLASS} data-frozen-now="">{t('specs.releases.view.openNow')}</a>}
            <SecondaryButton onClick={close} data-frozen-notice-close="">{t('specs.releases.view.stay')}</SecondaryButton>
          </div>
        </div>
      )}
      {text.status === 'loading' && <SkeletonRows rows={8} label={t('specs.releases.view.loading')} />}
      {text.status === 'error' && <SpecsProblemNotice problem={releaseProblem(text.error)} onRetry={retryUnlessGone(text.error, retry)} />}
      {text.status === 'ready' && (
        <FrozenDocument
          orgId={org.orgId}
          projectId={project.id}
          document={text.value}
          place={place}
          client={client}
          onElsewhere={(link, from) => {
            back.current = from
            setElsewhere(link)
          }}
        />
      )}
    </article>
  )
}

const PHASE_KEYS: Readonly<Record<string, string>> = { requirements: DOCUMENT_KIND_KEYS.requirements, bugfix: DOCUMENT_KIND_KEYS.bugfix, design: DOCUMENT_KIND_KEYS.design, tasks: DOCUMENT_KIND_KEYS.tasks }

/** A phase's words (`requirements`, …); a phase this version does not know keeps its own name. */
export function usePhaseWords(): (phase: string) => string {
  const { t } = useTranslation()
  return (phase) => (Object.hasOwn(PHASE_KEYS, phase) ? t(PHASE_KEYS[phase]!) : phase)
}

function Approvals({ contents }: { contents: ReleaseContents }) {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  const phaseWords = usePhaseWords()
  const specs = contents.specs.filter((s) => s.phases.length > 0)
  if (specs.length === 0) return <p className="text-label-sm text-foreground/70" data-release-approvals="">{t('specs.releases.view.noApprovals')}</p>
  return (
    <section aria-label={t('specs.releases.view.approvals')} data-release-approvals="">
      <ul className="flex min-w-0 flex-col gap-4">
        {specs.map((s) => (
          <li key={s.id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4`} data-release-approvals-spec={s.slug}>
            <h3 className="text-label font-semibold wrap-anywhere">{s.title}</h3>
            <ul className="flex min-w-0 flex-col divide-y divide-border">
              {s.phases.map((p) => {
                const given = contents.approvals.filter((a) => a.specId === s.id && a.phase === p.phase)
                return (
                  <li key={p.phase} className="flex min-w-0 flex-col gap-1 py-2 text-label-sm" data-release-phase={p.phase}>
                    <span className="flex flex-wrap items-center gap-2"><span className="font-medium">{phaseWords(p.phase)}</span><ApprovedMark approved={p.approved} /></span>
                    {given.map((a, i) => (
                      <span key={i} className="text-foreground/70 wrap-anywhere">
                        {a.step && <>{a.step}: </>}
                        {t('specs.releases.view.approvedBy', { name: approverName({ displayName: a.name, guest: a.guest, standingInFor: a.standingInFor }, nameWords(t, 'specs.releases.view.formerPerson')), time: dateTime(a.approvedAt) })}
                        {a.signature && <span className="block" data-release-signature={a.signature.id}>{t('specs.signatures.history', { meaning: a.signature.meaning, time: printedMoment(a.signature) })}</span>}
                      </span>
                    ))}
                  </li>
                )
              })}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}

type Named = { kind: ReleaseDocument['kind']; title: string; spec: { title: string } | null }

/** What a document of a spec is called beside its spec: its kind, or an API contract's file name (a spec can have several); null for another document. */
export function useNameInSpec(): (d: Named) => string | null {
  const { t } = useTranslation()
  return (d) => (d.spec === null ? null : d.kind === 'contract' ? d.title : t(DOCUMENT_KIND_KEYS[d.kind]))
}

/** A document's name as the comparison and the lists say it: its spec with its kind, or its own title. */
export function useDocumentName(): (d: Named) => string {
  const nameInSpec = useNameInSpec()
  return (d) => (d.spec ? `${d.spec.title}: ${nameInSpec(d)}` : d.title)
}
