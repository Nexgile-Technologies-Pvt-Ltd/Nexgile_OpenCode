/**
 * Everything connected to a page or a requirement, beside the text (LNK-2): as a map or as a list, of the whole page or of the requirement
 * that was pressed. What it shows is in the address (`connections-address.ts`), so every page of a project can open it with
 * `openConnections`. The page of a text gets narrower for it, and the text can be read and written meanwhile.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import type { ConnectionKind, Connections, OpenConnectionNode, SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { formatList } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useNow } from '../../shell/use-now'
import { SpecsProblemNotice } from '../components/parts'
import { SideSheet, type SheetContent } from '../components/SideSheet'
import { roomIn } from '../components/text-scale'
import { backInSheet, cameFromInside, closeSheet, openSheet, passTo, useSheet, type SheetRef } from '../components/sheet-address'
import { openChatWithSkill, requestTitle } from '../tests/draft-with-agent'
import { boxHash, connectionsPlace, connectionsSheet, documentOfRef, refOfPlace, type ConnectionsPlace, type ConnectionsView } from './connections-address'
import { pageTitle, PART_KEYS, placeKey, shownConnections, wholeTitle, type WordsAt } from './connections-model'
import { BackRow, canBeAsked, ConnectionDetail } from './ConnectionDetail'
import { ConnectionsList } from './ConnectionsList'
import { ConnectionsMap, useWords } from './ConnectionsMap'
import { canBeEvidence } from './evidence'
import { EvidenceBar, type ConnectionsClient } from './EvidenceBar'
import { BOX_WIDTH, MAP_MARGIN } from './map-layout'
import { linkSomething, subscribeText, usePressedPlace } from './pressed-place'
import { useConnections } from './use-connections'
import { useGapMakers } from './useGapMakers'
import './connections.css'

/** From here on the switches stand in the line of the title, as long as that leaves it room. */
const WIDE_PX = 600
/** Three columns of the narrowest boxes: under it the list comes first. */
const MAP_FROM_PX = 3 * BOX_WIDTH.min + 2 * MAP_MARGIN + 36

/** The marks of how long it takes from the press to the map, for the measurement (`specs-connections-map.e2e.ts`). */
export const PRESS_MARK = 'specs.connections.press'
export const SHOWN_MEASURE = 'specs.connections.shown'

/** Opens everything connected to `of`. Pressed twice, it is open once. */
export function openConnections(of: string): void {
  const sheet = connectionsSheet({ of })
  if (!sheet) return
  performance.mark(PRESS_MARK)
  openSheet(sheet)
}
const measureShown = () => {
  if (performance.getEntriesByName(PRESS_MARK, 'mark').length === 0) return
  performance.measure(SHOWN_MEASURE, PRESS_MARK)
  performance.clearMarks(PRESS_MARK)
}

export interface ConnectionsSheetProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: ConnectionsClient
  /** The agent may be asked here. */
  mayAsk: boolean
}

/** Draws nothing while the address names no connections. */
export function ConnectionsSheet(props: ConnectionsSheetProps) {
  const sheet = useSheet()
  const place = useMemo(() => connectionsPlace(sheet), [sheet])
  return sheet && place ? <Opened {...props} sheet={sheet} place={place} /> : null
}

