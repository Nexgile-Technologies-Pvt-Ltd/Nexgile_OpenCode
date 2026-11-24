/**
 * Ask to change a part (ART-49, #282), in the viewer and the side panel.
 *
 * In a doc or code, selecting text shows a small bar beside it: **Ask to change** opens an input
 * there, and what the person writes goes to the chat or thread that may change the artifact
 * (`artifacts:askToChange`), with the selected part; that agent's edits are held to the part.
 * **Ask agent** puts the part, quoted, in a chat's message box with the artifact open beside it.
 * In a deck, a sheet or a design the bar names the slide (and a field), the selected cells or the
 * frame shown, at the foot of the view.
 *
 * `ArtifactChangeBar` follows the request: once a newer version arrives it says what changed,
 * highlights it in the text, and offers **Show change** (ART-38's compare) and **Undo** (a new
 * version equal to the one selected in).
 */

import * as React from 'react'
import { useAtom, useSetAtom } from 'jotai'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { GitCompare, MessageSquareQuote, Sparkles, Undo2, X } from 'lucide-react'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { SLIDE_FIELDS, selectionKindFor, type ArtifactSelection, type SlideField } from '@nexgile/shared/artifacts/selection'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { artifactAsksAtom } from '@/atoms/artifact-asks'
import { artifactPanelBySessionAtom, openInPanel } from '@/atoms/artifact-panel'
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

interface Picked {
  selection: ArtifactSelection
  /** Text only: the selected range, to place the bar beside it. */
  range?: Range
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
}

const BAR_WIDTH = 360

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
        to.kind === 'chat' ? (to.sessionId === besideSessionId ? t('artifacts.ask.sentHere') : t('artifacts.ask.sentToChat')) : to.kind === 'thread' ? t('artifacts.ask.sentToThread') : t('artifacts.ask.sentToCoordinator'),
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

