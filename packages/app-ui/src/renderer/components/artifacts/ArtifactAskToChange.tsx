/**
 * Edit in place (ART-49, #282), as the Nexgile Coding Agent's Edit: in the viewer, the side panel
 * and the browser view.
 *
 * **Edit** on the bar turns edit mode on (`active`); a tip says what to do. In a doc or code,
 * selecting words opens the edit card beside them (once the pointer is up); in a page, the element
 * under the pointer gets a teal box and a click (or words selected) picks it, by the frame's own
 * script (`page-pick.ts`), and the card opens beside it; in a deck, a sheet or a design the card
 * names the slide (and a field), the selected cells or the frame shown, at the foot of the view. **Make the change** sends what the person wrote to the chat or thread that may
 * change the artifact (`artifacts:askToChange`), with the selected part; that agent's edits are
 * held to the part, as a new version. **Ask agent** puts the part, quoted, in a chat's message box
 * with the artifact open beside it.
 *
 * `ArtifactChangeBar` follows the request: once a newer version arrives it says what changed,
 * highlights it in the text, and offers **Show change** (ART-38's compare) and **Undo** (a new
 * version equal to the one selected in).
 */

import * as React from 'react'
import { useAtom, useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { GitCompare, MessageSquareQuote, Undo2, X } from 'lucide-react'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { SLIDE_FIELDS, selectionKindFor, type ArtifactSelection, type SlideField } from '@nexgile/shared/artifacts/selection'
import { PAGE_PICK_MESSAGE, parsePagePick } from '@nexgile/shared/artifacts/page-pick'
import { Button } from '@/components/ui/button'
import { useMessageBox } from '@/hooks/useMessageBox'
import { cn } from '@/lib/utils'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { answersArtifactAsk, artifactAsksAtom } from '@/atoms/artifact-asks'
import { artifactPanelBySessionAtom } from '@/atoms/artifact-panel'
import {
  PART_SELECTION_ATTRIBUTES,
  changedText,
  findDrawnText,
  readPartSelection,
  readTextSelection,
  selectionLabel,
  selectionQuote,
  textRoot,
} from './artifact-selection-dom'
import { useUnchangedSince } from '@/hooks/useTypedOn'

interface Picked {
  selection: ArtifactSelection
  /** Text only: the selected range, to place the bar beside it. */
  range?: Range
  /** A page's element: the frame it is in, and its box in the frame's view (kept as it scrolls). */
  anchor?: { frame: HTMLIFrameElement; rect: { x: number; y: number; width: number; height: number } }
}

/** Two selections of the same part have the same key. */
const partKey = (selection: ArtifactSelection) => JSON.stringify(selection)

/** The page frames drawn in `root` (the html renderer's, `nexgile-artifact-…`). */
function pageFrames(root: HTMLElement | null): HTMLIFrameElement[] {
  return root ? Array.from(root.querySelectorAll<HTMLIFrameElement>('iframe')) : []
}

/** A message to the edit script of every page frame in `root`. */
function tellPages(root: HTMLElement | null, message: Record<string, unknown>): void {
  for (const frame of pageFrames(root)) {
    try { frame.contentWindow?.postMessage({ type: PAGE_PICK_MESSAGE, ...message }, '*') } catch { /* a frame going away */ }
  }
}

export interface ArtifactAskToChangeProps {
  workspaceId: string
  artifact: ArtifactConfig
  /** The version shown; asking is offered on the latest only. */
  version: number
  isLatest: boolean
  /** The element the renderer draws in. */
  contentRef: React.RefObject<HTMLElement | null>
  /** The positioned element the bar is placed in. */
  boundsRef: React.RefObject<HTMLElement | null>
  /** The chat the side panel is beside. */
  besideSessionId?: string
  /** Edit mode is on (the bar's Edit): only then does picking a part open the edit card */
  active: boolean
}

const BAR_WIDTH = 344

/** "2" for slide `s2` when the deck lists it second: people count slides, ids are for the agent. */
function slideLabel(root: HTMLElement | null, selection: ArtifactSelection): string | null {
  if (selection.kind !== 'slide' || !root) return null
  const ids = Array.from(root.querySelectorAll<HTMLElement>('[data-slide-id]')).map(el => el.dataset.slideId)
  const at = ids.indexOf(selection.slideId)
  return at >= 0 ? String(at + 1) : null
}

/**
 * Sends an Ask to change (`artifacts:askToChange`) to whoever may change the artifact, remembers it
 * for the change bar and says where it went. Also used by an app's Ask to fix (ART-68), whose
 * selection is the error. Resolves true once sent.
 */
export function useSendAskToChange(workspaceId: string, artifactId: string, besideSessionId?: string) {
  const { t } = useTranslation()
  const { navigate } = useNavigation()
  const setAsks = useSetAtom(artifactAsksAtom)
  return React.useCallback(async (version: number, selection: ArtifactSelection, instruction: string): Promise<boolean> => {
    try {
      const result = await window.electronAPI.askToChangeArtifact(workspaceId, {
        id: artifactId,
        version,
        selection,
        instruction: instruction.trim(),
        ...(besideSessionId ? { fromSessionId: besideSessionId } : {}),
      })
      setAsks(asks => ({ ...asks, [artifactId]: { base: version, where: result.where, kind: selection.kind, at: Date.now() } }))
      const to = result.sentTo
      const openChat = to.kind === 'chat' && to.sessionId !== besideSessionId
        ? { label: t('artifacts.ask.openChat'), onClick: () => navigate(routes.view.allSessions(to.sessionId)) }
        : to.kind === 'thread' && to.sessionId
          ? { label: t('artifacts.ask.openThread'), onClick: () => navigate(routes.view.allSessions(to.sessionId!)) }
          : undefined
      toast.success(
        to.kind === 'chat' ? t(to.sessionId === besideSessionId ? 'artifacts.ask.sentHere' : to.created ? 'artifacts.ask.sentToNewChat' : 'artifacts.ask.sentToChat') : to.kind === 'thread' ? t('artifacts.ask.sentToThread') : t('artifacts.ask.sentToCoordinator'),
        // An app's error (ART-68): the whole app may change, so no part is named
        { description: selection.kind === 'error' ? t('artifacts.app.askedToFix') : t('artifacts.ask.sentWhere', { where: result.where }), ...(openChat ? { action: openChat } : {}) },
      )
      return true
    } catch (err) {
      toast.error(t('artifacts.ask.failed'), { description: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err) })
      return false
    }
  }, [workspaceId, artifactId, besideSessionId, setAsks, t, navigate])
}

