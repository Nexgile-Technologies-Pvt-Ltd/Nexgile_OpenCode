/**
 * WHL-2: what a feature of the tree is made of, beside the tree (`?sheet=feature:<id>`): where the sources differ, its places in the code and
 * its documents. A place shows its files, and a file its text, read at the Git host at that moment (`specs.recovery.tree.place`); a document
 * opens at the page that speaks of the feature.
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, BookOpen, CalendarClock, ChevronDown, ChevronRight, CodeXml, FileText, Lightbulb, Mic, NotebookText, Pencil, Scale, SquareCheckBig, MessageSquare, Text, type LucideIcon } from 'lucide-react'
import type { KnowledgeFile, RecoveryDifferenceKind, RecoveryFeature, RecoveryPlaceError, RecoverySourceKind, RecoveryTreePlace, RecoveryTreePlaceView, RecoveryTreeSource } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { platform } from '../../shell/platform'
import { KindChip, type FindingKind } from '../components/KindChip'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SideSheet } from '../components/SideSheet'
import type { SheetRef } from '../components/sheet-address'
import { SPECS_LINK } from '../components/specs-styles'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { knowledgeDownloadPath } from '../knowledge/model'
import { KnowledgePreview, previewOffered } from '../knowledge/KnowledgePreview'
import { featurePath, knowledgeFilePath, projectDocPath } from '../paths'
import { codeHost } from '../sources/model'
import type { RunParams } from './dialogs'
import type { RecoveryProblem } from './model'
import { PlaceName } from './parts'
import { BUILT_KEYS, sourceTitle, treeProblem, type BuiltState } from './product-tree'

export const FEATURE_SHEET = 'feature'
export const featureSheet = (id: string): SheetRef => ({ kind: FEATURE_SHEET, id })

const KINDS: Record<RecoveryDifferenceKind, FindingKind> = { contradicts: 'contradicts', missing: 'missing', unclear: 'unclear', written_twice: 'twice', differs: 'differs' }
const SOURCE_ICONS: Record<RecoverySourceKind, LucideIcon> = { repository: CodeXml, document: FileText, recording: Mic, tickets: SquareCheckBig, message: MessageSquare, page: NotebookText, description: Text, answers: MessageSquare, decision: Scale, other: BookOpen }
const ERROR_KEYS = {
  not_yours: 'specs.recovery.tree.place.notYours',
  hidden: 'specs.recovery.tree.place.hidden',
  host: 'specs.recovery.tree.place.host',
  gone: 'specs.recovery.tree.place.gone',
  no_text: 'specs.recovery.tree.place.noText',
} as const satisfies Record<RecoveryPlaceError, string>

export interface FeatureSheetProps {
  sheet: SheetRef
  /** Null: the tree has no such feature (any more). */
  feature: RecoveryFeature | null
  isReading: boolean
  /** WHL-7: the product has no code. */
  isNew: boolean
  /** How far the code is with the page that the project has of it; null: it has none, or nobody compared them. */
  built: BuiltState | null
  /** The features that it is under, the first one first. */
  above: readonly RecoveryFeature[]
  before: SheetRef | null
  after: SheetRef | null
  org: { orgId: string; slug: string }
  projectKey: string
  client: SpecsClient
  params: RunParams
  /** Null for who may not change it. */
  onRename: (() => void) | null
}

