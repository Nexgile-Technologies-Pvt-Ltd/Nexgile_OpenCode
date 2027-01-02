/**
 * The page of a box beside the map (MAP-2, `?sheet=box:<tab>:<box>`): its text, its code, the work on it, and what it is tied to, each one press
 * away. The text is that of its own document, or of the one that describes it; the work is what is connected to that document.
 *
 * Whoever may change designs finds the forms here: its name and line, and a new arrow.
 */
import { useMemo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Pencil, Workflow } from 'lucide-react'
import type { DesignMap, DesignMapBox, DesignMapChanged, DesignMapDocument, OpenConnectionNode, SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { formatDate, formatList } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { PassageText, useDocumentToRead } from '../comments/PassageSheet'
import { hrefOfNode, isUnproved, lineWords, wholeTitle } from '../connections/connections-model'
import { openConnections } from '../connections/open-connections'
import { useWords } from '../connections/ConnectionsMap'
import { KIND_ICONS as CONNECTION_ICONS } from '../connections/kind-icons'
import { useConnections } from '../connections/use-connections'
import { WarningNotRead } from '../components/choices'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SideSheet, type SheetContent } from '../components/SideSheet'
import { openSheet, type SheetRef } from '../components/sheet-address'
import { loadLinks, useDocumentLinks } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { MarkButton } from '../do-not-touch/MarkButton'
import { MarksBlock } from '../do-not-touch/MarksBlock'
import { designComponentPath, differencePath, workItemPath } from '../paths'
import { ConcludedNote } from './ConcludedNote'
import { AboutCode, AboutFeatures, AboutFlags, AboutTests, AboutWork, WithAbout } from './AboutLists'
import { boxSheet, type BoxTab } from './map-address'
import { featuresOn, type MapFeatureIndex } from './map-features'
import { itemOf, marksOfLevel } from './map-model'
import { namesOf, readableDesign } from './map-reading'
import { workWords } from './map-states'
import { boxWords, calledInCode, KIND_KEYS } from './map-words'
import { documentHref } from './MapTree'
import { useMapLevel } from './useDesignMap'
import type { ReadAbout } from './useMapFeatures'

const TAB_KEYS: Readonly<Record<BoxTab, string>> = { text: 'specs.designMap.box.text', features: 'specs.designMap.box.features', flags: 'specs.designMap.box.flags', tests: 'specs.designMap.box.tests', code: 'specs.designMap.box.code', work: 'specs.designMap.box.work', arrows: 'specs.designMap.box.arrows' }

export interface BoxSheetProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  system: DesignMap
  sheet: SheetRef
  box: string
  tab: BoxTab
  /** What this person may see of a box. */
  tabs: readonly BoxTab[]
  /** More of them come with an answer that is on its way. */
  tabsWait?: boolean
  /** Null for somebody who may not change the map. */
  onChangeWords: ((box: DesignMapBox) => void) | null
  onNewArrow: ((box: DesignMapBox) => void) | null
  /** Somebody confirmed what an agent concluded (DGN-1); null for somebody who may not change the map. */
  onConfirmed: ((answer: DesignMapChanged) => void) | null
  onStale(): void
  /** What the code calls it stands under its name. */
  withCalled: boolean
  isReading: boolean
  /** This person may say which side of a difference is right. */
  mayDecide: boolean
  /** DGN-4: the features that live on it, and what stands behind them; null while the map has none. */
  features?: BoxFeatures | null
}
export interface BoxFeatures {
  index: MapFeatureIndex
  read: ReadAbout
  /** Looks at one on the map. */
  onLook(feature: string): void
}