export function ArtifactAskToChange({ workspaceId, artifact, version, isLatest, contentRef, boundsRef, besideSessionId }: ArtifactAskToChangeProps) {
  const { t } = useTranslation()
  const { navigate } = useNavigation()
  const kind = selectionKindFor(artifact.type)
  const setPanels = useSetAtom(artifactPanelBySessionAtom)
  const [picked, setPicked] = React.useState<Picked | null>(null)
  const [mode, setMode] = React.useState<'actions' | 'input'>('actions')
  const [instruction, setInstruction] = React.useState('')
  const [field, setField] = React.useState<SlideField | ''>('')
  const [sending, setSending] = React.useState(false)
  const [place, setPlace] = React.useState<{ top: number; left: number } | null>(null)
  const modeRef = React.useRef(mode)
  modeRef.current = mode

  const enabled = Boolean(kind) && isLatest

  // Text: the window's selection inside the drawn text (kept while the person types)
  React.useEffect(() => {
    if (!enabled || kind !== 'text') return
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      if (modeRef.current === 'input') return
      const found = readTextSelection(textRoot(contentRef.current))
      setPicked(found ? { selection: found.selection, range: found.range } : null)
    }
    const onChange = () => {
      clearTimeout(timer)
      timer = setTimeout(read, 120)
    }
    document.addEventListener('selectionchange', onChange)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('selectionchange', onChange)
    }
  }, [enabled, kind, contentRef])

  // A slide, cells or a frame: what the renderer shows now, followed as the person moves
  React.useEffect(() => {
    if (!enabled || !kind || kind === 'text') return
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

  // Where the bar goes: under the selected text (kept in view as the content scrolls), else at the foot
  React.useLayoutEffect(() => {
    const bounds = boundsRef.current
    if (!picked?.range || !bounds) {
      setPlace(null)
      return
    }
    const range = picked.range
    const scroller = contentRef.current
    const update = () => {
      const box = bounds.getBoundingClientRect()
      const rect = range.getBoundingClientRect()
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
    const foot = pickedKind && pickedKind !== 'text' ? contentRef.current?.querySelector<HTMLElement>('[data-artifact-foot]') : null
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
  }, [artifact.id, version])

  const close = React.useCallback(() => {
    setMode('actions')
    setInstruction('')
    if (kind === 'text') {
      setPicked(null)
      window.getSelection()?.removeAllRanges()
    }
  }, [kind])

  const selection = React.useMemo((): ArtifactSelection | null => {
    if (!picked) return null
    return picked.selection.kind === 'slide' && field ? { ...picked.selection, field } : picked.selection
  }, [picked, field])

  const sendAsk = useSendAskToChange(workspaceId, artifact.id, besideSessionId)
  const send = React.useCallback(async () => {
    if (!selection || !instruction.trim() || sending) return
    setSending(true)
    try {
      if (await sendAsk(version, selection, instruction)) close()
    } finally {
      setSending(false)
    }
  }, [selection, instruction, sending, version, sendAsk, close])

  // Ask agent: the part quoted in a chat's message box, with the artifact open beside it
  const askChat = besideSessionId ?? (artifact.owner.kind === 'session' || artifact.owner.kind === 'thread' ? artifact.owner.sessionId : artifact.provenance?.sessionId)
  const askAgent = React.useCallback(() => {
    if (!selection || !askChat) return
    const text = selectionQuote(selection, artifact.name, picked ? selectionLabel(picked.selection) : '')
    const insert = () => window.dispatchEvent(new CustomEvent('craft:insert-text', { detail: { text, sessionId: askChat } }))
    if (askChat === besideSessionId) {
      insert()
    } else {
      setPanels(panels => ({ ...panels, [askChat]: openInPanel(panels[askChat], { id: artifact.id }) }))
      navigate(routes.view.allSessions(askChat))
      // The chat's message box mounts after the navigation
      setTimeout(insert, 400)
    }
    close()
  }, [selection, askChat, artifact.name, artifact.id, picked, besideSessionId, setPanels, navigate, close])

  if (!enabled || !picked || !selection) return null
  // A text selection waits until it is placed beside the text
  if (kind === 'text' && !place) return null
  const label = slideLabel(contentRef.current, picked.selection) ?? selectionLabel(picked.selection)
  const atFoot = kind !== 'text'
  const typing = mode === 'input'
  const part = picked.selection.kind === 'slide'
    ? t('artifacts.ask.slidePart', { id: label })
    : picked.selection.kind === 'cells'
      ? t('artifacts.ask.cellsPart', { range: label })
      : picked.selection.kind === 'frame' ? t('artifacts.ask.framePart', { id: label }) : label

  return (
    <div
      role="group"
      aria-label={t('artifacts.ask.barLabel', { part })}
      data-testid="artifact-ask-bar"
      data-selection-kind={picked.selection.kind}
      className={cn(
        'absolute z-20 flex flex-col gap-1.5 rounded-lg border border-subtle bg-background p-1.5 text-label-sm shadow-modal-small',
        atFoot && 'bottom-4 left-1/2 -translate-x-1/2',
        !typing && 'w-max',
      )}
      style={{
        ...(atFoot ? (footHeight ? { bottom: footHeight + 16 } : {}) : { top: place!.top, left: place!.left }),
        ...(typing ? { width: `min(${BAR_WIDTH}px, calc(100% - ${atFoot ? 32 : 16}px))` } : { maxWidth: `calc(100% - ${atFoot ? 32 : 16}px)` }),
      }}
      // Keep the text selection while the person clicks the bar
      onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'TEXTAREA' && (e.target as HTMLElement).tagName !== 'SELECT') e.preventDefault() }}
    >
      {mode === 'actions' ? (
        <div className="flex items-center gap-1">
          {atFoot && (
            <span className="min-w-0 shrink truncate px-1 text-tertiary" data-testid="artifact-ask-part">
              {part}
            </span>
          )}
          {picked.selection.kind === 'slide' && (
            <select
              aria-label={t('artifacts.ask.slideField')}
              value={field}
              onChange={(e) => setField(e.target.value as SlideField | '')}
              className="h-7 w-auto shrink-0 rounded-md border border-subtle bg-background px-1 text-label-sm"
              data-testid="artifact-ask-field"
            >
              <option value="">{t('artifacts.ask.wholeSlide')}</option>
              {SLIDE_FIELDS.map(f => <option key={f} value={f}>{t(`artifacts.ask.field.${f}`)}</option>)}
            </select>
          )}
          <Button type="button" variant="ghost" className="h-7 shrink-0 gap-1 px-2" onClick={() => setMode('input')} data-testid="artifact-ask-change">
            <Sparkles aria-hidden className="size-3.5" />
            {t('artifacts.ask.change')}
          </Button>
          {askChat && (
            <Button type="button" variant="ghost" className="h-7 shrink-0 gap-1 px-2" onClick={askAgent} data-testid="artifact-ask-agent">
              <MessageSquareQuote aria-hidden className="size-3.5" />
              {t('artifacts.ask.agent')}
            </Button>
          )}
        </div>
      ) : (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => { e.preventDefault(); void send() }}
        >
          <span className="truncate px-1 text-tertiary">{t('artifacts.ask.changing', { part })}</span>
          <textarea
            autoFocus
            rows={2}
            value={instruction}
            maxLength={2000}
            onChange={(e) => setInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send() }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
            }}
            placeholder={t('artifacts.ask.placeholder')}
            aria-label={t('artifacts.ask.instruction')}
            className="min-h-14 resize-none rounded-md border border-subtle bg-transparent px-2 py-1.5 text-label outline-none focus:border-accent"
            data-testid="artifact-ask-input"
          />
          <div className="flex justify-end gap-1">
            <Button type="button" variant="ghost" className="h-7 px-2" onClick={close}>{t('common.cancel')}</Button>
            <Button type="submit" variant="primary" className="h-7 px-3" disabled={!instruction.trim() || sending} data-testid="artifact-ask-send">
              {t('artifacts.ask.send')}
            </Button>
          </div>
        </form>
      )}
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
  // The version the agent wrote for it: the latest, by an agent, after the one selected in
  const latest = versions.find(v => v.n === current)
  const answered = Boolean(ask && current > ask.base && latest && latest.author === 'agent')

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
      className="mx-3 my-1 flex items-center gap-2 rounded-md bg-accent/10 px-3 py-1.5 text-label-sm text-foreground"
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
