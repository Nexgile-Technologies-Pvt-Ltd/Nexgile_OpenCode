/**
 * **Designs** (MAP-2): the map of the whole system, `/o/:orgSlug/specs/:projectKey/design`. At the left what there is
 * (`MapTree.tsx`), in the middle the system as a picture (`MapPicture.tsx`), as a list (`MapList.tsx`) or as its documents, one press apart.
 *
 * - A press on a part opens it in place, with its pieces; a press on anything else opens its page beside the map (`BoxSheet.tsx`). The text, the
 *   code and the work of the open part are one press away, on the card over the picture and under its row in the list.
 * - The open part, the open groups, the place and the view are in the address (`map-address.ts`). Opening is a step of the browser's
 *   history; moving and zooming is none.
 * - What the boxes say is a switch under the picture and over the list (`MapLegend.tsx`, MAP-3), with what the words mean; the line below
 *   it is what is most important on the level (`MapFirstLine.tsx`). A sign on a box leads to the item that somebody works on.
 * - On a small window, and with text of twice the size, the list comes first: there the picture has no room for its words.
 * - The picture that is printed and saved is drawn beside it on light paper (`MapPaper`), and fits on one page.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ArrowRight, Box, Component, FilePlus2, Plus, X, type LucideIcon } from 'lucide-react'
import type { DesignMapBox, DesignMapChanged, DesignMapFact, DesignMapShow, SpecProjectDetail } from '@nexgile/platform-client'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { useSetFlag } from '../../shell/flags'
import { useScrollableMenu } from '../../shell/menu-scroll'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useLateHeadingFocus } from '../../shell/page-heading'
import { navigateShell, useShellHash, useShellSearch } from '../../shell/router'
import { useAgentDrawer } from '../agent/chat/drawer-state'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame, ProjectNotes } from '../components/ProjectFrame'
import { openSheet, passTo, useSheet } from '../components/sheet-address'
import { menuRow } from '../components/SpecMenu'
import { NewDesignDocDialog } from '../design-docs/NewDesignDocDialog'
import { DocumentFrame, InFrame, TREE_TITLE_ID } from '../editor/DocumentFrame'
import { TABS_WITHOUT_DOCUMENT } from '../editor/document-frame'
import { WaitingTreeLink } from '../differences/WaitingLinks'
import { useMedia } from '../hooks/use-media'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { PlaceTip } from '../help/PlaceTip'
import { useAskAgent } from '../help/useAskAgent'
import { designDocPath, recoveryPath, releasesPath, suggestionHref, workItemPath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { RoomNotice } from '../room/RoomNotice'
import '../components/print-sheet.css'
import { BoxSheet, BoxText } from './BoxSheet'
import { EmptyMap } from './EmptyMap'
import { CodeReadingCard, useCodeReading, Waiting } from './FromCode'
import { BOX_TABS, boxSheet, readBoxSheet, readMapPlace, withMapPlace, type BoxTab, type MapPlace, type MapViewName } from './map-address'
import { savePicture } from './map-file'
import { INSIDE, groupId, inOrder, shownMap, viewShowing } from './map-model'
import { madeByRun, missingLines } from './map-run'
import { sceneOfMap } from './map-scene'
import { workBeside, workWords } from './map-states'
import { measurer, type Measure } from './map-text'
import { boxWords, spokenWords } from './map-words'
import { MapBar } from './MapBar'
import { MapPaper, type WorkSign } from './MapDrawing'
import { MapFacts } from './MapFacts'
import { MapFirstLine } from './MapFirstLine'
import { MapForm, type MapFormOf } from './MapForm'
import { MapLegend, MapSwitch, Meanings } from './MapLegend'
import { MapList } from './MapList'
import { MapPicture } from './MapPicture'
import { documentHref, MapTree } from './MapTree'
import { SYSTEM, useMapLevel } from './useDesignMap'
import './map.css'

/** On less than this the picture would be too small to read. */
const SMALL = '(max-width: 47.99rem)'
const TAB_KEYS: Readonly<Record<BoxTab, string>> = { text: 'specs.designMap.box.text', code: 'specs.designMap.box.code', work: 'specs.designMap.box.work', arrows: 'specs.designMap.box.arrows' }