export function BoxSheet({ org, project, client, system, sheet, box: id, tab: asked, tabs, tabsWait = false, onChangeWords, onNewArrow, onConfirmed, onStale, withCalled, isReading, mayDecide, features = null }: BoxSheetProps) {
  const { t } = useTranslation()
  const box = system.boxes.find((b) => b.id === id) ?? null
  const tab = tabs.includes(asked) ? asked : 'text'
  const at = { orgSlug: org.slug, projectKey: project.key }
  const [document] = box?.documents ?? []
  if (!box) return <SideSheet sheet={sheet} makesRoom title="" is={isReading ? 'loading' : 'missing'} />
  // those of its pieces are its own too
  const own = new Set([box.id, ...system.boxes.flatMap((b) => (b.parent === box.id ? [b.id] : []))])
  const differences = system.differences.filter((d) => d.boxes.some((one) => own.has(one)))
  const { state } = boxWords(t, itemOf(box))
  const called = withCalled ? calledInCode(box) : null
  const href = (document && documentHref(at, document)) ?? (box.component ? designComponentPath(org.slug, project.key, box.component) : null)
  const editWords = box.changes.length > 0 ? onChangeWords : null
  const actions = editWords || onNewArrow ? (
    <div className="box-sheet-actions" data-print-hide="">
      {editWords && (
        <SecondaryButton onClick={() => editWords(box)} data-box-change-words="">
          <Pencil aria-hidden="true" className="me-1.5 inline size-3.5" />
          {t(!box.line ? 'specs.designMap.box.sayLine' : box.changes.includes('name') ? 'specs.designMap.box.changeWords' : 'specs.designMap.box.changeLine')}
        </SecondaryButton>
      )}
      {onNewArrow && <SecondaryButton onClick={() => onNewArrow(box)} data-box-new-arrow=""><ArrowRight aria-hidden="true" className="me-1.5 inline size-3.5 rtl:rotate-180" />{t('specs.designMap.box.newArrow')}</SecondaryButton>}
    </div>
  ) : undefined
  return (
    <SideSheet sheet={sheet} makesRoom title={<span title={box.name} dir="auto">{box.name}</span>} beside={actions} is="ready" {...(href ? { openFull: href } : {})}>
      <div className="box-sheet" data-box-sheet={box.id} data-box-tab={tab}>
        <header>
          <p className="box-sheet-kind">
            {t(KIND_KEYS[box.kind])}
            {state && <span data-state={state.is} className="map-row-state">{state.words}</span>}
            {box.checkedAt && <span>{t('specs.designMap.box.checked', { date: formatDate(box.checkedAt) })}</span>}
            {called !== null && <span dir="auto" className="wrap-anywhere" data-box-called="">{t('specs.designMap.box.called', { name: called })}</span>}
          </p>
          {box.line ? <p dir="auto" className="wrap-anywhere" data-box-line="">{box.line}</p> : <p className="text-muted-foreground" data-box-no-line="">{t('specs.designMap.box.noLine')}</p>}
          {box.concludedFrom && <ConcludedNote key={box.id} box={box} at={at} orgId={org.orgId} projectId={project.id} client={client} onConfirmed={onConfirmed} onStale={onStale} />}
          {differences.length > 0 && (
            <ul className="flex flex-wrap gap-2" aria-label={t('specs.designMap.facts.differences')} data-print-hide="">
              {differences.map((d) => <li key={d.number}><ShellLink href={differencePath(at.orgSlug, at.projectKey, d.number)} className="connections-action" data-box-difference={d.number}>{t('specs.designMap.facts.differenceNowhere', { number: d.number })}: {t(d.state === 'decided' ? 'specs.designMap.state.decided' : d.isMine ? 'specs.designMap.facts.waitsForYou' : 'specs.designMap.facts.waits')}</ShellLink></li>)}
            </ul>
          )}
        </header>
        <MarksBlock at={at} marks={marksOfLevel(system, box.id)} mayDecide={mayDecide} />
        {tabsWait && <div className="absolute size-0" data-answer-waits="" />}
        <div className="map-switch box-tabs" role="group" aria-label={t('specs.designMap.box.tabs')}>
          {tabs.map((one) => <button key={one} type="button" aria-pressed={tab === one} onClick={() => openSheet(boxSheet(box.id, one))} data-box-show={one}>{t(TAB_KEYS[one])}</button>)}
        </div>
        {tab === 'text' && <BoxText org={org} at={at} system={system} documents={box.documents} />}
        {tab === 'code' && <Code org={org} project={project} client={client} box={box} />}
        {tab === 'work' && <Work org={org} project={project} client={client} box={box} document={document ?? null} />}
        {features && tab === 'features' && <AboutFeatures features={featuresOn(features.index, [...own])} onLook={features.onLook} />}
        {features && tab !== 'features' && tab !== 'text' && tab !== 'arrows' && (
          <WithAbout read={features.read}>
            {(about) => {
              if (tab === 'flags') return <AboutFlags about={about} index={features.index} at={at} />
              if (tab === 'tests') return <AboutTests about={about} at={at} />
              const isWork = tab === 'work'
              if ((isWork ? about.work.count : about.code.count) === 0) return null
              return (
                <section className="flex flex-col gap-1.5" data-box-of-features={tab}>
                  <h3 className="font-semibold">{t(isWork ? 'specs.designMap.features.workOf' : 'specs.designMap.features.codeOf')}</h3>
                  {isWork ? <AboutWork about={about} at={at} /> : <AboutCode about={about} index={features.index} />}
                </section>
              )
            }}
          </WithAbout>
        )}
        {tab === 'arrows' && <Arrows org={org} project={project} client={client} system={system} box={box} />}
      </div>
    </SideSheet>
  )
}