export function ArtifactAskToChange({ workspaceId, artifact, version, isLatest, contentRef, boundsRef, besideSessionId, active }: ArtifactAskToChangeProps) {
  const { t } = useTranslation()
  const { navigate } = useNavigation()
  const kind = selectionKindFor(artifact.type)
  const setPanels = useSetAtom(artifactPanelBySessionAtom)
  const [picked, setPicked] = React.useState<Picked | null>(null)
  const [mode, setMode] = React.useState<'actions' | 'input'>('actions')
  const [instruction, setInstruction] = React.useState('')
  const { sends, typed, spellCheck } = useMessageBox()
  const [field, setField] = React.useState<SlideField | ''>('')
  const [sending, setSending] = React.useState(false)
  const [place, setPlace] = React.useState<{ top: number; left: number } | null>(null)
  const modeRef = React.useRef(mode)
  modeRef.current = mode
  // A slide, cells or a frame stay chosen in the renderer when their card is closed: the card of this part stays away
  // until the person presses on the content again or another part is chosen
  const [putAway, setPutAway] = React.useState<string | null>(null)

  const enabled = Boolean(kind) && isLatest && active

  // Text: the window's selection inside the drawn text, read once the pointer is up (a card that
  // took the focus mid-drag would end the selection), and kept while the person types
  React.useEffect(() => {
    if (!enabled || kind !== 'text') return
    let timer: ReturnType<typeof setTimeout> | undefined
    let pressed = false
    const read = () => {
      if (modeRef.current === 'input' || pressed) return
      const found = readTextSelection(textRoot(contentRef.current))
      setPicked(found ? { selection: found.selection, range: found.range } : null)
    }
    const onChange = () => {
      clearTimeout(timer)
      timer = setTimeout(read, 120)
    }
    const onDown = () => { pressed = true }
    const onUp = () => { pressed = false; onChange() }
    document.addEventListener('selectionchange', onChange)
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', onChange)
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
    }
  }, [enabled, kind, contentRef])

  // A page: its frame's script points and picks (the viewer cannot reach the frame's DOM). It is
  // told the mode now and whenever a frame is drawn again (its hello), and its picks open the card.
  const enabledRef = React.useRef(enabled)
  enabledRef.current = enabled
  const closeRef = React.useRef<() => void>(() => {})
  React.useEffect(() => {
    if (kind !== 'element') return
    const root = contentRef.current
    tellPages(root, { mode: enabled ? 'edit' : 'off' })
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; hello?: unknown; cancel?: unknown; picked?: unknown; moved?: unknown } | null
      if (!data || data.type !== PAGE_PICK_MESSAGE) return
      const frame = pageFrames(contentRef.current).find(f => f.contentWindow === event.source)
      if (!frame) return
      if (data.hello) {
        frame.contentWindow?.postMessage({ type: PAGE_PICK_MESSAGE, mode: enabledRef.current ? 'edit' : 'off' }, '*')
        return
      }
      if (!enabledRef.current) return
      if (data.cancel) {
        closeRef.current()
        return
      }
      // The picked element moved in its frame (the page scrolled): the card follows it
      if (data.moved) {
        const rect = data.moved as Record<string, unknown>
        if (![rect.x, rect.y, rect.width, rect.height].every(n => typeof n === 'number' && Number.isFinite(n))) return
        const moved = { x: rect.x as number, y: rect.y as number, width: rect.width as number, height: rect.height as number }
        setPicked(current => (current?.anchor?.frame === frame ? { ...current, anchor: { frame, rect: moved } } : current))
        return
      }
      const pick = parsePagePick(data.picked)
      if (!pick) return
      setMode('actions')
      setPicked({
        selection: { kind: 'element', tag: pick.tag, text: pick.text, occurrence: pick.occurrence, ...(pick.words ? { words: pick.words } : {}) },
        anchor: { frame, rect: pick.rect },
      })
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      tellPages(root, { mode: 'off' })
    }
  }, [kind, enabled, contentRef, version])

  // Edit mode off: whatever was picked goes
  React.useEffect(() => {
    if (active) return
    setPicked(null)
    setMode('actions')
    setInstruction('')
    setPutAway(null)
  }, [active])

  // A slide, cells or a frame: what the renderer shows now, followed as the person moves
  React.useEffect(() => {
    if (!enabled || !kind || kind === 'text' || kind === 'element') return
    const root = contentRef.current
    if (!root) return
    const read = () => {
      if (modeRef.current === 'input') return
      const selection = readPartSelection(artifact.type, root)
      setPicked(selection ? { selection } : null)
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: PART_SELECTION_ATTRIBUTES })
    return () => observer.disconnect()
  }, [enabled, kind, artifact.type, contentRef, version])

  const pickedPart = picked ? partKey(picked.selection) : null
  React.useEffect(() => {
    if (pickedPart) setPutAway(away => (away === pickedPart ? away : null))
  }, [pickedPart])
  React.useEffect(() => {
    if (!putAway) return
    const root = contentRef.current
    const back = () => setPutAway(null)
    root?.addEventListener('pointerdown', back)
    return () => root?.removeEventListener('pointerdown', back)
  }, [putAway, contentRef])

  // Where the bar goes: under the selected text (kept in view as the content scrolls) or the picked
  // element of a page, else at the foot
  React.useLayoutEffect(() => {
    const bounds = boundsRef.current
    if ((!picked?.range && !picked?.anchor) || !bounds) {
      setPlace(null)
      return
    }
    const range = picked.range
    const anchor = picked.anchor
    const scroller = contentRef.current
    const update = () => {
      const box = bounds.getBoundingClientRect()
      let rect: { left: number; top: number; bottom: number; width: number; height: number }
      if (range) rect = range.getBoundingClientRect()
      else {
        // The frame's place on screen plus the element's in the frame
        const frame = anchor!.frame.getBoundingClientRect()
        const { x, y, width, height } = anchor!.rect
        rect = { left: frame.left + x, top: frame.top + y, bottom: frame.top + y + height, width, height }
      }
      if (rect.width === 0 && rect.height === 0) return
      const width = Math.min(BAR_WIDTH, box.width - 16)
      const left = Math.max(8, Math.min(rect.left - box.left, box.width - width - 8))
      const below = rect.bottom - box.top + 8
      const top = below + 120 > box.height ? Math.max(8, rect.top - box.top - 52) : below
      setPlace({ top, left })
    }
    update()
    scroller?.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      scroller?.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [picked, boundsRef, contentRef])

  // At the foot, the bar sits above a strip the renderer keeps there (a design's findings,
  // `data-artifact-foot`), so the strip stays readable and clickable as it opens and closes
  const [footHeight, setFootHeight] = React.useState(0)
  const pickedKind = picked?.selection.kind
  React.useLayoutEffect(() => {
    const foot = pickedKind && pickedKind !== 'text' && pickedKind !== 'element' ? contentRef.current?.querySelector<HTMLElement>('[data-artifact-foot]') : null
    if (!foot) {
      setFootHeight(0)
      return
    }
    const update = () => setFootHeight(foot.offsetHeight)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(foot)
    return () => observer.disconnect()
  }, [pickedKind, contentRef, version])

  // Another version or artifact: start over
  React.useEffect(() => {
    setPicked(null)
    setMode('actions')
    setInstruction('')
    setPutAway(null)
  }, [artifact.id, version])

  const close = React.useCallback(() => {
    setMode('actions')
    setInstruction('')
    if (kind === 'text') {
      setPicked(null)
      window.getSelection()?.removeAllRanges()
    }
    if (kind === 'element') {
      setPicked(null)
      tellPages(contentRef.current, { clear: true })
    }
    if (kind !== 'text' && kind !== 'element' && picked) setPutAway(partKey(picked.selection))
  }, [kind, contentRef, picked])
  closeRef.current = close

  const selection = React.useMemo((): ArtifactSelection | null => {
    if (!picked || partKey(picked.selection) === putAway) return null
    return picked.selection.kind === 'slide' && field ? { ...picked.selection, field } : picked.selection
  }, [picked, field, putAway])

  const sendAsk = useSendAskToChange(workspaceId, artifact.id, besideSessionId)
  const askSince = useUnchangedSince(instruction)
  const send = React.useCallback(async () => {
    if (!selection || !instruction.trim() || sending) return
    setSending(true)
    try {
      const isAskOfThen = askSince()
      if (await sendAsk(version, selection, instruction) && isAskOfThen()) close()
    } finally {
      setSending(false)
    }
  }, [selection, instruction, sending, version, sendAsk, askSince, close])

  // Ask agent: the part quoted in a chat's message box. The creation's popup over that chat closes,
  // so the person can type there at once.
  const askChat = besideSessionId ?? (artifact.owner.kind === 'session' || artifact.owner.kind === 'thread' ? artifact.owner.sessionId : artifact.provenance?.sessionId)
  const askAgent = React.useCallback(() => {
    if (!selection || !askChat) return
    const text = selectionQuote(selection, artifact.name, picked ? selectionLabel(picked.selection) : '')
    const insert = () => window.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text, sessionId: askChat } }))
    close()
    if (askChat === besideSessionId) {
      setPanels(panels => {
        const panel = panels[askChat]
        return panel?.open ? { ...panels, [askChat]: { ...panel, open: false } } : panels
      })
      // The message box takes the text once the popup has gone
      requestAnimationFrame(insert)
    } else {
      navigate(routes.view.allSessions(askChat))
      // The chat's message box mounts after the navigation
      setTimeout(insert, 400)
    }
  }, [selection, askChat, artifact.name, picked, besideSessionId, setPanels, navigate, close])

  // Edit mode with nothing picked yet: the tip, at the top of the view (the Coding Agent's)
  if (enabled && (!picked || !selection)) {
    return (
      <div
        role="status"
        className="pointer-events-none absolute left-1/2 top-3 z-30 max-w-[min(560px,calc(100%-32px))] -translate-x-1/2 rounded-full bg-foreground px-4 py-2 text-center text-[0.8125rem] font-medium leading-[1.4] text-background shadow-modal-small"
        data-testid="artifact-edit-hint"
      >
        {t(kind === 'text' ? 'artifacts.edit.hintText' : 'artifacts.edit.hint')}
      </div>
    )
  }
  if (!enabled || !picked || !selection) return null
  // A text selection or a page's element waits until it is placed beside it
  if ((kind === 'text' || kind === 'element') && !place) return null
  const label = slideLabel(contentRef.current, picked.selection) ?? selectionLabel(picked.selection)
  const atFoot = kind !== 'text' && kind !== 'element'
  const part = picked.selection.kind === 'slide'
    ? t('artifacts.ask.slidePart', { id: label })
    : picked.selection.kind === 'cells'
      ? t('artifacts.ask.cellsPart', { range: label })
      : picked.selection.kind === 'frame' ? t('artifacts.ask.framePart', { id: label }) : label
  const ghost = 'inline-flex h-[1.875rem] shrink-0 items-center gap-1 rounded-lg px-3 text-[0.8125rem] font-medium whitespace-nowrap text-secondary transition-colors hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45'

  return (
    <div
      role="group"
      aria-label={t('artifacts.ask.barLabel', { part })}
      data-testid="artifact-ask-bar"
      data-selection-kind={picked.selection.kind}
      className={cn(
        'absolute z-40 rounded-2xl border border-foreground/[0.13] bg-background p-3 text-[0.875rem] text-foreground shadow-modal-small',
        atFoot && 'bottom-4 left-1/2 -translate-x-1/2',
      )}
      style={{
        ...(atFoot ? (footHeight ? { bottom: footHeight + 16 } : {}) : { top: place!.top, left: place!.left }),
        width: `min(${BAR_WIDTH}px, calc(100% - ${atFoot ? 32 : 16}px))`,
      }}
      // Keep the text selection while the person clicks the card
      onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'TEXTAREA' && (e.target as HTMLElement).tagName !== 'SELECT') e.preventDefault() }}
    >
      <form onSubmit={(e) => { e.preventDefault(); void send() }}>
        <p className="mb-2 text-[0.8125rem] font-semibold">{t('artifacts.edit.inPlace')}</p>
        {picked.selection.kind === 'slide' && (
          <select
            aria-label={t('artifacts.ask.slideField')}
            value={field}
            onChange={(e) => setField(e.target.value as SlideField | '')}
            className="mb-2 h-8 w-full rounded-lg border border-[color:var(--border-control)] bg-background px-2 text-[0.8125rem]"
            data-testid="artifact-ask-field"
          >
            <option value="">{t('artifacts.ask.wholeSlide')}</option>
            {SLIDE_FIELDS.map(f => <option key={f} value={f}>{t(`artifacts.ask.field.${f}`)}</option>)}
          </select>
        )}
        <textarea
          autoFocus
          rows={1}
          value={instruction}
          maxLength={2000}
          spellCheck={spellCheck}
          // Text: the focus here ends the page's selection, which must not take the card away. A slide,
          // cells or a frame keep following what is shown until the person types.
          onFocus={() => { if (kind === 'text') setMode('input') }}
          onChange={(e) => {
            setMode('input')
            setInstruction(typed(e))
            e.target.style.height = 'auto'
            e.target.style.height = `${Math.min(160, e.target.scrollHeight + 2)}px`
          }}
          onKeyDown={(e) => {
            if (sends(e)) { e.preventDefault(); void send() }
            else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
          }}
          placeholder={t('artifacts.edit.typeChange')}
          aria-label={t('artifacts.ask.instruction')}
          className="block max-h-40 min-h-9 w-full resize-none rounded-xl border border-[color:var(--border-control)] bg-foreground/[0.05] px-3 py-2 text-[0.875rem] leading-[1.4] text-foreground transition-[background-color] placeholder:text-tertiary focus:bg-background focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus"
          data-testid="artifact-ask-input"
        />
        <div className="mx-0.5 mt-1.5 truncate text-[0.75rem] text-tertiary" data-testid="artifact-ask-part">{part}</div>
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <button type="button" className={ghost} onClick={close} data-testid="artifact-ask-cancel">{t('common.cancel')}</button>
          <span className="flex-1" />
          {askChat && (
            <button type="button" className={ghost} onClick={askAgent} data-testid="artifact-ask-agent">
              <MessageSquareQuote aria-hidden className="size-3.5" />
              {t('artifacts.ask.agent')}
            </button>
          )}
          <button
            type="submit"
            className="inline-flex h-[1.875rem] shrink-0 items-center rounded-lg bg-accent-solid px-3 text-[0.8125rem] font-semibold whitespace-nowrap text-on-accent transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45"
            disabled={!instruction.trim() || sending}
            data-testid="artifact-ask-send"
          >
            {t('artifacts.edit.makeChange')}
          </button>
        </div>
      </form>
    </div>
  )
}