const FAILED_KEYS: Readonly<Record<DesignMapFact, string>> = { differences: 'specs.designMap.failed.differences', work: 'specs.designMap.failed.work', tests: 'specs.designMap.failed.tests', changes: 'specs.designMap.failed.changes' }

/** Measures with the typeface of the page, and again when it has arrived. */
function useMeasure(): Measure {
  const family = typeof document === 'undefined' ? 'sans-serif' : getComputedStyle(document.body).fontFamily
  const [measure, setMeasure] = useState(() => measurer(family))
  useEffect(() => {
    let isGone = false
    if (document.fonts?.status !== 'loaded') void document.fonts?.ready.then(() => !isGone && setMeasure(() => measurer(family)))
    return () => {
      isGone = true
    }
  }, [family])
  return measure
}

export interface MapPageProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  /** The documents of the design, as the page showed them before there was a map: the view Text of the whole system. */
  documents: ReactNode
}

export function MapPage({ org, project, client, documents }: MapPageProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const [search, hash] = [useShellSearch(), useShellHash()]
  const place = useMemo(() => readMapPlace(search), [search])
  const isSmall = useMedia(SMALL)
  // a link to a heading of the documents, such as the new code of a notification
  const view: MapViewName = place.view ?? (hash !== '' ? 'text' : isSmall ? 'list' : 'map')
  const system = useMapLevel(client, org.orgId, project.id, SYSTEM, place.show)
  const part = useMapLevel(client, org.orgId, project.id, place.part, place.show)
  const at = useMemo(() => ({ orgSlug: org.slug, projectKey: project.key }), [org.slug, project.key])
  const isPartly = seesLess(project)
  const mayChange = projectAllows(project, 'document.suggest') && !isPartly
  const heading = useLateHeadingFocus()
  const hasAgent = useAgentDrawer().project !== null
  const ask = useAskAgent(org, project, client)

  // a link to something that this project does not have, such as its tests while that module is off
  const about = system.map && !system.map.shows.includes(place.show) ? 'state' : place.show
  // DGN-1: the names that people say, and below them what the code says
  const withCalled = useSetFlag('specs.full_depth', org.orgId)
  const shown = useMemo(() => system.map && shownMap(system.map, part.map, place, about, withCalled), [system.map, part.map, place, about, withCalled])
  const measure = useMeasure()
  const scene = useMemo(() => shown && sceneOfMap(shown, (item) => boxWords(t, item, shown.about), measure), [shown, t, measure])
  const open = shown?.part ?? null
  const isEmpty = system.map !== null && system.map.boxes.length === 0

  const sheet = useSheet()
  const boxOfSheet = readBoxSheet(sheet)
  const [form, setForm] = useState<MapFormOf | null>(null)
  const [isNewDocument, setNewDocument] = useState(false)
  const [said, setSaid] = useState<DesignMapChanged | null>(null)
  const [focus, setFocus] = useState<{ box: string; round: number } | null>(null)
  const focusOn = useCallback((box: string) => setFocus((was) => ({ box, round: (was?.round ?? 0) + 1 })), [])

  // ── going there ─────────────────────────────────────────────────────────────
  const go = useCallback((next: Partial<MapPlace>, { isStep = true } = {}) => navigateShell(`${window.location.pathname}${withMapPlace(window.location.search, next)}`, { replace: !isStep }), [])
  const onSpot = useCallback((spot: MapPlace['spot']) => go({ spot }, { isStep: false }), [go])
  const isOpen = useCallback((id: string): boolean | null => {
    if (id.startsWith('group:')) return place.groups.includes(id)
    const box = system.map?.boxes.find((b) => b.id === id)
    return box && box.parent === null && box.pieces > 0 ? open?.id === id : null
  }, [place.groups, system.map, open])
  const latest = useRef({ place, tab: boxOfSheet?.tab ?? null, isOpen })
  latest.current = { place, tab: boxOfSheet?.tab ?? null, isOpen }
  const onPress = useCallback((id: string, from: Element) => {
    const { place: now, tab, isOpen: isOpenNow } = latest.current
    const state = isOpenNow(id)
    if (id.startsWith('group:')) return go({ groups: state ? now.groups.filter((g) => g !== id) : [...now.groups, id] }, { isStep: false })
    if (state !== null) go({ part: state ? null : id, groups: now.groups.filter((g) => g !== groupId(INSIDE)) })
    // an open page goes with the person from box to box, and shows the same of each
    if (state === null || (tab && !state)) openSheet(boxSheet(id, tab ?? 'text'), { from })
  }, [go])
  /** From the tree, and after a change: whatever hides the box opens. */
  const show = useCallback((box: DesignMapBox) => {
    if (!system.map) return
    const next = viewShowing(system.map, latest.current.place, box.id)
    if (view === 'text') go({ view: isSmall ? 'list' : 'map', ...next })
    if (box.parent === null && box.pieces > 0) go({ part: box.id, groups: next.groups })
    else {
      if (next.part !== latest.current.place.part || next.groups.length !== latest.current.place.groups.length) go(next)
      openSheet(boxSheet(box.id, latest.current.tab ?? 'text'))
      return
    }
    focusOn(box.id)
  }, [system.map, view, isSmall, go, focusOn])
  const hrefOf = useCallback((box: DesignMapBox | null, tab: BoxTab | null = null) => {
    if (!box) return withMapPlace('', {}) || window.location.pathname
    if (!tab && box.parent === null && box.pieces > 0) return `${window.location.pathname}${withMapPlace('', { part: box.id })}`
    return `${window.location.pathname}${withMapPlace(`?sheet=${encodeURIComponent(`box:${tab ?? 'text'}:${box.id}`)}`, { part: box.parent })}`
  }, [])

  // ── changes ─────────────────────────────────────────────────────────────────
  const reload = () => {
    void system.reload()
    void part.reload()
  }
  const reading = useCodeReading(client, org.orgId, project.id, reload)
  const onUpdate = mayChange ? () => {
    setSaid(null)
    reading.run()
  } : null
  /** A box that is asked for and not on the map yet. */
  const [awaited, setAwaited] = useState<string | null>(null)
  const onDone = (answer: DesignMapChanged) => {
    const changed = form
    setForm(null)
    reading.close()
    setSaid(answer)
    if (answer.result === 'changed') {
      // another name of a box without a document of its own is another id
      if (changed?.what === 'words' && changed.box.id !== answer.box) {
        if (place.part === changed.box.id) go({ part: answer.box }, { isStep: false })
        if (boxOfSheet?.box === changed.box.id) passTo(boxSheet(answer.box, boxOfSheet.tab))
      } else if (changed?.what === 'part' || changed?.what === 'piece') setAwaited(answer.box)
    }
    reload()
  }
  useEffect(() => {
    if (awaited === null || !system.map || !system.map.boxes.some((b) => b.id === awaited)) return
    setAwaited(null)
    const next = viewShowing(system.map, latest.current.place, awaited)
    go({ ...next, ...(view === 'text' ? { view: isSmall ? 'list' : 'map' } : {}) }, { isStep: false })
    focusOn(awaited)
  }, [awaited, system.map, go, focusOn, view, isSmall])

  // ── what is drawn ───────────────────────────────────────────────────────────
  const name = open?.name ?? t('specs.designMap.whole')
  const paper = useRef<HTMLDivElement>(null)
  const saysOf = useCallback((id: string) => {
    const item = shown && inOrder(shown).find((i) => i.id === id)
    return shown && item ? spokenWords(t, shown, item, locale) : ''
  }, [shown, t, locale])
  const itemHref = useCallback((key: string) => workItemPath(at.orgSlug, at.projectKey, key), [at])
  const signs = useMemo(() => new Map(shown ? inOrder(shown).flatMap((item): Array<[string, WorkSign]> => {
    const { work, count } = workBeside(item)
    const [first] = work
    if (item.is !== 'box' || !first) return []
    const isOne = count === 1
    return [[item.id, {
      label: isOne ? t('specs.designMap.work.open', { item: first.key, at: workWords(t, first), title: first.title }) : t('specs.designMap.work.openAll', { count, name: item.box.name }),
      href: isOne ? itemHref(first.key) : hrefOf(item.box, 'work'),
      sheet: isOne ? null : boxSheet(item.id, 'work'),
      isAgent: work.some((w) => w.run !== null),
    }]]
  }) : []), [shown, t, itemHref, hrefOf])
  const workOf = useCallback((id: string) => signs.get(id) ?? null, [signs])
  const tabs = BOX_TABS.filter((tab) => tab !== 'work' || !isPartly)
  const ways = (box: DesignMapBox) => (
    <div className="map-ways" role="group" aria-label={t('specs.designMap.box.tabsOf', { name: box.name })}>
      {tabs.filter((tab) => tab !== 'arrows').map((tab) => (
        <button key={tab} type="button" aria-pressed={boxOfSheet?.box === box.id && boxOfSheet.tab === tab} onClick={(event) => openSheet(boxSheet(box.id, tab), { from: event.currentTarget })} data-map-way={tab}>{t(TAB_KEYS[tab])}</button>
      ))}
    </div>
  )
  const failed = system.map?.failed ?? []
  const isStale = place.part !== null && system.map !== null && open === null && !system.isReading
  const waiting = (open && part.map ? part.map : system.map)?.waiting ?? []
  // about the whole project: on the map of one part it would be in the way
  const roomNotice = !open && <RoomNotice of="designs" room={system.map?.room} org={org} project={project} client={client} onChanged={reload} />
  // of the whole system, not of a part that is there
  const missing = !open && system.map?.run ? missingLines(system.map.run) : []
  const made = !open && system.map ? madeByRun(system.map) : null
  const notes = (
    <>
      {roomNotice}
      {waiting.length > 0 && <Notice tone="info"><Waiting waiting={waiting} at={at} /></Notice>}
      {isStale && <Notice tone="info"><span data-map-stale="">{t('specs.designMap.stale')}</span></Notice>}
      {failed.length > 0 && <Notice><span data-map-failed={failed.join(' ')}>{failed.map((fact) => t(FAILED_KEYS[fact])).join(' ')}</span> <SecondaryButton className="map-legend-button" onClick={reload} disabled={system.isReading} data-map-again="">{t('specs.project.retry')}</SecondaryButton></Notice>}
      {system.map?.truncated && <Notice tone="info"><span data-map-truncated="">{t('specs.designMap.truncated')}</span></Notice>}
      {missing.length > 0 && <Notice tone="info"><div data-map-may-miss={missing.length}>{missing.map(({ key, values }) => <p key={key} className="wrap-anywhere">{t(key, values)}</p>)}</div></Notice>}
    </>
  )
  const level = open && part.map ? part.map : system.map
  const onShow = (show: DesignMapShow) => go({ show }, { isStep: false })
  // on a phone the list begins at the top of the page
  const isListOnPhone = isSmall && view === 'list'
  const legend = system.map && shown && <MapLegend map={shown} shows={system.map.shows} onShow={onShow} isBare={isListOnPhone} release={system.map.release} waits={!system.isOther ? null : system.problem ? 'failed' : 'reading'} onRetry={reload} releases={releasesPath(org.slug, project.key)} />
  const first = level && <MapFirstLine orgId={org.orgId} at={at} project={project} client={client} level={level} />
  let content: ReactNode
  if (view === 'text') content = open && system.map ? <div className="map-text"><BoxText org={org} at={at} system={system.map} documents={open.documents} /></div> : <><PlaceTip />{roomNotice}{documents}</>
  else if (!system.map || !shown || !scene) content = system.problem ? <SpecsProblemNotice problem={system.problem} onRetry={() => void system.reload()} retrying={system.isReading} /> : <SkeletonRows rows={6} label={t('specs.designMap.loading')} />
  else if (isEmpty) content = <EmptyMap at={at} waiting={system.map.waiting} org={org} project={project} client={client} onDraft={mayChange && ask ? () => ask('design') : null} onFromCode={onUpdate} isReading={reading.isRunning} onNewPart={mayChange ? () => setForm({ what: 'part' }) : null} hasAgent={hasAgent} onText={system.map.documents.length + system.map.others.length + system.map.decisions.length > 0 ? () => go({ view: 'text' }) : null} />
  else if (view === 'list') content = (
    <div className="map-rows">
      <PlaceTip />
      {notes}
      {!isListOnPhone && legend}
      {first}
      <MapList map={shown} label={t('specs.designMap.list.label')} current={boxOfSheet?.box ?? null} focus={focus} isOpen={isOpen} onPress={onPress} open={open && ways(open)} itemHref={itemHref} />
      {isListOnPhone && legend}
      {isListOnPhone && system.map && <InFrame part="foot"><MapSwitch show={shown.about.show} shows={system.map.shows} onShow={onShow} /></InFrame>}
    </div>
  )
  else content = (
    <div className="map-room" data-map-room="">
      <div className="map-stage">
        <div className="map-over" data-print-hide="">
          <div className="map-notes empty:hidden"><PlaceTip />{notes}</div>
          <div className="map-hint" data-map-hint={open ? 'part' : 'whole'}>
            {open ? <><strong dir="auto" title={open.name}>{open.name}</strong>{ways(open)}</> : <p>{t('specs.designMap.hint')}</p>}
          </div>
        </div>
        <MapPicture scene={scene} label={t('specs.designMap.picture', { name })} spot={place.spot} onSpot={onSpot} saysOf={saysOf} workOf={workOf} isOpen={isOpen} current={boxOfSheet?.box ?? null} focus={focus} onPress={onPress} />
      </div>
      <div className="map-foot">{legend}{first}</div>
    </div>
  )
  const isDrawn = scene !== null && !isEmpty && view !== 'text'

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" whole {...(open ? { title: open.name } : { word: 'design' })}>
      <DocumentFrame
        label={name}
        isWide
        tabsWithWords={TABS_WITHOUT_DOCUMENT}
        tree={
          <>
            {system.map ? <MapTree at={at} system={system.map} current={boxOfSheet?.box ?? open?.id ?? null} isWhole={!open && !boxOfSheet} hrefOf={hrefOf} onBox={(box) => (box ? show(box) : go({ part: null, spot: null, view: view === 'text' ? 'text' : place.view }))} /> : <SkeletonRows rows={6} label={t('specs.designMap.loading')} />}
            <WaitingTreeLink client={client} orgId={org.orgId} orgSlug={org.slug} project={project} />
          </>
        }
      >
        <InFrame part="tree">
          <h2 id={TREE_TITLE_ID}>{t('specs.tree.designs')}</h2>
          {(mayChange || projectAllows(project, 'spec.create')) && (
            <AddMenu
              onForm={mayChange ? setForm : null}
              hasBoxes={(system.map?.boxes.length ?? 0) > 1}
              part={open?.id ?? null}
              onDocument={projectAllows(project, 'spec.create') && !isPartly ? () => setNewDocument(true) : null}
            />
          )}
        </InFrame>
        <InFrame part="bar">
          <div className="frame-page-bar">
            <MapBar
              heading={heading}
              part={open && { name: open.name, back: hrefOf(null), onBack: () => { go({ part: null }); focusOn(open.id) } }}
              view={view}
              onView={(next) => next !== view && go({ view: next }, { isStep: false })}
              onUpdate={onUpdate}
              isUpdating={reading.isRunning}
              made={made && { words: t(made.key, made.values), href: recoveryPath(org.slug, project.key, made.runId) }}
              onPicture={isDrawn ? () => { const drawing = paper.current?.querySelector('svg'); if (drawing) void savePicture(drawing, `${project.key}-${name}`) } : null}
            />
            {said ? <Said said={said} at={at} onClose={() => setSaid(null)} /> : <CodeReadingCard reading={reading} at={at} system={system.map} mayConnect={projectAllows(project, 'repositories.manage')} />}
          </div>
        </InFrame>
        <InFrame part="connections">{system.map && <MapFacts at={at} level={level ?? system.map} />}</InFrame>
        <InFrame part="about"><ProjectNotes orgSlug={org.slug} project={project} /></InFrame>
        <InFrame part="comments"><p className="text-label-sm text-muted-foreground">{t('specs.frame.noText')}</p></InFrame>
        <InFrame part="history"><p className="text-label-sm text-muted-foreground">{t('specs.designMap.facts.noHistory')}</p></InFrame>
        {content}
      </DocumentFrame>
      {isDrawn && (
        <div ref={paper} className="print-sheet map-sheet" data-print-sheet="design-map">
          <h1>{t('specs.designMap.paperTitle', { project: project.name, name })}</h1>
          <MapPaper scene={scene} title={t('specs.designMap.picture', { name })} />
          {shown && system.map && !system.isOther && <Meanings map={shown} release={system.map.release} />}
        </div>
      )}
      {boxOfSheet && sheet && system.map && (
        <BoxSheet
          org={org}
          project={project}
          client={client}
          system={system.map}
          sheet={sheet}
          box={boxOfSheet.box}
          tab={boxOfSheet.tab}
          tabs={tabs}
          isReading={system.isReading}
          mayDecide={projectAllows(project, 'document.edit') && !isPartly}
          onChangeWords={mayChange ? (box) => setForm({ what: 'words', box }) : null}
          onNewArrow={mayChange && system.map.boxes.length > 1 ? (box) => setForm({ what: 'arrow', from: box.id }) : null}
          onConfirmed={mayChange ? onDone : null}
          onStale={reload}
          withCalled={withCalled}
        />
      )}
      {form && system.map && <MapForm of={form} orgId={org.orgId} projectId={project.id} client={client} system={system.map} onClose={() => setForm(null)} onDone={onDone} />}
      {isNewDocument && <NewDesignDocDialog orgId={org.orgId} projectId={project.id} client={client} isGuest={project.guest === true} onClose={() => setNewDocument(false)} onCreated={(doc) => navigateShell(designDocPath(org.slug, project.key, doc.name))} />}
    </ProjectFrame>
  )
}