const Nothing = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground" data-box-nothing="">{children}</p>
/** Something that is read on its own: what stands there meanwhile. */
function Waits({ is }: { is: Exclude<SheetContent, 'ready'> }) {
  const { t } = useTranslation()
  if (is === 'loading') return <SkeletonRows rows={5} label={t('specs.project.loading')} />
  if (is === 'missing') return <Nothing>{t('specs.designMap.box.gone')}</Nothing>
  return <SpecsProblemNotice problem={is.problem} onRetry={is.onRetry} retrying={is.isRetrying ?? false} />
}

/** The document of the box, to read, with its page one press away. */
export function BoxText({ org, at, system, documents }: { org: CurrentOrg; at: { orgSlug: string; projectKey: string }; system: DesignMap; documents: readonly DesignMapDocument[] }) {
  const { t, i18n } = useTranslation()
  const [document, ...others] = documents
  const { is, document: stored } = useDocumentToRead(org.orgId, document?.id ?? null)
  const locale = i18n.language || 'en'
  const text = useMemo(() => stored && { ...stored, markdown: readableDesign(stored.markdown, { nameOf: namesOf(system.boxes), sendsTo: (names) => t('specs.designMap.says.to', { names: formatList(names, { locale }) }) }) }, [stored, system.boxes, t, locale])
  if (!document) return <Nothing>{t('specs.designMap.box.noText')}</Nothing>
  const link = (doc: DesignMapDocument) => {
    const href = documentHref(at, doc)
    return href && <ShellLink href={href} className="connections-action" data-box-document={doc.id}>{t('specs.designMap.box.openDocument', { title: doc.title })}</ShellLink>
  }
  return (
    <div className="flex min-w-0 flex-col gap-3" data-box-text={document.id}>
      <div className="flex flex-wrap gap-2" data-print-hide="">{link(document)}</div>
      {is === 'ready' ? text && <PassageText document={text} name={document.title} quote={null} anchor={null} mark="differs" orgId={org.orgId} /> : <Waits is={is} />}
      {others.length > 0 && (
        <section className="flex flex-col gap-1.5">
          <h3 className="font-semibold">{t('specs.designMap.box.alsoIn')}</h3>
          <div className="flex flex-wrap gap-2">{others.map((doc) => <span key={doc.id}>{link(doc)}</span>)}</div>
        </section>
      )}
    </div>
  )
}