export function FeatureSheet({ sheet, feature: f, isReading, isNew, built, above, before, after, org, projectKey, client, params, onRename }: FeatureSheetProps) {
  const { t } = useTranslation()
  if (!f) return <SideSheet sheet={sheet} title="" is={isReading ? 'loading' : 'missing'} />
  return (
    <SideSheet sheet={sheet} title={<span dir="auto" title={f.name}>{f.name}</span>} beside={<span className="shrink-0 rounded-md bg-accent-tint px-1.5 py-0.5 text-caption font-medium text-accent">{f.code}</span>} before={before} after={after}>
      <div className="flex min-w-0 flex-col gap-5 p-5 text-label-sm" data-tree-sheet={f.id}>
        <header className="flex min-w-0 flex-col gap-2">
          {above.length > 0 && <p className="text-secondary wrap-anywhere">{t('specs.recovery.tree.sheet.under', { path: above.map((a) => a.name).join(' › ') })}</p>}
          <p dir="auto" className={`wrap-anywhere ${f.sentence ? '' : 'text-secondary'}`}>{f.sentence || t('specs.recovery.tree.sheet.noSentence')}</p>
          {f.idea !== undefined && <p className="flex min-w-0 items-start gap-2 rounded-md bg-foreground/[0.06] px-3 py-2" data-tree-sheet-idea=""><Lightbulb aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" /><span dir="auto" className="min-w-0 wrap-anywhere"><b className="font-medium">{t('specs.recovery.tree.new.idea')}:</b> {t('specs.recovery.tree.new.ideaWhy', { why: f.idea })}</span></p>}
          {f.later && <p className="flex min-w-0 items-start gap-2 rounded-md bg-sunken px-3 py-2" data-tree-sheet-later=""><CalendarClock aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-secondary" /><span className="min-w-0 wrap-anywhere"><b className="font-medium">{t('specs.recovery.tree.new.later')}:</b> {t('specs.recovery.tree.new.laterWhy')}</span></p>}
          {onRename && <SecondaryButton className="w-fit gap-2" onClick={onRename} data-tree-sheet-rename=""><Pencil aria-hidden="true" className="size-4" />{t('specs.recovery.tree.act.rename')}</SecondaryButton>}
        </header>
        {f.documentName && (
          <Section title={t('specs.recovery.tree.built.page')}>
            {built && <p className="wrap-anywhere" data-tree-sheet-built={built}><b className="font-medium">{t(BUILT_KEYS[built].word)}.</b> {t(BUILT_KEYS[built].why)}</p>}
            <ShellLink href={featurePath(org.slug, projectKey, f.documentName)} className={`${OPENER} ${SPECS_LINK}`} data-tree-page={f.documentName}><NotebookText aria-hidden="true" className="size-4 shrink-0 text-secondary" /><span className="min-w-0 flex-1 wrap-anywhere">{t('specs.recovery.tree.built.open')}</span></ShellLink>
          </Section>
        )}
        {f.differences.length > 0 && (
          <Section title={t('specs.recovery.tree.sheet.differs')}>
            <ul className="flex min-w-0 flex-col gap-2">
              {f.differences.toSorted((a, b) => Number(a.known ?? false) - Number(b.known ?? false)).map((d, i) => (
                <li key={i} className="flex min-w-0 flex-col items-start gap-1.5 rounded-lg border border-border bg-sunken p-3" data-tree-difference={d.kind}>
                  <KindChip kind={d.notBuilt ? 'missing' : KINDS[d.kind]} />
                  <p dir="auto" className="max-w-full whitespace-pre-line wrap-anywhere">{d.text}</p>
                  {d.known && <p className="text-secondary" data-tree-difference-known="">{t('specs.recovery.tree.sheet.known')}</p>}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {!isNew && <Section title={t('specs.recovery.tree.sheet.code')}>
          {f.places.length === 0 && <p className="text-secondary" data-tree-no-code="">{t('specs.recovery.tree.sheet.noCode')}</p>}
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {f.places.map((place) => <Place key={`${place.repository}\n${place.path}`} place={place} client={client} params={params} withRepository={new Set(f.places.map((p) => p.repository)).size > 1} />)}
          </ul>
        </Section>}
        {(f.sources.length > 0 || (isNew && f.idea === undefined)) && (
          <Section title={t(isNew ? 'specs.recovery.tree.new.sheet.sources' : 'specs.recovery.tree.sheet.sources')}>
            {f.sources.length === 0 && <p className="text-secondary" data-tree-no-source="">{t(f.changed.includes('added') && f.changedBy === 'person' ? 'specs.recovery.tree.new.sheet.noSourcePerson' : 'specs.recovery.tree.new.sheet.noSource')}</p>}
            <ul className="flex min-w-0 flex-col divide-y divide-border">
              {f.sources.map((source, i) => <Source key={i} source={source} org={org} projectKey={projectKey} client={client} />)}
            </ul>
          </Section>
        )}
      </div>
    </SideSheet>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className="text-label font-semibold">{title}</h3>
      {children}
    </section>
  )
}

const OPENER = 'flex min-h-11 w-full min-w-0 items-center gap-2 rounded-sm text-start hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent'

function Opener({ isOpen, controls, icon: Icon, children, more, onPress, ...data }: { isOpen: boolean; controls: string; icon: LucideIcon; children: ReactNode; more: string | null; onPress(): void; [data: `data-${string}`]: string }) {
  const Chevron = isOpen ? ChevronDown : ChevronRight
  return (
    <button type="button" className={OPENER} aria-expanded={isOpen} aria-controls={isOpen ? controls : undefined} onClick={onPress} {...data}>
      <Chevron aria-hidden="true" className={`size-4 shrink-0 text-secondary ${isOpen ? '' : 'rtl:rotate-180'}`} />
      <Icon aria-hidden="true" className="size-4 shrink-0 text-secondary" />
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
      {more && <span className="shrink-0 text-secondary">{more}</span>}
    </button>
  )
}

function Place({ place, client, params, withRepository }: { place: RecoveryTreePlace; client: SpecsClient; params: RunParams; withRepository: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const name = <>{withRepository && <span className="text-secondary">{place.repository}: </span>}<PlaceName path={place.path} /></>
  const more = place.alsoRead ? t('specs.recovery.tree.sheet.alsoRead') : t('specs.recovery.tree.sheet.files', { count: place.files, number: formatNumber(place.files) })
  // the repository is not connected any more
  if (place.repositoryId === null) return <li className="flex min-h-11 min-w-0 flex-wrap items-center gap-x-2 py-1.5 wrap-anywhere" data-tree-place={place.path}><span className="min-w-0 flex-1">{name}</span><span className="text-secondary">{t('specs.recovery.tree.place.disconnected')}</span></li>
  return (
    <li className="min-w-0" data-tree-place={place.path}>
      <Opener isOpen={isOpen} controls={id} icon={CodeXml} more={more} onPress={() => setOpen(!isOpen)} data-tree-place-open={place.path}>{name}</Opener>
      {isOpen && <div id={id} className="min-w-0 ps-6 pb-3"><PlaceFiles place={{ repositoryId: place.repositoryId, path: place.path }} client={client} params={params} /></div>}
    </li>
  )
}

/** The files of a place, and the text of the one that is open; of a place with one file its text at once. */
function PlaceFiles({ place, client, params }: { place: { repositoryId: string; path: string }; client: SpecsClient; params: RunParams }) {
  const { t } = useTranslation()
  const [list, setList] = useState<RecoveryTreePlaceView | null>(null)
  const [opened, setOpened] = useState<{ path: string; view: RecoveryTreePlaceView | null } | null>(null)
  const [problem, setProblem] = useState<RecoveryProblem | null>(null)
  const [isReading, setReading] = useState(true)
  const round = useRef(0)
  const box = useRef<HTMLDivElement>(null)
  const { orgId, projectId, runId } = params
  const { repositoryId, path } = place
  const read = useCallback(
    async (file: string | null) => {
      const mine = ++round.current
      setReading(true)
      setProblem(null)
      try {
        const view = await client.call('specs.recovery.tree.place', { params: { orgId, projectId, runId }, query: { repositoryId, path, ...(file === null ? {} : { file }) } })
        if (mine !== round.current) return
        if (file === null) setList(view)
        else setOpened({ path: file, view })
      } catch (error) {
        if (mine === round.current) setProblem(treeProblem(error))
      } finally {
        if (mine === round.current) setReading(false)
      }
    },
    [client, orgId, projectId, runId, repositoryId, path],
  )
  useEffect(() => {
    void read(null)
    return () => {
      round.current += 1
    }
  }, [read])
  const open = (file: string | null) => {
    // an answer for the one of before does not come any more
    round.current += 1
    setProblem(null)
    setReading(false)
    setOpened(file === null ? null : { path: file, view: null })
    if (file !== null) void read(file)
    // the button that was pressed goes with the list
    requestAnimationFrame(() => box.current?.focus({ preventScroll: true }))
  }
  const view = opened ? opened.view : list
  const text = view?.file ?? null
  const host = text?.url ? codeHost(text.url) : null
  return (
    <div ref={box} tabIndex={-1} className="flex min-w-0 flex-col gap-2 outline-none" data-tree-files={list?.files.length}>
      {opened && <button type="button" className={`inline-flex min-h-11 w-fit items-center gap-1.5 ${SPECS_LINK}`} onClick={() => open(null)} data-tree-files-back=""><ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />{t('specs.recovery.tree.place.back')}</button>}
      <SpecsProblemNotice problem={problem} onRetry={() => void read(opened?.path ?? null)} retrying={isReading} />
      {!view && !problem && <SkeletonRows rows={2} label={t('specs.recovery.tree.place.reading')} />}
      {view?.error && !problem && <p data-tree-place-error={view.error}>{t(ERROR_KEYS[view.error])}</p>}
      {!opened && view && !text && (
        <ul className="flex min-w-0 flex-col">
          {view.files.map((one) => <li key={one} className="min-w-0"><button type="button" dir="ltr" className={`min-h-8 max-w-full text-start font-mono break-all hover:text-accent pointer-coarse:min-h-11 ${SPECS_LINK}`} onClick={() => open(one)} data-tree-file={one}>{one}</button></li>)}
          {view.more > 0 && <li className="py-1 text-secondary">{t('specs.recovery.tree.place.more', { count: view.more, number: formatNumber(view.more) })}</li>}
        </ul>
      )}
      {text && !problem && (
        <>
          <p dir="ltr" className="text-start font-mono break-all" data-tree-text-of={text.path}>{text.path}</p>
          <pre dir="ltr" tabIndex={0} role="group" aria-label={t('specs.recovery.tree.place.text', { path: text.path })} className="max-h-[70vh] max-w-full min-w-0 overflow-auto rounded-md border border-border bg-foreground/5 p-3 text-start font-mono text-label-sm focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" data-tree-text="">{text.text}</pre>
          {text.cut && <p className="text-secondary">{t('specs.recovery.tree.place.cut')}</p>}
          {text.url && <a href={text.url} target="_blank" rel="noopener noreferrer nofollow" className={`w-fit ${SPECS_LINK}`} data-tree-host="">{host === null ? t('specs.sources.code.openHere') : t('specs.sources.code.openOn', { host })}<span className="sr-only"> {t('specs.sources.newTab')}</span></a>}
        </>
      )}
    </div>
  )
}

/** "page 12" of a document that has pages. */
const pageOf = (at: string | null): number | null => {
  const [, page] = /(?:^|\b)(?:page|p\.|seite|s\.)\s*(\d{1,5})\b/i.exec(at ?? '') ?? []
  return page ? Number(page) : null
}

function Source({ source: s, org, projectKey, client }: { source: RecoveryTreeSource; org: { orgId: string; slug: string }; projectKey: string; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const Icon = SOURCE_ICONS[s.kind]
  const { fileId } = s
  // a page of the project: its address is made of its name
  if (s.kind === 'page' && s.documentName) return <li className="min-w-0" data-tree-source-of="page"><ShellLink href={projectDocPath(org.slug, projectKey, s.documentName)} className={`${OPENER} ${SPECS_LINK}`}><Icon aria-hidden="true" className="ms-6 size-4 shrink-0 text-secondary" /><span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{s.title}</span></ShellLink></li>
  if (fileId === null) return <li className="flex min-h-11 min-w-0 items-center gap-2 py-1.5"><Icon aria-hidden="true" className="ms-6 size-4 shrink-0 text-secondary" /><span dir="auto" className="min-w-0 flex-1 wrap-anywhere">{sourceTitle(s, t)}</span>{s.at && <span dir="auto" className="max-w-[50%] shrink-0 text-secondary wrap-anywhere">{s.at}</span>}</li>
  return (
    <li className="min-w-0" data-tree-source={fileId}>
      <Opener isOpen={isOpen} controls={id} icon={Icon} more={s.at} onPress={() => setOpen(!isOpen)} data-tree-source-open={fileId}><span dir="auto">{s.title}</span></Opener>
      {isOpen && <div id={id} className="min-w-0 pb-3"><SourceFile fileId={fileId} page={pageOf(s.at)} orgId={org.orgId} href={knowledgeFilePath(org.slug, projectKey, fileId)} client={client} /></div>}
    </li>
  )
}

function SourceFile({ fileId, page, orgId, href, client }: { fileId: string; page: number | null; orgId: string; href: string; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const [file, setFile] = useState<KnowledgeFile | null>(null)
  const [problem, setProblem] = useState<RecoveryProblem | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let isThere = true
    setProblem(null)
    client.call('specs.knowledge.get', { params: { orgId, fileId } }).then(
      (read) => { if (isThere) setFile(read.file) },
      (error: unknown) => { if (isThere) setProblem(treeProblem(error)) },
    )
    return () => { isThere = false }
  }, [client, orgId, fileId, attempt])
  if (problem) return problem.gone || problem.notAllowed || problem.key === 'specs.recovery.errors.gone' ? <p data-tree-source-gone="">{t('specs.recovery.tree.place.sourceGone')}</p> : <SpecsProblemNotice problem={problem} onRetry={() => setAttempt((n) => n + 1)} />
  if (!file) return <SkeletonRows rows={3} label={t('specs.recovery.tree.place.reading')} />
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {previewOffered(file) && <KnowledgePreview orgId={orgId} client={platform} file={file} downloadHref={knowledgeDownloadPath(orgId, file.id, file.currentVersion)} locale={i18n.language || 'en'} startPage={page} />}
      <ShellLink href={href} className={`w-fit ${SPECS_LINK}`} data-tree-source-page="">{t('specs.recovery.tree.place.openSource')}</ShellLink>
    </div>
  )
}