const HIGHLIGHT = 'artifact-changed-part'

export interface ArtifactChangeBarProps {
  workspaceId: string
  artifact: ArtifactConfig
  /** The version shown and its content, when it is the latest */
  shown: { n: number; content: string } | null
  versions: readonly ArtifactVersion[]
  contentRef: React.RefObject<HTMLElement | null>
  onShowChange: (from: number, to: number) => void
}

/** After an Ask to change: what changed, highlighted, with Show change and Undo. */
export function ArtifactChangeBar({ workspaceId, artifact, shown, versions, contentRef, onShowChange }: ArtifactChangeBarProps) {
  const { t } = useTranslation()
  const [asks, setAsks] = useAtom(artifactAsksAtom)
  const ask = asks[artifact.id]
  const [undoing, setUndoing] = React.useState(false)
  const current = artifact.currentVersion
  const answered = answersArtifactAsk(ask, current, versions)

  const dismiss = React.useCallback(() => {
    setAsks(all => {
      const { [artifact.id]: _gone, ...rest } = all
      return rest
    })
  }, [setAsks, artifact.id])

  // The changed text, highlighted where it is drawn (doc and code)
  const shownContent = shown?.n === current ? shown.content : null
  React.useEffect(() => {
    const highlights = (globalThis as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS?.highlights
    const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
    if (!answered || !ask || ask.kind !== 'text' || shownContent === null || !highlights || !Highlight) return
    let stale = false
    void window.electronAPI.getArtifactVersion(workspaceId, artifact.id, ask.base).then(base => {
      if (stale || 'error' in base) return
      const added = changedText(base.content, shownContent)
      // The renderer draws the new content just after it arrives
      requestAnimationFrame(() => {
        const root = textRoot(contentRef.current)
        const range = root && added.trim() ? findDrawnText(root, added) : null
        if (!stale && range) highlights.set(HIGHLIGHT, new Highlight(range))
      })
    }).catch(() => {})
    return () => {
      stale = true
      highlights.delete(HIGHLIGHT)
    }
  }, [answered, ask, shownContent, workspaceId, artifact.id, contentRef])

  const undo = React.useCallback(async () => {
    if (!ask) return
    setUndoing(true)
    try {
      const next = await window.electronAPI.restoreArtifactVersion(workspaceId, artifact.id, ask.base, current)
      toast.success(t('artifacts.ask.undone', { n: ask.base, version: next.currentVersion }))
      dismiss()
    } catch (err) {
      toast.error(t('artifacts.ask.undoFailed'), { description: err instanceof Error ? err.message : String(err) })
    } finally {
      setUndoing(false)
    }
  }, [ask, workspaceId, artifact.id, current, t, dismiss])

  if (!ask || !answered) return null
  return (
    <div
      role="status"
      className="mx-3 my-1.5 flex items-center gap-2 rounded-xl bg-accent-tint px-3.5 py-1.5 text-[0.8125rem] text-foreground"
      data-testid="artifact-change-bar"
    >
      <span className="min-w-0 flex-1 truncate">{t('artifacts.ask.changed', { where: ask.where, n: current })}</span>
      <Button type="button" variant="ghost" className="h-7 gap-1 px-2" onClick={() => onShowChange(ask.base, current)} data-testid="artifact-change-show">
        <GitCompare aria-hidden className="size-3.5" />
        {t('artifacts.ask.showChange')}
      </Button>
      <Button type="button" variant="secondary" className="h-7 gap-1 px-2" disabled={undoing} onClick={() => void undo()} data-testid="artifact-change-undo">
        <Undo2 aria-hidden className="size-3.5" />
        {t('artifacts.ask.undo')}
      </Button>
      <button type="button" aria-label={t('common.close')} className="rounded p-1 text-tertiary hover:text-foreground" onClick={dismiss}>
        <X aria-hidden className="size-3.5" />
      </button>
    </div>
  )
}