/** That a change is in the document, or waits there. */
function Said({ said, at, onClose }: { said: DesignMapChanged; at: { orgSlug: string; projectKey: string }; onClose(): void }) {
  const { t } = useTranslation()
  const href = documentHref(at, said.document)
  return (
    <div role="status" className="frame-said map-said" data-map-said={said.result}>
      <div>
        <p>{t(said.result === 'changed' ? 'specs.designMap.form.changed' : 'specs.designMap.form.suggested')}</p>
        {href && <p><ShellLink href={said.suggestionId ? suggestionHref(href, said.suggestionId) : href} data-map-said-document={said.document.id}>{t(said.result === 'changed' ? 'specs.designMap.box.openDocument' : 'specs.designMap.form.readSuggestion', { title: said.document.title })}</ShellLink></p>}
      </div>
      <button type="button" aria-label={t('specs.frame.closeMessage')} title={t('specs.frame.closeMessage')} onClick={onClose} data-map-said-close=""><X aria-hidden="true" /></button>
    </div>
  )
}

function AddMenu({ onForm, hasBoxes, part, onDocument }: { onForm: ((form: MapFormOf) => void) | null; hasBoxes: boolean; part: string | null; onDocument: (() => void) | null }) {
  const { t } = useTranslation()
  const menu = useScrollableMenu()
  const entry = (id: string, Icon: LucideIcon, label: string, run: () => void) => (
    <Menu.Item
      className={`${menuRow} pointer-coarse:min-h-11`}
      onSelect={() => {
        // the dialog that this opens gives the focus back to the button
        menu.trigger.current?.focus({ preventScroll: true })
        run()
      }}
      data-map-add={id}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      {label}
    </Menu.Item>
  )
  return (
    <Menu.Root {...menu.root}>
      <Menu.Trigger ref={menu.trigger} className="frame-button" aria-label={t('specs.designMap.add.label')} title={t('specs.designMap.add.label')} data-map-add-button="">
        <Plus aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content {...menu.content} align="end" sideOffset={4} collisionPadding={8} data-specs-segments="spacious" className="z-dropdown w-max max-w-[calc(100vw-1rem)] min-w-48 border border-border bg-background shadow-elev-2">
          {onForm && entry('part', Box, t('specs.designMap.form.part'), () => onForm({ what: 'part' }))}
          {onForm && entry('piece', Component, t('specs.designMap.form.piece'), () => onForm({ what: 'piece', partOf: part }))}
          {onForm && hasBoxes && entry('arrow', ArrowRight, t('specs.designMap.form.arrow'), () => onForm({ what: 'arrow', from: part }))}
          {onDocument && entry('document', FilePlus2, t('specs.designDocs.new.dialogTitle'), onDocument)}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