/** A folder waits for the name of a file in it: what is marked are files. */
const fileToName = (path: string): string => (/(?:^|\/)[a-z0-9_-]+$/.test(path) ? `${path}/` : path)
const placeText = ({ repository, path }: DesignMapBox['code'][number]): string => (path === '' ? (repository ?? '/') : path)
/** Where it is in the code, and which of these places are not there. */
function Code({ org, project, client, box }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; box: DesignMapBox }) {
  const { t } = useTranslation()
  if (box.code.length === 0) return <Nothing>{t(box.kind === 'outside' ? 'specs.designMap.box.noCodeOutside' : 'specs.designMap.box.noCode')}</Nothing>
  const [document] = box.documents
  const list = (hrefs: ReadonlyMap<string, { url: string | null; isMissing: boolean }>) => (
    <ul className="flex flex-col gap-2" data-box-code={box.code.length}>
      {box.code.map((place) => {
        const known = hrefs.get(place.path)
        const words = placeText(place)
        // the look at the links of its text knows the commit; a place that only a block names is opened on the default branch
        const url = known?.url ?? (known?.isMissing ? null : place.url)
        return (
          <li key={`${place.repository} ${place.path}`} className="flex min-w-0 flex-col" data-box-place={place.path}>
            {url ? <a href={url} target="_blank" rel="noopener noreferrer nofollow" dir="ltr" className="self-start font-mono underline underline-offset-2 wrap-anywhere pointer-coarse:py-3" data-box-place-open="">{words}</a> : <code dir="ltr" className="self-start font-mono wrap-anywhere">{words}</code>}
            {place.repository && <span className="text-muted-foreground wrap-anywhere">{place.repository}</span>}
            {known?.isMissing && <span className="map-row-state" data-state="differs">{t('specs.designMap.box.notThere')}</span>}
            {!known?.isMissing && place.path !== '' && <MarkButton place={{ path: fileToName(place.path), ...(place.repository ? { repository: place.repository } : {}) }} named />}
          </li>
        )
      })}
    </ul>
  )
  return document ? <Linked org={org} project={project} client={client} documentId={document.id}>{list}</Linked> : list(new Map())
}

/** The links of the document say where on the Git host a place is, and whether it was found there. That this could not be read is said: a place without a note counts as found. */
function Linked({ org, project, client, documentId, children }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; documentId: string; children(hrefs: ReadonlyMap<string, { url: string | null; isMissing: boolean }>): ReactNode }) {
  const view = useDocumentLinks(org.orgId, project.id, documentId, client)
  const { list } = view
  const hrefs = useMemo(() => new Map((list?.items ?? []).flatMap((l) => (l.kind === 'code' ? [[l.href.replace(/^\.?\/+|\/+$/g, ''), { url: l.url ?? null, isMissing: l.status === 'missing' }] as const] : []))), [list])
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {view.status === 'error' && list === null && <WarningNotRead of="codePlaces" error={view.error} again={() => void loadLinks(client, org.orgId, documentId)} />}
      {children(hrefs)}
    </div>
  )
}

const IS_WORK = new Set<OpenConnectionNode['kind']>(['work_item', 'pull_request', 'test'])
/** What somebody works on now, as the map counts it, before everything that is connected to its text. */
function Work({ org, project, client, box, document }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; box: DesignMapBox; document: DesignMapDocument | null }) {
  const { t } = useTranslation()
  const connected = document ? <Connected org={org} project={project} client={client} document={document} /> : <Nothing>{t('specs.designMap.box.noWork')}</Nothing>
  if (box.workCount === 0) return connected
  const more = box.workCount - box.work.length
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section className="flex flex-col gap-1.5" data-box-work-now={box.workCount}>
        <h3 className="font-semibold">{t('specs.designMap.work.now')}</h3>
        <ul className="flex flex-col gap-1.5">
          {box.work.map((w) => (
            <li key={w.id}>
              <ShellLink href={workItemPath(org.slug, project.key, w.key)} className="connections-row" data-box-work-key={w.key}>
                <CONNECTION_ICONS.work_item aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span className="flex min-w-0 flex-col">
                  <span className="connections-row-line">{w.key}, {workWords(t, w)}</span>
                  <span className="wrap-anywhere" dir="auto">{w.title}</span>
                </span>
              </ShellLink>
            </li>
          ))}
          {more > 0 && <li className="text-muted-foreground">{t('specs.designMap.work.more', { count: more })}</li>}
        </ul>
      </section>
      {document && <section className="flex flex-col gap-1.5"><h3 className="font-semibold">{t('specs.designMap.work.connected')}</h3>{connected}</section>}
    </div>
  )
}