function Opened({ org, project, client, mayAsk, sheet, place }: ConnectionsSheetProps & { sheet: SheetRef; place: ConnectionsPlace }) {
  const { t, i18n } = useTranslation()
  const read = useConnections(client, { orgId: org.orgId, projectId: project.id }, place.of, place.open)
  const { answer } = read
  const [now, setNow] = useNow()
  useEffect(() => setNow(serverNow()), [answer, setNow])
  const words = useWords(now)
  const shown = useMemo(() => (answer ? shownConnections(answer, place.open) : null), [answer, place.open])

  // ── how much room there is ──────────────────────────────────────────────────
  const [width, setWidth] = useState<number | null>(null)
  const watched = useRef<ResizeObserver | null>(null)
  const body = useCallback((element: HTMLElement | null) => {
    watched.current?.disconnect()
    if (!element) return
    const measure = () => setWidth(roomIn(element))
    measure()
    watched.current = new ResizeObserver(measure)
    watched.current.observe(element)
  }, [])
  const view: ConnectionsView = place.view ?? (width !== null && width < MAP_FROM_PX ? 'list' : 'map')

  // ── the requirement of the text ─────────────────────────────────────────────
  const text = documentOfRef(place.of)
  const pressed = usePressedPlace()
  const inText = pressed && text?.documentId === pressed.documentId ? pressed : null
  const only = inText?.anchor ?? text?.anchor ?? null
  const seen = useRef(pressed?.press ?? 0)
  const go = (next: Partial<ConnectionsPlace>) => {
    const to = connectionsSheet({ ...place, ...next })
    if (to) passTo(to)
  }
  const goOn = useRef(go)
  goOn.current = go
  /** What the text led to: the person writes on there, so the sheet does not take the focus from it. Forgotten with the next that something else led to. */
  const led = useRef<string | null>(null)
  useEffect(() => {
    if (led.current !== place.of) led.current = null
  }, [place.of])
  useEffect(() => {
    if (!pressed || pressed.press === seen.current) return
    seen.current = pressed.press
    if (inText && inText.anchor !== null && text?.anchor && inText.anchor !== text.anchor) {
      led.current = refOfPlace(inText.documentId, inText.anchor)
      goOn.current({ of: led.current, box: null })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a press in the text moves the map, nothing else does
  }, [pressed])

  // ── the box that is open ────────────────────────────────────────────────────
  const box = place.box === null ? null : (answer?.nodes.find((n): n is OpenConnectionNode => !('hidden' in n) && boxHash(n.ref) === place.box) ?? null)
  /** The box the person comes back from gets the focus again. */
  const left = useRef<{ of: string; ref: string } | null>(null)
  if (box) left.current = { of: place.of, ref: box.ref }
  const comesBack = place.box === null && left.current?.of === place.of ? left.current.ref : null
  const open = (node: OpenConnectionNode) => {
    const to = connectionsSheet({ ...place, view: place.view, box: boxHash(node.ref) })
    if (to) openSheet(to, { isInside: true })
  }
  const unfold = (kind: ConnectionKind) => go({ open: place.open.includes(kind) ? place.open.filter((k) => k !== kind) : [...place.open, kind] })
  const back = () => {
    const map = connectionsSheet({ ...place, box: null })
    if (map) backInSheet(map)
  }

  const gaps = useGapMakers({ org, project, client, answer, mayAsk, onMade: read.reload })

  let is: SheetContent = answer ? 'ready' : 'loading'
  if (read.isGone) is = 'missing'
  else if (read.problem) is = { problem: read.problem, onRetry: read.reload, isRetrying: read.isReading }

  const switches = shown && place.box === null && (
    <>
      <span className="connections-switch" role="group" aria-label={t('specs.connections.view.label')}>
        {(['map', 'list'] as const).map((one) => (
          <button key={one} type="button" aria-pressed={view === one} onClick={() => go({ view: one })} data-connections-view={one}>{t(one === 'map' ? 'specs.connections.view.map' : 'specs.connections.view.list')}</button>
        ))}
      </span>
      {text && only !== null && (
        <span className="connections-switch" role="group" aria-label={t('specs.connections.of.label')}>
          <button type="button" aria-pressed={text.anchor === null} onClick={() => go({ of: `document:${text.documentId}`, box: null })} data-connections-of="page">{t('specs.connections.of.page')}</button>
          <button type="button" aria-pressed={text.anchor !== null} onClick={() => go({ of: refOfPlace(text.documentId, only), box: null })} data-connections-of="place">{t('specs.connections.of.only', { place: placeKey(only) })}</button>
        </span>
      )}
    </>
  )
  const isWide = width !== null && width >= WIDE_PX
  const named = answer?.nodes.find((n): n is OpenConnectionNode => n.ref === answer.of && !('hidden' in n))
  const list = shown && <ConnectionsList shown={shown} words={words} focus={view === 'list' ? comesBack : null} onOpen={open} onUnfold={unfold} gaps={gaps} />
  const drawn = shown && (
    <>
      {view === 'map' && width !== null && <ConnectionsMap key={place.of} shown={shown} width={width} words={words} focus={comesBack} onOpen={open} onUnfold={unfold} gaps={gaps} onShown={measureShown} />}
      <div className={view === 'map' ? 'connections-paper' : undefined}>{list}</div>
    </>
  )
  const title = named ? t('specs.connections.title', { name: pageTitle(named) }) : t('specs.connections.titleLoading')
  return (
    <SideSheet sheet={sheet} makesRoom isFollowing={led.current === place.of} title={<span title={title}>{title}</span>} is={is} actions={isWide && switches ? <span className="me-1 flex items-center gap-2">{switches}</span> : undefined}>
      {answer && shown && (
        <div ref={body} className="connections" data-connections={place.of} data-connections-shows={place.box !== null ? 'box' : view} data-connections-reading={read.isReading ? '' : undefined}>
          {(place.box !== null || cameFromInside()) && <BackRow words={words} onBack={back} />}
          {!isWide && switches && <div className="connections-bar" data-print-hide="">{switches}</div>}
          {place.box !== null ? (
            box ? (
              <ConnectionDetail
                org={org}
                project={project}
                client={client}
                answer={answer}
                node={box}
                words={words}
                onOpen={open}
                {...(canBeAsked(box) && box.ref !== answer.of && connectionsSheet({ of: box.ref }) ? { onCenter: () => openSheet(connectionsSheet({ of: box.ref, view: place.view })!, { isInside: true }) } : {})}
              />
            ) : <p className="p-4" data-connections-box-gone="">{t(read.isReading ? 'specs.project.loading' : 'specs.connections.boxGone')}</p>
          ) : (
            <>
              <MissingConnections answer={answer} words={words} onRetry={read.reload} isReading={read.isReading} />
              {shown.count === shown.hidden ? (
                <Nothing shown={shown.hidden} words={words} name={wholeTitle(shown.start)} mayAsk={mayAsk} orgId={org.orgId} projectId={project.id} isMissing={answer.missing.length > 0}>
                  {shown.gaps.length > 0 ? drawn : list}
                </Nothing>
              ) : (
                <>
                  {drawn}
                  {shown.hidden > 0 && <HiddenConnections count={shown.hidden} words={words} />}
                </>
              )}
              {gaps.problem && <div className="px-4 pb-4"><SpecsProblemNotice problem={gaps.problem} /></div>}
              {inText?.hasRequirements && only === null && <p className="px-4 py-3 text-muted-foreground" data-connections-hint="" data-print-hide="">{t('specs.connections.of.hint')}</p>}
              {canBeEvidence(answer) && <EvidenceBar key={answer.of} orgId={org.orgId} projectId={project.id} client={client} answer={answer} locale={i18n.language || 'en'} />}
            </>
          )}
        </div>
      )}
      {gaps.form}
    </SideSheet>
  )
}

export function HiddenConnections({ count, words: { t } }: { count: number; words: WordsAt }) {
  return (
    <p className="flex items-center gap-2 px-4 py-3 text-muted-foreground" data-connections-hidden={count}>
      <Lock aria-hidden="true" className="size-4 shrink-0" />
      {t('specs.connections.hidden', { count })}
    </p>
  )
}

/** What could not be read just now, and what is not for this person. */
export function MissingConnections({ answer, words: { t, locale }, onRetry, isReading }: { answer: Pick<Connections, 'missing' | 'closed'>; words: WordsAt; onRetry(): void; isReading: boolean }) {
  const [missing, closed] = [answer.missing, answer.closed].map((parts) => parts.map((part) => t(PART_KEYS[part]))) as [string[], string[]]
  return (
    <div className="connections-notes">
      {missing.length > 0 && (
        <div data-connections-missing={missing.length}>
          <Notice>
            <span className="flex flex-wrap items-center gap-2">
              {t('specs.connections.missing', { parts: formatList(missing, { locale }) })}
              <SecondaryButton onClick={onRetry} disabled={isReading}>{t('specs.project.retry')}</SecondaryButton>
            </span>
          </Notice>
        </div>
      )}
      {closed.length > 0 && <p className="text-muted-foreground" data-connections-closed={closed.length}>{t('specs.connections.closed', { parts: formatList(closed, { locale }) })}</p>}
    </div>
  )
}

/** Nothing, or only what the person cannot open. */
function Nothing({ shown: hidden, words, name, mayAsk, orgId, projectId, isMissing, children }: { shown: number; words: WordsAt; name: string; mayAsk: boolean; orgId: string; projectId: string; isMissing: boolean; children: ReactNode }) {
  const { t } = words
  const link = useSyncExternalStore(subscribeText, linkSomething, () => null)
  return (
    <div className="flex flex-col" data-connections-empty={hidden}>
      {children}
      {hidden > 0 ? <HiddenConnections count={hidden} words={words} /> : !isMissing && (
        <div className="flex flex-col items-start gap-3 px-4 pb-4">
          <p>{t('specs.connections.nothing')}</p>
          <div className="flex flex-wrap gap-2 empty:hidden" data-print-hide="">
            {link && <SecondaryButton onClick={() => { closeSheet(); link() }} data-connections-link="">{t('specs.connections.link')}</SecondaryButton>}
            {mayAsk && <SecondaryButton onClick={(event) => void openChatWithSkill({ orgId, projectId, request: t('specs.connections.agentRequest', { name: requestTitle(name) }), source: null, from: event.currentTarget })} data-connections-agent="">{t('specs.connections.agentLooks')}</SecondaryButton>}
          </div>
        </div>
      )}
    </div>
  )
}