/** The items, pull requests and tests that hang on its document, and the map of everything connected to it. */
function Connected({ org, project, client, document }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; document: DesignMapDocument }) {
  const { t } = useTranslation()
  const of = `document:${document.id}`
  const { answer, problem, isGone, isReading, reload } = useConnections(client, { orgId: org.orgId, projectId: project.id }, of, [])
  const words = useWords(serverNow())
  if (!answer) return <Waits is={isGone ? 'missing' : problem ? { problem, onRetry: reload, isRetrying: isReading } : 'loading'} />
  const work = answer.nodes.filter((n): n is OpenConnectionNode => !('hidden' in n) && IS_WORK.has(n.kind))
  return (
    <div className="flex min-w-0 flex-col gap-3" data-box-work={work.length}>
      {answer.missing.length > 0 && <Notice>{t('specs.designMap.box.workMissing')} <SecondaryButton onClick={reload} disabled={isReading}>{t('specs.project.retry')}</SecondaryButton></Notice>}
      {work.length === 0 ? <Nothing>{t('specs.designMap.box.noWork')}</Nothing> : (
        <ul className="flex flex-col gap-1.5">
          {work.map((node) => {
            const Icon = CONNECTION_ICONS[node.kind]
            const link = hrefOfNode(node, { orgSlug: org.slug, projectKey: project.key })
            const inside = (
              <>
                <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                <span className="flex min-w-0 flex-col">
                  <span className="connections-row-line">{lineWords(node, words)}</span>
                  <span className="wrap-anywhere" dir="auto">{wholeTitle(node)}</span>
                </span>
              </>
            )
            const row = { className: 'connections-row', 'data-box-work-item': node.key ?? node.ref, 'data-unproved': isUnproved(node) ? '' : undefined }
            return <li key={node.ref}>{link === null ? <span {...row}>{inside}</span> : link.isOutside ? <a href={link.href} target="_blank" rel="noopener noreferrer" {...row}>{inside}</a> : <ShellLink href={link.href} {...row}>{inside}</ShellLink>}</li>
          })}
        </ul>
      )}
      <button type="button" onClick={() => openConnections(of)} className="connections-action self-start" data-box-connections="" data-print-hide="">
        <Workflow aria-hidden="true" className="size-4 shrink-0" />
        {t('specs.designMap.box.connections')}
      </button>
    </div>
  )
}

/** What it uses and what uses it, down to the pieces, and the pieces it is made of; each opens there. */
function Arrows({ org, project, client, system, box }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient; system: DesignMap; box: DesignMapBox }) {
  const { t } = useTranslation()
  // the arrows between the pieces are in the answer about their part; a piece that several share stands on the system's level
  const { map: part } = useMapLevel(client, org.orgId, project.id, box.parent ?? (box.pieces > 0 ? box.id : null))
  const byId = new Map([...(part?.boxes ?? []), ...system.boxes].map((b) => [b.id, b]))
  // the level of the part knows which piece it is; the system only knows the part
  const arrows = [...new Map([...system.arrows, ...(part?.arrows ?? [])].map((a) => [`${a.from}\n${a.to}`, a])).values()]
  const rows = (ends: Array<{ id: string; word: string | null }>) => ends.flatMap(({ id, word }) => {
    const other = byId.get(id)
    return other ? [<li key={id}><button type="button" className="connections-row" onClick={() => openSheet(boxSheet(id, 'arrows'), { isInside: true })} data-box-to={id}><span className="flex min-w-0 flex-col"><span className="connections-row-line">{t(KIND_KEYS[other.kind])}{word !== null && <>: <bdi>{word}</bdi></>}</span><span className="wrap-anywhere" dir="auto">{other.name}</span></span></button></li>] : []
  })
  const groups = [
    { id: 'to', title: t('specs.designMap.box.to'), rows: rows(arrows.filter((a) => a.from === box.id).map((a) => ({ id: a.to, word: a.word }))) },
    { id: 'from', title: t('specs.designMap.box.from'), rows: rows(arrows.filter((a) => a.to === box.id).map((a) => ({ id: a.from, word: a.word }))) },
    { id: 'pieces', title: t('specs.designMap.box.pieces'), rows: rows(system.boxes.filter((b) => b.parent === box.id).map((b) => ({ id: b.id, word: null }))) },
    { id: 'part', title: t('specs.designMap.box.partOf'), rows: rows(box.parent === null ? [] : [{ id: box.parent, word: null }]) },
  ].filter((g) => g.rows.length > 0)
  if (groups.length === 0) return <Nothing>{t('specs.designMap.box.noArrows')}</Nothing>
  return <div className="flex min-w-0 flex-col gap-4" data-box-arrows="">{groups.map((g) => <section key={g.id} className="flex flex-col gap-1.5" data-box-arrow-group={g.id}><h3 className="font-semibold">{g.title}</h3><ul className="flex flex-col gap-1.5">{g.rows}</ul></section>)}</div>
}
